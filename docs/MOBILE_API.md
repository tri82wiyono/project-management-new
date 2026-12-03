# Mobile Android API (JWT)

Web UI tetap memakai **session cookie**. Android / Flutter memakai **JWT Bearer**.

## Spek Flutter (fase 1 — auth only)

Dokumentasi lengkap untuk generate app Flutter ada di:

- **In-app:** menu **API Management → Dokumentasi** (`/api-management/docs`)
- **Repo:** [`docs/FLUTTER_AUTH_SPEC.md`](./FLUTTER_AUTH_SPEC.md)
- **Raw copy:** `/api-management/docs/flutter-auth-spec.md`

Fase 1 hanya autentikasi (login / refresh / me / logout). Modul bisnis (tickets, projects, …) spek terpisah.

## Ringkas endpoint auth

| Method | Path | Auth | Keterangan |
|--------|------|------|------------|
| POST | `/api/mobile/auth/login` | — | Email + password → tokens |
| POST | `/api/mobile/auth/refresh` | — | Rotasi access + refresh |
| POST | `/api/mobile/auth/logout` | opsional Bearer | Cabut refresh (atau semua) |
| GET | `/api/mobile/auth/me` | Bearer | Profil user |

Login mobile **tanpa captcha dan tanpa MFA**. Lockout password tetap berlaku.

Detail request/response, error codes, arsitektur Flutter, dan prompt Cursor: lihat `FLUTTER_AUTH_SPEC.md`.
