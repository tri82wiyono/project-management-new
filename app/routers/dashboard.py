from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import User
from app.schemas.schemas import (
    AnalyticsResponse,
    CalendarResponse,
    ClassificationOverview,
    DashboardKPI,
    DashboardSprintOverview,
    DashboardStatsResponse,
    KanbanBoard,
    OverdueAlert,
    ProjectProgress,
    TeamOverview,
    TimelineItem,
)
from app.services import dashboard as svc
from app.services.auth import require_any_permission, require_permission
from app.services.workspace import (
    list_workspace_divisions,
    resolve_workspace_division_id,
    workspace_division_id,
    workspace_payload,
)

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


def _apply_workspace_division(db: Session, user: User, division_id: int | None):
    resolved = resolve_workspace_division_id(db, user, division_id)
    return workspace_division_id.set(resolved)


@router.get("/kpi", response_model=DashboardKPI)
def kpi(
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("dashboard.view")),
) -> DashboardKPI:
    return svc.get_kpi(db, user=user)


@router.get("/stats", response_model=DashboardStatsResponse)
def stats(
    division_id: int | None = Query(default=None, ge=1),
    bidang_id: int | None = Query(default=None, ge=1),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("dashboard.view")),
) -> DashboardStatsResponse:
    """KPI dashboard sesuai kewenangan web: admin semua divisi, user lain divisi sendiri."""
    return svc.get_dashboard_stats(
        db,
        user,
        division_id=division_id,
        bidang_id=bidang_id,
    )


@router.get("/progress", response_model=list[ProjectProgress])
def progress(
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("dashboard.view")),
) -> list[ProjectProgress]:
    return svc.get_project_progress(db, user=user)


@router.get("/kanban", response_model=KanbanBoard)
def kanban(
    project_id: int | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("dashboard.view")),
) -> KanbanBoard:
    return svc.get_kanban(db, project_id, user=user)


@router.get("/timeline", response_model=list[TimelineItem])
def timeline(
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("dashboard.view")),
) -> list[TimelineItem]:
    return svc.get_timeline(db, limit=None, user=user)


@router.get("/analytics", response_model=AnalyticsResponse)
def analytics(
    days: int = Query(default=30, ge=7, le=90),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("dashboard.view")),
) -> AnalyticsResponse:
    return svc.get_analytics(db, days, user=user)


@router.get("/calendar", response_model=CalendarResponse)
def calendar(
    year: int | None = None,
    month: int | None = Query(default=None, ge=1, le=12),
    db: Session = Depends(get_db),
    user: User = Depends(require_any_permission("calendar.view", "dashboard.view")),
) -> CalendarResponse:
    return svc.get_calendar(db, year, month, user=user)


@router.get("/team", response_model=TeamOverview)
def team(
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("dashboard.view")),
) -> TeamOverview:
    return svc.get_team_overview(db)


@router.get("/overdue", response_model=OverdueAlert)
def overdue(
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("dashboard.view")),
) -> OverdueAlert:
    return svc.get_overdue_alert(db, user=user)


@router.get("/sprints", response_model=DashboardSprintOverview)
def sprints_overview(
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("dashboard.view")),
) -> DashboardSprintOverview:
    return svc.get_sprint_overview(db, user=user)


@router.get("/classifications", response_model=ClassificationOverview)
def classifications_overview(
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("dashboard.view")),
) -> ClassificationOverview:
    return svc.get_classification_overview(db, user=user)


@router.get("/workspace")
def workspace_options(
    division_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("dashboard.view")),
) -> dict:
    """Opsi selector Divisi di topbar + resolusi filter aktif."""
    return workspace_payload(db, user, requested=division_id)


class ContractViewersUpdate(BaseModel):
    user_ids: list[int] = Field(default_factory=list)


@router.get("/contracts")
def contracts_early_warning(
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("dashboard.view")),
) -> dict:
    """Early Warning Kontrak — payload untuk halaman /contracts."""
    data = svc.get_contract_early_warning(db, user=user)
    if not (data.get("can_view") or data.get("can_manage")):
        raise HTTPException(
            status_code=403,
            detail="Tidak berhak melihat Early Warning Kontrak",
        )
    return data


@router.get("/contracts/viewers")
def contract_viewers(
    division_id: int = Query(...),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("dashboard.view")),
) -> dict:
    if not svc.can_manage_contract_viewers(db, user, division_id):
        raise HTTPException(status_code=403, detail="Tidak berhak mengelola akses Early Warning Kontrak")
    return {
        "division_id": division_id,
        "viewers": svc.get_contract_viewers(db, division_id),
        "candidates": svc.list_contract_viewer_candidates(db, division_id),
        "divisions": list_workspace_divisions(db, user),
    }


@router.put("/contracts/viewers")
def update_contract_viewers(
    payload: ContractViewersUpdate,
    division_id: int = Query(...),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("dashboard.view")),
) -> dict:
    if not svc.can_manage_contract_viewers(db, user, division_id):
        raise HTTPException(status_code=403, detail="Tidak berhak mengelola akses Early Warning Kontrak")
    try:
        viewers = svc.set_contract_viewers(db, division_id, payload.user_ids)
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err
    return {
        "division_id": division_id,
        "viewers": viewers,
        "candidates": svc.list_contract_viewer_candidates(db, division_id),
    }


@router.get("/summary")
def summary(
    division_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("dashboard.view")),
) -> dict:
    """Bootstrap dashboard dalam 1 request."""
    token = _apply_workspace_division(db, user, division_id)
    try:
        data = svc.get_dashboard_summary(db, user=user)
        data["workspace"] = workspace_payload(db, user, requested=division_id)
        return data
    finally:
        workspace_division_id.reset(token)
