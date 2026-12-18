# AI Assistant SARPRAS UNIKHAMS

Dashboard operasional dan asisten AI pengelolaan sarana dan prasarana kampus **UNIKHAMS** (Tahap 1–10 selesai diverifikasi).

> **Catatan Status Operasional:**
> - Backend aplikasi menggunakan **Supabase** untuk autentikasi dan data; terapkan seluruh migration `supabase/migrations/` sesuai runbook sebelum produksi.
> - Website lama `inventaris.unikhams.ac.id` tetap **tidak tersentuh**. URL `sarpras-2026.vercel.app` belum diverifikasi sebagai domain aktif; deploy aplikasi terlebih dahulu dan pasang domain yang benar-benar aktif.
> - Koneksi AI (**Gemini API**) dan bot eksternal (**Telegram Bot** serta **WhatsApp Business Cloud API**) hanya aktif setelah environment variables yang sesuai diisi pada server.

---

## Ringkasan Alur Kerja untuk Admin & Pengelola Kampus

1. **Mahasiswa, Dosen, dan Staf** mengajukan peminjaman barang, booking ruangan, pengecekan jadwal, atau laporan kerusakan melalui **Telegram Bot** (prioritas utama), **WhatsApp** (opsional), atau **Simulator / Formulir Cadangan** di dashboard.
2. **Admin SARPRAS, Petugas SARPRAS, Pimpinan, dan Super Admin** memantau, memverifikasi, mencetak surat izin resmi PDF + QR Code, mencatat serah terima & pengembalian, serta mengelola laporan dari **Website Dashboard**.
3. **Keputusan selalu di tangan manusia**: AI hanya memahami pesan bahasa alami dan menyusun draf berstatus `PENDING_REVIEW`. Persetujuan, penolakan, perubahan jadwal, serah terima, pengembalian, dan penutupan tiket kerusakan tetap diputuskan oleh Admin/Petugas SARPRAS.

---

## Ringkasan Fitur Terverifikasi (Tahap 1–10)

1. **Autentikasi & RBAC Server-Side (Tahap 1–3)**: Supabase Auth dan autentikasi ID Kampus, verifikasi token di server Express (`/api/*`), serta peran RBAC dengan pemeriksaan akses server-side dan kebijakan RLS Supabase.
2. **Master Data & Impor Massal Excel/CSV (Tahap 4)**: Master Aset + unit satuan bernomor seri, Master Ruangan, Manajemen Pengguna & akun demo tanpa password, serta impor `.xlsx`/`.csv` (maks. 2 MB) dengan pemetaan kolom, deteksi duplikasi, pengabaian kolom sensitif, dan ekspor laporan baris gagal.
3. **Transaksi Peminjaman, Surat Resmi PDF, & QR Code SHA-256 (Tahap 5)**: Peminjaman multi-item dengan penjagaan stok atomik (*anti-race-condition*), nomor surat resmi `XXX/SARPRAS-UNIKHAMS/PINJ/...`, token QR sekali pakai (terhash SHA-256, tanpa PII), pencabutan QR, serta verifikasi serah terima & pengembalian.
4. **Booking Ruangan, Slot Lock, & Laporan Kerusakan (Tahap 6)**: Penguncian slot ruangan per blok waktu (*anti-double-booking*), ubah jadwal/pembatalan dengan pelepasan kunci otomatis, serta tiket kerusakan berjenjang (lapor -> tugaskan petugas -> bukti perbaikan -> verifikasi/rework -> tutup permanen).
5. **AI Assistant Gemini Server-Side + Guardrails (Tahap 7)**: Menggunakan `@google/genai` khusus di server dengan 7 tool whitelist, sensor PII (NIM/NIDN/email/telepon) sebelum dikirim ke model, pemblokir *prompt injection*, pembatasan kepemilikan data per pengguna, dan formulir cadangan saat API/kuota tidak tersedia.
6. **Integrasi Telegram & WhatsApp Opsional (Tahap 8)**: Verifikasi signature webhook (`X-Telegram-Bot-Api-Secret-Token` dan HMAC `X-Hub-Signature-256`), verifikasi OTP satu kali pakai via `/verifikasi <KODE_OTP>`, masking pengirim eksternal di log, idempotensi event, dan *rate limit*.
7. **Laporan Operasional & Backup Terverifikasi (Tahap 9)**: Ekspor CSV 5 kategori dengan proteksi *formula injection* Excel, laporan PDF landscape A4, serta ekspor/verifikasi pemulihan cadangan JSON berchecksum SHA-256 + anti-prototype-pollution.
8. **Hardening & Kesiapan Publikasi (Tahap 10)**: Security header HTTP (`nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` untuk `/api/*`), metadata HTML/OpenGraph sinkron, serta server Express yang melayani frontend Vite hasil build dan endpoint API.

---

## Deploy ke Google Cloud Run

Repo ini menggunakan server Express dan `Dockerfile`, jadi deploy sebagai container (bukan Vercel static site). Jalankan dari root repository:

```bash
# PROJECT_ID harus menunjuk ke project Google Cloud Anda.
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

Buat Artifact Registry repository satu kali saja. Atur `NODE_ENV=production`, `APP_URL`, dan secret runtime melalui **Cloud Run → Edit and deploy new revision → Variables & Secrets**; simpan credential di Secret Manager. `SUPER_ADMIN_BOOTSTRAP_PASSCODE` wajib agar server dapat mulai dalam mode produksi. Sebelum deploy, siapkan Supabase dan terapkan migration sesuai [`docs/DEPLOYMENT_RUNBOOK.md`](docs/DEPLOYMENT_RUNBOOK.md).

Setelah layanan aktif, uji `https://<URL-CLOUD-RUN>/api/health`. Untuk domain sendiri, tambahkan domain lewat pengaturan Cloud Run atau load balancer dan ikuti record DNS yang ditampilkan Google Cloud; jangan menambahkan record DNS untuk hostname `*.vercel.app`. Setelah domain aktif, perbarui `APP_URL`, deploy revisi baru, lalu daftarkan ulang URL webhook.

## Konfigurasi Secrets & Integrasi

Jangan pernah menempelkan API key, token bot, atau credential ke dalam kode sumber atau chat. Masukkan secret hanya melalui **Cloud Run → Variables & Secrets**:

| Variabel | Sifat | Kegunaan |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Wajib | URL dan anon key Supabase untuk aplikasi. Anon key boleh digunakan frontend; jangan gunakan service role key di frontend. |
| `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET` | Wajib untuk operasi server | Credential Supabase server-side; simpan hanya sebagai secret. |
| `SUPER_ADMIN_BOOTSTRAP_PASSCODE` | Wajib di produksi | Passcode bootstrap admin yang diwajibkan saat server produksi mulai. |
| `CAMPUS_AUTH_SECRET` | Wajib jika autentikasi ID Kampus digunakan | Secret untuk token sesi ID Kampus. |
| `APP_URL` | Wajib | Origin HTTPS publik aplikasi; harus cocok dengan domain aktif. |
| `GEMINI_API_KEY` | Jika AI Gemini diaktifkan | Menjalankan asisten Gemini server-side (`/api/ai/*`) dan bot chat. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` | Jika Telegram diaktifkan | Mengirim balasan dan memverifikasi webhook Telegram. |
| `CHANNEL_HASH_SALT`, `CHANNEL_ENCRYPTION_KEY` | Wajib jika integrasi channel aktif di produksi | Salt dan kunci enkripsi server-side untuk data channel. |
| `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | Jika WhatsApp diaktifkan | Credential WhatsApp Business Cloud API dan verifikasi webhook. |

### Langkah Menghubungkan Bot Telegram Setelah Aplikasi Dipublikasikan
1. Publikasikan aplikasi agar memperoleh URL HTTPS publik (misalnya `https://<domain-aplikasi-anda>`).
2. Buat bot via **@BotFather** di Telegram untuk mendapatkan `TELEGRAM_BOT_TOKEN`, lalu buat string acak panjang untuk `TELEGRAM_WEBHOOK_SECRET`.
3. Simpan keduanya pada panel Secrets / Environment Variables aplikasi.
4. Daftarkan webhook Telegram satu kali melalui browser atau `curl`:
   ```bash
   curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
     -H "Content-Type: application/json" \
     -d '{
       "url": "https://<domain-aplikasi-anda>/api/webhooks/telegram",
       "secret_token": "<TELEGRAM_WEBHOOK_SECRET>"
     }'
   ```
5. Pengguna yang sudah login di dashboard dapat membuat kode OTP 6 digit di menu **Pengguna & Role**, lalu mengirim `/verifikasi <KODE_OTP>` ke bot Telegram untuk menautkan akun.

---

## Perintah Verifikasi Lokal & Produksi

```bash
# 1. Uji seluruh rangkaian test unit & keamanan
npm test

# 2. Verifikasi tipe TypeScript & build produksi
npm run lint && npm run build

# 3. Jalankan mode produksi (melayani dist/ dan API pada port 3000)
NODE_ENV=production npm start
```
