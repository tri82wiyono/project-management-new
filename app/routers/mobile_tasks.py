"""Mobile tasks — JWT Bearer only (list/detail/create/status/notes)."""

from __future__ import annotations

from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import Project, TaskStatus, User
from app.routers.tasks import create_task, create_task_note, get_task, list_task_notes, list_tasks, update_task
from app.schemas.schemas import TaskCreate, TaskNoteCreate, TaskNoteOut, TaskOut, TaskUpdate
from app.services import app_notifications as notif_svc
from app.services.mobile_deps import require_mobile_permission

router = APIRouter(prefix="/api/mobile/tasks", tags=["mobile-tasks"])

TASK_STATUS_FLOW = [
    TaskStatus.todo,
    TaskStatus.in_progress,
    TaskStatus.review,
    TaskStatus.done,
]


class MobileTaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str | None = None
    project_id: int
    sprint_id: int | None = None
    priority: Literal["low", "medium", "high"] = "medium"
    due_date: date | None = None
    assignee_id: int | None = None
    assignee_ids: list[int] = Field(default_factory=list)
    status: TaskStatus = TaskStatus.todo
    category: str = "General"


class MobileTaskStatusUpdate(BaseModel):
    status: TaskStatus


def _assignee_ids_from_task(task: TaskOut) -> list[int]:
    ids: list[int] = []
    for item in getattr(task, "assignees", None) or []:
        uid = getattr(item, "id", None)
        if uid:
            ids.append(int(uid))
    if not ids and getattr(task, "assignee_id", None):
        ids.append(int(task.assignee_id))
    return ids


@router.get("", response_model=list[TaskOut])
def mobile_list_tasks(
    project_id: int | None = None,
    sprint_id: int | None = None,
    unassigned_sprint: bool = Query(default=False),
    status_filter: TaskStatus | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("tasks.view")),
) -> list[TaskOut]:
    return list_tasks(
        project_id=project_id,
        sprint_id=sprint_id,
        unassigned_sprint=unassigned_sprint,
        status_filter=status_filter,
        db=db,
        user=user,
    )


@router.get("/{task_id}", response_model=TaskOut)
def mobile_get_task(
    task_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("tasks.view")),
) -> TaskOut:
    return get_task(task_id=task_id, db=db, user=user)


@router.post("", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
def mobile_create_task(
    payload: MobileTaskCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("tasks.manage")),
) -> TaskOut:
    """Tambah task dari mobile (bukan buat project)."""
    created = create_task(
        payload=TaskCreate(
            title=payload.title.strip(),
            description=payload.description,
            category=payload.category or "General",
            status=payload.status or TaskStatus.todo,
            priority=payload.priority,
            due_date=payload.due_date,
            project_id=payload.project_id,
            assignee_id=payload.assignee_id,
            assignee_ids=payload.assignee_ids or [],
            sprint_id=payload.sprint_id,
        ),
        db=db,
        user=user,
    )
    project = db.get(Project, created.project_id)
    if project:
        notif_svc.notify_task_created(
            db,
            project=project,
            task_id=created.id,
            task_title=created.title,
            assignee_ids=_assignee_ids_from_task(created),
            actor=user,
        )
        db.commit()
    return created


@router.patch("/{task_id}/status", response_model=TaskOut)
def mobile_update_task_status(
    task_id: int,
    payload: MobileTaskStatusUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("tasks.manage")),
) -> TaskOut:
    """Update status task: todo → in_progress → review → done."""
    if payload.status not in TASK_STATUS_FLOW:
        raise HTTPException(status_code=400, detail="Status task tidak valid")
    before = get_task(task_id=task_id, db=db, user=user)
    old_status = before.status
    updated = update_task(
        task_id=task_id,
        payload=TaskUpdate(status=payload.status),
        db=db,
        user=user,
    )
    project = db.get(Project, updated.project_id)
    if project:
        notif_svc.notify_task_status_changed(
            db,
            project=project,
            task_id=updated.id,
            task_title=updated.title,
            old_status=getattr(old_status, "value", str(old_status)),
            new_status=getattr(updated.status, "value", str(updated.status)),
            assignee_ids=_assignee_ids_from_task(updated),
            actor=user,
        )
        db.commit()
    return updated


@router.get("/{task_id}/notes", response_model=list[TaskNoteOut])
def mobile_list_task_notes(
    task_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("tasks.view")),
) -> list[TaskNoteOut]:
    return list_task_notes(task_id=task_id, db=db, user=user)


@router.post("/{task_id}/notes", response_model=TaskNoteOut, status_code=status.HTTP_201_CREATED)
def mobile_create_task_note(
    task_id: int,
    payload: TaskNoteCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("tasks.manage")),
) -> TaskNoteOut:
    """Tambah catatan/problem pada task (notifikasi leader via helper web)."""
    return create_task_note(task_id=task_id, payload=payload, db=db, user=user)
