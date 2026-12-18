"""Dashboard stats scope helpers."""

from __future__ import annotations

import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from fastapi import HTTPException

from app.services import dashboard as dash_svc
from app.services.org_scope import UserOrgContext


class DashboardStatsScopeTests(unittest.TestCase):
    def _ctx(self, **kwargs) -> UserOrgContext:
        data = {
            "user_id": 2,
            "is_admin": False,
            "sees_all_org": False,
            "led_division_ids": set(),
            "led_bidang_ids": set(),
            "primary_bidang_id": 1,
            "primary_division_id": 1,
        }
        data.update(kwargs)
        return UserOrgContext(**data)

    def test_user_cannot_open_other_division(self):
        db = MagicMock()
        user = SimpleNamespace(id=2, role="PemimpinBidang")
        other = SimpleNamespace(id=2, is_active=True, name="Divisi Lain")
        db.get.return_value = other
        with (
            patch.object(dash_svc.org_scope, "load_user_org_context", return_value=self._ctx()),
            patch.object(dash_svc, "list_workspace_divisions", return_value=[{"id": 1}]),
        ):
            with self.assertRaises(HTTPException) as caught:
                dash_svc._resolve_dashboard_stats_filters(
                    db, user, division_id=2, bidang_id=None
                )
        self.assertEqual(caught.exception.status_code, 403)

    def test_user_defaults_to_own_division(self):
        db = MagicMock()
        user = SimpleNamespace(id=2, role="PemimpinBidang")
        division = SimpleNamespace(id=1, is_active=True, name="Divisi")
        db.get.return_value = division
        with (
            patch.object(dash_svc.org_scope, "load_user_org_context", return_value=self._ctx()),
            patch.object(dash_svc, "list_workspace_divisions", return_value=[{"id": 1}]),
            patch.object(dash_svc, "resolve_workspace_division_id", return_value=1),
            patch.object(dash_svc, "_dashboard_stats_unrestricted", return_value=False),
        ):
            ctx, resolved_division, resolved_bidang = dash_svc._resolve_dashboard_stats_filters(
                db, user, division_id=None, bidang_id=None
            )
        self.assertEqual(ctx.primary_division_id, 1)
        self.assertEqual(resolved_division.id, 1)
        self.assertIsNone(resolved_bidang)

    def test_admin_without_filter_sees_all_divisions(self):
        db = MagicMock()
        user = SimpleNamespace(id=1, role="Admin")
        admin_ctx = self._ctx(
            user_id=1,
            is_admin=True,
            sees_all_org=True,
            primary_bidang_id=None,
            primary_division_id=None,
        )
        with (
            patch.object(dash_svc.org_scope, "load_user_org_context", return_value=admin_ctx),
            patch.object(dash_svc, "list_workspace_divisions", return_value=[{"id": 1}, {"id": 2}]),
            patch.object(dash_svc, "_dashboard_stats_unrestricted", return_value=True),
        ):
            _ctx, resolved_division, resolved_bidang = dash_svc._resolve_dashboard_stats_filters(
                db, user, division_id=None, bidang_id=None
            )
        self.assertIsNone(resolved_division)
        self.assertIsNone(resolved_bidang)

    def test_bidang_must_belong_to_requested_division(self):
        db = MagicMock()
        user = SimpleNamespace(id=1, role="Admin")
        bidang = SimpleNamespace(id=1, is_active=True, division_id=1, name="Unit")
        db.get.return_value = bidang
        admin_ctx = self._ctx(
            user_id=1,
            is_admin=True,
            sees_all_org=True,
            primary_bidang_id=None,
            primary_division_id=None,
        )
        with patch.object(dash_svc.org_scope, "load_user_org_context", return_value=admin_ctx):
            with self.assertRaises(HTTPException) as caught:
                dash_svc._resolve_dashboard_stats_filters(
                    db, user, division_id=2, bidang_id=1
                )
        self.assertEqual(caught.exception.status_code, 400)
