# RELEASE CHECKLIST — AI ASSISTANT SARPRAS UNIKHAMS

Dokumen gerbang penerimaan akhir sesuai **Blueprint Perubahan & Penyempurnaan SARPRAS UNIKHAMS (Tahap 6 — QA dan Release)**.

## 1. Build, Typecheck & Automated Verification

| Pemeriksaan | Command | Status Terakhir |
|---|---|---|
| Production Build | `npm run build` / `compile_applet` | Wajib Lulus (`exit 0`) |
| TypeScript Typecheck & Lint | `npm run lint` (`tsc --noEmit`) | Wajib Lulus (`exit 0`) |
| Full Integration & Security Test Suite | `npm test` (`tsx --test tests/sarpras.test.ts`) | Wajib Lulus 100% |

## 2. Matriks Penerimaan Teknis Blueprint (Halaman 8–10)

- [x] **Backend Tunggal Supabase**: Seluruh operasi operasional, sesi kampus, webhook, AI config/RAG/usage, dan outbox memakai Supabase/PostgreSQL. Nol panggilan runtime Firebase/Firestore.
- [x] **RLS & Least-Privilege (`0001`–`0006`)**:
  - Tidak ada policy `USING(true)` atau `WITH CHECK(true)` pada tabel data privat.
  - Role `anon` dicabut pada tabel operasional privat.
  - Kolom terenkripsi `channel_links.external_id_enc` tidak dapat di-`SELECT` oleh role `authenticated`.
  - `audit_logs` dilindungi trigger `trg_audit_logs_immutable` (append-only).
- [x] **Autentikasi & RBAC Server-Side**:
  - Login Supabase Auth (`auth.users.id`) & Standar ID Kampus (`scrypt` + HMAC token) tervalidasi di server.
  - Role dari browser tidak pernah dipercaya; verifikasi role & `account_status === 'ACTIVE'` dilakukan di middleware server.
  - AI/Bot tidak pernah diizinkan menyetujui/menolak permohonan atau mem-bypass approval (`rejectAiTriggeredAction`).
- [x] **Integritas Domain & Konkurensi (`0003`)**:
  - Inventaris: kode aset unik, FK `asset_items -> assets`, konsistensi `total_qty >= available_qty >= 0`, mutasi stok & stock opname.
  - Peminjaman & QR: atomic lock `rpc_approve_borrow_atomic`, QR opaque token (`SARPRAS-TK-*`), single-use handover, anti-replay, expiry & pencabutan.
  - Booking Ruangan: validasi kalender & zona waktu `Asia/Jakarta`, exclusion constraint anti-overlap, slot lock release pada pembatalan.
  - Kerusakan & Pengadaan: relasi aset/ruangan, SLA & penugasan petugas, histori RAB/vendor/realisasi, dan pembuatan aset terkontrol tanpa duplikasi.
- [x] **Platform AI Multi-Provider & RAG (`0004`)**:
  - Mendukung Google Gemini, OpenAI, Anthropic Claude, DeepSeek, Groq, dan OpenAI-compatible dengan konfigurasi persisten di database.
  - API key hanya berada di environment/secret server; tidak pernah dikirim ke browser atau disimpan di tabel DB.
  - Model tanpa dukungan tool calling/JSON/embedding (seperti `deepseek-reasoner`) ditandai eksplisit di capability matrix dan ditolak pada workflow yang mensyaratkannya.
  - Fallback otomatis hanya pada error layak coba ulang (`429`/timeout/`5xx`), tidak pernah silent fallback pada error auth/config (`401`/`403`).
  - Konteks AI diambil langsung dari Supabase setelah otorisasi (nol fallback `INITIAL_*`).
  - RAG menerapkan ACL dokumen sesuai role, filter status `PUBLISHED`, sitasi sumber, penolakan saat sumber tidak cukup, serta isolasi percakapan/feedback per pengguna.
- [x] **Telegram & WhatsApp Hardening (`0005`)**:
  - Verification header secret (`X-Telegram-Bot-Api-Secret-Token`) & HMAC (`X-Hub-Signature-256`).
  - Replay protection via timestamp window (`validateWebhookReplayTimestamp`) + `webhook_processed_events` persisten lintas restart.
  - OTP salted hash, expiry 10 menit, one-time use, dan lockout brute-force (maks 5 kali gagal).
  - Resolusi penerima hanya dari `channel_links` terverifikasi (enkripsi AES-256-GCM `external_id_enc`); browser dilarang mengirim chat ID/nomor tujuan bebas.
  - Queue `notification_outbox` persisten dengan idempotency key, exponential backoff retry, dan status `DEAD_LETTER`.
  - Notifikasi persetujuan QR hanya mengirim token opaque aman (`SARPRAS-TK-*`), tanpa PII lengkap.

## 3. Regresi UI Desktop & Mobile (Semua Fitur Lama Dipertahankan)

Verifikasi manual & otomatis pada viewport Desktop (`>= 1280px`) dan Mobile (`375px`):

- [ ] **Overview Dashboard** (`overview`): ringkasan KPI, antrean tugas admin/petugas, tidak ada overflow horizontal di mobile.
- [ ] **Master Aset & Unit** (`assets`): filter, tambah/edit aset, kode unik, mutasi, stock opname, cetak label QR aset.
- [ ] **Ruangan & Jadwal** (`rooms`): ketersediaan slot `Asia/Jakarta`, pengajuan booking, reschedule, pembatalan, anti-overlap.
- [ ] **Peminjaman & Scan QR** (`borrowings`): pengajuan, persetujuan admin, cetak surat resmi PDF + QR, scan QR kamera/manual (`RealQrScanner`), serah terima, pengembalian.
- [ ] **Laporan Kerusakan** (`damage_reports`): lapor kerusakan, unggah bukti ke private Storage, penugasan petugas, update progres & penyelesaian.
- [ ] **Pengadaan** (`procurement`): usulan RAB, persetujuan pimpinan, input penawaran vendor, realisasi menjadi aset inventaris.
- [ ] **Manajemen Pengguna & Kanal** (`users`): daftar pengguna, aktivasi/suspensi, ubah role (Super Admin), pembuatan OTP Telegram/WhatsApp, daftar antrean link.
- [ ] **Simulator Bot & Asisten AI** (`bot_simulator`): pilih kanal, kirim pertanyaan dengan data live Supabase, tampilkan sitasi dokumen RAG, rating feedback 1–5, konfirmasi draf pinjam/kerusakan.
- [ ] **Pengaturan AI Multi-Provider** (`ai_provider`): pilih primary & fallback provider/model, capability badge, batas token/timeout/budget, tombol Uji Koneksi Nyata.
- [ ] **Laporan, Audit & Backup** (`reports_audit`): ekspor laporan CSV/PDF berfilter, audit log append-only, ekspor backup SHA-256 & verifikasi simulasi restore.
- [ ] **Impor Data Massal** (`import_data`): validasi CSV/Excel di server (`/api/validate/import`) & commit ke Supabase.

## 4. Gerbang Persetujuan Pemilik Proyek (Wajib Sebelum Cutover Produksi)

1. [ ] Backup penuh database produksi saat ini sudah diunduh & checksum SHA-256 terverifikasi.
2. [ ] Urutan migration `0001` s.d. `0006` sudah lulus uji pada project/branch **Staging** Supabase nyata dan hasil `row count` + RLS test (2 user berbeda role) tercatat.
3. [ ] Secrets produksi (`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `CHANNEL_HASH_SALT`, `CHANNEL_ENCRYPTION_KEY`, API key AI provider, token Telegram/WhatsApp) sudah dikonfigurasi di secret manager server.
4. [ ] **Persetujuan eksplisit pemilik proyek** telah diperoleh sebelum mengeksekusi migration ke database produksi atau menonaktifkan proyek Firebase lama.
