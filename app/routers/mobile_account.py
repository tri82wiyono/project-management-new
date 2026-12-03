"""Mobile account — JWT Bearer only (profile + change password)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import User
from app.services import mobile_jwt as jwt_svc
from app.services.mobile_deps import require_mobile_jwt
from app.services.security import hash_password, verify_password

router = APIRouter(prefix="/api/mobile/account", tags=["mobile-account"])


class MobileChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(min_length=8, max_length=128)


class MobileProfileUpdateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)


@router.get("")
def mobile_account(
    user: User = Depends(require_mobile_jwt),
) -> dict:
    """Profil account untuk tab Account."""
    return {
        "ok": True,
        "user": jwt_svc.user_public(user),
        "actions": [
            {
                "key": "change_password",
                "label": "Ubah password",
                "method": "POST",
                "path": "/api/mobile/account/change-password",
            }
        ],
    }


@router.patch("")
def mobile_update_profile(
    payload: MobileProfileUpdateRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_jwt),
) -> dict:
    clean = payload.name.strip()
    if len(clean) < 2:
        raise HTTPException(status_code=400, detail="Nama minimal 2 karakter")
    user.name = clean
    db.commit()
    db.refresh(user)
    return {"ok": True, "user": jwt_svc.user_public(user), "message": "Profil diperbarui"}


@router.post("/change-password")
def mobile_change_password(
    payload: MobileChangePasswordRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_jwt),
) -> dict:
    """Ubah password dari app Android (JWT wajib). Tidak memakai session cookie."""
    if payload.new_password != payload.confirm_password:
        raise HTTPException(status_code=400, detail="Konfirmasi password baru tidak cocok")
    if not user.password_hash or not verify_password(payload.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail="Password saat ini salah")
    if len(payload.new_password) < 8:
        raise HTTPException(status_code=400, detail="Password baru minimal 8 karakter")
    if verify_password(payload.new_password, user.password_hash):
        raise HTTPException(status_code=400, detail="Password baru harus berbeda dari password lama")
    user.password_hash = hash_password(payload.new_password)
    user.must_change_password = False
    db.commit()
    return {"ok": True, "message": "Password berhasil diubah"}
