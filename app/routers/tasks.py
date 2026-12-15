from datetime import datetime, timezone
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.database import get_db
from app.models.models import (
    Project,
    Sprint,
    Task,
    TaskAssignee,
    TaskDocument,
    TaskNote,
    TaskNoteAttachment,
    TaskStatus,
    User,
)
from app.schemas.schemas import (
    TaskCreate,
    TaskDocumentOut,
    TaskNoteCreate,
    TaskNoteOut,
    TaskOut,
    TaskUpdate,
)
from app.services.auth import require_permission
from app.services.dashboard import _task_out
from app.services import app_notifications as notif_svc
from app.services import org_scope
from app.services import task_documents as docs_svc
from app.services import task_note_attachments as note_att_svc
from app.services.project_progress import recalculate_project_progress
from app.services.sprints import sync_sprint_status_from_tasks
from app.services.task_taxonomy import (
    normalize_activity,
    normalize_ti_stage,
    project_shows_ti_stage,
)

router = APIRouter(prefix="/api/tasks", tags=["tasks"])


def _apply_task_taxonomy(data: dict, *, project: Project | None) -> dict:
    if "category" in data:
        data["category"] = normalize_activity(data.get("category"))
    if "ti_stage" in data:
        stage = normalize_ti_stage(data.get("ti_stage"))
        work_type = getattr(project, "work_type", None) if project else None
        if stage and project is not None and not project_shows_ti_stage(work_type):
            stage = None
        data["ti_stage"] = stage
    return data


def _task_query():
    return select(Task).options(
        joinedload(Task.assignee),
        joinedload(Task.assignees).joinedload(TaskAssignee.user),
        joinedload(Task.project),
        joinedload(Task.sprint),
        joinedload(Task.notes),
        joinedload(Task.documents),
    )


def _validate_sprint_for_project(db: Session, project_id: int, sprint_id: int | None) -> None:
    if sprint_id is None:
        return
    sprint = db.get(Sprint, sprint_id)
    if not sprint:
        raise HTTPException(status_code=404, detail="Sprint not found")
    if sprint.project_id != project_id:
        raise HTTPException(status_code=400, detail="Sprint harus berada di project yang sama dengan task")


def _note_out(note: TaskNote) -> TaskNoteOut:
    attachments = [
        note_att_svc.attachment_to_out(row, task_id=note.task_id)
        for row in (note.attachments or [])
    ]
    return TaskNoteOut(
        id=note.id,
        task_id=note.task_id,
        body=note.body,
        kind=note.kind or "problem",
        author_id=note.author_id,
        author_name=note.author.name if note.author else None,
        created_at=note.created_at,
        attachments=attachments,
    )


def _load_note(db: Session, note_id: int) -> TaskNote | None:
    return db.scalar(
        select(TaskNote)
        .options(joinedload(TaskNote.author), selectinload(TaskNote.attachments))
        .where(TaskNote.id == note_id)
    )


def _load_task(db: Session, task_id: int) -> Task:
    task = db.scalar(_task_query().where(Task.id == task_id))
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


def _normalize_assignee_ids(assignee_ids: list[int] | None, assignee_id: int | None) -> list[int]:
    ids: list[int] = []
    for value in assignee_ids or []:
        if value and value not in ids:
            ids.append(value)
    if assignee_id and assignee_id not in ids:
        ids.insert(0, assignee_id)
    return ids


def _set_task_assignees(db: Session, task: Task, assignee_ids: list[int]) -> None:
    """Replace task assignees via the relationship (avoids delete-orphan races)."""
    ids = _normalize_assignee_ids(assignee_ids, None)
    valid_ids: list[int] = []
    if ids:
        found = {
            u.id: u
            for u in db.scalars(select(User).where(User.id.in_(ids))).all()
        }
        valid_ids = [i for i in ids if i in found]

    db.execute(delete(TaskAssignee).where(TaskAssignee.task_id == task.id))
    db.expire(task, ["assignees"])
    db.flush()

    for user_id in valid_ids:
        db.add(TaskAssignee(task_id=task.id, user_id=user_id))

    task.assignee_id = valid_ids[0] if valid_ids else None
    db.flush()


@router.get("", response_model=list[TaskOut])
def list_tasks(
    project_id: int | None = None,
    sprint_id: int | None = None,
    unassigned_sprint: bool = Query(default=False),
    status_filter: TaskStatus | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tasks.view")),
) -> list[TaskOut]:
    stmt = _task_query()
    scope = org_scope.task_visibility_filter(db, user)
    if scope is not None:
        stmt = stmt.where(scope)
    if project_id:
        project = db.get(Project, project_id)
        if not project:
            raise HTTPException(status_code=404, detail="Project not found")
        org_scope.require_project_view(db, user, project)
        stmt = stmt.where(Task.project_id == project_id)
    if sprint_id is not None:
        stmt = stmt.where(Task.sprint_id == sprint_id)
    if unassigned_sprint:
        stmt = stmt.where(Task.sprint_id.is_(None))
    if status_filter:
        stmt = stmt.where(Task.status == status_filter)
    tasks = db.scalars(stmt.order_by(Task.created_at.desc())).unique().all()
    return [_task_out(t) for t in tasks]


@router.get("/{task_id}", response_model=TaskOut)
def get_task(
    task_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tasks.view")),
) -> TaskOut:
    task = _load_task(db, task_id)
    org_scope.require_task_view(db, user, task)
    return _task_out(task)


@router.post("", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
def create_task(
    payload: TaskCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tasks.manage")),
) -> TaskOut:
    project = db.get(Project, payload.project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    # tasks.manage + project visibility (enforcement-aware) gates creation.
    org_scope.require_project_view(db, user, project)

    data = payload.model_dump()
    assignee_ids = _normalize_assignee_ids(data.pop("assignee_ids", []), data.get("assignee_id"))
    data["assignee_id"] = assignee_ids[0] if assignee_ids else None
    _validate_sprint_for_project(db, payload.project_id, data.get("sprint_id"))
    data = _apply_task_taxonomy(data, project=project)

    task = Task(**data)
    if task.status == TaskStatus.done:
        task.completed_at = datetime.now(timezone.utc)
    db.add(task)
    db.flush()
    _set_task_assignees(db, task, assignee_ids)
    recalculate_project_progress(db, task.project_id)
    if task.sprint_id:
        sprint = db.get(Sprint, task.sprint_id)
        if sprint:
            db.refresh(sprint, attribute_names=["tasks"])
            sync_sprint_status_from_tasks(sprint)
    db.commit()
    return _task_out(_load_task(db, task.id))


@router.patch("/{task_id}", response_model=TaskOut)
def update_task(
    task_id: int,
    payload: TaskUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tasks.manage")),
) -> TaskOut:
    task = _load_task(db, task_id)
    org_scope.require_task_manage(db, user, task)
    data = payload.model_dump(exclude_unset=True)
    previous_status = task.status
    previous_project_id = task.project_id
    previous_sprint_id = task.sprint_id

    if "project_id" in data and data["project_id"] is not None:
        dest = db.get(Project, data["project_id"])
        if not dest:
            raise HTTPException(status_code=404, detail="Project not found")
        org_scope.require_project_view(db, user, dest)

    assignee_ids = None
    if "assignee_ids" in data:
        assignee_ids = _normalize_assignee_ids(data.pop("assignee_ids"), data.pop("assignee_id", None))
    elif "assignee_id" in data:
        assignee_ids = _normalize_assignee_ids(None, data.pop("assignee_id"))

    next_project_id = data.get("project_id", task.project_id)
    if "sprint_id" in data:
        _validate_sprint_for_project(db, next_project_id, data.get("sprint_id"))

    dest_project = db.get(Project, next_project_id) if next_project_id else task.project
    data = _apply_task_taxonomy(data, project=dest_project)

    for key, value in data.items():
        setattr(task, key, value)

    if "status" in data:
        if task.status == TaskStatus.done and previous_status != TaskStatus.done:
            task.completed_at = datetime.now(timezone.utc)
        elif task.status != TaskStatus.done:
            task.completed_at = None

    db.flush()
    if assignee_ids is not None:
        _set_task_assignees(db, task, assignee_ids)

    recalculate_project_progress(db, task.project_id)
    if previous_project_id != task.project_id:
        recalculate_project_progress(db, previous_project_id)

    sprint_ids = {sid for sid in (previous_sprint_id, task.sprint_id) if sid}
    for sid in sprint_ids:
        sprint = db.scalar(
            select(Sprint)
            .options(joinedload(Sprint.tasks))
            .where(Sprint.id == sid)
        )
        if sprint:
            sync_sprint_status_from_tasks(sprint)

    db.commit()
    return _task_out(_load_task(db, task.id))


@router.delete("/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_task(
    task_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tasks.manage")),
) -> None:
    task = _load_task(db, task_id)
    org_scope.require_task_manage(db, user, task)
    project_id = task.project_id
    db.delete(task)
    db.flush()
    recalculate_project_progress(db, project_id)
    db.commit()
    docs_svc.delete_task_files(task_id)


@router.get("/{task_id}/documents", response_model=list[TaskDocumentOut])
def list_task_documents(
    task_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tasks.view")),
) -> list[TaskDocumentOut]:
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    org_scope.require_task_view(db, user, task)
    return docs_svc.list_documents(db, task_id)


@router.post(
    "/{task_id}/documents",
    response_model=list[TaskDocumentOut],
    status_code=status.HTTP_201_CREATED,
)
async def upload_task_documents(
    task_id: int,
    files: list[UploadFile] = File(...),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tasks.manage")),
) -> list[TaskDocumentOut]:
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    org_scope.require_task_manage(db, user, task)
    return await docs_svc.save_uploads(db, task_id=task_id, files=files, user=user)


@router.get("/{task_id}/documents/{document_id}/download")
def download_task_document(
    task_id: int,
    document_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tasks.view")),
):
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    org_scope.require_task_view(db, user, task)
    doc = db.scalar(
        select(TaskDocument).where(
            TaskDocument.id == document_id,
            TaskDocument.task_id == task_id,
        )
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Dokumen tidak ditemukan")
    path = docs_svc.resolve_file_path(doc)
    safe_name = quote(doc.original_name or "document")
    return FileResponse(
        path=path,
        filename=doc.original_name,
        media_type=doc.content_type or "application/octet-stream",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{safe_name}",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.delete("/{task_id}/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_task_document(
    task_id: int,
    document_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tasks.manage")),
) -> None:
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    org_scope.require_task_manage(db, user, task)
    doc = db.scalar(
        select(TaskDocument).where(
            TaskDocument.id == document_id,
            TaskDocument.task_id == task_id,
        )
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Dokumen tidak ditemukan")
    docs_svc.delete_document(db, doc)


@router.get("/{task_id}/notes", response_model=list[TaskNoteOut])
def list_task_notes(
    task_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tasks.view")),
) -> list[TaskNoteOut]:
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    org_scope.require_task_view(db, user, task)
    notes = db.scalars(
        select(TaskNote)
        .options(joinedload(TaskNote.author), selectinload(TaskNote.attachments))
        .where(TaskNote.task_id == task_id)
        .order_by(TaskNote.created_at.desc())
    ).unique().all()
    return [_note_out(n) for n in notes]


def _sanitize_note_body(raw: str) -> str:
    import html as html_lib
    import re

    # KKS-PM-08: strip markup before persist (UI already escapes on render).
    return html_lib.unescape(re.sub(r"<[^>]*>", "", (raw or "").strip())).strip()


@router.post("/{task_id}/notes", response_model=TaskNoteOut, status_code=status.HTTP_201_CREATED)
def create_task_note(
    task_id: int,
    payload: TaskNoteCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tasks.manage")),
) -> TaskNoteOut:
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    org_scope.require_task_manage(db, user, task)

    body = _sanitize_note_body(payload.body)
    if not body:
        raise HTTPException(status_code=400, detail="Catatan tidak boleh kosong")
    note = TaskNote(task_id=task_id, body=body, kind=payload.kind, author_id=user.id)
    db.add(note)
    db.flush()

    project = db.get(Project, task.project_id)
    if project:
        notif_svc.notify_task_note(
            db,
            project=project,
            task_id=task.id,
            task_title=task.title or f"Task #{task.id}",
            note_id=note.id,
            note_kind=payload.kind,
            author=user,
            body=body,
        )

    db.commit()
    note = _load_note(db, note.id)
    return _note_out(note)


@router.post(
    "/{task_id}/notes/compose",
    response_model=TaskNoteOut,
    status_code=status.HTTP_201_CREATED,
)
async def compose_task_note(
    task_id: int,
    body: str = Form(default=""),
    kind: str = Form(default="problem"),
    files: list[UploadFile] | None = File(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tasks.manage")),
) -> TaskNoteOut:
    """Create a note with optional image/PDF/Word/Excel attachments (multipart)."""
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    org_scope.require_task_manage(db, user, task)

    text = _sanitize_note_body(body)
    incoming = [f for f in (files or []) if f and f.filename]
    if not text and not incoming:
        raise HTTPException(status_code=400, detail="Isi catatan atau lampirkan file")
    if not text:
        text = "(Lampiran)"
    note_kind = "note" if (kind or "").strip().lower() == "note" else "problem"

    note = TaskNote(task_id=task_id, body=text, kind=note_kind, author_id=user.id)
    db.add(note)
    db.flush()

    if incoming:
        await note_att_svc.save_note_uploads(
            db,
            task_id=task_id,
            note_id=note.id,
            files=incoming,
            user=user,
        )

    project = db.get(Project, task.project_id)
    if project:
        notif_svc.notify_task_note(
            db,
            project=project,
            task_id=task.id,
            task_title=task.title or f"Task #{task.id}",
            note_id=note.id,
            note_kind=note_kind,
            author=user,
            body=text,
        )

    db.commit()
    note = _load_note(db, note.id)
    return _note_out(note)


@router.get("/{task_id}/notes/{note_id}/attachments/{attachment_id}/download")
def download_note_attachment(
    task_id: int,
    note_id: int,
    attachment_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tasks.view")),
):
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    org_scope.require_task_view(db, user, task)
    note = db.scalar(
        select(TaskNote).where(TaskNote.id == note_id, TaskNote.task_id == task_id)
    )
    if not note:
        raise HTTPException(status_code=404, detail="Catatan tidak ditemukan")
    row = db.scalar(
        select(TaskNoteAttachment).where(
            TaskNoteAttachment.id == attachment_id,
            TaskNoteAttachment.note_id == note_id,
        )
    )
    if not row:
        raise HTTPException(status_code=404, detail="Lampiran tidak ditemukan")
    path = note_att_svc.resolve_file_path(row, task_id=task_id)
    if not path.exists():
        raise HTTPException(status_code=404, detail="File tidak ditemukan di storage")
    filename = quote(row.original_name or "attachment")
    return FileResponse(
        path,
        media_type=row.content_type or "application/octet-stream",
        filename=row.original_name or "attachment",
        headers={"Content-Disposition": f"inline; filename*=UTF-8''{filename}"},
    )


@router.delete("/{task_id}/notes/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_task_note(
    task_id: int,
    note_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("tasks.manage")),
) -> None:
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    org_scope.require_task_manage(db, user, task)
    note = db.scalar(
        select(TaskNote).where(TaskNote.id == note_id, TaskNote.task_id == task_id)
    )
    if not note:
        raise HTTPException(status_code=404, detail="Catatan tidak ditemukan")
    db.delete(note)
    db.commit()
    note_att_svc.delete_note_files(task_id, note_id)
