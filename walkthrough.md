# Walkthrough — Tahap 0 & Tahap 1 Pengamanan Backend SARPRAS UNIKHAMS

# Security Summary

## 1. Reviewed Files
- `server.ts` — Seluruh rute HTTP API Express (`27` endpoint) dan middleware autentikasi Firebase Admin.
- `server/firebaseRbac.ts` — Modul baru verifikasi profil pengguna Firestore berbasis REST API dengan token pengguna terverifikasi.
- `server/geminiAssistant.ts` — Whitelist tool AI (7 fungsi baca & draf) serta filter prompt abuse.
- `server/webhookEngine.ts` — Verifikasi webhook Telegram/WhatsApp, OTP channel linking, rate limit, dan masking identitas eksternal.
- `firestore.rules` — Aturan akses default-deny dan validasi skema koleksi Firestore.
- `src/services/firestoreService.ts` dan `src/App.tsx` — Pemanggil endpoint API di sisi klien.

## 2. Issues Resolved
1. **Kepercayaan terhadap klaim `actorRole` dan `actorName` dari browser**: Sebelumnya sebagian besar endpoint aksi dan admin di `server.ts` membaca `body.actorRole` / `req.query.actorRole` yang dikirim klien. Diperbaiki dengan mewajibkan resolusi `role` dan `accountStatus` langsung dari Firestore melalui `server/firebaseRbac.ts` menggunakan UID terverifikasi dari Firebase ID Token.
2. **Tidak adanya penolakan akun tidak aktif di backend**: Sebelumnya akun berstatus `PENDING_ACTIVATION`, `SUSPENDED`, atau yang belum memiliki dokumen `users/{uid}` di Firestore dapat melewati endpoint API yang hanya memeriksa validitas JWT. Sekarang `requireActiveFirestoreUser` memblokir akses dengan HTTP `403`.
3. **Celah pemalsuan identitas AI Assistant (`/api/ai/assistant`)**: Sebelumnya `body.actorUser` (`uid`, `role`, `accountStatus`, tautan kanal) dipercaya dari browser. Diperbaiki agar seluruh atribut `actorUser` ditimpa penuh dari profil Firestore terverifikasi milik pemanggil.
4. **Celah akses impor massal (`/api/validate/import`), verifikasi QR (`/api/validate/qr-token`), dan klaim OTP (`/api/channels/link-challenge`, `/api/channels/verify-otp`)**: Pembatasan role server-side ditambahkan untuk `ADMIN_SARPRAS`/`SUPER_ADMIN` dan `PETUGAS_SARPRAS`, validasi target OTP diambil dari Firestore (bukan objek browser), serta klaim OTP non-admin diikat ke UID pemanggil sendiri.
5. **Isolasi keputusan transaksi dari AI**: Seluruh endpoint persetujuan peminjaman, serah terima, pengembalian, pencabutan QR, booking ruangan, dan verifikasi kerusakan menolak permintaan jika terdapat penanda pemicu AI/bot (`x-ai-actor`, `x-ai-assistant`, `x-channel-bot`, `isAiTriggered`, `actorType: 'AI' | 'BOT'`).

## 3. Safeguards Verified
- Verifikasi Firebase ID Token (`email_verified == true`) berjalan pada seluruh endpoint terproteksi.
- Lookup Firestore menggunakan REST API `firestore.googleapis.com` memakai token pengguna terverifikasi sehingga tidak membutuhkan pembukaan hak IAM tambahan pada service account lingkungan preview, dan gagal tertutup (`fail-closed`) jika Firestore tidak terjangkau atau dokumen tidak ditemukan.
- Cadangan penuh prapengeditan tersimpan di `.backups/pre_tahap1_backup_20261211_031847Z.tar.gz` beserta checksum SHA-256 dan panduan rollback.

---

## PoC Verification

Seluruh skenario verifikasi berikut diuji secara nyata melalui permintaan HTTP ke `createApp()` dalam `tests/sarpras.test.ts`:

1. **PoC 1 — Pemalsuan `actorRole` oleh `MAHASISWA` (`HTTP 403`)**
   - Pemanggil berstatus `ACTIVE` dengan role Firestore `MAHASISWA` mengirim `actorRole: "SUPER_ADMIN"` ke 20 endpoint sensitif (persetujuan peminjaman, serah terima, pengembalian, pencabutan QR, persetujuan/reschedule/batal booking, penugasan/progres/penutupan kerusakan, ringkasan AI, pembuatan OTP untuk user lain, notifikasi, status/setup webhook Telegram, validasi impor massal, ekspor & verifikasi restore backup).
   - **Hasil**: Seluruh 20 endpoint menolak dengan HTTP `403`.

2. **PoC 2 — Akses Pengguna `PENDING_ACTIVATION`, `SUSPENDED`, dan Tidak Terdaftar (`HTTP 403`)**
   - Pemanggil mengirim ID token valid, tetapi profil Firestore berstatus `PENDING_ACTIVATION`, `SUSPENDED`, atau `404` tidak ditemukan (meskipun menyertakan `actorUser.role: "SUPER_ADMIN"` pada `/api/ai/assistant`).
   - **Hasil**: Ditolak HTTP `403` pada `/api/auth/verify`, `/api/validate/borrow-request`, dan `/api/ai/assistant`.

3. **PoC 3 — Eskalasi `PETUGAS_SARPRAS` ke Endpoint Admin (`HTTP 403`) & Akses Sah Petugas (`HTTP 200`)**
   - Akun `PETUGAS_SARPRAS` memalsukan `actorRole: "ADMIN_SARPRAS"` pada persetujuan peminjaman, booking, penutupan tiket kerusakan, impor massal, backup export, dan status Telegram -> ditolak HTTP `403`. Ketika mengakses `/api/borrow-transactions/:id/return` tanpa mengirim `actorRole`, sistem mengizinkan (`HTTP 200`).

4. **PoC 4 — Pembatasan Pemicu AI & Anti-Spoofing `/api/ai/assistant`**
   - Permintaan ke `/api/borrow-requests/:id/decision` dan `/api/room-bookings/:id/decision` dengan token `ADMIN_SARPRAS` namun menyertakan header `X-AI-Actor` atau `isAiTriggered: true` -> ditolak HTTP `403`.
   - Permintaan `/api/ai/assistant` oleh `MAHASISWA` yang memalsukan `body.actorUser.uid: "uid_admin_active"`, `role: "SUPER_ADMIN"`, `telegramLinked: true` tetap diproses dengan identitas Firestore asli (`verifiedByUid: "uid_mhs_active"`, `verifiedRole: "MAHASISWA"`, `toolsUsed: ["auth_check (Ditolak)"]`).

5. **PoC 5 — Validasi Target OTP Firestore & Kepemilikan OTP**
   - Admin membuat OTP untuk target berstatus `SUSPENDED` yang dipalsukan sebagai `ACTIVE` di body JSON -> ditolak HTTP `403`.
   - Petugas mencoba mengonsumsi OTP milik mahasiswa melalui `/api/channels/verify-otp` -> ditolak HTTP `400`.
