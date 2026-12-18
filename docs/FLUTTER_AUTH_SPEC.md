# Spek Flutter Android — Autentikasi JWT (Bank Sumut PMS)

> **Kontrak API resmi:** lihat **`docs/API.md`** (API Reference standar).
> Dokumen ini adalah catatan implementasi klien Flutter, bukan sumber kontrak HTTP.
>
> **Status backend:** `/api/mobile/auth/*` aktif. Endpoint Project Management mobile juga terdaftar.
>
> **Tujuan dokumen:** prompt/spek untuk Cursor AI agar generate aplikasi Flutter (Android) yang **hanya mengerjakan autentikasi** dulu terhadap backend Project Management System (PMS) ini.
>
> **Scope fase 1:** Login, simpan token, refresh otomatis, profil `/me`, logout.
> **Fase 2 (terpisah):** Dashboard — lihat `docs/FLUTTER_DASHBOARD_SPEC.md`.
> **Out of scope fase 1:** tickets CRUD, edit project/task, notifikasi push, MFA, captcha, registrasi user, lupa password.

---

## 1. Konteks produk

| Item | Nilai |
|------|--------|
| Backend | FastAPI PMS Bank Sumut (aplikasi web ini) |
| Klien | Flutter, target **Android** |
| Auth web | Session cookie (tidak dipakai Flutter) |
| Auth mobile | **JWT Bearer** via `/api/mobile/auth/*` |
| User source | User yang sudah ada di PMS (dibuat admin di web). App **tidak** create user. |

Setiap user yang login di Android mendapat pasangan token dinamis (`access_token` + `refresh_token`) dari backend. Token **tidak** di-hardcode di APK.

---

## 2. Base URL & environment

Konfigurasi di Flutter (flavor / `--dart-define`):

| Env | Contoh `BASE_URL` |
|-----|-------------------|
| Lokal (emulator → host) | `http://10.0.2.2:8891` |
| Lokal (device fisik) | `http://<IP-LAN-dev>:8891` |
| Staging/Produksi | `https://<APP_URL>` (HTTPS wajib) |

Aturan:

- Semua path relatif terhadap `BASE_URL` (tanpa slash dobel).
- Header default: `Content-Type: application/json`, `Accept: application/json`.
- **Jangan** kirim cookie session web. Auth hanya via `Authorization: Bearer <access_token>`.
- Mobile API bisa dinonaktifkan admin (`403` — tampilkan pesan ramah).

---

## 3. Endpoint autentikasi (kontrak wajib)

Prefix: `/api/mobile/auth`

| Method | Path | Auth | Fungsi |
|--------|------|------|--------|
| `POST` | `/api/mobile/auth/login` | Tidak | Email + password → tokens |
| `POST` | `/api/mobile/auth/refresh` | Tidak | Rotasi access + refresh |
| `POST` | `/api/mobile/auth/logout` | Opsional Bearer | Cabut refresh / semua sesi |
| `GET` | `/api/mobile/auth/me` | Bearer wajib | Profil user saat ini |

### 3.1 Login

`POST /api/mobile/auth/login`

**Request body (JSON):**

```json
{
  "email": "user@banksumut.co.id",
  "password": "rahasia",
  "device_label": "Flutter Android"
}
```

| Field | Tipe | Wajib | Batas | Catatan |
|-------|------|-------|-------|---------|
| `email` | string | ya | 3–180 | Dipakai sebagai username login |
| `password` | string | ya | 1–200 | Plain text di HTTPS/body JSON |
| `device_label` | string | tidak | max 160 | Default server `"Android"`; isi model/device, mis. `Pixel 8` / `Samsung SM-A546B` |

**Sukses `200`:**

```json
{
  "ok": true,
  "token_type": "Bearer",
  "access_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "refresh_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "expires_in": 1800,
  "user": {
    "id": 1,
    "name": "Budi Santoso",
    "email": "user@banksumut.co.id",
    "role": "Member",
    "avatar_url": null,
    "must_change_password": false,
    "mfa_enabled": false
  }
}
```

| Field | Arti |
|-------|------|
| `access_token` | JWT short-lived; dipakai di header Authorization |
| `refresh_token` | JWT long-lived; **hanya** untuk `/refresh` & logout; jangan dipakai sebagai Bearer API |
| `expires_in` | Umur access token dalam **detik** (contoh 1800 = 30 menit) |
| `user` | Snapshot profil; `mfa_enabled` informatif saja — **login mobile tidak meminta MFA** |
| `must_change_password` | Jika `true`, UI boleh tampilkan banner “ubah password di web” (fase 1: belum wajib flow ganti password) |

**Tanpa captcha. Tanpa MFA.** Lockout password web tetap berlaku.

### 3.2 Refresh (rotasi wajib)

`POST /api/mobile/auth/refresh`

```json
{
  "refresh_token": "<refresh_token_tersimpan>",
  "device_label": "Flutter Android"
}
```

**Sukses `200`:** bentuk sama dengan login (`access_token`, `refresh_token`, `expires_in`, `user`).

**Penting:** refresh **lama dicabut** setelah sukses. App **harus** menyimpan refresh token baru. Jangan reuse refresh lama.

### 3.3 Me (cek sesi)

`GET /api/mobile/auth/me`

Header:

```http
Authorization: Bearer <access_token>
```

**Sukses `200`:**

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
  }
}
```

### 3.4 Logout

`POST /api/mobile/auth/logout`

**Cabut satu device (cukup body, Bearer opsional):**

```json
{
  "refresh_token": "<refresh_token_tersimpan>"
}
```

**Cabut semua sesi mobile user** (wajib Bearer access):

```json
{
  "revoke_all": true
}
```

**Sukses `200`:** `{ "ok": true, "revoked": <number> }`

Setelah logout lokal: hapus semua token + user dari storage aman, kembali ke layar login.

---

## 4. Error HTTP yang harus di-handle

Error FastAPI biasanya: `{ "detail": "pesan string" }` (kadang `detail` array validasi).

| Status | Kapan | Aksi UI Flutter |
|--------|-------|-----------------|
| `401` | Email/password salah; token invalid/kedaluwarsa; refresh dicabut | Login: tampilkan `detail`. API: coba refresh sekali; jika gagal → clear session → Login |
| `403` | Mobile API nonaktif; akun nonaktif | Tampilkan `detail` (jangan loop refresh) |
| `422` | Validasi body | Tampilkan ringkas field error |
| `423` | Akun terkunci (terlalu banyak gagal) | Tampilkan `detail` (ada sisa menit) |
| `5xx` / network | Server/down/offline | Pesan “tidak dapat terhubung”, retry |

Contoh `detail` yang muncul di backend:

- `Email atau password salah`
- `Akun nonaktif. Hubungi administrator.`
- `Mobile API dinonaktifkan oleh administrator`
- `Token kedaluwarsa` / `Token tidak valid`
- `Refresh token sudah dicabut` / `Refresh token kedaluwarsa`
- `Authentication required`

---

## 5. Aturan pemakaian token

1. Setiap request API terautentikasi (termasuk `/me`):

   ```http
   Authorization: Bearer <access_token>
   ```

2. **Jangan** taruh JWT di query string, log, analytics, atau crash report.
3. Simpan `access_token`, `refresh_token`, `expires_at` (hitung dari `DateTime.now() + expires_in`), dan `user` di storage aman.
4. Android: **flutter_secure_storage** (EncryptedSharedPreferences / Keystore). Jangan `SharedPreferences` plain untuk token.
5. Access token default ~30 menit (bisa diubah admin). Refresh default ~30 hari.
6. Interceptor HTTP:
   - Jika response `401` pada request ber-Bearer → panggil `/refresh` **sekali** (mutex/lock agar tidak parallel refresh race) → ulang request asli dengan access baru.
   - Jika refresh gagal → logout lokal.
7. Opsional: refresh proaktif 60 detik sebelum `expires_at`.
8. `User-Agent` dikirim otomatis oleh client HTTP; backend menyimpan cuplikan untuk daftar sesi admin.

---

## 6. Arsitektur Flutter yang diharapkan (fase 1)

### 6.1 Package saran

- `dio` atau `http` (+ interceptor)
- `flutter_secure_storage`
- `flutter_riverpod` **atau** `bloc` (pilih satu; konsisten)
- `go_router` untuk navigasi auth gate
- `json_annotation` / freezed opsional untuk model

### 6.2 Layer

```
ui/ (screens, widgets)
  └─ state/ (AuthNotifier / AuthBloc)
       └─ domain/ (AuthRepository)
            └─ data/ (AuthApi, TokenStore, Dio client)
```

### 6.3 Layar minimal

1. **Splash / Bootstrap** — baca secure storage; jika ada refresh token → coba `/refresh` atau `/me`; sukses → Home auth; gagal → Login.
2. **Login** — email, password, tombol masuk, loading, error text.
3. **Home (placeholder autentikasi)** — tampilkan `user.name`, `email`, `role`; tombol Logout; teks “Modul bisnis belum diaktifkan (fase 1)”.
4. (Opsional) **Settings device label** — default dari `android.os.Build.model`.

### 6.4 Flow state

```
AppStart
  → hasTokens? 
      → GET /me (atau refresh dulu)
          → ok → Authenticated
          → 401 → POST /refresh → ok? Authenticated : Unauthenticated
  → no tokens → Unauthenticated (LoginPage)

Login submit → POST /login → save tokens → Authenticated
Logout → POST /logout {refresh_token} → clear → Unauthenticated
```

---

## 7. Model data Dart (referensi)

```dart
class AuthTokens {
  final String accessToken;
  final String refreshToken;
  final String tokenType; // "Bearer"
  final int expiresIn; // seconds
  final DateTime obtainedAt;
  DateTime get accessExpiresAt => obtainedAt.add(Duration(seconds: expiresIn));
}

class AuthUser {
  final int id;
  final String name;
  final String email;
  final String role;
  final String? avatarUrl;
  final bool mustChangePassword;
  final bool mfaEnabled;
}
```

Parse ketat dari JSON response login/refresh/me. Field tambahan di masa depan: ignore (forward compatible).

---

## 8. Keamanan & compliance

- Hanya HTTPS di production.
- Cleartext HTTP hanya untuk debug lokal (network security config / debug flavor).
- Tidak ada embed `SECRET_KEY` atau hardcode JWT di app.
- Logout wajib cabut refresh di server bila online; jika offline, tetap clear lokal.
- Satu app boleh punya banyak sesi device; admin bisa cabut dari menu **API Management** di web — app harus siap dapat `401` sewaktu-waktu.
- Jangan implement MFA / captcha di Flutter untuk endpoint mobile auth ini.

---

## 9. Acceptance criteria (Definition of Done fase 1)

- [ ] User PMS aktif bisa login dari Flutter dengan email/password.
- [ ] Token tersimpan aman; app kill & buka lagi tetap login (via refresh/me).
- [ ] Access kedaluwarsa → refresh otomatis tanpa user isi password lagi.
- [ ] Refresh dicabut admin / logout → kembali ke Login.
- [ ] `/me` menampilkan nama, email, role.
- [ ] Error 401/403/423 menampilkan pesan `detail` dari server.
- [ ] Tidak ada fitur tickets/projects di navigasi (placeholder OK).
- [ ] `BASE_URL` bisa diganti per flavor tanpa ubah logic auth.

---

## 10. Prompt siap tempel ke Cursor (ringkas)

Salin blok di bawah sebagai instruksi awal generate project:

```text
Buat aplikasi Flutter (Android) untuk Bank Sumut PMS — FASE 1 AUTH ONLY.

Backend base URL dikonfigurasi via dart-define (default lokal emulator http://10.0.2.2:8891).

Implementasikan autentikasi JWT terhadap endpoint:
- POST /api/mobile/auth/login  body: {email, password, device_label}
- POST /api/mobile/auth/refresh body: {refresh_token, device_label}
- POST /api/mobile/auth/logout body: {refresh_token} atau {revoke_all:true} + Bearer
- GET  /api/mobile/auth/me     header: Authorization: Bearer <access_token>

Response login/refresh:
{ok, token_type, access_token, refresh_token, expires_in, user:{id,name,email,role,avatar_url,must_change_password,mfa_enabled}}

Aturan:
- Tanpa captcha, tanpa MFA.
- Simpan token di flutter_secure_storage.
- Dio/http interceptor: on 401 → refresh sekali (mutex) → retry; refresh gagal → logout.
- Setelah refresh sukses, WAJIB simpan refresh_token baru (rotasi).
- Layar: Splash, Login, Home placeholder (profil + logout).
- Jangan buat modul tickets/projects dulu.
- Handle error detail string dari FastAPI (401/403/422/423).
- Bahasa UI Indonesia.
```

---

## 11. Catatan fase berikutnya (jangan dikerjakan sekarang)

Setelah auth stabil, spek terpisah akan menambah:

- Tickets / projects / tasks dengan header Bearer yang sama
- Notifikasi in-app
- Upload lampiran
- Deep link / push

Sampai spek itu ada, Flutter **hanya** auth + placeholder home.
