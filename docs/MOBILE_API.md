# Mobile Android API (JWT)

Web UI tetap memakai **session cookie**. Android / Flutter memakai **JWT Bearer**.

## Spek Flutter

| Fase | Dokumen |
|------|---------|
| 1 Auth | [`FLUTTER_AUTH_SPEC.md`](./FLUTTER_AUTH_SPEC.md) |
| 2 Dashboard | [`FLUTTER_DASHBOARD_SPEC.md`](./FLUTTER_DASHBOARD_SPEC.md) |
| 3 Bottom nav | [`FLUTTER_NAV_SPEC.md`](./FLUTTER_NAV_SPEC.md) |
| 4 Project→Task→Sprint + notifikasi | [`FLUTTER_WORKFLOW_SPEC.md`](./FLUTTER_WORKFLOW_SPEC.md) |

In-app: **API Management → Dokumentasi** (tombol salin spek).

## Ringkas workflow mobile

- **Tidak** create project dari mobile
- Lihat project → detail workspace → tasks & sprints
- Buat task, update status task, catatan task
- Buat tiket: `POST /api/mobile/tickets`
- Update status sprint
- Notifikasi: `/api/mobile/notifications`

Detail request/response: lihat `FLUTTER_WORKFLOW_SPEC.md`.
