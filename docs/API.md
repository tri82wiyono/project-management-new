# Project Management System — API Reference

| | |
|---|---|
| **Version** | 1.0.0 |
| **Status** | Auth and dashboard stats documented in detail; Project Management APIs remain registered |
| **Format** | JSON over HTTPS/HTTP |
| **Base path** | `/api` |

This document describes the HTTP APIs in a standard REST format. Login and `GET /api/dashboard/stats` are specified below. Other Project Management resources used by the web and mobile apps stay registered.

---

## 1. Overview

The backend exposes a REST-style JSON API.

| Client | Auth mechanism | Prefix |
|--------|----------------|--------|
| Mobile / external | JWT Bearer | `/api/mobile/auth/*` |
| Web browser UI | Session cookie | `/api/auth/*` (browser flow; not documented in detail here) |
| Probes / load balancers | None | `/api/health` |

---

## 2. Base URL

| Environment | Example |
|-------------|---------|
| Local (Docker) | `http://localhost:8891` |
| Android emulator → host | `http://10.0.2.2:8891` |
| Device on LAN | `http://<host-lan-ip>:8891` |
| Production | `https://<APP_URL>` |

All paths in this document are relative to the base URL.

---

## 3. Conventions

### 3.1 Request headers

| Header | Required | Description |
|--------|----------|-------------|
| `Content-Type` | For JSON bodies | `application/json` |
| `Accept` | Recommended | `application/json` |
| `Authorization` | When marked **Auth: Bearer** | `Bearer <access_token>` |

Do **not** send web session cookies on mobile JWT calls.

### 3.2 Success envelope

Successful auth responses typically include `"ok": true` plus resource fields.

### 3.3 Error envelope

Errors follow FastAPI defaults:

```json
{
  "detail": "Human-readable message"
}
```

Validation errors (`422`) may return `detail` as an array of field errors.

### 3.4 Common HTTP status codes

| Code | Meaning |
|------|---------|
| `200` | Success |
| `401` | Missing/invalid credentials or token |
| `403` | Forbidden (API disabled, inactive account, insufficient permission) |
| `404` | Route or resource not found |
| `422` | Request validation failed |
| `423` | Account locked (too many failed logins) |
| `5xx` | Server error |

---

## 4. Authentication (JWT)

Mobile clients authenticate with a short-lived **access token** and a long-lived **refresh token**.

1. `POST /api/mobile/auth/login` → receive tokens  
2. Call protected endpoints with `Authorization: Bearer <access_token>`  
3. When access expires, `POST /api/mobile/auth/refresh` (refresh token is **rotated**)  
4. `POST /api/mobile/auth/logout` to revoke  

| Token | Lifetime (default) | Usage |
|-------|--------------------|--------|
| Access | ~30 minutes (`expires_in` seconds) | `Authorization` header |
| Refresh | ~30 days | `/refresh` and logout only |

TTL can be changed by an administrator (API Management). Tokens are issued per login; they are never hardcoded in the client.

**Notes**

- No captcha and no MFA on the mobile login path.
- Password lockout rules from the web account still apply.
- Mobile API can be disabled by an admin → `403`.

---

## 5. Endpoints

### 5.1 System

#### `GET /api/health`

Health check for the application and database connectivity.

| | |
|---|---|
| **Auth** | None |
| **Request body** | None |

**Response `200`**

```json
{
  "status": "ok",
  "service": "Project Management System"
}
```

---

### 5.2 Mobile authentication

#### `POST /api/mobile/auth/login`

Exchange email and password for JWT tokens.

| | |
|---|---|
| **Auth** | None |
| **Content-Type** | `application/json` |

**Request body**

| Field | Type | Required | Constraints | Description |
|-------|------|----------|-------------|-------------|
| `email` | string | yes | 3–180 | Account email |
| `password` | string | yes | 1–200 | Account password |
| `device_label` | string | no | max 160 | Device label; default `"Android"` |

**Example request**

```http
POST /api/mobile/auth/login HTTP/1.1
Host: localhost:8891
Content-Type: application/json
Accept: application/json

{
  "email": "admin@example.com",
  "password": "admin_password_12",
  "device_label": "Pixel 8"
}
```

**Response `200`**

```json
{
  "ok": true,
  "token_type": "Bearer",
  "access_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "refresh_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "expires_in": 1800,
  "user": {
    "id": 1,
    "name": "System Admin",
    "email": "admin@example.com",
    "role": "Admin",
    "avatar_url": null,
    "must_change_password": false,
    "mfa_enabled": false
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `token_type` | string | Always `Bearer` |
| `access_token` | string | JWT for API calls |
| `refresh_token` | string | JWT for refresh/logout only |
| `expires_in` | integer | Access token lifetime in seconds |
| `user` | object | See [User](#61-user) |

**Errors**

| Status | Example `detail` |
|--------|------------------|
| `401` | `Email atau password salah` |
| `403` | `Mobile API dinonaktifkan oleh administrator` / `Akun nonaktif. Hubungi administrator.` |
| `422` | Validation error |
| `423` | Account locked message |

---

#### `POST /api/mobile/auth/refresh`

Rotate access and refresh tokens. The previous refresh token is revoked on success; clients **must** store the new refresh token.

| | |
|---|---|
| **Auth** | None |
| **Content-Type** | `application/json` |

**Request body**

| Field | Type | Required | Constraints | Description |
|-------|------|----------|-------------|-------------|
| `refresh_token` | string | yes | 20–4000 | Current refresh token |
| `device_label` | string | no | max 160 | Device label; default `"Android"` |

**Example request**

```http
POST /api/mobile/auth/refresh HTTP/1.1
Host: localhost:8891
Content-Type: application/json

{
  "refresh_token": "<refresh_token>",
  "device_label": "Pixel 8"
}
```

**Response `200`**

Same shape as login (`ok`, `token_type`, `access_token`, `refresh_token`, `expires_in`, `user`).

**Errors**

| Status | Example `detail` |
|--------|------------------|
| `401` | `Refresh token sudah dicabut` / `Refresh token kedaluwarsa` / `Token tidak valid` |
| `403` | `Mobile API dinonaktifkan oleh administrator` |
| `422` | Validation error |

---

#### `GET /api/mobile/auth/me`

Return the authenticated user profile.

| | |
|---|---|
| **Auth** | Bearer access token required |

**Example request**

```http
GET /api/mobile/auth/me HTTP/1.1
Host: localhost:8891
Authorization: Bearer <access_token>
Accept: application/json
```

**Response `200`**

```json
{
  "ok": true,
  "user": {
    "id": 1,
    "name": "System Admin",
    "email": "admin@example.com",
    "role": "Admin",
    "avatar_url": null,
    "must_change_password": false,
    "mfa_enabled": false
  }
}
```

**Errors**

| Status | Example `detail` |
|--------|------------------|
| `401` | `Authentication required` / `Token kedaluwarsa` / `Token tidak valid` |

---

#### `POST /api/mobile/auth/logout`

Revoke one refresh token, or all mobile sessions for the user.

| | |
|---|---|
| **Auth** | Optional Bearer; **required** when `revoke_all` is `true` |
| **Content-Type** | `application/json` |

**Request body**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `refresh_token` | string \| null | no | Revoke this refresh token |
| `revoke_all` | boolean | no | If `true`, revoke all refresh tokens for the authenticated user |

**Example — revoke one device**

```http
POST /api/mobile/auth/logout HTTP/1.1
Host: localhost:8891
Content-Type: application/json

{
  "refresh_token": "<refresh_token>"
}
```

**Example — revoke all sessions**

```http
POST /api/mobile/auth/logout HTTP/1.1
Host: localhost:8891
Authorization: Bearer <access_token>
Content-Type: application/json

{
  "revoke_all": true
}
```

**Response `200`**

```json
{
  "ok": true,
  "revoked": 1
}
```

| Field | Type | Description |
|-------|------|-------------|
| `revoked` | integer | Number of refresh tokens revoked |

**Errors**

| Status | When |
|--------|------|
| `401` | `revoke_all: true` without a valid access token |

---

### 5.3 Dashboard

#### `GET /api/dashboard/stats`

KPI ringkas untuk kartu dashboard. Kewenangan mengikuti aplikasi web: Admin melihat seluruh divisi, user lain hanya data divisi masing-masing.

| | |
|---|---|
| **Auth** | Session cookie **atau** `Authorization: Bearer <access_token>` |
| **Permission** | `dashboard.view` |

**Query**

| Param | Type | Required | Description |
|-------|------|----------|-------------|
| `division_id` | integer | no | Filter ke satu divisi. Harus termasuk divisi yang boleh dilihat user. |
| `bidang_id` | integer | no | Filter ke satu unit kerja. Jika dikirim bersama `division_id`, Bidang harus berada di divisi itu. |

Tanpa query, hasil mengikuti kewenangan dashboard web:
- Admin / Direksi / role dengan `organization.view`: seluruh data semua divisi
- User lain: seluruh data divisi penempatan atau divisi yang dipimpin, sama seperti selector Divisi di topbar web

**Example request**

```http
GET /api/dashboard/stats HTTP/1.1
Host: localhost:8891
Accept: application/json
Authorization: Bearer <access_token>
```

Admin dapat menambah `?division_id=1` untuk satu divisi. User biasa selalu dikunci ke divisinya.

**Response `200`**

```json
{
  "ok": true,
  "scope": {
    "user_id": 2,
    "role": "PemimpinBidang",
    "division_id": 1,
    "division_name": "Divisi Teknologi Informasi",
    "bidang_id": null,
    "bidang_name": null
  },
  "stats": {
    "total_projects": 183,
    "active_sprints": 0,
    "total_tasks": 641,
    "open_tickets": 0,
    "avg_progress": 27.0,
    "active_team": 27
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `stats.total_projects` | integer | Jumlah project pada scope |
| `stats.active_sprints` | integer | Sprint berstatus aktif pada project scope |
| `stats.total_tasks` | integer | Jumlah task pada project scope |
| `stats.open_tickets` | integer | Ticket `open` atau `in_progress` pada project scope |
| `stats.avg_progress` | number | Rata-rata progress project yang belum release |
| `stats.active_team` | integer | User aktif pada unit/divisi scope |

**Errors**

| Status | When |
|--------|------|
| `401` | Belum login / token tidak valid |
| `403` | Tidak punya `dashboard.view`, atau meminta divisi/unit kerja di luar akses |
| `404` | `division_id` atau `bidang_id` tidak ditemukan |
| `400` | `bidang_id` tidak termasuk `division_id` yang dikirim |
| `422` | Query tidak valid |

---

## 6. Data models

### 6.1 User

| Field | Type | Description |
|-------|------|-------------|
| `id` | integer | User ID |
| `name` | string | Display name |
| `email` | string | Login email |
| `role` | string | Role name (e.g. `Admin`, `Member`) |
| `avatar_url` | string \| null | Avatar URL if set |
| `must_change_password` | boolean | Password change recommended/required by policy |
| `mfa_enabled` | boolean | Informative; mobile login does not challenge MFA |

### 6.2 TokenResponse

Returned by login and refresh.

| Field | Type | Description |
|-------|------|-------------|
| `ok` | boolean | Always `true` on success |
| `token_type` | string | `Bearer` |
| `access_token` | string | JWT access token |
| `refresh_token` | string | JWT refresh token |
| `expires_in` | integer | Access TTL in seconds |
| `user` | User | Authenticated user snapshot |

---

## 7. Endpoint index

| Method | Path | Auth | Summary |
|--------|------|------|---------|
| `GET` | `/api/health` | — | Health check |
| `POST` | `/api/mobile/auth/login` | — | Login → JWT |
| `POST` | `/api/mobile/auth/refresh` | — | Rotate tokens |
| `GET` | `/api/mobile/auth/me` | Bearer | Current user |
| `POST` | `/api/mobile/auth/logout` | Optional / Bearer | Revoke session(s) |
| `GET` | `/api/dashboard/stats` | Session / Bearer | KPI dashboard per user, divisi, atau unit kerja |

Interactive OpenAPI UI (development only): `/docs`  
In-app copy of this reference: **API Management → Dokumentasi**

---

## 8. Other registered APIs

The web and mobile apps also use the existing Project Management routes, including `/api/projects`, `/api/tasks`, `/api/dashboard/*`, `/api/tickets`, and `/api/mobile/*`. `GET /api/dashboard/stats` is the KPI endpoint documented in this reference. Flutter client notes remain in `FLUTTER_DASHBOARD_SPEC.md`, `FLUTTER_NAV_SPEC.md`, and `FLUTTER_WORKFLOW_SPEC.md`.
