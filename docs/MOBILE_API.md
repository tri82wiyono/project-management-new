# Mobile Android API (JWT)

Web UI tetap memakai **session cookie**. Android / Flutter memakai **JWT Bearer**.

## Spek Flutter

| Fase | Dokumen | In-app |
|------|---------|--------|
| 1 Auth | [`FLUTTER_AUTH_SPEC.md`](./FLUTTER_AUTH_SPEC.md) | `/api-management/docs` + salin spek Auth |
| 2 Dashboard | [`FLUTTER_DASHBOARD_SPEC.md`](./FLUTTER_DASHBOARD_SPEC.md) | `/api-management/docs` + salin spek Dashboard |

Raw copy:

- `/api-management/docs/flutter-auth-spec.md`
- `/api-management/docs/flutter-dashboard-spec.md`

## Auth endpoints

| Method | Path | Auth | Keterangan |
|--------|------|------|------------|
| POST | `/api/mobile/auth/login` | — | Email + password → tokens |
| POST | `/api/mobile/auth/refresh` | — | Rotasi access + refresh |
| POST | `/api/mobile/auth/logout` | opsional Bearer | Cabut refresh (atau semua) |
| GET | `/api/mobile/auth/me` | Bearer | Profil user |

Login mobile **tanpa captcha dan tanpa MFA**.

## Dashboard endpoints (JWT wajib)

Prefix `/api/mobile/dashboard/*` **menolak cookie web** — hanya Bearer access token + permission `dashboard.view`.

| Method | Path | Keterangan |
|--------|------|------------|
| GET | `/api/mobile/dashboard/home` | Home ringan (disarankan Flutter) |
| GET | `/api/mobile/dashboard/summary` | Bootstrap penuh |
| GET | `/api/mobile/dashboard/workspace` | Filter divisi |
| GET | `/api/mobile/dashboard/kpi` | KPI saja |

Query opsional: `division_id`.

```http
GET /api/mobile/dashboard/home
Authorization: Bearer <access_token>
```
