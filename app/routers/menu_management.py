from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import User
from app.services.auth import require_permission
from app.services import sidebar_menus as menu_svc

router = APIRouter(prefix="/api/menu-management", tags=["menu-management"])


class MenuCreate(BaseModel):
    label: str = Field(min_length=1, max_length=120)
    href: str = Field(min_length=1, max_length=255)
    icon_key: str = Field(default="custom", max_length=80)
    permissions: list[str] = Field(default_factory=list)
    parent_key: str | None = None
    is_active: bool = True
    sort_order: int | None = None


class MenuUpdate(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=120)
    href: str | None = Field(default=None, max_length=255)
    icon_key: str | None = Field(default=None, max_length=80)
    permissions: list[str] | None = None
    parent_key: str | None = None
    clear_parent: bool = False
    is_active: bool | None = None
    sort_order: int | None = None


class MenuReorderItem(BaseModel):
    key: str
    parent_key: str | None = None
    sort_order: int | None = None


class MenuReorderPayload(BaseModel):
    items: list[MenuReorderItem] = Field(default_factory=list)


@router.get("")
def list_menus(
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    rows = menu_svc.list_menu_rows(db, include_inactive=True)
    return {"items": [menu_svc.row_to_dict(r) for r in rows]}


@router.post("", status_code=201)
def create_menu(
    payload: MenuCreate,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    try:
        row = menu_svc.create_custom_menu(
            db,
            label=payload.label,
            href=payload.href,
            icon_key=payload.icon_key or "custom",
            permissions=payload.permissions,
            parent_key=payload.parent_key,
            is_active=payload.is_active,
            sort_order=payload.sort_order,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return menu_svc.row_to_dict(row)


@router.patch("/{menu_id}")
def patch_menu(
    menu_id: int,
    payload: MenuUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    data = payload.model_dump(exclude_unset=True)
    clear_parent = bool(data.pop("clear_parent", False))
    if clear_parent:
        parent_arg: object = None
    elif "parent_key" in data:
        parent_arg = data.pop("parent_key")
    else:
        parent_arg = menu_svc.PARENT_UNSET
    try:
        row = menu_svc.update_menu(
            db,
            menu_id,
            label=data.get("label"),
            href=data.get("href"),
            icon_key=data.get("icon_key"),
            permissions=data.get("permissions"),
            parent_key=parent_arg,
            is_active=data.get("is_active"),
            sort_order=data.get("sort_order"),
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return menu_svc.row_to_dict(row)


@router.delete("/{menu_id}", status_code=204)
def remove_menu(
    menu_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> Response:
    try:
        menu_svc.delete_menu(db, menu_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return Response(status_code=204)


@router.put("/reorder")
def reorder_menus(
    payload: MenuReorderPayload,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    rows = menu_svc.reorder_menus(
        db,
        [
            {"key": i.key, "parent_key": i.parent_key, "sort_order": i.sort_order}
            for i in payload.items
        ],
    )
    return {"items": [menu_svc.row_to_dict(r) for r in rows], "saved": True}


@router.post("/reset")
def reset_menus(
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings.manage")),
) -> dict:
    rows = menu_svc.reset_system_menus(db)
    return {"items": [menu_svc.row_to_dict(r) for r in rows], "reset": True}
