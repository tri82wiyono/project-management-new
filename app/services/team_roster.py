from __future__ import annotations

from collections import defaultdict

from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.models.models import (
    Project,
    Role,
    Task,
    TaskAssignee,
    TaskStatus,
    TeamMember,
    User,
)
from app.schemas.schemas import TeamMemberCardOut, TeamRosterOut


def _project_savings(budget: int | None, negotiation: int | None) -> int:
    if budget is None or negotiation is None:
        return 0
    return max(0, int(budget) - int(negotiation))


def _pic_name_tokens(pic: str | None) -> set[str]:
    tokens: set[str] = set()
    for part in str(pic or "").split(","):
        name = part.strip().lower()
        if name:
            tokens.add(name)
    return tokens


def build_team_roster(db: Session) -> TeamRosterOut:
    roles = {
        r.code: r.name
        for r in db.scalars(select(Role).where(Role.is_active.is_(True))).all()
    }

    users = list(
        db.scalars(
            select(User)
            .options(joinedload(User.primary_bidang))
            .where(User.is_active.is_(True))
            .order_by(User.name.asc(), User.id.asc())
        )
        .unique()
        .all()
    )
    if not users:
        return TeamRosterOut()

    users_by_id = {u.id: u for u in users}
    name_to_ids: dict[str, list[int]] = defaultdict(list)
    for u in users:
        name_to_ids[u.name.strip().lower()].append(u.id)

    projects = list(
        db.scalars(
            select(Project).options(selectinload(Project.members))
        ).unique().all()
    )

    # user_id -> set(project_id)
    user_projects: dict[int, set[int]] = defaultdict(set)
    project_by_id: dict[int, Project] = {}
    for project in projects:
        project_by_id[project.id] = project
        member_ids = {m.user_id for m in (project.members or []) if m.user_id}
        for uid in member_ids:
            if uid in users_by_id:
                user_projects[uid].add(project.id)
        for token in _pic_name_tokens(project.pic):
            for uid in name_to_ids.get(token, []):
                user_projects[uid].add(project.id)

    tasks = list(
        db.scalars(
            select(Task).options(
                selectinload(Task.assignees),
            )
        )
        .unique()
        .all()
    )

    task_counts: dict[int, dict[str, int]] = defaultdict(
        lambda: {"todo": 0, "in_progress": 0, "review": 0, "done": 0}
    )
    for task in tasks:
        assignee_ids: set[int] = set()
        if task.assignee_id:
            assignee_ids.add(task.assignee_id)
        for link in task.assignees or []:
            if link.user_id:
                assignee_ids.add(link.user_id)
        status_key = (
            task.status.value if isinstance(task.status, TaskStatus) else str(task.status or "todo")
        )
        if status_key not in {"todo", "in_progress", "review", "done"}:
            status_key = "todo"
        for uid in assignee_ids:
            if uid not in users_by_id:
                continue
            task_counts[uid][status_key] += 1
            # Working a task also counts as involvement with that project.
            if task.project_id:
                user_projects[uid].add(task.project_id)

    cards: list[TeamMemberCardOut] = []
    unique_savings_projects: set[int] = set()
    total_savings_unique = 0

    for user in users:
        project_ids = sorted(user_projects.get(user.id, set()))
        counts = task_counts.get(user.id, {"todo": 0, "in_progress": 0, "review": 0, "done": 0})
        has_work = bool(project_ids) or any(counts.values())
        if not has_work:
            continue

        budget_total = 0
        negotiation_total = 0
        savings_total = 0
        for pid in project_ids:
            project = project_by_id.get(pid)
            if not project:
                continue
            budget = getattr(project, "budget", None)
            negotiation = getattr(project, "negotiation", None)
            if budget is not None:
                budget_total += int(budget)
            if negotiation is not None:
                negotiation_total += int(negotiation)
            savings = _project_savings(budget, negotiation)
            savings_total += savings
            if savings > 0 and pid not in unique_savings_projects:
                unique_savings_projects.add(pid)
                total_savings_unique += savings

        bidang = getattr(user, "primary_bidang", None)
        jabatan = roles.get(user.role) or user.role or "Member"
        cards.append(
            TeamMemberCardOut(
                id=user.id,
                name=user.name,
                email=user.email,
                role=user.role or "Member",
                jabatan=jabatan,
                bidang_name=bidang.name if bidang else None,
                avatar_url=user.avatar_url or "",
                is_active=bool(user.is_active),
                project_count=len(project_ids),
                todo=counts["todo"],
                in_progress=counts["in_progress"],
                review=counts["review"],
                done=counts["done"],
                budget_total=budget_total,
                negotiation_total=negotiation_total,
                savings_total=savings_total,
            )
        )

    cards.sort(key=lambda c: (-c.savings_total, -c.project_count, c.name.lower()))
    return TeamRosterOut(
        total_members=len(cards),
        total_projects=len({pid for ids in user_projects.values() for pid in ids}),
        total_savings=total_savings_unique,
        members=cards,
    )
