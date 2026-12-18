# DEPLOYMENT & BACKUP/RESTORE RUNBOOK — SARPRAS UNIKHAMS

Panduan operasional terstruktur untuk menerapkan migration Supabase (`0001`–`0006`), verifikasi pasca-rilis, backup/restore drill, serta prosedur rollback/forward-fix tanpa kehilangan data.

---

## 1. Prasyarat Environment & Secrets (Server-Side Only)

Pastikan seluruh variabel berikut terpasang di Secret Manager / Environment server (JANGAN pernah menaruh secret pada `VITE_*`, `index.html`, atau kode frontend):

| Variabel | Wajib | Keterangan |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Ya | URL publik & anon key Supabase (hanya untuk client session Supabase Auth) |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Ya | URL & anon key server |
| `SUPABASE_SERVICE_ROLE_KEY` | Ya | Kunci backend istimewa (hanya di proses Node/Express server) |
| `SUPABASE_JWT_SECRET` | Ya | Secret penandatanganan JWT Supabase Auth untuk verifikasi token backend |
| `CHANNEL_HASH_SALT` | Ya (Prod) | Salt HMAC stabil agar hash pengirim Telegram/WA tetap cocok lintas restart |
| `CHANNEL_ENCRYPTION_KEY` | Ya (Prod) | Kunci AES-256-GCM server untuk mengenkripsi `channel_links.external_id_enc` |
| `CAMPUS_AUTH_SECRET` | Ya (Prod) | Secret HMAC untuk token sesi ID Kampus |
| `SUPER_ADMIN_BOOTSTRAP_PASSCODE` | Ya (Prod) | Passcode bootstrap yang wajib tersedia saat server produksi dimulai |
| `GEMINI_API_KEY` (+ opsional `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `ANTHROPIC_API_KEY`, `GROQ_API_KEY`, `CUSTOM_AI_*`) | Sesuai provider aktif | API key AI provider (hanya dibaca server) |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` | Jika Telegram aktif | Secret webhook diverifikasi via `X-Telegram-Bot-Api-Secret-Token` |
| `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | Jika WhatsApp aktif | Secret webhook HMAC `X-Hub-Signature-256` & Cloud API |
| `APP_URL` | Ya | Origin HTTPS publik aplikasi untuk CORS & callback webhook |

---

## 2. Urutan Penerapan Migration Database (Staging -> Persetujuan -> Produksi)

> **DILARANG** menjalankan migration ke database produksi sebelum backup terverifikasi, staging test lulus, dan pemilik proyek memberi izin eksplisit.

1. **Pre-Flight Snapshot & Baseline Row Count**:
   - Jalankan ekspor backup via menu **Laporan, Audit & Backup -> Ekspor Backup Penuh** (`/api/backup/export`) serta snapshot PostgreSQL (`pg_dump --format=custom --no-owner`).
   - Catat checksum SHA-256 dan jumlah baris awal setiap tabel (`users`, `assets`, `asset_items`, `rooms`, `room_bookings`, `borrow_requests`, `qr_tickets`, `damage_reports`, `procurement_requests`, `audit_logs`, `channel_links`).

2. **Terapkan Migration Secara Berurutan pada Staging Terlebih Dahulu**:
   1. `supabase/migrations/0001_auth_identity_mapping.sql` — Pemetaan `auth.users.id` & RBAC awal.
   2. `supabase/migrations/0002_rls_grants_storage_audit.sql` — RLS ketat per tabel, Storage private bucket `sarpras-exports`, least privilege GRANT.
   3. `supabase/migrations/0002b_persistent_auth_webhook_and_ops.sql` — Tabel transaksi normalisasi & persistensi state auth/webhook.
   4. `supabase/migrations/0003_module_integrity.sql` — Constraint unik, FK `ON DELETE RESTRICT`, atomic RPC `rpc_approve_borrow_atomic`, anti-overlap booking `Asia/Jakarta`, mutasi & stock opname.
   5. `supabase/migrations/0004_ai_rag_and_multi_provider.sql` — Tabel metadata AI provider, usage log, RAG dokumen/chunk + ACL, conversation & feedback.
   6. `supabase/migrations/0005_messaging_outbox_and_replay.sql` — Kolom terenkripsi `channel_links.external_id_enc` (column-level REVOKE dari client), OTP brute-force lockout, replay timestamp metadata, dan `notification_outbox`.
   7. `supabase/migrations/0006_audit_backup_and_release_hardening.sql` — Trigger append-only `audit_logs`, metadata checksum `backup_exports`, tabel `restore_drills`.

3. **Verifikasi Pasca-Migration**:
   - Jalankan `NOTIFY pgrst, 'reload schema';` (sudah termasuk di tiap file migration).
   - Verifikasi tidak ada policy `USING(true)` untuk role `anon`/`authenticated`.
   - Verifikasi akun `SUPER_ADMIN` dan `ADMIN_SARPRAS` dapat login dan mengakses dashboard sebelum mengaktifkan RLS ketat untuk seluruh trafik.

---

## 3. Build & Deployment Aplikasi

Repo ini menyediakan `Dockerfile` untuk server Express dan frontend Vite. Deploy image ke Cloud Run dari root repository:

```bash
gcloud config set project PROJECT_ID
gcloud services enable run.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com
gcloud artifacts repositories create sarpras \
  --repository-format=docker --location=asia-southeast2
gcloud builds submit \
  --tag asia-southeast2-docker.pkg.dev/PROJECT_ID/sarpras/sarpras-2026:latest .
gcloud run deploy sarpras-2026 \
  --image asia-southeast2-docker.pkg.dev/PROJECT_ID/sarpras/sarpras-2026:latest \
  --region asia-southeast2 --port 3000 --allow-unauthenticated
```

Buat Artifact Registry repository satu kali. Konfigurasikan variabel dan secrets yang tercantum di atas pada Cloud Run; jangan memasukkan credential ke image atau frontend. Tetapkan `APP_URL` ke origin HTTPS Cloud Run, lalu deploy revisi baru. Untuk domain kustom, ikuti instruksi DNS yang diberikan Cloud Run / load balancer dan perbarui `APP_URL` setelah domain tervalidasi. URL `*.vercel.app` bukan pengganti mapping domain dan repo ini tidak memiliki konfigurasi deploy Vercel.

Sebelum menjalankan migration produksi, selesaikan backup, uji staging, dan dapatkan persetujuan pemilik database seperti dijelaskan di atas.

```bash
npm ci
npm run lint      # Wajib exit 0 (TypeScript check)
npm test          # Wajib 100% pass seluruh unit/integration/security tests
npm run build     # Menghasilkan bundle produksi di dist/
NODE_ENV=production npm start
```

Setelah server aktif:
- Cek endpoint kesiapan: `GET /api/health` -> pastikan status `ok: true` dan `supabaseConfigured: true`.
- Jika menggunakan Telegram: panggil `POST /api/channels/telegram/setup-webhook` dari panel Admin dengan `publicOrigin` HTTPS publik.
- Jika memakai WhatsApp Cloud API: verifikasi callback URL `https://<APP_URL>/api/webhooks/whatsapp` dengan `WHATSAPP_VERIFY_TOKEN`.

---

## 4. Prosedur Backup & Restore Drill (Wajib Terjadwal)

1. **Ekspor & Verifikasi Checksum**:
   - Lakukan ekspor bundle JSON/CSV via **Laporan & Audit -> Backup** dan simpan arsip ke bucket private `sarpras-exports`.
   - Periksa status terpisah per komponen: **Database Status**, **Storage Status**, **Metadata Status**, dan **Checksum SHA-256**.
2. **Restore Drill ke Environment Terisolasi (Staging/DR)**:
   - Jangan pernah menimpa database produksi saat drill.
   - Pulihkan snapshot ke database staging kosong (`/api/backup/verify-restore`), lalu jalankan rekonsiliasi:
     - Bandingkan `row_count` tiap tabel sumber vs hasil restore.
     - Pastikan integritas relasi (`borrow_request_items -> borrow_requests`, `asset_items -> assets`, `qr_tickets -> borrow_requests`).
     - Catat hasil uji ke tabel `public.restore_drills` (`environment = 'STAGING'`, `status = 'PASSED'`, `checksum_verified = true`).

---

## 5. Prosedur Rollback & Forward-Fix

Prinsip wajib: **Jangan menghapus tabel atau data produksi saat insiden**.

- **Aplikasi / Backend Bug**:
  - Rollback image/container server ke tag rilis stabil sebelumnya sambil mempertahankan schema PostgreSQL (seluruh migration `0001`–`0006` bersifat *additive* dan kompatibel ke belakang).
- **Perbaikan Policy / Constraint SQL**:
  - Buat file migration baru berurutan (`0006b_hotfix_*.sql` atau `0007_*.sql`) sebagai *forward-fix*, uji pada staging, lalu terapkan dengan persetujuan pemilik proyek.
- **Insiden Kebocoran Secret / Token**:
  - Segera rotasi key yang terdampak di Secret Manager (`SUPABASE_JWT_SECRET`, `CHANNEL_ENCRYPTION_KEY`, `TELEGRAM_BOT_TOKEN`, atau API key AI provider), restart server, dan periksa `audit_logs` menggunakan `correlation_id`.
- **Break-Glass Akses Admin**:
  - Jika terjadi salah konfigurasi akses web, akun `SUPER_ADMIN` dikelola secara terkontrol lewat `SUPABASE_SERVICE_ROLE_KEY` pada backend/SQL Console dengan audit tercatat.
