from __future__ import annotations

from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session, selectinload

from app.models.models import (
    AppNotification,
    Bidang,
    Division,
    Project,
    ProjectDiscussionMention,
    User,
)
from app.schemas.schemas import MentionNotificationListResponse, MentionNotificationOut

KIND_MENTION = "mention"
KIND_DISCUSSION = "discussion"
KIND_TASK_NOTE = "task_note"
KIND_TICKET_ASSIGN = "ticket_assign"
KIND_TASK_CREATED = "task_created"
KIND_TASK_STATUS = "task_status"
KIND_SPRINT_STATUS = "sprint_status"

ENTITY_DISCUSSION = "discussion_message"
ENTITY_TASK_NOTE = "task_note"
ENTITY_TICKET = "ticket"
ENTITY_TASK = "task"
ENTITY_SPRINT = "sprint"

KIND_LABELS = {
    KIND_MENTION: "Mention",
    KIND_DISCUSSION: "Diskusi project",
    KIND_TASK_NOTE: "Catatan task",
    KIND_TICKET_ASSIGN: "Tiket baru",
    KIND_TASK_CREATED: "Task baru",
    KIND_TASK_STATUS: "Status task",
    KIND_SPRINT_STATUS: "Status sprint",
}

TASK_STATUS_LABELS = {
    "todo": "To Do",
    "in_progress": "In Progress",
    "review": "Review",
    "done": "Done",
}

SPRINT_STATUS_LABELS = {
    "planned": "Planned",
    "active": "Active",
    "done": "Done",
}


def _preview(text: str, limit: int = 140) -> str:
    clean = " ".join(str(text or "").split())
    if len(clean) <= limit:
        return clean
    return clean[: limit - 1].rstrip() + "…"


def project_org_leader_ids(db: Session, project: Project | None) -> set[int]:
    """Resolve pimpinan bidang + divisi for a project's ownership."""
    if not project:
        return set()
    ids: set[int] = set()

    bidang_id = project.owner_bidang_id
    division_id = project.owner_division_id

    if bidang_id:
        bidang = db.get(Bidang, bidang_id)
        if bidang:
            if bidang.leader_user_id:
                ids.add(int(bidang.leader_user_id))
            division_id = division_id or bidang.division_id

    if division_id:
        division = db.get(Division, division_id)
        if division and division.leader_user_id:
            ids.add(int(division.leader_user_id))

    return ids


def create_notifications(
    db: Session,
    *,
    recipient_ids: set[int] | list[int],
    kind: str,
    project_id: int | None,
    actor_id: int | None,
    title: str,
    body: str,
    entity_type: str,
    entity_id: int,
    open_url: str,
) -> int:
    """Insert notifications for recipients; skip duplicates via unique constraint."""
    recipients = {int(uid) for uid in (recipient_ids or []) if int(uid) > 0}
    if actor_id:
        recipients.discard(int(actor_id))
    if not recipients:
        return 0

    preview = _preview(body)
    rows = [
        {
            "user_id": uid,
            "kind": kind,
            "project_id": project_id,
            "actor_id": actor_id,
            "title": (title or KIND_LABELS.get(kind, "Notifikasi"))[:220],
            "body_preview": preview,
            "entity_type": entity_type,
            "entity_id": int(entity_id),
            "open_url": (open_url or "")[:500],
        }
        for uid in sorted(recipients)
    ]
    stmt = (
        pg_insert(AppNotification)
        .values(rows)
        .on_conflict_do_nothing(constraint="uq_app_notification_target")
    )
    result = db.execute(stmt)
    return int(result.rowcount or 0)


def notify_discussion_activity(
    db: Session,
    *,
    project: Project,
    message_id: int,
    author: User,
    body: str,
    mention_user_ids: list[int] | set[int],
) -> None:
    mentioned = {int(uid) for uid in (mention_user_ids or []) if int(uid) > 0}
    mentioned.discard(int(author.id))
    leaders = project_org_leader_ids(db, project)
    leaders.discard(int(author.id))

    open_url = f"/chat?project_id={project.id}&focus_msg={message_id}"

    if mentioned:
        create_notifications(
            db,
            recipient_ids=mentioned,
            kind=KIND_MENTION,
            project_id=project.id,
            actor_id=author.id,
            title=f"Mention di {project.name}",
            body=body,
            entity_type=ENTITY_DISCUSSION,
            entity_id=message_id,
            open_url=f"{open_url}&notif_kind=mention",
        )

    # Leaders get a discussion alert unless they were already mentioned.
    leader_only = leaders - mentioned
    if leader_only:
        create_notifications(
            db,
            recipient_ids=leader_only,
            kind=KIND_DISCUSSION,
            project_id=project.id,
            actor_id=author.id,
            title=f"Diskusi baru di {project.name}",
            body=body or "(lampiran)",
            entity_type=ENTITY_DISCUSSION,
            entity_id=message_id,
            open_url=f"{open_url}&notif_kind=discussion",
        )


def notify_task_note(
    db: Session,
    *,
    project: Project,
    task_id: int,
    task_title: str,
    note_id: int,
    note_kind: str,
    author: User,
    body: str,
) -> None:
    leaders = project_org_leader_ids(db, project)
    leaders.discard(int(author.id))
    if not leaders:
        return

    kind_label = "Problem" if (note_kind or "problem") == "problem" else "Catatan"
    create_notifications(
        db,
        recipient_ids=leaders,
        kind=KIND_TASK_NOTE,
        project_id=project.id,
        actor_id=author.id,
        title=f"{kind_label} task · {project.name}",
        body=f"{task_title}: {body}",
        entity_type=ENTITY_TASK_NOTE,
        entity_id=note_id,
        open_url=f"/tasks?project_id={project.id}&task_id={task_id}&tab=notes",
    )


def notify_task_created(
    db: Session,
    *,
    project: Project,
    task_id: int,
    task_title: str,
    assignee_ids: list[int] | set[int] | None,
    actor: User,
) -> int:
    """Notify project leaders + assignees when a task is created (mobile/web)."""
    recipients = project_org_leader_ids(db, project)
    for uid in assignee_ids or []:
        if int(uid) > 0:
            recipients.add(int(uid))
    return create_notifications(
        db,
        recipient_ids=recipients,
        kind=KIND_TASK_CREATED,
        project_id=project.id,
        actor_id=actor.id if actor else None,
        title=f"Task baru · {project.name}",
        body=(task_title or f"Task #{task_id}").strip(),
        entity_type=ENTITY_TASK,
        entity_id=task_id,
        open_url=f"/tasks?project_id={project.id}&task_id={task_id}",
    )


def notify_task_status_changed(
    db: Session,
    *,
    project: Project,
    task_id: int,
    task_title: str,
    old_status: str,
    new_status: str,
    assignee_ids: list[int] | set[int] | None,
    actor: User,
) -> int:
    """Notify leaders + assignees when task status changes."""
    if (old_status or "") == (new_status or ""):
        return 0
    recipients = project_org_leader_ids(db, project)
    for uid in assignee_ids or []:
        if int(uid) > 0:
            recipients.add(int(uid))
    old_label = TASK_STATUS_LABELS.get(str(old_status), str(old_status))
    new_label = TASK_STATUS_LABELS.get(str(new_status), str(new_status))
    title_text = (task_title or f"Task #{task_id}").strip()
    return create_notifications(
        db,
        recipient_ids=recipients,
        kind=KIND_TASK_STATUS,
        project_id=project.id,
        actor_id=actor.id if actor else None,
        title=f"Status task · {project.name}",
        body=f"{title_text}: {old_label} → {new_label}",
        entity_type=ENTITY_TASK,
        entity_id=task_id,
        open_url=f"/tasks?project_id={project.id}&task_id={task_id}",
    )


def notify_sprint_status_changed(
    db: Session,
    *,
    project: Project,
    sprint_id: int,
    sprint_name: str,
    old_status: str,
    new_status: str,
    actor: User,
) -> int:
    if (old_status or "") == (new_status or ""):
        return 0
    recipients = project_org_leader_ids(db, project)
    old_label = SPRINT_STATUS_LABELS.get(str(old_status), str(old_status))
    new_label = SPRINT_STATUS_LABELS.get(str(new_status), str(new_status))
    name = (sprint_name or f"Sprint #{sprint_id}").strip()
    return create_notifications(
        db,
        recipient_ids=recipients,
        kind=KIND_SPRINT_STATUS,
        project_id=project.id,
        actor_id=actor.id if actor else None,
        title=f"Status sprint · {project.name}",
        body=f"{name}: {old_label} → {new_label}",
        entity_type=ENTITY_SPRINT,
        entity_id=sprint_id,
        open_url=f"/sprints?project_id={project.id}&sprint_id={sprint_id}",
    )


def notify_ticket_assigned(
    db: Session,
    *,
    project: Project | None,
    ticket_id: int,
    ticket_number: str,
    ticket_title: str,
    assignee_ids: list[int] | set[int],
    actor: User,
) -> int:
    """Bell notification for assignees when a ticket is created / assigned to them."""
    recipients = {int(uid) for uid in (assignee_ids or []) if int(uid) > 0}
    if not recipients:
        return 0
    project_name = project.name if project else "Project"
    project_id = project.id if project else None
    number = (ticket_number or f"#{ticket_id}").strip()
    title_text = (ticket_title or "Tiket").strip()
    return create_notifications(
        db,
        recipient_ids=recipients,
        kind=KIND_TICKET_ASSIGN,
        project_id=project_id,
        actor_id=actor.id if actor else None,
        title=f"Tiket baru · {project_name}",
        body=f"{number} — {title_text}",
        entity_type=ENTITY_TICKET,
        entity_id=ticket_id,
        open_url=f"/tickets/{ticket_id}",
    )


def _to_out(row: AppNotification) -> MentionNotificationOut:
    project = row.project
    actor = row.actor
    project_id = row.project_id or 0
    project_name = project.name if project else (f"Project #{project_id}" if project_id else "Project")
    kind = row.kind or KIND_MENTION
    return MentionNotificationOut(
        id=row.id,
        kind=kind,
        kind_label=KIND_LABELS.get(kind, "Notifikasi"),
        project_id=project_id,
        project_name=project_name,
        message_id=row.entity_id if row.entity_type == ENTITY_DISCUSSION else 0,
        entity_type=row.entity_type or "",
        entity_id=int(row.entity_id or 0),
        body_preview=row.body_preview or "",
        actor_name=actor.name if actor else "Pengguna",
        actor_avatar_url=actor.avatar_url if actor else "",
        actor_role=actor.role if actor else "",
        created_at=row.created_at or datetime.now(timezone.utc),
        is_read=row.read_at is not None,
        open_url=row.open_url
        or (
            f"/chat?project_id={project_id}&focus_msg={row.entity_id}"
            if row.entity_type == ENTITY_DISCUSSION
            else (
                f"/tickets/{row.entity_id}"
                if row.entity_type == ENTITY_TICKET and row.entity_id
                else (
                    f"/tasks?project_id={project_id}&task_id={row.entity_id}"
                    if row.entity_type == ENTITY_TASK and row.entity_id
                    else (
                        f"/sprints?project_id={project_id}&sprint_id={row.entity_id}"
                        if row.entity_type == ENTITY_SPRINT and row.entity_id
                        else "/tasks"
                    )
                )
            )
        ),
        title=row.title or KIND_LABELS.get(kind, "Notifikasi"),
    )


def _base_query(user_id: int):
    return (
        select(AppNotification)
        .where(AppNotification.user_id == user_id)
        .options(
            selectinload(AppNotification.actor),
            selectinload(AppNotification.project),
        )
    )


def list_notifications(
    db: Session,
    *,
    user: User,
    unread_only: bool = False,
    limit: int = 30,
) -> MentionNotificationListResponse:
    limit = max(1, min(int(limit or 30), 100))
    stmt = _base_query(user.id)
    if unread_only:
        stmt = stmt.where(AppNotification.read_at.is_(None))
    stmt = stmt.order_by(
        AppNotification.read_at.is_(None).desc(),
        AppNotification.created_at.desc(),
        AppNotification.id.desc(),
    ).limit(limit)

    rows = list(db.scalars(stmt).all())
    unread_count = (
        db.scalar(
            select(func.count())
            .select_from(AppNotification)
            .where(AppNotification.user_id == user.id, AppNotification.read_at.is_(None))
        )
        or 0
    )
    total = (
        db.scalar(
            select(func.count())
            .select_from(AppNotification)
            .where(AppNotification.user_id == user.id)
        )
        or 0
    )
    return MentionNotificationListResponse(
        items=[_to_out(row) for row in rows],
        unread_count=int(unread_count),
        total=int(total),
    )


def unread_count(db: Session, *, user_id: int) -> int:
    return int(
        db.scalar(
            select(func.count())
            .select_from(AppNotification)
            .where(AppNotification.user_id == user_id, AppNotification.read_at.is_(None))
        )
        or 0
    )


def _sync_discussion_mention_read(
    db: Session,
    *,
    user_id: int,
    message_id: int | None = None,
    mark_all: bool = False,
    now: datetime,
) -> None:
    """Keep chat unread_mentions badges in sync with bell read state."""
    stmt = select(ProjectDiscussionMention).where(
        ProjectDiscussionMention.user_id == user_id,
        ProjectDiscussionMention.read_at.is_(None),
    )
    if not mark_all:
        if not message_id:
            return
        stmt = stmt.where(ProjectDiscussionMention.message_id == message_id)
    rows = list(db.scalars(stmt).all())
    for row in rows:
        row.read_at = now


def mark_read(
    db: Session,
    *,
    user: User,
    notification_id: int | None = None,
    message_id: int | None = None,
    mark_all: bool = False,
) -> MentionNotificationListResponse:
    now = datetime.now(timezone.utc)
    if mark_all:
        rows = list(
            db.scalars(
                select(AppNotification).where(
                    AppNotification.user_id == user.id,
                    AppNotification.read_at.is_(None),
                )
            ).all()
        )
        for row in rows:
            row.read_at = now
        _sync_discussion_mention_read(db, user_id=user.id, mark_all=True, now=now)
        db.commit()
        return list_notifications(db, user=user, unread_only=True)

    if notification_id:
        row = db.get(AppNotification, notification_id)
        if not row or row.user_id != user.id:
            raise HTTPException(status_code=404, detail="Notifikasi tidak ditemukan")
        if row.read_at is None:
            row.read_at = now
            if row.entity_type == ENTITY_DISCUSSION and row.entity_id:
                _sync_discussion_mention_read(
                    db, user_id=user.id, message_id=int(row.entity_id), now=now
                )
            db.commit()
        return list_notifications(db, user=user, unread_only=True)

    if message_id:
        rows = list(
            db.scalars(
                select(AppNotification).where(
                    AppNotification.user_id == user.id,
                    AppNotification.entity_type == ENTITY_DISCUSSION,
                    AppNotification.entity_id == message_id,
                    AppNotification.read_at.is_(None),
                )
            ).all()
        )
        for row in rows:
            row.read_at = now
        _sync_discussion_mention_read(db, user_id=user.id, message_id=message_id, now=now)
        db.commit()
        return list_notifications(db, user=user, unread_only=True)

    raise HTTPException(status_code=400, detail="Parameter mark-read tidak valid")
