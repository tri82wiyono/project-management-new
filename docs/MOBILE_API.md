# Mobile Android API (JWT)

Web UI tetap memakai **session cookie**. Android / Flutter memakai **JWT Bearer**.

## Spek Flutter

| Fase | Dokumen | In-app |
|------|---------|--------|
| 1 Auth | [`FLUTTER_AUTH_SPEC.md`](./FLUTTER_AUTH_SPEC.md) | `/api-management/docs` |
| 2 Dashboard | [`FLUTTER_DASHBOARD_SPEC.md`](./FLUTTER_DASHBOARD_SPEC.md) | `/api-management/docs` |
| 3 Bottom nav | [`FLUTTER_NAV_SPEC.md`](./FLUTTER_NAV_SPEC.md) | `/api-management/docs` |

Raw copy:

- `/api-management/docs/flutter-auth-spec.md`
- `/api-management/docs/flutter-dashboard-spec.md`
- `/api-management/docs/flutter-nav-spec.md`

## Auth

| Method | Path | Auth |
|--------|------|------|
| POST | `/api/mobile/auth/login` | — |
| POST | `/api/mobile/auth/refresh` | — |
| POST | `/api/mobile/auth/logout` | opsional Bearer |
| GET | `/api/mobile/auth/me` | Bearer |

## Dashboard

| Method | Path |
|--------|------|
| GET | `/api/mobile/dashboard/home` |
| GET | `/api/mobile/dashboard/summary` |
| GET | `/api/mobile/dashboard/workspace` |
| GET | `/api/mobile/dashboard/kpi` |

## Bottom nav modules

| Method | Path | Permission |
|--------|------|------------|
| GET | `/api/mobile/nav/bootstrap` | JWT |
| GET | `/api/mobile/projects` | `projects.view` |
| GET | `/api/mobile/projects/stats` | `projects.view` |
| GET | `/api/mobile/projects/{id}` | `projects.view` |
| GET | `/api/mobile/sprints` | `sprints.view` / `tasks.view` |
| GET | `/api/mobile/sprints/{id}` | `sprints.view` / `tasks.view` |
| GET | `/api/mobile/tasks` | `tasks.view` |
| GET | `/api/mobile/tasks/{id}` | `tasks.view` |
| GET | `/api/mobile/tickets` | `tickets.view` |
| GET | `/api/mobile/tickets/stats` | `tickets.view` |
| GET | `/api/mobile/tickets/{id}` | `tickets.view` |
| GET | `/api/mobile/account` | JWT |
| PATCH | `/api/mobile/account` | JWT |
| POST | `/api/mobile/account/change-password` | JWT |

Semua jalur `/api/mobile/*` bisnis **menolak cookie** — hanya Bearer access token.
