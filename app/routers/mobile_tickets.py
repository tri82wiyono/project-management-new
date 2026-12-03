"""Mobile tickets — JWT Bearer only (list/detail/create)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import TicketPriority, TicketRecordType, TicketStatus, User
from app.routers.tickets import create_ticket, get_ticket, list_modules, list_tickets, ticket_stats
from app.schemas.schemas import (
    TicketCreate,
    TicketListResponse,
    TicketModulesResponse,
    TicketOut,
    TicketStats,
)
from app.services.mobile_deps import require_mobile_permission

router = APIRouter(prefix="/api/mobile/tickets", tags=["mobile-tickets"])


@router.get("/stats", response_model=TicketStats)
def mobile_ticket_stats(
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("tickets.view")),
) -> TicketStats:
    return ticket_stats(db=db, user=user)


@router.get("/modules", response_model=TicketModulesResponse)
def mobile_ticket_modules(
    project_id: int | None = Query(default=None, ge=1),
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("tickets.view")),
) -> TicketModulesResponse:
    """Opsi modul untuk form create ticket (task titles project / modul terpakai)."""
    return list_modules(project_id=project_id, db=db, user=user)


@router.get("", response_model=TicketListResponse)
def mobile_list_tickets(
    q: str | None = Query(default=None),
    project_id: int | None = Query(default=None, ge=1),
    module_name: str | None = Query(default=None),
    record_type: TicketRecordType | None = Query(default=None),
    status_filter: TicketStatus | None = Query(default=None, alias="status"),
    priority: TicketPriority | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("tickets.view")),
) -> TicketListResponse:
    return list_tickets(
        q=q,
        project_id=project_id,
        module_name=module_name,
        record_type=record_type,
        status_filter=status_filter,
        priority=priority,
        page=page,
        page_size=page_size,
        db=db,
        user=user,
    )


@router.post("", response_model=TicketOut, status_code=status.HTTP_201_CREATED)
def mobile_create_ticket(
    payload: TicketCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("tickets.manage")),
) -> TicketOut:
    """Buat tiket dari mobile. Status selalu `open`. Notifikasi PIC via notify_ticket_assigned."""
    return create_ticket(payload=payload, db=db, user=user)


@router.get("/{ticket_id}", response_model=TicketOut)
def mobile_get_ticket(
    ticket_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_permission("tickets.view")),
) -> TicketOut:
    return get_ticket(ticket_id=ticket_id, db=db, user=user)
