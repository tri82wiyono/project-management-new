# Spek Flutter Android — Bottom Nav (Project / Task / Sprint / Tiket / Account)

> **Prasyarat:** Auth (`FLUTTER_AUTH_SPEC.md`) + Dashboard Home (`FLUTTER_DASHBOARD_SPEC.md`).
>
> Semua endpoint di sini **JWT Bearer wajib**. Cookie web ditolak.
> Header: `Authorization: Bearer <access_token>`

Sesuai bottom nav app:

| Tab | Label | Endpoint utama |
|-----|-------|----------------|
| Home | Home | `/api/mobile/dashboard/home` |
| Project | Project | `/api/mobile/projects` (+ sprint/tiket sebagai sub-halaman) |
| Create | Create | `/api/mobile/nav/bootstrap` → `tabs.create.actions` |
| Task | Task | `/api/mobile/tasks` |
| Account | Account | `/api/mobile/account` (+ ubah password) |

---

## 1. Bootstrap nav (panggil setelah login)

```http
GET /api/mobile/nav/bootstrap
Authorization: Bearer <access_token>
```

Response ringkas:

```json
{
  "ok": true,
  "user": { "id": 1, "name": "…", "email": "…", "role": "…" },
  "permissions": {
    "dashboard": true,
    "projects": true,
    "projects_create": false,
    "tasks": true,
    "tasks_create": true,
    "sprints": true,
    "sprints_create": true,
    "tickets": true,
    "tickets_create": true
  },
  "tabs": [
    { "key": "home", "label": "Home", "enabled": true, "endpoint": "/api/mobile/dashboard/home" },
    {
      "key": "project",
      "label": "Project",
      "enabled": true,
      "endpoint": "/api/mobile/projects",
      "children": [
        { "key": "sprints", "label": "Sprint", "enabled": true, "endpoint": "/api/mobile/sprints" },
        { "key": "tickets", "label": "Tiket", "enabled": true, "endpoint": "/api/mobile/tickets" }
      ]
    },
    { "key": "create", "label": "Create", "enabled": true, "actions": [ … ] },
    { "key": "task", "label": "Task", "enabled": true, "endpoint": "/api/mobile/tasks" },
    { "key": "account", "label": "Account", "enabled": true, "endpoint": "/api/mobile/account" }
  ]
}
```

UI: sembunyikan / disable tab bila `enabled: false`.  

**Penting:** mobile **tidak** create project (`projects_create: false`). Tombol Create hanya untuk **buat task** (`POST /api/mobile/tasks`).  
Alur lengkap Project → Task → Sprint + notifikasi: lihat `docs/FLUTTER_WORKFLOW_SPEC.md`.

---

## 2. Project

Permission: `projects.view`

| Method | Path | Fungsi |
|--------|------|--------|
| GET | `/api/mobile/projects` | List project (paginated) |
| GET | `/api/mobile/projects/stats` | Ringkasan status |
| GET | `/api/mobile/projects/{id}` | Detail project |

Query list (opsional): `q`, `status`, `owner_type`, `owner_division_id`, `owner_bidang_id`, `work_category`, `launch_year`, `page`, `page_size` (default 10, max 100).

Contoh:

```http
GET /api/mobile/projects?page=1&page_size=20&q=core
Authorization: Bearer eyJ…
```

Response list:

```json
{
  "items": [ { "id": 1, "name": "…", "status": "dev", "progress": 72.0, … } ],
  "total": 12,
  "page": 1,
  "page_size": 20,
  "pages": 1
}
```

---

## 3. Sprint

Permission: `sprints.view` **atau** `tasks.view`

| Method | Path | Fungsi |
|--------|------|--------|
| GET | `/api/mobile/sprints` | List sprint |
| GET | `/api/mobile/sprints/{id}` | Detail (+ tasks) |

Query: `project_id`, `status` (`planned` / `active` / `completed`).

```http
GET /api/mobile/sprints?project_id=1&status=active
Authorization: Bearer eyJ…
```

---

## 4. Task

Permission: `tasks.view`

| Method | Path | Fungsi |
|--------|------|--------|
| GET | `/api/mobile/tasks` | List task |
| GET | `/api/mobile/tasks/{id}` | Detail task |

Query: `project_id`, `sprint_id`, `unassigned_sprint` (bool), `status` (`todo` / `in_progress` / `review` / `done`).

```http
GET /api/mobile/tasks?project_id=1&status=in_progress
Authorization: Bearer eyJ…
```

Response: array `TaskOut` (bukan paginated).

---

## 5. Tiket

Permission: `tickets.view`

| Method | Path | Fungsi |
|--------|------|--------|
| GET | `/api/mobile/tickets` | List tiket (paginated) |
| GET | `/api/mobile/tickets/stats` | Stats open/in_progress/resolved |
| GET | `/api/mobile/tickets/{id}` | Detail tiket |

Query list: `q`, `project_id`, `module_name`, `record_type`, `status`, `priority`, `page`, `page_size`.

```http
GET /api/mobile/tickets?page=1&status=open
Authorization: Bearer eyJ…
```

---

## 6. Account + ubah password

Auth: JWT saja (tidak butuh permission modul khusus).

### Profil

```http
GET /api/mobile/account
Authorization: Bearer eyJ…
```

```json
{
  "ok": true,
  "user": {
    "id": 1,
    "name": "Budi",
    "email": "user@banksumut.co.id",
    "role": "Member",
    "avatar_url": null,
    "must_change_password": false,
    "mfa_enabled": false
  },
  "actions": [
    {
      "key": "change_password",
      "label": "Ubah password",
      "method": "POST",
      "path": "/api/mobile/account/change-password"
    }
  ]
}
```

### Update nama (opsional)

```http
PATCH /api/mobile/account
Authorization: Bearer eyJ…
Content-Type: application/json

{ "name": "Budi Santoso" }
```

### Ubah password

```http
POST /api/mobile/account/change-password
Authorization: Bearer eyJ…
Content-Type: application/json

{
  "current_password": "lama12345",
  "new_password": "baru12345",
  "confirm_password": "baru12345"
}
```

Sukses: `{ "ok": true, "message": "Password berhasil diubah" }`

Error umum:

| Status | detail |
|--------|--------|
| 400 | Password saat ini salah |
| 400 | Konfirmasi password baru tidak cocok |
| 400 | Password baru minimal 8 karakter |
| 400 | Password baru harus berbeda dari password lama |
| 401 | Bearer wajib / token invalid |

Setelah ganti password, **session JWT tetap valid** sampai access/refresh kedaluwarsa (tidak auto-logout). Opsional: app boleh force logout semua device via `POST /api/mobile/auth/logout` `{ "revoke_all": true }`.

---

## 7. Keamanan (semua tab)

| Kondisi | HTTP |
|---------|------|
| Tanpa Bearer | 401 |
| Token kedaluwarsa | 401 → refresh |
| Mobile API off | 403 |
| Tidak punya permission modul | 403 `Permission … required` |

Jangan pakai `/api/projects`, `/api/tasks`, dll. jalur web dari Flutter (meski sebagian juga terima Bearer). Gunakan prefix **`/api/mobile/...`** agar jelas JWT-only.

---

## 8. Acceptance criteria

- [ ] Bottom nav 5 tab sesuai bootstrap (`enabled` dihormati)
- [ ] Tab Project menampilkan list dari `/api/mobile/projects`
- [ ] Dari Project bisa buka Sprint & Tiket
- [ ] Tab Task menampilkan `/api/mobile/tasks`
- [ ] Tab Account menampilkan profil + form ubah password
- [ ] Ubah password sukses dengan JWT
- [ ] Tanpa token semua endpoint di atas → 401
- [ ] Bahasa UI Indonesia

---

## 9. Prompt Cursor

```text
Lanjutkan Flutter Bank Sumut PMS. Auth + Dashboard Home sudah ada.

Implementasikan bottom nav: Home, Project, Create, Task, Account.

Setelah login panggil GET /api/mobile/nav/bootstrap (Bearer) untuk enable/disable tab + Create actions.

Halaman:
- Project → GET /api/mobile/projects?page=&page_size=&q=
  sub: Sprint GET /api/mobile/sprints , Tiket GET /api/mobile/tickets
- Task → GET /api/mobile/tasks
- Account → GET /api/mobile/account
  ubah password → POST /api/mobile/account/change-password
  body: {current_password, new_password, confirm_password}

Semua request wajib Authorization: Bearer. Jangan pakai cookie /api web non-mobile.
Handle 401 refresh, 403 permission. UI Bahasa Indonesia.
```
