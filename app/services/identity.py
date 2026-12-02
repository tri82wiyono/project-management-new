from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.models import AppIdentity


def _is_local_url(url: str) -> bool:
    lower = (url or "").strip().lower()
    return (
        not lower
        or "localhost" in lower
        or "127.0.0.1" in lower
        or lower.startswith("http://0.0.0.0")
    )


def resolve_public_app_url(*candidates: str | None) -> str:
    """Pick a public app URL; skip localhost so email CTA tidak mengarah ke laptop."""
    cfg = get_settings()
    ordered = [*(candidates or ()), cfg.app_url, "https://pm.banksumut.co.id"]
    non_local: list[str] = []
    for raw in ordered:
        url = (raw or "").strip().rstrip("/")
        if not url:
            continue
        if not _is_local_url(url):
            return url
        non_local.append(url)
    return non_local[0] if non_local else "https://pm.banksumut.co.id"


def _defaults() -> dict:
    cfg = get_settings()
    return {
        "app_name": cfg.app_name,
        "brand_name": "PulseDesk",
        "brand_mark": "PM",
        "brand_tagline": "Project OS",
        "workspace_label": "Workspace",
        "workspace_name": "Fintech Delivery",
        "organization_name": "Bank Sumut",
        "app_url": resolve_public_app_url(cfg.app_url),
        "footer_note": "Built with FastAPI · PostgreSQL",
        "support_email": "notification@banksumut.co.id",
    }


def get_or_create_app_identity(db: Session) -> AppIdentity:
    row = db.scalar(select(AppIdentity).order_by(AppIdentity.id.asc()).limit(1))
    if row:
        return row
    row = AppIdentity(**_defaults())
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def normalize_sidebar_nav_tree(raw) -> list[dict]:
    """Normalize stored/local nav tree to [{key, children: [str, ...]}, ...]."""
    if not isinstance(raw, list) or not raw:
        return []
    if isinstance(raw[0], str):
        return [{"key": str(k), "children": []} for k in raw if isinstance(k, str) and k.strip()]

    seen: set[str] = set()
    tree: list[dict] = []
    for node in raw:
        if not isinstance(node, dict):
            continue
        key = str(node.get("key") or "").strip()
        if not key or key in seen:
            continue
        seen.add(key)
        children: list[str] = []
        for child in node.get("children") or []:
            ck = str(child or "").strip()
            if not ck or ck in seen or ck == key:
                continue
            seen.add(ck)
            children.append(ck)
        tree.append({"key": key, "children": children})
    return tree


def get_sidebar_nav_tree(db: Session | None = None) -> list[dict]:
    if db is not None:
        row = get_or_create_app_identity(db)
        return normalize_sidebar_nav_tree(getattr(row, "sidebar_nav_tree", None))

    from app.database import SessionLocal

    session = SessionLocal()
    try:
        row = get_or_create_app_identity(session)
        return normalize_sidebar_nav_tree(getattr(row, "sidebar_nav_tree", None))
    except Exception:
        return []
    finally:
        session.close()


def identity_to_dict(row: AppIdentity) -> dict:
    return {
        "id": row.id,
        "app_name": row.app_name,
        "brand_name": row.brand_name,
        "brand_mark": row.brand_mark,
        "brand_tagline": row.brand_tagline,
        "workspace_label": row.workspace_label,
        "workspace_name": row.workspace_name,
        "organization_name": row.organization_name,
        "app_url": resolve_public_app_url(row.app_url),
        "footer_note": row.footer_note,
        "support_email": row.support_email,
        "sidebar_nav_tree": normalize_sidebar_nav_tree(getattr(row, "sidebar_nav_tree", None)),
        "updated_at": row.updated_at,
    }


def get_identity_dict(db: Session | None = None) -> dict:
    """Return identity as dict; opens a short session when db is not provided."""
    if db is not None:
        return identity_to_dict(get_or_create_app_identity(db))

    from app.database import SessionLocal

    session = SessionLocal()
    try:
        return identity_to_dict(get_or_create_app_identity(session))
    except Exception:
        return _defaults()
    finally:
        session.close()
