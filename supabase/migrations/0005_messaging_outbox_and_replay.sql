-- ============================================================================
-- MIGRATION 0005: Persistent Messaging Outbox, Encrypted Recipient & Replay Guard
-- Blueprint Tahap 5 (Telegram & WhatsApp Hardening) — SARPRAS UNIKHAMS
-- ============================================================================
-- PRECONDITION:
--   1. Migrations 0001 s.d. 0004 sudah diterapkan.
--   2. Tabel channel_links, channel_otp_challenges, channel_unlinked_attempts,
--      webhook_processed_events, rate_limit_buckets, outbound_notifications
--      sudah tersedia di schema public.
--   3. Fungsi helper RBAC SECURITY DEFINER (app_current_user_uid,
--      app_is_active_user, app_is_petugas, app_is_admin) tersedia di schema public.
--
-- POSTCONDITION:
--   1. public.channel_links memiliki external_id_enc (enkripsi server-only),
--      status aktif, dan pencabutan; kolom external_id_enc tidak pernah bisa
--      di-SELECT oleh role anon maupun authenticated (hanya service_role).
--   2. public.channel_otp_challenges mendukung batas percobaan OTP (attempt_count,
--      max_attempts, invalidated_at_ms, otp_salt) untuk mencegah brute force.
--   3. public.webhook_processed_events mendukung channel, event_timestamp_ms,
--      dan expires_at untuk proteksi replay/restart.
--   4. public.notification_outbox tersedia sebagai queue persisten dengan
--      idempotency_key unik, retry backoff, status QUEUED/RETRY_WAIT/DELIVERED/
--      DEAD_LETTER, serta correlation_id.
--   5. public.outbound_notifications diperkaya dengan outbox_id, status,
--      attempt_count, dan correlation_id dengan RLS ketat.
--
-- IMPACT / CATATAN DAMPAK:
--   - Aman dijalankan berulang (idempoten).
--   - Memperketat column-level privilege pada channel_links agar encrypted
--     recipient identifier hanya terbaca oleh backend service_role.
--
-- ROLLBACK / FORWARD-FIX PLAN:
--   - Tambahkan migration forward-fix 0005b_*.sql bila perlu menyesuaikan
--     max_attempts atau kebijakan retensi outbox. Tidak menghapus data historis.
-- ============================================================================

-- 1. Hardening public.channel_links (Encrypted Recipient & Lifecycle)
ALTER TABLE public.channel_links
  ADD COLUMN IF NOT EXISTS external_id_enc text,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS verified_by_uid text,
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_channel_links_uid_active
  ON public.channel_links (uid, channel, is_active);

-- Lindungi external_id_enc agar role authenticated tidak pernah membacanya via PostgREST
REVOKE SELECT ON TABLE public.channel_links FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  channel,
  external_id_hash,
  masked_sender,
  uid,
  linked_at,
  is_active,
  revoked_at,
  created_at
) ON TABLE public.channel_links TO authenticated;
GRANT ALL ON TABLE public.channel_links TO service_role;

-- 2. Hardening public.channel_otp_challenges (Salted Hash & Brute-Force Lockout)
ALTER TABLE public.channel_otp_challenges
  ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS invalidated_at_ms bigint,
  ADD COLUMN IF NOT EXISTS otp_salt text;

-- 3. Hardening public.webhook_processed_events (Replay Window & Channel Tracking)
ALTER TABLE public.webhook_processed_events
  ADD COLUMN IF NOT EXISTS channel text,
  ADD COLUMN IF NOT EXISTS event_timestamp_ms bigint,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_webhook_processed_events_channel_ts
  ON public.webhook_processed_events (channel, processed_at_ms DESC);

-- 4. Durable Outbox Queue Table (Server-Only)
CREATE TABLE IF NOT EXISTS public.notification_outbox (
  id text PRIMARY KEY,
  idempotency_key text UNIQUE,
  channel text NOT NULL CHECK (channel IN ('WHATSAPP', 'TELEGRAM')),
  recipient_uid text NOT NULL,
  masked_recipient text NOT NULL,
  event_type text NOT NULL,
  payload_text text NOT NULL,
  qr_ticket_id text,
  status text NOT NULL DEFAULT 'QUEUED'
    CHECK (status IN ('QUEUED', 'PROCESSING', 'RETRY_WAIT', 'DELIVERED', 'DEAD_LETTER')),
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 4,
  next_retry_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  last_error text,
  correlation_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_notification_outbox_pending
  ON public.notification_outbox (status, next_retry_at ASC);

CREATE INDEX IF NOT EXISTS idx_notification_outbox_recipient
  ON public.notification_outbox (recipient_uid, created_at DESC);

-- 5. Enrich public.outbound_notifications (Delivery Logs)
ALTER TABLE public.outbound_notifications
  ADD COLUMN IF NOT EXISTS outbox_id text,
  ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'SENT',
  ADD COLUMN IF NOT EXISTS correlation_id text;

CREATE INDEX IF NOT EXISTS idx_outbound_notifications_outbox
  ON public.outbound_notifications (outbox_id);

-- 6. RLS & Least-Privilege Privileges
ALTER TABLE public.notification_outbox ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.notification_outbox,
  public.channel_otp_challenges,
  public.channel_unlinked_attempts,
  public.webhook_processed_events,
  public.rate_limit_buckets
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
  public.notification_outbox,
  public.channel_otp_challenges,
  public.channel_unlinked_attempts,
  public.webhook_processed_events,
  public.rate_limit_buckets
TO service_role;

DROP POLICY IF EXISTS "notification_outbox_service_only" ON public.notification_outbox;
DROP POLICY IF EXISTS "notification_outbox_deny_client" ON public.notification_outbox;
CREATE POLICY "notification_outbox_deny_client"
  ON public.notification_outbox FOR ALL TO anon, authenticated
  USING (false)
  WITH CHECK (false);

NOTIFY pgrst, 'reload schema';
