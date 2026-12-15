"""Task activity types (all units) vs TI delivery stages (IT projects only)."""

from __future__ import annotations

# Global — dipakai Bisnis, Kepatuhan, Risiko, TI, dll.
TASK_ACTIVITY_TYPES: tuple[str, ...] = (
    "Analisis",
    "Dokumen",
    "Review & Persetujuan",
    "Koordinasi",
    "Implementasi",
    "Testing & Validasi",
    "Monitoring & Pelaporan",
    "Remidiasi",
    "Lainnya",
)

DEFAULT_TASK_ACTIVITY = "Implementasi"

# Khusus delivery TI / SDLC — disimpan di tasks.ti_stage
TI_STAGES: tuple[str, ...] = (
    "Backlog",
    "Dev",
    "SIT",
    "UAT",
    "TO",
    "Izin",
    "Release",
)

# work_type yang tidak menampilkan tahapan TI
NON_IT_WORK_TYPES = frozenset({"non_development"})


def normalize_activity(value: str | None) -> str:
    raw = (value or "").strip()
    if not raw:
        return DEFAULT_TASK_ACTIVITY
    for item in TASK_ACTIVITY_TYPES:
        if item.lower() == raw.lower():
            return item
    return raw[:60]


def normalize_ti_stage(value: str | None) -> str | None:
    raw = (value or "").strip()
    if not raw:
        return None
    for item in TI_STAGES:
        if item.lower() == raw.lower():
            return item
    # Legacy "Izin Release" → Izin
    if raw.lower().replace(" ", "") in {"izinrelease", "izin/release"}:
        return "Izin"
    return raw[:40]


def is_legacy_ti_stage(value: str | None) -> bool:
    raw = (value or "").strip().lower()
    if not raw:
        return False
    return any(s.lower() == raw for s in TI_STAGES) or raw in {
        "izin release",
        "izin/release",
    }


def project_shows_ti_stage(work_type: str | None) -> bool:
    """Sembunyikan tahapan TI hanya untuk Non Development; kosong = tampilkan opsional."""
    wt = (work_type or "").strip().lower()
    if not wt:
        return True
    return wt not in NON_IT_WORK_TYPES
