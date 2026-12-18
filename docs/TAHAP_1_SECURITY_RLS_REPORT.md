# TAHAP 1 — DESIGN, IDENTITY, RBAC & RLS SECURITY REPORT

Tanggal: 14 Desember 2026  
Status Tahap: **Implementasi Sumber & Migration Selesai + Teruji di Level Unit / HTTP Mock** *(Eksekusi ke database Supabase staging/produksi belum dijalankan — menunggu kredensial & persetujuan operator).*

---

## 1. Model Identitas Kanonis & Bootstrap Super Admin

- **Identitas Autentikasi Kanonis**: `auth.users.id` (UUID Supabase Auth) terhubung ke `public.users.auth_user_id uuid UNIQUE REFERENCES auth.users(id)`.
- **Kompatibilitas Transisi**: Kolom `public.users.uid (text PK)` dan `public.users.legacy_firebase_uid (text UNIQUE)` tetap dipertahankan hingga cutover Tahap 2 selesai dan rekonsiliasi 100% cocok.
- **Pemisahan Client Supabase Server (`server/supabase.ts`)**:
  - `createSupabasePublicClient()`: Anon key saja (tunduk pada RLS).
  - `createSupabaseUserClient(jwt)`: Anon key + `Authorization: Bearer <jwt>` pengguna (tunduk pada RLS user).
  - `createSupabaseServiceClient()` / `createSupabaseAdminClient()`: Wajib `SUPABASE_SERVICE_ROLE_KEY`; **menolak fallback ke anon key** jika service role belum diset.
- **Bootstrap Super Admin Server-Side (`server/supabaseAuth.ts` & `POST /api/auth/supabase/bootstrap-profile`)**:
  - Menghapus elevasi role otomatis di browser (`ensureSupabaseUserProfile` tidak lagi menetapkan `SUPER_ADMIN` atau `ACTIVE` berdasarkan email).
  - Bootstrap hanya terjadi di backend melalui JWT Supabase terverifikasi (`email_verified = true`), cek keunikan `role = 'SUPER_ADMIN'`, verifikasi `SUPER_ADMIN_BOOTSTRAP_PASSCODE` bila dikonfigurasi, serta dukungan cek klaim `aal = 'aal2'` (MFA).
  - Pengguna baru selain bootstrap otomatis mendapat `role = 'MAHASISWA'` dan `account_status = 'PENDING_ACTIVATION'`.
- **Pencabutan Sesi (`POST /api/auth/session/revoke`)**:
  - Menaikkan `token_version` di `public.users` & `auth_campus_credentials` serta memanggil `supabase.auth.admin.signOut(authUserId, 'global')`.
  - Pengguna non-admin diblokir (HTTP `403`) saat mencoba mencabut sesi akun pengguna lain.

---

## 2. Matriks RBAC Final & Kebijakan RLS Per Tabel (`0002_rls_grants_storage_audit.sql`)

Fungsi helper `SECURITY DEFINER` (`SET search_path = public, auth`) membaca langsung ke `public.users` via `auth.uid()` sehingga klaim browser/user metadata tidak pernah dipercaya untuk otorisasi:
- `app_current_user_uid()`, `app_current_user_role()`, `app_is_active_user()`, `app_is_petugas()`, `app_is_admin()`, `app_is_leader()`, `app_is_super_admin()`.

| Tabel | `anon` | `MAHASISWA / DOSEN / STAF` (`ACTIVE`) | `PETUGAS_SARPRAS` | `ADMIN_SARPRAS` | `PIMPINAN` | `SUPER_ADMIN` |
|---|---|---|---|---|---|---|
| `users` | Denied | `SELECT` & `UPDATE` profil non-sensitif milik sendiri | `SELECT` direktori; `UPDATE` diri sendiri | `SELECT`/`UPDATE`/`DELETE` non-SuperAdmin; tidak boleh ubah `role` | `SELECT` direktori | Penuh (diaudit) |
| `assets`, `asset_items` | Denied | `SELECT` | `SELECT`, `UPDATE` kondisi/status | Full CRUD | `SELECT` | Full CRUD |
| `rooms` | Denied | `SELECT` | `SELECT` | Full CRUD | `SELECT` | Full CRUD |
| `borrow_requests` | Denied | `SELECT`/`INSERT`/`UPDATE (PENDING)` milik sendiri | `SELECT`, `UPDATE` (handover/return) | `SELECT`, `UPDATE`, `DELETE` | `SELECT` | Full CRUD |
| `room_bookings` | Denied | `SELECT`/`INSERT`/`UPDATE (PENDING)` milik sendiri | `SELECT` | `SELECT`, `UPDATE`, `DELETE` | `SELECT` | Full CRUD |
| `room_slots_locks` | Denied | `SELECT` | `SELECT` | Full CRUD | `SELECT` | Full CRUD |
| `damage_reports` | Denied | `SELECT`/`INSERT`/`UPDATE (OPEN)` milik sendiri | `SELECT`, `UPDATE` progres | `SELECT`, `UPDATE`, `DELETE` | `SELECT` | Full CRUD |
| `procurement_requests` | Denied | `SELECT`/`INSERT`/`UPDATE (PENDING)` milik sendiri | Denied lintas user | `SELECT`, `UPDATE`, `DELETE` | `SELECT`, `UPDATE` (ACC), `DELETE` | Full CRUD |
| `audit_logs` | Denied | `INSERT` log aksi sendiri (`UPDATE`/`DELETE` diblokir trigger + RLS) | `INSERT` aksi sendiri | `SELECT` + `INSERT` (**append-only**) | `SELECT` | `SELECT` + `INSERT` (**append-only**) |
| `settings` | Denied | `SELECT` | `SELECT` | `SELECT` | `SELECT` | Full CRUD |
| `backup_exports` | Denied | Denied | Denied | `SELECT`, `INSERT` | `SELECT` | Full CRUD |
| `ai_knowledge_documents`, `ai_knowledge_chunks` | Denied | `SELECT` (`is_active = true`) | `SELECT` (`is_active = true`) | Full CRUD | `SELECT` (`is_active = true`) | Full CRUD |
| `ai_conversation_logs`, `ai_feedback` | Denied | `SELECT`/`INSERT`/`DELETE` milik sendiri | `SELECT`/`INSERT`/`DELETE` milik sendiri | Milik sendiri saja | Milik sendiri saja | `SELECT` & `DELETE` (audit/retensi) |
| `auth_campus_credentials`, `auth_password_reset_tokens` | Denied | Denied (Default-Deny) | Denied (Default-Deny) | Denied (Default-Deny) | Denied (Default-Deny) | Server `service_role` only |

---

## 3. Keamanan Storage Private (`sarpras-exports`)

- Bucket `sarpras-exports` tetap `public = false` dengan limit 10 MB dan MIME allowlist (`application/json`, `text/csv`, `text/plain`, `application/pdf`, `image/jpeg`, `image/png`, `image/webp`).
- Seluruh policy `anon` (`sarpras_exports_bucket_*`) dihapus dan diganti policy `TO authenticated` berbasis prefix:
  - `damage-evidence/<uid>/*`: dibaca/diunggah pemilik akun atau `PETUGAS_SARPRAS`/`ADMIN_SARPRAS`.
  - `reports/*`: `PETUGAS_SARPRAS` (`SELECT`) & `ADMIN_SARPRAS`/`SUPER_ADMIN` (`SELECT`/`INSERT`).
  - `backups/*`, `imports/*`, `knowledge/*`: `ADMIN_SARPRAS`/`SUPER_ADMIN` saja.
- Pengunduhan melalui `POST /api/storage/signed-url` menggunakan **signed URL berumur pendek** (`60–900` detik, default `300` detik) dengan validasi traversal & RBAC kepemilikan.
