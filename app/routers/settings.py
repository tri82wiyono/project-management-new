from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import User
from app.services.auth import require_permission, require_user
from app.services.email import (
    SMTP_PROVIDERS,
    activate_smtp_provider,
    get_smtp_profile,
    looks_masked_email,
    send_email,
    send_reset_password_email,
    send_welcome_user_email,
    smtp_profiles_payload,
)
from app.services.email_templates import reset_password_email, welcome_user_email
from app.services.identity import (
    get_or_create_app_identity,
    identity_to_dict,
    normalize_sidebar_nav_tree,
)
from app.services.security_settings import (
    get_or_create_security_settings,
    invalidate_security_settings_cache,
    security_to_dict,
)
from app.services.system_parameters import (
    GROUP_WORK_TYPE,
    list_parameter_options,
    option_to_dict,
    replace_work_types,
)

router = APIRouter(prefix="/api/settings", tags=["settings"])


class AppIdentityUpdate(BaseModel):
    app_name: str = Field(min_length=1, max_length=160)
    brand_name: str = Field(min_length=1, max_length=80)
    brand_mark: str = Field(min_length=1, max_length=8)
    brand_tagline: str = Field(default="Project OS", max_length=120)
    workspace_label: str = Field(default="Workspace", max_length=80)
    workspace_name: str = Field(default="Fintech Delivery", max_length=120)
    organization_name: str = Field(default="Bank Sumut", max_length=160)
    app_url: str = Field(min_length=1, max_length=255)
    footer_note: str = Field(default="Built with FastAPI · PostgreSQL", max_length=255)
    support_email: str = Field(default="", max_length=180)


class SmtpSettingsUpdate(BaseModel):
    provider: str = Field(default="zimbra", max_length=40)
    enabled: bool = True
    host: str = Field(min_length=1, max_length=180)
    port: int = Field(default=587, ge=1, le=65535)
    encryption: str = Field(default="starttls")
    username: str = Field(default="", max_length=180)  # "" / masked = keep existing
    password: str | None = None  # None = keep existing; "" = clear
    from_email: str = Field(default="", max_length=180)  # "" / masked = keep existing
    from_name: str = Field(default="Project Management System", max_length=120)
    activate: bool = False  # true = jadikan profil ini yang aktif


class SmtpActivateRequest(BaseModel):
    provider: str = Field(min_length=1, max_length=40)


class SecuritySettingsUpdate(BaseModel):
    max_failed_logins: int = Field(default=6, ge=1, le=50)
    lockout_minutes: int = Field(default=30, ge=1, le=1440)
    session_timeout_minutes: int = Field(default=480, ge=5, le=10080)
    device_detection_enabled: bool = True


class SmtpTestRequest(BaseModel):
    to_email: str = Field(min_length=3, max_length=180)
    template: str = Field(default="welcome")  # welcome | reset_password | plain
    name: str = Field(default="Pengguna Uji")


class WorkTypeParamItem(BaseModel):
    value: str = Field(default="", max_length=40)
    label: str = Field(min_length=1, max_length=160)
    is_active: bool = True


class WorkTypesUpdate(BaseModel):
    items: list[WorkTypeParamItem] = Field(min_length=1)


class NavOrderNode(BaseModel):
    key: str = Field(min_length=1, max_length=60)
    children: list[str] = Field(default_factory=list)


class NavOrderUpdate(BaseModel):
    items: list[NavOrderNode] = Field(default_factory=list)


@router.get("/nav-order")
def get_nav_order(
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    from app.services import sidebar_menus as menu_svc

    rows = [r for r in menu_svc.list_menu_rows(db, include_inactive=True) if r.is_active]
    tree = menu_svc.tree_from_rows(rows)
    return {"items": normalize_sidebar_nav_tree(tree)}


@router.put("/nav-order")
def update_nav_order(
    payload: NavOrderUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    from app.services import sidebar_menus as menu_svc

    flat: list[dict] = []
    for item in payload.items:
        flat.append({"key": item.key, "parent_key": None})
        for child in item.children or []:
            flat.append({"key": child, "parent_key": item.key})
    menu_svc.reorder_menus(db, flat)
    saved = menu_svc.sync_identity_nav_tree(db)
    return {"items": normalize_sidebar_nav_tree(saved), "saved": True, "count": len(saved)}


@router.get("/parameters/work-types")
def get_work_type_parameters(
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    rows = list_parameter_options(db, group_key=GROUP_WORK_TYPE, active_only=False)
    return {"items": [option_to_dict(row) for row in rows]}


@router.put("/parameters/work-types")
def update_work_type_parameters(
    payload: WorkTypesUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    try:
        rows = replace_work_types(
            db,
            [item.model_dump() for item in payload.items],
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"items": [option_to_dict(row) for row in rows]}


@router.get("/lookups/work-types")
def lookup_work_types(
    include_inactive: bool = False,
    db: Session = Depends(get_db),
    _: User = Depends(require_user),
) -> dict:
    """Active work-type options for project forms (any authenticated user)."""
    rows = list_parameter_options(
        db,
        group_key=GROUP_WORK_TYPE,
        active_only=not include_inactive,
    )
    return {
        "items": [
            {"value": row.value, "label": row.label, "is_active": bool(row.is_active)}
            for row in rows
        ]
    }


@router.get("/identity")
def get_identity_settings(
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    row = get_or_create_app_identity(db)
    return identity_to_dict(row)


@router.put("/identity")
def update_identity_settings(
    payload: AppIdentityUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    row = get_or_create_app_identity(db)
    row.app_name = payload.app_name.strip()
    row.brand_name = payload.brand_name.strip()
    row.brand_mark = payload.brand_mark.strip()[:8]
    row.brand_tagline = payload.brand_tagline.strip() or "Project OS"
    row.workspace_label = payload.workspace_label.strip() or "Workspace"
    row.workspace_name = payload.workspace_name.strip() or "Fintech Delivery"
    row.organization_name = payload.organization_name.strip() or "Bank Sumut"
    row.app_url = payload.app_url.strip().rstrip("/")
    row.footer_note = payload.footer_note.strip() or "Built with FastAPI · PostgreSQL"
    row.support_email = payload.support_email.strip()
    db.commit()
    db.refresh(row)
    return identity_to_dict(row)


@router.get("/security")
def get_security_settings(
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    return security_to_dict(get_or_create_security_settings(db))


@router.put("/security")
def update_security_settings(
    payload: SecuritySettingsUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    from fastapi import HTTPException

    from app.config import get_settings

    row = get_or_create_security_settings(db)
    row.max_failed_logins = payload.max_failed_logins
    row.lockout_minutes = payload.lockout_minutes
    row.session_timeout_minutes = payload.session_timeout_minutes
    next_device = bool(payload.device_detection_enabled)
    cfg = get_settings()
    # KKS-PM-06: production must keep device confirmation enabled.
    if (
        not next_device
        and (
            (cfg.app_env or "").strip().lower() in {"production", "prod"}
            or bool(cfg.cookie_secure)
        )
    ):
        raise HTTPException(
            status_code=400,
            detail="Deteksi perangkat wajib aktif di production agar UI login konsisten.",
        )
    row.device_detection_enabled = next_device
    db.commit()
    db.refresh(row)
    invalidate_security_settings_cache()
    return security_to_dict(row)


@router.get("/smtp")
def get_smtp_settings(
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    return smtp_profiles_payload(db)


@router.put("/smtp")
def update_smtp_settings(
    payload: SmtpSettingsUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    encryption = payload.encryption.lower().strip()
    if encryption not in {"none", "starttls", "ssl"}:
        raise HTTPException(status_code=400, detail="encryption must be none, starttls, or ssl")

    provider = payload.provider.lower().strip()
    if provider not in SMTP_PROVIDERS:
        raise HTTPException(status_code=400, detail="provider must be zimbra or gmail")

    row = get_smtp_profile(db, provider)
    if not row:
        raise HTTPException(status_code=404, detail=f"SMTP profile '{provider}' not found")

    row.enabled = payload.enabled
    row.host = payload.host.strip()
    row.port = payload.port
    row.encryption = encryption
    # API mengembalikan username/from ter-mask; jangan timpa mailbox asli jika
    # klien mengirim ulang nilai mask / kosong (= pertahankan yang tersimpan).
    next_username = payload.username.strip()
    if next_username and not looks_masked_email(next_username):
        row.username = next_username
    next_from = payload.from_email.strip()
    if next_from and not looks_masked_email(next_from):
        row.from_email = next_from
    if not (row.from_email or "").strip() or looks_masked_email(row.from_email):
        raise HTTPException(
            status_code=400,
            detail="from_email wajib diisi dengan alamat email lengkap (bukan nilai tersamar).",
        )
    row.from_name = payload.from_name.strip() or "Project Management System"
    row.label = "Gmail" if provider == "gmail" else "Zimbra"

    if payload.password is not None:
        row.password = payload.password

    db.commit()
    db.refresh(row)

    if payload.activate:
        activate_smtp_provider(db, provider)

    return smtp_profiles_payload(db)


@router.post("/smtp/activate")
def activate_smtp_settings(
    payload: SmtpActivateRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    provider = payload.provider.lower().strip()
    if provider not in SMTP_PROVIDERS:
        raise HTTPException(status_code=400, detail="provider must be zimbra or gmail")
    try:
        activate_smtp_provider(db, provider)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return smtp_profiles_payload(db)


@router.get("/email-templates/{template_key}", response_class=HTMLResponse)
def preview_email_template(
    template_key: str,
    _: User = Depends(require_permission("settings.manage")),
) -> HTMLResponse:
    if template_key == "welcome":
        from app.services.identity import resolve_public_app_url

        content = welcome_user_email(
            name="Budi Santoso",
            email="budi.santoso@banksumut.co.id",
            temporary_password="TempPass1234",
            setup_url=f"{resolve_public_app_url().rstrip('/')}/setup-password?token=preview-token-demo",
        )
    elif template_key == "reset_password":
        content = reset_password_email(
            name="Budi Santoso",
            email="budi.santoso@banksumut.co.id",
            reset_token="preview-token-demo",
        )
    else:
        raise HTTPException(status_code=404, detail="Unknown template")
    return HTMLResponse(content.html)


@router.post("/smtp/test")
def test_smtp_settings(
    payload: SmtpTestRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    to_email = payload.to_email.strip()
    name = payload.name.strip() or "Pengguna Uji"
    template = payload.template.lower().strip()

    try:
        if template == "welcome":
            send_welcome_user_email(
                db,
                to_email=to_email,
                name=name,
                temporary_password="Temp@12345",
            )
            label = "Welcome (create user)"
        elif template == "reset_password":
            send_reset_password_email(
                db,
                to_email=to_email,
                name=name,
                reset_token="test-reset-token",
            )
            label = "Reset password"
        elif template == "plain":
            send_email(
                db,
                to_email=to_email,
                subject="PulseDesk SMTP Test",
                body=(
                    "Ini adalah email uji konfigurasi SMTP dari Project Management System.\n\n"
                    "Jika Anda menerima pesan ini, pengaturan SMTP sudah berfungsi."
                ),
            )
            label = "Plain test"
        else:
            raise HTTPException(status_code=400, detail="template must be welcome, reset_password, or plain")

        return {"ok": True, "message": f"{label} email sent to {to_email}"}
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=str(exc)) from exc
