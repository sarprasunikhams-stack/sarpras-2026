-- ============================================================================
-- MIGRATION 0002: Strict Per-Table RLS, Least-Privilege GRANTs, Private Storage & Append-Only Audit
-- Blueprint Tahap 1 (M2) — SARPRAS UNIKHAMS
-- ============================================================================
-- PRECONDITION:
--   1. Migration 0001_auth_identity_mapping.sql sudah diterapkan.
--   2. Minimal akun admin uji sudah terpetakan ke public.users.auth_user_id sebelum
--      klien non-backend mengakses tabel secara langsung.
--
-- POSTCONDITION:
--   1. Seluruh policy permisif sarpras_client_rw_* (USING true) dan sarpras_exports_bucket_*
--      untuk anon telah dihapus total.
--   2. Role anon tidak memiliki GRANT maupun policy akses ke tabel privat atau Storage.
--   3. Tabel auth_campus_credentials & auth_password_reset_tokens berstatus default-deny (server-only).
--   4. Setiap dari 16 tabel operasional memiliki policy RLS eksplisit per operasi & role/ownership.
--   5. public.audit_logs bersifat strictly append-only (RLS + trigger prevent_audit_log_mutation).
--   6. Bucket sarpras-exports tetap private (public = false) dengan policy prefix role/owner.
--
-- IMPACT / CATATAN DAMPAK:
--   - Klien browser yang belum login atau masih mengandalkan anon key tanpa JWT Supabase
--     akan ditolak saat membaca/menulis tabel privat (perilaku keamanan yang diharapkan).
--   - Operasi backend tepercaya harus memakai service_role atau JWT pengguna terautentikasi.
--
-- ROLLBACK / FORWARD-FIX PLAN:
--   - Jangan pernah membuka kembali USING(true) pada tabel privat.
--   - Forward-Fix: Bila workflow sah membutuhkan akses tambahan, tambahkan policy spesifik
--     berbasis role/ownership pada migration berikutnya (0002b_*.sql).
-- ============================================================================

-- 1. Pastikan RLS aktif di seluruh tabel (16 tabel inti + 2 tabel kredensial server)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.borrow_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_slots_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.damage_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.procurement_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backup_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_knowledge_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_knowledge_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_conversation_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_campus_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_password_reset_tokens ENABLE ROW LEVEL SECURITY;

-- 2. Hapus seluruh policy permisif lama (USING true / WITH CHECK true)
DO $$
DECLARE
  tbl text;
  tables text[] := ARRAY[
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
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS "sarpras_client_rw_%s" ON public.%I', tbl, tbl);
  END LOOP;
END $$;

-- 3. Audit & Restrict GRANTs (Least Privilege)
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON SCHEMA public FROM anon;

GRANT USAGE ON SCHEMA public TO authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- Tabel kredensial & reset password TIDAK diberi grant sama sekali ke anon maupun authenticated
REVOKE ALL ON TABLE public.auth_campus_credentials FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.auth_password_reset_tokens FROM PUBLIC, anon, authenticated;

-- Grant minimal ke authenticated (selanjutnya disaring per baris oleh RLS)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.users,
  public.assets,
  public.asset_items,
  public.rooms,
  public.borrow_requests,
  public.room_bookings,
  public.room_slots_locks,
  public.damage_reports,
  public.procurement_requests,
  public.settings,
  public.backup_exports,
  public.ai_knowledge_documents,
  public.ai_knowledge_chunks,
  public.ai_conversation_logs
TO authenticated;

-- audit_logs & ai_feedback hanya SELECT/INSERT bagi authenticated (tanpa UPDATE/DELETE)
GRANT SELECT, INSERT ON TABLE public.audit_logs TO authenticated;
GRANT SELECT, INSERT ON TABLE public.ai_feedback TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- 4. Perluasan audit_logs + penegakan append-only
ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS request_id text,
  ADD COLUMN IF NOT EXISTS changes_safe jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Audit log bersifat append-only dan tidak dapat diubah atau dihapus.';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_audit_log_mutation ON public.audit_logs;
CREATE TRIGGER trg_prevent_audit_log_mutation
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_audit_log_mutation();

-- 5. Policy RLS Ketat Per Tabel & Operasi

-- [A] public.users
DROP POLICY IF EXISTS "users_select_self_or_staff" ON public.users;
CREATE POLICY "users_select_self_or_staff"
  ON public.users FOR SELECT TO authenticated
  USING (
    auth_user_id = auth.uid()
    OR public.app_is_petugas()
    OR public.app_is_leader()
  );

DROP POLICY IF EXISTS "users_insert_self_pending_or_super_admin" ON public.users;
CREATE POLICY "users_insert_self_pending_or_super_admin"
  ON public.users FOR INSERT TO authenticated
  WITH CHECK (
    public.app_is_super_admin()
    OR (
      auth_user_id = auth.uid()
      AND role = 'MAHASISWA'
      AND account_status = 'PENDING_ACTIVATION'
    )
  );

DROP POLICY IF EXISTS "users_update_self_or_admin" ON public.users;
CREATE POLICY "users_update_self_or_admin"
  ON public.users FOR UPDATE TO authenticated
  USING (
    auth_user_id = auth.uid()
    OR (public.app_is_admin() AND role <> 'SUPER_ADMIN')
    OR public.app_is_super_admin()
  )
  WITH CHECK (
    auth_user_id = auth.uid()
    OR (public.app_is_admin() AND role <> 'SUPER_ADMIN')
    OR public.app_is_super_admin()
  );

DROP POLICY IF EXISTS "users_delete_admin" ON public.users;
CREATE POLICY "users_delete_admin"
  ON public.users FOR DELETE TO authenticated
  USING (
    (public.app_is_admin() OR public.app_is_super_admin())
    AND uid <> public.app_current_user_uid()
    AND role <> 'SUPER_ADMIN'
  );

-- [B] public.assets
DROP POLICY IF EXISTS "assets_select_active" ON public.assets;
CREATE POLICY "assets_select_active"
  ON public.assets FOR SELECT TO authenticated
  USING (public.app_is_active_user());

DROP POLICY IF EXISTS "assets_insert_admin" ON public.assets;
CREATE POLICY "assets_insert_admin"
  ON public.assets FOR INSERT TO authenticated
  WITH CHECK (public.app_is_admin());

DROP POLICY IF EXISTS "assets_update_petugas" ON public.assets;
CREATE POLICY "assets_update_petugas"
  ON public.assets FOR UPDATE TO authenticated
  USING (public.app_is_petugas())
  WITH CHECK (public.app_is_petugas());

DROP POLICY IF EXISTS "assets_delete_admin" ON public.assets;
CREATE POLICY "assets_delete_admin"
  ON public.assets FOR DELETE TO authenticated
  USING (public.app_is_admin());

-- [C] public.asset_items
DROP POLICY IF EXISTS "asset_items_select_active" ON public.asset_items;
CREATE POLICY "asset_items_select_active"
  ON public.asset_items FOR SELECT TO authenticated
  USING (public.app_is_active_user());

DROP POLICY IF EXISTS "asset_items_insert_admin" ON public.asset_items;
CREATE POLICY "asset_items_insert_admin"
  ON public.asset_items FOR INSERT TO authenticated
  WITH CHECK (public.app_is_admin());

DROP POLICY IF EXISTS "asset_items_update_petugas" ON public.asset_items;
CREATE POLICY "asset_items_update_petugas"
  ON public.asset_items FOR UPDATE TO authenticated
  USING (public.app_is_petugas())
  WITH CHECK (public.app_is_petugas());

DROP POLICY IF EXISTS "asset_items_delete_admin" ON public.asset_items;
CREATE POLICY "asset_items_delete_admin"
  ON public.asset_items FOR DELETE TO authenticated
  USING (public.app_is_admin());

-- [D] public.rooms
DROP POLICY IF EXISTS "rooms_select_active" ON public.rooms;
CREATE POLICY "rooms_select_active"
  ON public.rooms FOR SELECT TO authenticated
  USING (public.app_is_active_user());

DROP POLICY IF EXISTS "rooms_insert_admin" ON public.rooms;
CREATE POLICY "rooms_insert_admin"
  ON public.rooms FOR INSERT TO authenticated
  WITH CHECK (public.app_is_admin());

DROP POLICY IF EXISTS "rooms_update_admin" ON public.rooms;
CREATE POLICY "rooms_update_admin"
  ON public.rooms FOR UPDATE TO authenticated
  USING (public.app_is_admin())
  WITH CHECK (public.app_is_admin());

DROP POLICY IF EXISTS "rooms_delete_admin" ON public.rooms;
CREATE POLICY "rooms_delete_admin"
  ON public.rooms FOR DELETE TO authenticated
  USING (public.app_is_admin());

-- [E] public.borrow_requests
DROP POLICY IF EXISTS "borrow_requests_select_owner_or_staff" ON public.borrow_requests;
CREATE POLICY "borrow_requests_select_owner_or_staff"
  ON public.borrow_requests FOR SELECT TO authenticated
  USING (
    public.app_is_active_user()
    AND (
      requester_uid = public.app_current_user_uid()
      OR public.app_is_petugas()
      OR public.app_is_leader()
    )
  );

DROP POLICY IF EXISTS "borrow_requests_insert_owner" ON public.borrow_requests;
CREATE POLICY "borrow_requests_insert_owner"
  ON public.borrow_requests FOR INSERT TO authenticated
  WITH CHECK (
    public.app_is_active_user()
    AND requester_uid = public.app_current_user_uid()
    AND status = 'PENDING_REVIEW'
  );

DROP POLICY IF EXISTS "borrow_requests_update_staff_or_pending_owner" ON public.borrow_requests;
CREATE POLICY "borrow_requests_update_staff_or_pending_owner"
  ON public.borrow_requests FOR UPDATE TO authenticated
  USING (
    public.app_is_petugas()
    OR (
      public.app_is_active_user()
      AND requester_uid = public.app_current_user_uid()
      AND status = 'PENDING_REVIEW'
    )
  )
  WITH CHECK (
    public.app_is_petugas()
    OR (
      public.app_is_active_user()
      AND requester_uid = public.app_current_user_uid()
      AND status IN ('PENDING_REVIEW', 'CANCELLED')
    )
  );

DROP POLICY IF EXISTS "borrow_requests_delete_admin" ON public.borrow_requests;
CREATE POLICY "borrow_requests_delete_admin"
  ON public.borrow_requests FOR DELETE TO authenticated
  USING (public.app_is_admin());

-- [F] public.room_bookings
DROP POLICY IF EXISTS "room_bookings_select_owner_or_staff" ON public.room_bookings;
CREATE POLICY "room_bookings_select_owner_or_staff"
  ON public.room_bookings FOR SELECT TO authenticated
  USING (
    public.app_is_active_user()
    AND (
      requester_uid = public.app_current_user_uid()
      OR public.app_is_petugas()
      OR public.app_is_leader()
    )
  );

DROP POLICY IF EXISTS "room_bookings_insert_owner" ON public.room_bookings;
CREATE POLICY "room_bookings_insert_owner"
  ON public.room_bookings FOR INSERT TO authenticated
  WITH CHECK (
    public.app_is_active_user()
    AND requester_uid = public.app_current_user_uid()
    AND status = 'PENDING_REVIEW'
  );

DROP POLICY IF EXISTS "room_bookings_update_admin_or_pending_owner" ON public.room_bookings;
CREATE POLICY "room_bookings_update_admin_or_pending_owner"
  ON public.room_bookings FOR UPDATE TO authenticated
  USING (
    public.app_is_admin()
    OR (
      public.app_is_active_user()
      AND requester_uid = public.app_current_user_uid()
      AND status = 'PENDING_REVIEW'
    )
  )
  WITH CHECK (
    public.app_is_admin()
    OR (
      public.app_is_active_user()
      AND requester_uid = public.app_current_user_uid()
      AND status IN ('PENDING_REVIEW', 'CANCELLED')
    )
  );

DROP POLICY IF EXISTS "room_bookings_delete_admin" ON public.room_bookings;
CREATE POLICY "room_bookings_delete_admin"
  ON public.room_bookings FOR DELETE TO authenticated
  USING (public.app_is_admin());

-- [G] public.room_slots_locks
DROP POLICY IF EXISTS "room_slots_locks_select_active" ON public.room_slots_locks;
CREATE POLICY "room_slots_locks_select_active"
  ON public.room_slots_locks FOR SELECT TO authenticated
  USING (public.app_is_active_user());

DROP POLICY IF EXISTS "room_slots_locks_insert_admin" ON public.room_slots_locks;
CREATE POLICY "room_slots_locks_insert_admin"
  ON public.room_slots_locks FOR INSERT TO authenticated
  WITH CHECK (public.app_is_admin());

DROP POLICY IF EXISTS "room_slots_locks_update_admin" ON public.room_slots_locks;
CREATE POLICY "room_slots_locks_update_admin"
  ON public.room_slots_locks FOR UPDATE TO authenticated
  USING (public.app_is_admin())
  WITH CHECK (public.app_is_admin());

DROP POLICY IF EXISTS "room_slots_locks_delete_admin" ON public.room_slots_locks;
CREATE POLICY "room_slots_locks_delete_admin"
  ON public.room_slots_locks FOR DELETE TO authenticated
  USING (public.app_is_admin());

-- [H] public.damage_reports
DROP POLICY IF EXISTS "damage_reports_select_owner_or_staff" ON public.damage_reports;
CREATE POLICY "damage_reports_select_owner_or_staff"
  ON public.damage_reports FOR SELECT TO authenticated
  USING (
    public.app_is_active_user()
    AND (
      reporter_uid = public.app_current_user_uid()
      OR public.app_is_petugas()
      OR public.app_is_leader()
    )
  );

DROP POLICY IF EXISTS "damage_reports_insert_owner" ON public.damage_reports;
CREATE POLICY "damage_reports_insert_owner"
  ON public.damage_reports FOR INSERT TO authenticated
  WITH CHECK (
    public.app_is_active_user()
    AND reporter_uid = public.app_current_user_uid()
    AND status = 'OPEN'
  );

DROP POLICY IF EXISTS "damage_reports_update_staff_or_open_owner" ON public.damage_reports;
CREATE POLICY "damage_reports_update_staff_or_open_owner"
  ON public.damage_reports FOR UPDATE TO authenticated
  USING (
    public.app_is_petugas()
    OR (
      public.app_is_active_user()
      AND reporter_uid = public.app_current_user_uid()
      AND status = 'OPEN'
    )
  )
  WITH CHECK (
    public.app_is_petugas()
    OR (
      public.app_is_active_user()
      AND reporter_uid = public.app_current_user_uid()
      AND status = 'OPEN'
    )
  );

DROP POLICY IF EXISTS "damage_reports_delete_admin" ON public.damage_reports;
CREATE POLICY "damage_reports_delete_admin"
  ON public.damage_reports FOR DELETE TO authenticated
  USING (public.app_is_admin());

-- [I] public.procurement_requests
DROP POLICY IF EXISTS "procurement_select_owner_admin_leader" ON public.procurement_requests;
CREATE POLICY "procurement_select_owner_admin_leader"
  ON public.procurement_requests FOR SELECT TO authenticated
  USING (
    public.app_is_active_user()
    AND (
      requester_uid = public.app_current_user_uid()
      OR public.app_is_admin()
      OR public.app_is_leader()
    )
  );

DROP POLICY IF EXISTS "procurement_insert_owner" ON public.procurement_requests;
CREATE POLICY "procurement_insert_owner"
  ON public.procurement_requests FOR INSERT TO authenticated
  WITH CHECK (
    public.app_is_active_user()
    AND requester_uid = public.app_current_user_uid()
    AND status = 'PENDING_REVIEW'
  );

DROP POLICY IF EXISTS "procurement_update_admin_leader_or_pending_owner" ON public.procurement_requests;
CREATE POLICY "procurement_update_admin_leader_or_pending_owner"
  ON public.procurement_requests FOR UPDATE TO authenticated
  USING (
    public.app_is_admin()
    OR public.app_is_leader()
    OR (
      public.app_is_active_user()
      AND requester_uid = public.app_current_user_uid()
      AND status = 'PENDING_REVIEW'
    )
  )
  WITH CHECK (
    public.app_is_admin()
    OR public.app_is_leader()
    OR (
      public.app_is_active_user()
      AND requester_uid = public.app_current_user_uid()
      AND status IN ('PENDING_REVIEW', 'CANCELLED')
    )
  );

DROP POLICY IF EXISTS "procurement_delete_admin_or_leader" ON public.procurement_requests;
CREATE POLICY "procurement_delete_admin_or_leader"
  ON public.procurement_requests FOR DELETE TO authenticated
  USING (public.app_is_admin() OR public.app_is_leader());

-- [J] public.audit_logs (Strictly Append-Only)
DROP POLICY IF EXISTS "audit_logs_select_admin_or_leader" ON public.audit_logs;
CREATE POLICY "audit_logs_select_admin_or_leader"
  ON public.audit_logs FOR SELECT TO authenticated
  USING (public.app_is_admin() OR public.app_is_leader());

DROP POLICY IF EXISTS "audit_logs_insert_authenticated_actor" ON public.audit_logs;
CREATE POLICY "audit_logs_insert_authenticated_actor"
  ON public.audit_logs FOR INSERT TO authenticated
  WITH CHECK (
    public.app_is_active_user()
    AND (actor_uid IS NULL OR actor_uid = public.app_current_user_uid())
  );

DROP POLICY IF EXISTS "audit_logs_update_denied" ON public.audit_logs;
CREATE POLICY "audit_logs_update_denied"
  ON public.audit_logs FOR UPDATE TO authenticated
  USING (false);

DROP POLICY IF EXISTS "audit_logs_delete_denied" ON public.audit_logs;
CREATE POLICY "audit_logs_delete_denied"
  ON public.audit_logs FOR DELETE TO authenticated
  USING (false);

-- [K] public.settings
DROP POLICY IF EXISTS "settings_select_active" ON public.settings;
CREATE POLICY "settings_select_active"
  ON public.settings FOR SELECT TO authenticated
  USING (public.app_is_active_user());

DROP POLICY IF EXISTS "settings_insert_super_admin" ON public.settings;
CREATE POLICY "settings_insert_super_admin"
  ON public.settings FOR INSERT TO authenticated
  WITH CHECK (public.app_is_super_admin());

DROP POLICY IF EXISTS "settings_update_super_admin" ON public.settings;
CREATE POLICY "settings_update_super_admin"
  ON public.settings FOR UPDATE TO authenticated
  USING (public.app_is_super_admin())
  WITH CHECK (public.app_is_super_admin());

DROP POLICY IF EXISTS "settings_delete_super_admin" ON public.settings;
CREATE POLICY "settings_delete_super_admin"
  ON public.settings FOR DELETE TO authenticated
  USING (public.app_is_super_admin());

-- [L] public.backup_exports
DROP POLICY IF EXISTS "backup_exports_select_admin" ON public.backup_exports;
CREATE POLICY "backup_exports_select_admin"
  ON public.backup_exports FOR SELECT TO authenticated
  USING (public.app_is_admin() OR public.app_is_leader());

DROP POLICY IF EXISTS "backup_exports_insert_admin" ON public.backup_exports;
CREATE POLICY "backup_exports_insert_admin"
  ON public.backup_exports FOR INSERT TO authenticated
  WITH CHECK (public.app_is_admin());

DROP POLICY IF EXISTS "backup_exports_update_super_admin" ON public.backup_exports;
CREATE POLICY "backup_exports_update_super_admin"
  ON public.backup_exports FOR UPDATE TO authenticated
  USING (public.app_is_super_admin())
  WITH CHECK (public.app_is_super_admin());

DROP POLICY IF EXISTS "backup_exports_delete_super_admin" ON public.backup_exports;
CREATE POLICY "backup_exports_delete_super_admin"
  ON public.backup_exports FOR DELETE TO authenticated
  USING (public.app_is_super_admin());

-- [M] public.ai_knowledge_documents & public.ai_knowledge_chunks
DROP POLICY IF EXISTS "ai_docs_select_active" ON public.ai_knowledge_documents;
CREATE POLICY "ai_docs_select_active"
  ON public.ai_knowledge_documents FOR SELECT TO authenticated
  USING (
    public.app_is_admin()
    OR (public.app_is_active_user() AND is_active = true)
  );

DROP POLICY IF EXISTS "ai_docs_insert_admin" ON public.ai_knowledge_documents;
CREATE POLICY "ai_docs_insert_admin"
  ON public.ai_knowledge_documents FOR INSERT TO authenticated
  WITH CHECK (public.app_is_admin());

DROP POLICY IF EXISTS "ai_docs_update_admin" ON public.ai_knowledge_documents;
CREATE POLICY "ai_docs_update_admin"
  ON public.ai_knowledge_documents FOR UPDATE TO authenticated
  USING (public.app_is_admin())
  WITH CHECK (public.app_is_admin());

DROP POLICY IF EXISTS "ai_docs_delete_admin" ON public.ai_knowledge_documents;
CREATE POLICY "ai_docs_delete_admin"
  ON public.ai_knowledge_documents FOR DELETE TO authenticated
  USING (public.app_is_admin());

DROP POLICY IF EXISTS "ai_chunks_select_active" ON public.ai_knowledge_chunks;
CREATE POLICY "ai_chunks_select_active"
  ON public.ai_knowledge_chunks FOR SELECT TO authenticated
  USING (
    public.app_is_admin()
    OR (
      public.app_is_active_user()
      AND EXISTS (
        SELECT 1 FROM public.ai_knowledge_documents d
        WHERE d.id = ai_knowledge_chunks.document_id AND d.is_active = true
      )
    )
  );

DROP POLICY IF EXISTS "ai_chunks_insert_admin" ON public.ai_knowledge_chunks;
CREATE POLICY "ai_chunks_insert_admin"
  ON public.ai_knowledge_chunks FOR INSERT TO authenticated
  WITH CHECK (public.app_is_admin());

DROP POLICY IF EXISTS "ai_chunks_update_admin" ON public.ai_knowledge_chunks;
CREATE POLICY "ai_chunks_update_admin"
  ON public.ai_knowledge_chunks FOR UPDATE TO authenticated
  USING (public.app_is_admin())
  WITH CHECK (public.app_is_admin());

DROP POLICY IF EXISTS "ai_chunks_delete_admin" ON public.ai_knowledge_chunks;
CREATE POLICY "ai_chunks_delete_admin"
  ON public.ai_knowledge_chunks FOR DELETE TO authenticated
  USING (public.app_is_admin());

-- [N] public.ai_conversation_logs & public.ai_feedback
DROP POLICY IF EXISTS "ai_logs_select_owner_or_super_admin" ON public.ai_conversation_logs;
CREATE POLICY "ai_logs_select_owner_or_super_admin"
  ON public.ai_conversation_logs FOR SELECT TO authenticated
  USING (
    public.app_is_active_user()
    AND (user_uid = public.app_current_user_uid() OR public.app_is_super_admin())
  );

DROP POLICY IF EXISTS "ai_logs_insert_owner" ON public.ai_conversation_logs;
CREATE POLICY "ai_logs_insert_owner"
  ON public.ai_conversation_logs FOR INSERT TO authenticated
  WITH CHECK (
    public.app_is_active_user()
    AND user_uid = public.app_current_user_uid()
  );

DROP POLICY IF EXISTS "ai_logs_update_denied" ON public.ai_conversation_logs;
CREATE POLICY "ai_logs_update_denied"
  ON public.ai_conversation_logs FOR UPDATE TO authenticated
  USING (false);

DROP POLICY IF EXISTS "ai_logs_delete_owner_or_super_admin" ON public.ai_conversation_logs;
CREATE POLICY "ai_logs_delete_owner_or_super_admin"
  ON public.ai_conversation_logs FOR DELETE TO authenticated
  USING (
    public.app_is_active_user()
    AND (user_uid = public.app_current_user_uid() OR public.app_is_super_admin())
  );

DROP POLICY IF EXISTS "ai_feedback_select_owner_or_super_admin" ON public.ai_feedback;
CREATE POLICY "ai_feedback_select_owner_or_super_admin"
  ON public.ai_feedback FOR SELECT TO authenticated
  USING (
    public.app_is_super_admin()
    OR (
      public.app_is_active_user()
      AND EXISTS (
        SELECT 1 FROM public.ai_conversation_logs c
        WHERE c.id = ai_feedback.conversation_id
          AND c.user_uid = public.app_current_user_uid()
      )
    )
  );

DROP POLICY IF EXISTS "ai_feedback_insert_owner" ON public.ai_feedback;
CREATE POLICY "ai_feedback_insert_owner"
  ON public.ai_feedback FOR INSERT TO authenticated
  WITH CHECK (
    public.app_is_active_user()
    AND EXISTS (
      SELECT 1 FROM public.ai_conversation_logs c
      WHERE c.id = ai_feedback.conversation_id
        AND c.user_uid = public.app_current_user_uid()
    )
  );

DROP POLICY IF EXISTS "ai_feedback_update_denied" ON public.ai_feedback;
CREATE POLICY "ai_feedback_update_denied"
  ON public.ai_feedback FOR UPDATE TO authenticated
  USING (false);

DROP POLICY IF EXISTS "ai_feedback_delete_denied" ON public.ai_feedback;
CREATE POLICY "ai_feedback_delete_denied"
  ON public.ai_feedback FOR DELETE TO authenticated
  USING (false);

-- 6. Storage Bucket & Storage Object Policies (Private Bucket + Role/Owner Prefix + Zero Anon)
DO $$
BEGIN
  UPDATE storage.buckets
  SET
    public = false,
    file_size_limit = 10485760,
    allowed_mime_types = ARRAY[
      'application/json',
      'text/csv',
      'text/plain',
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp'
    ]
  WHERE id = 'sarpras-exports';
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

DROP POLICY IF EXISTS "sarpras_exports_bucket_select" ON storage.objects;
DROP POLICY IF EXISTS "sarpras_exports_bucket_insert" ON storage.objects;
DROP POLICY IF EXISTS "sarpras_exports_bucket_update" ON storage.objects;
DROP POLICY IF EXISTS "sarpras_exports_bucket_delete" ON storage.objects;

DROP POLICY IF EXISTS "sarpras_exports_auth_select" ON storage.objects;
CREATE POLICY "sarpras_exports_auth_select"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'sarpras-exports'
    AND (
      public.app_is_admin()
      OR (
        public.app_is_active_user()
        AND name LIKE ('damage-evidence/' || public.app_current_user_uid() || '/%')
      )
      OR (
        public.app_is_petugas()
        AND (name LIKE 'damage-evidence/%' OR name LIKE 'reports/%')
      )
    )
  );

DROP POLICY IF EXISTS "sarpras_exports_auth_insert" ON storage.objects;
CREATE POLICY "sarpras_exports_auth_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'sarpras-exports'
    AND (
      (
        public.app_is_admin()
        AND (
          name LIKE 'reports/%'
          OR name LIKE 'backups/%'
          OR name LIKE 'imports/%'
          OR name LIKE 'knowledge/%'
        )
      )
      OR (
        public.app_is_active_user()
        AND name LIKE ('damage-evidence/' || public.app_current_user_uid() || '/%')
      )
    )
  );

DROP POLICY IF EXISTS "sarpras_exports_auth_update" ON storage.objects;
CREATE POLICY "sarpras_exports_auth_update"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'sarpras-exports' AND public.app_is_admin())
  WITH CHECK (bucket_id = 'sarpras-exports' AND public.app_is_admin());

DROP POLICY IF EXISTS "sarpras_exports_auth_delete" ON storage.objects;
CREATE POLICY "sarpras_exports_auth_delete"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'sarpras-exports' AND public.app_is_admin());

NOTIFY pgrst, 'reload schema';
