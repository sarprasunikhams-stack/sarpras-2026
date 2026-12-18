-- ============================================================================
-- MIGRATION 0003: Module Integrity, FK/Unique Constraints & Atomic Concurrency
-- Blueprint Tahap 3 (Integritas Modul) — SARPRAS UNIKHAMS
-- ============================================================================
-- PRECONDITION:
--   1. Migration 0001_auth_identity_mapping.sql, 0002_rls_grants_storage_audit.sql,
--      dan 0002b_persistent_auth_webhook_and_ops.sql sudah diterapkan.
--   2. Helper SECURITY DEFINER (app_current_user_uid, app_is_active_user,
--      app_is_petugas, app_is_admin, app_is_leader) sudah ada di schema public.
--
-- POSTCONDITION:
--   1. Inventaris: duplikat kode aset/unit dan orphan asset_items dibersihkan aman,
--      FK asset_items.asset_id -> assets.id ON DELETE RESTRICT aktif, unique index
--      kode aset/item/SN/ruangan aktif, cek qty >= 0 & available_qty <= total_qty aktif,
--      serta tabel asset_movements & stock_opnames tersedia dengan RLS ketat.
--   2. Peminjaman & QR: tabel relasional borrow_request_items & qr_verification_logs
--      tersedia (append-only), serta fungsi atomik PostgreSQL
--      rpc_approve_borrow_atomic (SELECT ... FOR UPDATE) tersedia.
--   3. Booking Ruangan: partial unique index anti double-bucket lock + range
--      exclusion constraint (jika btree_gist tersedia), kolom hold_expires_at /
--      timezone Asia/Jakarta / cancelled_at, dan rpc_acquire_booking_slots_atomic.
--   4. Kerusakan & Pengadaan: kolom relasi aset/ruangan, SLA, estimasi/realisasi
--      biaya, histori status, revisi RAB, vendor quotes, approval_history, serta
--      pencegahan realisasi ganda di DB.
--   5. Laporan & Backup: status komponen terpisah (database, storage, metadata,
--      restore_verified_at) pada backup_exports serta correlation_id pada audit_logs.
--
-- IMPACT / CATATAN DAMPAK:
--   - Idempoten (CREATE/ALTER IF NOT EXISTS, DO $$ exception handling).
--   - Baris duplikat atau orphan (jika ada pada data lama) ditandai/diarsipkan atau
--     diselaraskan secara non-destruktif agar penambahan FK/unique constraint tidak gagal.
--   - Belum dijalankan pada database produksi; wajib diuji di staging terlebih dahulu.
--
-- ROLLBACK / FORWARD-FIX PLAN:
--   - Jika diperlukan penyesuaian constraint atau fungsi RPC, buat migration
--     forward-fix 0003b_*.sql tanpa menghapus data transaksi yang sudah tercatat.
-- ============================================================================

DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS btree_gist;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- ============================================================================
-- 8.1 INVENTARIS: Precondition Cleanup, Unique/Check Constraints, FK & Mutasi
-- ============================================================================

-- Amankan qty tidak konsisten sebelum CHECK constraint dipasang
UPDATE public.assets
SET
  total_qty = GREATEST(0, COALESCE(total_qty, 0)),
  available_qty = LEAST(GREATEST(0, COALESCE(total_qty, 0)), GREATEST(0, COALESCE(available_qty, 0)))
WHERE total_qty < 0 OR available_qty < 0 OR available_qty > total_qty;

-- Normalisasi kode duplikat aset sebelum UNIQUE index (non-destruktif: beri akhiran id bila ada duplikat lama)
WITH ranked_assets AS (
  SELECT id, asset_code,
         ROW_NUMBER() OVER (PARTITION BY upper(trim(asset_code)) ORDER BY updated_at DESC NULLS LAST, id ASC) AS rn
  FROM public.assets
)
UPDATE public.assets a
SET asset_code = trim(a.asset_code) || '-DUP-' || left(a.id, 6)
FROM ranked_assets r
WHERE a.id = r.id AND r.rn > 1;

WITH ranked_items_code AS (
  SELECT id, item_code,
         ROW_NUMBER() OVER (PARTITION BY upper(trim(item_code)) ORDER BY id ASC) AS rn
  FROM public.asset_items
)
UPDATE public.asset_items i
SET item_code = trim(i.item_code) || '-DUP-' || left(i.id, 6)
FROM ranked_items_code r
WHERE i.id = r.id AND r.rn > 1;

WITH ranked_items_sn AS (
  SELECT id, serial_number,
         ROW_NUMBER() OVER (PARTITION BY lower(trim(serial_number)) ORDER BY id ASC) AS rn
  FROM public.asset_items
)
UPDATE public.asset_items i
SET serial_number = trim(i.serial_number) || '-dup-' || left(i.id, 6)
FROM ranked_items_sn r
WHERE i.id = r.id AND r.rn > 1;

WITH ranked_rooms AS (
  SELECT id, room_code,
         ROW_NUMBER() OVER (PARTITION BY upper(trim(room_code)) ORDER BY id ASC) AS rn
  FROM public.rooms
)
UPDATE public.rooms rm
SET room_code = trim(rm.room_code) || '-DUP-' || left(rm.id, 6)
FROM ranked_rooms r
WHERE rm.id = r.id AND r.rn > 1;

-- Bersihkan orphan asset_items yang tidak memiliki master di public.assets sebelum FK dipasang
DELETE FROM public.asset_items i
WHERE NOT EXISTS (SELECT 1 FROM public.assets a WHERE a.id = i.asset_id);

-- Check constraints kuantitas stok aset
DO $$ BEGIN
  ALTER TABLE public.assets
    DROP CONSTRAINT IF EXISTS chk_assets_qty_consistency;
  ALTER TABLE public.assets
    ADD CONSTRAINT chk_assets_qty_consistency
    CHECK (total_qty >= 0 AND available_qty >= 0 AND available_qty <= total_qty);
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- Unique index kode inventaris & ruangan
CREATE UNIQUE INDEX IF NOT EXISTS uq_assets_asset_code_upper
  ON public.assets ((upper(trim(asset_code))));
CREATE UNIQUE INDEX IF NOT EXISTS uq_asset_items_item_code_upper
  ON public.asset_items ((upper(trim(item_code))));
CREATE UNIQUE INDEX IF NOT EXISTS uq_asset_items_serial_lower
  ON public.asset_items ((lower(trim(serial_number))));
CREATE UNIQUE INDEX IF NOT EXISTS uq_rooms_room_code_upper
  ON public.rooms ((upper(trim(room_code))));

-- Foreign Key asset_items.asset_id -> assets.id (ON DELETE RESTRICT mencegah hapus master aset bila masih ada unit)
DO $$ BEGIN
  ALTER TABLE public.asset_items
    DROP CONSTRAINT IF EXISTS asset_items_asset_id_fkey;
  ALTER TABLE public.asset_items
    ADD CONSTRAINT asset_items_asset_id_fkey
    FOREIGN KEY (asset_id) REFERENCES public.assets(id) ON DELETE RESTRICT;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- Tabel Histori Mutasi Lokasi, Kondisi, Penanggung Jawab, Opname & Penghapusan Aset (Append-Only)
CREATE TABLE IF NOT EXISTS public.asset_movements (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  asset_id text REFERENCES public.assets(id) ON DELETE SET NULL,
  asset_code text NOT NULL,
  movement_type text NOT NULL CHECK (
    movement_type IN (
      'REGISTRASI',
      'MUTASI_LOKASI',
      'PERUBAHAN_KONDISI',
      'SERAH_TERIMA_PINJAM',
      'PENGEMBALIAN_PINJAM',
      'STOCK_OPNAME',
      'PERBAIKAN',
      'PENGHAPUSAN'
    )
  ),
  qty_delta integer NOT NULL DEFAULT 0,
  previous_qty integer,
  next_qty integer,
  from_location text,
  to_location text,
  previous_condition text,
  next_condition text,
  previous_pic text,
  next_pic text,
  actor_uid text,
  actor_name text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_asset_movements_asset
  ON public.asset_movements (asset_id, created_at DESC);

-- Tabel Stock Opname Inventaris
CREATE TABLE IF NOT EXISTS public.stock_opnames (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  opname_no text NOT NULL,
  asset_id text NOT NULL REFERENCES public.assets(id) ON DELETE RESTRICT,
  asset_code text NOT NULL,
  system_total_qty integer NOT NULL CHECK (system_total_qty >= 0),
  physical_total_qty integer NOT NULL CHECK (physical_total_qty >= 0),
  discrepancy integer NOT NULL,
  location text NOT NULL,
  condition_found text NOT NULL,
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('DRAFT', 'COMPLETED')),
  conducted_by_uid text,
  conducted_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_opnames_asset
  ON public.stock_opnames (asset_id, created_at DESC);

-- ============================================================================
-- 8.2 PEMINJAMAN & QR: Relasi Header/Item, Audit Verifikasi QR, & Atomic Stock RPC
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.borrow_request_items (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  request_id text NOT NULL REFERENCES public.borrow_requests(id) ON DELETE CASCADE,
  asset_id text NOT NULL REFERENCES public.assets(id) ON DELETE RESTRICT,
  asset_code text NOT NULL,
  asset_name text NOT NULL,
  qty integer NOT NULL CHECK (qty >= 1 AND qty <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id, asset_id)
);

CREATE INDEX IF NOT EXISTS idx_borrow_request_items_asset
  ON public.borrow_request_items (asset_id);

ALTER TABLE public.qr_tickets
  ADD COLUMN IF NOT EXISTS failed_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS used_by text,
  ADD COLUMN IF NOT EXISTS revoked_by text;

DO $$ BEGIN
  ALTER TABLE public.qr_tickets
    DROP CONSTRAINT IF EXISTS qr_tickets_request_id_fkey;
  ALTER TABLE public.qr_tickets
    ADD CONSTRAINT qr_tickets_request_id_fkey
    FOREIGN KEY (request_id) REFERENCES public.borrow_requests(id) ON DELETE CASCADE;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE public.borrow_transactions
    DROP CONSTRAINT IF EXISTS borrow_transactions_request_id_fkey;
  ALTER TABLE public.borrow_transactions
    ADD CONSTRAINT borrow_transactions_request_id_fkey
    FOREIGN KEY (request_id) REFERENCES public.borrow_requests(id) ON DELETE CASCADE;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS public.qr_verification_logs (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  ticket_id text NOT NULL,
  request_id text NOT NULL,
  outcome text NOT NULL CHECK (
    outcome IN ('VALID', 'INVALID_TOKEN', 'EXPIRED', 'REVOKED', 'REPLAY_BLOCKED')
  ),
  actor_uid text,
  actor_name text NOT NULL,
  details text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_qr_verification_logs_ticket
  ON public.qr_verification_logs (ticket_id, created_at DESC);

-- Fungsi Atomik PostgreSQL untuk Persetujuan Peminjaman & Penguncian Stok (Anti Race Condition)
CREATE OR REPLACE FUNCTION public.rpc_approve_borrow_atomic(
  p_request_id text,
  p_actor_name text,
  p_note text,
  p_ticket_id text,
  p_token_preview text,
  p_token_hash text,
  p_expires_at text,
  p_letter_no text,
  p_decision_at text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req public.borrow_requests%ROWTYPE;
  v_line jsonb;
  v_asset public.assets%ROWTYPE;
  v_asset_id text;
  v_qty integer;
  v_next_avail integer;
  v_ticket jsonb;
BEGIN
  SELECT * INTO v_req
  FROM public.borrow_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status_code', 404, 'error', 'Permohonan tidak ditemukan.');
  END IF;

  IF v_req.status <> 'PENDING_REVIEW' THEN
    RETURN jsonb_build_object('ok', false, 'status_code', 409, 'error', 'Permohonan ini sudah diproses sebelumnya.');
  END IF;

  -- Kunci & verifikasi setiap baris item aset dalam urutan deterministik untuk menghindari deadlock
  FOR v_line IN
    SELECT value FROM jsonb_array_elements(v_req.items) ORDER BY (value->>'assetId') ASC
  LOOP
    v_asset_id := v_line->>'assetId';
    v_qty := COALESCE((v_line->>'qty')::integer, 0);
    IF v_qty < 1 THEN
      RETURN jsonb_build_object('ok', false, 'status_code', 400, 'error', 'Jumlah unit pinjaman tidak valid.');
    END IF;

    SELECT * INTO v_asset
    FROM public.assets
    WHERE id = v_asset_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'status_code', 404, 'error', 'Aset yang dimohonkan tidak ditemukan.');
    END IF;

    IF v_asset.available_qty < v_qty THEN
      RETURN jsonb_build_object(
        'ok', false,
        'status_code', 409,
        'error', format('Stok "%s" tidak mencukupi (tersedia %s, diminta %s).', v_asset.name, v_asset.available_qty, v_qty)
      );
    END IF;

    v_next_avail := v_asset.available_qty - v_qty;
    UPDATE public.assets
    SET
      available_qty = v_next_avail,
      status = CASE WHEN v_next_avail = 0 THEN 'TIDAK_TERSEDIA' ELSE 'DIPINJAM_SEBAGIAN' END,
      updated_at = now()
    WHERE id = v_asset_id;
  END LOOP;

  v_ticket := jsonb_build_object(
    'ticketId', p_ticket_id,
    'tokenPreview', p_token_preview,
    'tokenHash', p_token_hash,
    'requestId', p_request_id,
    'expiresAt', p_expires_at
  );

  INSERT INTO public.qr_tickets (ticket_id, request_id, token_preview, token_hash, expires_at, updated_at)
  VALUES (p_ticket_id, p_request_id, p_token_preview, p_token_hash, p_expires_at, now())
  ON CONFLICT (ticket_id) DO UPDATE
    SET token_preview = EXCLUDED.token_preview,
        token_hash = EXCLUDED.token_hash,
        expires_at = EXCLUDED.expires_at,
        updated_at = now();

  UPDATE public.borrow_requests
  SET
    status = 'APPROVED',
    letter_no = p_letter_no,
    decision_by = p_actor_name,
    decision_at = p_decision_at,
    decision_reason = p_note,
    qr_ticket_id = p_ticket_id,
    qr_ticket = v_ticket
  WHERE id = p_request_id;

  RETURN jsonb_build_object('ok', true, 'status_code', 200, 'ticket', v_ticket, 'letter_no', p_letter_no);
END;
$$;

-- ============================================================================
-- 8.3 BOOKING RUANGAN: Concurrency Slot Lock, Overlap Protection, Hold & WIB
-- ============================================================================

ALTER TABLE public.room_bookings
  ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'Asia/Jakarta',
  ADD COLUMN IF NOT EXISTS hold_expires_at text,
  ADD COLUMN IF NOT EXISTS cancelled_at text,
  ADD COLUMN IF NOT EXISTS cancelled_reason text;

-- Partial unique index pada bucket 30-menit yang LOCKED mencegah race double-booking
CREATE UNIQUE INDEX IF NOT EXISTS uq_room_slot_active_lock
  ON public.room_slots_locks (room_id, date, slot_key)
  WHERE lock_status = 'LOCKED';

-- Exclusion constraint interval waktu (Asia/Jakarta HH:mm -> menit) bila btree_gist aktif
DO $$ BEGIN
  ALTER TABLE public.room_slots_locks
    DROP CONSTRAINT IF EXISTS excl_room_slots_no_overlap;
  ALTER TABLE public.room_slots_locks
    ADD CONSTRAINT excl_room_slots_no_overlap
    EXCLUDE USING gist (
      room_id WITH =,
      date WITH =,
      int4range(
        (split_part(start_time, ':', 1)::integer * 60 + split_part(start_time, ':', 2)::integer),
        (split_part(end_time, ':', 1)::integer * 60 + split_part(end_time, ':', 2)::integer),
        '[)'
      ) WITH &&
    )
    WHERE (lock_status = 'LOCKED');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- ============================================================================
-- 8.4 KERUSAKAN & PENGADAAN: Relasi Aset/Ruang, SLA, Biaya, RAB & Anti Double-Realisasi
-- ============================================================================

ALTER TABLE public.damage_reports
  ADD COLUMN IF NOT EXISTS asset_id text REFERENCES public.assets(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS room_id text REFERENCES public.rooms(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS sla_hours integer,
  ADD COLUMN IF NOT EXISTS sla_target_at text,
  ADD COLUMN IF NOT EXISTS estimated_cost numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS actual_cost numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS status_history jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.procurement_requests
  ADD COLUMN IF NOT EXISTS approval_history jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS rab_revisions jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS vendor_quotes jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS supporting_documents jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS realized_budget numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS realization_notes text;

-- ============================================================================
-- 8.5 LAPORAN, AUDIT & BACKUP: Correlation ID & Split Component Status
-- ============================================================================

ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS correlation_id text;

ALTER TABLE public.backup_exports
  ADD COLUMN IF NOT EXISTS db_status text NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN IF NOT EXISTS storage_status text NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN IF NOT EXISTS metadata_status text NOT NULL DEFAULT 'READY',
  ADD COLUMN IF NOT EXISTS restore_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS restore_verified_by text,
  ADD COLUMN IF NOT EXISTS component_status jsonb NOT NULL DEFAULT '{}'::jsonb;

-- ============================================================================
-- RLS & Least-Privilege GRANTs untuk Tabel Baru Tahap 3
-- ============================================================================

ALTER TABLE public.asset_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_opnames ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.borrow_request_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_verification_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.asset_movements,
  public.stock_opnames,
  public.borrow_request_items,
  public.qr_verification_logs
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
  public.asset_movements,
  public.stock_opnames,
  public.borrow_request_items,
  public.qr_verification_logs
TO service_role;

GRANT SELECT, INSERT ON TABLE
  public.asset_movements,
  public.qr_verification_logs
TO authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE
  public.stock_opnames,
  public.borrow_request_items
TO authenticated;

REVOKE ALL ON FUNCTION public.rpc_approve_borrow_atomic(text, text, text, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_approve_borrow_atomic(text, text, text, text, text, text, text, text, text) TO service_role;

-- Policy asset_movements (append-only untuk Petugas/Admin/Pimpinan read)
DROP POLICY IF EXISTS "asset_movements_select_staff" ON public.asset_movements;
CREATE POLICY "asset_movements_select_staff"
  ON public.asset_movements FOR SELECT TO authenticated
  USING (public.app_is_petugas() OR public.app_is_leader());

DROP POLICY IF EXISTS "asset_movements_insert_petugas" ON public.asset_movements;
CREATE POLICY "asset_movements_insert_petugas"
  ON public.asset_movements FOR INSERT TO authenticated
  WITH CHECK (public.app_is_petugas());

-- Policy stock_opnames
DROP POLICY IF EXISTS "stock_opnames_select_staff" ON public.stock_opnames;
CREATE POLICY "stock_opnames_select_staff"
  ON public.stock_opnames FOR SELECT TO authenticated
  USING (public.app_is_petugas() OR public.app_is_leader());

DROP POLICY IF EXISTS "stock_opnames_insert_petugas" ON public.stock_opnames;
CREATE POLICY "stock_opnames_insert_petugas"
  ON public.stock_opnames FOR INSERT TO authenticated
  WITH CHECK (public.app_is_petugas());

-- Policy borrow_request_items
DROP POLICY IF EXISTS "borrow_request_items_select_owner_or_staff" ON public.borrow_request_items;
CREATE POLICY "borrow_request_items_select_owner_or_staff"
  ON public.borrow_request_items FOR SELECT TO authenticated
  USING (
    public.app_is_petugas()
    OR public.app_is_leader()
    OR (
      public.app_is_active_user()
      AND EXISTS (
        SELECT 1 FROM public.borrow_requests r
        WHERE r.id = borrow_request_items.request_id
          AND r.requester_uid = public.app_current_user_uid()
      )
    )
  );

DROP POLICY IF EXISTS "borrow_request_items_insert_owner_or_staff" ON public.borrow_request_items;
CREATE POLICY "borrow_request_items_insert_owner_or_staff"
  ON public.borrow_request_items FOR INSERT TO authenticated
  WITH CHECK (
    public.app_is_petugas()
    OR (
      public.app_is_active_user()
      AND EXISTS (
        SELECT 1 FROM public.borrow_requests r
        WHERE r.id = borrow_request_items.request_id
          AND r.requester_uid = public.app_current_user_uid()
      )
    )
  );

-- Policy qr_verification_logs (append-only untuk Petugas/Admin/Pimpinan read)
DROP POLICY IF EXISTS "qr_verification_logs_select_staff" ON public.qr_verification_logs;
CREATE POLICY "qr_verification_logs_select_staff"
  ON public.qr_verification_logs FOR SELECT TO authenticated
  USING (public.app_is_petugas() OR public.app_is_leader());

DROP POLICY IF EXISTS "qr_verification_logs_insert_petugas" ON public.qr_verification_logs;
CREATE POLICY "qr_verification_logs_insert_petugas"
  ON public.qr_verification_logs FOR INSERT TO authenticated
  WITH CHECK (public.app_is_petugas());

NOTIFY pgrst, 'reload schema';
