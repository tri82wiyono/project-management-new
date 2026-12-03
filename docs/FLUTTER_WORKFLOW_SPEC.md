# Spek Flutter Android — Alur Project → Task → Sprint (+ Notifikasi)

> **Prasyarat:** Auth + Dashboard + Nav bootstrap.
>
> Semua endpoint **JWT Bearer wajib**. Cookie web ditolak.
>
> **Tidak ada create project di mobile** (tampilan terbatas). Project dibuat di web.

---

## 1. Alur layar yang diharapkan

```
Tab Project
  → List project
  → Detail project (workspace)
       → List task (dalam project)
            → Tambah task
            → Ubah status: todo → in_progress → review → done
            → Lihat / tambah catatan task
       → List sprint (dalam project)
            → Ubah status sprint: planned → active → done
Tab Task (opsional global list)
Bell / Notifikasi → GET /api/mobile/notifications
```

---

## 2. Project (view only)

| Method | Path | Permission |
|--------|------|------------|
| GET | `/api/mobile/projects` | `projects.view` |
| GET | `/api/mobile/projects/{id}` | `projects.view` |
| GET | `/api/mobile/projects/{id}/workspace` | `projects.view` |
| GET | `/api/mobile/projects/{id}/tasks` | `tasks.view` |
| GET | `/api/mobile/projects/{id}/sprints` | `sprints.view` / `tasks.view` |

### Workspace (disarankan untuk detail)

```http
GET /api/mobile/projects/12/workspace
Authorization: Bearer eyJ…
```

```json
{
  "ok": true,
  "project": { "id": 12, "name": "Core Banking", "progress": 72.0, … },
  "tasks": [ { "id": 101, "title": "…", "status": "todo", … } ],
  "sprints": [ { "id": 9, "name": "Sprint 14", "status": "active", … } ],
  "capabilities": {
    "can_create_task": true,
    "can_update_task_status": true,
    "can_add_task_note": true,
    "can_update_sprint_status": true,
    "can_create_project": false
  }
}
```

---

## 3. Task — buat, status, catatan

Permission tulis: `tasks.manage` · baca: `tasks.view`

### 3.1 List / detail

| Method | Path |
|--------|------|
| GET | `/api/mobile/tasks?project_id=` |
| GET | `/api/mobile/tasks/{id}` |

### 3.2 Buat task (dari mobile)

```http
POST /api/mobile/tasks
Authorization: Bearer eyJ…
Content-Type: application/json

{
  "title": "Integrasi API login",
  "description": "opsional",
  "project_id": 12,
  "sprint_id": 9,
  "priority": "medium",
  "due_date": "2026-12-20",
  "assignee_ids": [3, 5],
  "status": "todo"
}
```

**Notifikasi:** kind `task_created` ke pimpinan org project + assignee (kecuali actor).

### 3.3 Update status

Status valid: `todo` | `in_progress` | `review` | `done`

```http
PATCH /api/mobile/tasks/101/status
Authorization: Bearer eyJ…
Content-Type: application/json

{ "status": "in_progress" }
```

Alur UI yang disarankan: **To Do → In Progress → Review → Done** (API mengizinkan set ke salah satu dari 4).

**Notifikasi:** kind `task_status` — body contoh `Integrasi API login: To Do → In Progress`.

### 3.4 Catatan task

```http
GET /api/mobile/tasks/101/notes
Authorization: Bearer eyJ…
```

```http
POST /api/mobile/tasks/101/notes
Authorization: Bearer eyJ…
Content-Type: application/json

{ "body": "Blokir di environment UAT", "kind": "problem" }
```

`kind`: `problem` | `note` (default `problem`).

**Notifikasi:** kind `task_note` ke pimpinan org project.

---

## 4. Sprint — list + update status

| Method | Path | Permission |
|--------|------|------------|
| GET | `/api/mobile/sprints?project_id=` | view |
| GET | `/api/mobile/sprints/{id}` | view |
| PATCH | `/api/mobile/sprints/{id}/status` | `sprints.manage` / `tasks.manage` |

Status valid: `planned` | `active` | `done`

```http
PATCH /api/mobile/sprints/9/status
Authorization: Bearer eyJ…
Content-Type: application/json

{ "status": "active" }
```

**Notifikasi:** kind `sprint_status` ke pimpinan org project.

---

## 5. Tiket — buat dari mobile

Permission: `tickets.manage` (create) · `tickets.view` (list/detail/modules)

| Method | Path | Fungsi |
|--------|------|--------|
| GET | `/api/mobile/tickets` | List tiket |
| GET | `/api/mobile/tickets/stats` | Stats |
| GET | `/api/mobile/tickets/modules?project_id=` | Opsi modul (judul task project) |
| GET | `/api/mobile/tickets/{id}` | Detail |
| POST | `/api/mobile/tickets` | **Buat tiket** |

```http
POST /api/mobile/tickets
Authorization: Bearer eyJ…
Content-Type: application/json

{
  "record_type": "ticket_kendala",
  "project_id": 12,
  "module_name": "Login API",
  "title": "Error 500 saat login",
  "description": "Detail kendala…",
  "priority": "high",
  "environment": "development",
  "follow_up_target": "2026-12-10",
  "pic_ids": [3, 5]
}
```

Catatan:

- Status awal selalu **`open`** (server-side).
- `record_type`, `priority`, `environment` mengikuti enum web.
- PIC (`pic_ids`) mendapat notifikasi kind `ticket_assign`.
- Ambil opsi modul: `GET /api/mobile/tickets/modules?project_id=12`.

---

## 6. Notifikasi mobile

| Method | Path | Auth |
|--------|------|------|
| GET | `/api/mobile/notifications?unread_only=&limit=` | JWT |
| GET | `/api/mobile/notifications/unread-count` | JWT |
| POST | `/api/mobile/notifications/read` | JWT |

Mark read:

```json
{ "notification_id": 55 }
```

atau `{ "mark_all": true }`

### Jenis notifikasi terkait workflow

| kind | Label | Kapan |
|------|-------|-------|
| `task_created` | Task baru | POST task mobile |
| `task_status` | Status task | PATCH status task |
| `task_note` | Catatan task | POST catatan |
| `sprint_status` | Status sprint | PATCH status sprint |
| `ticket_assign` | Tiket baru | POST tiket (ke PIC) |
| `discussion` / `mention` | Diskusi | (existing web) |

Response item memakai schema notifikasi yang sama dengan web (`kind`, `kind_label`, `title`, `body_preview`, `open_url`, `is_read`, …).

---

## 7. Error

| Status | Arti |
|--------|------|
| 401 | Bearer hilang/kedaluwarsa → refresh |
| 403 | Mobile API off / permission kurang |
| 400 | Status tidak valid / catatan kosong / password dll. |
| 404 | Project/task/sprint tidak ditemukan |

---

## 8. Acceptance criteria

- [ ] User mobile **tidak** bisa create project (`capabilities.can_create_project == false`)
- [ ] Bisa list + detail project via workspace
- [ ] Bisa tambah task ke project
- [ ] Bisa ubah status task ke 4 status
- [ ] Bisa list + tambah catatan task
- [ ] Bisa list sprint + ubah status sprint
- [ ] Bisa **buat tiket** via `POST /api/mobile/tickets` (+ modules helper)
- [ ] Notifikasi muncul untuk create task / status task / catatan / status sprint / assign tiket
- [ ] Bell mobile memakai `/api/mobile/notifications`
- [ ] Tanpa Bearer → 401

---

## 9. Prompt Cursor

```text
Lanjutkan Flutter Bank Sumut PMS.

Alur mobile (JWT Bearer wajib, TIDAK create project):
1) List project → GET /api/mobile/projects
2) Detail → GET /api/mobile/projects/{id}/workspace (project+tasks+sprints+capabilities)
3) Tambah task → POST /api/mobile/tasks {title, project_id, ...}
4) Update status task → PATCH /api/mobile/tasks/{id}/status {status: todo|in_progress|review|done}
5) Catatan task → GET/POST /api/mobile/tasks/{id}/notes {body, kind}
6) Sprint list + PATCH /api/mobile/sprints/{id}/status {status: planned|active|done}
7) Buat tiket → POST /api/mobile/tickets {project_id, title, module_name, priority, pic_ids, ...}
   helper modul → GET /api/mobile/tickets/modules?project_id=
8) Notifikasi → GET /api/mobile/notifications , unread-count, POST /read

Hormati capabilities dari workspace. UI Bahasa Indonesia. Handle 401 refresh.
```
