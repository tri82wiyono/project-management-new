"""Backward-compatible re-exports — notifications now live in app_notifications. """

from app.services.app_notifications import (  # noqa: F401
    list_notifications,
    mark_read,
    unread_count,
)
