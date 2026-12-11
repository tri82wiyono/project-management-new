"""Topbar workspace = Divisi selector.

- Admin / management (organization.view): boleh pilih divisi; kosong = semua divisi.
- User biasa: terkunci ke divisi penempatan (primary) / divisi yang dipimpin.
- Filter data: Project.owner_division_id (mencakup project Bidang di bawah divisi itu).
"""

from __future__ import annotations

from contextvars import ContextVar

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.models import Division, User
from app.services import org_scope
from app.services.roles import user_has_permission

# Request-scoped resolved division for dashboard queries (None = semua).
workspace_division_id: ContextVar[int | None] = ContextVar("workspace_division_id", default=None)


def can_switch_divisions(db: Session, user: User) -> bool:
    ctx = org_scope.load_user_org_context(db, user)
    if ctx.sees_all_org:
        return True
    if user_has_permission(db, user, "organization.view"):
        return True
    # Pemimpin lebih dari satu divisi boleh ganti di antara divisi yang dipimpin.
    return len(ctx.led_division_ids) > 1


def list_workspace_divisions(db: Session, user: User) -> list[dict]:
    ctx = org_scope.load_user_org_context(db, user)
    stmt = select(Division).where(Division.is_active.is_(True)).order_by(Division.name.asc())

    if ctx.sees_all_org or user_has_permission(db, user, "organization.view"):
        rows = db.scalars(stmt).all()
    elif ctx.led_division_ids:
        rows = db.scalars(stmt.where(Division.id.in_(ctx.led_division_ids))).all()
    elif ctx.primary_division_id:
        rows = db.scalars(stmt.where(Division.id == ctx.primary_division_id)).all()
    else:
        rows = []

    return [
        {
            "id": d.id,
            "code": d.code or "",
            "name": d.name or f"Divisi #{d.id}",
        }
        for d in rows
    ]


def resolve_workspace_division_id(
    db: Session, user: User, requested: int | None
) -> int | None:
    """Return division id to filter by, or None for all (admin/management only)."""
    ctx = org_scope.load_user_org_context(db, user)
    available = {d["id"] for d in list_workspace_divisions(db, user)}
    switch = can_switch_divisions(db, user)

    if not switch:
        # Terkunci: pakai primary, else satu-satunya available, else led tunggal.
        if ctx.primary_division_id and ctx.primary_division_id in available:
            return int(ctx.primary_division_id)
        if len(available) == 1:
            return next(iter(available))
        if len(ctx.led_division_ids) == 1:
            only = next(iter(ctx.led_division_ids))
            return int(only) if only in available or not available else int(only)
        return None

    if requested is None:
        return None
    requested_i = int(requested)
    if requested_i in available:
        return requested_i
    return None


def workspace_payload(db: Session, user: User, requested: int | None = None) -> dict:
    divisions = list_workspace_divisions(db, user)
    switch = can_switch_divisions(db, user)
    resolved = resolve_workspace_division_id(db, user, requested)
    current_name = "Semua Divisi"
    if resolved is not None:
        match = next((d for d in divisions if d["id"] == resolved), None)
        current_name = match["name"] if match else f"Divisi #{resolved}"
    elif not switch and divisions:
        current_name = divisions[0]["name"]
        resolved = divisions[0]["id"]

    return {
        "label": "Divisi",
        "can_switch": switch,
        "division_id": resolved,
        "current_name": current_name,
        "divisions": divisions,
    }
