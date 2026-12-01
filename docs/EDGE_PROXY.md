# Edge proxy isolation (PM vs MIS2)

Kedua app di VPS yang sama, di belakang `psr-waf`.

| Host | Backend |
|---|---|
| `mis2.banksumut.co.id` | `psr-viewer:8000` |
| `pm.banksumut.co.id` | `pm_app:8000` |

## Kenapa PM bisa “nyasar” ke MIS2 setelah deploy MIS2?

Deploy MIS2 menjalankan `git reset --hard` lalu recreate `psr-waf`
**tanpa** overlay PM (`deploy/deploy-prod.sh` hanya `-f docker-compose.edge.yml`).
Config default WAF hanya `server_name mis2.banksumut.co.id`, jadi request ke `pm.*`
jatuh ke default server (= MIS2 / `psr-viewer`).

Gejala di UI PM saat window itu: create/update project gagal dengan pesan MIS2
**`CSRF token tidak valid`** / **`CSRF token hilang`** — karena `POST /api/projects`
memang diproses aplikasi MIS2, bukan PM.

## Proteksi di VPS (sudah dipasang)

Lokasi di luar repo MIS2 (aman dari `git reset --hard`):

- `/opt/pm-edge/pm.conf.template`
- `/opt/pm-edge/docker-compose.edge.pm.yml`
- `/usr/local/sbin/ensure-pm-waf-proxy.sh`
- systemd timer `ensure-pm-waf-proxy.timer` (cek tiap ~60 detik, auto-repair)
- Git hooks MIS2 (`post-checkout` / `post-merge`) memanggil ensure segera setelah pull
- Ensure script juga mem-patch `deploy/deploy-prod.sh` agar COMPOSE selalu menyertakan
  `-f /opt/pm-edge/docker-compose.edge.pm.yml` (diulang tiap cycle, karena reset menghapus patch)

Manual repair:

```bash
sudo /usr/local/sbin/ensure-pm-waf-proxy.sh
curl -fsS https://pm.banksumut.co.id/api/health
# harus: {"status":"ok","service":"Project Management System"}
# bukan: {"ok":true,"app":"psr-viewer",...}
```

## PM `.env` produksi

```env
APP_URL=https://pm.banksumut.co.id
COOKIE_SECURE=true
```
