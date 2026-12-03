"""JWT access/refresh tokens for the Android (mobile) client.

Web UI continues to use signed session cookies. Mobile clients send:
  Authorization: Bearer <access_token>
"""

from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from fastapi import HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.models import MobileRefreshToken, User

ALG = "HS256"
PURPOSE_ACCESS = "mobile_access"
PURPOSE_REFRESH = "mobile_refresh"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _secret() -> str:
    return get_settings().secret_key


def _hash_token(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _ttl_from_db_or_env() -> tuple[int, int]:
    """Return (access_minutes, refresh_days) from security_settings with env fallback."""
    cfg = get_settings()
    access = max(5, int(getattr(cfg, "jwt_access_ttl_minutes", None) or 30))
    refresh = max(1, int(getattr(cfg, "jwt_refresh_ttl_days", None) or 30))
    try:
        from app.database import SessionLocal
        from app.services.security_settings import get_or_create_security_settings

        db = SessionLocal()
        try:
            row = get_or_create_security_settings(db)
            access = max(5, int(getattr(row, "jwt_access_ttl_minutes", None) or access))
            refresh = max(1, int(getattr(row, "jwt_refresh_ttl_days", None) or refresh))
        finally:
            db.close()
    except Exception:
        pass
    return access, refresh


def access_ttl_seconds() -> int:
    access_mins, _ = _ttl_from_db_or_env()
    return max(60, access_mins * 60)


def refresh_ttl_seconds() -> int:
    _, refresh_days = _ttl_from_db_or_env()
    return max(3600, refresh_days * 86400)


def is_mobile_api_enabled() -> bool:
    try:
        from app.database import SessionLocal
        from app.services.security_settings import get_or_create_security_settings

        db = SessionLocal()
        try:
            row = get_or_create_security_settings(db)
            return bool(getattr(row, "mobile_api_enabled", True))
        finally:
            db.close()
    except Exception:
        return True


def create_access_token(user: User) -> tuple[str, int]:
    ttl = access_ttl_seconds()
    now = _now()
    payload = {
        "sub": str(user.id),
        "email": user.email,
        "role": user.role,
        "purpose": PURPOSE_ACCESS,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=ttl)).timestamp()),
        "jti": secrets.token_urlsafe(16),
    }
    return jwt.encode(payload, _secret(), algorithm=ALG), ttl


def issue_refresh_token(
    db: Session,
    *,
    user: User,
    device_label: str = "Android",
    user_agent: str = "",
) -> tuple[str, MobileRefreshToken]:
    ttl = refresh_ttl_seconds()
    now = _now()
    jti = secrets.token_urlsafe(24)
    raw = secrets.token_urlsafe(48)
    row = MobileRefreshToken(
        user_id=user.id,
        jti=jti,
        token_hash=_hash_token(raw),
        device_label=(device_label or "Android")[:160],
        user_agent=(user_agent or "")[:500],
        expires_at=now + timedelta(seconds=ttl),
    )
    db.add(row)
    db.flush()
    # Embed jti so refresh can look up the stored hash row.
    payload = {
        "sub": str(user.id),
        "purpose": PURPOSE_REFRESH,
        "jti": jti,
        "iat": int(now.timestamp()),
        "exp": int(row.expires_at.timestamp()),
    }
    token = jwt.encode(payload, _secret(), algorithm=ALG)
    # Store hash of the full JWT string for revocation checks.
    row.token_hash = _hash_token(token)
    db.flush()
    return token, row


def decode_token(token: str, *, expected_purpose: str) -> dict[str, Any]:
    try:
        payload = jwt.decode(token, _secret(), algorithms=[ALG])
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(status_code=401, detail="Token kedaluwarsa") from exc
    except jwt.InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail="Token tidak valid") from exc
    if payload.get("purpose") != expected_purpose:
        raise HTTPException(status_code=401, detail="Jenis token tidak sesuai")
    return payload


def user_from_access_token(db: Session, token: str) -> User:
    payload = decode_token(token, expected_purpose=PURPOSE_ACCESS)
    try:
        user_id = int(payload.get("sub") or 0)
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=401, detail="Token tidak valid") from exc
    user = db.get(User, user_id)
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="Akun tidak aktif atau tidak ditemukan")
    return user


def bearer_token_from_request(request: Request) -> str | None:
    header = request.headers.get("authorization") or request.headers.get("Authorization") or ""
    if not header.lower().startswith("bearer "):
        return None
    token = header[7:].strip()
    return token or None


def get_user_from_bearer(request: Request, db: Session) -> User | None:
    token = bearer_token_from_request(request)
    if not token:
        return None
    return user_from_access_token(db, token)


def rotate_refresh_token(
    db: Session,
    *,
    refresh_token: str,
    device_label: str = "Android",
    user_agent: str = "",
) -> tuple[User, str, str, int]:
    """Validate refresh JWT, revoke it, issue new access+refresh. Returns user, access, refresh, expires_in."""
    payload = decode_token(refresh_token, expected_purpose=PURPOSE_REFRESH)
    jti = str(payload.get("jti") or "")
    try:
        user_id = int(payload.get("sub") or 0)
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=401, detail="Refresh token tidak valid") from exc

    row = db.scalar(select(MobileRefreshToken).where(MobileRefreshToken.jti == jti).limit(1))
    if not row or row.user_id != user_id:
        raise HTTPException(status_code=401, detail="Refresh token tidak dikenali")
    if row.revoked_at is not None:
        raise HTTPException(status_code=401, detail="Refresh token sudah dicabut")
    exp = row.expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp <= _now():
        raise HTTPException(status_code=401, detail="Refresh token kedaluwarsa")
    if not secrets.compare_digest(row.token_hash, _hash_token(refresh_token)):
        raise HTTPException(status_code=401, detail="Refresh token tidak valid")

    user = db.get(User, user_id)
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="Akun tidak aktif atau tidak ditemukan")

    row.revoked_at = _now()
    access, expires_in = create_access_token(user)
    new_refresh, _ = issue_refresh_token(
        db,
        user=user,
        device_label=device_label or row.device_label or "Android",
        user_agent=user_agent,
    )
    return user, access, new_refresh, expires_in


def revoke_refresh_token(db: Session, *, refresh_token: str) -> None:
    try:
        payload = decode_token(refresh_token, expected_purpose=PURPOSE_REFRESH)
    except HTTPException:
        return
    jti = str(payload.get("jti") or "")
    row = db.scalar(select(MobileRefreshToken).where(MobileRefreshToken.jti == jti).limit(1))
    if row and row.revoked_at is None:
        row.revoked_at = _now()


def revoke_all_user_refresh_tokens(db: Session, *, user_id: int) -> int:
    now = _now()
    rows = list(
        db.scalars(
            select(MobileRefreshToken).where(
                MobileRefreshToken.user_id == user_id,
                MobileRefreshToken.revoked_at.is_(None),
            )
        ).all()
    )
    for row in rows:
        row.revoked_at = now
    return len(rows)


def user_public(user: User) -> dict[str, Any]:
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "role": user.role,
        "avatar_url": user.avatar_url,
        "must_change_password": bool(user.must_change_password),
        "mfa_enabled": bool(user.mfa_enabled),
    }
