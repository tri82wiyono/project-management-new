"""Mobile sprints — JWT Bearer only."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import SprintStatus, User
from app.routers.sprints import get_sprint, list_sprints
from app.schemas.schemas import SprintOut
from app.services.mobile_deps import require_mobile_any_permission

router = APIRouter(prefix="/api/mobile/sprints", tags=["mobile-sprints"])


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
