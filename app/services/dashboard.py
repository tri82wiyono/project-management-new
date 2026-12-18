from __future__ import annotations

from calendar import monthrange
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import and_, cast, false, func, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Session, joinedload

from app.models.models import (
    AppNotification,
    Bidang,
    ContractEarlyWarningViewer,
    Division,
    Project,
    ProjectStatus,
    Sprint,
    SprintStatus,
    Task,
    TaskAssignee,
    TaskStatus,
    Ticket,
    TicketPriority,
    TicketStatus,
    User,
)
from app.schemas.schemas import (
    AnalyticsPoint,
    AnalyticsResponse,
    CalendarDay,
    CalendarResponse,
    ClassificationOverview,
    ClassificationOverviewItem,
    ClassificationTaskBreakdown,
    DashboardKPI,
    DashboardStatsResponse,
    DashboardStatsScope,
    DashboardStatsValues,
    DashboardSprintOverview,
    DashSprintDoneItem,
    DashSprintDueItem,
    DashSprintDueModule,
    DashSprintProject,
    DeadlineItem,
    KanbanBoard,
    KanbanColumn,
    OverdueAlert,
    OverdueItem,
    ProjectProgress,
    TaskOut,
    TeamOverview,
    TimelineItem,
    UserOut,
)
from app.services import org_scope
from app.services.roles import user_has_permission
from app.services.workspace import (
    list_workspace_divisions,
    resolve_workspace_division_id,
    workspace_division_id,
)

CONTRACT_NEAR_DAYS = 30
# Early Warning menu/page is limited to this Bidang (name match, case-insensitive).
CONTRACT_EW_BIDANG_NEEDLE = "it governance and strategy"


def _load_user_primary_bidang(db: Session, user: User | None) -> Bidang | None:
    if user is None:
        return None
    bidang = getattr(user, "primary_bidang", None)
    if bidang is not None:
        return bidang
    if not user.primary_bidang_id:
        return None
    return db.get(Bidang, int(user.primary_bidang_id))


def user_in_contract_ew_bidang(db: Session, user: User | None) -> bool:
    """True when user's primary placement is Bidang IT Governance and Strategy."""
    bidang = _load_user_primary_bidang(db, user)
    if bidang is None:
        return False
    name = f"{bidang.name or ''} {bidang.code or ''}".strip().lower()
    return CONTRACT_EW_BIDANG_NEEDLE in name


def can_manage_contract_viewers(db: Session, user: User | None, division_id: int | None = None) -> bool:
    """Kelola akses: Admin atau anggota Bidang IT Governance and Strategy."""
    if user is None:
        return False
    ctx = org_scope.load_user_org_context(db, user)
    if ctx.is_admin:
        return True
    if not user_in_contract_ew_bidang(db, user):
        return False
    if division_id is None:
        return True
    # Governance may manage viewers for divisions they lead; otherwise any division ok for Admin only.
    if ctx.led_division_ids and int(division_id) in ctx.led_division_ids:
        return True
    # Non-leader governance staff: still allow manage (oversight role).
    return True


def can_view_all_contracts(db: Session, user: User | None) -> bool:
    """Admin atau Bidang IT Governance and Strategy melihat seluruh kontrak EW."""
    if user is None:
        return False
    ctx = org_scope.load_user_org_context(db, user)
    if ctx.is_admin:
        return True
    return user_in_contract_ew_bidang(db, user)


def granted_contract_division_ids(db: Session, user: User | None) -> set[int]:
    if user is None:
        return set()
    return set(
        db.scalars(
            select(ContractEarlyWarningViewer.division_id).where(
                ContractEarlyWarningViewer.user_id == user.id
            )
        ).all()
    )


def can_view_contract_early_warning(db: Session, user: User | None) -> bool:
    """Menu/panel Early Warning: hanya Bidang IT Governance and Strategy (+ Admin)."""
    if user is None:
        return False
    return can_view_all_contracts(db, user)


def _contract_visibility_filter(db: Session, user: User | None):
    """Filter kontrak: workspace divisi > all (Admin/Governance) > checklist grant."""
    div_ws = workspace_division_id.get()
    if div_ws is not None:
        if user and can_view_all_contracts(db, user):
            return Project.owner_division_id == int(div_ws)
        granted = granted_contract_division_ids(db, user)
        if int(div_ws) in granted:
            return Project.owner_division_id == int(div_ws)
        return false()
    if user is None:
        return false()
    if can_view_all_contracts(db, user):
        return None
    granted = granted_contract_division_ids(db, user)
    if not granted:
        return false()
    return Project.owner_division_id.in_(sorted(granted))


def list_contract_viewer_candidates(db: Session, division_id: int) -> list[dict]:
    """Kandidat akses: hanya user Bidang IT Governance and Strategy di divisi tersebut."""
    div_id = int(division_id)
    by_id: dict[int, dict] = {}

    placed = db.execute(
        select(User)
        .join(Bidang, Bidang.id == User.primary_bidang_id)
        .where(
            Bidang.division_id == div_id,
            User.is_active.is_(True),
            func.lower(Bidang.name).like(f"%{CONTRACT_EW_BIDANG_NEEDLE}%"),
        )
        .order_by(User.name.asc())
    ).scalars().unique().all()
    for u in placed:
        by_id[u.id] = {
            "id": u.id,
            "name": u.name,
            "email": u.email,
            "role": u.role,
            "avatar_url": u.avatar_url,
            "is_division_leader": False,
            "is_bidang_leader": False,
            "labels": ["IT Governance and Strategy"],
        }

    return sorted(by_id.values(), key=lambda r: (r["name"] or "").lower())


def get_contract_viewers(db: Session, division_id: int) -> list[dict]:
    rows = db.scalars(
        select(ContractEarlyWarningViewer)
        .options(joinedload(ContractEarlyWarningViewer.user))
        .where(ContractEarlyWarningViewer.division_id == int(division_id))
        .order_by(ContractEarlyWarningViewer.id.asc())
    ).unique().all()
    out = []
    for row in rows:
        user = row.user
        if not user:
            continue
        out.append(
            {
                "id": user.id,
                "name": user.name,
                "email": user.email,
                "role": user.role,
                "avatar_url": user.avatar_url,
            }
        )
    return out


def set_contract_viewers(db: Session, division_id: int, user_ids: list[int]) -> list[dict]:
    division = db.get(Division, int(division_id))
    if not division or not division.is_active:
        raise ValueError("Divisi tidak ditemukan atau nonaktif")

    wanted = sorted({int(uid) for uid in user_ids if int(uid) > 0})
    # Hanya izinkan user yang benar-benar berada di divisi tersebut.
    allowed = {u["id"] for u in list_contract_viewer_candidates(db, division_id)}
    wanted = [uid for uid in wanted if uid in allowed]

    existing = db.scalars(
        select(ContractEarlyWarningViewer).where(
            ContractEarlyWarningViewer.division_id == int(division_id)
        )
    ).all()
    existing_ids = {row.user_id for row in existing}
    wanted_set = set(wanted)

    for row in existing:
        if row.user_id not in wanted_set:
            db.delete(row)
    for uid in wanted_set - existing_ids:
        db.add(ContractEarlyWarningViewer(division_id=int(division_id), user_id=uid))
    db.commit()
    return get_contract_viewers(db, division_id)


def get_contract_early_warning(db: Session, user: User | None = None) -> dict:
    """Early warning kontrak (project klasifikasi contract) by JTO / end_date."""
    can_view = can_view_contract_early_warning(db, user)
    can_manage = can_manage_contract_viewers(db, user)
    empty = {
        "near_days": CONTRACT_NEAR_DAYS,
        "can_view": False,
        "can_manage": bool(can_manage),
        "can_view_all": False,
        "counts": {"active": 0, "near": 0, "overdue": 0},
        "active": [],
        "near": [],
        "overdue": [],
    }
    # Managers may open "Kelola akses" without being checklist viewers themselves.
    if not can_view:
        return empty

    today = date.today()
    near_until = today + timedelta(days=CONTRACT_NEAR_DAYS)
    scope = _contract_visibility_filter(db, user)

    stmt = (
        select(Project)
        .options(joinedload(Project.owner_division), joinedload(Project.owner_bidang))
        .where(cast(Project.work_categories, JSONB).contains(["contract"]))
    )
    if scope is not None:
        stmt = stmt.where(scope)
    projects = db.scalars(stmt.order_by(Project.end_date.asc(), Project.name.asc())).unique().all()

    active: list[dict] = []
    near: list[dict] = []
    overdue: list[dict] = []

    for p in projects:
        end = p.end_date
        days_left = (end - today).days if end else None
        division = getattr(p, "owner_division", None)
        bidang = getattr(p, "owner_bidang", None)
        row = {
            "id": p.id,
            "name": p.name,
            "pic": (p.pic or "").strip() or "—",
            "status": p.status.value if hasattr(p.status, "value") else str(p.status or ""),
            "progress": round(float(p.progress or 0), 0),
            "start_date": p.start_date.isoformat() if p.start_date else None,
            "end_date": end.isoformat() if end else None,
            "days_left": days_left,
            "owner_division_id": p.owner_division_id,
            "owner_division_name": division.name if division else "—",
            "owner_bidang_name": bidang.name if bidang else "",
        }
        if end is None:
            active.append(row)
            continue
        if end < today:
            overdue.append(row)
        elif end <= near_until:
            near.append(row)
        else:
            active.append(row)

    return {
        "near_days": CONTRACT_NEAR_DAYS,
        "can_view": True,
        "can_manage": can_manage,
        "can_view_all": can_view_all_contracts(db, user) if user else False,
        "counts": {
            "active": len(active),
            "near": len(near),
            "overdue": len(overdue),
        },
        "active": active,
        "near": near,
        "overdue": overdue,
    }


def _project_scope(db: Session, user: User | None):
    """Visibility for dashboard. Workspace divisi → seluruh project divisi (termasuk bidang)."""
    div_id = workspace_division_id.get()
    if div_id is not None:
        return Project.owner_division_id == int(div_id)
    if user is None:
        return None
    return org_scope.project_visibility_filter(db, user)


def _task_scope(db: Session, user: User | None):
    div_id = workspace_division_id.get()
    if div_id is not None:
        return Task.project_id.in_(
            select(Project.id).where(Project.owner_division_id == int(div_id))
        )
    if user is None:
        return None
    return org_scope.task_visibility_filter(db, user)


def _and_scope(clause, scope):
    if scope is None:
        return clause
    if clause is None:
        return scope
    return and_(clause, scope)


STATUS_LABELS = {
    TaskStatus.todo: "To Do",
    TaskStatus.in_progress: "In Progress",
    TaskStatus.review: "Review",
    TaskStatus.done: "Done",
}

PROJECT_CLASSIFICATIONS = (
    ("business_support", "Business Support", "Bisnis dan layanan perbankan"),
    ("supporting", "Supporting", "Operasional dan internal"),
    ("security", "Security", "Keamanan informasi dan sistem"),
    ("compliance", "Compliance", "Regulasi dan kepatuhan"),
    ("contract", "Contract", "Kontrak dan perjanjian pihak ketiga"),
)


def _task_assignees(task: Task) -> list[UserOut]:
    people: list[UserOut] = []
    seen: set[int] = set()
    for link in task.assignees or []:
        if not link.user or link.user.id in seen:
            continue
        people.append(UserOut.model_validate(link.user))
        seen.add(link.user.id)
    if task.assignee and task.assignee.id not in seen:
        people.insert(0, UserOut.model_validate(task.assignee))
    return people


def _task_out(task: Task) -> TaskOut:
    assignees = _task_assignees(task)
    primary = assignees[0] if assignees else None
    notes = list(task.notes or [])
    notes_count = len(notes)
    has_problem = any((n.kind or "problem") == "problem" for n in notes)
    documents = list(getattr(task, "documents", None) or [])
    documents_count = len(documents)
    sprint = getattr(task, "sprint", None)
    project = task.project
    return TaskOut(
        id=task.id,
        title=task.title,
        description=task.description,
        category=task.category,
        ti_stage=getattr(task, "ti_stage", None),
        status=task.status,
        priority=task.priority,
        due_date=task.due_date,
        project_id=task.project_id,
        sprint_id=task.sprint_id,
        sprint_name=sprint.name if sprint else None,
        assignee_id=primary.id if primary else task.assignee_id,
        assignee_ids=[u.id for u in assignees],
        completed_at=task.completed_at,
        created_at=task.created_at,
        assignee=primary,
        assignees=assignees,
        project_name=project.name if project else None,
        project_progress=float(project.progress) if project else None,
        project_work_type=getattr(project, "work_type", None) if project else None,
        notes_count=notes_count,
        has_problem=has_problem,
        documents_count=documents_count,
    )


def _growth(current: float | int, previous: float | int) -> float:
    current = float(current)
    previous = float(previous)
    if previous <= 0:
        return 100.0 if current > 0 else 0.0
    return round(((current - previous) / previous) * 100.0, 1)


def _period_bounds(days: int = 30) -> tuple[datetime, datetime, datetime]:
    now = datetime.now(timezone.utc)
    current_start = now - timedelta(days=days)
    previous_start = current_start - timedelta(days=days)
    return previous_start, current_start, now


def get_kpi(db: Session, user: User | None = None) -> DashboardKPI:
    prev_start, curr_start, now = _period_bounds(30)
    p_scope = _project_scope(db, user)
    t_scope = _task_scope(db, user)

    # Aggregate counts in fewer round-trips
    p_count_stmt = select(func.count()).select_from(Project)
    if p_scope is not None:
        p_count_stmt = p_count_stmt.where(p_scope)
    total_projects = db.scalar(p_count_stmt) or 0

    status_stmt = select(Task.status, func.count()).group_by(Task.status)
    if t_scope is not None:
        status_stmt = status_stmt.where(t_scope)
    status_rows = db.execute(status_stmt).all()
    status_map = {row[0]: int(row[1]) for row in status_rows}
    completed_tasks = status_map.get(TaskStatus.done, 0)
    in_progress = status_map.get(TaskStatus.in_progress, 0) + status_map.get(TaskStatus.review, 0)

    projects_curr = (
        db.scalar(
            select(func.count())
            .select_from(Project)
            .where(_and_scope(and_(Project.created_at >= curr_start, Project.created_at <= now), p_scope))
        )
        or 0
    )
    projects_prev = (
        db.scalar(
            select(func.count())
            .select_from(Project)
            .where(_and_scope(and_(Project.created_at >= prev_start, Project.created_at < curr_start), p_scope))
        )
        or 0
    )

    completed_curr = (
        db.scalar(
            select(func.count())
            .select_from(Task)
            .where(
                _and_scope(
                    and_(
                        Task.status == TaskStatus.done,
                        Task.completed_at.is_not(None),
                        Task.completed_at >= curr_start,
                        Task.completed_at <= now,
                    ),
                    t_scope,
                )
            )
        )
        or 0
    )
    completed_prev = (
        db.scalar(
            select(func.count())
            .select_from(Task)
            .where(
                _and_scope(
                    and_(
                        Task.status == TaskStatus.done,
                        Task.completed_at.is_not(None),
                        Task.completed_at >= prev_start,
                        Task.completed_at < curr_start,
                    ),
                    t_scope,
                )
            )
        )
        or 0
    )

    in_progress_curr = in_progress
    in_progress_prev = (
        db.scalar(
            select(func.count())
            .select_from(Task)
            .where(
                _and_scope(
                    and_(
                        Task.status.in_([TaskStatus.in_progress, TaskStatus.review]),
                        Task.created_at < curr_start,
                    ),
                    t_scope,
                )
            )
        )
        or 0
    )

    # On-time rate via SQL (hindari load semua task done ke Python)
    done_with_due = (
        db.scalar(
            select(func.count())
            .select_from(Task)
            .where(
                _and_scope(
                    and_(
                        Task.status == TaskStatus.done,
                        Task.due_date.is_not(None),
                        Task.completed_at.is_not(None),
                    ),
                    t_scope,
                )
            )
        )
        or 0
    )
    on_time = (
        db.scalar(
            select(func.count())
            .select_from(Task)
            .where(
                _and_scope(
                    and_(
                        Task.status == TaskStatus.done,
                        Task.due_date.is_not(None),
                        Task.completed_at.is_not(None),
                        func.date(Task.completed_at) <= Task.due_date,
                    ),
                    t_scope,
                )
            )
        )
        or 0
    )
    on_time_delivery = round((on_time / done_with_due) * 100, 1) if done_with_due else 0.0

    prev_done = (
        db.scalar(
            select(func.count())
            .select_from(Task)
            .where(
                _and_scope(
                    and_(
                        Task.status == TaskStatus.done,
                        Task.due_date.is_not(None),
                        Task.completed_at.is_not(None),
                        Task.completed_at >= prev_start,
                        Task.completed_at < curr_start,
                    ),
                    t_scope,
                )
            )
        )
        or 0
    )
    prev_on_time = (
        db.scalar(
            select(func.count())
            .select_from(Task)
            .where(
                _and_scope(
                    and_(
                        Task.status == TaskStatus.done,
                        Task.due_date.is_not(None),
                        Task.completed_at.is_not(None),
                        Task.completed_at >= prev_start,
                        Task.completed_at < curr_start,
                        func.date(Task.completed_at) <= Task.due_date,
                    ),
                    t_scope,
                )
            )
        )
        or 0
    )
    prev_on_time_pct = round((prev_on_time / prev_done) * 100, 1) if prev_done else 0.0

    return DashboardKPI(
        total_projects=total_projects,
        total_projects_growth=_growth(projects_curr, projects_prev),
        completed_tasks=completed_tasks,
        completed_tasks_growth=_growth(completed_curr, completed_prev),
        in_progress=in_progress,
        in_progress_growth=_growth(in_progress_curr, in_progress_prev),
        on_time_delivery=on_time_delivery,
        on_time_delivery_growth=round(on_time_delivery - prev_on_time_pct, 1),
    )


def get_project_progress(
    db: Session, limit: int = 8, user: User | None = None
) -> list[ProjectProgress]:
    """Active projects for the dashboard widget.

    Ordered by name (same as /projects) so the preview matches View All,
    instead of clustering many Review=70% projects at the top.
    """
    scope = _project_scope(db, user)
    stmt = select(Project).where(Project.status != ProjectStatus.release)
    if scope is not None:
        stmt = stmt.where(scope)
    projects = db.scalars(
        stmt.order_by(Project.name.asc(), Project.id.asc()).limit(limit)
    ).all()
    return [
        ProjectProgress(
            id=p.id,
            name=p.name,
            progress=p.progress,
            status=p.status,
            color=p.color,
        )
        for p in projects
    ]


def get_kanban(
    db: Session,
    project_id: int | None = None,
    *,
    limit_per_column: int | None = None,
    user: User | None = None,
) -> KanbanBoard:
    # Dashboard light mode: skip sprint join (unused in cards) to cut payload/joins.
    if limit_per_column:
        load_opts = (
            joinedload(Task.assignee),
            joinedload(Task.assignees).joinedload(TaskAssignee.user),
            joinedload(Task.project),
            joinedload(Task.notes),
            joinedload(Task.documents),
        )
    else:
        load_opts = (
            joinedload(Task.assignee),
            joinedload(Task.assignees).joinedload(TaskAssignee.user),
            joinedload(Task.project),
            joinedload(Task.sprint),
            joinedload(Task.notes),
            joinedload(Task.documents),
        )
    t_scope = _task_scope(db, user)
    if project_id and user is not None:
        project = db.get(Project, project_id)
        if project is not None:
            org_scope.require_project_view(db, user, project)

    # Mode ringan (dashboard): hitung per kolom + ambil N terbaru saja
    if limit_per_column:
        count_stmt = select(Task.status, func.count()).group_by(Task.status)
        if t_scope is not None:
            count_stmt = count_stmt.where(t_scope)
        if project_id:
            count_stmt = count_stmt.where(Task.project_id == project_id)
        counts = {row[0]: int(row[1]) for row in db.execute(count_stmt).all()}

        columns = []
        for status in TaskStatus:
            stmt = (
                select(Task)
                .options(*load_opts)
                .where(Task.status == status)
                .order_by(Task.created_at.desc())
                .limit(limit_per_column)
            )
            if t_scope is not None:
                stmt = stmt.where(t_scope)
            if project_id:
                stmt = stmt.where(Task.project_id == project_id)
            tasks = db.scalars(stmt).unique().all()
            columns.append(
                KanbanColumn(
                    status=status,
                    label=STATUS_LABELS[status],
                    count=counts.get(status, 0),
                    tasks=[_task_out(t) for t in tasks],
                )
            )
        return KanbanBoard(columns=columns)

    stmt = select(Task).options(*load_opts)
    if t_scope is not None:
        stmt = stmt.where(t_scope)
    if project_id:
        stmt = stmt.where(Task.project_id == project_id)
    tasks = db.scalars(stmt.order_by(Task.created_at.desc())).unique().all()

    grouped: dict[TaskStatus, list[Task]] = {status: [] for status in TaskStatus}
    for task in tasks:
        grouped[task.status].append(task)

    return KanbanBoard(
        columns=[
            KanbanColumn(
                status=status,
                label=STATUS_LABELS[status],
                count=len(grouped[status]),
                tasks=[_task_out(t) for t in grouped[status]],
            )
            for status in TaskStatus
        ]
    )


def get_timeline(
    db: Session, limit: int | None = 25, user: User | None = None
) -> list[TimelineItem]:
    stmt = select(Project).order_by(Project.start_date.asc(), Project.name.asc())
    scope = _project_scope(db, user)
    if scope is not None:
        stmt = stmt.where(scope)
    if limit:
        stmt = stmt.limit(limit)
    projects = db.scalars(stmt).all()
    return [
        TimelineItem(
            id=p.id,
            name=p.name,
            progress=p.progress,
            color=p.color,
            start_date=p.start_date,
            end_date=p.end_date,
            status=p.status,
        )
        for p in projects
    ]


def get_overdue_alert(db: Session, *, limit: int = 3, user: User | None = None) -> OverdueAlert:
    """Tugas belum selesai yang due date-nya sudah lewat hari ini."""
    today = date.today()
    t_scope = _task_scope(db, user)
    overdue_clause = and_(
        Task.due_date.is_not(None),
        Task.due_date < today,
        Task.status != TaskStatus.done,
    )
    count = (
        db.scalar(
            select(func.count())
            .select_from(Task)
            .where(_and_scope(overdue_clause, t_scope))
        )
        or 0
    )
    tasks = db.scalars(
        select(Task)
        .options(
            joinedload(Task.assignee),
            joinedload(Task.project),
        )
        .where(_and_scope(overdue_clause, t_scope))
        .order_by(Task.due_date.asc(), Task.id.asc())
        .limit(limit)
    ).unique().all()

    items = [
        OverdueItem(
            id=t.id,
            title=t.title,
            due_date=t.due_date,
            status=t.status,
            category=t.category,
            project_name=t.project.name if t.project else "",
            assignee=UserOut.model_validate(t.assignee) if t.assignee else None,
            days_overdue=max(0, (today - t.due_date).days),
        )
        for t in tasks
        if t.due_date is not None
    ]
    return OverdueAlert(count=int(count), items=items)


def get_sprint_overview(
    db: Session,
    *,
    due_soon_days: int = 14,
    user: User | None = None,
) -> DashboardSprintOverview:
    """Project yang punya sprint + sprint yang mendekati / lewat SLA."""
    today = date.today()
    horizon = today + timedelta(days=due_soon_days)
    p_scope = _project_scope(db, user)

    sprint_stmt = (
        select(Sprint)
        .options(
            joinedload(Sprint.project),
            joinedload(Sprint.tasks),
        )
        .join(Project, Project.id == Sprint.project_id)
    )
    if p_scope is not None:
        sprint_stmt = sprint_stmt.where(p_scope)

    sprints = db.scalars(sprint_stmt.order_by(Sprint.end_date.asc(), Sprint.id.asc())).unique().all()
    by_project: dict[int, list[Sprint]] = defaultdict(list)
    for sprint in sprints:
        by_project[sprint.project_id].append(sprint)

    projects_with_sprints: list[DashSprintProject] = []
    for project_id, items in sorted(
        by_project.items(),
        key=lambda pair: ((pair[1][0].project.name if pair[1][0].project else "") or "").lower(),
    ):
        project = items[0].project
        active = next((s for s in items if s.status == SprintStatus.active), None)
        projects_with_sprints.append(
            DashSprintProject(
                project_id=project_id,
                project_name=project.name if project else f"Project #{project_id}",
                sprint_count=len(items),
                active_sprint_name=active.name if active else None,
            )
        )

    due_soon: list[DashSprintDueItem] = []
    completed: list[DashSprintDoneItem] = []
    for sprint in sprints:
        project_name = sprint.project.name if sprint.project else f"Project #{sprint.project_id}"
        tasks = list(sprint.tasks or [])
        if sprint.status == SprintStatus.done:
            done_count = sum(1 for t in tasks if t.status == TaskStatus.done)
            completed.append(
                DashSprintDoneItem(
                    sprint_id=sprint.id,
                    sprint_name=sprint.name,
                    project_id=sprint.project_id,
                    project_name=project_name,
                    end_date=sprint.end_date,
                    task_count=len(tasks),
                    done_count=done_count,
                )
            )
            continue
        if sprint.end_date > horizon:
            continue
        days_left = (sprint.end_date - today).days
        modules = [
            DashSprintDueModule(task_id=t.id, title=t.title, status=t.status)
            for t in tasks
            if t.status != TaskStatus.done
        ][:4]
        due_soon.append(
            DashSprintDueItem(
                sprint_id=sprint.id,
                sprint_name=sprint.name,
                project_id=sprint.project_id,
                project_name=project_name,
                end_date=sprint.end_date,
                days_left=days_left,
                overdue=days_left < 0,
                modules=modules,
            )
        )

    due_soon.sort(key=lambda item: (not item.overdue, item.days_left, item.sprint_name.lower()))
    completed.sort(key=lambda item: (item.end_date, item.sprint_name.lower()), reverse=True)
    return DashboardSprintOverview(
        total_sprints=len(sprints),
        projects_with_sprints=projects_with_sprints,
        due_soon=due_soon[:8],
        completed=completed[:8],
        due_soon_window_days=due_soon_days,
    )


def get_classification_overview(
    db: Session, *, user: User | None = None
) -> ClassificationOverview:
    """Project + task counts grouped by project classification."""
    p_scope = _project_scope(db, user)
    t_scope = _task_scope(db, user)
    items: list[ClassificationOverviewItem] = []

    for key, label, description in PROJECT_CLASSIFICATIONS:
        project_q = select(func.count()).select_from(Project).where(
            cast(Project.work_categories, JSONB).contains([key])
        )
        if p_scope is not None:
            project_q = project_q.where(p_scope)
        project_count = int(db.scalar(project_q) or 0)

        status_rows = db.execute(
            select(Task.status, func.count())
            .join(Project, Project.id == Task.project_id)
            .where(
                _and_scope(
                    cast(Project.work_categories, JSONB).contains([key]),
                    t_scope,
                )
            )
            .group_by(Task.status)
        ).all()
        counts = {
            "todo": 0,
            "in_progress": 0,
            "review": 0,
            "done": 0,
        }
        for status, count in status_rows:
            status_key = status.value if hasattr(status, "value") else str(status)
            if status_key in counts:
                counts[status_key] = int(count or 0)
        task_total = sum(counts.values())
        items.append(
            ClassificationOverviewItem(
                key=key,
                label=label,
                description=description,
                project_count=project_count,
                tasks=ClassificationTaskBreakdown(
                    todo=counts["todo"],
                    in_progress=counts["in_progress"],
                    review=counts["review"],
                    done=counts["done"],
                    total=task_total,
                ),
            )
        )
    return ClassificationOverview(items=items)


def _project_category(project: Project) -> str:
    cats = list(project.work_categories or [])
    if cats:
        key = str(cats[0])
        for k, label, _ in PROJECT_CLASSIFICATIONS:
            if k == key:
                return label
        return key.replace("_", " ").title()
    if project.work_type:
        return str(project.work_type).replace("_", " ").title()
    if project.developed_by:
        return str(project.developed_by)
    return "General"


def _project_health(project: Project, *, today: date) -> dict:
    progress = float(project.progress or 0)
    overdue = project.end_date < today and progress < 100
    due_soon = 0 <= (project.end_date - today).days <= 7 and progress < 85
    if overdue:
        return {"key": "delayed", "label": "Delayed"}
    if due_soon or progress < 40:
        return {"key": "at_risk", "label": "At Risk"}
    if progress >= 70 or project.status in {ProjectStatus.uat, ProjectStatus.to, ProjectStatus.izin}:
        return {"key": "on_track", "label": "On Track"}
    return {"key": "in_progress", "label": "In Progress"}


def _pic_avatar(name: str) -> str:
    seed = (name or "PIC").strip() or "PIC"
    from urllib.parse import quote

    return f"https://api.dicebear.com/7.x/initials/svg?seed={quote(seed)}&backgroundColor=1f5fd6"


def get_home_overview(db: Session, user: User | None = None) -> dict:
    """Payload ringkas untuk dashboard home (KPI, chart, tabel, aktivitas)."""
    prev_start, curr_start, now = _period_bounds(30)
    today = date.today()
    p_scope = _project_scope(db, user)
    t_scope = _task_scope(db, user)

    p_count_stmt = select(func.count()).select_from(Project)
    if p_scope is not None:
        p_count_stmt = p_count_stmt.where(p_scope)
    total_projects = int(db.scalar(p_count_stmt) or 0)

    projects_curr = int(
        db.scalar(
            select(func.count())
            .select_from(Project)
            .where(_and_scope(and_(Project.created_at >= curr_start, Project.created_at <= now), p_scope))
        )
        or 0
    )
    projects_prev = int(
        db.scalar(
            select(func.count())
            .select_from(Project)
            .where(_and_scope(and_(Project.created_at >= prev_start, Project.created_at < curr_start), p_scope))
        )
        or 0
    )

    active_sprint_stmt = (
        select(func.count())
        .select_from(Sprint)
        .join(Project, Project.id == Sprint.project_id)
        .where(Sprint.status == SprintStatus.active)
    )
    if p_scope is not None:
        active_sprint_stmt = active_sprint_stmt.where(p_scope)
    active_sprints = int(db.scalar(active_sprint_stmt) or 0)

    sprints_curr = int(
        db.scalar(
            select(func.count())
            .select_from(Sprint)
            .join(Project, Project.id == Sprint.project_id)
            .where(
                _and_scope(
                    and_(Sprint.status == SprintStatus.active, Sprint.start_date >= curr_start.date()),
                    p_scope,
                )
            )
        )
        or 0
    )
    sprints_prev = int(
        db.scalar(
            select(func.count())
            .select_from(Sprint)
            .join(Project, Project.id == Sprint.project_id)
            .where(
                _and_scope(
                    and_(
                        Sprint.status == SprintStatus.active,
                        Sprint.start_date >= prev_start.date(),
                        Sprint.start_date < curr_start.date(),
                    ),
                    p_scope,
                )
            )
        )
        or 0
    )

    status_stmt = select(Task.status, func.count()).group_by(Task.status)
    if t_scope is not None:
        status_stmt = status_stmt.where(t_scope)
    status_map = {row[0]: int(row[1]) for row in db.execute(status_stmt).all()}
    task_status = {
        "todo": status_map.get(TaskStatus.todo, 0),
        "in_progress": status_map.get(TaskStatus.in_progress, 0),
        "review": status_map.get(TaskStatus.review, 0),
        "done": status_map.get(TaskStatus.done, 0),
    }
    total_tasks = sum(task_status.values())

    tasks_curr = int(
        db.scalar(
            select(func.count())
            .select_from(Task)
            .where(_and_scope(and_(Task.created_at >= curr_start, Task.created_at <= now), t_scope))
        )
        or 0
    )
    tasks_prev = int(
        db.scalar(
            select(func.count())
            .select_from(Task)
            .where(_and_scope(and_(Task.created_at >= prev_start, Task.created_at < curr_start), t_scope))
        )
        or 0
    )

    open_ticket_stmt = (
        select(func.count())
        .select_from(Ticket)
        .join(Project, Project.id == Ticket.project_id)
        .where(Ticket.status.in_([TicketStatus.open, TicketStatus.in_progress]))
    )
    if p_scope is not None:
        open_ticket_stmt = open_ticket_stmt.where(p_scope)
    open_tickets = int(db.scalar(open_ticket_stmt) or 0)

    tickets_curr = int(
        db.scalar(
            select(func.count())
            .select_from(Ticket)
            .join(Project, Project.id == Ticket.project_id)
            .where(
                _and_scope(
                    and_(
                        Ticket.status.in_([TicketStatus.open, TicketStatus.in_progress]),
                        Ticket.created_at >= curr_start,
                    ),
                    p_scope,
                )
            )
        )
        or 0
    )
    tickets_prev = int(
        db.scalar(
            select(func.count())
            .select_from(Ticket)
            .join(Project, Project.id == Ticket.project_id)
            .where(
                _and_scope(
                    and_(
                        Ticket.status.in_([TicketStatus.open, TicketStatus.in_progress]),
                        Ticket.created_at >= prev_start,
                        Ticket.created_at < curr_start,
                    ),
                    p_scope,
                )
            )
        )
        or 0
    )

    avg_progress_stmt = select(func.avg(Project.progress)).select_from(Project).where(
        Project.status != ProjectStatus.release
    )
    if p_scope is not None:
        avg_progress_stmt = avg_progress_stmt.where(p_scope)
    avg_progress = round(float(db.scalar(avg_progress_stmt) or 0.0), 0)

    team_total = int(
        db.scalar(select(func.count()).select_from(User).where(User.is_active.is_(True))) or 0
    )

    priority_stmt = (
        select(Ticket.priority, func.count())
        .select_from(Ticket)
        .join(Project, Project.id == Ticket.project_id)
        .where(Ticket.status.in_([TicketStatus.open, TicketStatus.in_progress]))
        .group_by(Ticket.priority)
    )
    if p_scope is not None:
        priority_stmt = priority_stmt.where(p_scope)
    priority_rows = {row[0]: int(row[1]) for row in db.execute(priority_stmt).all()}
    ticket_priority = {
        "critical": priority_rows.get(TicketPriority.critical, 0),
        "high": priority_rows.get(TicketPriority.high, 0),
        "medium": priority_rows.get(TicketPriority.medium, 0),
        "low": priority_rows.get(TicketPriority.low, 0),
    }

    # Progress bulanan: rasio kumulatif task selesai vs task yang sudah ada.
    month_labels = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]
    progress_monthly: list[dict] = []
    for offset in range(5, -1, -1):
        year = today.year
        month = today.month - offset
        while month <= 0:
            month += 12
            year -= 1
        last_day = monthrange(year, month)[1]
        month_end = datetime(year, month, last_day, 23, 59, 59, tzinfo=timezone.utc)
        created_q = select(func.count()).select_from(Task).where(
            _and_scope(Task.created_at <= month_end, t_scope)
        )
        done_q = select(func.count()).select_from(Task).where(
            _and_scope(
                and_(
                    Task.status == TaskStatus.done,
                    Task.created_at <= month_end,
                ),
                t_scope,
            )
        )
        created_n = int(db.scalar(created_q) or 0)
        done_n = int(db.scalar(done_q) or 0)
        pct = round((done_n / created_n) * 100, 0) if created_n else 0.0
        progress_monthly.append({"label": month_labels[month - 1], "value": pct})

    proj_stmt = select(Project).where(Project.status != ProjectStatus.release)
    if p_scope is not None:
        proj_stmt = proj_stmt.where(p_scope)
    # Fetch a wider pool so On Track / Delayed tabs both have enough rows.
    projects = db.scalars(
        proj_stmt.order_by(Project.end_date.asc(), Project.progress.asc(), Project.name.asc()).limit(40)
    ).all()
    project_rows = []
    for p in projects:
        health = _project_health(p, today=today)
        pic_name = (p.pic or "").strip() or "—"
        project_rows.append(
            {
                "id": p.id,
                "name": p.name,
                "category": _project_category(p),
                "progress": round(float(p.progress or 0), 0),
                "pic": pic_name,
                "pic_avatar": _pic_avatar(pic_name if pic_name != "—" else p.name),
                "due_date": p.end_date.isoformat(),
                "health": health["key"],
                "health_label": health["label"],
            }
        )
    # Cap each group for the home card (frontend also filters by tab).
    on_track_rows = [
        r for r in project_rows if r["health"] in {"on_track", "in_progress"}
    ][:8]
    delayed_rows = [
        r for r in project_rows if r["health"] in {"delayed", "at_risk"}
    ][:8]
    project_rows = on_track_rows + delayed_rows

    activity: list[dict] = []
    if user is not None and getattr(user, "id", None):
        notif_rows = db.scalars(
            select(AppNotification)
            .options(joinedload(AppNotification.actor))
            .where(AppNotification.user_id == user.id)
            .order_by(AppNotification.created_at.desc())
            .limit(8)
        ).all()
        kind_verbs = {
            "mention": "mention Anda",
            "discussion": "mengirim pesan diskusi",
            "task_note": "memperbarui catatan task",
            "ticket_assign": "menugaskan tiket kepada Anda",
        }
        for n in notif_rows:
            actor = n.actor
            activity.append(
                {
                    "actor_name": actor.name if actor else (n.title or "Sistem"),
                    "actor_avatar": actor.avatar_url
                    if actor and getattr(actor, "avatar_url", None)
                    else _pic_avatar(actor.name if actor else "Sistem"),
                    "action": kind_verbs.get(n.kind, n.title or "memperbarui item"),
                    "target": n.body_preview or n.title or "",
                    "created_at": n.created_at.isoformat() if n.created_at else None,
                    "open_url": n.open_url or "/",
                }
            )

    if not activity:
        recent_stmt = select(Task).options(joinedload(Task.assignee), joinedload(Task.project))
        if t_scope is not None:
            recent_stmt = recent_stmt.where(t_scope)
        recent_tasks = db.scalars(recent_stmt.order_by(Task.created_at.desc()).limit(8)).unique().all()
        for t in recent_tasks:
            actor = t.assignee
            activity.append(
                {
                    "actor_name": actor.name if actor else "Sistem",
                    "actor_avatar": actor.avatar_url
                    if actor and getattr(actor, "avatar_url", None)
                    else _pic_avatar(actor.name if actor else "Sistem"),
                    "action": "memperbarui task",
                    "target": t.title,
                    "created_at": t.created_at.isoformat() if t.created_at else None,
                    "open_url": f"/tasks/{t.id}",
                }
            )

    active_sprint_rows = db.scalars(
        select(Sprint)
        .options(joinedload(Sprint.project), joinedload(Sprint.tasks))
        .join(Project, Project.id == Sprint.project_id)
        .where(_and_scope(Sprint.status == SprintStatus.active, p_scope))
        .order_by(Sprint.end_date.asc(), Sprint.id.asc())
        .limit(5)
    ).unique().all()
    sprint_rows = []
    for s in active_sprint_rows:
        tasks = list(s.tasks or [])
        done = sum(1 for t in tasks if t.status == TaskStatus.done)
        pct = round((done / len(tasks)) * 100, 0) if tasks else 0.0
        project_name = s.project.name if s.project else f"Project #{s.project_id}"
        sprint_rows.append(
            {
                "id": s.id,
                "name": s.name,
                "project_name": project_name,
                "start_date": s.start_date.isoformat(),
                "end_date": s.end_date.isoformat(),
                "progress": pct,
                "task_count": len(tasks),
                "done_count": done,
            }
        )

    deadline_stmt = (
        select(Task)
        .options(joinedload(Task.project))
        .where(
            _and_scope(
                and_(
                    Task.due_date.is_not(None),
                    Task.due_date >= today,
                    Task.status != TaskStatus.done,
                ),
                t_scope,
            )
        )
        .order_by(Task.due_date.asc())
        .limit(5)
    )
    deadlines = []
    for t in db.scalars(deadline_stmt).unique().all():
        deadlines.append(
            {
                "id": t.id,
                "title": t.title,
                "due_date": t.due_date.isoformat() if t.due_date else None,
                "project_name": t.project.name if t.project else "",
                "progress": round(float(t.project.progress), 0) if t.project else 0,
            }
        )

    return {
        "stats": {
            "total_projects": total_projects,
            "total_projects_growth": _growth(projects_curr, projects_prev),
            "active_sprints": active_sprints,
            "active_sprints_growth": _growth(sprints_curr, sprints_prev),
            "total_tasks": total_tasks,
            "total_tasks_growth": _growth(tasks_curr, tasks_prev),
            "open_tickets": open_tickets,
            "open_tickets_growth": _growth(tickets_curr, tickets_prev),
            "avg_progress": avg_progress,
            "avg_progress_growth": 0.0,
            "active_team": team_total,
            "active_team_growth": 0.0,
        },
        "task_status": {**task_status, "total": total_tasks},
        "ticket_priority": ticket_priority,
        "progress_monthly": progress_monthly,
        "projects": project_rows,
        "activity": activity[:8],
        "sprints": sprint_rows,
        "deadlines": deadlines,
    }


def get_dashboard_summary(db: Session, user: User | None = None) -> dict:
    """Satu payload untuk bootstrap dashboard (hindari 7 round-trip HTTP)."""
    return {
        "home": get_home_overview(db, user=user),
        "kpi": get_kpi(db, user=user),
        "progress": get_project_progress(db, user=user),
        "kanban": get_kanban(db, limit_per_column=4, user=user),
        "timeline": get_timeline(db, limit=16, user=user),
        "analytics": get_analytics(db, 30, user=user),
        "calendar": get_calendar(db, light=True, user=user),
        "team": get_team_overview(db),
        "overdue": get_overdue_alert(db, user=user),
        "sprints": get_sprint_overview(db, user=user),
        "classifications": get_classification_overview(db, user=user),
    }


def get_analytics(db: Session, days: int = 30, user: User | None = None) -> AnalyticsResponse:
    today = date.today()
    start = today - timedelta(days=days - 1)
    t_scope = _task_scope(db, user)
    created_rows = db.execute(
        select(func.date(Task.created_at), func.count())
        .where(
            _and_scope(
                Task.created_at >= datetime.combine(start, datetime.min.time(), tzinfo=timezone.utc),
                t_scope,
            )
        )
        .group_by(func.date(Task.created_at))
    ).all()
    completed_rows = db.execute(
        select(func.date(Task.completed_at), func.count())
        .where(
            _and_scope(
                and_(
                    Task.completed_at.is_not(None),
                    Task.completed_at >= datetime.combine(start, datetime.min.time(), tzinfo=timezone.utc),
                ),
                t_scope,
            )
        )
        .group_by(func.date(Task.completed_at))
    ).all()

    created_map = {row[0]: row[1] for row in created_rows}
    completed_map = {row[0]: row[1] for row in completed_rows}

    series: list[AnalyticsPoint] = []
    for i in range(days):
        day = start + timedelta(days=i)
        series.append(
            AnalyticsPoint(
                date=day,
                created=int(created_map.get(day, 0)),
                completed=int(completed_map.get(day, 0)),
            )
        )

    tasks_completed = sum(p.completed for p in series)
    tasks_created = sum(p.created for p in series)

    mid = days // 2
    first_completed = sum(p.completed for p in series[:mid])
    second_completed = sum(p.completed for p in series[mid:])
    first_created = sum(p.created for p in series[:mid])
    second_created = sum(p.created for p in series[mid:])

    return AnalyticsResponse(
        tasks_completed=tasks_completed,
        tasks_created=tasks_created,
        completed_growth=_growth(second_completed, first_completed),
        created_growth=_growth(second_created, first_created),
        series=series,
    )


def get_calendar(
    db: Session,
    year: int | None = None,
    month: int | None = None,
    *,
    light: bool = False,
    user: User | None = None,
) -> CalendarResponse:
    today = date.today()
    year = year or today.year
    month = month or today.month
    start = date(year, month, 1)
    end = date(year, month, monthrange(year, month)[1])
    t_scope = _task_scope(db, user)

    # Dashboard hanya butuh count/category; halaman Calendar butuh detail penuh
    if light:
        load_opts = (joinedload(Task.project),)
    else:
        load_opts = (
            joinedload(Task.assignee),
            joinedload(Task.assignees).joinedload(TaskAssignee.user),
            joinedload(Task.project),
        )

    tasks = db.scalars(
        select(Task)
        .options(*load_opts)
        .where(
            _and_scope(
                and_(Task.due_date.is_not(None), Task.due_date >= start, Task.due_date <= end),
                t_scope,
            )
        )
        .order_by(Task.due_date.asc())
    ).unique().all()

    by_day: dict[date, list[DeadlineItem]] = defaultdict(list)
    for task in tasks:
        item = DeadlineItem(
            id=task.id,
            title=task.title,
            due_date=task.due_date,
            status=task.status,
            category=task.category,
            project_name=task.project.name if task.project else "",
            assignee=UserOut.model_validate(task.assignee) if (not light and task.assignee) else None,
        )
        by_day[task.due_date].append(item)

    days = [
        CalendarDay(date=day, count=len(items), deadlines=items)
        for day, items in sorted(by_day.items())
    ]

    upcoming_tasks = db.scalars(
        select(Task)
        .options(*load_opts)
        .where(
            _and_scope(
                and_(Task.due_date.is_not(None), Task.due_date >= today, Task.status != TaskStatus.done),
                t_scope,
            )
        )
        .order_by(Task.due_date.asc())
        .limit(8)
    ).unique().all()

    upcoming = [
        DeadlineItem(
            id=t.id,
            title=t.title,
            due_date=t.due_date,
            status=t.status,
            category=t.category,
            project_name=t.project.name if t.project else "",
            assignee=UserOut.model_validate(t.assignee) if t.assignee else None,
        )
        for t in upcoming_tasks
    ]

    return CalendarResponse(year=year, month=month, days=days, upcoming=upcoming)


ONLINE_WINDOW = timedelta(minutes=3)


def _user_is_online(user: User, *, now: datetime | None = None) -> bool:
    stamp = getattr(user, "last_active_at", None) or user.last_login_at
    if not stamp:
        return False
    current = now or datetime.now(timezone.utc)
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    return stamp >= current - ONLINE_WINDOW


def get_team_overview(db: Session, limit: int = 5) -> TeamOverview:
    total = (
        db.scalar(select(func.count()).select_from(User).where(User.is_active.is_(True))) or 0
    )
    users = db.scalars(
        select(User)
        .where(User.is_active.is_(True))
        .order_by(User.id.asc())
        .limit(limit)
    ).all()
    now = datetime.now(timezone.utc)
    visible = []
    for u in users:
        item = UserOut.model_validate(u)
        item.is_online = _user_is_online(u, now=now)
        item.last_active_at = getattr(u, "last_active_at", None)
        visible.append(item)
    extra = max(0, int(total) - len(visible))
    return TeamOverview(total=int(total), visible=visible, extra=extra)


def _dashboard_stats_unrestricted(db: Session, user: User, ctx: org_scope.UserOrgContext) -> bool:
    """Same authority as the web workspace switcher: Admin/Direksi or organization.view."""
    return bool(
        ctx.sees_all_org or user_has_permission(db, user, "organization.view")
    )


def _allowed_stats_division_ids(db: Session, user: User) -> set[int]:
    return {int(item["id"]) for item in list_workspace_divisions(db, user)}


def _resolve_dashboard_stats_filters(
    db: Session,
    user: User,
    *,
    division_id: int | None,
    bidang_id: int | None,
) -> tuple[org_scope.UserOrgContext, Division | None, Bidang | None]:
    """Resolve dashboard scope like the web app.

    - Admin / Direksi / organization.view: all divisions, or one requested division.
    - Other users: locked to their own division.
    """
    ctx = org_scope.load_user_org_context(db, user)
    unrestricted = _dashboard_stats_unrestricted(db, user, ctx)
    allowed_divisions = _allowed_stats_division_ids(db, user)
    division = None
    bidang = None

    if bidang_id is not None:
        bidang = db.get(Bidang, int(bidang_id))
        if bidang is None or not bool(bidang.is_active):
            raise HTTPException(status_code=404, detail="Unit kerja tidak ditemukan")
        if division_id is not None and int(division_id) != int(bidang.division_id):
            raise HTTPException(
                status_code=400,
                detail="Unit kerja tidak berada pada divisi yang dipilih",
            )
        division_id = int(bidang.division_id)

    if division_id is not None:
        division = db.get(Division, int(division_id))
        if division is None or not bool(division.is_active):
            raise HTTPException(status_code=404, detail="Divisi tidak ditemukan")
        if int(division.id) not in allowed_divisions:
            raise HTTPException(status_code=403, detail="Tidak berwenang melihat divisi ini")
        if bidang is not None and int(bidang.division_id) != int(division.id):
            raise HTTPException(status_code=403, detail="Tidak berwenang melihat unit kerja ini")
    elif not unrestricted:
        resolved = resolve_workspace_division_id(db, user, None)
        if resolved is not None:
            division = db.get(Division, int(resolved))

    return ctx, division, bidang


def _dashboard_stats_project_scope(
    db: Session,
    user: User,
    *,
    division: Division | None,
    bidang: Bidang | None,
):
    """Match web dashboard: division workspace shows every project in that division."""
    if bidang is not None:
        return Project.owner_bidang_id == int(bidang.id)
    if division is not None:
        return Project.owner_division_id == int(division.id)
    return org_scope.project_visibility_filter(db, user)


def _dashboard_stats_team_count(
    db: Session,
    *,
    division: Division | None,
    bidang: Bidang | None,
) -> int:
    stmt = select(func.count()).select_from(User).where(User.is_active.is_(True))
    if bidang is not None:
        stmt = stmt.where(User.primary_bidang_id == int(bidang.id))
    elif division is not None:
        stmt = stmt.where(
            User.primary_bidang_id.in_(
                select(Bidang.id).where(Bidang.division_id == int(division.id))
            )
        )
    return int(db.scalar(stmt) or 0)


def get_dashboard_stats(
    db: Session,
    user: User,
    *,
    division_id: int | None = None,
    bidang_id: int | None = None,
) -> DashboardStatsResponse:
    """KPI dashboard mengikuti kewenangan workspace web: admin semua divisi, user lain divisinya."""
    _ctx, division, bidang = _resolve_dashboard_stats_filters(
        db, user, division_id=division_id, bidang_id=bidang_id
    )
    p_scope = _dashboard_stats_project_scope(db, user, division=division, bidang=bidang)

    p_count_stmt = select(func.count()).select_from(Project)
    if p_scope is not None:
        p_count_stmt = p_count_stmt.where(p_scope)
    total_projects = int(db.scalar(p_count_stmt) or 0)

    active_sprint_stmt = (
        select(func.count())
        .select_from(Sprint)
        .join(Project, Project.id == Sprint.project_id)
        .where(Sprint.status == SprintStatus.active)
    )
    if p_scope is not None:
        active_sprint_stmt = active_sprint_stmt.where(p_scope)
    active_sprints = int(db.scalar(active_sprint_stmt) or 0)

    task_stmt = select(func.count()).select_from(Task)
    if p_scope is not None:
        task_stmt = task_stmt.where(
            Task.project_id.in_(select(Project.id).where(p_scope))
        )
    total_tasks = int(db.scalar(task_stmt) or 0)

    open_ticket_stmt = (
        select(func.count())
        .select_from(Ticket)
        .join(Project, Project.id == Ticket.project_id)
        .where(Ticket.status.in_([TicketStatus.open, TicketStatus.in_progress]))
    )
    if p_scope is not None:
        open_ticket_stmt = open_ticket_stmt.where(p_scope)
    open_tickets = int(db.scalar(open_ticket_stmt) or 0)

    avg_progress_stmt = select(func.avg(Project.progress)).select_from(Project).where(
        Project.status != ProjectStatus.release
    )
    if p_scope is not None:
        avg_progress_stmt = avg_progress_stmt.where(p_scope)
    avg_progress = round(float(db.scalar(avg_progress_stmt) or 0.0), 0)

    return DashboardStatsResponse(
        scope=DashboardStatsScope(
            user_id=int(user.id),
            role=str(user.role or ""),
            division_id=int(division.id) if division is not None else None,
            division_name=(division.name if division is not None else None),
            bidang_id=int(bidang.id) if bidang is not None else None,
            bidang_name=(bidang.name if bidang is not None else None),
        ),
        stats=DashboardStatsValues(
            total_projects=total_projects,
            active_sprints=active_sprints,
            total_tasks=total_tasks,
            open_tickets=open_tickets,
            avg_progress=avg_progress,
            active_team=_dashboard_stats_team_count(
                db, division=division, bidang=bidang
            ),
        ),
    )
