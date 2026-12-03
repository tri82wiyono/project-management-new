"""FastAPI dependencies for mobile (Android) JWT-only routes."""

from __future__ import annotations

from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import User
from app.services import mobile_jwt as jwt_svc
from app.services.roles import user_has_permission


def require_mobile_jwt(request: Request, db: Session = Depends(get_db)) -> User:
    """Require a valid mobile access JWT (Bearer). Web session cookies are not accepted."""
    if not jwt_svc.is_mobile_api_enabled():
        raise HTTPException(status_code=403, detail="Mobile API dinonaktifkan oleh administrator")
    token = jwt_svc.bearer_token_from_request(request)
    if not token:
        raise HTTPException(
            status_code=401,
            detail="Bearer access token wajib. Login dulu via /api/mobile/auth/login",
        )
    return jwt_svc.user_from_access_token(db, token)


def require_mobile_permission(permission: str):
    """JWT Bearer + RBAC permission check."""

    def _dependency(
        user: User = Depends(require_mobile_jwt),
        db: Session = Depends(get_db),
    ) -> User:
        if not user_has_permission(db, user, permission):
            raise HTTPException(status_code=403, detail=f"Permission {permission} required")
        return user

    return _dependency


def require_mobile_any_permission(*permissions: str):
    def _dependency(
        user: User = Depends(require_mobile_jwt),
        db: Session = Depends(get_db),
    ) -> User:
        if any(user_has_permission(db, user, perm) for perm in permissions):
            return user
        needed = " or ".join(permissions) if permissions else "(none)"
        raise HTTPException(status_code=403, detail=f"Permission {needed} required")

    return _dependency
