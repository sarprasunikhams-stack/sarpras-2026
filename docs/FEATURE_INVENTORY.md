# FEATURE INVENTORY & RBAC MATRIX — AI ASSISTANT SARPRAS UNIKHAMS (TAHAP 0)

Tanggal Inventarisasi: 14 Desember 2026  
Sumber Verifikasi: `src/App.tsx`, `src/components/*`, `src/types/sarpras.ts`, `server.ts`, `server/*`, `src/services/*`, `src/utils/*`, `firestore.rules`, `supabase/schema.sql`

---

## 1. Identitas Kampus & Pengaturan Sistem (`src/config/campusIdentity.ts`)
- **Nama Resmi:** Universitas Islam KH Achmad Muzakki Syah (`UNIKHAMS`)
- **Brand Singkat:** `SARPRAS UNIKHAMS`
- **Alamat:** JL Manggar 139A Gebang, Patrang, Jember
- **Kepala SARPRAS:** Husni Marzuki Sadali, S.Pd (`NIY-2017008`, `sarprasunikhams@gmail.com`)
- **Jam Layanan Tatap Muka:** Senin–Jumat, 07:30–16:00 WIB

---

## 2. Layar Autentikasi & Mode Akses (`src/App.tsx`)

| Alur / Tab UI | Komponen & File | Status Saat Ini | Target Blueprint |
|---|---|---|---|
| **Login ID Kampus (NIM/NIDN/NIY + Password)** | `src/App.tsx` → `POST /api/auth/campus/login` (`server/campusAuth.ts`) | **Berfungsi (Store JSON lokal)** — Memakai `scrypt` + HMAC token `sarp1.*`, namun file JSON lokal rentan hilang. | Supabase Auth / PostgreSQL persisten + token sesi standar. |
| **Registrasi Akun Kampus** | `src/App.tsx` → `POST /api/auth/campus/register` | **Berfungsi (Store JSON lokal)** — Status awal `PENDING_ACTIVATION` (menunggu ACC Admin). | Registrasi ke Supabase Auth + baris profil `public.users`. |
| **Reset Password dengan Kode Admin** | `src/App.tsx` → `POST /api/auth/campus/reset-password` + `reset-token` | **Berfungsi (Store JSON lokal)** — Single-use code berumur terbatas + brute-force limit. | Simpan token reset ter-hash di PostgreSQL + Supabase Auth admin reset/recovery. |
| **Bootstrap Perdana Super Admin (`NIY-2017008`)** | `src/App.tsx` → `GET bootstrap-status` & `POST bootstrap-setup` | **Berfungsi (Store JSON lokal)** — Opsional `SUPER_ADMIN_BOOTSTRAP_PASSCODE`. | Bootstrap server-side aman ke Supabase Auth & `public.users`. |
| **Masuk dengan Google** | `src/App.tsx` → `signInWithGoogle()` (`firebase/auth`) | **Masih Firebase Auth** (meski tombol UI bertuliskan *"Masuk dengan Google (Supabase Auth)"*). | Migrasi penuh ke `supabase.auth.signInWithOAuth({ provider: 'google' })`. |
| **Ganti / Set Password Kampus (Modal)** | `src/App.tsx` (L4067–4212) → `/change-password` & `/bind-password` | **Berfungsi (Store JSON lokal)** — Mencabut sesi lama via `tokenVersion`. | Sinkron dengan Supabase Auth + PostgreSQL `token_version`/session revoke. |
| **Halaman Menunggu Aktivasi (`PENDING_ACTIVATION` / `SUSPENDED`)** | `src/App.tsx` (L3596–3641) | **Berfungsi** — Memblokir dashboard operasional kecuali `ACTIVE`. | Dipertahankan + penegakan serupa di backend & RLS. |
| **Mode Pratinjau Lokal (Tanpa Login)** | `src/App.tsx` (`localPreviewMode`) | **Berfungsi** — Memakai `INITIAL_*` dari `src/data/mockData.ts`. | Diisolasi khusus mode demo/development browser; dilarang di endpoint backend produksi. |

---

## 3. Inventaris 11 Menu Navigasi Utama (`src/components/Layout.tsx` & `src/types/sarpras.ts`)

Seluruh 11 rute `NavSection` beserta label, badge notifikasi, dan sub-fiturnya **wajib dipertahankan**:

| No | `NavSection` | Label Sidebar | Judul Header | Komponen | Fitur & Sub-Modul Terverifikasi |
|---|---|---|---|---|---|
| 1 | `overview` | `Ringkasan` | `Ringkasan Operasional` | `OverviewDashboard.tsx` | KPI stok aset, peminjaman menunggu/aktif/terlambat, booking ruangan hari ini, kerusakan terbuka, pengadaan menunggu ACC, tautan cepat inspeksi peminjaman & navigasi modul. |
| 2 | `borrowings` | `Peminjaman` | `Peminjaman Barang` | `BorrowingsView.tsx` | Antrean permohonan (`PENDING_REVIEW`, `APPROVED`, `HANDED_OVER`, `OVERDUE`, `RETURNED`, `REJECTED`), buat pengajuan manual, edit/hapus permohonan, ACC/Tolak Admin, ringkas permohonan via AI (`/api/ai/summarize-request`), cetak **Surat Persetujuan PDF**, generate/perpanjang/cabut **Tiket QR**, scanner QR (`RealQrScanner.tsx`), form Serah Terima & Pengembalian barang, cetak batch semua surat & QR PDF. |
| 3 | `rooms` | `Booking Ruangan` | `Booking Ruangan & Slot Lock` | `RoomsView.tsx` | Katalog ruangan kampus (CRUD ruangan, status `TERSEDIA`/`PEMELIHARAAN`/`NONAKTIF`, jam operasional, kapasitas, fasilitas), kalender/jadwal ketersediaan slot, ajukan booking, edit/hapus booking, ACC/Tolak Admin, Reschedule (pindah lock slot), Cancel (rilis lock slot), indikator anti double-booking (`room_slots_locks`). |
| 4 | `assets` | `Master Aset` | `Master Aset & Inventaris` | `AssetsView.tsx` | Manajemen Master Aset (CRUD, 18 field UNIKHAMS: No Inventaris, Kode Barang, NUP/Reg, Nama, Merk/Spek, Kategori, Ruangan, PIC, Jumlah Total/Tersedia, Satuan, Harga Satuan/Total, Kondisi, Tahun Perolehan, Sumber Dana, Status, Label QR, Keterangan), cetak label QR satuan/batch PDF, manajemen Unit Individual bernomor seri (`asset_items`), tombol pintas ke `Impor Excel`. |
| 5 | `procurement` | `Pengadaan Barang` | `Usulan Pengadaan Barang Baru` | `ProcurementView.tsx` | Pengajuan usulan pengadaan (tahun anggaran, sumber dana, urgensi, justifikasi, multi-baris item RAB & subtotal otomatis), edit/hapus usulan, persetujuan ACC/Tolak (`ADMIN_SARPRAS` / `PIMPINAN` / `SUPER_ADMIN`), cetak **Surat Usulan Pengadaan & RAB PDF**, realisasi pengadaan `APPROVED` → `COMPLETED` (menambah master aset baru). |
| 6 | `damage` | `Laporan Kerusakan` | `Laporan Kerusakan` | `DamageReportsView.tsx` | Buat laporan kerusakan (aset/ruangan, deskripsi, urgensi `RENDAH`/`SEDANG`/`TINGGI`/`KRITIS`, info lampiran foto ≤ 2 MB), edit/hapus laporan, penugasan petugas (`ASSIGNED`), pembaruan progres perbaikan & bukti perbaikan (`IN_PROGRESS`, `VERIFICATION`), verifikasi penutupan atau rework (`CLOSED` / `ASSIGNED`). |
| 7 | `import` | `Impor Excel` | `Impor Data Excel` | `ImportDataView.tsx` | Impor file `.xlsx`, `.xls`, `.csv`, `.tsv` (maks 2 MB, deteksi delimiter `;`/`,`), auto-deteksi tipe (`PENGGUNA`, `ASET`, `RUANGAN`) & format khusus 18-kolom Inventaris UNIKHAMS (kode slash, parsing Rupiah), pemetaan kolom manual, sanitasi formula injection, penghapusan kolom sensitif (password/PIN/token), validasi server `/api/validate/import`, unduh template & CSV baris gagal, commit & auto-sync aset ke Supabase (`/api/supabase/sync-assets`). |
| 8 | `users` | `Pengguna & Kanal` | `Akun, Identitas & Tautan Kanal` | `UsersView.tsx` | Direktori pengguna kampus (`NIM`/`NIDN`/`NIY`), filter status & role, aktivasi/penangguhan akun (`ACTIVE`, `PENDING_ACTIVATION`, `SUSPENDED`), ubah role (`SUPER_ADMIN`), edit profil & hapus akun, tambah user demo, terbitkan kode reset password (`admin`), buat tantangan OTP 6 digit tautan WhatsApp/Telegram (`/api/channels/link-challenge`), tombol simulasi toggle kanal, sinkronisasi direktori kampus. |
| 9 | `reports` | `Laporan & Audit` | `Rekap Laporan & Log Audit` | `ReportsAuditView.tsx` | Filter rentang tanggal, ekspor **6 kategori CSV aman (anti-formula-injection)**: `PEMINJAMAN`, `BOOKING_RUANG`, `INVENTARIS_ASET`, `KERUSAKAN`, `PENGADAAN`, `AUDIT_TRAIL`, cetak **Laporan Eksekutif PDF**, lihat kronologi `audit_logs`, buat & unduh **Backup JSON + SHA-256 checksum** (`/api/backup/export`), verifikasi & pulihkan backup (`/api/backup/verify-restore`), panel koneksi/test/ekspor/sync Supabase & unduh SQL Skema (`supabaseSchemaSql.ts`). |
| 10 | `simulator` | `Simulasi Bot` | `Simulasi Percakapan Bot & Fallback` | `BotSimulatorView.tsx` | Simulasi chat sebagai akun kampus lewat kanal `WHATSAPP`, `TELEGRAM`, atau `DASHBOARD_FALLBACK`, toggle simulasi gangguan AI → **Form Terstruktur Fallback** (draf pinjam & draf lapor kerusakan), tampilan kartu konfirmasi draf sebelum simpan, badge engine AI aktif + tombol pintas ke `Pilihan AI`, riwayat webhook/notifikasi terbaru. |
| 11 | `ai-provider` | `Pilihan AI` | `Pilihan Engine & Model AI` | `AiProviderView.tsx` | Katalog 6 provider AI (`gemini`, `deepseek`, `claude`, `openai`, `groq`, `custom`), pencarian provider/model, status konfigurasi env server, pemilihan varian model & gaya respons (`RINGKAS`, `STANDAR`, `DETAIL`), simpan ke `localStorage` + sinkronisasi default server (`POST /api/ai/provider` untuk staff/admin), navigasi cepat ke `Simulasi Bot`. |

---

## 4. Matriks Peran (RBAC) — 7 Role Resmi

Ditemukan pada `src/types/sarpras.ts`, `firestore.rules`, `server/firebaseRbac.ts`, `server/campusAuth.ts`, dan `server.ts`:

| Role | Kategori | Ringkasan Hak Akses Terverifikasi Saat Ini | Aturan Wajib Blueprint |
|---|---|---|---|
| `MAHASISWA` | Pemohon / Pelapor | Melihat profil sendiri, aset/ruangan `ACTIVE`, mengajukan pinjam/booking/kerusakan/pengadaan milik sendiri, melihat transaksi milik sendiri, membatalkan booking `PENDING_REVIEW` milik sendiri, mengakses AI read-only/draft sesuai kepemilikan. | Tidak pernah boleh melihat data transaksi/PII user lain (IDOR blocked). |
| `DOSEN` | Pemohon / Pelapor | Sama dengan pemohon/pelapor aktif (identitas `NIDN`), batas kepemilikan transaksi pribadi. | Sama dengan `MAHASISWA` + unit dosen. |
| `STAF` | Pemohon / Pelapor | Sama dengan pemohon/pelapor aktif (identitas `NIY`/staf), dapat menerima penugasan unit atau eskalasi non-admin sesuai kebijakan. | Sama dengan `MAHASISWA`/`DOSEN` kecuali dipromosikan. |
| `PETUGAS_SARPRAS` | Operasional Lapangan (`STAFF_ROLES`) | Membaca direktori user & transaksi operasional; verifikasi QR (`/api/validate/qr-token`); catat serah terima & pengembalian (`/handover`, `/return`); update stok tersedia & histori aset saat handover/return; update progres perbaikan kerusakan (`IN_PROGRESS`, `VERIFICATION`); akses ringkasan AI & ganti engine AI server. **Tidak boleh** ACC/Tolak permohonan, tutup tiket kerusakan, hapus master, atau ubah status/role user. | Pemisahan tegas antara operator serah-terima vs pengambil keputusan persetujuan (`ADMIN_SARPRAS`). |
| `ADMIN_SARPRAS` | Pengelola Utama (`ADMIN_ROLES`) | Semua akses `PETUGAS_SARPRAS` + kelola Master Aset, Unit Aset, Ruangan; ACC/Tolak Peminjaman & terbitkan/cabut/perpanjang QR; ACC/Tolak/Reschedule/Cancel Booking Ruangan; assign petugas & tutup/rework Laporan Kerusakan; ACC/Tolak & Realisasi Pengadaan; Impor Excel/CSV; aktivasi/suspend/edit/reset password/hapus user non-SuperAdmin; terbitkan OTP kanal untuk user; lihat Audit Log & ekspor/pulihkan Backup; daftar webhook Telegram. **Tidak boleh** mempromosikan/mengubah role ke `ADMIN_SARPRAS`/`SUPER_ADMIN`. | Seluruh aksi admin diverifikasi server-side + tercatat append-only di `audit_logs`. |
| `PIMPINAN` | Eksekutif & ACC Pengadaan | Membaca direktori user, seluruh transaksi peminjaman, booking, laporan kerusakan, audit log, serta menyetujui/menolak usulan pengadaan (`PENDING_REVIEW` → `APPROVED`/`REJECTED`) & cetak laporan eksekutif. **Tidak boleh** mengubah master aset/ruangan, user, atau melakukan handover barang. | Fokus pengawasan laporan & persetujuan pengadaan. |
| `SUPER_ADMIN` | Administrator Sistem Tertinggi | Seluruh hak `ADMIN_SARPRAS` & `PIMPINAN` + satu-satunya role yang boleh mengubah role pengguna (`MAHASISWA`..`SUPER_ADMIN`), bootstrap sistem, konfigurasi global/provider AI & keamanan. Akun `NIY-2017008` dilindungi dari downgrade/hapus diri sendiri. | Wajib audit penuh & MFA (bila tersedia pada fase Supabase Auth). |

---

## 5. Inventaris Seluruh Endpoint Backend Express (`server.ts` — 45 Route)

### 5.1 Kesehatan, Konfigurasi & Auth (12 Route)
| Method & Path | Auth & RBAC Saat Ini | Perilaku Saat Ini | Target Blueprint |
|---|---|---|---|
| `GET /api/health` | Publik | Mengembalikan `{ ok: true, mode: 'development-firebase', projectId }` | Ubah ke status Supabase & versi layanan (tanpa bocor secret). |
| `GET /api/supabase/client-config` | Publik | Mengembalikan `{ configured, serverConfigured, url, anonKey }` | Pertahankan (hanya public URL & `anon` key). |
| `GET /api/supabase/health` | Publik (Saat ini!) | Probe tabel `settings` dan bucket `sarpras-exports` via anon & service key | **Batasi/audit:** jangan ekspos detail probe `serviceProbe` ke publik/anon; gunakan auth admin atau ringkasan aman. |
| `POST /api/auth/verify` | `verifyToken` + `requireActiveUser` | Verifikasi Firebase/Campus token dan kembalikan profil | Verifikasi Supabase JWT + profil `public.users`. |
| `GET /api/auth/campus/bootstrap-status` | Publik | Cek status bootstrap `NIY-2017008` di `campusAuthStore` | Cek status bootstrap di PostgreSQL/Supabase Auth. |
| `POST /api/auth/campus/bootstrap-setup` | Publik (1x + opsional passcode) | Set password perdana Super Admin di JSON lokal | Simpan aman ke Supabase Auth + `public.users`. |
| `POST /api/auth/campus/register` | Publik | Daftar akun kampus ke `campusAuthStore.json` | Buat akun Supabase Auth + baris `PENDING_ACTIVATION` di `public.users`. |
| `POST /api/auth/campus/login` | Publik (Rate-limited 5x) | Login NIM/NIDN/NIY → token HMAC `sarp1.*` | Verifikasi ke Supabase Auth / resolusi `campus_id → email` + keluarkan sesi Supabase. |
| `POST /api/auth/campus/reset-password` | Publik (Rate-limited) | Reset password dengan kode 1x pakai dari admin | Konsumsi hash token di PostgreSQL + update password Supabase Auth. |
| `POST /api/auth/campus/change-password` | Active User, Non-AI | Ubah password sendiri & naikkan `tokenVersion` | Update password di Supabase Auth + revoke sesi di DB. |
| `POST /api/auth/campus/bind-password` | Active User, Non-AI | Tautkan NIM/NIDN/NIY + password untuk user Google | Tautkan `campus_id` & kredensial password ke Supabase Auth user yang sama. |
| `POST /api/auth/campus/reset-token` | `ADMIN_ROLES`, Non-AI | Terbitkan kode reset sementara di memory/JSON | Simpan SHA-256 hash kode reset + expiry di PostgreSQL. |

### 5.2 Manajemen Direktori User & Validasi Domain (16 Route)
| Method & Path | Auth & RBAC | Perilaku Saat Ini | Target Blueprint |
|---|---|---|---|
| `POST /api/auth/campus/admin-status` | `ADMIN_ROLES`, Non-AI | Update `accountStatus` & `role` di JSON lokal | Update atomik di PostgreSQL + Supabase Auth metadata/ban + audit log. |
| `POST /api/auth/campus/admin-profile` | `ADMIN_ROLES`, Non-AI | Update profil user di JSON lokal | Update `public.users` + audit log. |
| `POST /api/auth/campus/admin-delete` | `ADMIN_ROLES`, Non-AI | Hapus user non-SuperAdmin di JSON lokal | Nonaktifkan/hapus aman via Supabase Admin API + cek transaksi aktif. |
| `POST /api/auth/campus/sync-directory` | `ADMIN_ROLES`, Non-AI | Batch sync max 500 user ke JSON lokal | Sinkronisasi terotorisasi ke `public.users`. |
| `GET /api/auth/campus/directory` | `DIRECTORY_READ_ROLES` | List user dari JSON lokal (tanpa hash) | Query `public.users` dengan kolom minimum & filter role. |
| `POST /api/validate/borrow-request` | Active User | Validasi payload pinjam saja | Jadikan endpoint pembuatan transaksi peminjaman atau validasi backend penuh. |
| `POST /api/validate/room-booking` | Active User | Validasi payload booking saja | Gabung dengan validasi kalender/Asia-Jakarta & overlap DB. |
| `POST /api/validate/qr-token` | `STAFF_ROLES` | Cek `tokenPreview` dari request body vs `providedToken` | Verifikasi hash SHA-256 langsung ke tabel `qr_tickets` di DB! |
| `POST /api/borrow-requests/:id/decision` | `ADMIN_ROLES`, Non-AI | **Stub** validasi keputusan `APPROVED`/`REJECTED` | Eksekusi transaksi PostgreSQL: kunci stok (`FOR UPDATE`), terbit hash QR, audit log. |
| `POST /api/borrow-transactions/:id/handover` | `STAFF_ROLES`, Non-AI | **Stub** validasi QR + `conditionBefore` | Eksekusi transaksi PostgreSQL: verifikasi/tandai `used_at` QR, catat `borrow_transactions`, audit. |
| `POST /api/borrow-transactions/:id/return` | `STAFF_ROLES`, Non-AI | **Stub** validasi `conditionAfter` | Eksekusi transaksi PostgreSQL: kembalikan `available_qty`, update `asset_items`, audit. |
| `POST /api/qr-tickets/:id/revoke` | `ADMIN_ROLES`, Non-AI | **Stub** validasi ID tiket | Update `revoked_at` di tabel `qr_tickets` + audit log. |
| `GET /api/rooms/availability` | Active User | Membaca `INITIAL_ROOMS` & `INITIAL_SLOT_LOCKS` (mock!) | Query `rooms` & `room_slots_locks` aktual di PostgreSQL. |
| `POST /api/room-bookings` | Active User | **Stub** validasi payload booking | Insert `room_bookings` + cek kapasitas/kalender/jam operasional & overlap di PostgreSQL. |
| `POST /api/room-bookings/:id/decision` | `ADMIN_ROLES`, Non-AI | **Stub** validasi keputusan booking | Transaksi DB: ACC (kunci slot exclusion/lock) atau Reject (rilis lock). |
| `POST /api/room-bookings/:id/reschedule` | `ADMIN_ROLES`, Non-AI | **Stub** validasi jadwal baru | Transaksi DB: rilis lock lama, kunci lock baru atomik tanpa overlap. |
| `POST /api/room-bookings/:id/cancel` | `ADMIN_ROLES`, Non-AI | **Stub** validasi alasan pembatalan | Transaksi DB: set `CANCELLED` + rilis lock slot (termasuk pembatalan pemilik saat `PENDING_REVIEW`). |
| `POST /api/damage-reports` | Active User | **Stub** validasi deskripsi & lampiran | Insert `damage_reports` (+ signed upload Storage bila ada foto). |
| `POST /api/damage-reports/:id/assign` | `ADMIN_ROLES`, Non-AI | **Stub** validasi `staffUid` | Update penugasan petugas terverifikasi di PostgreSQL + histori status. |
| `POST /api/damage-reports/:id/progress` | `STAFF_ROLES`, Non-AI | **Stub** validasi status & catatan | Update progres & bukti perbaikan di PostgreSQL + histori. |
| `POST /api/damage-reports/:id/verify-close` | `ADMIN_ROLES`, Non-AI | **Stub** validasi `CLOSE`/`REWORK` | Update verifikasi penutupan/rework + audit log. |

### 5.3 AI Multi-Provider, Webhook Bot, Impor & Backup (17 Route — total 49 route termasuk sub-route di atas)
| Method & Path | Auth & RBAC | Perilaku Saat Ini | Target Blueprint |
|---|---|---|---|
| `GET /api/ai/providers` | Publik (Saat ini) | Katalog 6 provider & status env | Tetap aman (hanya metadata `configured: boolean`, tanpa API key); sinkron dari DB `ai_provider_configs`. |
| `POST /api/ai/provider` | `STAFF_ROLES`, Non-AI | Ubah `serverActiveAiConfig` di **memori proses** | Simpan persisten ke DB (`ai_provider_configs`), dukung primary/fallback/capability & budget policy. |
| `POST /api/ai/assistant` | Active User | Panggil 6 provider + 7 whitelist tool; **pakai `body.assets` atau `INITIAL_*`!** | Query data SARPRAS & RAG `ai_knowledge_chunks` langsung dari PostgreSQL sesuai role + log ke `ai_conversation_logs` & `ai_usage_logs`. |
| `POST /api/ai/summarize-request` | `STAFF_ROLES` | Ringkas permohonan pakai provider aktif | Ambil data permohonan dari DB + catat usage AI. |
| `POST /api/webhooks/telegram` | Secret header `x-telegram-bot-api-secret-token` | Proses pesan via memory `Map` + reply `sendMessage` | Validasi secret/replay + state PostgreSQL + outbox queue. |
| `GET /api/webhooks/whatsapp` | `hub.verify_token` | Verifikasi challenge webhook Meta | Pertahankan + validasi token per environment. |
| `POST /api/webhooks/whatsapp` | HMAC `x-hub-signature-256` | Proses pesan via memory `Map` + reply Graph API | Validasi HMAC/replay + state PostgreSQL + outbox queue. |
| `POST /api/channels/link-challenge` | Active User (Admin utk target lain), Non-AI | Buat OTP 6 digit di memory `Map` | Simpan hash SHA-256 OTP + expiry + max attempt di PostgreSQL. |
| `POST /api/channels/verify-otp` | Active User | Verifikasi OTP di memory `Map` | Verifikasi OTP hash one-time use di PostgreSQL & tulis `channel_links`. |
| `POST /api/notifications/dispatch` | `STAFF_ROLES` | **Bug:** kirim dengan penerima `''` kosong & simpan ke array memori | Ambil chat ID/nomor dari `channel_links` `VERIFIED` di DB → masukkan ke `notification_queue` worker (retry + dead-letter). |
| `GET /api/notifications/recent` | `STAFF_ROLES` | Kembalikan 25 item array memori `outboundNotifications` | Query `notification_delivery_logs` / `notification_queue` dari PostgreSQL. |
| `GET /api/channels/telegram/status` | `ADMIN_ROLES` | Cek `getWebhookInfo` + summary memori | Gabungkan status webhook + statistik antrean & link DB. |
| `POST /api/channels/telegram/setup-webhook` | `ADMIN_ROLES`, Non-AI | Daftarkan URL webhook ke Telegram API | Pertahankan + audit log. |
| `POST /api/validate/import` | `ADMIN_ROLES`, Non-AI | Validasi max 1.000 baris impor | Tambah eksekusi commit atomik ke PostgreSQL (`assets`, `rooms`, `users`). |
| `POST /api/supabase/sync-assets` | `ADMIN_ROLES`, Non-AI | Sinkron batch aset ke Supabase via `supabaseAdmin` | Jadikan jalur standar impor/sync aset dengan constraint unik. |
| `POST /api/backup/export` | `ADMIN_ROLES`, Non-AI | Buat JSON bundle + SHA-256 dari payload body browser | Buat backup langsung dari snapshot PostgreSQL & Storage di backend + simpan manifest & checksum. |
| `POST /api/backup/verify-restore` | `ADMIN_ROLES`, Non-AI | Validasi integritas JSON & SHA-256 checksum | Pertahankan + tambah alur uji restore terisolasi & perbandingan row count. |

---

## 6. Inventaris Ekspor, Cetak PDF & QR Code
- **6 Kategori Ekspor CSV (`src/utils/backupReportEngine.ts`):** `PEMINJAMAN`, `BOOKING_RUANG`, `INVENTARIS_ASET`, `KERUSAKAN`, `PENGADAAN`, `AUDIT_TRAIL` (semua UTF-8 BOM `\uFEFF` dan anti-formula-injection).
- **3 Generator PDF (`src/utils/borrowPdfGenerator.ts`):**
  1. `downloadOfficialBorrowPdf` — Surat Persetujuan Peminjaman Aset + QR Tiket Digital.
  2. `downloadAllBorrowLettersAndQrsPdf` — Batch semua surat & QR peminjaman.
  3. `downloadProcurementProposalPdf` — Surat Usulan Pengadaan Barang & Rincian RAB untuk ACC Pimpinan.
  4. `downloadExecutiveReportPdf` (di `ReportsAuditView` / `borrowPdfGenerator.ts`) — Rekap Laporan Eksekutif SARPRAS.
- **Label QR Inventaris:** Generate QR Matrix via `qrcode` (`realQrEngine.ts`) & scan kamera/upload gambar via `jsqr` (`RealQrScanner.tsx`).
