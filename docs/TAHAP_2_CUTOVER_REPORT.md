# TAHAP 2 — SUPABASE-ONLY BACKEND CUTOVER REPORT

Tanggal: 14 Desember 2026  
Referensi Spesifikasi: *Blueprint Perubahan & Penyempurnaan AI Assistant SARPRAS UNIKHAMS v1.0* (Tahap 2 — Supabase-Only Backend)  
Status Tahap: **Implementasi Source Code, Migration SQL, & Parity Test Selesai (41/41 Lulus pada Unit / Static / Mock-Supabase HTTP E2E)**. *Eksekusi SQL & pengujian terhadap database Supabase staging/produksi nyata belum dijalankan dan menunggu kredensial serta persetujuan eksplisit pemilik proyek.*

---

## A. File yang Diperiksa / Diubah

### 1. Migration SQL (Versioned)
- `supabase/migrations/0002b_persistent_auth_webhook_and_ops.sql` *(baru pada Tahap 2; melengkapi `0001_identity_and_rbac_prereqs.sql` dan `0002_rls_grants_storage_audit.sql` dari Tahap 1)*

### 2. Backend & Server Repository (`server/`, `server.ts`)
- `server/supabaseAuth.ts` — Verifikasi JWT Supabase Auth (`auth.users.id`), mapping profil `public.users`, pencabutan sesi, dan bootstrap Super Admin server-side.
- `server/campusAuthSupabaseRepo.ts` — Persistensi penuh kredensial Campus Auth (`sarp1.*`), reset code hash one-time use, rate-limit attempt counters, dan sinkronisasi profil pengguna ke Supabase.
- `server/campusAuth.ts` — Mendukung hidrasi dan persistensi snapshot asinkron melalui callback `onPersistSnapshot` & `onDeleteUserUid` serta `bindPasswordForAuthenticatedUser` (menghilangkan ketergantungan state JSON lokal).
- `server/webhookPersistence.ts` — Persistensi lintas-restart untuk `channel_links`, `channel_otp_challenges`, `channel_unlinked_attempts`, `webhook_processed_events`, `rate_limit_buckets`, dan `outbound_notifications`.
- `server/supabaseDataRepo.ts` — Repository transaksi domain & CRUD Supabase penuh (snapshot terisolasi peran, asset master & unit items, borrow requests, QR opaque ticket, handover/return, room bookings + 409 overlap check, damage reports, procurements + realization-to-asset, users demo/activate/role/delete, settings, audit logs, seed demo).
- `server.ts` — Endpoint HTTP penuh `/api/data/snapshot`, `/api/data/seed-demo`, `/api/ops/*` (`assets`, `rooms`, `borrow-requests`, `qr-tickets`, `bookings`, `damage-reports`, `procurements`, `users`, `settings`, `audit-logs`), serta integrasi hidrasi/persistensi Campus Auth & Webhook.

### 3. Frontend (`src/`)
- `src/services/sarprasBackendService.ts` — Client backend Supabase-only (Supabase Google OAuth session, Realtime listener, upload bukti kerusakan & ekspor laporan ke API/Storage, serta wrapper seluruh mutasi `/api/ops/*`).
- `src/components/Layout.tsx` — Menambahkan badge/mode `'SUPABASE'` (`Google Supabase`) tanpa mengubah UI, menu, atau tata letak lama.
- `src/App.tsx` — Melepas 100% pemakaian runtime Firebase Auth/Firestore (`onAuthStateChanged`, `onSnapshot`, `firestoreService`) pada gate login, listener snapshot, dan seluruh handler transaksi; mempertahankan 11 menu, 7 role, format CSV/PDF/QR, dan alur approval lama.

### 4. Pengujian (`tests/`)
- `tests/sarpras.test.ts` — Penyesuaian health mode (`supabase-transition`), mock tabel persisten sesuai schema `0002b`, dan penambahan 3 suite parity & static audit Tahap 2 (Tests 39, 40, 41).

### 5. File Legacy yang Sengaja Dipertahankan Dorman (Rollback Safety hingga Tahap 6)
- `src/firebase.ts`
- `src/services/firestoreService.ts`
- `server/firebaseRbac.ts`
- `firestore.rules`

---

## B. Temuan dan Alasan Teknis

1. **Percampuran Runtime Firebase vs Supabase**: Sebelum cutover, `src/App.tsx` masih memakai `onAuthStateChanged`, `onSnapshot`, dan `firestoreService` sementara endpoint backend juga memiliki jalur fallback mock/in-memory JSON & `Map`. Kondisi ini berisiko menimbulkan *split-brain data* dan hilangnya state autentikasi/OTP/idempotency saat server restart.
2. **Validasi Booking & Transaksi di Endpoint Backend**: Saat pengujian typecheck `server.ts`, ditemukan parameter `channelSource` pada `createBookingInSupabase` dan mapping field `requestedFacilities` / `AuditLogEntry['module']` yang perlu diketatkan agar konsisten antara validator HTTP dan repository Supabase.
3. **Format Tiket QR Terstandar**: Repository `approveBorrowInSupabase` menerbitkan objek `QrTicket` dengan token acak opaque (`tokenPreview` + `tokenHash` SHA-256) tanpa menanam payload `SARPRAS|...` berformat plaintext data pribadi.
4. **Isolasi Data Dummy Produksi**: `POST /api/data/seed-demo` dan tombol `enterLocalPreview` di UI berpotensi menyuntikkan data dummy jika tidak dibatasi oleh `NODE_ENV !== 'production'` dan build production guard.

---

## C. Perubahan yang Dilakukan

1. **Cutover Penuh Frontend ke Supabase (`src/App.tsx`, `src/services/sarprasBackendService.ts`, `src/components/Layout.tsx`)**:
   - Mengganti seluruh handler operasional (`borrow-requests`, `bookings`, `rooms`, `assets`, `damage-reports`, `procurements`, `users`, `import CSV`, `bot simulator`, `reports/audit`) dari `firestoreService` / browser-write ke `sarprasBackendService` (Backend API `/api/*` + Supabase Auth/Realtime).
   - Memblokir akses `localPreviewMode` pada build produksi (`!IS_PROD_BUILD`).
   - Memverifikasi lewat audit statis bahwa **0** file runtime di `src/App.tsx`, `src/components/*`, `src/services/sarprasBackendService.ts`, `server/*`, maupun `server.ts` mengimpor modul `firebase/*`, `firestoreService`, atau `firebaseRbac`.
2. **Persistensi Auth Kampus & Webhook (`server/campusAuthSupabaseRepo.ts`, `server/webhookPersistence.ts`)**:
   - Memindahkan penyimpanan kredensial `sarp1.*`, reset token hash, percobaan login gagal, channel link terverifikasi, OTP challenge hash, processed event IDs, rate limit buckets, dan outbound notification queue dari JSON/Map memori ke tabel Supabase melalui `service_role`.
3. **Repository & Endpoint Domain Supabase (`server/supabaseDataRepo.ts`, `server.ts`)**:
   - Menyatukan seluruh operasi domain di `/api/data/snapshot` (disaring sesuai role di backend) dan `/api/ops/*` dengan penegakan RBAC server-side, penolakan aksi tulis yang dipicu AI (`rejectAiTriggeredAction`), status HTTP `409` untuk konflik jadwal booking, validasi union `AuditLogEntry['module']`, serta pemblokiran `/api/data/seed-demo` dengan HTTP `403` ketika `NODE_ENV === 'production'`.
4. **Parity & Security Test Suite (`tests/sarpras.test.ts`)**:
   - **Test 39**: Audit statis zero runtime Firebase/Firestore/firebaseRbac imports.
   - **Test 40**: Persistensi lintas instance baru untuk `campusAuthSupabaseRepo` dan `webhookPersistence`.
   - **Test 41**: E2E HTTP parity untuk Supabase JWT & Campus Token `sarp1.*`, blokir `seed-demo` di `NODE_ENV=production`, isolasi privasi snapshot antar mahasiswa, alur penuh Borrow -> ACC -> Opaque QR Ticket (plus uji negatif IDOR `403`) -> Handover -> Return, Room Booking -> ACC -> Overlap `409` -> Cancel -> Slot lepas, Asset & Damage CRUD, Procurement -> ACC -> Realisasi menjadi aset baru, serta dispatch notifikasi hanya untuk `channel_links` terverifikasi.

---

## D. Migration SQL dan Dampaknya

- **File**: `supabase/migrations/0002b_persistent_auth_webhook_and_ops.sql` *(belum dieksekusi ke database produksi/staging remote)*.
- **Isi Migration**:
  - Menambah / melengkapi tabel operasional & persistensi server: `borrow_transactions`, `qr_tickets`, `procurement_requests`, `room_slots_locks`, `auth_campus_credentials`, `auth_password_reset_tokens`, `channel_links`, `channel_otp_challenges`, `channel_unlinked_attempts`, `webhook_processed_events`, `rate_limit_buckets`, dan `outbound_notifications`.
  - Menerapkan RLS ketat berbasis role (`zero USING(true)`, `zero anon access`) dan membatasi tabel sensitif (`auth_campus_credentials`, `auth_password_reset_tokens`, `channel_otp_challenges`, `rate_limit_buckets`, `webhook_processed_events`) hanya untuk `service_role` backend.
- **Dampak**: Memastikan restart server atau multi-instance tidak menghilangkan sesi `sarp1.*`, OTP linking, idempotency webhook, maupun status transaksi; menjaga tabel kredensial & OTP tidak pernah terbaca oleh browser/klien.

---

## E. Test yang Dijalankan Beserta Hasil Aktual

Sesuai aturan pelaporan Blueprint, hasil berikut memisahkan antara **verifikasi lokal/statis/unit/HTTP mock** dengan **verifikasi Supabase staging/produksi nyata**.

### 1. Verifikasi Lokal, Typecheck, Build, & Mock-Supabase HTTP E2E (Sudah Dijalankan Setelah Edit Terakhir)

| Pemeriksaan | Command | Hasil Aktual |
|---|---|---|
| Build Frontend (`vite build`) | `compile_applet` (`npm run build`) | **LULUS** — `Build succeeded - the applet is compiled` |
| TypeScript Check | `lint_applet` (`tsc --noEmit`) | **LULUS** — `Linting completed successfully` (`$ tsc --noEmit`, 0 error) |
| Full Automated Test Suite | `npx tsx --test tests/sarpras.test.ts` | **LULUS 41 / 41** (`# tests 41, # suites 0, # pass 41, # fail 0, duration_ms 6544.824156`) termasuk Tests 39, 40, dan 41 |
| Static Runtime Firebase Audit | `grep -rnE 'import .*firebase\|firestoreService\|firebaseRbac\|onAuthStateChanged\|onSnapshot\(' src/ server/ server.ts` | **LULUS** — Hanya muncul di file legacy dorman `src/firebase.ts` dan `src/services/firestoreService.ts` (0 pemanggil aktif di `App.tsx`, `components/`, `services/sarprasBackendService.ts`, `server/`, `server.ts`) |

### 2. Verifikasi Staging / Production Supabase Nyata (Belum Dijalankan)

- **Status**: **BELUM DIEKSEKUSI** (sandbox environment tidak memiliki `SUPABASE_URL`, `SUPABASE_ANON_KEY`, maupun `SUPABASE_SERVICE_ROLE_KEY`).
- **Daftar Verifikasi yang Menunggu Staging/Kredensial**:
  1. Eksekusi versioned SQL migrations (`0001`, `0002`, `0002b`) pada project Supabase staging.
  2. Uji RLS & Storage signed URL lintas role pada instance PostgreSQL/Supabase Auth nyata.
  3. Rekonsiliasi jumlah baris (*row count*) & checksum data antara export/backup sumber dan target Supabase sebelum cutover produksi.

---

## F. Risiko Tersisa

1. **Belum Teruji terhadap PostgreSQL Supabase Nyata**: Seluruh repository backend Tahap 2 sudah lolos kompilasi, typecheck, dan E2E HTTP dengan stateful in-memory `SupabaseClient`, namun query SQL/RLS aktual belum dieksekusi ke project Supabase remote karena ketiadaan kredensial staging.
2. **Helper Manual Konfigurasi Supabase di UI Laporan (`src/components/ReportsAuditView.tsx` & `src/services/supabaseService.ts`)**: Komponen laporan/ekspor masih mempertahankan helper konfigurasi Supabase manual dari tahap awal; tetap berfungsi normal, dan konsolidasi checksum/restore drill penuh dijadwalkan pada **Tahap 3 & Tahap 6**.
3. **Concurrency Lock Database-Level & Durable Worker**: Pencegahan *race condition* stok terakhir secara paralel melalui SQL `SELECT ... FOR UPDATE` / PostgreSQL exclusion constraint (`bookings`) dan worker queue retry/dead-letter penuh merupakan cakupan utama **Tahap 3 (Integritas Modul)** dan **Tahap 5 (Messaging)**.

---

## G. Langkah Rollback / Forward-Fix

1. **Rollback Cepat Sebelum Penghapusan File Legacy (Tahap 6)**:
   - File legacy (`src/firebase.ts`, `src/services/firestoreService.ts`, `server/firebaseRbac.ts`, `firestore.rules`) sengaja **tidak dihapus** pada Tahap 2. Jika ditemukan regresi kritis saat uji staging, jalur rollback dapat dilakukan dengan memulihkan adapter pemanggil tanpa kehilangan skema/data lama.
2. **Rollback / Forward-Fix Database (`0002b`)**:
   - Karena `0002b_persistent_auth_webhook_and_ops.sql` bersifat aditif (*create table if not exists* & policy baru tanpa menghapus tabel operasional inti), perbaikan bug cukup memakai **forward-fix migration** (`0003_*`) atau drop spesifik objek baru `0002b` di staging bila diperlukan.

---

## H. Keputusan / Approval yang Masih Dibutuhkan

1. **Persetujuan Lanjut ke Tahap 3 (Integritas Modul)**: Penguatan invariant transaksi langsung di PostgreSQL/backend (`assets`/`asset_items` FK & unique code + mutasi/opname, lock stok peminjaman & one-time QR token replay/expiry hardening, validasi tanggal/zona `Asia/Jakarta` & anti-overlap concurrency booking, histori kerusakan & realisasi RAB pengadaan tanpa pencatatan ganda, serta audit/backup checksum).
2. *(Opsional / Paralel saat Kredensial Siap)* **Persetujuan & Kredensial Supabase Staging**: Jika pemilik proyek ingin menguji `0001`, `0002`, dan `0002b` langsung pada database staging nyata sebelum lanjut atau bersamaan dengan Tahap 3.
