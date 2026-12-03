from __future__ import annotations

import re
import uuid
from pathlib import Path

from fastapi import HTTPException, UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.models import TaskDocument, User
from app.schemas.schemas import TaskDocumentOut
from app.services.upload_security import resolve_under, validate_file_content

ALLOWED_EXTENSIONS = {
    ".pdf",
    ".doc",
    ".docx",
    ".xls",
    ".xlsx",
    ".ppt",
    ".pptx",
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
}

MAX_DOCUMENTS = 20
MAX_FILES_PER_UPLOAD = 5
_SAFE_NAME = re.compile(r"[^A-Za-z0-9._\-\s()]+")
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".gif"}


def uploads_root() -> Path:
    root = Path(get_settings().upload_dir).resolve()
    root.mkdir(parents=True, exist_ok=True)
    return root


def task_dir(task_id: int) -> Path:
    path = uploads_root() / "tasks" / str(task_id)
    path.mkdir(parents=True, exist_ok=True)
    return path


def _safe_original_name(name: str) -> str:
    cleaned = _SAFE_NAME.sub("_", (name or "document").strip()) or "document"
    return cleaned[:200]


def _extension(name: str) -> str:
    return Path(name or "").suffix.lower()


def document_to_out(row: TaskDocument) -> TaskDocumentOut:
    ext = _extension(row.original_name or "")
    content_type = (row.content_type or "application/octet-stream").lower()
    is_image = ext in IMAGE_EXTENSIONS or content_type.startswith("image/")
    return TaskDocumentOut(
        id=row.id,
        task_id=row.task_id,
        original_name=row.original_name,
        content_type=row.content_type or "application/octet-stream",
        size_bytes=int(row.size_bytes or 0),
        created_at=row.created_at,
        download_url=f"/api/tasks/{row.task_id}/documents/{row.id}/download",
        is_image=is_image,
    )


def list_documents(db: Session, task_id: int) -> list[TaskDocumentOut]:
    rows = db.scalars(
        select(TaskDocument)
        .where(TaskDocument.task_id == task_id)
        .order_by(TaskDocument.created_at.asc(), TaskDocument.id.asc())
    ).all()
    return [document_to_out(row) for row in rows]


def count_documents(db: Session, task_id: int) -> int:
    return (
        db.scalar(
            select(func.count())
            .select_from(TaskDocument)
            .where(TaskDocument.task_id == task_id)
        )
        or 0
    )


def _ensure_capacity(db: Session, task_id: int, adding: int) -> None:
    existing = count_documents(db, task_id)
    if existing + adding > MAX_DOCUMENTS:
        raise HTTPException(
            status_code=400,
            detail=f"Maksimal {MAX_DOCUMENTS} dokumen per task (sudah {existing})",
        )


async def save_uploads(
    db: Session,
    *,
    task_id: int,
    files: list[UploadFile],
    user: User | None,
) -> list[TaskDocumentOut]:
    settings = get_settings()
    max_bytes = int(settings.max_upload_bytes)

    incoming = [f for f in (files or []) if f and f.filename]
    if not incoming:
        raise HTTPException(status_code=400, detail="Tidak ada file yang diunggah")
    if len(incoming) > MAX_FILES_PER_UPLOAD:
        raise HTTPException(
            status_code=400,
            detail=f"Maksimal {MAX_FILES_PER_UPLOAD} file per unggahan",
        )

    _ensure_capacity(db, task_id, len(incoming))

    saved: list[TaskDocument] = []
    dest_dir = task_dir(task_id)

    for upload in incoming:
        original = _safe_original_name(upload.filename or "document")
        ext = _extension(original)
        if ext not in ALLOWED_EXTENSIONS:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Tipe file tidak diizinkan: {original}. "
                    f"Izinkan: PDF, Word, Excel, PowerPoint, gambar"
                ),
            )

        data = await upload.read()
        size = len(data)
        if size <= 0:
            raise HTTPException(status_code=400, detail=f"File kosong: {original}")
        if size > max_bytes:
            raise HTTPException(
                status_code=400,
                detail=f"File terlalu besar (maks {max_bytes // (1024 * 1024)} MB): {original}",
            )

        content_type = validate_file_content(data=data, ext=ext, original_name=original)
        stored = f"{uuid.uuid4().hex}{ext}"
        path = dest_dir / stored
        path.write_bytes(data)

        row = TaskDocument(
            task_id=task_id,
            original_name=original,
            stored_name=stored,
            content_type=content_type[:120],
            size_bytes=size,
            uploaded_by_id=user.id if user else None,
        )
        db.add(row)
        saved.append(row)

    db.commit()
    for row in saved:
        db.refresh(row)
    return [document_to_out(row) for row in saved]


def resolve_file_path(row: TaskDocument) -> Path:
    return resolve_under(task_dir(row.task_id), row.stored_name)


def delete_document(db: Session, row: TaskDocument) -> None:
    stored = row.stored_name
    task_id = row.task_id
    db.delete(row)
    db.commit()
    if stored:
        try:
            path = resolve_under(task_dir(task_id), stored)
            path.unlink()
        except (HTTPException, OSError):
            pass


def delete_task_files(task_id: int) -> None:
    folder = uploads_root() / "tasks" / str(task_id)
    if not folder.exists():
        return
    for child in folder.iterdir():
        try:
            if child.is_file():
                child.unlink()
        except OSError:
            pass
    try:
        folder.rmdir()
    except OSError:
        pass
