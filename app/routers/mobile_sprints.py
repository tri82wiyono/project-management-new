"""Mobile sprints — JWT Bearer only (list/detail/status)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import Project, SprintStatus, User
from app.routers.sprints import get_sprint, list_sprints, update_sprint
from app.schemas.schemas import SprintOut, SprintUpdate
from app.services import app_notifications as notif_svc
from app.services.mobile_deps import require_mobile_any_permission

router = APIRouter(prefix="/api/mobile/sprints", tags=["mobile-sprints"])

SPRINT_STATUS_FLOW = [SprintStatus.planned, SprintStatus.active, SprintStatus.done]


class MobileSprintStatusUpdate(BaseModel):
    status: SprintStatus


@router.get("", response_model=list[SprintOut])
def mobile_list_sprints(
    project_id: int | None = None,
    status_filter: SprintStatus | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_any_permission("sprints.view", "tasks.view")),
) -> list[SprintOut]:
    return list_sprints(
        project_id=project_id,
        status_filter=status_filter,
        db=db,
        user=user,
    )


@router.get("/{sprint_id}", response_model=SprintOut)
def mobile_get_sprint(
    sprint_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_any_permission("sprints.view", "tasks.view")),
) -> SprintOut:
    return get_sprint(sprint_id=sprint_id, db=db, user=user)


@router.patch("/{sprint_id}/status", response_model=SprintOut)
def mobile_update_sprint_status(
    sprint_id: int,
    payload: MobileSprintStatusUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_any_permission("sprints.manage", "tasks.manage")),
) -> SprintOut:
    """Update status sprint: planned → active → done."""
    if payload.status not in SPRINT_STATUS_FLOW:
        raise HTTPException(status_code=400, detail="Status sprint tidak valid")
    before = get_sprint(sprint_id=sprint_id, db=db, user=user)
    old_status = before.status
    updated = update_sprint(
        sprint_id=sprint_id,
        payload=SprintUpdate(status=payload.status),
        db=db,
        user=user,
    )
    project = db.get(Project, updated.project_id)
    if project:
        notif_svc.notify_sprint_status_changed(
            db,
            project=project,
            sprint_id=updated.id,
            sprint_name=updated.name,
            old_status=getattr(old_status, "value", str(old_status)),
            new_status=getattr(updated.status, "value", str(updated.status)),
            actor=user,
        )
        db.commit()
    return updated
