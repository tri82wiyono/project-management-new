"""Mobile projects — JWT Bearer only (view list/detail + nested tasks/sprints)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import ProjectStatus, User
from app.routers.projects import get_project, list_projects, project_stats
from app.routers.sprints import list_sprints
from app.routers.tasks import list_tasks
from app.schemas.schemas import ProjectListResponse, ProjectOut, ProjectStats, SprintOut, TaskOut
from app.services.mobile_deps import require_mobile_any_permission, require_mobile_permission
from app.services.roles import user_has_permission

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


@router.get("/{project_id}/workspace")
def mobile_project_workspace(
    project_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("projects.view")),
) -> dict:
    """Detail project + tasks + sprints untuk layar detail mobile (tanpa create project)."""
    project = get_project(project_id=project_id, db=db, user=user)
    tasks: list[TaskOut] = []
    sprints: list[SprintOut] = []
    if user_has_permission(db, user, "tasks.view"):
        tasks = list_tasks(project_id=project_id, db=db, user=user)
    if user_has_permission(db, user, "sprints.view") or user_has_permission(db, user, "tasks.view"):
        sprints = list_sprints(project_id=project_id, db=db, user=user)
    return {
        "ok": True,
        "project": project,
        "tasks": tasks,
        "sprints": sprints,
        "capabilities": {
            "can_create_task": user_has_permission(db, user, "tasks.manage"),
            "can_update_task_status": user_has_permission(db, user, "tasks.manage"),
            "can_add_task_note": user_has_permission(db, user, "tasks.manage"),
            "can_update_sprint_status": user_has_permission(db, user, "sprints.manage")
            or user_has_permission(db, user, "tasks.manage"),
            "can_create_ticket": user_has_permission(db, user, "tickets.manage"),
            "can_create_project": False,
        },
    }


@router.get("/{project_id}/tasks", response_model=list[TaskOut])
def mobile_project_tasks(
    project_id: int,
    status_filter: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("tasks.view")),
) -> list[TaskOut]:
    from fastapi import HTTPException

    from app.models.models import TaskStatus

    status_enum = None
    if status_filter:
        try:
            status_enum = TaskStatus(status_filter)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Status task tidak valid") from exc
    return list_tasks(project_id=project_id, status_filter=status_enum, db=db, user=user)


@router.get("/{project_id}/sprints", response_model=list[SprintOut])
def mobile_project_sprints(
    project_id: int,
    status_filter: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_any_permission("sprints.view", "tasks.view")),
) -> list[SprintOut]:
    from fastapi import HTTPException

    from app.models.models import SprintStatus

    status_enum = None
    if status_filter:
        try:
            status_enum = SprintStatus(status_filter)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Status sprint tidak valid") from exc
    return list_sprints(project_id=project_id, status_filter=status_enum, db=db, user=user)
