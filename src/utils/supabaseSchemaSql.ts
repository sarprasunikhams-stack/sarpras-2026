export const SUPABASE_SCHEMA_SQL = `-- ============================================================================
-- SARPRAS UNIKHAMS - Skema Database PostgreSQL & Storage Supabase
-- Jalankan seluruh skrip ini di Supabase Dashboard -> SQL Editor -> Run
-- Bersifat idempoten (aman dijalankan ulang tanpa error).
-- ============================================================================

do $$ begin
  create extension if not exists pgcrypto;
exception when others then null;
end $$;

-- 1. Tabel Pengguna Kampus
create table if not exists public.users (
  uid text primary key,
  campus_id text,
  campus_id_type text,
  name text not null,
  email text,
  unit text,
  role text not null default 'MAHASISWA',
  account_status text not null default 'PENDING_ACTIVATION',
  whatsapp_linked boolean not null default false,
  telegram_linked boolean not null default false,
  auth_method text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Tabel Master Aset
create table if not exists public.assets (
  id text primary key,
  inventory_no text,
  asset_code text not null,
  nup_reg text,
  name text not null,
  brand_spec text,
  category text not null,
  location text not null,
  pic text,
  total_qty integer not null default 0,
  available_qty integer not null default 0,
  unit text default 'Unit',
  unit_price numeric default 0,
  total_price numeric default 0,
  condition text not null default 'BAIK',
  acquisition_year integer,
  funding_source text,
  status text not null default 'TERSEDIA',
  qr_label_content text,
  photo_url text,
  description text default '',
  history jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

-- 3. Tabel Unit Individual Aset (Serial Number)
create table if not exists public.asset_items (
  id text primary key,
  item_code text not null,
  asset_id text not null,
  serial_number text not null,
  condition text not null default 'BAIK',
  location text not null,
  current_status text not null default 'TERSEDIA'
);

-- 4. Tabel Master Ruangan
create table if not exists public.rooms (
  id text primary key,
  room_code text not null,
  name text not null,
  building text not null,
  capacity integer not null default 0,
  facilities jsonb not null default '[]'::jsonb,
  status text not null default 'TERSEDIA',
  operating_hours text not null default '07:00 - 21:00',
  photo_url text
);

-- 5. Tabel Permohonan Peminjaman Barang
create table if not exists public.borrow_requests (
  id text primary key,
  request_no text not null,
  letter_no text,
  requester_uid text not null,
  requester_name text not null,
  requester_campus_id text not null,
  requester_id_type text not null,
  requester_unit text not null,
  channel_source text not null default 'DASHBOARD_FALLBACK',
  items jsonb not null default '[]'::jsonb,
  start_at text not null,
  due_at text not null,
  purpose text not null,
  usage_location text not null,
  notes text,
  status text not null default 'PENDING_REVIEW',
  decision_by text,
  decision_at text,
  decision_reason text,
  qr_ticket_id text,
  qr_ticket jsonb,
  transaction jsonb,
  created_at timestamptz not null default now()
);

-- 6. Tabel Booking Ruangan
create table if not exists public.room_bookings (
  id text primary key,
  booking_no text not null,
  room_id text not null,
  room_name text not null,
  requester_uid text not null,
  requester_name text not null,
  requester_unit text not null,
  channel_source text not null default 'DASHBOARD_FALLBACK',
  date text not null,
  start_time text not null,
  end_time text not null,
  purpose text not null,
  attendee_count integer not null default 0,
  requested_facilities jsonb not null default '[]'::jsonb,
  status text not null default 'PENDING_REVIEW',
  decision_by text,
  decision_reason text,
  created_at timestamptz not null default now()
);

-- 7. Tabel Kunci Slot Jadwal Ruangan (Anti Double-Booking)
create table if not exists public.room_slots_locks (
  id text primary key,
  room_id text not null,
  slot_key text not null,
  date text not null,
  start_time text not null,
  end_time text not null,
  booking_id text not null,
  lock_status text not null default 'LOCKED'
);

-- 8. Tabel Laporan Kerusakan Aset/Fasilitas
create table if not exists public.damage_reports (
  id text primary key,
  report_no text not null,
  asset_or_location text not null,
  asset_code text,
  reporter_uid text not null,
  reporter_name text not null,
  channel_source text not null default 'DASHBOARD_FALLBACK',
  description text not null,
  urgency text not null default 'SEDANG',
  has_photo boolean not null default false,
  photo_name text,
  assigned_to_uid text,
  assigned_to_name text,
  progress_notes jsonb not null default '[]'::jsonb,
  repair_proof_name text,
  status text not null default 'OPEN',
  closed_at text,
  created_at timestamptz not null default now()
);

-- 9. Tabel Usulan Pengadaan Barang Baru
create table if not exists public.procurement_requests (
  id text primary key,
  procurement_no text not null,
  proposal_letter_no text,
  requester_uid text not null,
  requester_name text not null,
  requester_unit text not null,
  fiscal_year integer not null,
  funding_source text not null,
  urgency text not null default 'SEDANG',
  justification text not null,
  items jsonb not null default '[]'::jsonb,
  total_estimated_cost numeric not null default 0,
  status text not null default 'PENDING_REVIEW',
  decision_by text,
  decision_at text,
  decision_notes text,
  realized_at text,
  realized_by text,
  realized_asset_codes jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- 10. Tabel Log Audit Aktivitas
create table if not exists public.audit_logs (
  id text primary key default gen_random_uuid()::text,
  actor_uid text,
  actor_name text not null,
  actor_role text not null,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  timestamp text not null,
  summary text not null,
  created_at timestamptz not null default now()
);

-- 11. Tabel Pengaturan Sistem
create table if not exists public.settings (
  id text primary key,
  seeded boolean not null default false,
  seeded_by text,
  seeded_at timestamptz,
  updated_at timestamptz not null default now()
);

-- 12. Tabel Riwayat Ekspor File ke Supabase Storage
create table if not exists public.backup_exports (
  id text primary key default gen_random_uuid()::text,
  export_type text not null,
  file_name text not null,
  storage_bucket text not null,
  storage_path text not null,
  checksum_sha256 text,
  exported_by text not null,
  row_counts jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 13. Tabel Dokumen Knowledge Base AI
create table if not exists public.ai_knowledge_documents (
  id text primary key default gen_random_uuid()::text,
  title text not null,
  category text not null,
  content text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 14. Tabel Chunk Knowledge Base AI
create table if not exists public.ai_knowledge_chunks (
  id text primary key default gen_random_uuid()::text,
  document_id text references public.ai_knowledge_documents(id) on delete cascade,
  chunk_index integer not null,
  chunk_text text not null,
  keywords text[],
  created_at timestamptz not null default now()
);

-- 15. Tabel Log Percakapan AI
create table if not exists public.ai_conversation_logs (
  id text primary key default gen_random_uuid()::text,
  user_uid text references public.users(uid) on delete set null,
  user_role text not null,
  channel text not null default 'WEB',
  user_message text not null,
  ai_response text not null,
  tools_used text[],
  blocked_by_security boolean not null default false,
  created_at timestamptz not null default now()
);

-- 16. Tabel Feedback AI
create table if not exists public.ai_feedback (
  id text primary key default gen_random_uuid()::text,
  conversation_id text references public.ai_conversation_logs(id) on delete cascade,
  rating integer check (rating between 1 and 5),
  feedback_text text,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- Seed Knowledge Base Dokumen Resmi SARPRAS UNIKHAMS
-- ============================================================================
insert into public.ai_knowledge_documents (id, title, category, content, is_active)
values
  (
    'doc-sop-peminjaman',
    'SOP Peminjaman Aset dan Barang Kampus',
    'SOP',
    'Peminjaman aset Universitas Islam KH Achmad Muzakki Syah (UNIKHAMS) wajib melalui permohonan resmi di aplikasi SARPRAS. Pemohon (mahasiswa, dosen, atau staf) mengisi tanggal, keperluan, lokasi penggunaan, dan daftar barang. Setelah disetujui Admin SARPRAS, sistem menerbitkan Surat Pengantar PDF dan Tiket QR Digital. Pengambilan barang wajib dilakukan oleh pemohon yang bersangkutan dengan menunjukkan Tiket QR kepada Petugas SARPRAS untuk diverifikasi dan dicatat serah terimanya.',
    true
  ),
  (
    'doc-booking-ruangan',
    'Panduan Booking Ruangan & Fasilitas Kampus',
    'PANDUAN_MENU',
    'Booking ruangan (Auditorium, Ruang Sidang, Kelas) dilakukan melalui menu Booking Ruangan. Sistem menggunakan penguncian slot waktu atomik (anti double-booking). Pastikan kapasitas ruangan mencukupi dan jadwal tidak bentrok dengan agenda akademik utama.',
    true
  ),
  (
    'doc-laporan-kerusakan',
    'Prosedur Pelaporan Kerusakan Sarana & Prasarana',
    'SOP',
    'Pelaporan kerusakan fasilitas atau aset dapat dilakukan melalui menu Laporan Kerusakan. Sertakan lokasi atau kode aset, deskripsi kerusakan secara detail, dan tingkat urgensi (Rendah, Sedang, Tinggi, Kritis). Petugas SARPRAS akan ditugaskan untuk melakukan verifikasi dan perbaikan.',
    true
  ),
  (
    'doc-pengadaan-barang',
    'Mekanisme Usulan Pengadaan Barang & Anggaran',
    'KEBIJAKAN',
    'Usulan pengadaan barang baru memerlukan rincian estimasi biaya (RAB), tahun anggaran, sumber dana, dan justifikasi urgensi. Usulan diajukan melalui menu Pengadaan dan memerlukan persetujuan (ACC) dari Pimpinan Kampus dan Admin SARPRAS.',
    true
  ),
  (
    'doc-faq-layanan',
    'FAQ & Informasi Kontak SARPRAS UNIKHAMS',
    'FAQ',
    'Jam layanan tatap muka SARPRAS Universitas Islam KH Achmad Muzakki Syah (JL Manggar 139A Gebang, Patrang, Jember) adalah Senin–Jumat pukul 07:30–16:00 WIB. Kepala SARPRAS: Husni Marzuki Sadali, S.Pd.',
    true
  )
on conflict (id) do update set
  title = EXCLUDED.title,
  category = EXCLUDED.category,
  content = EXCLUDED.content,
  updated_at = now();

-- ============================================================================
-- Bucket Supabase Storage untuk Ekspor CSV Laporan & Backup JSON
-- ============================================================================
do $$ begin
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values (
    'sarpras-exports',
    'sarpras-exports',
    false,
    10485760,
    array['application/json', 'text/csv', 'text/plain', 'application/pdf']
  )
  on conflict (id) do nothing;
exception when others then null;
end $$;

-- ============================================================================
-- Kebijakan RLS (Row Level Security) untuk Integrasi Klien & Storage
-- ============================================================================
alter table public.users enable row level security;
alter table public.assets enable row level security;
alter table public.asset_items enable row level security;
alter table public.rooms enable row level security;
alter table public.borrow_requests enable row level security;
alter table public.room_bookings enable row level security;
alter table public.room_slots_locks enable row level security;
alter table public.damage_reports enable row level security;
alter table public.procurement_requests enable row level security;
alter table public.audit_logs enable row level security;
alter table public.settings enable row level security;
alter table public.backup_exports enable row level security;
alter table public.ai_knowledge_documents enable row level security;
alter table public.ai_knowledge_chunks enable row level security;
alter table public.ai_conversation_logs enable row level security;
alter table public.ai_feedback enable row level security;

do $$
declare
  tbl text;
  tables text[] := array[
    'users',
    'assets',
    'asset_items',
    'rooms',
    'borrow_requests',
    'room_bookings',
    'room_slots_locks',
    'damage_reports',
    'procurement_requests',
    'audit_logs',
    'settings',
    'backup_exports',
    'ai_knowledge_documents',
    'ai_knowledge_chunks',
    'ai_conversation_logs',
    'ai_feedback'
  ];
begin
  foreach tbl in array tables loop
    execute format('drop policy if exists "sarpras_client_rw_%s" on public.%I', tbl, tbl);
    execute format(
      'create policy "sarpras_client_rw_%s" on public.%I for all to anon, authenticated using (true) with check (true)',
      tbl,
      tbl
    );
  end loop;
end $$;

drop policy if exists "sarpras_exports_bucket_select" on storage.objects;
create policy "sarpras_exports_bucket_select"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'sarpras-exports');

drop policy if exists "sarpras_exports_bucket_insert" on storage.objects;
create policy "sarpras_exports_bucket_insert"
  on storage.objects for insert
  to anon, authenticated
  with check (bucket_id = 'sarpras-exports');

drop policy if exists "sarpras_exports_bucket_update" on storage.objects;
create policy "sarpras_exports_bucket_update"
  on storage.objects for update
  to anon, authenticated
  using (bucket_id = 'sarpras-exports')
  with check (bucket_id = 'sarpras-exports');

grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to anon, authenticated, service_role;
grant usage, select on all sequences in schema public to anon, authenticated, service_role;

notify pgrst, 'reload schema';
`;
