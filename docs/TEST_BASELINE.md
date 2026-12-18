# TEST BASELINE REPORT — AI ASSISTANT SARPRAS UNIKHAMS (TAHAP 0)

Tanggal Pengambilan Baseline: 14 Desember 2026  
Status Fase: **Tahap 0 — Read-Only Verification (Tanpa Modifikasi Kode/Database)**

---

## 1. Ringkasan Lingkungan Pengujian

- **Workspace Path:** `/app/applet`
- **Package Manager / Scripts (`package.json`):**
  - `"dev": "tsx server.ts"`
  - `"start": "node server.ts"`
  - `"build": "vite build"`
  - `"lint": "tsc --noEmit"`
  - `"test": "tsx --test tests/sarpras.test.ts"`
- **Status Koneksi Database Eksternal (Supabase Live):**
  - `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`: **UNSET**.
  - **Kategori test saat ini:** 100% **Unit Test & Mock Integration Test** (Express `createApp()` in-memory, mocked `verifyIdTokenFn`, mocked Firestore/Supabase clients, `fetchImpl` mock). **Belum ada Integration Test terhadap instance Supabase PostgreSQL/Auth/Storage nyata.**

---

## 2. Perintah Read-Only & Hasil Aktual

| No | Perintah | Exit Code | Hasil Aktual (Verbatim Ringkas) | Kategori |
|---|---|---|---|---|
| 1 | `git status -s` | `128` | `fatal: not a git repository (or any of the parent directories): .git` | VCS Check |
| 2 | `npm run lint` (`tsc --noEmit`) | `0` | Selesai tanpa error TypeScript (`0 errors`). | Typecheck / Static |
| 3 | `npm run build` (`vite build`) | `0` | `2037 modules transformed`, `dist/index.html 1.45 kB`, `dist/assets/index-Cyqd70Cc.js 2,535.50 kB`, `built in 2.16s` (peringatan chunk >500 kB & `__dirname` configLoader). | Production Bundle |
| 4 | `npx eslint firestore.rules` | `0` | Selesai tanpa error/warning ESLint pada security rules Firebase. | Rules Static Lint |
| 5 | `npm test` (`tsx --test tests/sarpras.test.ts`) | `0` | `# tests 35`, `# pass 35`, `# fail 0` (`duration_ms 5560.938339`). | Unit & Mock Integration |

---

## 3. Rincian 35 Pengujian Baseline yang Lulus (`tests/sarpras.test.ts`)

Seluruh 35 test lulus di mode unit/mock saat ini:
1. Validasi stok negatif & kuantitas peminjaman (`ok 1`).
2. Deteksi bentrok slot lock booking ruangan & batas kapasitas (`ok 2`).
3. Verifikasi tiket QR blokir reuse, revoke, expiry, & mismatch (`ok 3`).
4. Helper keamanan deteksi prompt injection & poisoned Firestore ID (`ok 4`).
5. Validator master aset, item seri, ruangan, & user demo (`ok 5`).
6. Guard upload file impor tolak ekstensi tidak valid & >2 MB (`ok 6`).
7. Import engine pemetaan kolom, deduplikasi, anti-formula-injection, strip password (`ok 7`).
8. Format inventaris 18-kolom UNIKHAMS (kode slash, parsing Rupiah, QR label) (`ok 8`).
9. Auto-mapping template User, 18-kolom Asset, dan 7-kolom Room (`ok 9`).
10. Analisa statis `firestore.rules` default-deny & isolasi PII (`ok 10`).
11. Middleware backend tolak request tanpa token valid (`ok 11`).
12. Simulasi konkurensi stok peminjaman Stage 5 in-memory (`ok 12`).
13. Siklus hidup peminjaman RBAC, SHA-256 QR, handover, & return (`ok 13`).
14. Slot lock booking ruangan atomik in-memory & reschedule/cancel (`ok 14`).
15. Siklus hidup laporan kerusakan RBAC, batas lampiran, rework/close (`ok 15`).
16. Guard AI Gemini whitelist tolak prompt injection, tool non-whitelist, leak PII, IDOR (`ok 16`).
17. Webhook Telegram/WhatsApp signature, OTP 1x pakai, masking PII, idempotency, rate limit (mock/memory) (`ok 17`).
18. Laporan CSV anti-formula-injection & backup JSON SHA-256 (`ok 18`).
19. Kesiapan `package.json` start script, parity metadata HTML, & boot server ESM (`ok 19`).
20. Alur pengadaan RAB, ACC Pimpinan/Admin RBAC, realisasi, & CSV export (`ok 20`).
21. Tahap 1 Backend RBAC abaikan spoofed `actorRole`, blokir akun nonaktif, isolasi AI (`ok 21`).
22. Tahap 2 Login Kampus (`scrypt`, NIM/NIDN/NIY, rate limit, reset code 1x pakai) (`ok 22`).
23. Tahap 3 Matriks keamanan (spoofing, privilege escalation, IDOR, AI isolation, backup RBAC) (`ok 23`).
24. Tahap 3 Integritas & konkurensi peminjaman/booking in-memory (`ok 24`).
25. Pengecekan teks SQL `supabase/schema.sql` memuat tabel, bucket, & RLS (`ok 25` — **hanya cek string SQL, belum cek eksekusi PostgreSQL & belum cek keamanan RLS**).
26. Mock export CSV & JSON backup ke Supabase Storage & tabel (`ok 26` — **mock client**).
27. Klasifikasi error Supabase (`classifySupabaseError`) (`ok 27`).
28. `testSupabaseConnection` (mock client) & `getPublicSupabaseConfigFromEnv` tidak bocor service key (`ok 28`).
29. Validitas QR tiket handover pada `INITIAL_BORROW_REQUESTS` (`ok 29`).
30. `adminUpdateUserProfile` & `adminDeleteUser` Campus Auth (`ok 30`).
31. `firestore.rules` CRUD admin & blokir list QR / mutasi audit (`ok 31`).
32. Deteksi otomatis CSV delimiter `;` & sync mock ke Supabase (`ok 32`).
33. Konsistensi identitas resmi UNIKHAMS lintas config/PDF/mock/server (`ok 33`).
34. Endpoint `/api/ai/providers` & `/api/ai/provider` RBAC & isolasi API key (`ok 34`).
35. Routing multi-provider DeepSeek, Claude, ChatGPT lewat tool whitelist (`ok 35` — **mock `fetchImpl`**).

---

## 4. Cakupan Pengujian yang Belum Ada (Wajib Ditambahkan di Tahap 1–6)

Sesuai Bab 15 Blueprint, hal-hal berikut **belum diuji terhadap backend/DB nyata** pada baseline Tahap 0:
1. **RLS & Storage Nyata di Supabase PostgreSQL:** uji positif/negatif lintas role (`anon`, `MAHASISWA` user A vs user B, `PETUGAS_SARPRAS`, `ADMIN_SARPRAS`, `PIMPINAN`, `SUPER_ADMIN`) dan uji signed URL + MIME/ukuran bucket `sarpras-exports`.
2. **Auth End-to-End Supabase:** login Google OAuth Supabase, login NIM/NIDN/NIY + password, refresh token, revoke sesi saat ubah password/suspend, dan bootstrap admin.
3. **Database Concurrency Nyata (PostgreSQL):** dua request HTTP paralel berebut stok unit terakhir (`SELECT ... FOR UPDATE`) dan dua request booking ruangan overlap pada jam yang sama (`Asia/Jakarta` + constraint PostgreSQL).
4. **Live AI Provider & RAG:** test koneksi nyata per provider terkonfigurasi, fallback timeout/429 (bukan error 401), retrieval `ai_knowledge_chunks` terfilter role, sitasi dokumen, dan penolakan saat konteks tidak cukup.
5. **Webhook & Queue Persisten:** uji restart server di tengah antrean OTP/notifikasi, deduplikasi `webhook_processed_events`, retry/dead-letter, dan resolusi penerima dari `channel_links` DB.
6. **Restore Drill Terisolasi:** restore backup JSON/DB + Storage ke environment staging, verifikasi checksum & perbandingan row count/FK sebelum dan sesudah restore.
