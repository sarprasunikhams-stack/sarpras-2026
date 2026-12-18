-- ============================================================================
-- MIGRATION 0006: Immutable Audit Trigger, Backup Checksums & Restore Drills
-- Blueprint Tahap 6 (QA & Release Hardening / M6) — SARPRAS UNIKHAMS
-- ============================================================================
-- PRECONDITION:
--   1. Migrations 0001 s.d. 0005 sudah diterapkan.
--   2. Tabel audit_logs dan backup_exports tersedia di schema public.
--   3. Fungsi helper RBAC (app_is_admin, app_is_leader) tersedia di schema public.
--
-- POSTCONDITION:
--   1. public.audit_logs dilindungi trigger append-only (menolak UPDATE/DELETE
--      pada baris historis) untuk integritas audit forensik.
--   2. public.backup_exports memiliki kolom checksum_algorithm dan
--      reconciliation_summary.
--   3. public.restore_drills mencatat verifikasi restore ke environment
--      staging/terisolasi dengan RLS ketat (Admin/Pimpinan read, zero anon).
--
-- IMPACT / CATATAN DAMPAK:
--   - Aman dijalankan berulang (idempoten).
--   - Menjamin log audit yang sudah tercatat tidak dapat diubah/dihapus via SQL
--     aplikasi biasa.
--
-- ROLLBACK / FORWARD-FIX PLAN:
--   - Jika diperlukan perbaikan pada fungsi trigger audit, gunakan migration
--     forward-fix 0006b_*.sql untuk memperbarui fungsi trigger tanpa menghapus log.
-- ============================================================================

-- 1. Trigger Append-Only untuk public.audit_logs
CREATE OR REPLACE FUNCTION public.fn_prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs bersifat append-only dan tidak boleh diubah atau dihapus.';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_prevent_audit_log_mutation();

-- 2. Metadata Rekonsiliasi & Checksum pada public.backup_exports
ALTER TABLE public.backup_exports
  ADD COLUMN IF NOT EXISTS checksum_algorithm text NOT NULL DEFAULT 'SHA-256',
  ADD COLUMN IF NOT EXISTS reconciliation_summary jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 3. Tabel Log Restore Drill (M6)
CREATE TABLE IF NOT EXISTS public.restore_drills (
  id text PRIMARY KEY,
  backup_export_id text,
  environment text NOT NULL CHECK (environment IN ('LOCAL', 'STAGING', 'ISOLATED_DR')),
  status text NOT NULL CHECK (status IN ('PASSED', 'FAILED', 'PARTIAL')),
  checksum_verified boolean NOT NULL DEFAULT false,
  row_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  verified_by_uid text,
  verified_by_name text NOT NULL,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_restore_drills_created_at
  ON public.restore_drills (created_at DESC);

ALTER TABLE public.restore_drills ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.restore_drills FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.restore_drills TO service_role;
GRANT SELECT, INSERT ON TABLE public.restore_drills TO authenticated;

DROP POLICY IF EXISTS "restore_drills_select_admin_leader" ON public.restore_drills;
CREATE POLICY "restore_drills_select_admin_leader"
  ON public.restore_drills FOR SELECT TO authenticated
  USING (public.app_is_admin() OR public.app_is_leader());

DROP POLICY IF EXISTS "restore_drills_insert_admin" ON public.restore_drills;
CREATE POLICY "restore_drills_insert_admin"
  ON public.restore_drills FOR INSERT TO authenticated
  WITH CHECK (public.app_is_admin());

NOTIFY pgrst, 'reload schema';
