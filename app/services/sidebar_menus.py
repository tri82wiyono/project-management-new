"""Sidebar Menu Management — system registry + DB overrides/custom items."""

from __future__ import annotations

import re
import secrets
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.models import SidebarMenuItem
from app.services.identity import get_or_create_app_identity, normalize_sidebar_nav_tree

PARENT_UNSET = object()


def _nav_items() -> list[dict[str, Any]]:
    from app.templating import NAV_ITEMS

    return list(NAV_ITEMS)


def registry_by_key() -> dict[str, dict[str, Any]]:
    return {str(item["key"]): dict(item) for item in _nav_items() if item.get("key")}


def _safe_internal_href(href: str) -> str:
    value = (href or "").strip()
    if not value.startswith("/") or value.startswith("//") or "://" in value:
        raise ValueError("Href harus path internal yang diawali / (contoh: /reports)")
    if any(ch in value for ch in ("<", ">", '"', "'")):
        raise ValueError("Href mengandung karakter tidak valid")
    return value[:255]


def _slug_key(label: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "_", (label or "menu").strip().lower()).strip("_")
    base = (base or "menu")[:40]
    return f"custom_{base}_{secrets.token_hex(3)}"


def tree_from_rows(rows: list[SidebarMenuItem]) -> list[dict]:
    by_parent: dict[str | None, list[SidebarMenuItem]] = {}
    for row in rows:
        by_parent.setdefault(row.parent_key, []).append(row)
    for kids in by_parent.values():
        kids.sort(key=lambda r: (int(r.sort_order or 0), r.id))

    roots = by_parent.get(None) or []
    # Orphans (parent missing) become roots.
    known = {r.key for r in rows}
    for parent, kids in list(by_parent.items()):
        if parent is not None and parent not in known:
            roots.extend(kids)

    roots = sorted({id(r): r for r in roots}.values(), key=lambda r: (int(r.sort_order or 0), r.id))
    tree: list[dict] = []
    for root in roots:
        children = [c.key for c in (by_parent.get(root.key) or []) if c.key != root.key]
        tree.append({"key": root.key, "children": children})
    return tree


def ensure_sidebar_menus(db: Session) -> list[SidebarMenuItem]:
    """Seed system menus from NAV_ITEMS and adopt existing sidebar_nav_tree order."""
    registry = registry_by_key()
    existing = {
        row.key: row
        for row in db.scalars(select(SidebarMenuItem).order_by(SidebarMenuItem.id.asc())).all()
    }
    identity = get_or_create_app_identity(db)
    tree = normalize_sidebar_nav_tree(getattr(identity, "sidebar_nav_tree", None))

    order_map: dict[str, tuple[int, str | None]] = {}
    if tree:
        cursor = 0
        for node in tree:
            key = str(node.get("key") or "")
            if not key:
                continue
            order_map[key] = (cursor, None)
            cursor += 10
            for child in node.get("children") or []:
                ck = str(child or "")
                if not ck:
                    continue
                order_map[ck] = (cursor, key)
                cursor += 10

    changed = False
    for index, item in enumerate(_nav_items()):
        key = str(item.get("key") or "").strip()
        if not key:
            continue
        sort_order, parent_key = order_map.get(key, (index * 10, item.get("default_parent")))
        if parent_key and parent_key not in registry and parent_key not in existing:
            parent_key = item.get("default_parent")
        row = existing.get(key)
        if row is None:
            row = SidebarMenuItem(
                key=key,
                label=str(item.get("label") or key)[:120],
                icon_key=key,
                href=str(item.get("href") or "")[:255],
                permissions=list(item.get("permissions") or []),
                parent_key=str(parent_key) if parent_key else None,
                sort_order=int(sort_order),
                is_active=True,
                is_system=True,
                gate=str(item.get("gate") or "") or None,
            )
            db.add(row)
            existing[key] = row
            changed = True
            continue

        # Keep system route metadata in sync with code registry.
        href = str(item.get("href") or "")[:255]
        perms = list(item.get("permissions") or [])
        gate = str(item.get("gate") or "") or None
        if (
            not row.is_system
            or row.href != href
            or list(row.permissions or []) != perms
            or (row.gate or None) != gate
        ):
            row.is_system = True
            row.href = href
            row.permissions = perms
            row.gate = gate
            changed = True
        if not row.icon_key:
            row.icon_key = key
            changed = True
        if not tree and key not in order_map and row.parent_key is None and item.get("default_parent"):
            row.parent_key = str(item.get("default_parent"))
            changed = True

    if changed:
        db.commit()
    return list(
        db.scalars(
            select(SidebarMenuItem).order_by(SidebarMenuItem.sort_order.asc(), SidebarMenuItem.id.asc())
        ).all()
    )


def sync_identity_nav_tree(db: Session) -> list[dict]:
    rows = list(
        db.scalars(
            select(SidebarMenuItem)
            .where(SidebarMenuItem.is_active.is_(True))
            .order_by(SidebarMenuItem.sort_order.asc(), SidebarMenuItem.id.asc())
        ).all()
    )
    tree = tree_from_rows(rows)
    identity = get_or_create_app_identity(db)
    identity.sidebar_nav_tree = tree or None
    db.add(identity)
    db.commit()
    return tree


def list_menu_rows(db: Session, *, include_inactive: bool = True) -> list[SidebarMenuItem]:
    ensure_sidebar_menus(db)
    stmt = select(SidebarMenuItem).order_by(SidebarMenuItem.sort_order.asc(), SidebarMenuItem.id.asc())
    if not include_inactive:
        stmt = stmt.where(SidebarMenuItem.is_active.is_(True))
    return list(db.scalars(stmt).all())


def row_to_dict(row: SidebarMenuItem) -> dict[str, Any]:
    return {
        "id": row.id,
        "key": row.key,
        "label": row.label,
        "icon_key": row.icon_key or row.key,
        "href": row.href or "",
        "permissions": list(row.permissions or []),
        "parent_key": row.parent_key,
        "sort_order": int(row.sort_order or 0),
        "is_active": bool(row.is_active),
        "is_system": bool(row.is_system),
        "gate": row.gate or None,
    }


def list_effective_nav_items(db: Session | None = None) -> list[dict[str, Any]]:
    """Flattened nav catalog for sidebar rendering (active only)."""

    def _load(session: Session) -> list[dict[str, Any]]:
        rows = list_menu_rows(session, include_inactive=False)
        registry = registry_by_key()
        by_key = {r.key: r for r in rows}
        # Build ordered flat list: roots then children under each root.
        roots = [r for r in rows if not r.parent_key or r.parent_key not in by_key]
        children_map: dict[str, list[SidebarMenuItem]] = {}
        for r in rows:
            if r.parent_key and r.parent_key in by_key and r.parent_key != r.key:
                children_map.setdefault(r.parent_key, []).append(r)

        flat: list[dict[str, Any]] = []
        used: set[str] = set()

        def push(row: SidebarMenuItem, parent: str | None) -> None:
            if row.key in used:
                return
            reg = registry.get(row.key) if row.is_system else None
            href = (reg.get("href") if reg else None) or row.href or "/"
            permissions = list((reg.get("permissions") if reg else None) or row.permissions or [])
            gate = (reg.get("gate") if reg else None) or row.gate
            flat.append(
                {
                    "key": row.key,
                    "label": row.label or (reg.get("label") if reg else row.key),
                    "icon": row.icon_key or row.key,
                    "href": href,
                    "permissions": permissions,
                    "gate": gate,
                    "parent": parent,
                    "is_system": bool(row.is_system),
                }
            )
            used.add(row.key)

        for root in roots:
            push(root, None)
            for child in children_map.get(root.key) or []:
                push(child, root.key)

        for row in rows:
            if row.key not in used:
                parent = row.parent_key if row.parent_key in used else None
                push(row, parent)
        return flat

    if db is not None:
        return _load(db)

    from app.database import SessionLocal

    session = SessionLocal()
    try:
        return _load(session)
    except Exception:
        # Fallback to code registry if DB not ready.
        return [dict(item) for item in _nav_items()]
    finally:
        session.close()


def create_custom_menu(
    db: Session,
    *,
    label: str,
    href: str,
    icon_key: str = "custom",
    permissions: list[str] | None = None,
    parent_key: str | None = None,
    is_active: bool = True,
    sort_order: int | None = None,
) -> SidebarMenuItem:
    ensure_sidebar_menus(db)
    label_clean = (label or "").strip()
    if not label_clean:
        raise ValueError("Label wajib diisi")
    href_clean = _safe_internal_href(href)
    parent = (parent_key or "").strip() or None
    if parent:
        parent_row = db.scalar(select(SidebarMenuItem).where(SidebarMenuItem.key == parent).limit(1))
        if not parent_row:
            raise ValueError("Parent menu tidak ditemukan")
        if parent_row.parent_key:
            raise ValueError("Submenu tidak boleh punya anak (maks. 1 level)")

    max_order = db.scalar(select(SidebarMenuItem.sort_order).order_by(SidebarMenuItem.sort_order.desc()).limit(1))
    key = _slug_key(label_clean)
    while db.scalar(select(SidebarMenuItem.id).where(SidebarMenuItem.key == key).limit(1)):
        key = _slug_key(label_clean)

    row = SidebarMenuItem(
        key=key,
        label=label_clean[:120],
        icon_key=(icon_key or "custom")[:80],
        href=href_clean,
        permissions=[p for p in (permissions or []) if str(p).strip()],
        parent_key=parent,
        sort_order=int(sort_order) if sort_order is not None else int(max_order or 0) + 10,
        is_active=bool(is_active),
        is_system=False,
        gate=None,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    sync_identity_nav_tree(db)
    return row


def update_menu(
    db: Session,
    menu_id: int,
    *,
    label: str | None = None,
    href: str | None = None,
    icon_key: str | None = None,
    permissions: list[str] | None = None,
    parent_key: str | None | object = PARENT_UNSET,
    is_active: bool | None = None,
    sort_order: int | None = None,
) -> SidebarMenuItem:
    row = db.get(SidebarMenuItem, menu_id)
    if not row:
        raise LookupError("Menu tidak ditemukan")

    if label is not None:
        label_clean = label.strip()
        if not label_clean:
            raise ValueError("Label wajib diisi")
        row.label = label_clean[:120]

    if icon_key is not None:
        row.icon_key = (icon_key or row.key)[:80]

    if not row.is_system:
        if href is not None:
            row.href = _safe_internal_href(href)
        if permissions is not None:
            row.permissions = [p for p in permissions if str(p).strip()]

    if parent_key is not PARENT_UNSET:
        parent = (str(parent_key).strip() if parent_key else "") or None
        if parent == row.key:
            raise ValueError("Menu tidak boleh menjadi parent dirinya sendiri")
        if parent:
            parent_row = db.scalar(select(SidebarMenuItem).where(SidebarMenuItem.key == parent).limit(1))
            if not parent_row:
                raise ValueError("Parent menu tidak ditemukan")
            if parent_row.parent_key:
                raise ValueError("Submenu tidak boleh punya anak (maks. 1 level)")
            child_keys = {
                c.key
                for c in db.scalars(
                    select(SidebarMenuItem).where(SidebarMenuItem.parent_key == row.key)
                ).all()
            }
            if parent in child_keys:
                raise ValueError("Tidak bisa memindahkan parent ke bawah anaknya")
        row.parent_key = parent

    if is_active is not None:
        row.is_active = bool(is_active)
    if sort_order is not None:
        row.sort_order = int(sort_order)

    db.add(row)
    db.commit()
    db.refresh(row)
    sync_identity_nav_tree(db)
    return row


def delete_menu(db: Session, menu_id: int) -> None:
    row = db.get(SidebarMenuItem, menu_id)
    if not row:
        raise LookupError("Menu tidak ditemukan")
    if row.is_system:
        raise ValueError("Menu sistem tidak bisa dihapus (nonaktifkan saja)")
    # Promote children to root.
    children = list(db.scalars(select(SidebarMenuItem).where(SidebarMenuItem.parent_key == row.key)).all())
    for child in children:
        child.parent_key = None
        db.add(child)
    db.delete(row)
    db.commit()
    sync_identity_nav_tree(db)


def reorder_menus(db: Session, items: list[dict[str, Any]]) -> list[SidebarMenuItem]:
    """Apply flat order payload: [{key, parent_key|null, sort_order?}, ...]"""
    ensure_sidebar_menus(db)
    rows = {r.key: r for r in db.scalars(select(SidebarMenuItem)).all()}
    seen: set[str] = set()
    auto_order = 0
    for item in items:
        key = str(item.get("key") or "").strip()
        if not key or key not in rows or key in seen:
            continue
        parent = str(item.get("parent_key") or "").strip() or None
        if parent == key or (parent and parent not in rows):
            parent = None
        if parent and rows[parent].parent_key:
            parent = None
        rows[key].parent_key = parent
        if item.get("sort_order") is not None:
            rows[key].sort_order = int(item.get("sort_order") or 0)
        else:
            rows[key].sort_order = auto_order
            auto_order += 10
        db.add(rows[key])
        seen.add(key)
        auto_order = max(auto_order, int(rows[key].sort_order) + 10)
    # Keep unseen rows at the end.
    for key, row in rows.items():
        if key in seen:
            continue
        row.sort_order = auto_order
        db.add(row)
        auto_order += 10
    db.commit()
    sync_identity_nav_tree(db)
    return list_menu_rows(db, include_inactive=True)


def reset_system_menus(db: Session) -> list[SidebarMenuItem]:
    """Restore system labels/order from NAV_ITEMS; keep custom menus."""
    identity = get_or_create_app_identity(db)
    identity.sidebar_nav_tree = None
    db.add(identity)
    db.commit()

    registry = registry_by_key()
    rows = list(db.scalars(select(SidebarMenuItem)).all())
    for row in rows:
        if not row.is_system:
            continue
        item = registry.get(row.key)
        if not item:
            continue
        row.label = str(item.get("label") or row.key)[:120]
        row.icon_key = row.key
        row.href = str(item.get("href") or "")[:255]
        row.permissions = list(item.get("permissions") or [])
        row.parent_key = str(item.get("default_parent") or "") or None
        row.gate = str(item.get("gate") or "") or None
        row.is_active = True
        row.sort_order = next(
            (i * 10 for i, n in enumerate(_nav_items()) if n.get("key") == row.key),
            row.sort_order,
        )
        db.add(row)
    db.commit()
    sync_identity_nav_tree(db)
    return list_menu_rows(db, include_inactive=True)
