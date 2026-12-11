from __future__ import annotations

from typing import Any

from app.services.identity import get_identity_dict, get_sidebar_nav_tree


NAV_ITEMS = [
    {"key": "dashboard", "label": "Dashboard", "icon": "▦", "href": "/", "permissions": ["dashboard.view"]},
    {"key": "projects", "label": "Projects", "icon": "▣", "href": "/projects", "permissions": ["projects.view"]},
    {"key": "chat", "label": "Chat", "icon": "◌", "href": "/chat", "permissions": ["chat.view", "projects.view"]},
    {
        "key": "tickets",
        "label": "Ticket Management",
        "icon": "◫",
        "href": "/tickets",
        "permissions": ["tickets.view"],
    },
    {"key": "tasks", "label": "Tasks", "icon": "☰", "href": "/tasks", "permissions": ["tasks.view"]},
    {
        "key": "sprints",
        "label": "Sprints",
        "icon": "◔",
        "href": "/sprints",
        "permissions": ["sprints.view", "tasks.view"],
    },
    {
        "key": "users",
        "label": "Users",
        "icon": "◎",
        "href": "/users",
        "permissions": ["users.view", "users.manage"],
    },
    {
        "key": "organization",
        "label": "Organisasi",
        "icon": "⬡",
        "href": "/organization",
        # Admin-only (via organization.manage / Admin catalog sync).
        "permissions": ["organization.manage"],
    },
    {"key": "audit", "label": "Log Audit", "icon": "▥", "href": "/audit", "permissions": ["audit.view"]},
    {
        "key": "timeline",
        "label": "Timeline",
        "icon": "▤",
        "href": "/timeline",
        "permissions": ["timeline.view", "projects.view"],
    },
    {"key": "team", "label": "Team", "icon": "◎", "href": "/team", "permissions": ["dashboard.view"]},
    {
        "key": "reports",
        "label": "Reports",
        "icon": "◔",
        "href": "/reports",
        "permissions": ["reports.view", "projects.view"],
    },
    {
        "key": "calendar",
        "label": "Calendar",
        "icon": "◔",
        "href": "/calendar",
        "permissions": ["calendar.view", "dashboard.view"],
    },
    {
        "key": "contracts",
        "label": "Early Warning",
        "icon": "⚠",
        "href": "/contracts",
        # Visibility further gated by checklist in _page_context (contract_ew).
        "permissions": ["dashboard.view"],
        "gate": "contract_ew",
    },
    {
        "key": "api_management",
        "label": "API Management",
        "icon": "⌁",
        "href": "/api-management",
        "permissions": ["api.manage", "settings.manage"],
    },
    {
        "key": "api_simulator",
        "label": "Simulator",
        "icon": "▷",
        "href": "/api-management/simulator",
        "permissions": ["api.manage", "settings.manage"],
        "default_parent": "api_management",
    },
    {
        "key": "api_docs",
        "label": "Dokumentasi",
        "icon": "📄",
        "href": "/api-management/docs",
        "permissions": ["api.manage", "settings.manage"],
        "default_parent": "api_management",
    },
    {
        "key": "menu_management",
        "label": "Menu Management",
        "icon": "☰",
        "href": "/menu-management",
        "permissions": ["settings.manage"],
    },
    {
        "key": "settings",
        "label": "Settings",
        "icon": "⚙",
        "href": "/settings",
        "permissions": ["settings.manage"],
    },
]

# Keep mobile footer to core destinations only (single row).
# Chat / Sprint remain available from sidebar & project pages.
MOBILE_NAV_ITEMS = [
    {"key": "dashboard", "label": "Home", "icon": "⌂", "href": "/", "permissions": ["dashboard.view"]},
    {"key": "projects", "label": "Project", "icon": "▣", "href": "/projects", "permissions": ["projects.view"]},
    {
        "key": "create_project",
        "label": "Create",
        "icon": "✎",
        "href": "/projects/new",
        "permissions": ["projects.create", "projects.manage", "projects.update"],
    },
    {"key": "tasks", "label": "Task", "icon": "☰", "href": "/tasks", "permissions": ["tasks.view"]},
    # Account is available to any authenticated user (no module permission).
    {"key": "account", "label": "Account", "icon": "◎", "href": "/account", "permissions": []},
]


def filter_nav_items(
    items: list[dict[str, Any]],
    *,
    allowed_permissions: set[str] | None,
    authenticated: bool,
) -> list[dict[str, Any]]:
    """Return nav entries the user may see. Empty permissions = authenticated only."""
    if not authenticated:
        return []
    if allowed_permissions is None:
        # Unknown permission set — show nothing privileged (fail closed for module links).
        return [item for item in items if not item.get("permissions")]

    filtered: list[dict[str, Any]] = []
    for item in items:
        required = list(item.get("permissions") or [])
        if not required:
            filtered.append(item)
            continue
        if any(perm in allowed_permissions for perm in required):
            filtered.append(item)
    return filtered


def apply_sidebar_nav_tree(
    items: list[dict[str, Any]],
    tree: list[dict[str, Any]] | None,
) -> list[dict[str, Any]]:
    """Reorder filtered nav items and mark submenu parents from global settings tree.

    Items with ``default_parent`` nest under that parent when the saved tree does not
    place them elsewhere (so new API Management children appear automatically).
    """
    if not items:
        return []
    by_key = {str(item.get("key")): dict(item) for item in items if item.get("key")}
    item_order = [str(item.get("key")) for item in items if item.get("key")]

    working: list[dict[str, Any]] = []
    placed: set[str] = set()

    if tree:
        for node in tree:
            if not isinstance(node, dict):
                continue
            key = str(node.get("key") or "").strip()
            if not key or key not in by_key or key in placed:
                continue
            children: list[str] = []
            placed.add(key)
            for child_key in node.get("children") or []:
                ck = str(child_key or "").strip()
                if not ck or ck not in by_key or ck in placed or ck == key:
                    continue
                children.append(ck)
                placed.add(ck)
            working.append({"key": key, "children": children})

        # New menus with default_parent attach under parent if not already placed.
        for key in item_order:
            if key in placed:
                continue
            parent_key = str(by_key[key].get("default_parent") or "").strip()
            if not parent_key or parent_key not in by_key:
                continue
            parent_node = next((n for n in working if n["key"] == parent_key), None)
            if parent_node is None:
                continue
            parent_node["children"].append(key)
            placed.add(key)

        for key in item_order:
            if key in placed:
                continue
            working.append({"key": key, "children": []})
            placed.add(key)
    else:
        # No saved tree: keep NAV_ITEMS order and nest default_parent children.
        default_children: dict[str, list[str]] = {}
        for key in item_order:
            parent_key = str(by_key[key].get("default_parent") or "").strip()
            if parent_key and parent_key in by_key:
                default_children.setdefault(parent_key, []).append(key)

        child_keys = {ck for kids in default_children.values() for ck in kids}
        for key in item_order:
            if key in child_keys:
                continue
            working.append({"key": key, "children": list(default_children.get(key) or [])})

    ordered: list[dict[str, Any]] = []
    used: set[str] = set()
    for node in working:
        key = str(node.get("key") or "")
        if not key or key not in by_key or key in used:
            continue
        ordered.append({**by_key[key], "parent": None})
        used.add(key)
        for child_key in node.get("children") or []:
            ck = str(child_key or "")
            if not ck or ck not in by_key or ck in used:
                continue
            ordered.append({**by_key[ck], "parent": key})
            used.add(ck)
    return ordered


def build_page_context(
    *,
    active_page: str = "dashboard",
    page_title: str = "Good day!",
    page_subtitle: str = "Plan, track, and deliver projects with your team.",
    current_user: dict[str, Any] | None = None,
    extra: dict[str, Any] | None = None,
    allowed_permissions: set[str] | None = None,
) -> dict[str, Any]:
    identity = get_identity_dict()
    user = current_user or {
        "name": "Guest",
        "avatar_url": "https://api.dicebear.com/7.x/initials/svg?seed=Guest&backgroundColor=1f5fd6",
        "role": "Guest",
        "email": "",
    }
    authenticated = bool(user.get("id")) and (user.get("role") or "") != "Guest"
    # Admin bypass is enforced in user_has_permission; callers should pass the resolved set.
    perms = allowed_permissions if authenticated else set()
    from app.services.sidebar_menus import list_effective_nav_items

    # Prefer DB-managed menus; fall back to code registry + saved tree.
    catalog = list_effective_nav_items() if authenticated else []
    if catalog:
        nav_filtered = filter_nav_items(
            catalog,
            allowed_permissions=perms,
            authenticated=authenticated,
        )
        # Already flattened with parent markers from Menu Management.
        nav_items = nav_filtered
        nav_tree = get_sidebar_nav_tree() if authenticated else []
    else:
        nav_filtered = filter_nav_items(
            NAV_ITEMS,
            allowed_permissions=perms,
            authenticated=authenticated,
        )
        nav_tree = get_sidebar_nav_tree() if authenticated else []
        nav_items = apply_sidebar_nav_tree(nav_filtered, nav_tree)
    context: dict[str, Any] = {
        "app_name": identity.get("app_name") or "Project Management System",
        "active_page": active_page,
        "page_title": page_title,
        "page_subtitle": page_subtitle,
        "search_placeholder": "Cari project, task, ticket, atau sprint...",
        "footer_note": identity.get("footer_note") or "Divisi Teknologi Informasi",
        "brand": {
            "mark": identity.get("brand_mark") or "PM",
            "name": identity.get("brand_name") or "PulseDesk",
            "tagline": identity.get("brand_tagline") or "Project OS",
        },
        "workspace": {
            "label": identity.get("workspace_label") or "Workspace",
            "name": identity.get("workspace_name") or "Fintech Delivery",
        },
        "organization_name": identity.get("organization_name") or "Bank Sumut",
        "current_user": user,
        "nav_items": nav_items,
        "sidebar_nav_tree": nav_tree,
        "mobile_nav_items": filter_nav_items(
            MOBILE_NAV_ITEMS, allowed_permissions=perms, authenticated=authenticated
        ),
    }
    if extra:
        context.update(extra)
    return context
