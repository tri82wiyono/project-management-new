"""Mobile dashboard APIs — JWT Bearer only (no web session)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import User
from app.services import dashboard as dash_svc
from app.services import mobile_jwt as jwt_svc
from app.services.mobile_deps import require_mobile_permission
from app.services.workspace import resolve_workspace_division_id, workspace_division_id, workspace_payload

router = APIRouter(prefix="/api/mobile/dashboard", tags=["mobile-dashboard"])


def _apply_workspace_division(db: Session, user: User, division_id: int | None):
    resolved = resolve_workspace_division_id(db, user, division_id)
    return workspace_division_id.set(resolved)


@router.get("/summary")
def mobile_dashboard_summary(
    division_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("dashboard.view")),
) -> dict:
    """Bootstrap dashboard mobile dalam 1 request (JWT wajib).

    Mirip ``/api/dashboard/summary`` web, tetapi:
    - Hanya menerima ``Authorization: Bearer <access_token>``
    - Menolak session cookie web
    - Wajib permission ``dashboard.view``
    """
    token = _apply_workspace_division(db, user, division_id)
    try:
        data = dash_svc.get_dashboard_summary(db, user=user)
        return {
            "ok": True,
            "user": jwt_svc.user_public(user),
            "workspace": workspace_payload(db, user, requested=division_id),
            "home": data.get("home"),
            "kpi": data.get("kpi"),
            "progress": data.get("progress"),
            "kanban": data.get("kanban"),
            "timeline": data.get("timeline"),
            "analytics": data.get("analytics"),
            "calendar": data.get("calendar"),
            "team": data.get("team"),
            "overdue": data.get("overdue"),
            "sprints": data.get("sprints"),
            "classifications": data.get("classifications"),
        }
    finally:
        workspace_division_id.reset(token)


@router.get("/home")
def mobile_dashboard_home(
    division_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("dashboard.view")),
) -> dict:
    """Payload ringan untuk layar Home mobile (stats, projects, activity, sprints, deadlines)."""
    token = _apply_workspace_division(db, user, division_id)
    try:
        return {
            "ok": True,
            "user": jwt_svc.user_public(user),
            "workspace": workspace_payload(db, user, requested=division_id),
            "home": dash_svc.get_home_overview(db, user=user),
        }
    finally:
        workspace_division_id.reset(token)


@router.get("/workspace")
def mobile_dashboard_workspace(
    division_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("dashboard.view")),
) -> dict:
    """Opsi filter divisi workspace untuk selector mobile."""
    return {
        "ok": True,
        "workspace": workspace_payload(db, user, requested=division_id),
    }


@router.get("/kpi")
def mobile_dashboard_kpi(
    division_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("dashboard.view")),
) -> dict:
    token = _apply_workspace_division(db, user, division_id)
    try:
        kpi = dash_svc.get_kpi(db, user=user)
        return {"ok": True, "kpi": kpi.model_dump() if hasattr(kpi, "model_dump") else kpi}
    finally:
        workspace_division_id.reset(token)
