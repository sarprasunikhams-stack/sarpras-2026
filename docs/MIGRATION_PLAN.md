# MIGRATION PLAN & BASELINE BACKUP PLAN (M0–M6) — TAHAP 0

Tanggal Penyusunan: 14 Desember 2026  
Prinsip Wajib:
- **Seluruh file migration SQL harus versioned, idempoten bila memungkinkan, dilengkapi precondition, postcondition, dan langkah rollback / forward-fix.**
- **Dilarang menjalankan SQL di produksi, menghapus Firebase project/data, mereset database, atau deploy produksi tanpa persetujuan eksplisit pemilik proyek.**

---

## 1. Baseline Backup Plan (Wajib Selesai di Gerbang M0 Sebelum M1)

Sebelum menyentuh schema atau data di lingkungan staging/produksi mana pun, pemilik proyek / operator wajib mengambil cadangan terverifikasi berikut (jangan pernah mengekspor atau menampilkan nilai secret mentah di log/UI):

### Checklist Sumber Data yang Wajib Dicadangkan
1. **Firebase Auth (`projectId`: `aisarprasunikhams`, atau sesuai `firebase-applet-config.json`):**
   - Ekspor daftar akun (`uid`, `email`, `emailVerified`, `providerData`, `disabled`, metadata pembuatan/login) untuk pencocokan UID ke Supabase Auth.
2. **Firebase Firestore (Seluruh 15 Koleksi Resmi di `firebase-blueprint.json`):**
   - `/users`, `/assets`, `/asset_items`, `/borrow_requests`, `/borrow_transactions`, `/rooms`, `/room_bookings`, `/room_slots_locks`, `/damage_reports`, `/qr_tickets`, `/channel_links`, `/notifications`, `/audit_logs`, `/procurement_requests`, `/settings`.
   - Catat **jumlah dokumen per koleksi** dan hitung **SHA-256 checksum** file hasil ekspor.
3. **Store Auth Kampus Lokal (Jika Ada di Host Operasional):**
   - File `server/data/campusAuthStore.json` (berisi `usersByUid`, `passwordHash`, `tokenVersion`). *Catatan: jangan pernah mencetak isi `passwordHash` ke log.*
4. **Database Supabase Eksisting (Staging/Produksi):**
   - `pg_dump` schema-only + data-only (`public` & daftar pengguna `auth.users` jika ada), daftar seluruh policy RLS, `GRANT`, index, FK, trigger, dan fungsi aktual.
   - Catat baseline `COUNT(*)` seluruh tabel aktual di Supabase.
5. **Supabase Storage Eksisting:**
   - Unduh/salin seluruh objek pada bucket `sarpras-exports` beserta manifest path & checksum SHA-256.
6. **Inventaris Nama Secret & Environment Variable (Tanpa Nilai):**
   - Pastikan pemilik proyek mengamankan nilai di Secret Manager untuk: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `GROQ_API_KEY`, `CUSTOM_AI_BASE_URL`, `CUSTOM_AI_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `CHANNEL_HASH_SALT`, `CAMPUS_AUTH_SECRET`, `SUPER_ADMIN_BOOTSTRAP_PASSCODE`.

---

## 2. Rencana Migrasi Bertahap (M0 – M6)

### Fase M0 — Discovery, Audit Aktual & Backup (Tahap 0 — Saat Ini)
- **Target Migration:** Belum ada perubahan DB/kode.
- **Precondition:** Akses ke repositori source code.
- **Pekerjaan:** Audit statis source code, inventarisasi fitur/endpoint/role, pemetaan data, inspeksi schema & row count Supabase aktual (begitu kredensial staging/dev diberikan), serta eksekusi Baseline Backup Plan.
- **Postcondition / Gerbang Lanjut:** 5 dokumen discovery disetujui + backup dapat dibaca & terverifikasi + schema Supabase aktual terdokumentasi.

---

### Fase M1 — Identitas Kanonis Supabase Auth, Profil & Bootstrap Aman (Tahap 1)
- **Target File Migration:** `supabase/migrations/0001_auth_identity_mapping.sql`
- **Precondition:** Backup M0 terverifikasi; proyek Supabase staging siap; daftar akun Firebase Auth & `campusAuthStore` tersedia untuk pemetaan.
- **Isi Migration:**
  - Tambah/sesuaikan `public.users`: `id uuid` (terhubung ke `auth.users(id)`), pertahankan kolom transisi `legacy_firebase_uid text unique`, tambah `token_version integer not null default 1`, `is_active boolean not null default true`, `mfa_enrolled boolean not null default false`, `last_login_at timestamptz`.
  - Buat tabel server-only `public.auth_campus_credentials` (jika password hash kampus disimpan terkontrol di server/migrasi ke Supabase Auth) dan `public.auth_password_reset_tokens` (`token_hash`, `user_id`, `expires_at`, `used_at`, `created_by`).
  - Helper SQL `security definer` (`public.current_app_user_id()`, `public.current_app_role()`, `public.is_active_app_user()`) untuk lookup role & status dari `public.users` (bukan dari klaim yang bisa dimanipulasi user).
- **Postcondition / Gerbang:** Login Google (Supabase Auth), login ID Kampus (`NIM`/`NIDN`/`NIY`), reset password, dan bootstrap Super Admin server-side teruji tanpa ambigu UID.
- **Rollback / Forward-Fix:**
  - *Rollback:* Pertahankan kolom `uid text` / adaptor lookup `legacy_firebase_uid` selama cutover sehingga fallback auth sementara tetap bisa membaca profil.
  - *Forward-Fix:* Jika ada email duplikat atau akun tanpa `auth.users`, jalankan script rekonsiliasi `user_mapping_review` sebelum mengetatkan constraint `NOT NULL`.

---

### Fase M2 — RLS Ketat, Least-Privilege GRANTs, Storage & Audit Append-Only (Tahap 1 & 2)
- **Target File Migration:** `supabase/migrations/0002_rls_grants_storage_audit.sql`
- **Precondition:** M1 selesai dan minimal 2 akun uji per role (`MAHASISWA`, `PETUGAS_SARPRAS`, `ADMIN_SARPRAS`, `PIMPINAN`, `SUPER_ADMIN`) sudah terpetakan ke `auth.users.id`.
- **Isi Migration:**
  - **Hapus seluruh policy permisif `sarpras_client_rw_*` (`USING(true) / WITH CHECK(true)`).**
  - `REVOKE ALL` pada `anon` dan `authenticated` untuk tabel privat; berikan `GRANT` eksplisit minimal sesuai kebutuhan.
  - Terapkan RLS spesifik per tabel & operasi (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) sesuai Matriks RBAC Final.
  - Tegakkan `public.audit_logs` bersifat **append-only** (tolak `UPDATE`/`DELETE` via RLS dan trigger `prevent_audit_mutation()`), tambah `request_id` & `changes_safe`.
  - Perketat policy `storage.objects` pada bucket `sarpras-exports`: hilangkan akses `anon`, pisahkan prefix folder (`reports/`, `backups/`, `damage-evidence/`, `knowledge/`), validasi pemilik/role, dan gunakan **signed URL berumur pendek** dari backend.
- **Postcondition / Gerbang:** Uji RLS positif & negatif untuk seluruh role + uji silang IDOR (`User A` vs `User B`) + uji akses Storage `anon` ditolak — **lulus 100% pada Supabase nyata**.
- **Rollback / Forward-Fix:**
  - *Forward-Fix (lebih disarankan daripada membuka `USING(true)`):* Jika suatu workflow sah terblokir oleh policy baru, perbaiki ekspresi RLS spesifik untuk operasi/kolom tersebut pada file `0002b_...sql` tanpa pernah membuka akses global `anon`.

---

### Fase M3 — Integritas Relasional & Konkurensi Modul Operasional (Tahap 3)
- **Target File Migration:** `supabase/migrations/0003_domain_integrity_and_rpc.sql`
- **Precondition:** Hasil query deteksi duplikasi & orphan data bersih; cutover jalur baca/tulis utama ke backend Supabase aktif (M2 lulus).
- **Isi Migration:**
  - **Inventaris:** `UNIQUE` pada `assets.asset_code`, `asset_items.item_code`, `asset_items.serial_number`, `rooms.room_code`; `FK asset_items.asset_id -> assets.id ON DELETE RESTRICT`; `CHECK` konsistensi qty; tabel `asset_movements` & `asset_stock_opnames`; trigger proteksi delete aset yang masih memiliki transaksi aktif.
  - **Peminjaman & QR:** Buat `public.borrow_transactions` & `public.qr_tickets` (`token_hash UNIQUE`, `expires_at`, `used_at`, `revoked_at`, tanpa plaintext token); fungsi RPC/transaksi PostgreSQL `fn_borrow_decide`, `fn_borrow_handover`, `fn_borrow_return` dengan row lock `SELECT ... FOR UPDATE` mencegah stok minus saat 2 peminjam berebut unit terakhir.
  - **Booking Ruangan:** Tambah kolom `start_ts`, `end_ts` (`timestamptz` zona `Asia/Jakarta`), `hold_expires_at`, `EXCLUDE USING gist` / unique slot lock aktif agar dua permintaan bersamaan ditolak atomik di database; pelepasan lock otomatis saat cancel/reject/expired.
  - **Kerusakan & Pengadaan:** Relasi aset/ruangan + tabel `damage_report_events` (histori status, biaya, bukti sebelum/sesudah, SLA); tabel `procurement_revisions` + pencegahan duplikasi realisasi aset.
- **Postcondition / Gerbang:** Uji konkurensi nyata (2 request paralel stok terakhir & 2 request paralel booking slot sama) membuktikan hanya 1 sukses & 0 stok/jadwal ganda.
- **Rollback / Forward-Fix:**
  - *Rollback:* Fungsi RPC dibungkus per-transaksi otomatis rollback saat error; constraint/index baru dapat di-drop/sesuaikan lewat script kompensasi terpisah bila ditemukan anomali data lama yang belum dibersihkan.

---

### Fase M4 — Platform AI Multi-Provider, Usage & RAG `pgvector` (Tahap 4)
- **Target File Migration:** `supabase/migrations/0004_ai_providers_usage_and_rag.sql`
- **Precondition:** M2/M3 lulus; ekstensi `vector` dicek ketersediaannya di instance Supabase (`create extension if not exists vector`).
- **Isi Migration:**
  - Buat `public.ai_provider_configs` (simpan provider aktif, fallback provider, parameter, timeout, token limit, capability flags, nama env var — **tanpa API key**) & `public.ai_usage_logs` (provider, model, latency_ms, token usage, status, error_code, estimated_cost).
  - Perluas `ai_knowledge_documents` (owner, version, publish_status, effective_date, `allowed_roles text[]`) & `ai_knowledge_chunks` (kolom `embedding vector(...)`, index HNSW/GIN + function `match_ai_knowledge_chunks` yang memfilter `allowed_roles` & `publish_status = 'PUBLISHED'`).
  - Perketat RLS `ai_conversation_logs` & `ai_feedback` (isolasi per `user_uid`, retensi, ekspor aman) dan hapus seluruh jalur fallback `INITIAL_*` dari `server.ts`.
- **Postcondition / Gerbang:** Test koneksi nyata per provider terkonfigurasi lulus; fallback hanya aktif pada error transien; query AI mengambil data live Supabase sesuai role + sitasi RAG akurat + penolakan jika dokumen tidak cukup.
- **Rollback / Forward-Fix:**
  - *Forward-Fix:* Jika `vector` extension belum aktif di project target, migration menyediakan mode hybrid full-text (`tsvector` + GIN) sebagai jalur transisi aman hingga `pgvector` diaktifkan.

---

### Fase M5 — Persistensi Telegram / WhatsApp, Outbox Queue & Delivery Logs (Tahap 5)
- **Target File Migration:** `supabase/migrations/0005_messaging_persistence_and_queue.sql`
- **Precondition:** M1–M2 lulus; `CHANNEL_HASH_SALT` & secret enkripsi penerima server terkonfigurasi di environment server.
- **Isi Migration:**
  - Buat `public.channel_links` (`user_id FK`, `channel`, `external_id_hash UNIQUE`, `recipient_ciphertext`, `status`, `verified_at`, `revoked_at`).
  - Buat `public.channel_otp_challenges` (`user_id`, `channel`, `otp_hash`, `expires_at`, `attempts`, `max_attempts`, `consumed_at`).
  - Buat `public.webhook_processed_events` (`event_key PK`, `channel`, `expires_at`), `public.rate_limit_buckets`, `public.notification_queue` (status `QUEUED`/`PROCESSING`/`SENT`/`DEAD_LETTER`, `idempotency_key UNIQUE`, `attempts`, `next_retry_at`, `last_error`), dan `public.notification_delivery_logs`.
  - Perbaiki `/api/notifications/dispatch` agar me-resolve penerima terverifikasi dari `channel_links` dan memasukkan job ke `notification_queue`.
- **Postcondition / Gerbang:** State tahan restart & multi-instance; brute-force OTP & replay webhook ditolak; notifikasi dikirim ke penerima terverifikasi tanpa duplikasi.
- **Rollback / Forward-Fix:**
  - *Forward-Fix:* Jika worker antrean gagal kirim, pesan tetap berada di `notification_queue` / `DEAD_LETTER` dan dapat di-replay aman lewat `idempotency_key`.

---

### Fase M6 — Audit Checksum, Backup Manifest, Restore Drill & Decommission Firebase (Tahap 6)
- **Target File Migration:** `supabase/migrations/0006_backup_restore_and_decommission_cleanup.sql`
- **Precondition:** Seluruh gate M1–M5 lulus; 0 pemakaian runtime Firebase/Firestore di codebase (`grep` bersih).
- **Isi Migration & Aktivitas:**
  - Tambah metadata status komponen backup (`db_ok`, `storage_ok`, `checksum_verified`, `restore_verified_at`, `restore_target_env`) pada `backup_exports`.
  - Rekonsiliasi final row count & checksum antara data historis Firebase vs PostgreSQL.
  - Uji restore penuh ke environment staging terisolasi & verifikasi row count/relasi/file.
  - Hapus caller Firebase (`src/firebase.ts`, `src/services/firestoreService.ts`, `server/firebaseRbac.ts`, dependency `firebase`/`firebase-admin` dari `package.json`) **hanya setelah parity check & persetujuan pemilik proyek**.
- **Postcondition / Gerbang:** `RELEASE_CHECKLIST.md` & `DEPLOYMENT_RUNBOOK.md` selesai; seluruh test QA/security/regression lulus; **persetujuan eksplisit pemilik proyek sebelum production cutover.**
