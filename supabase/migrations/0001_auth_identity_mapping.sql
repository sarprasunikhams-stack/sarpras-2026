-- ============================================================================
-- MIGRATION 0001: Supabase Auth Canonical Identity, Mapping & Server Auth Tables
-- Blueprint Tahap 1 (M1) — SARPRAS UNIKHAMS
-- ============================================================================
-- PRECONDITION:
--   1. Baseline M0 backup (Firebase Auth, Firestore, Supabase pg_dump) sudah diverifikasi.
--   2. public.users sudah ada dari baseline schema.sql.
--   3. Sebelum menjalankan di staging/produksi, operator memverifikasi tidak ada
--      duplikasi nilai non-kosong pada upper(trim(campus_id)) dan lower(trim(email)):
--        SELECT upper(trim(campus_id)) AS cid, count(*) FROM public.users
--        WHERE campus_id IS NOT NULL AND btrim(campus_id) <> '' GROUP BY 1 HAVING count(*) > 1;
--        SELECT lower(trim(email)) AS mail, count(*) FROM public.users
--        WHERE email IS NOT NULL AND btrim(email) <> '' GROUP BY 1 HAVING count(*) > 1;
--
-- POSTCONDITION:
--   1. public.users memiliki auth_user_id (uuid FK -> auth.users.id), legacy_firebase_uid,
--      token_version, mfa_enrolled, verified_at, password_set_at, must_change_password, last_login_at.
--   2. Tabel server-only auth_campus_credentials & auth_password_reset_tokens terbuat.
--   3. Fungsi SECURITY DEFINER RBAC helpers (app_current_user_uid, app_current_user_role,
--      app_is_active_user, app_is_petugas, app_is_admin, app_is_leader, app_is_super_admin) aktif.
--   4. Trigger prevent_user_privilege_escalation mencegah eskalasi role/status dari klien non-SuperAdmin.
--
-- IMPACT / CATATAN DAMPAK:
--   - Aman dijalankan berulang (idempoten).
--   - Tidak menghapus kolom uid (text PK) sehingga kompatibel selama masa transisi M1-M2.
--
-- ROLLBACK / FORWARD-FIX PLAN:
--   - Rollback trigger: DROP TRIGGER IF EXISTS trg_prevent_user_privilege_escalation ON public.users;
--   - Forward-Fix: Jika terdapat email/campus_id duplikat, selesaikan rekonsiliasi data
--     terlebih dahulu lalu buat ulang unique index terkait.
-- ============================================================================

-- 1. Perluasan kolom identitas kanonis pada public.users
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS auth_user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS legacy_firebase_uid text UNIQUE,
  ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS mfa_enrolled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS verified_at text,
  ADD COLUMN IF NOT EXISTS password_set_at text,
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_login_at text;

-- Index unik parsial ternormalisasi untuk mencegah akun ganda NIM/NIDN/NIY & email
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_campus_id_normalized_unique
  ON public.users (upper(btrim(campus_id)))
  WHERE campus_id IS NOT NULL AND btrim(campus_id) <> '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_normalized_unique
  ON public.users (lower(btrim(email)))
  WHERE email IS NOT NULL AND btrim(email) <> '';

CREATE INDEX IF NOT EXISTS idx_users_auth_user_id
  ON public.users (auth_user_id)
  WHERE auth_user_id IS NOT NULL;

-- Constraint nilai role & account_status yang sah sesuai matriks RBAC SARPRAS UNIKHAMS
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_users_valid_role' AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT chk_users_valid_role
      CHECK (role IN (
        'MAHASISWA',
        'DOSEN',
        'STAF',
        'PETUGAS_SARPRAS',
        'ADMIN_SARPRAS',
        'PIMPINAN',
        'SUPER_ADMIN'
      ));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_users_valid_account_status' AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT chk_users_valid_account_status
      CHECK (account_status IN ('ACTIVE', 'PENDING_ACTIVATION', 'SUSPENDED'));
  END IF;
END $$;

-- 2. Tabel Server-Only untuk Kredensial Kampus & Token Reset Password (Default-Deny bagi klien)
CREATE TABLE IF NOT EXISTS public.auth_campus_credentials (
  uid text PRIMARY KEY REFERENCES public.users(uid) ON DELETE CASCADE,
  password_hash text NOT NULL,
  token_version integer NOT NULL DEFAULT 1,
  password_set_at text NOT NULL,
  must_change_password boolean NOT NULL DEFAULT false,
  last_login_at text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.auth_password_reset_tokens (
  token_id text PRIMARY KEY,
  uid text NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  code_hash text NOT NULL,
  issued_by_uid text NOT NULL,
  issued_at_ms bigint NOT NULL,
  expires_at_ms bigint NOT NULL,
  used_at_ms bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_auth_reset_tokens_uid
  ON public.auth_password_reset_tokens (uid, expires_at_ms DESC);

-- 3. Fungsi SECURITY DEFINER untuk Resolusi Identitas & RBAC dari PostgreSQL (Anti-Spoofing)
CREATE OR REPLACE FUNCTION public.app_current_user_uid()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT u.uid
  FROM public.users u
  WHERE u.auth_user_id = auth.uid()
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.app_current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT u.role
  FROM public.users u
  WHERE u.auth_user_id = auth.uid()
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.app_is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.auth_user_id = auth.uid()
      AND u.account_status = 'ACTIVE'
  );
$$;

CREATE OR REPLACE FUNCTION public.app_is_petugas()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT public.app_is_active_user()
    AND public.app_current_user_role() IN ('PETUGAS_SARPRAS', 'ADMIN_SARPRAS', 'SUPER_ADMIN');
$$;

CREATE OR REPLACE FUNCTION public.app_is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT public.app_is_active_user()
    AND public.app_current_user_role() IN ('ADMIN_SARPRAS', 'SUPER_ADMIN');
$$;

CREATE OR REPLACE FUNCTION public.app_is_leader()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT public.app_is_active_user()
    AND public.app_current_user_role() IN ('PIMPINAN', 'SUPER_ADMIN');
$$;

CREATE OR REPLACE FUNCTION public.app_is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT public.app_is_active_user()
    AND public.app_current_user_role() = 'SUPER_ADMIN';
$$;

-- 4. Trigger Anti-Privilege-Escalation pada public.users
CREATE OR REPLACE FUNCTION public.prevent_user_privilege_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  -- Backend dengan service_role memiliki otoritas terkontrol
  IF auth.role() = 'service_role' THEN
    RETURN NEW;
  END IF;

  -- Hanya SUPER_ADMIN aktif yang boleh mengubah role, auth_user_id, atau menyentuh akun SUPER_ADMIN
  IF NOT public.app_is_super_admin() THEN
    IF NEW.uid IS DISTINCT FROM OLD.uid
       OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
       OR NEW.legacy_firebase_uid IS DISTINCT FROM OLD.legacy_firebase_uid
       OR NEW.role IS DISTINCT FROM OLD.role
       OR NEW.token_version IS DISTINCT FROM OLD.token_version THEN
      RAISE EXCEPTION 'Akses ditolak: perubahan identitas kanonis, role, atau token_version hanya diizinkan oleh Super Admin atau server.';
    END IF;

    IF OLD.role = 'SUPER_ADMIN' THEN
      RAISE EXCEPTION 'Akses ditolak: akun Super Admin tidak dapat diubah oleh pengguna non-Super Admin.';
    END IF;

    IF NOT public.app_is_admin() THEN
      IF NEW.account_status IS DISTINCT FROM OLD.account_status
         OR NEW.campus_id IS DISTINCT FROM OLD.campus_id
         OR NEW.campus_id_type IS DISTINCT FROM OLD.campus_id_type THEN
        RAISE EXCEPTION 'Akses ditolak: pengguna biasa tidak boleh mengubah status akun atau identitas kampus sendiri.';
      END IF;
    END IF;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_user_privilege_escalation ON public.users;
CREATE TRIGGER trg_prevent_user_privilege_escalation
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_user_privilege_escalation();

NOTIFY pgrst, 'reload schema';
