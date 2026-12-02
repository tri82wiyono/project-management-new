from __future__ import annotations

import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.models import SystemParameterOption

GROUP_WORK_TYPE = "work_type"

DEFAULT_WORK_TYPES: list[tuple[str, str]] = [
    ("new_development", "New Development"),
    ("enhancement", "Enhancement"),
    ("bug_fix", "Bug Fix"),
    ("maintenance", "Maintenance"),
    ("infrastructure", "Infrastructure"),
    ("security", "Security"),
    ("non_development", "Non Development"),
]


def slugify_param_value(label: str, *, fallback: str = "item", max_len: int = 40) -> str:
    raw = (label or "").strip().lower()
    raw = raw.replace("-", "_").replace(" ", "_")
    raw = re.sub(r"[^a-z0-9_]+", "", raw)
    raw = re.sub(r"_+", "_", raw).strip("_")
    return (raw or fallback)[:max_len]


def ensure_default_work_types(db: Session) -> None:
    existing = db.scalar(
        select(SystemParameterOption.id)
        .where(SystemParameterOption.group_key == GROUP_WORK_TYPE)
        .limit(1)
    )
    if existing:
        return
    for idx, (value, label) in enumerate(DEFAULT_WORK_TYPES):
        db.add(
            SystemParameterOption(
                group_key=GROUP_WORK_TYPE,
                value=value,
                label=label,
                sort_order=idx,
                is_active=True,
            )
        )
    db.commit()


def list_parameter_options(
    db: Session,
    *,
    group_key: str,
    active_only: bool = False,
) -> list[SystemParameterOption]:
    if group_key == GROUP_WORK_TYPE:
        ensure_default_work_types(db)
    q = (
        select(SystemParameterOption)
        .where(SystemParameterOption.group_key == group_key)
        .order_by(SystemParameterOption.sort_order.asc(), SystemParameterOption.id.asc())
    )
    if active_only:
        q = q.where(SystemParameterOption.is_active.is_(True))
    return list(db.scalars(q).all())


def option_to_dict(row: SystemParameterOption) -> dict:
    return {
        "id": row.id,
        "group_key": row.group_key,
        "value": row.value,
        "label": row.label,
        "sort_order": int(row.sort_order or 0),
        "is_active": bool(row.is_active),
    }


def allowed_work_type_values(
    db: Session,
    *,
    active_only: bool = True,
    extra: set[str] | None = None,
) -> set[str]:
    rows = list_parameter_options(db, group_key=GROUP_WORK_TYPE, active_only=active_only)
    values = {r.value for r in rows}
    if extra:
        values.update(v for v in extra if v)
    return values


def work_type_label_map(db: Session) -> dict[str, str]:
    rows = list_parameter_options(db, group_key=GROUP_WORK_TYPE, active_only=False)
    labels = {value: label for value, label in DEFAULT_WORK_TYPES}
    for row in rows:
        labels[row.value] = row.label
    return labels


def replace_work_types(db: Session, items: list[dict]) -> list[SystemParameterOption]:
    """Replace the full work_type parameter list from Settings UI."""
    cleaned: list[dict] = []
    seen: set[str] = set()
    for idx, raw in enumerate(items or []):
        label = str((raw or {}).get("label") or "").strip()
        if not label:
            continue
        value_raw = str((raw or {}).get("value") or "").strip()
        value = slugify_param_value(value_raw or label)
        if not value or value in seen:
            base = value or f"item_{idx + 1}"
            n = 2
            candidate = base
            while candidate in seen:
                suffix = f"_{n}"
                candidate = f"{base[: max(1, 40 - len(suffix))]}{suffix}"
                n += 1
            value = candidate
        seen.add(value)
        cleaned.append(
            {
                "value": value,
                "label": label[:160],
                "is_active": bool((raw or {}).get("is_active", True)),
                "sort_order": idx,
            }
        )

    if not cleaned:
        raise ValueError("Minimal satu jenis pekerjaan diperlukan")

    if not any(item["is_active"] for item in cleaned):
        cleaned[0]["is_active"] = True

    existing = list_parameter_options(db, group_key=GROUP_WORK_TYPE, active_only=False)
    for row in existing:
        db.delete(row)
    db.flush()

    created: list[SystemParameterOption] = []
    for item in cleaned:
        row = SystemParameterOption(
            group_key=GROUP_WORK_TYPE,
            value=item["value"],
            label=item["label"],
            sort_order=item["sort_order"],
            is_active=item["is_active"],
        )
        db.add(row)
        created.append(row)
    db.commit()
    for row in created:
        db.refresh(row)
    return created
