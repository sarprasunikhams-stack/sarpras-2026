-- ============================================================================
-- MIGRATION 0002b: Operational Transaction Tables & Persistent Auth/Webhook State
-- Blueprint Tahap 2 (Backend Cutover Supabase-Only) — SARPRAS UNIKHAMS
-- ============================================================================
-- PRECONDITION:
--   1. Migration 0001_auth_identity_mapping.sql dan 0002_rls_grants_storage_audit.sql
--      sudah diterapkan.
--   2. Role/helper SECURITY DEFINER (app_current_user_uid, app_is_active_user,
--      app_is_petugas, app_is_admin, app_is_leader) sudah tersedia di schema public.
--
-- POSTCONDITION:
--   1. Tabel operasional normalisasi borrow_transactions & qr_tickets tersedia
--      dengan RLS ketat (tanpa USING(true), zero anon).
--   2. Tabel persistensi webhook & kanal messaging (channel_links,
--      channel_otp_challenges, channel_unlinked_attempts, webhook_processed_events,
--      rate_limit_buckets, outbound_notifications) tersedia menggantikan Map memori.
--   3. Tabel sensitif (channel_otp_challenges, webhook_processed_events,
--      rate_limit_buckets, channel_unlinked_attempts) berstatus server-only (service_role).
--
-- IMPACT / CATATAN DAMPAK:
--   - Aman dijalankan berulang (idempoten).
--   - Tidak mengubah tabel baseline schema.sql secara destruktif; hanya menambah tabel
--     baru & index untuk mendukung Backend Cutover Supabase-Only.
--
-- ROLLBACK / FORWARD-FIX PLAN:
--   - Jika perlu penyesuaian kolom atau policy pada tabel baru, tambahkan migration
--     forward-fix 0002c_*.sql tanpa me-rollback data produksi.
-- ============================================================================

-- 1. Tabel Transaksi Serah-Terima & Pengembalian Peminjaman
CREATE TABLE IF NOT EXISTS public.borrow_transactions (
  id text PRIMARY KEY,
  request_id text NOT NULL,
  handover_at text NOT NULL,
  handover_by text NOT NULL,
  condition_before text NOT NULL,
  return_at text,
  return_by text,
  condition_after text,
  missing_or_damage_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_borrow_transactions_request_id
  ON public.borrow_transactions (request_id);

-- 2. Tabel Tiket QR Peminjaman (hash token tersimpan aman, opaque tokenPreview terpisah)
CREATE TABLE IF NOT EXISTS public.qr_tickets (
  ticket_id text PRIMARY KEY,
  request_id text NOT NULL,
  token_preview text,
  token_hash text NOT NULL,
  expires_at text NOT NULL,
  revoked_at text,
  used_at text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_qr_tickets_request_id
  ON public.qr_tickets (request_id);

-- 3. Tabel Tautan Kanal Messaging Terverifikasi (WhatsApp / Telegram)
CREATE TABLE IF NOT EXISTS public.channel_links (
  id text PRIMARY KEY,
  channel text NOT NULL CHECK (channel IN ('WHATSAPP', 'TELEGRAM')),
  external_id_hash text NOT NULL,
  masked_sender text NOT NULL,
  uid text NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  linked_at text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (channel, external_id_hash)
);

CREATE INDEX IF NOT EXISTS idx_channel_links_uid
  ON public.channel_links (uid, channel);

-- 4. Tabel Tantangan OTP Tautan Kanal (Server-Only, Hash Only)
CREATE TABLE IF NOT EXISTS public.channel_otp_challenges (
  id text PRIMARY KEY,
  uid text NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  campus_id text,
  email text,
  channel text NOT NULL CHECK (channel IN ('WHATSAPP', 'TELEGRAM')),
  otp_hash text NOT NULL,
  expires_at_ms bigint NOT NULL,
  used_at_ms bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_channel_otp_uid_channel
  ON public.channel_otp_challenges (uid, channel, expires_at_ms DESC);

-- 5. Tabel Antrean Pengirim Kanal Belum Tertaut (Server-Only)
CREATE TABLE IF NOT EXISTS public.channel_unlinked_attempts (
  id text PRIMARY KEY,
  channel text NOT NULL CHECK (channel IN ('WHATSAPP', 'TELEGRAM')),
  external_id_hash text NOT NULL,
  masked_sender text NOT NULL,
  requested_campus_id text,
  requested_name text,
  last_message_preview text NOT NULL,
  last_seen_at text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (channel, external_id_hash)
);

-- 6. Tabel Idempotency Event Webhook (Server-Only)
CREATE TABLE IF NOT EXISTS public.webhook_processed_events (
  event_key text PRIMARY KEY,
  processed_at_ms bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 7. Tabel Rate Limit Bucket Persisten (Server-Only)
CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  rate_key text PRIMARY KEY,
  timestamps_ms jsonb NOT NULL DEFAULT '[]'::jsonb,
  blocked_until_ms bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 8. Tabel Log Notifikasi Outbound Kanal
CREATE TABLE IF NOT EXISTS public.outbound_notifications (
  id text PRIMARY KEY,
  channel text NOT NULL CHECK (channel IN ('WHATSAPP', 'TELEGRAM')),
  recipient_uid text NOT NULL,
  masked_recipient text NOT NULL,
  event_type text NOT NULL,
  summary text NOT NULL,
  delivered boolean NOT NULL DEFAULT false,
  delivery_reason text NOT NULL,
  created_at text NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_outbound_notifications_recipient
  ON public.outbound_notifications (recipient_uid, created_at DESC);

-- ============================================================================
-- RLS & Least-Privilege GRANTs (Zero Anon, Server-Only pada tabel sensitif)
-- ============================================================================
ALTER TABLE public.borrow_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_otp_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_unlinked_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webhook_processed_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbound_notifications ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.borrow_transactions,
  public.qr_tickets,
  public.channel_links,
  public.channel_otp_challenges,
  public.channel_unlinked_attempts,
  public.webhook_processed_events,
  public.rate_limit_buckets,
  public.outbound_notifications
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
  public.borrow_transactions,
  public.qr_tickets,
  public.channel_links,
  public.channel_otp_challenges,
  public.channel_unlinked_attempts,
  public.webhook_processed_events,
  public.rate_limit_buckets,
  public.outbound_notifications
TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.borrow_transactions,
  public.qr_tickets
TO authenticated;

GRANT SELECT ON TABLE
  public.channel_links,
  public.outbound_notifications
TO authenticated;

-- [1] RLS public.borrow_transactions
DROP POLICY IF EXISTS "borrow_transactions_select_owner_or_staff" ON public.borrow_transactions;
CREATE POLICY "borrow_transactions_select_owner_or_staff"
  ON public.borrow_transactions FOR SELECT TO authenticated
  USING (
    public.app_is_petugas()
    OR public.app_is_leader()
    OR (
      public.app_is_active_user()
      AND EXISTS (
        SELECT 1 FROM public.borrow_requests r
        WHERE r.id = borrow_transactions.request_id
          AND r.requester_uid = public.app_current_user_uid()
      )
    )
  );

DROP POLICY IF EXISTS "borrow_transactions_insert_petugas" ON public.borrow_transactions;
CREATE POLICY "borrow_transactions_insert_petugas"
  ON public.borrow_transactions FOR INSERT TO authenticated
  WITH CHECK (public.app_is_petugas());

DROP POLICY IF EXISTS "borrow_transactions_update_petugas" ON public.borrow_transactions;
CREATE POLICY "borrow_transactions_update_petugas"
  ON public.borrow_transactions FOR UPDATE TO authenticated
  USING (public.app_is_petugas())
  WITH CHECK (public.app_is_petugas());

DROP POLICY IF EXISTS "borrow_transactions_delete_admin" ON public.borrow_transactions;
CREATE POLICY "borrow_transactions_delete_admin"
  ON public.borrow_transactions FOR DELETE TO authenticated
  USING (public.app_is_admin());

-- [2] RLS public.qr_tickets
DROP POLICY IF EXISTS "qr_tickets_select_owner_or_staff" ON public.qr_tickets;
CREATE POLICY "qr_tickets_select_owner_or_staff"
  ON public.qr_tickets FOR SELECT TO authenticated
  USING (
    public.app_is_petugas()
    OR public.app_is_leader()
    OR (
      public.app_is_active_user()
      AND EXISTS (
        SELECT 1 FROM public.borrow_requests r
        WHERE r.id = qr_tickets.request_id
          AND r.requester_uid = public.app_current_user_uid()
      )
    )
  );

DROP POLICY IF EXISTS "qr_tickets_insert_admin" ON public.qr_tickets;
CREATE POLICY "qr_tickets_insert_admin"
  ON public.qr_tickets FOR INSERT TO authenticated
  WITH CHECK (public.app_is_admin());

DROP POLICY IF EXISTS "qr_tickets_update_petugas" ON public.qr_tickets;
CREATE POLICY "qr_tickets_update_petugas"
  ON public.qr_tickets FOR UPDATE TO authenticated
  USING (public.app_is_petugas())
  WITH CHECK (public.app_is_petugas());

DROP POLICY IF EXISTS "qr_tickets_delete_admin" ON public.qr_tickets;
CREATE POLICY "qr_tickets_delete_admin"
  ON public.qr_tickets FOR DELETE TO authenticated
  USING (public.app_is_admin());

-- [3] RLS public.channel_links & public.outbound_notifications (Read-Only for owner/admin; writes server-only)
DROP POLICY IF EXISTS "channel_links_select_owner_or_admin" ON public.channel_links;
CREATE POLICY "channel_links_select_owner_or_admin"
  ON public.channel_links FOR SELECT TO authenticated
  USING (
    public.app_is_admin()
    OR (public.app_is_active_user() AND uid = public.app_current_user_uid())
  );

DROP POLICY IF EXISTS "outbound_notifications_select_owner_or_staff" ON public.outbound_notifications;
CREATE POLICY "outbound_notifications_select_owner_or_staff"
  ON public.outbound_notifications FOR SELECT TO authenticated
  USING (
    public.app_is_petugas()
    OR (public.app_is_active_user() AND recipient_uid = public.app_current_user_uid())
  );

NOTIFY pgrst, 'reload schema';
