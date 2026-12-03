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
    """Konfigurasi bottom nav Flutter (Home / Project / Create / Task / Account).

    Mobile **tidak** membuat project — create project hanya di web.
    Create FAB: tambah task dan/atau tiket.
    """
    can = {
        "dashboard": user_has_permission(db, user, "dashboard.view"),
        "projects": user_has_permission(db, user, "projects.view"),
        "projects_create": False,  # sengaja dinonaktifkan di mobile
        "tasks": user_has_permission(db, user, "tasks.view"),
        "tasks_create": user_has_permission(db, user, "tasks.manage"),
        "tasks_update_status": user_has_permission(db, user, "tasks.manage"),
        "tasks_add_note": user_has_permission(db, user, "tasks.manage"),
        "sprints": user_has_permission(db, user, "sprints.view")
        or user_has_permission(db, user, "tasks.view"),
        "sprints_create": False,  # create sprint tidak dari mobile (fase ini)
        "sprints_update_status": user_has_permission(db, user, "sprints.manage")
        or user_has_permission(db, user, "tasks.manage"),
        "tickets": user_has_permission(db, user, "tickets.view"),
        "tickets_create": user_has_permission(db, user, "tickets.manage"),
        "notifications": True,
    }
    create_actions = []
    if can["tasks_create"]:
        create_actions.append(
            {
                "key": "task",
                "label": "Buat Task",
                "enabled": True,
                "method": "POST",
                "path": "/api/mobile/tasks",
                "note": "Wajib pilih project_id. Tidak ada create project di mobile.",
            }
        )
    if can["tickets_create"]:
        create_actions.append(
            {
                "key": "ticket",
                "label": "Buat Tiket",
                "enabled": True,
                "method": "POST",
                "path": "/api/mobile/tickets",
                "note": "Wajib project_id + title. Status awal selalu open.",
            }
        )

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
            "detail_endpoint": "/api/mobile/projects/{id}/workspace",
            "children": [
                {
                    "key": "sprints",
                    "label": "Sprint",
                    "enabled": can["sprints"],
                    "endpoint": "/api/mobile/sprints",
                },
                {
                    "key": "tickets",
                    "label": "Tiket",
                    "enabled": can["tickets"],
                    "endpoint": "/api/mobile/tickets",
                },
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
        "notifications_endpoint": "/api/mobile/notifications",
    }
