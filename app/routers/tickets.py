from __future__ import annotations

import math
from datetime import datetime, timezone
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload, selectinload
from sqlalchemy.sql import ColumnElement

from app.database import get_db
from app.models.models import (
    Bidang,
    Division,
    Project,
    Task,
    TeamMember,
    Ticket,
    TicketAttachment,
    TicketEvent,
    TicketPic,
    TicketPriority,
    TicketRecordType,
    TicketStatus,
    User,
)
from app.schemas.schemas import (
    TicketAttachmentOut,
    TicketCreate,
    TicketEventOut,
    TicketHistoryResponse,
    TicketListResponse,
    TicketModulesResponse,
    TicketOut,
    TicketProcessAction,
    TicketStats,
    TicketUpdate,
    UserOut,
)
from app.services.auth import require_permission
from app.services import app_notifications as notif_svc
from app.services import org_scope
from app.services import ticket_attachments as attach_svc

router = APIRouter(prefix="/api/tickets", tags=["tickets"])


def _user_out(user: User) -> UserOut:
    return UserOut(
        id=user.id,
        name=user.name,
        email=user.email,
        role=user.role,
        avatar_url=user.avatar_url,
        is_active=user.is_active,
    )


def _build_ticket_number(ticket_id: int, created_at: datetime | None = None) -> str:
    when = created_at or datetime.now(timezone.utc)
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    return f"TKT-{when.year}-{ticket_id:05d}"


STATUS_FLOW: dict[TicketStatus, list[TicketStatus]] = {
    TicketStatus.open: [TicketStatus.in_progress],
    TicketStatus.in_progress: [TicketStatus.done],
    TicketStatus.done: [TicketStatus.closed],
    TicketStatus.closed: [],
}

PROCESS_LABELS: dict[TicketStatus, tuple[str, str]] = {
    TicketStatus.in_progress: ("Proses", "primary"),
    TicketStatus.done: ("Selesaikan", "success"),
    TicketStatus.closed: ("Tutup / Close", "danger"),
}


def _status_value(status: TicketStatus | str | None) -> str | None:
    if status is None:
        return None
    return status.value if hasattr(status, "value") else str(status)


def _next_actions(status: TicketStatus) -> list[TicketProcessAction]:
    actions: list[TicketProcessAction] = []
    for nxt in STATUS_FLOW.get(status, []):
        label, tone = PROCESS_LABELS.get(nxt, (nxt.value, "primary"))
        actions.append(TicketProcessAction(to_status=nxt, label=label, tone=tone))
    return actions


def _allowed_transition(current: TicketStatus, target: TicketStatus) -> bool:
    return target in STATUS_FLOW.get(current, [])


def _add_ticket_event(
    db: Session,
    *,
    ticket: Ticket,
    event_type: str,
    actor: User | None,
    note: str = "",
    from_status: TicketStatus | str | None = None,
    to_status: TicketStatus | str | None = None,
) -> TicketEvent:
    event = TicketEvent(
        ticket_id=ticket.id,
        event_type=event_type,
        from_status=_status_value(from_status),
        to_status=_status_value(to_status),
        note=(note or "").strip(),
        actor_user_id=actor.id if actor else None,
    )
    db.add(event)
    return event


def _event_out(event: TicketEvent) -> TicketEventOut:
    return TicketEventOut(
        id=event.id,
        ticket_id=event.ticket_id,
        event_type=event.event_type,
        from_status=event.from_status,
        to_status=event.to_status,
        note=event.note or "",
        actor_user_id=event.actor_user_id,
        actor_name=event.actor.name if event.actor else None,
        created_at=event.created_at,
        attachments=[attach_svc.attachment_to_out(a) for a in (event.attachments or [])],
    )


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _sla_hours_for(ticket: Ticket) -> tuple[float | None, bool]:
    """Return (hours since created, completed?). Completed uses closed_at."""
    start = _as_utc(ticket.created_at)
    if start is None:
        return None, False
    closed = _as_utc(getattr(ticket, "closed_at", None))
    if ticket.status == TicketStatus.closed:
        end = closed or _as_utc(ticket.updated_at) or datetime.now(timezone.utc)
        seconds = max(0.0, (end - start).total_seconds())
        return round(seconds / 3600, 1), True
    end = datetime.now(timezone.utc)
    seconds = max(0.0, (end - start).total_seconds())
    return round(seconds / 3600, 1), False


def _mark_closed_at(ticket: Ticket, *, when: datetime | None = None) -> None:
    if ticket.closed_at is None:
        ticket.closed_at = when or datetime.now(timezone.utc)


def _to_out(ticket: Ticket) -> TicketOut:
    pics = []
    pic_ids = []
    for link in ticket.pics or []:
        if link.user:
            pics.append(_user_out(link.user))
            pic_ids.append(link.user.id)
    sla_hours, sla_completed = _sla_hours_for(ticket)
    custom_app = (ticket.module_name or "").strip()
    project_name = ticket.project.name if ticket.project else (custom_app or None)
    return TicketOut(
        id=ticket.id,
        ticket_number=ticket.ticket_number or _build_ticket_number(ticket.id, ticket.created_at),
        record_type=ticket.record_type,
        project_id=ticket.project_id,
        project_name=project_name,
        module_name=ticket.module_name or "",
        title=ticket.title,
        description=ticket.description,
        priority=ticket.priority,
        environment=ticket.environment,
        follow_up_target=ticket.follow_up_target,
        status=ticket.status,
        pic_ids=pic_ids,
        pics=pics,
        attachments=[attach_svc.attachment_to_out(a) for a in (ticket.attachments or [])],
        next_actions=_next_actions(ticket.status),
        created_by_id=ticket.created_by_id,
        created_by_name=ticket.created_by.name if ticket.created_by else None,
        created_at=ticket.created_at,
        updated_at=ticket.updated_at,
        closed_at=ticket.closed_at,
        sla_hours=sla_hours,
        sla_completed=sla_completed,
    )


def _unrestricted_ticket_access(user: User) -> bool:
    """Admin/Manager may access all tickets; others are object-scoped."""
    return (user.role or "") in {"Admin", "Manager"}


def _ticket_scope_clause(user: User) -> ColumnElement[bool] | None:
    if _unrestricted_ticket_access(user):
        return None
    pic_ids = select(TicketPic.ticket_id).where(TicketPic.user_id == user.id)
    member_projects = select(TeamMember.project_id).where(TeamMember.user_id == user.id)
    return or_(
        Ticket.created_by_id == user.id,
        Ticket.id.in_(pic_ids),
        Ticket.project_id.in_(member_projects),
    )


def _ensure_ticket_access(db: Session, user: User, ticket: Ticket) -> None:
    if _unrestricted_ticket_access(user):
        return
    if ticket.created_by_id == user.id:
        return
    if any(link.user_id == user.id for link in (ticket.pics or [])):
        return
    if ticket.project_id:
        is_member = db.scalar(
            select(TeamMember.id).where(
                TeamMember.project_id == ticket.project_id,
                TeamMember.user_id == user.id,
            )
        )
        if is_member:
            return
    raise HTTPException(status_code=404, detail="Ticket tidak ditemukan")


def _ensure_can_delete(user: User, ticket: Ticket) -> None:
    if _unrestricted_ticket_access(user):
        return
    if ticket.created_by_id == user.id:
        return
    raise HTTPException(status_code=403, detail="Hanya pembuat ticket yang dapat menghapus")


def _load_ticket(db: Session, ticket_id: int) -> Ticket:
    ticket = db.scalar(
        select(Ticket)
        .options(
            joinedload(Ticket.project),
            joinedload(Ticket.created_by),
            joinedload(Ticket.pics).joinedload(TicketPic.user),
            joinedload(Ticket.attachments),
        )
        .where(Ticket.id == ticket_id)
    )
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket tidak ditemukan")
    return ticket


def _validate_project(db: Session, project_id: int, user: User | None = None) -> Project:
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=400, detail="Aplikasi tidak ditemukan")
    if user is not None:
        org_scope.require_project_view(db, user, project)
    return project


def _resolve_application(
    db: Session,
    *,
    project_id: int | None,
    module_name: str | None,
    user: User | None = None,
) -> tuple[Project | None, str]:
    """Require either a linked project (Aplikasi) or a custom Other name in module_name."""
    custom = (module_name or "").strip()
    if project_id:
        return _validate_project(db, int(project_id), user=user), ""
    if not custom:
        raise HTTPException(
            status_code=400,
            detail="Pilih Aplikasi, atau pilih Other dan isi nama aplikasinya",
        )
    if len(custom) > 200:
        raise HTTPException(status_code=400, detail="Nama aplikasi maksimal 200 karakter")
    return None, custom


def _ti_division_ids(db: Session) -> list[int]:
    rows = list(
        db.scalars(
            select(Division.id).where(
                Division.is_active.is_(True),
                Division.name.ilike("%teknologi informasi%"),
            )
        ).all()
    )
    if rows:
        return [int(x) for x in rows]
    # Fallback: common seed code for Divisi TI.
    by_code = db.scalar(
        select(Division.id).where(Division.is_active.is_(True), Division.code.ilike("TI")).limit(1)
    )
    return [int(by_code)] if by_code else []


def _set_pics(db: Session, ticket: Ticket, pic_ids: list[int]) -> set[int]:
    """Replace PIC links; return newly added user ids (for notifications)."""
    previous = {int(link.user_id) for link in (ticket.pics or []) if link.user_id}
    unique_ids = sorted({int(uid) for uid in pic_ids if uid})
    if unique_ids:
        found = set(
            db.scalars(select(User.id).where(User.id.in_(unique_ids), User.is_active.is_(True))).all()
        )
        missing = [uid for uid in unique_ids if uid not in found]
        if missing:
            raise HTTPException(status_code=400, detail=f"PIC tidak valid: {missing}")
    ticket.pics.clear()
    db.flush()
    for uid in unique_ids:
        ticket.pics.append(TicketPic(user_id=uid))
    return set(unique_ids) - previous


@router.get("/stats", response_model=TicketStats)
def ticket_stats(
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tickets.view")),
) -> TicketStats:
    scope = _ticket_scope_clause(user)
    stmt = select(Ticket.status, func.count()).group_by(Ticket.status)
    if scope is not None:
        stmt = stmt.where(scope)
    rows = db.execute(stmt).all()
    by_status = {row[0]: int(row[1]) for row in rows}
    open_count = by_status.get(TicketStatus.open, 0)
    in_progress = by_status.get(TicketStatus.in_progress, 0)
    resolved = by_status.get(TicketStatus.done, 0) + by_status.get(TicketStatus.closed, 0)
    total = sum(by_status.values())
    return TicketStats(
        total=total,
        open=open_count,
        in_progress=in_progress,
        resolved=resolved,
    )


@router.get("/pic-candidates", response_model=list[UserOut])
def list_ticket_pic_candidates(
    q: str | None = Query(default=None, max_length=120),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tickets.view")),
) -> list[UserOut]:
    """PIC picker: active users placed under Divisi Teknologi Informasi."""
    _ = user
    division_ids = _ti_division_ids(db)
    if not division_ids:
        return []
    stmt = (
        select(User)
        .join(Bidang, Bidang.id == User.primary_bidang_id)
        .where(
            User.is_active.is_(True),
            Bidang.division_id.in_(division_ids),
            Bidang.is_active.is_(True),
        )
        .order_by(User.name.asc(), User.id.asc())
    )
    if q and q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(User.name.ilike(like), User.email.ilike(like)))
    rows = list(db.scalars(stmt.limit(500)).all())
    return [_user_out(row) for row in rows]


@router.get("/modules", response_model=TicketModulesResponse)
def list_modules(
    project_id: int | None = Query(default=None, ge=1),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tickets.view")),
) -> TicketModulesResponse:
    modules: list[str] = []
    seen: set[str] = set()

    def _push(raw: str | None) -> None:
        value = (raw or "").strip()
        if not value:
            return
        key = value.casefold()
        if key in seen:
            return
        seen.add(key)
        modules.append(value)

    if project_id:
        _validate_project(db, project_id, user=user)
        # Modul = task titles for the project (same names shown on Tasks / Sprint / Timeline).
        titles = db.scalars(
            select(Task.title)
            .where(
                Task.project_id == project_id,
                Task.title.is_not(None),
                Task.title != "",
            )
            .order_by(Task.title.asc())
            .distinct()
        ).all()
        for title in titles:
            _push(title)
    else:
        # Filter dropdown: modules already used on tickets.
        ticket_mods = db.scalars(
            select(Ticket.module_name)
            .where(Ticket.module_name.is_not(None), Ticket.module_name != "")
            .order_by(Ticket.module_name.asc())
            .distinct()
        ).all()
        for name in ticket_mods:
            _push(name)

    return TicketModulesResponse(project_id=project_id, modules=modules)


@router.get("", response_model=TicketListResponse)
def list_tickets(
    q: str | None = Query(default=None),
    project_id: int | None = Query(default=None, ge=1),
    module_name: str | None = Query(default=None),
    record_type: TicketRecordType | None = Query(default=None),
    status_filter: TicketStatus | None = Query(default=None, alias="status"),
    priority: TicketPriority | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tickets.view")),
) -> TicketListResponse:
    filters = []
    scope = _ticket_scope_clause(user)
    if scope is not None:
        filters.append(scope)
    if project_id:
        filters.append(Ticket.project_id == project_id)
    if module_name and module_name.strip():
        filters.append(Ticket.module_name == module_name.strip())
    if record_type:
        filters.append(Ticket.record_type == record_type)
    if status_filter:
        filters.append(Ticket.status == status_filter)
    if priority:
        filters.append(Ticket.priority == priority)
    if q:
        like = f"%{q.strip()}%"
        filters.append(
            or_(
                Ticket.ticket_number.ilike(like),
                Ticket.title.ilike(like),
                Ticket.module_name.ilike(like),
                Ticket.description.ilike(like),
            )
        )

    where = filters if filters else [True]
    total = db.scalar(select(func.count()).select_from(Ticket).where(*where)) or 0
    pages = max(1, math.ceil(total / page_size)) if total else 1
    page = min(page, pages)

    rows = db.scalars(
        select(Ticket)
        .options(
            joinedload(Ticket.project),
            joinedload(Ticket.created_by),
            joinedload(Ticket.pics).joinedload(TicketPic.user),
            joinedload(Ticket.attachments),
        )
        .where(*where)
        .order_by(Ticket.created_at.desc(), Ticket.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).unique().all()

    return TicketListResponse(
        items=[_to_out(row) for row in rows],
        total=int(total),
        page=page,
        page_size=page_size,
        pages=pages,
    )


@router.get("/{ticket_id}", response_model=TicketOut)
def get_ticket(
    ticket_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tickets.view")),
) -> TicketOut:
    ticket = _load_ticket(db, ticket_id)
    _ensure_ticket_access(db, user, ticket)
    return _to_out(ticket)


@router.post("", response_model=TicketOut, status_code=status.HTTP_201_CREATED)
def create_ticket(
    payload: TicketCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tickets.manage")),
) -> TicketOut:
    project, custom_app = _resolve_application(
        db,
        project_id=payload.project_id,
        module_name=payload.module_name,
        user=user,
    )
    ticket = Ticket(
        record_type=payload.record_type,
        project_id=project.id if project else None,
        module_name=custom_app,
        title=payload.title.strip(),
        description=payload.description,
        priority=payload.priority,
        environment=payload.environment,
        follow_up_target=payload.follow_up_target,
        status=TicketStatus.open,
        created_by_id=user.id,
    )
    db.add(ticket)
    db.flush()
    ticket.ticket_number = _build_ticket_number(ticket.id, ticket.created_at)
    new_assignees = _set_pics(db, ticket, payload.pic_ids or [])
    _add_ticket_event(
        db,
        ticket=ticket,
        event_type="created",
        actor=user,
        note="Tiket dibuat",
        to_status=TicketStatus.open,
    )
    if new_assignees:
        notif_svc.notify_ticket_assigned(
            db,
            project=project,
            ticket_id=ticket.id,
            ticket_number=ticket.ticket_number or "",
            ticket_title=ticket.title,
            assignee_ids=new_assignees,
            actor=user,
        )
    db.commit()
    return _to_out(_load_ticket(db, ticket.id))


@router.get("/{ticket_id}/history", response_model=TicketHistoryResponse)
def ticket_history(
    ticket_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tickets.view")),
) -> TicketHistoryResponse:
    ticket = _load_ticket(db, ticket_id)
    _ensure_ticket_access(db, user, ticket)
    events = db.scalars(
        select(TicketEvent)
        .options(
            joinedload(TicketEvent.actor),
            selectinload(TicketEvent.attachments),
        )
        .where(TicketEvent.ticket_id == ticket_id)
        .order_by(TicketEvent.created_at.asc(), TicketEvent.id.asc())
    ).unique().all()
    return TicketHistoryResponse(
        ticket_id=ticket.id,
        status=ticket.status,
        next_actions=_next_actions(ticket.status),
        events=[_event_out(e) for e in events],
    )


@router.post("/{ticket_id}/process", response_model=TicketOut)
async def process_ticket(
    ticket_id: int,
    to_status: TicketStatus = Form(...),
    note: str = Form(default=""),
    files: list[UploadFile] | None = File(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tickets.manage")),
) -> TicketOut:
    ticket = _load_ticket(db, ticket_id)
    _ensure_ticket_access(db, user, ticket)
    target = to_status
    if not _allowed_transition(ticket.status, target):
        allowed = ", ".join(s.value for s in STATUS_FLOW.get(ticket.status, [])) or "—"
        raise HTTPException(
            status_code=400,
            detail=f"Status {ticket.status.value} tidak bisa diproses ke {target.value}. Langkah berikutnya: {allowed}",
        )
    note_text = (note or "").strip()
    upload_files = [f for f in (files or []) if f and f.filename]
    if target in {TicketStatus.done, TicketStatus.closed} and not note_text and not upload_files:
        raise HTTPException(
            status_code=400,
            detail="Catatan atau lampiran wajib diisi sebelum menyelesaikan / menutup tiket",
        )
    previous = ticket.status
    ticket.status = target
    if target == TicketStatus.closed:
        _mark_closed_at(ticket)
    event = _add_ticket_event(
        db,
        ticket=ticket,
        event_type="status_change",
        actor=user,
        note=note_text or f"Status diubah ke {target.value}",
        from_status=previous,
        to_status=target,
    )
    db.flush()
    await attach_svc.save_uploads(
        db,
        ticket_id=ticket.id,
        files=upload_files,
        user=user,
        event_id=event.id,
        commit=False,
        require_files=False,
    )
    db.commit()
    return _to_out(_load_ticket(db, ticket.id))


@router.post("/{ticket_id}/notes", response_model=TicketEventOut, status_code=status.HTTP_201_CREATED)
async def add_ticket_note(
    ticket_id: int,
    note: str = Form(default=""),
    files: list[UploadFile] | None = File(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tickets.manage")),
) -> TicketEventOut:
    ticket = _load_ticket(db, ticket_id)
    _ensure_ticket_access(db, user, ticket)
    note_text = (note or "").strip()
    upload_files = [f for f in (files or []) if f and f.filename]
    if not note_text and not upload_files:
        raise HTTPException(status_code=400, detail="Isi catatan atau unggah lampiran")
    event = _add_ticket_event(
        db,
        ticket=ticket,
        event_type="note",
        actor=user,
        note=note_text or "Lampiran ditambahkan",
        from_status=ticket.status,
        to_status=ticket.status,
    )
    db.flush()
    await attach_svc.save_uploads(
        db,
        ticket_id=ticket.id,
        files=upload_files,
        user=user,
        event_id=event.id,
        commit=False,
        require_files=False,
    )
    db.commit()
    event = db.scalar(
        select(TicketEvent)
        .options(
            joinedload(TicketEvent.actor),
            selectinload(TicketEvent.attachments),
        )
        .where(TicketEvent.id == event.id)
    )
    return _event_out(event)


@router.patch("/{ticket_id}", response_model=TicketOut)
def update_ticket(
    ticket_id: int,
    payload: TicketUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tickets.manage")),
) -> TicketOut:
    ticket = _load_ticket(db, ticket_id)
    _ensure_ticket_access(db, user, ticket)
    data = payload.model_dump(exclude_unset=True)
    pic_ids = data.pop("pic_ids", None)
    notify_project = ticket.project

    if "project_id" in data or "module_name" in data:
        next_project_id = data["project_id"] if "project_id" in data else ticket.project_id
        next_module = data["module_name"] if "module_name" in data else ticket.module_name
        project, custom_app = _resolve_application(
            db,
            project_id=next_project_id,
            module_name=next_module,
            user=user,
        )
        ticket.project_id = project.id if project else None
        ticket.module_name = custom_app
        notify_project = project
        data.pop("project_id", None)
        data.pop("module_name", None)
    if "record_type" in data and data["record_type"] is not None:
        ticket.record_type = data["record_type"]
    if "title" in data and data["title"] is not None:
        ticket.title = data["title"].strip()
    if "description" in data:
        ticket.description = data["description"]
    if "priority" in data and data["priority"] is not None:
        ticket.priority = data["priority"]
    if "environment" in data and data["environment"] is not None:
        ticket.environment = data["environment"]
    if "follow_up_target" in data:
        ticket.follow_up_target = data["follow_up_target"]
    if "status" in data and data["status"] is not None:
        target = data["status"]
        if target != ticket.status:
            if not _allowed_transition(ticket.status, target):
                raise HTTPException(
                    status_code=400,
                    detail="Gunakan langkah proses berurutan: Open → In Progress → Resolved → Closed",
                )
            previous = ticket.status
            ticket.status = target
            if target == TicketStatus.closed:
                _mark_closed_at(ticket)
            _add_ticket_event(
                db,
                ticket=ticket,
                event_type="status_change",
                actor=user,
                note="Status diubah",
                from_status=previous,
                to_status=target,
            )
    if pic_ids is not None:
        new_assignees = _set_pics(db, ticket, pic_ids)
        if new_assignees:
            notif_svc.notify_ticket_assigned(
                db,
                project=notify_project,
                ticket_id=ticket.id,
                ticket_number=ticket.ticket_number
                or _build_ticket_number(ticket.id, ticket.created_at),
                ticket_title=ticket.title,
                assignee_ids=new_assignees,
                actor=user,
            )

    db.commit()
    return _to_out(_load_ticket(db, ticket.id))


@router.delete("/{ticket_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
def delete_ticket(
    ticket_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tickets.manage")),
) -> Response:
    ticket = _load_ticket(db, ticket_id)
    _ensure_ticket_access(db, user, ticket)
    _ensure_can_delete(user, ticket)
    db.delete(ticket)
    db.commit()
    attach_svc.delete_ticket_files(ticket_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{ticket_id}/attachments",
    response_model=list[TicketAttachmentOut],
    status_code=status.HTTP_201_CREATED,
)
async def upload_attachments(
    ticket_id: int,
    files: list[UploadFile] = File(...),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tickets.manage")),
) -> list[TicketAttachmentOut]:
    ticket = _load_ticket(db, ticket_id)
    _ensure_ticket_access(db, user, ticket)
    return await attach_svc.save_uploads(db, ticket_id=ticket_id, files=files, user=user)


@router.get("/{ticket_id}/attachments/{attachment_id}/download")
def download_attachment(
    ticket_id: int,
    attachment_id: int,
    inline: bool = Query(default=False),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tickets.view")),
):
    ticket = _load_ticket(db, ticket_id)
    _ensure_ticket_access(db, user, ticket)
    row = db.scalar(
        select(TicketAttachment).where(
            TicketAttachment.id == attachment_id,
            TicketAttachment.ticket_id == ticket_id,
        )
    )
    if not row:
        raise HTTPException(status_code=404, detail="Lampiran tidak ditemukan")
    path = attach_svc.resolve_file_path(row)
    safe_name = quote(row.original_name or "attachment")
    content_type = (row.content_type or "application/octet-stream").lower()
    is_image = content_type.startswith("image/")
    # Only images may be inlined for history thumbnails; other types stay download-only.
    disposition = "inline" if inline and is_image else "attachment"
    return FileResponse(
        path,
        media_type=row.content_type or "application/octet-stream",
        filename=row.original_name,
        headers={
            "Content-Disposition": f"{disposition}; filename*=UTF-8''{safe_name}",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.delete(
    "/{ticket_id}/attachments/{attachment_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
def remove_attachment(
    ticket_id: int,
    attachment_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tickets.manage")),
) -> Response:
    ticket = _load_ticket(db, ticket_id)
    _ensure_ticket_access(db, user, ticket)
    row = db.scalar(
        select(TicketAttachment).where(
            TicketAttachment.id == attachment_id,
            TicketAttachment.ticket_id == ticket_id,
        )
    )
    if not row:
        raise HTTPException(status_code=404, detail="Lampiran tidak ditemukan")
    attach_svc.delete_attachment(db, row)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
