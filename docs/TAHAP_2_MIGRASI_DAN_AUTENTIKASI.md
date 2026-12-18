# Rancangan Migrasi Akun & Standar Autentikasi Kampus (Tahap 2) — SARPRAS UNIKHAMS

## 1. Tujuan & Prinsip Non-Destruktif
Tahap 2 menetapkan standar autentikasi berbasis identitas resmi kampus tanpa menghapus, menimpa, atau memutus relasi data pengguna yang sudah ada di Firestore:
- **Mahasiswa**: `NIM` + password
- **Dosen**: `NIDN` + password
- **Pegawai / Staf**: `NIY` + password
- **Petugas, Admin, Pimpinan, Super Admin**: Identitas Kampus (`NIY` / `NIDN` / `NIM`) + password

Prinsip keamanan wajib:
1. **Zero Data Loss**: `uid` dokumen pada `users/{uid}` tetap dipertahankan sebagai primary key di seluruh koleksi (`borrow_requests.requesterUid`, `room_bookings.requesterUid`, `damage_reports.reporterUid`, `procurement_requests.requesterUid`, `audit_logs.actorUid`).
2. **Tanpa Email Institusi Wajib**: Pendaftaran, aktivasi, dan reset password tidak mengasumsikan setiap mahasiswa/pegawai memiliki kotak masuk email `@unikhams.ac.id` aktif. Akun tanpa email tetap memakai pengenal internal sementara dan diverifikasi Admin melalui kode aktivasi/reset sekali pakai.
3. **Zero Plaintext Password**: Password tidak pernah disimpan dalam bentuk teks biasa di Firestore, log, CSV impor, ataupun source code. Server melakukan hashing `crypto.scrypt` (`N=16384, r=8, p=1`, key length 64 byte) dengan salt acak 16-byte per pengguna dan pembandingan `crypto.timingSafeEqual`.
4. **Isolasi Kredensial di Firestore**: Koleksi kredensial sensitif (`auth_credentials`, `password_reset_tokens`) dikunci di `firestore.rules` dengan `allow read, write: if false;` sehingga SDK klien tidak pernah dapat membaca hash password atau token reset.

---

## 2. Arsitektur Autentikasi Hibrida (Firebase Auth + Identitas Kampus)
Sistem mendukung dua metode autentikasi yang bermuara pada profil dan RBAC yang sama:
1. **Firebase Google Sign-In (`GOOGLE_ONLY` -> dapat ditingkatkan menjadi `HYBRID`)**:
   - Untuk akun Google terverifikasi (termasuk Bootstrap Super Admin `sarprasunikhams@gmail.com`).
   - Browser menerima Firebase ID Token, diverifikasi server via `adminAuth.verifyIdToken()`, dan profil dibaca dari `users/{uid}`.
   - Pengguna yang sudah masuk via Google dapat menautkan password ID kampus secara langsung (`POST /api/auth/campus/bind-password`) tanpa mengganti `uid` ataupun menghapus data lama.
2. **Campus ID + Password (`CAMPUS_PASSWORD`)**:
   - Browser mengirim `{ campusId, password }` ke `POST /api/auth/campus/login`.
   - Server melakukan normalisasi ID kampus (`trim().toUpperCase()`), memeriksa pembatas percobaan login (`5` gagal / 15 menit per kombinasi `campusId` + IP -> blokir sementara HTTP `429`), memverifikasi hash `scrypt` secara *constant-time* (termasuk dummy hash saat ID tidak ditemukan untuk mencegah *user enumeration*), lalu memastikan `accountStatus === 'ACTIVE'`.
   - Server menerbitkan token sesi bertanda tangan HMAC-SHA256 berumur pendek (`sarp1.<payload>.<signature>`) dengan `tokenVersion` untuk mendukung pencabutan sesi saat reset/ganti password. Token hanya disimpan di memori JavaScript React (tidak pernah di `localStorage`/`sessionStorage`).

---

## 3. Siklus Hidup Akun: Aktivasi, Reset Password, dan Pembatasan Percobaan

### A. Pendaftaran & Aktivasi Akun
- Pengguna mendaftar melalui `POST /api/auth/campus/register` dengan `campusId`, `campusIdType` (`NIM`/`NIDN`/`NIY`), `category` (`MAHASISWA`/`DOSEN`/`STAF`), `name`, `unit`, `email` (opsional), dan `password`.
- Server memvalidasi kecocokan jenis ID dengan kategori (`MAHASISWA -> NIM`, `DOSEN -> NIDN`, `STAF -> NIY`), menolak eskalasi role (pendaftar mandiri tidak pernah dapat memilih `PETUGAS_SARPRAS`, `ADMIN_SARPRAS`, `PIMPINAN`, atau `SUPER_ADMIN`), dan selalu menginisialisasi `accountStatus = 'PENDING_ACTIVATION'`.
- Admin SARPRAS / Super Admin mengaktifkan atau menangguhkan akun dari menu **Pengguna & Akses**. Sebelum berstatus `ACTIVE`, setiap percobaan login ditolak (`HTTP 403`).

### B. Reset Password Tanpa Ketergantungan Email Institusi
1. **Pembuatan Kode Reset Sekali Pakai (Admin-Issued)**:
   - Admin SARPRAS / Super Admin membuat kode reset 8 karakter kriptografis (`crypto.randomBytes`) via `POST /api/auth/campus/reset-token`.
   - Server hanya menyimpan hash `SHA-256` kode tersebut dengan masa berlaku 15 menit. Kode asli ditampilkan satu kali di layar Admin untuk diserahkan langsung kepada pemilik akun melalui tatap muka atau kanal terverifikasi.
2. **Eksekusi Reset oleh Pengguna**:
   - Pengguna memasukkan `campusId`, `resetCode`, dan `newPassword` di layar login (`POST /api/auth/campus/reset-password`).
   - Server memvalidasi kode (`timingSafeEqual`), kebijakan password minimal 8 karakter (kombinasi huruf + angka), mengganti hash `scrypt`, menandai token reset terpakai, dan menaikkan `tokenVersion` agar seluruh sesi lama langsung kedaluwarsa.
3. **Ubah Password Mandiri**:
   - Pengguna aktif yang sudah login dapat mengganti passwordnya sendiri via `POST /api/auth/campus/change-password` dengan memverifikasi `currentPassword`.

---

## 4. Rencana Migrasi Akun Lama Tanpa Kehilangan Data

| Kategori Akun Lama | Kondisi Awal | Mekanisme Migrasi | Jaminan Data Lama |
|---|---|---|---|
| **1. Bootstrap Super Admin (`sarprasunikhams@gmail.com`)** | Login via Google Auth (`uid` tetap, `NIY-2017008`) | Dapat langsung mengatur password kampus dari profil Google atau formulir klaim awal satu kali (tanpa password hardcoded). Mode `HYBRID`. | Seluruh hak `SUPER_ADMIN` dan audit log tetap utuh. |
| **2. Pengguna Google Auth Eksisting** | Memiliki dokumen `users/{uid}` dengan role dan histori transaksi | Login Google tetap berjalan seperti biasa; saat masuk, pengguna dapat mengikat password ID kampus untuk mengaktifkan login via NIM/NIDN/NIY. | `uid` dokumen tidak berubah; seluruh peminjaman, booking, dan laporan kerusakan tetap terhubung. |
| **3. Pengguna Impor CSV / Akun Demo (`pending-*@unikhams.ac.id`)** | Ada di daftar pengguna / Firestore namun belum punya password & belum punya akun Google | Admin menyinkronkan direktori (`POST /api/auth/campus/sync-directory`) atau menerbitkan Kode Reset/Aktivasi sekali pakai. Saat pengguna reset & diaktifkan, akun siap login dengan `NIM`/`NIDN`/`NIY` + password. | `uid` impor/demo dipertahankan; `role`, `unit`, dan tautan kanal WA/TG tidak terhapus. |

### Prosedur Rollback Migrasi
1. Data `users/{uid}` dan koleksi transaksi tidak mengalami modifikasi destruktif; field tambahan bersifat opsional (`authMethod`, `passwordSetAt`, `mustChangePassword`).
2. Jika fitur login ID kampus perlu dinonaktifkan sementara, autentikasi Google Sign-In Firebase tetap berfungsi penuh tanpa perlu memigrasi balik dokumen pengguna.
