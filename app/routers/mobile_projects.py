"""Mobile projects — JWT Bearer only."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import ProjectStatus, User
from app.routers.projects import get_project, list_projects, project_stats
from app.schemas.schemas import ProjectListResponse, ProjectOut, ProjectStats
from app.services.mobile_deps import require_mobile_permission

router = APIRouter(prefix="/api/mobile/projects", tags=["mobile-projects"])


@router.get("/stats", response_model=ProjectStats)
def mobile_project_stats(
    q: str | None = Query(default=None),
    status_filter: ProjectStatus | None = Query(default=None, alias="status"),
    owner_type: str | None = Query(default=None),
    owner_division_id: int | None = Query(default=None),
    owner_bidang_id: int | None = Query(default=None),
    work_category: str | None = Query(default=None),
    launch_year: int | None = Query(default=None, ge=2000, le=2100),
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("projects.view")),
) -> ProjectStats:
    return project_stats(
        q=q,
        status_filter=status_filter,
        owner_type=owner_type,
        owner_division_id=owner_division_id,
        owner_bidang_id=owner_bidang_id,
        work_category=work_category,
        launch_year=launch_year,
        db=db,
        user=user,
    )


@router.get("", response_model=ProjectListResponse)
def mobile_list_projects(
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
    user: User = Depends(require_mobile_permission("projects.view")),
) -> ProjectListResponse:
    return list_projects(
        q=q,
        status_filter=status_filter,
        owner_type=owner_type,
        owner_division_id=owner_division_id,
        owner_bidang_id=owner_bidang_id,
        work_category=work_category,
        launch_year=launch_year,
        page=page,
        page_size=page_size,
        db=db,
        user=user,
    )


@router.get("/{project_id}", response_model=ProjectOut)
def mobile_get_project(
    project_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("projects.view")),
) -> ProjectOut:
    return get_project(project_id=project_id, db=db, user=user)
