# AUDIT & GAP REPORT — AI ASSISTANT SARPRAS UNIKHAMS (TAHAP 0)

Tanggal Audit: 14 Desember 2026  
Acuan Spesifikasi: `Blueprint_Perubahan_AI_Assistant_SARPRAS_UNIKHAMS.pdf` (Versi 1.0)  
Status Fase: **Tahap 0 — Discovery & Baseline Audit (Read-Only, Tanpa Perubahan Kode/Database)**

---

## 1. Ringkasan Eksekutif Audit

Aplikasi **AI Assistant SARPRAS UNIKHAMS** memiliki 11 modul UI operasional lengkap (`Overview`, `Peminjaman`, `Booking Ruangan`, `Master Aset`, `Pengadaan Barang`, `Laporan Kerusakan`, `Impor Excel`, `Pengguna & Kanal`, `Laporan & Audit`, `Simulasi Bot`, `Pilihan AI`), backend Express (`server.ts`), engine auth kampus (`server/campusAuth.ts`), engine AI multi-provider (`server/aiProviders.ts`, `server/geminiAssistant.ts`), engine webhook Telegram/WhatsApp (`server/webhookEngine.ts`), serta skema awal Supabase (`supabase/schema.sql`) dan layanan klien (`src/services/supabaseService.ts`).

Namun secara arsitektural, sistem masih berada dalam **kondisi hibrida (Firebase + Auth JSON Lokal + Memori Proses + Parsial Supabase)**:
1. **Runtime utama (`src/App.tsx` + `src/services/firestoreService.ts` + `server/firebaseRbac.ts`)** masih bergantung pada **Firebase Auth**, **10+ listener `onSnapshot` Firestore**, dan **Firestore REST API**.
2. **Keamanan RLS & Storage Supabase (`supabase/schema.sql`)** saat ini membuka akses penuh (`USING (true) WITH CHECK (true)`) kepada role `anon` dan `authenticated` pada seluruh 16 tabel serta seluruh objek di bucket `sarpras-exports`.
3. **Kredensial Supabase di container saat ini belum terpasang (`UNSET`)**, sehingga struktur aktual database Supabase produksi/staging belum dapat diinspeksi langsung (tidak boleh diasumsikan identik dengan `supabase/schema.sql`).
4. **Endpoint mutasi backend (`server.ts`)** sebagian besar masih berupa *validation stub* (hanya memvalidasi payload & mengembalikan `verifiedByUid`), sementara penulisan data aktual dilakukan dari browser ke Firestore (`firestoreService.ts`) dan sinkronisasi best-effort ke Supabase (`supabaseService.ts`).
5. **AI & Messaging (`server/aiProviders.ts`, `server.ts`, `server/webhookEngine.ts`)** menyimpan state penting di memori proses (`serverActiveAiConfig`, `Map` OTP/link/idempotency/rate-limit/queue), masih menggunakan fallback mock (`INITIAL_ASSETS`, `INITIAL_ROOMS`, `INITIAL_SLOT_LOCKS`), belum menjalankan RAG atas `ai_knowledge_chunks`, dan memiliki bug pengiriman notifikasi (`/api/notifications/dispatch`) dengan string penerima kosong `""`.

---

## 2. Status Koneksi & Environment Aktual (Terverifikasi Read-Only)

Pemeriksaan boolean variabel environment pada workspace container (tanpa menampilkan nilai secret):

| Kategori | Variabel Environment | Status di Container | Dampak Teknis |
|---|---|---|---|
| **Runtime & Gemini** | `GEMINI_API_KEY`, `APP_URL`, `NODE_ENV`, `PORT` | **SET** | Endpoint Gemini & `APP_URL` tersedia di runtime container. |
| **Supabase** | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY` | **UNSET** | Tidak ada koneksi ke PostgreSQL/Storage Supabase nyata; inspeksi database aktual tertunda sampai kredensial staging/dev diberikan. |
| **AI Provider Lain** | `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `GROQ_API_KEY`, `CUSTOM_AI_BASE_URL`, `CUSTOM_AI_API_KEY`, `CUSTOM_AI_MODEL` | **UNSET** | Provider selain Gemini berstatus `configured: false` di `/api/ai/providers`. |
| **Telegram & WhatsApp** | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `CHANNEL_HASH_SALT` | **UNSET** | Webhook memakai fallback secret dev/in-memory dan tidak melakukan delivery eksternal live. |
| **Campus Auth** | `CAMPUS_AUTH_SECRET`, `SUPER_ADMIN_BOOTSTRAP_PASSCODE` | **UNSET** | `campusAuth.ts` memakai fallback secret ephemeral (`crypto.randomBytes` jika tidak di-set) yang tidak konsisten lintas restart jika file store tidak persisten. |

> **Peringatan Penting:** `supabase/schema.sql` dan `src/utils/supabaseSchemaSql.ts` adalah definisi SQL statis di repositori. **0 file migration versioned** ditemukan di `/supabase/`. Tidak ada bukti bahwa instance Supabase produksi/staging saat ini sudah menjalankan isi persis `supabase/schema.sql`.

---

## 3. Temuan Audit Terperinci & Analisis Gap Terhadap Blueprint

### 3.1 Autentikasi, Identitas, dan Decommissioning Firebase
| No | Lokasi File | Temuan Faktual | Gap terhadap Blueprint | Prioritas |
|---|---|---|---|---|
| **G-01** | `src/App.tsx`, `src/firebase.ts`, `src/services/firestoreService.ts` | Masih memakai `firebase/auth` (`onAuthStateChanged`, `signInWithPopup`), `firebase/firestore` (`onSnapshot`, `runTransaction`, `doc`, `getDoc`), serta `firebase-applet-config.json`. | Target: Supabase Auth (`auth.users.id`) sebagai identitas kanonis tunggal; seluruh read/write/realtime pindah ke Supabase & API backend sebelum caller Firebase dihapus. | **KRITIS** |
| **G-02** | `server.ts`, `server/firebaseRbac.ts` | `server.ts` masih menginisialisasi `firebase-admin/auth`, `/api/health` mengembalikan `mode: 'development-firebase'`, dan `requireActiveUser` membaca profil lewat Firestore REST (`fetchUserProfileFromFirestoreRest`). | Target: Verifikasi JWT/sesi Supabase Auth di backend + lookup role & `account_status` ke PostgreSQL `public.users`. | **KRITIS** |
| **G-03** | `src/services/supabaseService.ts` (L967–1024) | `ensureSupabaseUserProfile` menerima `firebaseUser` dari browser dan menetapkan `SUPER_ADMIN` hanya dengan membandingkan email literal `'sarprasunikhams@gmail.com'` di frontend. | Target: Bootstrap Super Admin wajib server-side + terverifikasi, tanpa mempercayai klaim role/email klien. | **KRITIS** |
| **G-04** | `server/campusAuth.ts`, `server/data/` | Penyimpanan user & password hash `scrypt` memakai file lokal `server/data/campusAuthStore.json` (yang hilang pada sesi ephemeral; terlihat dari snapshot penghapusan file). | Target: Pindahkan kredensial, `tokenVersion`, reset token hash, dan akun kampus ke tabel PostgreSQL aman / Supabase Auth agar tahan restart & multi-instance. | **KRITIS** |
| **G-05** | `src/App.tsx`, `src/components/Layout.tsx` | Role switcher (`ADMIN_SARPRAS`, `PETUGAS_SARPRAS`, `PIMPINAN`, `SUPER_ADMIN`) & `localPreviewMode` memakai `INITIAL_*` dan `setActiveRole` di state klien; beberapa endpoint mengirim `actorRole` dari UI. | Target: Pertahankan role switcher hanya untuk `LOCAL_PREVIEW` atau simulasi tampilan aman di UI bagi `SUPER_ADMIN`, namun backend/RLS wajib selalu memeriksa role terverifikasi di DB dan mengabaikan role dari body request. | **TINGGI** |

### 3.2 Keamanan Database (RLS, GRANTs, Storage)
| No | Lokasi File | Temuan Faktual | Gap terhadap Blueprint | Prioritas |
|---|---|---|---|---|
| **G-06** | `supabase/schema.sql` (L348–378) | Seluruh 16 tabel memiliki policy `sarpras_client_rw_*` dengan `FOR ALL TO anon, authenticated USING (true) WITH CHECK (true)`. | **Celah keamanan kritis:** Siapa saja yang memiliki `anon` key dapat membaca, mengubah, dan menghapus seluruh tabel (`users`, `audit_logs`, `borrow_requests`, `ai_conversation_logs`, dll.) langsung via PostgREST. Wajib diganti RLS per tabel, operasi, kepemilikan (`auth.uid()`), dan role. | **KRITIS** |
| **G-07** | `supabase/schema.sql` (L399–401) | `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role`. | Pelanggaran *least privilege*. `anon` tidak boleh memiliki akses tulis/baca data privat; `audit_logs` wajib append-only bagi non-service-role. | **KRITIS** |
| **G-08** | `supabase/schema.sql` (L380–397) & `src/services/supabaseService.ts` (L599) | Bucket `sarpras-exports` diset `public = false`, namun policy `storage.objects` mengizinkan `select`, `insert`, `update` ke `anon, authenticated` hanya berdasar `bucket_id = 'sarpras-exports'`. Di kode klien, `uploadFileToSupabaseStorage` memanggil `getPublicUrl()`, padahal bucket private. | Terapkan policy objek berbasis path/role/owner, upload melalui backend/terotorisasi dengan validasi MIME/ukuran, dan gunakan `createSignedUrl` berumur pendek. | **KRITIS** |
| **G-09** | `src/supabase.ts` (L7–54) | Menyimpan `SARPRAS_SUPABASE_URL` & `SARPRAS_SUPABASE_KEY` di `localStorage` browser; `server/supabase.ts` membuat fallback `serviceRoleKey \|\| anonKey`. | Pisahkan secara tegas client browser (`VITE_SUPABASE_ANON_KEY` saja), server user-scoped client (JWT user), dan server `service_role` client (wajib gagal eksplisit jika `SUPABASE_SERVICE_ROLE_KEY` tidak ada untuk operasi admin). | **TINGGI** |

### 3.3 Arsitektur API Backend vs Mutasi Sisi Klien
| No | Lokasi File | Temuan Faktual | Gap terhadap Blueprint | Prioritas |
|---|---|---|---|---|
| **G-10** | `server.ts` (L791–1253), `src/App.tsx`, `src/services/firestoreService.ts` | Endpoint `/api/borrow-requests/:id/decision`, `/api/borrow-transactions/:id/handover`, `/return`, `/api/room-bookings`, `/decision`, `/reschedule`, `/cancel`, `/api/damage-reports`, `/assign`, `/progress`, `/verify-close` **tidak menulis ke database**. Mereka hanya memvalidasi input dan mengembalikan `{ ok: true, verifiedByUid }`; mutasi nyata masih dilakukan oleh frontend ke Firestore. | Target: Seluruh mutasi domain & transaksi atomik dieksekusi di Backend API / PostgreSQL RPC (`service_role` / user-scoped session), bukan oleh browser langsung ke DB. | **KRITIS** |
| **G-11** | `src/App.tsx` (L3913–3954) | Sinkronisasi ke Supabase hanya dipicu pada tombol ekspor/backup, impor CSV aset, CRUD aset tunggal, dan impor user/ruangan; transaksi peminjaman, booking, kerusakan, pengadaan, dan audit harian belum dibaca dari PostgreSQL. | Target: Cutover penuh read/write/realtime ke Supabase PostgreSQL + Backend API. | **KRITIS** |

### 3.4 Integritas Domain & Skema Database
| No | Lokasi File | Temuan Faktual | Gap terhadap Blueprint | Prioritas |
|---|---|---|---|---|
| **G-12** | `supabase/schema.sql` (L13–220) | Tidak ada `UNIQUE` constraint pada `assets.asset_code`, `rooms.room_code`, `users.campus_id`, `borrow_requests.request_no`, `room_bookings.booking_no`, `damage_reports.report_no`, `procurement_requests.procurement_no`. Tidak ada FK dari `asset_items.asset_id -> assets.id` atau dari transaksi ke master/user. | Target: Normalisasi constraint `UNIQUE`, `FOREIGN KEY`, dan `CHECK` setelah audit duplikasi & orphan data. | **TINGGI** |
| **G-13** | `supabase/schema.sql` (L81–105), `BorrowingsView.tsx` | `borrow_transactions` & `qr_tickets` tidak punya tabel terpisah di `schema.sql` (embedded sebagai JSONB `qr_ticket` & `transaction` pada `borrow_requests`). Selain itu, `QrTicket` menyimpan `tokenPreview` plaintext bersamaan dengan `tokenHash` untuk memudahkan verifikasi demo di UI/PDF. | Target: Tabel relasional `borrow_transactions`, `borrow_request_items`/`events`, `qr_tickets` (hanya hash token di DB + expiry/used_at/revoked_at + rate-limit/replay protection), serta penguncian stok atomik `FOR UPDATE` di PostgreSQL. | **TINGGI** |
| **G-14** | `supabase/schema.sql` (L108–140), `roomBookingEngine.ts` | `room_bookings` menyimpan `date`, `start_time`, `end_time` sebagai `text` tanpa validasi tanggal kalender (mis. `2026-02-31` lolos regex `^\d{4}-\d{2}-\d{2}$` jika tidak diuji `Date`), tanpa zona waktu `Asia/Jakarta`, dan anti-overlap bergantung pada penulisan client ke `room_slots_locks`. | Target: Validasi tanggal kalender & jam `Asia/Jakarta` (`tstzrange` + `EXCLUDE USING GIST` atau lock row/slot transaksional PostgreSQL) + pembebasan lock otomatis saat cancel/reject/expired hold. | **TINGGI** |
| **G-15** | `supabase/schema.sql` (L30–65, 142–185) | Belum ada tabel histori mutasi/opname aset terstruktur (`history` masih array JSONB di `assets`), belum ada tabel relasi/histori status & biaya perbaikan kerusakan, serta belum ada histori revisi RAB/vendor pengadaan yang terstruktur (termasuk pencegahan realisasi aset ganda). | Target: Tambah tabel/invariant relasional & proteksi penghapusan aset yang masih memiliki transaksi aktif. | **SEDANG** |

### 3.5 AI Multi-Provider, Live Data Grounding & RAG
| No | Lokasi File | Temuan Faktual | Gap terhadap Blueprint | Prioritas |
|---|---|---|---|---|
| **G-16** | `server/aiProviders.ts` (L168–294) | `serverActiveAiConfig` hanya disimpan di variabel memori proses (`let serverActiveAiConfig`). Tidak ada matriks kapabilitas lengkap (streaming, JSON output, vision, embedding), tidak ada kebijakan fallback otomatis/retry selektif, tidak ada pencatatan usage/latency/biaya, dan belum ada `test connection` live ke API provider. | Target: Persist konfigurasi non-secret di DB (`ai_provider_configs`), tabel `ai_usage_logs`, adapter seragam dengan capability matrix, fallback hanya untuk error transien (timeout/429/5xx, bukan 401/config error), dan endpoint test koneksi nyata yang aman. | **TINGGI** |
| **G-17** | `server.ts` (L1348–1351) | `/api/ai/assistant` menerima `assets`, `rooms`, `slotLocks`, `borrowRequests` dari `req.body` browser dan jatuh kembali ke `INITIAL_ASSETS`, `INITIAL_ROOMS`, `INITIAL_SLOT_LOCKS` jika kosong! | **Celah integritas & privasi:** Browser tidak boleh menjadi sumber kebenaran konteks AI, dan mock `INITIAL_*` tidak boleh dipakai di jalur produksi. Backend wajib query langsung ke Supabase berdasarkan role terverifikasi. | **KRITIS** |
| **G-18** | `server/geminiAssistant.ts`, `supabase/schema.sql` (L224–264) | Tabel `ai_knowledge_documents`, `ai_knowledge_chunks`, `ai_conversation_logs`, `ai_feedback` sudah didefinisikan di `schema.sql`, tetapi **belum pernah dibaca atau ditulis oleh backend**, `ai_knowledge_chunks` masih kosong (0 baris), belum ada kolom owner/version/effective_date/role ACL/pgvector embedding, dan hanya memakai 7 tool hardcoded + `SARPRAS_POLICY_FAQ` statis. | Target: Pipeline RAG penuh (upload, ekstraksi, chunking, embedding, hybrid search, filter ACL role, sitasi sumber & versi, penolakan jujur jika bukti kurang), logging percakapan terisolasi per user, serta perluasan tool read-only sesuai role (statistik inventaris, kerusakan, pengadaan, booking, keterlambatan). | **TINGGI** |

### 3.6 Telegram, WhatsApp & Antrean Notifikasi
| No | Lokasi File | Temuan Faktual | Gap terhadap Blueprint | Prioritas |
|---|---|---|---|---|
| **G-19** | `server/webhookEngine.ts` (L80–120, 805–807) | `processedEventIds`, `senderRateLimits`, `otpChallenges`, `channelLinks`, `unlinkedAttempts`, `usersByUid`, dan `outboundNotifications` seluruhnya disimpan di `Map`/array memori proses; handler fallback membaca `INITIAL_ASSETS`/`INITIAL_ROOMS`/`INITIAL_SLOT_LOCKS`. | Hilang saat server restart dan pecah pada multi-instance. Pindahkan seluruh state ke PostgreSQL (`channel_links`, `channel_otp_challenges`, `webhook_processed_events`, `notification_queue`, `notification_delivery_logs`, `rate_limit_buckets`). | **KRITIS** |
| **G-20** | `server.ts` (L1673) | `POST /api/notifications/dispatch` memanggil `sendOutboundChannelMessage(body.channel, '', summary)` dengan **penerima string kosong `''`**, sehingga pengiriman pesan riil tidak pernah memiliki `chat_id` / nomor WhatsApp tujuan. | Resolusi `external_chat_id` wajib diambil secara aman di server dari `channel_links` yang statusnya `VERIFIED` di PostgreSQL. | **KRITIS** |
| **G-21** | `src/App.tsx`, `src/components/UsersView.tsx` | Masih ada handler `handleToggleChannelLink` ("simulasi tautan/putus kanal") yang hanya mengubah boolean `whatsappLinked`/`telegramLinked` di dokumen user tanpa memverifikasi `channel_links` / OTP. | Pastikan verifikasi kanal di produksi melalui OTP hash one-time use + expiry + brute-force limit, dan revoke kanal memutus record di `channel_links`. | **SEDANG** |

### 3.7 Dependensi Tersembunyi & Lingkungan Workspace
| Temuan | Detail | Dampak |
|---|---|---|
| **Workspace bukan repo Git** | `git status -s` mengembalikan `exit 128` (`not a git repository`). | Tidak ada riwayat commit Git lokal; perlu backup arsip & penomoran versi migration SQL yang disiplin (`0001_...` dst.). |
| **Server dev/prod port & package** | `package.json` memiliki `"start": "node server.ts"` (mengandalkan Node TypeScript stripping pada Node 22+) dan `"dev": "tsx server.ts"`. | `firebase` (`^13.4.0`), `firebase-admin` (`^14.6.0`), `@firebase/eslint-plugin-security-rules` tetap ada di `package.json` selama cutover bertahap; baru dihapus pada Tahap 2/6 setelah 0 caller. |
| **Chunk bundle frontend besar** | `vite build` menghasilkan `dist/assets/index-*.js` ~2.53 MB (`> 500 kB` warning dari `jspdf`/`html2canvas`/Firebase). | Penghapusan SDK Firebase pada akhir Tahap 2 + lazy load opsional nanti akan menurunkan ukuran bundle tanpa mengubah UI. |

---

## 4. Risk Register (Daftar Risiko Tahap 0 → Tahap 6)

| ID | Risiko | Probabilitas | Dampak | Strategi Mitigasi |
|---|---|---|---|---|
| **R-01** | **Skema Supabase Aktual Berbeda dengan `schema.sql`** (karena env Supabase `UNSET` di container dan 0 migration file) | Tinggi | Kritis | Wajib jalankan inventarisasi read-only pada database staging/produksi aktual (M0) + ekspor snapshot sebelum menulis/menjalankan migration SQL apa pun. |
| **R-02** | **Lockout Login / Kehilangan Akses Admin saat Cutover Auth** (`campusAuthStore.json` tidak persisten & mapping UID Firebase ≠ UUID Supabase) | Tinggi | Kritis | Pertahankan adaptor login dual sementara selama cutover; mapping eksplisit `legacy_firebase_uid` ↔ `auth.users.id`; uji login/reset password & verifikasi akun `SUPER_ADMIN` di staging sebelum mematikan Firebase. |
| **R-03** | **Kebocoran Data Lintas Pengguna akibat RLS Terbuka** (`USING(true)` di `schema.sql` saat ini) | Tinggi | Kritis | Terapkan migration M2 (revoke `anon` write/private read, RLS per role/ownership, private signed URL) sebelum cutover traffic pengguna ke Supabase. |
| **R-04** | **Race Condition Stok Peminjaman & Bentrok Jadwal Ruangan** saat migrasi dari transaksi Firestore client-side | Sedang | Tinggi | Pindahkan mutasi ke PostgreSQL RPC / transaksi serializable (`SELECT ... FOR UPDATE`, constraint unique/exclusion `tstzrange`), serta uji konkurensi nyata di M3. |
| **R-05** | **Regresi Fitur Lama atau Perubahan UI Tak Disengaja** (`src/App.tsx` 4.216 baris, 11 komponen view) | Sedang | Tinggi | Pertahankan 100% komponen visual, label, rute, format CSV/PDF/QR; lakukan refactor bertahap hanya pada service/hook/API dan jalankan uji regresi tiap tahap. |
| **R-06** | **Provider AI Berbayar Tak Terkendali / Halusinasi Stok & Kebijakan** | Sedang | Tinggi | Wajib token/budget cap, usage logging, capability gating, data grounding langsung dari Supabase (tanpa `INITIAL_*`), sitasi RAG, dan penolakan eksplisit jika bukti kurang. |
| **R-07** | **Kegagalan atau Duplikasi Notifikasi Bot saat Restart** | Tinggi | Sedang | Pindahkan OTP/link/idempotency/outbox ke PostgreSQL (M5), terapkan signature/replay protection webhook, exponential backoff, dan dead-letter log. |
| **R-08** | **Backup Tidak Dapat Dipulihkan Secara Utuh** | Sedang | Tinggi | Pisahkan verifikasi backup DB, Storage object, metadata, SHA-256 checksum, dan lakukan *restore drill* nyata ke environment staging terisolasi (M6). |
