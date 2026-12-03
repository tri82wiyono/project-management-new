"""Mobile bottom-nav bootstrap — JWT only."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import User
from app.services import mobile_jwt as jwt_svc
from app.services.mobile_deps import require_mobile_jwt
from app.services.roles import user_has_permission

router = APIRouter(prefix="/api/mobile/nav", tags=["mobile-nav"])


@router.get("/bootstrap")
def mobile_nav_bootstrap(
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_jwt),
) -> dict:
    """Konfigurasi bottom nav Flutter (Home / Project / Create / Task / Account)."""
    can = {
        "dashboard": user_has_permission(db, user, "dashboard.view"),
        "projects": user_has_permission(db, user, "projects.view"),
        "projects_create": user_has_permission(db, user, "projects.create")
        or user_has_permission(db, user, "projects.manage"),
        "tasks": user_has_permission(db, user, "tasks.view"),
        "tasks_create": user_has_permission(db, user, "tasks.manage"),
        "sprints": user_has_permission(db, user, "sprints.view")
        or user_has_permission(db, user, "tasks.view"),
        "sprints_create": user_has_permission(db, user, "sprints.manage")
        or user_has_permission(db, user, "tasks.manage"),
        "tickets": user_has_permission(db, user, "tickets.view"),
        "tickets_create": user_has_permission(db, user, "tickets.manage"),
    }
    # Create FAB: permission flags for Flutter sheet. POST create APIs menyusul;
    # fase ini fokus list/detail halaman + ubah password.
    create_actions = []
    if can["projects_create"]:
        create_actions.append({"key": "project", "label": "Buat Project", "enabled": True})
    if can["tasks_create"]:
        create_actions.append({"key": "task", "label": "Buat Task", "enabled": True})
    if can["sprints_create"]:
        create_actions.append({"key": "sprint", "label": "Buat Sprint", "enabled": True})
    if can["tickets_create"]:
        create_actions.append({"key": "ticket", "label": "Buat Tiket", "enabled": True})

    tabs = [
        {
            "key": "home",
            "label": "Home",
            "enabled": can["dashboard"],
            "endpoint": "/api/mobile/dashboard/home",
        },
        {
            "key": "project",
            "label": "Project",
            "enabled": can["projects"],
            "endpoint": "/api/mobile/projects",
            "children": [
                {"key": "sprints", "label": "Sprint", "enabled": can["sprints"], "endpoint": "/api/mobile/sprints"},
                {"key": "tickets", "label": "Tiket", "enabled": can["tickets"], "endpoint": "/api/mobile/tickets"},
            ],
        },
        {
            "key": "create",
            "label": "Create",
            "enabled": bool(create_actions),
            "actions": create_actions,
        },
        {
            "key": "task",
            "label": "Task",
            "enabled": can["tasks"],
            "endpoint": "/api/mobile/tasks",
        },
        {
            "key": "account",
            "label": "Account",
            "enabled": True,
            "endpoint": "/api/mobile/account",
        },
    ]
    return {
        "ok": True,
        "user": jwt_svc.user_public(user),
        "permissions": can,
        "tabs": tabs,
    }
