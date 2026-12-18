-- ============================================================================
-- MIGRATION 0004: Multi-Provider AI Registry, RAG Knowledge Base, Usage & Privacy
-- Blueprint Tahap 4 (M4) — SARPRAS UNIKHAMS
-- ============================================================================
-- PRECONDITION:
--   1. Migration 0001, 0002, 0002b, dan 0003 sudah diterapkan.
--   2. Tabel public.ai_knowledge_documents, public.ai_knowledge_chunks,
--      public.ai_conversation_logs, dan public.ai_feedback sudah ada.
--   3. Fungsi helper RBAC (app_current_user_uid, app_is_active_user,
--      app_is_admin, app_is_leader, app_is_super_admin) tersedia di schema public.
--
-- POSTCONDITION:
--   1. Dokumen pengetahuan AI memiliki owner_uid, publication_status,
--      effective_date, version, allowed_roles, dan source_ref.
--   2. Chunk pengetahuan memiliki metadata JSONB dan embedding JSONB untuk
--      hybrid semantic + lexical retrieval dengan filter hak akses role.
--   3. Tabel public.ai_provider_configs menyimpan konfigurasi engine utama,
--      cadangan (fallback), parameter, timeout, retry, dan batas anggaran
--      tanpa pernah menyimpan API key/secret plaintext.
--   4. Tabel public.ai_usage_logs mencatat provider, model, latensi, token,
--      status, error_code, dan estimasi biaya tanpa mencatat prompt sensitif.
--   5. Riwayat percakapan & feedback AI terisolasi ketat per user_uid dengan
--      kebijakan retensi (retention_expires_at) dan RLS tanpa USING(true).
--
-- IMPACT / CATATAN DAMPAK:
--   - Aman dijalankan berulang (idempoten).
--   - Dokumen lama yang sudah aktif otomatis dipetakan menjadi PUBLISHED
--     dengan version = 1 dan akses seluruh role kampus aktif.
--
-- ROLLBACK / FORWARD-FIX PLAN:
--   - Tidak menghapus kolom pada tabel lama; bila ada penyesuaian parameter
--     provider atau retensi, gunakan migration forward-fix 0004b_*.sql.
-- ============================================================================

-- Helper role teks aman untuk RLS RAG (mengembalikan role pengguna aktif saat ini)
CREATE OR REPLACE FUNCTION public.app_current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.role
  FROM public.users u
  WHERE u.auth_user_id = auth.uid()
    AND u.account_status = 'ACTIVE'
  LIMIT 1;
$$;

-- 1. Perluasan Tabel Dokumen Knowledge Base AI (Metadata, Versi & ACL)
ALTER TABLE public.ai_knowledge_documents
  ADD COLUMN IF NOT EXISTS owner_uid text REFERENCES public.users(uid) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS publication_status text NOT NULL DEFAULT 'PUBLISHED',
  ADD COLUMN IF NOT EXISTS effective_date text NOT NULL DEFAULT '2026-01-01',
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS allowed_roles text[] NOT NULL DEFAULT ARRAY[
    'MAHASISWA',
    'DOSEN',
    'STAF',
    'PETUGAS_SARPRAS',
    'ADMIN_SARPRAS',
    'PIMPINAN',
    'SUPER_ADMIN'
  ]::text[],
  ADD COLUMN IF NOT EXISTS source_ref text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_ai_knowledge_publication_status'
      AND conrelid = 'public.ai_knowledge_documents'::regclass
  ) THEN
    ALTER TABLE public.ai_knowledge_documents
      ADD CONSTRAINT chk_ai_knowledge_publication_status
      CHECK (publication_status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_ai_knowledge_version_positive'
      AND conrelid = 'public.ai_knowledge_documents'::regclass
  ) THEN
    ALTER TABLE public.ai_knowledge_documents
      ADD CONSTRAINT chk_ai_knowledge_version_positive
      CHECK (version >= 1);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ai_knowledge_docs_status_active
  ON public.ai_knowledge_documents (publication_status, is_active, category);

-- 2. Perluasan Tabel Chunk Knowledge Base AI (Metadata & Embedding Vektor)
ALTER TABLE public.ai_knowledge_chunks
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS embedding jsonb;

CREATE INDEX IF NOT EXISTS idx_ai_knowledge_chunks_doc_idx
  ON public.ai_knowledge_chunks (document_id, chunk_index);

CREATE INDEX IF NOT EXISTS idx_ai_knowledge_chunks_keywords_gin
  ON public.ai_knowledge_chunks USING gin (keywords);

-- 3. Perluasan Log Percakapan AI (Isolasi Pengguna, Sitasi, & Kebijakan Retensi)
ALTER TABLE public.ai_conversation_logs
  ADD COLUMN IF NOT EXISTS provider_id text,
  ADD COLUMN IF NOT EXISTS model_id text,
  ADD COLUMN IF NOT EXISTS latency_ms integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tokens_used integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS citations jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS retention_expires_at timestamptz NOT NULL DEFAULT (now() + interval '90 days');

CREATE INDEX IF NOT EXISTS idx_ai_conversation_logs_user_created
  ON public.ai_conversation_logs (user_uid, created_at DESC);

-- 4. Perluasan Tabel Feedback AI (Kepemilikan Eksplisit untuk Anti-IDOR)
ALTER TABLE public.ai_feedback
  ADD COLUMN IF NOT EXISTS user_uid text REFERENCES public.users(uid) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_ai_feedback_conversation_id
  ON public.ai_feedback (conversation_id);

-- 5. Tabel Konfigurasi Provider AI Persisten (Metadata Only, Zero Plaintext API Keys)
CREATE TABLE IF NOT EXISTS public.ai_provider_configs (
  id text PRIMARY KEY DEFAULT 'default',
  primary_provider text NOT NULL DEFAULT 'gemini',
  primary_model text NOT NULL DEFAULT 'gemini-4-hydrogen',
  fallback_provider text,
  fallback_model text,
  fallback_enabled boolean NOT NULL DEFAULT true,
  response_style text NOT NULL DEFAULT 'STANDAR'
    CHECK (response_style IN ('RINGKAS', 'STANDAR', 'DETAIL')),
  temperature numeric(3,2) NOT NULL DEFAULT 0.30
    CHECK (temperature >= 0 AND temperature <= 1),
  max_tokens integer NOT NULL DEFAULT 1024
    CHECK (max_tokens BETWEEN 128 AND 8192),
  timeout_ms integer NOT NULL DEFAULT 20000
    CHECK (timeout_ms BETWEEN 2000 AND 60000),
  max_retries integer NOT NULL DEFAULT 1
    CHECK (max_retries BETWEEN 0 AND 3),
  daily_token_budget integer NOT NULL DEFAULT 250000
    CHECK (daily_token_budget >= 1000),
  monthly_budget_usd numeric(10,2) NOT NULL DEFAULT 25.00
    CHECK (monthly_budget_usd >= 0),
  secret_env_refs jsonb NOT NULL DEFAULT '{
    "gemini": "GEMINI_API_KEY",
    "deepseek": "DEEPSEEK_API_KEY",
    "claude": "ANTHROPIC_API_KEY",
    "openai": "OPENAI_API_KEY",
    "groq": "GROQ_API_KEY",
    "custom": "CUSTOM_AI_API_KEY"
  }'::jsonb,
  updated_by_uid text REFERENCES public.users(uid) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.ai_provider_configs (
  id,
  primary_provider,
  primary_model,
  fallback_provider,
  fallback_model,
  fallback_enabled,
  response_style
)
VALUES (
  'default',
  'gemini',
  'gemini-4-hydrogen',
  'deepseek',
  'deepseek-chat',
  true,
  'STANDAR'
)
ON CONFLICT (id) DO NOTHING;

-- 6. Tabel Telemetry Penggunaan AI (Server-Side Usage, Latency, Error Code & Cost Estimate)
CREATE TABLE IF NOT EXISTS public.ai_usage_logs (
  id text PRIMARY KEY,
  user_uid text REFERENCES public.users(uid) ON DELETE SET NULL,
  provider_id text NOT NULL,
  model_id text NOT NULL,
  fallback_used boolean NOT NULL DEFAULT false,
  fallback_from_provider text,
  operation text NOT NULL CHECK (operation IN ('assistant', 'summarize', 'test_connection', 'embedding')),
  status text NOT NULL CHECK (status IN ('SUCCESS', 'FAILED', 'RATE_LIMITED', 'AUTH_ERROR', 'BUDGET_EXCEEDED')),
  error_code text,
  latency_ms integer NOT NULL DEFAULT 0,
  prompt_tokens integer NOT NULL DEFAULT 0,
  completion_tokens integer NOT NULL DEFAULT 0,
  total_tokens integer NOT NULL DEFAULT 0,
  estimated_cost_usd numeric(12,6) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_created
  ON public.ai_usage_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_user_created
  ON public.ai_usage_logs (user_uid, created_at DESC);

-- ============================================================================
-- 7. RLS & Least-Privilege GRANTs untuk Seluruh Tabel AI Tahap 4
-- ============================================================================
ALTER TABLE public.ai_knowledge_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_knowledge_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_conversation_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_provider_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.ai_provider_configs,
  public.ai_usage_logs
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
  public.ai_provider_configs,
  public.ai_usage_logs
TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ai_provider_configs TO authenticated;
GRANT SELECT ON TABLE public.ai_usage_logs TO authenticated;

-- Perbarui policy SELECT dokumen & chunk agar menghormati publication_status + allowed_roles
DROP POLICY IF EXISTS "ai_docs_select_active" ON public.ai_knowledge_documents;
CREATE POLICY "ai_docs_select_active"
  ON public.ai_knowledge_documents FOR SELECT TO authenticated
  USING (
    public.app_is_admin()
    OR (
      public.app_is_active_user()
      AND is_active = true
      AND publication_status = 'PUBLISHED'
      AND (
        array_length(allowed_roles, 1) IS NULL
        OR public.app_current_user_role() = ANY(allowed_roles)
      )
    )
  );

DROP POLICY IF EXISTS "ai_chunks_select_active" ON public.ai_knowledge_chunks;
CREATE POLICY "ai_chunks_select_active"
  ON public.ai_knowledge_chunks FOR SELECT TO authenticated
  USING (
    public.app_is_admin()
    OR (
      public.app_is_active_user()
      AND EXISTS (
        SELECT 1 FROM public.ai_knowledge_documents d
        WHERE d.id = ai_knowledge_chunks.document_id
          AND d.is_active = true
          AND d.publication_status = 'PUBLISHED'
          AND (
            array_length(d.allowed_roles, 1) IS NULL
            OR public.app_current_user_role() = ANY(d.allowed_roles)
          )
      )
    )
  );

-- Izinkan pemilik menghapus riwayat percakapan miliknya sendiri (kebijakan privasi/retensi)
DROP POLICY IF EXISTS "ai_logs_delete_owner_or_super_admin" ON public.ai_conversation_logs;
CREATE POLICY "ai_logs_delete_owner_or_super_admin"
  ON public.ai_conversation_logs FOR DELETE TO authenticated
  USING (
    public.app_is_active_user()
    AND (user_uid = public.app_current_user_uid() OR public.app_is_super_admin())
  );

-- Perketat ai_feedback agar hanya pemilik conversation_id atau Super Admin yang dapat melihat/menilai
DROP POLICY IF EXISTS "ai_feedback_select_owner_or_super_admin" ON public.ai_feedback;
CREATE POLICY "ai_feedback_select_owner_or_super_admin"
  ON public.ai_feedback FOR SELECT TO authenticated
  USING (
    public.app_is_active_user()
    AND (
      public.app_is_super_admin()
      OR EXISTS (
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
    AND (user_uid IS NULL OR user_uid = public.app_current_user_uid())
    AND EXISTS (
      SELECT 1 FROM public.ai_conversation_logs c
      WHERE c.id = ai_feedback.conversation_id
        AND c.user_uid = public.app_current_user_uid()
    )
  );

-- Policy ai_provider_configs: baca untuk pengguna aktif, tulis hanya Admin/Super Admin
DROP POLICY IF EXISTS "ai_provider_configs_select_active" ON public.ai_provider_configs;
CREATE POLICY "ai_provider_configs_select_active"
  ON public.ai_provider_configs FOR SELECT TO authenticated
  USING (public.app_is_active_user());

DROP POLICY IF EXISTS "ai_provider_configs_write_admin" ON public.ai_provider_configs;
CREATE POLICY "ai_provider_configs_write_admin"
  ON public.ai_provider_configs FOR ALL TO authenticated
  USING (public.app_is_admin() OR public.app_is_super_admin())
  WITH CHECK (public.app_is_admin() OR public.app_is_super_admin());

-- Policy ai_usage_logs: pengguna melihat miliknya sendiri, Admin/Pimpinan melihat ringkasan agregat
DROP POLICY IF EXISTS "ai_usage_logs_select_self_or_admin" ON public.ai_usage_logs;
CREATE POLICY "ai_usage_logs_select_self_or_admin"
  ON public.ai_usage_logs FOR SELECT TO authenticated
  USING (
    public.app_is_active_user()
    AND (
      user_uid = public.app_current_user_uid()
      OR public.app_is_admin()
      OR public.app_is_leader()
    )
  );
