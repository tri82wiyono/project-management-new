import re
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse, RedirectResponse
from sqlalchemy import and_, cast, extract, func, or_, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Session, joinedload, selectinload

from app.database import get_db
from app.models.models import (
    Bidang,
    Division,
    Project,
    ProjectDiscussionAttachment,
    ProjectDocument,
    ProjectOwnerType,
    ProjectStatus,
    Task,
    TaskDocument,
    TaskNote,
    TeamMember,
    User,
)
from pydantic import BaseModel, Field

from app.schemas.schemas import (
    DiscussionListResponse,
    DiscussionMessageOut,
    DiscussionReactionCreate,
    ProjectCreate,
    ProjectDocumentOut,
    ProjectDocumentUrlCreate,
    ProjectListResponse,
    ProjectOut,
    ProjectOwnershipUpdate,
    ProjectStats,
    ProjectTaskDocumentOut,
    ProjectTaskNoteOut,
    ProjectUpdate,
)
from app.services.auth import require_permission, require_user
from app.services import project_documents as docs_svc
from app.services import project_discussion as discussion_svc
from app.services import task_documents as task_docs_svc
from app.services.audit import write_audit_log
from app.services import org_scope
from app.services.project_invites import invite_emails_to_project, normalize_invite_emails
from app.services.project_progress import recalculate_project_progress
from app.services.system_parameters import allowed_work_type_values
from app.services.workspace import resolve_workspace_division_id
from fastapi import Form, Request
import json


class ProjectInviteRequest(BaseModel):
    emails: list[str] = Field(default_factory=list, max_length=30)

router = APIRouter(prefix="/api/projects", tags=["projects"])


def require_admin_role(user: User = Depends(require_user)) -> User:
    role = (user.role or "").strip().lower()
    if role not in {"admin", "administrator"}:
        raise HTTPException(status_code=403, detail="Hanya Admin yang dapat menghapus project")
    return user


def _task_count_map(db: Session, project_ids: list[int]) -> dict[int, int]:
    if not project_ids:
        return {}
    rows = db.execute(
        select(Task.project_id, func.count())
        .where(Task.project_id.in_(project_ids))
        .group_by(Task.project_id)
    ).all()
    return {int(pid): int(count) for pid, count in rows}


# Current project classification options (stored in work_categories, single value).
ALLOWED_WORK_CATEGORIES = {
    "business_support",
    "supporting",
    "security",
    "compliance",
    "contract",
}
# Legacy values kept readable for older rows; create/update require a current value.
LEGACY_WORK_CATEGORIES = {
    "rbb",
    "inisiatif",
    "temuan_audit",
    "regulasi",
    "penugasan_manajemen",
    "operasional",
}


def _normalize_work_classification(
    db: Session,
    *,
    work_type: str | None,
    work_categories: list[str] | None,
    rbb_year: int | None,
    rbb_program_ref: str | None,
    require_complete: bool = False,
    allow_extra_work_types: set[str] | None = None,
) -> tuple[str | None, list[str], int | None, str | None]:
    wt = (work_type or "").strip() or None
    allowed_types = allowed_work_type_values(
        db,
        active_only=True,
        extra=allow_extra_work_types,
    )
    if wt and wt not in allowed_types:
        raise HTTPException(status_code=400, detail="Jenis pekerjaan tidak valid")

    cats_raw = work_categories if work_categories is not None else []
    cats: list[str] = []
    known = ALLOWED_WORK_CATEGORIES | LEGACY_WORK_CATEGORIES
    for item in cats_raw:
        key = str(item or "").strip()
        if not key:
            continue
        if key not in known:
            raise HTTPException(status_code=400, detail=f"Klasifikasi project tidak valid: {key}")
        if key not in cats:
            cats.append(key)

    year = rbb_year
    ref = (rbb_program_ref or "").strip() or None
    # RBB detail fields only apply to legacy RBB classification rows.
    if "rbb" not in cats:
        year = None
        ref = None

    if require_complete:
        if not wt:
            raise HTTPException(status_code=400, detail="Jenis pekerjaan wajib diisi")
        if not cats:
            raise HTTPException(status_code=400, detail="Pilih klasifikasi project")
        if len(cats) > 1:
            raise HTTPException(status_code=400, detail="Klasifikasi project hanya boleh satu")
        if cats[0] not in ALLOWED_WORK_CATEGORIES:
            raise HTTPException(
                status_code=400,
                detail="Pilih klasifikasi project yang baru (Business Support / Supporting / Security / Compliance / Contract)",
            )

    return wt, cats, year, ref


def _list_description_preview(raw: str | None, *, limit: int = 180) -> str | None:
    """Keep list payloads light — UI only shows a short plain-text preview."""
    if not raw:
        return None
    text = re.sub(r"<[^>]+>", " ", str(raw))
    text = " ".join(text.split())
    if not text:
        return None
    if len(text) <= limit:
        return text
    return text[: max(0, limit - 1)].rstrip() + "…"


def _to_out(
    project: Project,
    task_count: int = 0,
    *,
    with_documents: bool = False,
    list_mode: bool = False,
) -> ProjectOut:
    documents = (
        [docs_svc.document_to_out(d) for d in (project.documents or [])]
        if with_documents
        else []
    )
    ownership = org_scope.ownership_summary(project)
    categories = getattr(project, "work_categories", None) or []
    if not isinstance(categories, list):
        categories = []
    description = (
        _list_description_preview(project.description)
        if list_mode
        else project.description
    )
    return ProjectOut(
        id=project.id,
        name=project.name,
        description=description,
        pic=project.pic or "",
        status=project.status,
        progress=project.progress,
        color=project.color,
        start_date=project.start_date,
        end_date=project.end_date,
        developed_by=getattr(project, "developed_by", None),
        budget=getattr(project, "budget", None),
        negotiation=getattr(project, "negotiation", None),
        work_type=getattr(project, "work_type", None),
        work_categories=[str(c) for c in categories],
        rbb_year=getattr(project, "rbb_year", None),
        rbb_program_ref=getattr(project, "rbb_program_ref", None),
        owner_type=ownership["owner_type"],
        owner_division_id=ownership["owner_division_id"],
        owner_bidang_id=ownership["owner_bidang_id"],
        created_at=project.created_at,
        members=project.members or [],
        task_count=task_count,
        documents=documents,
        owner_division_code=ownership["owner_division_code"],
        owner_division_name=ownership["owner_division_name"],
        owner_bidang_code=ownership["owner_bidang_code"],
        owner_bidang_name=ownership["owner_bidang_name"],
        is_classified=ownership["is_classified"],
        ownership_classified_at=ownership["ownership_classified_at"],
    )


def _load_project(db: Session, project_id: int, *, with_documents: bool = False) -> Project:
    opts = [
        joinedload(Project.members).joinedload(TeamMember.user),
        joinedload(Project.owner_division),
        joinedload(Project.owner_bidang),
    ]
    if with_documents:
        opts.append(joinedload(Project.documents))
    project = db.scalar(
        select(Project)
        .options(*opts)
        .where(Project.id == project_id)
    )
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


@router.get("/scope-status")
def project_scope_status(
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.view")),
) -> dict:
    return org_scope.scope_status(db, user)


def _workspace_label(bidang_name: str) -> str:
    name = (bidang_name or "").strip()
    for prefix in ("Pemimpin Bidang ", "Bidang "):
        if name.lower().startswith(prefix.lower()):
            return name[len(prefix) :].strip() or name
    return name


@router.get("/workspaces")
def list_project_workspaces(
    division_id: int | None = Query(default=None, ge=1),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.view")),
) -> dict:
    """Workspace = Bidang under the user's org scope.

    - Admin / Direksi: semua Divisi (atau filter topbar)
    - Pemimpin Divisi: Divisi yang dipimpin
    - Bidang / Staff: Divisi penempatan, lalu Bidang dibatasi ke penempatan / yang dipimpin
    """
    ctx = org_scope.load_user_org_context(db, user)
    resolved_division = resolve_workspace_division_id(db, user, division_id)

    if ctx.sees_all_org:
        all_division_ids = set(
            db.scalars(select(Division.id).where(Division.is_active.is_(True))).all()
        )
        division_ids = (
            {int(resolved_division)}
            if resolved_division is not None
            else set(all_division_ids)
        )
    elif ctx.led_division_ids:
        division_ids = set(ctx.led_division_ids)
        if resolved_division is not None and int(resolved_division) in division_ids:
            division_ids = {int(resolved_division)}
    elif ctx.primary_division_id:
        division_ids = {int(ctx.primary_division_id)}
    else:
        division_ids = set()

    if not division_ids:
        return {
            "enabled": False,
            "is_admin": bool(ctx.is_admin),
            "sees_all_org": bool(ctx.sees_all_org),
            "division": None,
            "filter_division_id": resolved_division,
            "items": [],
            "summary": {
                "total": 0,
                "bidang": 0,
                "division": 0,
                "unassigned": 0,
                "planning": 0,
                "in_progress": 0,
                "completed": 0,
            },
            "note": "Belum ada penempatan Divisi/Bidang atau kepemimpinan unit.",
        }

    divisions = list(
        db.scalars(
            select(Division)
            .where(Division.id.in_(division_ids), Division.is_active.is_(True))
            .order_by(Division.name.asc())
        ).all()
    )
    bidangs = list(
        db.scalars(
            select(Bidang)
            .where(Bidang.division_id.in_(division_ids), Bidang.is_active.is_(True))
            .order_by(Bidang.name.asc())
        ).all()
    )
    # Bidang/Staff: jangan tampilkan semua Bidang di Divisi — hanya unit sendiri / yang dipimpin.
    if not ctx.sees_all_org and not ctx.led_division_ids:
        allowed_bidang_ids = set(ctx.led_bidang_ids)
        if ctx.primary_bidang_id:
            allowed_bidang_ids.add(int(ctx.primary_bidang_id))
        bidangs = [b for b in bidangs if b.id in allowed_bidang_ids]
    bidang_ids = [b.id for b in bidangs] or [-1]
    counts = {
        int(bidang_id): int(count)
        for bidang_id, count in db.execute(
            select(Project.owner_bidang_id, func.count())
            .where(
                Project.owner_type == ProjectOwnerType.bidang.value,
                Project.owner_bidang_id.in_(bidang_ids),
            )
            .group_by(Project.owner_bidang_id)
        ).all()
        if bidang_id is not None
    }
    progress_avgs = {
        int(bidang_id): float(avg or 0)
        for bidang_id, avg in db.execute(
            select(Project.owner_bidang_id, func.avg(Project.progress))
            .where(
                Project.owner_type == ProjectOwnerType.bidang.value,
                Project.owner_bidang_id.in_(bidang_ids),
            )
            .group_by(Project.owner_bidang_id)
        ).all()
        if bidang_id is not None
    }

    scoped_div_ids = list(division_ids) or [-1]
    division_scope = Project.owner_division_id.in_(scoped_div_ids)

    # Global viewer summary: all projects when "Semua Divisi", else scoped to selected division.
    if ctx.sees_all_org and resolved_division is None:
        total_projects = int(db.scalar(select(func.count()).select_from(Project)) or 0)
        division_owned = int(
            db.scalar(
                select(func.count()).select_from(Project).where(
                    Project.owner_type == ProjectOwnerType.division.value
                )
            )
            or 0
        )
        unassigned = int(
            db.scalar(
                select(func.count()).select_from(Project).where(
                    or_(
                        Project.owner_type.is_(None),
                        Project.owner_type == "",
                        Project.owner_type == ProjectOwnerType.unassigned.value,
                    )
                )
            )
            or 0
        )
        bidang_owned = int(
            db.scalar(
                select(func.count()).select_from(Project).where(
                    Project.owner_type == ProjectOwnerType.bidang.value
                )
            )
            or 0
        )
        status_q = select(Project.status, func.count()).group_by(Project.status)
    elif ctx.sees_all_org:
        total_projects = int(
            db.scalar(select(func.count()).select_from(Project).where(division_scope)) or 0
        )
        division_owned = int(
            db.scalar(
                select(func.count())
                .select_from(Project)
                .where(
                    Project.owner_type == ProjectOwnerType.division.value,
                    division_scope,
                )
            )
            or 0
        )
        unassigned = 0
        bidang_owned = sum(counts.values())
        status_q = (
            select(Project.status, func.count())
            .where(division_scope)
            .group_by(Project.status)
        )
    else:
        visible = org_scope.project_visibility_filter(db, user)
        total_q = (
            select(func.count()).select_from(Project).where(division_scope)
        )
        division_q = (
            select(func.count())
            .select_from(Project)
            .where(
                Project.owner_type == ProjectOwnerType.division.value,
                division_scope,
            )
        )
        if visible is not None:
            total_q = total_q.where(visible)
            division_q = division_q.where(visible)
        total_projects = int(db.scalar(total_q) or 0)
        division_owned = int(db.scalar(division_q) or 0)
        unassigned = 0
        bidang_owned = sum(counts.values())
        status_q = select(Project.status, func.count()).where(division_scope).group_by(Project.status)
        if visible is not None:
            status_q = status_q.where(visible)

    leaders = {}
    leader_ids = [b.leader_user_id for b in bidangs if b.leader_user_id]
    if leader_ids:
        for u in db.scalars(select(User).where(User.id.in_(leader_ids))).all():
            leaders[u.id] = u.name

    items = [
        {
            "id": b.id,
            "kind": "bidang",
            "code": b.code,
            "name": b.name,
            "label": _workspace_label(b.name),
            "division_id": b.division_id,
            "division_name": next((d.name for d in divisions if d.id == b.division_id), ""),
            "leader_user_id": b.leader_user_id,
            "leader_name": leaders.get(b.leader_user_id) if b.leader_user_id else None,
            "project_count": counts.get(b.id, 0),
            "progress_avg": round(progress_avgs.get(b.id, 0.0), 1),
        }
        for b in bidangs
    ]

    status_rows = {row[0]: int(row[1]) for row in db.execute(status_q).all()}
    planning = int(status_rows.get(ProjectStatus.backlog, 0))
    in_progress = sum(
        int(status_rows.get(s, 0))
        for s in (
            ProjectStatus.dev,
            ProjectStatus.sit,
            ProjectStatus.uat,
            ProjectStatus.to,
            ProjectStatus.izin,
        )
    )
    completed = int(status_rows.get(ProjectStatus.release, 0))

    primary = None
    if resolved_division is not None:
        primary = next((d for d in divisions if d.id == int(resolved_division)), None)
    if primary is None:
        primary = divisions[0] if divisions else None
    return {
        "enabled": True,
        "is_admin": bool(ctx.is_admin),
        "sees_all_org": bool(ctx.sees_all_org),
        "filter_division_id": resolved_division,
        "division": (
            {"id": primary.id, "code": primary.code, "name": primary.name}
            if primary
            else None
        ),
        "summary": {
            "total": total_projects,
            "bidang": bidang_owned,
            "division": division_owned,
            "unassigned": unassigned,
            "planning": planning,
            "in_progress": in_progress,
            "completed": completed,
        },
        "items": items,
    }


@router.get("/unassigned", response_model=ProjectListResponse)
def list_unassigned_projects(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(require_user),
) -> ProjectListResponse:
    """Administrator workflow: classify legacy projects without ownership."""
    if user.role != "Admin":
        raise HTTPException(status_code=403, detail="Hanya Administrator yang dapat mengelola project belum diklasifikasi")
    filters = [
        or_(
            Project.owner_type == "unassigned",
            Project.owner_type.is_(None),
            Project.owner_type == "",
        )
    ]
    total = db.scalar(select(func.count()).select_from(Project).where(*filters)) or 0
    pages = max(1, (int(total) + page_size - 1) // page_size)
    page = min(page, pages)
    projects = list(
        db.scalars(
            select(Project)
            .options(
                selectinload(Project.members).selectinload(TeamMember.user),
                joinedload(Project.owner_division),
                joinedload(Project.owner_bidang),
            )
            .where(*filters)
            .order_by(Project.name.asc(), Project.id.asc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
        .unique()
        .all()
    )
    counts = _task_count_map(db, [p.id for p in projects])
    return ProjectListResponse(
        items=[_to_out(p, counts.get(p.id, 0), list_mode=True) for p in projects],
        total=int(total),
        page=page,
        page_size=page_size,
        pages=pages,
    )


@router.get("/stats", response_model=ProjectStats)
def project_stats(
    q: str | None = Query(default=None),
    status_filter: ProjectStatus | None = Query(default=None, alias="status"),
    owner_type: str | None = Query(default=None),
    owner_division_id: int | None = Query(default=None),
    owner_bidang_id: int | None = Query(default=None),
    work_category: str | None = Query(default=None),
    launch_year: int | None = Query(default=None, ge=2000, le=2100),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.view")),
) -> ProjectStats:
    filters = []
    scope = org_scope.project_visibility_filter(db, user)
    if scope is not None:
        filters.append(scope)
    if status_filter:
        filters.append(Project.status == status_filter)
    if owner_type:
        filters.append(Project.owner_type == owner_type.strip())
    if owner_division_id is not None:
        filters.append(Project.owner_division_id == owner_division_id)
    if owner_bidang_id is not None:
        filters.append(Project.owner_bidang_id == owner_bidang_id)
    category = (work_category or "").strip()
    if category:
        known = ALLOWED_WORK_CATEGORIES | LEGACY_WORK_CATEGORIES
        if category not in known:
            raise HTTPException(status_code=400, detail="Klasifikasi project tidak valid")
        filters.append(cast(Project.work_categories, JSONB).contains([category]))
    if launch_year is not None:
        # Tahun luncuran diambil dari rentang start_date–end_date project
        filters.append(
            and_(
                extract("year", Project.start_date) <= launch_year,
                extract("year", Project.end_date) >= launch_year,
            )
        )
    if q:
        like = f"%{q.strip()}%"
        filters.append(
            or_(
                Project.name.ilike(like),
                Project.description.ilike(like),
                Project.pic.ilike(like),
            )
        )

    stmt = select(Project.status, func.count()).group_by(Project.status)
    if filters:
        stmt = stmt.where(*filters)
    rows = db.execute(stmt).all()
    by_status = {row[0]: int(row[1]) for row in rows}
    planning = by_status.get(ProjectStatus.backlog, 0)
    in_progress = sum(
        by_status.get(s, 0)
        for s in (
            ProjectStatus.dev,
            ProjectStatus.sit,
            ProjectStatus.uat,
            ProjectStatus.to,
            ProjectStatus.izin,
        )
    )
    completed = by_status.get(ProjectStatus.release, 0)
    total = sum(by_status.values())
    return ProjectStats(
        total=total,
        planning=planning,
        in_progress=in_progress,
        completed=completed,
    )


@router.get("", response_model=ProjectListResponse)
def list_projects(
    q: str | None = Query(default=None),
    status_filter: ProjectStatus | None = Query(default=None, alias="status"),
    owner_type: str | None = Query(default=None),
    owner_division_id: int | None = Query(default=None),
    owner_bidang_id: int | None = Query(default=None),
    work_category: str | None = Query(default=None),
    launch_year: int | None = Query(default=None, ge=2000, le=2100),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.view")),
) -> ProjectListResponse:
    filters = []
    scope = org_scope.project_visibility_filter(db, user)
    if scope is not None:
        filters.append(scope)
    if status_filter:
        filters.append(Project.status == status_filter)
    if owner_type:
        filters.append(Project.owner_type == owner_type.strip())
    if owner_division_id is not None:
        filters.append(Project.owner_division_id == owner_division_id)
    if owner_bidang_id is not None:
        filters.append(Project.owner_bidang_id == owner_bidang_id)
    category = (work_category or "").strip()
    if category:
        known = ALLOWED_WORK_CATEGORIES | LEGACY_WORK_CATEGORIES
        if category not in known:
            raise HTTPException(status_code=400, detail="Klasifikasi project tidak valid")
        # work_categories is a JSON array; match projects that include the selected value.
        filters.append(cast(Project.work_categories, JSONB).contains([category]))
    if launch_year is not None:
        # Tahun luncuran diambil dari rentang start_date–end_date project
        filters.append(
            and_(
                extract("year", Project.start_date) <= launch_year,
                extract("year", Project.end_date) >= launch_year,
            )
        )
    if q:
        like = f"%{q.strip()}%"
        filters.append(
            or_(
                Project.name.ilike(like),
                Project.description.ilike(like),
                Project.pic.ilike(like),
            )
        )

    count_stmt = select(func.count()).select_from(Project)
    if filters:
        count_stmt = count_stmt.where(*filters)
    total = db.scalar(count_stmt) or 0
    pages = max(1, (total + page_size - 1) // page_size)
    page = min(page, pages)
    offset = (page - 1) * page_size

    stmt = select(Project).options(
        # selectinload avoids JOIN multiplication that slows paginated lists
        selectinload(Project.members).selectinload(TeamMember.user),
        joinedload(Project.owner_division),
        joinedload(Project.owner_bidang),
    )
    if filters:
        stmt = stmt.where(*filters)
    projects = list(
        db.scalars(
            stmt.order_by(Project.name.asc(), Project.id.asc()).offset(offset).limit(page_size)
        )
        .unique()
        .all()
    )
    counts = _task_count_map(db, [p.id for p in projects])
    return ProjectListResponse(
        items=[_to_out(p, counts.get(p.id, 0), list_mode=True) for p in projects],
        total=total,
        page=page,
        page_size=page_size,
        pages=pages,
    )


@router.get("/{project_id}", response_model=ProjectOut)
def get_project(
    project_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.view")),
) -> ProjectOut:
    project = _load_project(db, project_id, with_documents=True)
    org_scope.require_project_view(db, user, project)
    counts = _task_count_map(db, [project.id])
    return _to_out(project, counts.get(project.id, 0), with_documents=True)


@router.get("/{project_id}/notes", response_model=list[ProjectTaskNoteOut])
def list_project_notes(
    project_id: int,
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.view")),
) -> list[ProjectTaskNoteOut]:
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    org_scope.require_project_view(db, user, project)

    notes = (
        db.scalars(
            select(TaskNote)
            .join(Task, Task.id == TaskNote.task_id)
            .options(joinedload(TaskNote.author), joinedload(TaskNote.task))
            .where(Task.project_id == project_id)
            .order_by(TaskNote.created_at.desc())
            .limit(limit)
        )
        .unique()
        .all()
    )
    return [
        ProjectTaskNoteOut(
            id=note.id,
            task_id=note.task_id,
            body=note.body,
            kind=note.kind or "problem",
            author_id=note.author_id,
            author_name=note.author.name if note.author else None,
            created_at=note.created_at,
            task_title=note.task.title if note.task else f"Task #{note.task_id}",
            task_status=note.task.status if note.task else None,
        )
        for note in notes
    ]


@router.get("/{project_id}/task-documents", response_model=list[ProjectTaskDocumentOut])
def list_project_task_documents(
    project_id: int,
    limit: int = Query(default=200, ge=1, le=500),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.view")),
) -> list[ProjectTaskDocumentOut]:
    """Aggregate all task attachments under a project for the workspace view."""
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    org_scope.require_project_view(db, user, project)

    rows = (
        db.scalars(
            select(TaskDocument)
            .join(Task, Task.id == TaskDocument.task_id)
            .options(joinedload(TaskDocument.task))
            .where(Task.project_id == project_id)
            .order_by(TaskDocument.created_at.desc(), TaskDocument.id.desc())
            .limit(limit)
        )
        .unique()
        .all()
    )
    out: list[ProjectTaskDocumentOut] = []
    for row in rows:
        base = task_docs_svc.document_to_out(row)
        task = row.task
        out.append(
            ProjectTaskDocumentOut(
                **base.model_dump(),
                task_title=task.title if task else f"Task #{row.task_id}",
                task_status=task.status if task else None,
                task_category=task.category if task else None,
            )
        )
    return out


@router.post("", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
def create_project(
    payload: ProjectCreate,
    request: Request,
    db: Session = Depends(get_db),
    current: User = Depends(require_permission("projects.manage")),
) -> ProjectOut:
    if not org_scope.can_create_project(db, current):
        raise HTTPException(status_code=403, detail="Tidak berwenang membuat project")

    # Prefer ownership chosen on the form; fall back to creator placement when blank.
    owner_type = (payload.owner_type or "").strip() or "unassigned"
    owner_division_id = payload.owner_division_id
    owner_bidang_id = payload.owner_bidang_id
    if owner_type == "unassigned" and not owner_division_id and not owner_bidang_id:
        owner_type, owner_division_id, owner_bidang_id = org_scope.ownership_from_user_placement(
            db, current
        )
    try:
        owner_type, owner_division_id, owner_bidang_id = org_scope.validate_and_normalize_ownership(
            db,
            owner_type=owner_type,
            owner_division_id=owner_division_id,
            owner_bidang_id=owner_bidang_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    developed_by = (payload.developed_by or "").strip() or None
    if developed_by and developed_by not in {"internal", "vendor", "blanket_mandays"}:
        raise HTTPException(status_code=400, detail="Nilai developed_by tidak valid")

    work_type, work_categories, rbb_year, rbb_program_ref = _normalize_work_classification(
        db,
        work_type=payload.work_type,
        work_categories=payload.work_categories,
        rbb_year=payload.rbb_year,
        rbb_program_ref=payload.rbb_program_ref,
        require_complete=True,
    )

    # Creator is always the first team member (org-scope visibility + ownership of the row).
    member_ids = list(
        dict.fromkeys(
            [current.id, *[mid for mid in (payload.member_ids or []) if mid != current.id]]
        )
    )
    pic_names: list[str] = []
    creator_name = (current.name or "").strip()
    if creator_name:
        pic_names.append(creator_name)
    for part in str(payload.pic or "").split(","):
        name = part.strip()
        if name and name.lower() not in {n.lower() for n in pic_names}:
            pic_names.append(name)
    pic_value = ", ".join(pic_names)

    project = Project(
        name=payload.name,
        description=payload.description,
        pic=pic_value,
        # Status follows task progress; new projects always start in backlog.
        status=ProjectStatus.backlog,
        progress=0,
        color=payload.color,
        start_date=payload.start_date,
        end_date=payload.end_date,
        developed_by=developed_by,
        budget=payload.budget,
        negotiation=payload.negotiation,
        work_type=work_type,
        work_categories=work_categories,
        rbb_year=rbb_year,
        rbb_program_ref=rbb_program_ref,
        owner_type=owner_type,
        owner_division_id=owner_division_id,
        owner_bidang_id=owner_bidang_id,
    )
    if owner_type != "unassigned":
        from datetime import datetime, timezone

        project.ownership_classified_at = datetime.now(timezone.utc)
        project.ownership_classified_by_id = current.id
    db.add(project)
    db.flush()

    users_by_id = {
        u.id: u
        for u in db.scalars(select(User).where(User.id.in_(member_ids))).all()
        if u.is_active
    }
    for user_id in member_ids:
        member = users_by_id.get(user_id)
        if not member:
            continue
        db.add(TeamMember(project_id=project.id, user_id=member.id, role=member.role))

    recalculate_project_progress(db, project.id)
    db.commit()
    loaded = _load_project(db, project.id)
    counts = _task_count_map(db, [loaded.id])
    write_audit_log(
        db,
        action="project_created",
        success=True,
        actor=current,
        message=f"Project {loaded.name} dibuat",
        request=request,
        meta={
            "project_id": loaded.id,
            "owner_type": loaded.owner_type,
            "owner_division_id": loaded.owner_division_id,
            "owner_bidang_id": loaded.owner_bidang_id,
            "member_ids": member_ids,
        },
    )
    return _to_out(loaded, counts.get(loaded.id, 0))


@router.patch("/{project_id}", response_model=ProjectOut)
def update_project(
    project_id: int,
    payload: ProjectUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current: User = Depends(require_permission("projects.manage")),
) -> ProjectOut:
    project = _load_project(db, project_id)
    org_scope.require_project_manage(db, current, project)
    data = payload.model_dump(exclude_unset=True)
    member_ids = data.pop("member_ids", None)
    data.pop("progress", None)  # progress is derived from task statuses
    data.pop("status", None)  # status is derived from task progress
    ownership_keys = {"owner_type", "owner_division_id", "owner_bidang_id"}
    ownership_touch = any(k in data for k in ownership_keys)
    owner_type = data.pop("owner_type", None)
    owner_division_id = data.pop("owner_division_id", None)
    owner_bidang_id = data.pop("owner_bidang_id", None)

    if "developed_by" in data:
        developed_by = (data.get("developed_by") or "").strip() or None
        if developed_by and developed_by not in {"internal", "vendor", "blanket_mandays"}:
            raise HTTPException(status_code=400, detail="Nilai developed_by tidak valid")
        data["developed_by"] = developed_by

    work_fields_touch = any(
        k in data for k in ("work_type", "work_categories", "rbb_year", "rbb_program_ref")
    )
    if work_fields_touch:
        next_work_type = data["work_type"] if "work_type" in data else getattr(project, "work_type", None)
        next_categories = (
            data["work_categories"]
            if "work_categories" in data
            else (getattr(project, "work_categories", None) or [])
        )
        next_rbb_year = data["rbb_year"] if "rbb_year" in data else getattr(project, "rbb_year", None)
        next_rbb_ref = (
            data["rbb_program_ref"]
            if "rbb_program_ref" in data
            else getattr(project, "rbb_program_ref", None)
        )
        current_wt = (getattr(project, "work_type", None) or "").strip() or None
        work_type, work_categories, rbb_year, rbb_program_ref = _normalize_work_classification(
            db,
            work_type=next_work_type,
            work_categories=next_categories,
            rbb_year=next_rbb_year,
            rbb_program_ref=next_rbb_ref,
            require_complete=True,
            allow_extra_work_types={current_wt} if current_wt else None,
        )
        data["work_type"] = work_type
        data["work_categories"] = work_categories
        data["rbb_year"] = rbb_year
        data["rbb_program_ref"] = rbb_program_ref

    for key, value in data.items():
        setattr(project, key, value)

    if ownership_touch:
        try:
            org_scope.apply_project_ownership(
                db,
                project,
                owner_type=owner_type if owner_type is not None else (project.owner_type or "unassigned"),
                owner_division_id=owner_division_id if "owner_division_id" in payload.model_fields_set else project.owner_division_id,
                owner_bidang_id=owner_bidang_id if "owner_bidang_id" in payload.model_fields_set else project.owner_bidang_id,
                actor=current,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    previous_member_ids = [m.user_id for m in (project.members or [])]
    if member_ids is not None:
        project.members.clear()
        db.flush()
        users = db.scalars(select(User).where(User.id.in_(member_ids))).all()
        for member in users:
            if not member.is_active:
                continue
            db.add(TeamMember(project_id=project.id, user_id=member.id, role=member.role))

    recalculate_project_progress(db, project.id)
    db.commit()
    loaded = _load_project(db, project.id)
    counts = _task_count_map(db, [loaded.id])
    if member_ids is not None and sorted(previous_member_ids) != sorted(member_ids):
        write_audit_log(
            db,
            action="project_membership_changed",
            success=True,
            actor=current,
            message=f"Keanggotaan project {loaded.name} diubah",
            request=request,
            meta={
                "project_id": loaded.id,
                "from_member_ids": previous_member_ids,
                "to_member_ids": member_ids,
            },
        )
    return _to_out(loaded, counts.get(loaded.id, 0))


@router.post("/{project_id}/invites")
def invite_project_members(
    project_id: int,
    payload: ProjectInviteRequest,
    request: Request,
    db: Session = Depends(get_db),
    current: User = Depends(require_permission("projects.manage")),
) -> dict:
    project = _load_project(db, project_id)
    org_scope.require_project_manage(db, current, project)
    emails = normalize_invite_emails(payload.emails)
    if not emails:
        raise HTTPException(status_code=400, detail="Masukkan minimal satu email valid")
    if len(emails) > 20:
        raise HTTPException(status_code=400, detail="Maksimal 20 email per undangan")

    results = invite_emails_to_project(
        db,
        project=project,
        emails=emails,
        inviter=current,
    )
    db.commit()
    loaded = _load_project(db, project_id)
    counts = _task_count_map(db, [loaded.id])
    ok_count = sum(1 for r in results if r.get("ok"))
    write_audit_log(
        db,
        action="project_invites_sent",
        success=ok_count > 0,
        actor=current,
        message=f"Undangan project {project.name}: {ok_count}/{len(results)} berhasil",
        request=request,
        meta={"project_id": project.id, "results": results},
    )
    return {
        "ok": ok_count > 0,
        "results": results,
        "project": _to_out(loaded, counts.get(loaded.id, 0), with_documents=True),
    }


@router.put("/{project_id}/ownership", response_model=ProjectOut)
def classify_project_ownership(
    project_id: int,
    payload: ProjectOwnershipUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current: User = Depends(require_user),
) -> ProjectOut:
    """Administrator-only classification of legacy / unassigned projects."""
    if current.role != "Admin":
        raise HTTPException(status_code=403, detail="Hanya Administrator yang dapat mengklasifikasi kepemilikan project")
    project = _load_project(db, project_id)
    before = org_scope.ownership_summary(project)
    try:
        org_scope.apply_project_ownership(
            db,
            project,
            owner_type=payload.owner_type,
            owner_division_id=payload.owner_division_id,
            owner_bidang_id=payload.owner_bidang_id,
            actor=current,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    db.commit()
    loaded = _load_project(db, project.id)
    after = org_scope.ownership_summary(loaded)
    write_audit_log(
        db,
        action="project_ownership_classified",
        success=True,
        actor=current,
        message=f"Kepemilikan project {loaded.name} diklasifikasi",
        request=request,
        meta={"project_id": loaded.id, "before": before, "after": after},
    )
    counts = _task_count_map(db, [loaded.id])
    return _to_out(loaded, counts.get(loaded.id, 0))


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    project_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_admin_role),
) -> None:
    project = _load_project(db, project_id)
    if not org_scope.can_delete_project(db, user, project):
        raise HTTPException(status_code=403, detail="Hanya Admin yang dapat menghapus project")
    db.delete(project)
    db.commit()
    docs_svc.delete_project_files(project_id)


@router.get("/{project_id}/documents", response_model=list[ProjectDocumentOut])
def list_project_documents(
    project_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.view")),
) -> list[ProjectDocumentOut]:
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    org_scope.require_project_view(db, user, project)
    return docs_svc.list_documents(db, project_id)


@router.post("/{project_id}/documents", response_model=list[ProjectDocumentOut], status_code=status.HTTP_201_CREATED)
async def upload_project_documents(
    project_id: int,
    files: list[UploadFile] = File(...),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.manage")),
) -> list[ProjectDocumentOut]:
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    org_scope.require_project_manage(db, user, project)
    return await docs_svc.save_uploads(db, project_id=project_id, files=files, user=user)


@router.post(
    "/{project_id}/documents/url",
    response_model=ProjectDocumentOut,
    status_code=status.HTTP_201_CREATED,
)
def add_project_document_url(
    project_id: int,
    payload: ProjectDocumentUrlCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.manage")),
) -> ProjectDocumentOut:
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    org_scope.require_project_manage(db, user, project)
    return docs_svc.save_url(
        db,
        project_id=project_id,
        url=payload.url,
        title=payload.title,
        user=user,
    )


@router.get("/{project_id}/documents/{document_id}/download")
def download_project_document(
    project_id: int,
    document_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.view")),
):
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    org_scope.require_project_view(db, user, project)
    doc = db.scalar(
        select(ProjectDocument).where(
            ProjectDocument.id == document_id,
            ProjectDocument.project_id == project_id,
        )
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Dokumen tidak ditemukan")
    if (doc.kind or "file") == "url" and doc.external_url:
        return RedirectResponse(url=doc.external_url, status_code=302)
    path = docs_svc.resolve_file_path(doc)
    safe_name = quote(doc.original_name or "document")
    return FileResponse(
        path=path,
        filename=doc.original_name,
        media_type=doc.content_type or "application/octet-stream",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{safe_name}",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.delete("/{project_id}/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project_document(
    project_id: int,
    document_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.manage")),
) -> None:
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    org_scope.require_project_manage(db, user, project)
    doc = db.scalar(
        select(ProjectDocument).where(
            ProjectDocument.id == document_id,
            ProjectDocument.project_id == project_id,
        )
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Dokumen tidak ditemukan")
    docs_svc.delete_document(db, doc)


def _require_project_for_discussion(db: Session, user: User, project_id: int) -> Project:
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    org_scope.require_project_view(db, user, project)
    return project


@router.get("/{project_id}/discussion", response_model=DiscussionListResponse)
def list_project_discussion(
    project_id: int,
    after_id: int | None = Query(default=None),
    before_id: int | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.view")),
) -> DiscussionListResponse:
    _require_project_for_discussion(db, user, project_id)
    return discussion_svc.list_messages(
        db,
        project_id=project_id,
        current_user_id=user.id,
        after_id=after_id,
        before_id=before_id,
        limit=limit,
    )


@router.post(
    "/{project_id}/discussion",
    response_model=DiscussionMessageOut,
    status_code=status.HTTP_201_CREATED,
)
async def post_project_discussion(
    project_id: int,
    body: str = Form(default=""),
    parent_id: str | None = Form(default=None),
    mention_ids: str = Form(default="[]"),
    files: list[UploadFile] | None = File(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.view")),
) -> DiscussionMessageOut:
    _require_project_for_discussion(db, user, project_id)
    parsed_parent: int | None = None
    if parent_id not in (None, ""):
        try:
            parsed_parent = int(parent_id)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="parent_id tidak valid") from None
    try:
        parsed_mentions = json.loads(mention_ids or "[]")
        if not isinstance(parsed_mentions, list):
            raise ValueError("mention_ids must be a list")
        mention_list = [int(x) for x in parsed_mentions]
    except (TypeError, ValueError, json.JSONDecodeError):
        raise HTTPException(status_code=400, detail="Format mention_ids tidak valid") from None
    return await discussion_svc.create_message(
        db,
        project_id=project_id,
        author=user,
        body=body,
        parent_id=parsed_parent,
        mention_ids=mention_list,
        files=files or [],
    )


@router.delete("/{project_id}/discussion/{message_id}", response_model=DiscussionMessageOut)
def delete_project_discussion_message(
    project_id: int,
    message_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.view")),
) -> DiscussionMessageOut:
    _require_project_for_discussion(db, user, project_id)
    can_manage = org_scope.can_manage_project(db, user, db.get(Project, project_id))
    return discussion_svc.soft_delete_message(
        db,
        project_id=project_id,
        message_id=message_id,
        actor=user,
        can_manage=can_manage,
    )


@router.post(
    "/{project_id}/discussion/{message_id}/reactions",
    response_model=DiscussionMessageOut,
)
def react_project_discussion_message(
    project_id: int,
    message_id: int,
    payload: DiscussionReactionCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.view")),
) -> DiscussionMessageOut:
    _require_project_for_discussion(db, user, project_id)
    return discussion_svc.toggle_reaction(
        db,
        project_id=project_id,
        message_id=message_id,
        user=user,
        emoji=payload.emoji,
    )


@router.get("/{project_id}/discussion/attachments/{attachment_id}")
def download_discussion_attachment(
    project_id: int,
    attachment_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("projects.view")),
):
    _require_project_for_discussion(db, user, project_id)
    att = db.get(ProjectDiscussionAttachment, attachment_id)
    if not att:
        raise HTTPException(status_code=404, detail="Lampiran tidak ditemukan")
    message = discussion_svc.get_message(db, project_id, att.message_id)
    if not message or message.project_id != project_id:
        raise HTTPException(status_code=404, detail="Lampiran tidak ditemukan")
    path = discussion_svc.resolve_attachment_path(att, project_id)
    safe_name = quote(att.original_name or "attachment")
    inline = (att.kind or "") == "image"
    return FileResponse(
        path=path,
        filename=att.original_name,
        media_type=att.content_type or "application/octet-stream",
        headers={
            "Content-Disposition": (
                f"{'inline' if inline else 'attachment'}; filename*=UTF-8''{safe_name}"
            ),
            "X-Content-Type-Options": "nosniff",
        },
    )
