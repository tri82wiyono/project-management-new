"""Import Pembukaan/Penutupan Kantor 2027 → Bidang Operasional & Sistem Administrator.

Usage (inside app container):
  python -m app.import_ops_kantor_2027 --dry-run
  python -m app.import_ops_kantor_2027
  python -m app.import_ops_kantor_2027 --json /path/to/ops_kantor_2027_import.json
"""

from __future__ import annotations

import argparse
import json
from datetime import date, datetime, timezone
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.models.models import (
    Bidang,
    Project,
    ProjectOwnerType,
    Task,
    TaskAssignee,
    TaskStatus,
    TeamMember,
    User,
)
from app.services.project_progress import recalculate_project_progress
from app.services.task_taxonomy import (
    is_legacy_ti_stage,
    normalize_activity,
    normalize_ti_stage,
)
from app.services.task_taxonomy import (
    is_legacy_ti_stage,
    normalize_activity,
    normalize_ti_stage,
)

DEFAULT_JSON = Path(__file__).resolve().parent / "data" / "ops_kantor_2027_import.json"
IMPORT_MARKER = "[import:ops-kantor-2027]"
OWNER_BIDANG_ID = 3  # Pemimpin Bidang Operasional & Sistem Administrator
OWNER_DIVISION_ID = 1  # Divisi Teknologi Informasi


def _parse_date(value: str | None) -> date | None:
    if not value:
        return None
    return date.fromisoformat(str(value)[:10])


def _load_payload(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _resolve_users_by_names(db: Session, names: list[str]) -> list[User]:
    found: list[User] = []
    seen: set[int] = set()
    for raw in names:
        token = (raw or "").strip()
        if not token:
            continue
        user = db.scalar(
            select(User).where(User.name.ilike(token), User.is_active.is_(True)).limit(1)
        )
        if not user:
            # loose contains match
            user = db.scalar(
                select(User)
                .where(User.name.ilike(f"%{token}%"), User.is_active.is_(True))
                .order_by(User.id.asc())
                .limit(1)
            )
        if user and user.id not in seen:
            found.append(user)
            seen.add(user.id)
    return found


def run_import(db: Session, payload: dict, *, dry_run: bool = False) -> dict:
    bidang = db.get(Bidang, OWNER_BIDANG_ID)
    if not bidang:
        raise RuntimeError(f"Bidang id={OWNER_BIDANG_ID} tidak ditemukan")

    admin = db.scalar(select(User).where(User.email == "admin@banksumut.co.id").limit(1))
    if not admin:
        admin = db.scalar(select(User).order_by(User.id.asc()).limit(1))
    if not admin:
        raise RuntimeError("No user found to own imported projects")

    marker = str(payload.get("marker") or IMPORT_MARKER)
    created_projects = 0
    skipped_projects = 0
    created_tasks = 0
    unmatched_assignees: set[str] = set()
    details: list[dict] = []

    for item in payload.get("projects") or []:
        name = str(item["name"]).strip()
        existing = db.scalar(
            select(Project)
            .where(
                Project.name == name,
                Project.owner_bidang_id == OWNER_BIDANG_ID,
            )
            .limit(1)
        )
        if existing:
            skipped_projects += 1
            details.append({"name": name, "action": "skip_exists", "project_id": existing.id})
            continue

        tasks = list(item.get("tasks") or [])
        pic = str(item.get("pic") or "").strip()
        start_date = _parse_date(item.get("start_date")) or date(2027, 1, 1)
        end_date = _parse_date(item.get("end_date")) or date(2027, 12, 31)
        desc = (item.get("description") or "").strip()
        if marker not in desc:
            desc = f"{desc}\n\n{marker}".strip()

        # Collect assignee names mentioned on tasks for reporting.
        for t in tasks:
            for n in t.get("assignee_names") or []:
                if n and not _resolve_users_by_names(db, [n]):
                    unmatched_assignees.add(n)

        if dry_run:
            created_projects += 1
            created_tasks += len(tasks)
            details.append({"name": name, "action": "dry_create", "tasks": len(tasks)})
            continue

        project = Project(
            name=name,
            description=desc,
            pic=pic[:500],
            status="backlog",
            progress=0,
            color=str(item.get("color") or "#1f5fd6"),
            start_date=start_date,
            end_date=end_date,
            developed_by=item.get("developed_by") or "internal",
            work_type=item.get("work_type") or "infrastructure",
            work_categories=list(item.get("work_categories") or ["supporting"]),
            owner_type=ProjectOwnerType.bidang.value,
            owner_division_id=int(item.get("owner_division_id") or OWNER_DIVISION_ID),
            owner_bidang_id=int(item.get("owner_bidang_id") or OWNER_BIDANG_ID),
            ownership_classified_at=datetime.now(timezone.utc),
            ownership_classified_by_id=admin.id,
        )
        db.add(project)
        db.flush()

        db.add(TeamMember(project_id=project.id, user_id=admin.id, role="Owner"))

        task_n = 0
        for t in tasks:
            status_raw = str(t.get("status") or "todo")
            try:
                status = TaskStatus(status_raw)
            except ValueError:
                status = TaskStatus.todo
            priority = str(t.get("priority") or "high").strip().lower()
            if priority not in {"low", "medium", "high"}:
                priority = "high"
            due = _parse_date(t.get("due_date"))
            assignee_users = _resolve_users_by_names(db, list(t.get("assignee_names") or []))
            raw_category = str(t.get("category") or "").strip()
            raw_stage = str(t.get("ti_stage") or "").strip()
            if is_legacy_ti_stage(raw_category) and not raw_stage:
                activity = "Implementasi"
                stage = normalize_ti_stage(raw_category)
            else:
                activity = normalize_activity(raw_category or "Implementasi")
                stage = normalize_ti_stage(raw_stage)
            task = Task(
                project_id=project.id,
                title=str(t["title"])[:200],
                description=(t.get("description") or None),
                category=activity,
                ti_stage=stage,
                status=status,
                priority=priority[:20],
                due_date=due,
                assignee_id=assignee_users[0].id if assignee_users else None,
            )
            db.add(task)
            db.flush()
            for user in assignee_users:
                db.add(TaskAssignee(task_id=task.id, user_id=user.id))
            task_n += 1

        recalculate_project_progress(db, project.id)
        created_projects += 1
        created_tasks += task_n
        details.append({"name": name, "action": "created", "project_id": project.id, "tasks": task_n})

    if not dry_run:
        db.commit()

    return {
        "bidang": bidang.name,
        "created_projects": created_projects,
        "skipped_projects": skipped_projects,
        "created_tasks": created_tasks,
        "unmatched_assignees": sorted(unmatched_assignees),
        "details": details,
        "dry_run": dry_run,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Import ops kantor 2027 workbook payload")
    parser.add_argument("--json", type=Path, default=DEFAULT_JSON)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    if not args.json.exists():
        raise SystemExit(f"JSON not found: {args.json}")

    payload = _load_payload(args.json)
    db = SessionLocal()
    try:
        result = run_import(db, payload, dry_run=args.dry_run)
        print(json.dumps(result, ensure_ascii=False, indent=2))
    finally:
        db.close()


if __name__ == "__main__":
    main()
