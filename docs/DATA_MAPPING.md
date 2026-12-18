# DATA MAPPING, ARSITEKTUR & ERD (AKTUAL vs TARGET) — TAHAP 0

Tanggal Pemetaan: 14 Desember 2026  
Sumber Verifikasi: `firebase-blueprint.json`, `firestore.rules`, `supabase/schema.sql`, `src/types/sarpras.ts`, `src/services/firestoreService.ts`, `src/services/supabaseService.ts`, `server/campusAuth.ts`, `server/webhookEngine.ts`, `server/aiProviders.ts`

---

## 1. Diagram Arsitektur (Aktual Hibrida vs Target Supabase-Only)

### 1.1 Arsitektur Aktual (Hasil Inspeksi Statis)
```
[Browser React SPA (App.tsx + 11 Views)]
   |--(1) Firebase Auth (onAuthStateChanged) + Campus HMAC (sarp1.*) + LocalPreview (INITIAL_*)
   |--(2) Direct Client Read/Write/onSnapshot --> [Firebase Firestore (15 Koleksi)]
   |--(3) Direct Client Partial Sync/Upload ----> [Supabase PostgreSQL + Storage (RLS USING(true))]
   '--(4) API Calls (Bearer token) -------------> [Express Backend (server.ts)]
                                                     |-- Validasi RBAC via Firestore REST / campusAuthStore.json
                                                     |-- Validation Stubs (tanpa tulis DB utk pinjam/booking/rusak)
                                                     |-- AI Multi-Provider (memori proses + INITIAL_* fallback)
                                                     '-- Telegram/WA Webhook (Map memori + bug recipient '')
```

### 1.2 Sasaran Arsitektur Target (Blueprint)
```
[Browser React SPA / Mobile (UI Lama Dipertahankan 100%)]
   |--(1) Supabase Auth (OAuth Google + ID Kampus NIM/NIDN/NIY) --> JWT Sesi Kanonis
   |--(2) HTTPS + Bearer JWT + CSRF/Rate-Limit --------------------> [Express Backend API]
   |                                                                    |-- Auth & RBAC Guard (PostgreSQL public.users)
   |                                                                    |-- Domain Services & Atomic RPC / Transactions
   |                                                                    |-- AI Orchestrator (DB Config + Adapter + RAG + Usage)
   |                                                                    '-- Webhook & Notification Queue Worker
   '--(3) Realtime / User-Scoped Queries (Defense-in-Depth) ----------> [Supabase PostgreSQL + RLS Ketat]
                                                                        '-- [Supabase Storage Private + Signed URL]
```

---

## 2. Pemetaan Sumber Data → Target PostgreSQL & Supabase Auth

### 2.1 Pemetaan Identitas & Autentikasi
| Sumber Saat Ini | Lokasi / Format | Target di Supabase | Aturan Pemetaan & Mitigasi |
|---|---|---|---|
| **Firebase Auth Users** | UID string alfanumerik (28+ char), email Google, `email_verified` | `auth.users` (`id uuid`) | **Dilarang mengasumsikan `firebase_uid == supabase_auth.id`**. Gunakan pemetaan lewat `legacy_firebase_uid` + email terverifikasi (lower-case, trimmed). |
| **Campus Auth Local Store** | `server/data/campusAuthStore.json` (`usersByUid`, `uidByCampusId`, `uidByEmail`, `passwordHash` `scrypt`, `tokenVersion`, `resetTokensByHash`) | `auth.users` + `public.users` + `public.auth_campus_credentials` (atau metadata + `auth_password_reset_tokens`) | Migrasikan `campus_id`, `campus_id_type`, `role`, `account_status`, `token_version` ke PostgreSQL. Wajib sediakan mekanisme migrasi/aktivasi login password kampus tanpa memutus sesi aktif. |
| **Firestore `/users/{uid}`** | 15 field (`uid`, `campusId`, `campusIdType`, `name`, `email`, `unit`, `role`, `accountStatus`, `whatsappLinked`, `telegramLinked`, `authMethod`, timestamps) | `public.users` (`id uuid PK FK -> auth.users(id)`, `legacy_firebase_uid text UNIQUE`) | Simpan `legacy_firebase_uid` selama masa transisi; setelah cutover, seluruh FK transaksi merujuk `public.users(id)`. |

### 2.2 Pemetaan 15 Koleksi Firestore → Tabel Target PostgreSQL
| No | Koleksi Firestore (`firebase-blueprint.json`) | Tabel di `supabase/schema.sql` Saat Ini | Status & Perubahan Wajib Target (`Tahap 1–5`) |
|---|---|---|---|
| 1 | `/users/{uid}` | `public.users` (`uid text PK`) | Ubah/normalisasi FK ke `auth.users(id) uuid` + simpan `legacy_firebase_uid text unique`, `campus_id unique`, `email`, `token_version`, `is_active`. |
| 2 | `/assets/{assetId}` | `public.assets` (`id text PK`) | Tambah `UNIQUE(asset_code)`, `CHECK (total_qty >= 0 AND available_qty >= 0 AND available_qty <= total_qty)`. Tambah tabel `asset_movements` / `asset_stock_opnames`. |
| 3 | `/asset_items/{itemId}` | `public.asset_items` (`id text PK`) | Tambah `FK (asset_id) REFERENCES public.assets(id) ON DELETE RESTRICT`, `UNIQUE(item_code)`, `UNIQUE(serial_number)`. |
| 4 | `/rooms/{roomId}` | `public.rooms` (`id text PK`) | Tambah `UNIQUE(room_code)`, `CHECK (capacity >= 1)`. |
| 5 | `/borrow_requests/{requestId}` | `public.borrow_requests` (`id text PK`, `items`/`qr_ticket`/`transaction` jsonb) | Tambah `UNIQUE(request_no)`, FK `requester_id -> public.users(id)`; pecah item ke `borrow_request_items` atau validasi ketat dalam transaksi stok `FOR UPDATE`. |
| 6 | `/borrow_transactions/{trxId}` | **BELUM ADA TABEL** (embedded JSONB di `borrow_requests.transaction`) | **Buat tabel `public.borrow_transactions`** dengan FK `request_id -> borrow_requests(id)`, `handover_by_uid`, `return_by_uid`, kondisi awal/akhir, bukti foto path. |
| 7 | `/qr_tickets/{ticketId}` | **BELUM ADA TABEL** (embedded JSONB di `borrow_requests.qr_ticket`) | **Buat tabel `public.qr_tickets`** dengan FK `request_id -> borrow_requests(id)`, `token_hash UNIQUE`, `expires_at`, `used_at`, `used_by_uid`, `revoked_at`, **tanpa plaintext token/PII**. |
| 8 | `/room_bookings/{bookingId}` | `public.room_bookings` (`id text PK`, `date`/`start_time`/`end_time` text) | Tambah `UNIQUE(booking_no)`, FK `room_id -> rooms(id)`, FK `requester_id -> users(id)`, kolom waktu terstruktur `start_ts timestamptz`, `end_ts timestamptz` (`Asia/Jakarta`), dan `hold_expires_at`. |
| 9 | `/room_slots_locks/{lockId}` | `public.room_slots_locks` (`id text PK`) | Tambah FK `room_id -> rooms(id)` & `booking_id -> room_bookings(id)`, serta `UNIQUE (room_id, slot_key) WHERE lock_status = 'LOCKED'` / `EXCLUDE USING gist` pada `tstzrange(start_ts, end_ts)`. |
| 10 | `/damage_reports/{reportId}` | `public.damage_reports` (`id text PK`) | Tambah `UNIQUE(report_no)`, FK opsional `asset_id -> assets(id)`, `room_id -> rooms(id)`, `reporter_id -> users(id)`, `assigned_to_id -> users(id)`, serta histori status/biaya perbaikan/SLA (`damage_report_events`). |
| 11 | `/procurement_requests/{procurementId}` | `public.procurement_requests` (`id text PK`) | Tambah `UNIQUE(procurement_no)`, FK `requester_id -> users(id)`, histori revisi RAB & vendor/realisasi (`procurement_revisions`/`items`) + idempotency key saat realisasi menjadi aset. |
| 12 | `/channel_links/{linkId}` | **BELUM ADA TABEL** (hanya `Map` di `webhookEngine.ts`) | **Buat tabel `public.channel_links`** (`user_id`, `channel`, `external_id_hash`, `encrypted_recipient` untuk pengiriman server-side, `status`, `verified_at`, `revoked_at`, `UNIQUE(channel, external_id_hash)`). |
| 13 | `/notifications/{notificationId}` | **BELUM ADA TABEL** (hanya array di `webhookEngine.ts`) | **Buat tabel `public.notification_queue` & `public.notification_delivery_logs`** (idempotency key, retry count, next_retry_at, dead_letter, provider status). |
| 14 | `/audit_logs/{logId}` | `public.audit_logs` (`id text PK`) | Tambah `request_id`/`correlation_id`, `changes_safe jsonb`; tegakkan RLS/trigger **append-only** (NO `UPDATE`, NO `DELETE` untuk role aplikasi). |
| 15 | `/settings/{settingId}` | `public.settings` (`id text PK`) | Batasi hanya baca/tulis role admin/server; hilangkan dependensi `seed_status` dummy pada produksi. |

### 2.3 Pemetaan Tabel AI, Storage & State Memori Lainnya
| Sumber Saat Ini | Tabel di `schema.sql` | Target Pembaruan (Tahap 4–6) |
|---|---|---|
| `supabase/schema.sql` — `backup_exports` | `public.backup_exports` | Tambah `status_db`, `status_storage`, `status_checksum`, `verified_restore_at`, `restore_environment`. |
| `supabase/schema.sql` — `ai_knowledge_documents` | `public.ai_knowledge_documents` | Tambah `owner_uid`, `version`, `effective_date`, `publish_status`, `allowed_roles text[]`, `storage_path`. |
| `supabase/schema.sql` — `ai_knowledge_chunks` | `public.ai_knowledge_chunks` | Aktifkan `pgvector` (`vector`), tambah kolom `embedding`, `metadata jsonb`, index HNSW/GIN untuk hybrid search. |
| `supabase/schema.sql` — `ai_conversation_logs` | `public.ai_conversation_logs` | Tambah `session_id`, `provider_id`, `model_id`, `citations jsonb`, isolasi RLS strictly `user_uid = auth.uid()` (+ audit terbatas admin). |
| `supabase/schema.sql` — `ai_feedback` | `public.ai_feedback` | Tambah `user_uid`, isolasi RLS per pembuat & admin audit. |
| `server/aiProviders.ts` (`serverActiveAiConfig`) | **BELUM ADA TABEL** | **Buat `public.ai_provider_configs`** (metadata non-secret: primary/fallback provider, model, parameter, capability matrix, secret_env_name — **TANPA API KEY**) & **`public.ai_usage_logs`** (provider, model, latency_ms, tokens, estimated_cost, status, error_code). |
| `server/webhookEngine.ts` (Memory `Map`s) | **BELUM ADA TABEL** | **Buat `public.channel_otp_challenges`** (OTP SHA-256 hash, expiry, attempt_count, used_at), **`public.webhook_processed_events`** (idempotency TTL), **`public.rate_limit_buckets`**. |
| Storage `sarpras-exports` | `storage.buckets` (`public = false`) | Struktur path ketat: `reports/{yyyy-mm}/...`, `backups/{yyyy-mm}/...`, `damage-evidence/{report_id}/...`, `knowledge/{doc_id}/...`; akses hanya via backend / `createSignedUrl`. |

---

## 3. Pemeriksaan Pre-Migrasi (Wajib Dijalankan di M0 Sebelum M1–M3)

Karena container saat ini tidak terhubung ke PostgreSQL live (`SUPABASE_*` = `UNSET`), query pra-migrasi berikut disiapkan untuk dijalankan secara read-only pada staging/produksi setelah kredensial tersedia:
1. **Inventaris Schema Aktual:** daftar tabel `public.*`, kolom, tipe data, `pg_policies`, `information_schema.table_privileges`, `pg_constraint` (FK/UNIQUE/CHECK), `pg_indexes`, `pg_trigger`, `pg_proc`, dan `storage.buckets` / `storage.objects` policies.
2. **Deteksi Duplikasi sebelum `UNIQUE` Constraint (M3):**
   - `assets`: duplikat `asset_code` (trim/upper).
   - `asset_items`: duplikat `item_code` atau `serial_number`.
   - `rooms`: duplikat `room_code`.
   - `users`: duplikat `campus_id` atau `email` (case-insensitive).
   - Dokumen transaksi: duplikat `request_no`, `booking_no`, `report_no`, `procurement_no`.
3. **Deteksi Orphan Records sebelum `FOREIGN KEY` (M3):**
   - `asset_items.asset_id` yang tidak ada di `assets.id`.
   - `room_bookings.room_id` / `room_slots_locks.room_id` / `room_slots_locks.booking_id` yang tidak memiliki induk valid.
   - `borrow_requests.requester_uid`, `room_bookings.requester_uid`, `damage_reports.reporter_uid`, `procurement_requests.requester_uid` yang tidak ada di `public.users`.
   - Konsistensi `assets.total_qty` vs `available_qty` vs jumlah baris `asset_items` dan peminjaman aktif (`APPROVED`/`HANDED_OVER`/`OVERDUE`).

---

## 4. ERD Aktual (`supabase/schema.sql`) vs ERD Target

### 4.1 ERD Aktual (`supabase/schema.sql` — Minim FK & Relasi)
```
[users (uid text PK)]   [assets (id text PK)]   [rooms (id text PK)]
   | (tanpa FK nyata)       | (tanpa FK)            | (tanpa FK)
   v                        v                       v
[borrow_requests]       [asset_items]           [room_bookings] ---> [room_slots_locks]
  - qr_ticket (jsonb)     (asset_id tanpa FK)     (date/time text)     (tanpa FK/exclusion)
  - transaction (jsonb)

[damage_reports]   [procurement_requests]   [audit_logs]   [backup_exports]   [settings]

[ai_knowledge_documents] --(1:N FK cascade)--> [ai_knowledge_chunks]
[users] --(1:N FK set null)--> [ai_conversation_logs] --(1:N FK cascade)--> [ai_feedback]
```

### 4.2 ERD Target (Terealisasi Bertahap di M1–M6)
```
[auth.users (uuid PK)]
   | 1:1
   v
[public.users (id uuid PK/FK, legacy_firebase_uid, campus_id UNIQUE, role, account_status, token_version)]
   |-- 1:N --> [channel_links (channel, external_id_hash UNIQUE, encrypted_recipient, status)]
   |-- 1:N --> [channel_otp_challenges (otp_hash, expires_at, attempts, consumed_at)]
   |-- 1:N --> [notification_queue] --> [notification_delivery_logs]
   |-- 1:N --> [ai_conversation_logs] -- 1:N --> [ai_feedback]
   '-- 1:N --> [audit_logs (append-only, request_id)]

[assets (id, asset_code UNIQUE, total_qty, available_qty)]
   |-- 1:N (FK) --> [asset_items (item_code UNIQUE, serial_number UNIQUE)]
   |-- 1:N (FK) --> [asset_movements / asset_stock_opnames]
   '-- 1:N (FK) --> [borrow_request_items] <-- N:1 -- [borrow_requests (request_no UNIQUE, requester_id FK)]
                                                        |-- 1:N (FK) --> [borrow_transactions (handover/return)]
                                                        '-- 1:N (FK) --> [qr_tickets (token_hash UNIQUE, expires_at, used_at, revoked_at)]

[rooms (id, room_code UNIQUE, capacity)]
   |-- 1:N (FK) --> [room_bookings (booking_no UNIQUE, start_ts, end_ts Asia/Jakarta, EXCLUDE overlap)]
   '-- 1:N (FK) --> [room_slots_locks (room_id, slot_key UNIQUE active, booking_id FK)]

[damage_reports (report_no UNIQUE, asset_id FK?, room_id FK?, reporter_id FK, assigned_to_id FK?)]
   '-- 1:N (FK) --> [damage_report_events (status_history, cost, proof_path)]

[procurement_requests (procurement_no UNIQUE, requester_id FK)]
   '-- 1:N (FK) --> [procurement_revisions / realization_links]

[ai_provider_configs]  |  [ai_usage_logs]  |  [ai_knowledge_documents (ACL, version)] --1:N--> [ai_knowledge_chunks (vector)]
[webhook_processed_events]  |  [rate_limit_buckets]  |  [backup_exports (checksum, restore_verified_at)]
```
