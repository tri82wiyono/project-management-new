"""Mobile notifications — JWT Bearer only."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import User
from app.schemas.schemas import MentionNotificationListResponse
from app.services import app_notifications as notif_svc
from app.services.mobile_deps import require_mobile_jwt

router = APIRouter(prefix="/api/mobile/notifications", tags=["mobile-notifications"])


class MobileMarkReadPayload(BaseModel):
    notification_id: int | None = None
    message_id: int | None = None
    mark_all: bool = False


@router.get("", response_model=MentionNotificationListResponse)
def mobile_list_notifications(
    unread_only: bool = Query(default=False),
    limit: int = Query(default=30, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_jwt),
) -> MentionNotificationListResponse:
    return notif_svc.list_notifications(
        db,
        user=user,
        unread_only=unread_only,
        limit=limit,
    )


@router.get("/unread-count")
def mobile_notification_unread_count(
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_jwt),
) -> dict:
    return {"ok": True, "unread_count": notif_svc.unread_count(db, user_id=user.id)}


@router.post("/read", response_model=MentionNotificationListResponse)
def mobile_mark_notifications_read(
    payload: MobileMarkReadPayload,
    db: Session = Depends(get_db),
    user: User = Depends(require_mobile_jwt),
) -> MentionNotificationListResponse:
    return notif_svc.mark_read(
        db,
        user=user,
        notification_id=payload.notification_id,
        message_id=payload.message_id,
        mark_all=payload.mark_all,
    )
