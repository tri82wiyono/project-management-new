"""Admin UI backing APIs for Mobile / Android JWT API Management."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models.models import MobileRefreshToken, User
from app.services.auth import require_any_permission
from app.services.security_settings import (
    get_or_create_security_settings,
    invalidate_security_settings_cache,
    mobile_api_settings,
)

router = APIRouter(prefix="/api/api-management", tags=["api-management"])


class MobileApiSettingsUpdate(BaseModel):
    enabled: bool | None = None
    jwt_access_ttl_minutes: int | None = Field(default=None, ge=5, le=24 * 60)
    jwt_refresh_ttl_days: int | None = Field(default=None, ge=1, le=365)


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _session_row(row: MobileRefreshToken) -> dict:
    user = row.user
    expires = _as_utc(row.expires_at)
    revoked = _as_utc(row.revoked_at)
    active = revoked is None and expires is not None and expires > datetime.now(timezone.utc)
    return {
        "id": row.id,
        "user_id": row.user_id,
        "user_name": user.name if user else "—",
        "user_email": user.email if user else "",
        "device_label": row.device_label or "Android",
        "user_agent": row.user_agent or "",
        "created_at": row.created_at,
        "expires_at": row.expires_at,
        "revoked_at": row.revoked_at,
        "active": active,
    }


@router.get("/overview")
def api_management_overview(
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission("api.manage", "settings.manage")),
) -> dict:
    settings = mobile_api_settings(db)
    active = (
        db.scalar(
            select(func.count())
            .select_from(MobileRefreshToken)
            .where(
                MobileRefreshToken.revoked_at.is_(None),
                MobileRefreshToken.expires_at > datetime.now(timezone.utc),
            )
        )
        or 0
    )
    return {
        "settings": settings,
        "stats": {"active_sessions": int(active)},
        "endpoints": [
            {"method": "POST", "path": "/api/mobile/auth/login", "auth": False, "note": "Login → JWT"},
            {"method": "POST", "path": "/api/mobile/auth/refresh", "auth": False, "note": "Refresh token"},
            {"method": "POST", "path": "/api/mobile/auth/logout", "auth": "opsional", "note": "Cabut refresh"},
            {"method": "GET", "path": "/api/mobile/auth/me", "auth": True, "note": "Profil"},
            {
                "method": "GET",
                "path": "/api/dashboard/stats",
                "auth": True,
                "note": "KPI dashboard sesuai kewenangan user",
            },
            {
                "method": "GET",
                "path": "/api/mobile/dashboard/home",
                "auth": True,
                "note": "Home dashboard (JWT + dashboard.view)",
            },
            {
                "method": "GET",
                "path": "/api/mobile/nav/bootstrap",
                "auth": True,
                "note": "Bottom nav + permission tabs",
            },
            {"method": "GET", "path": "/api/mobile/projects", "auth": True, "note": "List project (view only)"},
            {
                "method": "GET",
                "path": "/api/mobile/projects/{id}/workspace",
                "auth": True,
                "note": "Detail project + tasks + sprints",
            },
            {"method": "POST", "path": "/api/mobile/tasks", "auth": True, "note": "Buat task (bukan project)"},
            {
                "method": "PATCH",
                "path": "/api/mobile/tasks/{id}/status",
                "auth": True,
                "note": "Update status task",
            },
            {
                "method": "POST",
                "path": "/api/mobile/tasks/{id}/notes",
                "auth": True,
                "note": "Catatan task",
            },
            {"method": "POST", "path": "/api/mobile/tickets", "auth": True, "note": "Buat tiket"},
            {
                "method": "GET",
                "path": "/api/mobile/tickets/modules",
                "auth": True,
                "note": "Opsi modul form tiket",
            },
            {
                "method": "PATCH",
                "path": "/api/mobile/sprints/{id}/status",
                "auth": True,
                "note": "Update status sprint",
            },
            {"method": "GET", "path": "/api/mobile/notifications", "auth": True, "note": "Notifikasi bell"},
            {"method": "GET", "path": "/api/mobile/account", "auth": True, "note": "Profil account"},
            {
                "method": "POST",
                "path": "/api/mobile/account/change-password",
                "auth": True,
                "note": "Ubah password",
            },
        ],
        "status_note": (
            "API Project Management aktif. KPI dashboard: GET /api/dashboard/stats "
            "sesuai kewenangan user. Lihat docs/API.md."
        ),
        "usage": {
            "header": "Authorization: Bearer <access_token>",
            "docs": "/api-management/docs",
        },
    }


@router.put("/settings")
def update_mobile_api_settings(
    payload: MobileApiSettingsUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission("api.manage", "settings.manage")),
) -> dict:
    row = get_or_create_security_settings(db)
    if payload.enabled is not None:
        row.mobile_api_enabled = bool(payload.enabled)
    if payload.jwt_access_ttl_minutes is not None:
        row.jwt_access_ttl_minutes = int(payload.jwt_access_ttl_minutes)
    if payload.jwt_refresh_ttl_days is not None:
        row.jwt_refresh_ttl_days = int(payload.jwt_refresh_ttl_days)
    db.commit()
    invalidate_security_settings_cache()
    return {"ok": True, "settings": mobile_api_settings(db)}


@router.get("/sessions")
def list_mobile_sessions(
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission("api.manage", "settings.manage")),
    active_only: bool = True,
    limit: int = 50,
) -> dict:
    limit = max(1, min(int(limit or 50), 200))
    stmt = (
        select(MobileRefreshToken)
        .options(joinedload(MobileRefreshToken.user))
        .order_by(MobileRefreshToken.created_at.desc())
        .limit(limit)
    )
    if active_only:
        stmt = stmt.where(
            MobileRefreshToken.revoked_at.is_(None),
            MobileRefreshToken.expires_at > datetime.now(timezone.utc),
        )
    rows = list(db.scalars(stmt).unique().all())
    return {"items": [_session_row(r) for r in rows], "total": len(rows)}


@router.post("/sessions/{session_id}/revoke")
def revoke_mobile_session(
    session_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission("api.manage", "settings.manage")),
) -> dict:
    row = db.get(MobileRefreshToken, session_id)
    if not row:
        raise HTTPException(status_code=404, detail="Sesi tidak ditemukan")
    if row.revoked_at is None:
        row.revoked_at = datetime.now(timezone.utc)
        db.commit()
    return {"ok": True, "id": session_id}


@router.post("/sessions/revoke-all")
def revoke_all_mobile_sessions(
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission("api.manage", "settings.manage")),
) -> dict:
    now = datetime.now(timezone.utc)
    rows = list(
        db.scalars(
            select(MobileRefreshToken).where(MobileRefreshToken.revoked_at.is_(None))
        ).all()
    )
    for row in rows:
        row.revoked_at = now
    db.commit()
    return {"ok": True, "revoked": len(rows)}
