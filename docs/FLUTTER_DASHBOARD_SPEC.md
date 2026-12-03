# Spek Flutter Android — Dashboard (JWT)

> **Prasyarat:** Auth fase 1 selesai (`docs/FLUTTER_AUTH_SPEC.md`). Semua endpoint di dokumen ini **wajib** `Authorization: Bearer <access_token>`.
>
> **Scope:** Tampilkan data dashboard PMS di layar Home mobile.
> **Out of scope:** edit project/task, tickets CRUD, push notification, Early Warning kontrak manage.

---

## 1. Keamanan (wajib)

| Aturan | Detail |
|--------|--------|
| Auth | Hanya JWT mobile. Session cookie web **ditolak**. |
| Header | `Authorization: Bearer <access_token>` |
| Mobile API | Harus aktif di menu API Management |
| Permission | User harus punya `dashboard.view` |
| Tanpa token / token invalid | `401` |
| Permission kurang | `403 Permission dashboard.view required` |
| Mobile API off | `403 Mobile API dinonaktifkan oleh administrator` |

Prefix khusus mobile: `/api/mobile/dashboard/*`  
(Berbeda dari `/api/dashboard/*` web yang juga menerima session cookie.)

---

## 2. Endpoint

| Method | Path | Auth | Permission | Fungsi |
|--------|------|------|------------|--------|
| GET | `/api/mobile/dashboard/home` | Bearer | `dashboard.view` | Payload ringan Home (disarankan untuk layar utama) |
| GET | `/api/mobile/dashboard/summary` | Bearer | `dashboard.view` | Bootstrap penuh (home + kpi + charts + kanban + …) |
| GET | `/api/mobile/dashboard/workspace` | Bearer | `dashboard.view` | Opsi filter divisi |
| GET | `/api/mobile/dashboard/kpi` | Bearer | `dashboard.view` | KPI saja |

Query opsional semua endpoint di atas:

| Query | Tipe | Default | Arti |
|-------|------|---------|------|
| `division_id` | int | (workspace user) | Filter data ke divisi tertentu |

Contoh:

```http
GET /api/mobile/dashboard/home?division_id=2
Authorization: Bearer eyJ…
Accept: application/json
```

---

## 3. Response `GET /home` (utama)

```json
{
  "ok": true,
  "user": {
    "id": 1,
    "name": "Budi Santoso",
    "email": "user@banksumut.co.id",
    "role": "Member",
    "avatar_url": null,
    "must_change_password": false,
    "mfa_enabled": false
  },
  "workspace": {
    "label": "Divisi",
    "can_switch": true,
    "division_id": null,
    "current_name": "Semua Divisi",
    "divisions": [
      { "id": 1, "name": "Divisi TI", "code": "TI" }
    ]
  },
  "home": {
    "stats": {
      "total_projects": 12,
      "total_projects_growth": 8.5,
      "active_sprints": 3,
      "active_sprints_growth": 0,
      "total_tasks": 84,
      "total_tasks_growth": 4.2,
      "open_tickets": 5,
      "open_tickets_growth": -10.0,
      "avg_progress": 62.0,
      "avg_progress_growth": 0.0,
      "active_team": 18,
      "active_team_growth": 0.0
    },
    "task_status": {
      "todo": 20,
      "in_progress": 30,
      "review": 10,
      "done": 24,
      "total": 84
    },
    "ticket_priority": {},
    "progress_monthly": [
      { "label": "Jan", "value": 40.0 }
    ],
    "projects": [
      {
        "id": 1,
        "name": "Core Banking",
        "category": "Strategic",
        "progress": 72.0,
        "pic": "Budi",
        "pic_avatar": "https://…",
        "due_date": "2026-12-31",
        "health": "on_track",
        "health_label": "On track"
      }
    ],
    "activity": [
      {
        "actor_name": "Ani",
        "actor_avatar": "https://…",
        "action": "menugaskan tiket kepada Anda",
        "target": "Bug login",
        "created_at": "2026-12-03T10:00:00+00:00",
        "open_url": "/tickets/12"
      }
    ],
    "sprints": [
      {
        "id": 9,
        "name": "Sprint 14",
        "project_name": "Core Banking",
        "start_date": "2026-11-20",
        "end_date": "2026-12-04",
        "progress": 55.0,
        "task_count": 20,
        "done_count": 11
      }
    ],
    "deadlines": [
      {
        "id": 101,
        "title": "UAT Modul A",
        "due_date": "2026-12-05",
        "project_name": "Core Banking",
        "progress": 72.0
      }
    ]
  }
}
```

Catatan:

- Bentuk tepat field `workspace` mengikuti backend (`workspace_payload`); app harus toleran terhadap field tambahan.
- `growth` berupa persen float (bisa negatif).
- `health` contoh: `on_track`, `at_risk`, `overdue` (tampilkan `health_label` ke user).
- Data sudah **scoped** sesuai hak akses / divisi user (sama seperti dashboard web).

---

## 4. Response `GET /summary`

Sama seperti `/home`, plus blok tambahan (boleh di-parse bertahap / abaikan dulu):

| Key | Isi |
|-----|-----|
| `home` | Sama seperti `/home.home` |
| `kpi` | KPI klasik (total_projects, completed_tasks, …) |
| `progress` | List progress project |
| `kanban` | Board task ringkas |
| `timeline` | Item timeline |
| `analytics` | Series created/completed |
| `calendar` | Kalender ringan bulan ini |
| `team` | Ringkasan tim |
| `overdue` | Alert overdue |
| `sprints` | Overview sprint |
| `classifications` | Klasifikasi project |

**Rekomendasi Flutter fase dashboard:** panggil **`/home` dulu**. Pakai `/summary` hanya jika butuh chart/kanban tambahan.

---

## 5. Error

| Status | `detail` (contoh) | Aksi app |
|--------|-------------------|----------|
| 401 | `Bearer access token wajib…` / `Token kedaluwarsa` | Refresh token; gagal → Login |
| 403 | `Mobile API dinonaktifkan…` | Tampilkan pesan, jangan retry loop |
| 403 | `Permission dashboard.view required` | Tampilkan “Tidak ada akses dashboard” |
| 5xx / network | — | Retry / offline banner |

Interceptor auth dari spek fase 1 tetap berlaku (401 → refresh sekali → retry).

---

## 6. UI Flutter yang diharapkan

1. Setelah login sukses → navigasi ke **Home Dashboard**.
2. Pull-to-refresh memanggil ulang `/api/mobile/dashboard/home`.
3. Kartu statistik dari `home.stats` (minimal 4: projects, sprints, tasks, tickets).
4. List project dari `home.projects` (progress bar + health).
5. List aktivitas `home.activity`.
6. (Opsional) selector divisi dari `workspace.divisions` → kirim `division_id`.
7. Jika `403` permission → empty state akses.

Jangan hardcode angka; semua dari API.

---

## 7. Acceptance criteria

- [ ] Tanpa Bearer → `401` (bukan data publik)
- [ ] Bearer valid + `dashboard.view` → `200` + `home.stats`
- [ ] User tanpa `dashboard.view` → `403`
- [ ] Setelah access expired, interceptor refresh lalu `/home` sukses
- [ ] Ganti `division_id` mengubah data yang ditampilkan
- [ ] UI bahasa Indonesia

---

## 8. Prompt Cursor (fase dashboard)

```text
Lanjutkan app Flutter Bank Sumut PMS. Auth JWT sudah ada.

Tambah modul Dashboard Home yang memanggil API JWT-only:
- GET /api/mobile/dashboard/home?division_id= (opsional)
Header wajib: Authorization: Bearer <access_token>

Jangan pakai /api/dashboard/* web. Jangan andalkan cookie.

Tampilkan: kartu stats (projects, sprints, tasks, open tickets), list projects (progress + health), activity, sprints aktif, deadlines.
Handle 401 (refresh), 403 (tidak ada akses / API off).
Pull-to-refresh. Bahasa UI Indonesia.
```
