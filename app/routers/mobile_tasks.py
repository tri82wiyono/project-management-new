"""Mobile tasks — JWT Bearer only."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import TaskStatus, User
from app.routers.tasks import get_task, list_tasks
from app.schemas.schemas import TaskOut
from app.services.mobile_deps import require_mobile_permission

router = APIRouter(prefix="/api/mobile/tasks", tags=["mobile-tasks"])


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
