# TAHAP 1 — Analisis Kebutuhan, Arsitektur, Desain Data, Threat Model & Acceptance Criteria

**Proyek:** AI Assistant SARPRAS UNIKHAMS  
**Acuan:** Dokumen Master Google v4.0 (8 Desember 2026)  
**Domain Rencana:** `sarpras.unikhams.ac.id` (belum aktif; `inventaris.unikhams.ac.id` tetap berjalan dan tidak ditimpa)

---

## 1. Analisis Kebutuhan & Asumsi

### A. Tujuan Sistem
Menyediakan layanan pengajuan peminjaman barang, pemesanan ruangan, pertanyaan kebijakan layanan, dan pelaporan kerusakan sarana-prasarana kampus melalui **WhatsApp** (utama) dan **Telegram** (alternatif), yang dikelola terpusat oleh Admin SARPRAS, Petugas SARPRAS, Pimpinan, dan Super Admin melalui **Website Dashboard**.

### B. Peran Pengguna & Hak Akses (RBAC)
1. **Mahasiswa (NIM)** — Mengajukan peminjaman/booking via kanal tertaut, melihat transaksi milik sendiri, melaporkan kerusakan.
2. **Dosen (NIDN)** — Layanan dan kuota sesuai kebijakan dosen.
3. **Staf (NIY / ID Pegawai)** — Layanan dan tugas sesuai unit kerja.
4. **Petugas SARPRAS** — Melakukan verifikasi tiket QR, mencatat serah terima (kondisi awal), mencatat pengembalian (kondisi akhir), serta memperbarui progres perbaikan kerusakan.
5. **Admin SARPRAS** — Mengelola master aset & ruangan, meninjau & menyetujui/menolak permohonan peminjaman serta booking ruangan, menugaskan petugas kerusakan, mengelola impor data, dan mengunduh laporan operasional.
6. **Pimpinan** — Memantau dashboard ringkasan, statistik utilisasi, dan laporan sesuai lingkup tanpa mengubah transaksi operasional secara otomatis.
7. **Super Admin** — Mengelola role pengguna, konfigurasi kebijakan & jam layanan, integrasi kanal, dan meninjau seluruh log audit.

### C. Asumsi & Batasan Tahap 1–2
- Tahap 2 berjalan 100% lokal dengan data dummy di memori/state browser.
- Tidak ada kredensial, API key, token bot, atau data mahasiswa asli yang disimpan atau dikirim ke layanan eksternal.
- Website dashboard diperuntukkan bagi pengelola (Admin, Petugas, Pimpinan, Super Admin); pengguna akhir kampus dilayani lewat WhatsApp/Telegram.

---

## 2. Struktur Proyek Target (Tahap 1 s.d. Produksi)

```text
/
├── docs/                                       # Dokumentasi arsitektur, rules & runbook
├── src/                                        # Frontend React + TypeScript
│   ├── components/                             # Modul layar dashboard
│   ├── data/                                   # Data dummy Tahap 2 (diganti API di Tahap 3+)
│   └── types/                                  # Kontrak tipe data bersama
├── server/ (Tahap 3+)                          # Node.js + TypeScript Express backend (Cloud Run)
│   ├── middleware/                             # Verifikasi Firebase ID Token, RBAC, rate limit
│   ├── routes/                                 # Endpoint REST & webhook WA/Telegram
│   ├── services/                               # Transaksi Firestore, PDF, QR hash, Gemini whitelist
│   └── tests/                                  # Unit, integration, concurrency & security tests
├── firestore.rules (Tahap 3)                   # Default-deny security rules
└── firestore.indexes.json (Tahap 3)            # Indeks komposit query Firestore
```

---

## 3. Desain Layar (Screen Architecture)

1. **Header & Navigasi Samping (Responsif Desktop/Tablet/Ponsel)**
   - Navigasi per modul: *Ringkasan*, *Peminjaman*, *Booking Ruangan*, *Master Aset*, *Kerusakan*, *Impor Data*, *Pengguna & Kanal*, *Laporan & Audit*, *Simulasi Bot*.
   - Pengalih peran demonstrasi (*Admin SARPRAS*, *Petugas SARPRAS*, *Pimpinan*, *Super Admin*) untuk verifikasi RBAC visual.
2. **Ringkasan Operasional**
   - 5 metrik utama dengan angka tabular, antrean persetujuan cepat, daftar pengembalian terlambat, serta status ruangan hari ini.
3. **Manajemen Peminjaman Barang**
   - Tabel dengan filter status & pencarian, panel detail permohonan, pemeriksaan stok otomatis, tombol Setujui/Tolak dengan alasan wajib saat menolak, generator pratinjau Surat Peminjaman PDF & Tiket QR token acak, serta formulir serah terima & pengembalian oleh Petugas.
4. **Booking Ruangan & Anti-Konflik**
   - Daftar ruangan dengan foto & fasilitas, tampilan agenda slot harian, form pengajuan manual, dan mekanisme simulasi *slot lock* untuk menolak bentrok jadwal.
5. **Master Aset**
   - Tabel stok & kondisi, filter kategori, modal/panel detail aset dengan foto, daftar unit bernomor seri (`asset_items`), dan histori peminjaman.
6. **Laporan Kerusakan**
   - Daftar tiket dengan tingkat urgensi, penugasan petugas, pembaruan progres, dan penutupan terverifikasi.
7. **Impor Excel / CSV**
   - Unggah atau muat contoh berkas, preview pemetaan kolom, laporan duplikasi & kesalahan per baris, tanpa memodifikasi data valid jika gagal.
8. **Akun & Tautan Kanal**
   - Tabel identitas NIM/NIDN/NIY (tanpa mengekspos pengenal eksternal mentah), aktivasi akun, dan pengaturan role.
9. **Laporan & Audit Log**
   - Rekap periode/unit, ekspor CSV teraudit, pratinjau cetak laporan resmi, dan tabel audit kronologis.

---

## 4. Model Data Firestore (14 Koleksi Utama)

1. `users`: `uid`, `campusId`, `campusIdType` (`NIM`|`NIDN`|`NIY`), `name`, `unit`, `role`, `accountStatus` (`PENDING_ACTIVATION`|`ACTIVE`|`SUSPENDED`), `channelLinksSummary`. *(Document ID menggunakan Firebase UID, bukan NIM/NIDN/NIY)*.
2. `assets`: `assetCode`, `name`, `category`, `location`, `totalQty`, `availableQty`, `condition`, `status`, `photoUrl`, `requiresSerialTracking`.
3. `asset_items`: `itemCode`, `assetId`, `serialNumber`, `condition`, `location`, `currentStatus`.
4. `borrow_requests`: `requestNo`, `requesterUid`, `items[]`, `startAt`, `dueAt`, `purpose`, `usageLocation`, `notes`, `channelSource`, `status`, `decisionBy`, `decisionAt`, `decisionReason`.
5. `borrow_transactions`: `requestId`, `handoverAt`, `handoverBy`, `conditionBefore`, `returnAt`, `returnBy`, `conditionAfter`, `missingOrDamageNotes`, `status`.
6. `rooms`: `roomCode`, `name`, `building`, `capacity`, `facilities[]`, `status`, `operatingHours`, `photoUrl`.
7. `room_bookings`: `bookingNo`, `roomId`, `requesterUid`, `startAt`, `endAt`, `purpose`, `attendeeCount`, `requestedFacilities[]`, `status`, `decisionBy`, `decisionReason`.
8. `room_slots_locks`: `roomId`, `slotKey` (`YYYY-MM-DD_HHMM-HHMM`), `bookingId`, `lockStatus`, `expiresAt`.
9. `damage_reports`: `reportNo`, `assetId`, `location`, `reporterUid`, `description`, `urgency`, `photos[]`, `assignedTo`, `progressNotes`, `status`.
10. `qr_tickets`: `ticketId`, `tokenHash` (SHA-256), `requestId`, `expiresAt`, `revokedAt`, `usedAt`. *(QR tidak menyimpan PII)*.
11. `channel_links`: `uid`, `channel`, `externalUserIdHash`, `verifiedAt`, `status`. *(Akses dibatasi ketat di backend)*.
12. `notifications`: `recipientUid`, `channel`, `template`, `payloadSummary`, `status`, `attempts`, `sentAt`, `error`.
13. `audit_logs`: `actorUid`, `actorRole`, `action`, `entityType`, `entityId`, `timestamp`, `summaryBefore`, `summaryAfter`.
14. `settings`: `borrowPolicy`, `operatingHours`, `maxLoanDays`, `templates`, `aiFallbackEnabled`.

### Indeks Komposit yang Diperlukan (Tahap 3)
- `borrow_requests`: `(status ASC, createdAt DESC)` dan `(requesterUid ASC, createdAt DESC)`
- `room_bookings`: `(roomId ASC, startAt ASC, status ASC)`
- `damage_reports`: `(urgency DESC, status ASC, createdAt DESC)`
- `audit_logs`: `(entityType ASC, timestamp DESC)` dan `(actorUid ASC, timestamp DESC)`

---

## 5. Spesifikasi Endpoint API Backend (Tahap 3–8)

| Endpoint | Metode | Otorisasi | Fungsi |
| :--- | :--- | :--- | :--- |
| `/webhooks/whatsapp` | `POST` | Signature X-Hub-Signature-256 | Terima pesan WA, cek idempotency key |
| `/webhooks/telegram` | `POST` | Header Secret Token Telegram | Terima update bot Telegram, cek idempotency |
| `/auth/link-channel` | `POST` | Firebase ID Token + OTP/Verifikasi | Tautkan akun kampus ke kanal chat |
| `/assets` | `GET` | Firebase ID Token (All roles) | Pencarian & cek stok aset |
| `/borrow-requests` | `POST` | Verified User | Membuat permohonan pinjam baru |
| `/borrow-requests/:id/decision` | `POST` | Admin SARPRAS | Approval/penolakan + reservasi stok atomik & QR |
| `/borrow-transactions/:id/handover` | `POST` | Petugas SARPRAS | Verifikasi QR & catat serah terima awal |
| `/borrow-transactions/:id/return` | `POST` | Petugas SARPRAS | Catat pengembalian & pulihkan stok |
| `/rooms/availability` | `GET` | Verified User | Cek jadwal kosong, kapasitas & jam operasional |
| `/room-bookings` | `POST` | Verified User | Buat booking dengan transaksi `room_slots_locks` |
| `/damage-reports` | `POST` | Verified User | Buat tiket laporan kerusakan |
| `/reports/export` | `GET` | Admin / Pimpinan / Super Admin | Ekspor rekap + catat ke `audit_logs` |

---

## 6. Diagram Alur Sistem & Transaksi Kritis

```text
[Pengguna WA / Telegram] ---> [HTTPS Webhook Cloud Run]
                                     |
                                     v
                        [Verifikasi Signature & Idempotency]
                                     |
                                     v
                        [Cek Tautan Akun (channel_links)]
                           |                        |
                   Belum Tertaut               Sudah Tertaut
                           v                        v
                 [Alur Verifikasi Aman]     [Gemini API (Whitelist Tools) /
                  (OTP/Email Kampus)         Fallback Form Menu Terstruktur]
                                                    |
                                                    v
                                         [Validasi Aturan Bisnis Backend]
                                                    |
                                                    v
                                         [Simpan PENDING_REVIEW di Firestore]
                                                    |
                                                    v
[Admin SARPRAS di Dashboard] ---> [Tinjau & Putuskan (Manusia)]
                                     |
                            Disetujui (Transaksi Atomik)
                                     |
                                     v
             [Kurangi availableQty + Buat Surat PDF + Tiket QR Hash]
                                     |
                                     v
[Petugas SARPRAS Login] ---> [Scan QR + Cek Fisik] ---> [Catat Serah Terima & Pengembalian]
```

---

## 7. Threat Model & Kontrol Keamanan Wajib

1. **Kebocoran Secret/API Key**: Semua key (Gemini, WA, Telegram) hanya di Google Secret Manager & server backend; tidak pernah ada di bundle frontend, log, atau git.
2. **Akses Lintas Peran / IDOR**: Verifikasi Firebase ID Token di setiap endpoint; mahasiswa hanya dapat mengakses transaksi miliknya; keputusan approval hanya untuk `Admin SARPRAS`.
3. **Race Condition / Stok Negatif & Double Booking**: Seluruh reservasi stok menggunakan `runTransaction` Firestore dan booking ruangan menggunakan kunci dokumen `room_slots_locks` per slot interval.
4. **Prompt Injection & Halusinasi AI**: Gemini dibatasi hanya pada 7 function calling *read/draft* (`get_asset_information`, `check_asset_availability`, `check_room_schedule`, `create_borrow_request_draft`, `get_borrowing_status`, `create_damage_report_draft`, `answer_policy_faq`). AI tidak memiliki akses `approve/reject`, ubah master aset, atau ubah role.
5. **Pemalsuan / Pemakaian Ulang QR**: QR hanya memuat token acak; backend menyimpan `tokenHash` (SHA-256), `expiresAt`, `revokedAt`, dan `usedAt`. Petugas wajib login saat memindai, dan QR bukan bukti serah terima sampai petugas mencatat kondisi barang.
6. **Webhook Retry Ganda**: Setiap event webhook dicek dengan `idempotencyKey` sebelum membuat dokumen transaksi.
7. **Kegagalan Layanan AI**: Tersedia formulir terstruktur (*fallback form*) di web/menu bot agar layanan tetap berjalan saat kuota habis atau model timeout.
8. **Privasi & UU PDP**: NIM/NIDN/NIY tidak dijadikan document ID publik; pengenal eksternal WA/Telegram terisolasi di `channel_links`; data sensitif mahasiswa tidak dikirim ke Gemini free tier tanpa persetujuan kebijakan kampus.

---

## 8. Acceptance Criteria (Tahap 1 & Tahap 2)

- [x] Dokumen arsitektur, model 14 koleksi Firestore, endpoint API, diagram alur, dan threat model tersusun lengkap dalam Bahasa Indonesia.
- [x] Prototipe dashboard web responsif (desktop, tablet, ponsel) dapat dijalankan lokal menggunakan data dummy.
- [x] Alur Peminjaman lengkap (daftar, detail, setujui -> terbit Surat PDF & Tiket QR, tolak dengan alasan, serah terima petugas, pengembalian petugas, dan form manual fallback).
- [x] Alur Booking Ruangan menampilkan jadwal dan menolak bentrok slot (*slot lock*).
- [x] Master Aset menampilkan foto, rincian unit seri, stok, kondisi, dan histori.
- [x] Laporan Kerusakan mendukung penugasan petugas, pembaruan progres, dan penutupan tiket.
- [x] Impor Excel/CSV menampilkan preview, deteksi duplikasi, dan laporan baris gagal tanpa merusak data yang ada.
- [x] Manajemen Pengguna & Audit Log mencatat seluruh aksi kritis dan membedakan hak akses peran.
- [x] Tidak ada API key, secret, deployment berbayar, atau klaim integrasi palsu.
