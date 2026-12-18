# Security Spec — Phase 0 Payload-First Security TDD (Tahap 3)

## 1. Data Invariants
1. **Default-Deny & Verified Email**: Tidak ada akses baca/tulis tanpa `request.auth != null && request.auth.token.email_verified == true`.
2. **Active User & Non-Self-Escalation**: Pengguna baru yang mendaftar via Google Login otomatis mendapat `role: "MAHASISWA"` dan `accountStatus: "PENDING_ACTIVATION"` (kecuali email bootstrap admin `sarprasunikhams@gmail.com`). Pengguna biasa tidak pernah bisa menaikkan role atau mengaktifkan akun sendiri.
3. **Human Approval Gate**: Hanya `ADMIN_SARPRAS` atau `SUPER_ADMIN` (bukan `MAHASISWA`, `PETUGAS_SARPRAS`, atau `PIMPINAN`) yang dapat menyetujui/menolak `borrow_requests` atau `room_bookings`.
4. **Atomic Stock & Slot Lock**: Penyetujuan `borrow_requests` wajib memeriksa dan mengurangi `availableQty` aset dalam transaksi atomik (`availableQty >= 0`); penyetujuan `room_bookings` wajib menulis `room_slots_locks` pada slot yang belum terkunci.
5. **QR Single-Use & No PII**: `qr_tickets` tidak berisi PII, tidak bisa di-*list* bebas, dan hanya bisa ditandai `usedAt` satu kali oleh `PETUGAS_SARPRAS`/`ADMIN_SARPRAS`.
6. **PII Isolation (`channel_links`)**: Koleksi `channel_links` diblokir total (`read/write: if false`) dari klien agar pengenal eksternal WhatsApp/Telegram tidak bocor.
7. **Immutable Audit Trail**: `audit_logs` bersifat *append-only* (`allow update, delete: if false`) dan `actorUid == request.auth.uid`.

## 2. The "Dirty Dozen" Adversarial Payloads (Harus Ditolak)
1. **Self-Privilege Escalation on Create (`users/{uid}`)**: `{ uid: attackerUid, role: "SUPER_ADMIN", accountStatus: "ACTIVE" }` -> `PERMISSION_DENIED`.
2. **Shadow Field Injection on Update (`users/{uid}`)**: `{ name: "Budi", isVerified: true, role: "ADMIN_SARPRAS" }` -> `PERMISSION_DENIED`.
3. **Unauthenticated / Unverified Email Read (`assets`)**: `auth == null` atau `email_verified == false` -> `PERMISSION_DENIED`.
4. **Student Reading Another Student's Loan (`borrow_requests/{id}`)**: `requesterUid != auth.uid` dengan role `MAHASISWA` -> `PERMISSION_DENIED`.
5. **Petugas Approving Borrow Request (`borrow_requests/{id}`)**: update `status: "APPROVED"` oleh role `PETUGAS_SARPRAS` -> `PERMISSION_DENIED`.
6. **Negative Stock Manipulation (`assets/{id}`)**: `{ availableQty: -2 }` -> `PERMISSION_DENIED`.
7. **Bypass Initial Status on Borrow Create (`borrow_requests/{id}`)**: create dengan `status: "APPROVED"` langsung oleh pemohon -> `PERMISSION_DENIED`.
8. **QR Reuse / Tampering (`qr_tickets/{id}`)**: update `usedAt` ketika `existing().usedAt != null` atau oleh non-petugas -> `PERMISSION_DENIED`.
9. **Client Timestamp Forgery (`borrow_requests/{id}`)**: create dengan `createdAt` bukan `request.time` -> `PERMISSION_DENIED`.
10. **ID Poisoning (`borrow_requests/{1500_char_id}`)**: dokumen ID melebihi 128 karakter atau mengandung karakter terlarang -> `PERMISSION_DENIED`.
11. **External Identifier Scraping (`channel_links`)**: `get` atau `list` dari klien mana pun -> `PERMISSION_DENIED`.
12. **Audit Log Tampering (`audit_logs/{id}`)**: `update` atau `delete` bahkan oleh admin -> `PERMISSION_DENIED`.
