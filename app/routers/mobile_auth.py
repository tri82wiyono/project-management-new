"""Mobile (Android) JWT authentication — separate from web session cookies."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import User
from app.services.auth import (
    authenticate_user,
    get_optional_user,
    register_successful_login,
)
from app.services.audit import write_audit_log
from app.services import mobile_jwt as jwt_svc

router = APIRouter(prefix="/api/mobile/auth", tags=["mobile-auth"])


class MobileLoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=180)
    password: str = Field(min_length=1, max_length=200)
    device_label: str = Field(default="Android", max_length=160)


class MobileRefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=20, max_length=4000)
    device_label: str = Field(default="Android", max_length=160)


class MobileLogoutRequest(BaseModel):
    refresh_token: str | None = Field(default=None, max_length=4000)
    revoke_all: bool = False


def _ua(request: Request) -> str:
    return (request.headers.get("user-agent") or "")[:500]


def _token_response(
    db: Session,
    *,
    user: User,
    device_label: str,
    user_agent: str,
) -> dict:
    access, expires_in = jwt_svc.create_access_token(user)
    refresh, _ = jwt_svc.issue_refresh_token(
        db,
        user=user,
        device_label=device_label,
        user_agent=user_agent,
    )
    return {
        "ok": True,
        "token_type": "Bearer",
        "access_token": access,
        "refresh_token": refresh,
        "expires_in": expires_in,
        "user": jwt_svc.user_public(user),
    }


@router.post("/login")
def mobile_login(payload: MobileLoginRequest, request: Request, db: Session = Depends(get_db)) -> dict:
    """Password login for Android. No captcha and no MFA (mobile-dedicated JWT path)."""
    if not jwt_svc.is_mobile_api_enabled():
        raise HTTPException(status_code=403, detail="Mobile API dinonaktifkan oleh administrator")
    try:
        user = authenticate_user(db, payload.email, payload.password, complete_login=False)
    except HTTPException as exc:
        write_audit_log(
            db,
            action="login_failed",
            success=False,
            target_email=payload.email.strip().lower(),
            message=f"Mobile login gagal: {exc.detail}",
            request=request,
            meta={"status_code": exc.status_code, "client": "mobile"},
        )
        raise

    register_successful_login(db, user)
    write_audit_log(
        db,
        action="login_success",
        success=True,
        actor=user,
        target=user,
        message=f"Mobile login berhasil ({user.email})",
        request=request,
        meta={"client": "mobile", "mfa_bypassed": bool(user.mfa_enabled)},
    )
    tokens = _token_response(
        db,
        user=user,
        device_label=payload.device_label,
        user_agent=_ua(request),
    )
    db.commit()
    return tokens


@router.post("/refresh")
def mobile_refresh(payload: MobileRefreshRequest, request: Request, db: Session = Depends(get_db)) -> dict:
    if not jwt_svc.is_mobile_api_enabled():
        raise HTTPException(status_code=403, detail="Mobile API dinonaktifkan oleh administrator")
    user, access, refresh, expires_in = jwt_svc.rotate_refresh_token(
        db,
        refresh_token=payload.refresh_token,
        device_label=payload.device_label,
        user_agent=_ua(request),
    )
    db.commit()
    return {
        "ok": True,
        "token_type": "Bearer",
        "access_token": access,
        "refresh_token": refresh,
        "expires_in": expires_in,
        "user": jwt_svc.user_public(user),
    }


@router.post("/logout")
def mobile_logout(
    payload: MobileLogoutRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    user = get_optional_user(request, db)
    if payload.revoke_all:
        if not user:
            raise HTTPException(status_code=401, detail="Authentication required")
        count = jwt_svc.revoke_all_user_refresh_tokens(db, user_id=user.id)
        db.commit()
        return {"ok": True, "revoked": count}
    if payload.refresh_token:
        jwt_svc.revoke_refresh_token(db, refresh_token=payload.refresh_token)
        db.commit()
        return {"ok": True, "revoked": 1}
    return {"ok": True, "revoked": 0}


@router.get("/me")
def mobile_me(request: Request, db: Session = Depends(get_db)) -> dict:
    user = get_optional_user(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Authentication required")
    return {"ok": True, "user": jwt_svc.user_public(user)}
