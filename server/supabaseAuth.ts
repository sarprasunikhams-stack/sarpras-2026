import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AccountStatus, CampusIdType, CampusUser, UserRole } from '../src/types/sarpras.ts';
import { createSupabasePublicClient, getServerSupabaseConfig } from './supabase.ts';

export const SUPABASE_BOOTSTRAP_SUPER_ADMIN_EMAIL = 'sarprasunikhams@gmail.com';
export const SUPABASE_BOOTSTRAP_SUPER_ADMIN_NIY = 'NIY-2017008';
export const SUPABASE_BOOTSTRAP_SUPER_ADMIN_NAME = 'Husni Marzuki Sadali, S.Pd';

export interface VerifiedAuthUser {
  uid: string;
  email?: string;
  emailVerified: boolean;
}

export function isActiveAccountStatus(status: string | undefined): boolean {
  return status === 'ACTIVE';
}

export function hasAllowedRole(
  role: UserRole | undefined,
  allowedRoles: readonly UserRole[]
): boolean {
  return Boolean(role && allowedRoles.includes(role));
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_ROLES: readonly UserRole[] = [
  'MAHASISWA',
  'DOSEN',
  'STAF',
  'PETUGAS_SARPRAS',
  'ADMIN_SARPRAS',
  'PIMPINAN',
  'SUPER_ADMIN',
];
const VALID_STATUSES: readonly AccountStatus[] = ['ACTIVE', 'PENDING_ACTIVATION', 'SUSPENDED'];

export interface VerifiedSupabaseJwtIdentity {
  authUserId: string;
  email: string;
  emailVerified: boolean;
  fullName?: string;
  aal?: 'aal1' | 'aal2' | string;
  roleClaim?: string;
  provider?: string;
  tokenVersionClaim?: number;
  issuedAt?: number;
  expiresAt?: number;
}

export type VerifySupabaseJwtResult =
  | {
      ok: true;
      identity: VerifiedSupabaseJwtIdentity;
      verificationMode: 'HS256_LOCAL' | 'SUPABASE_AUTH_API' | 'CUSTOM';
    }
  | {
      ok: false;
      statusCode: number;
      error: string;
    };

export interface VerifySupabaseJwtOptions {
  jwtSecret?: string;
  nowMs?: number;
  getUserFn?: (jwt: string) => Promise<{
    data?: {
      user?: {
        id?: string;
        email?: string | null;
        email_confirmed_at?: string | null;
        confirmed_at?: string | null;
        app_metadata?: Record<string, unknown>;
        user_metadata?: Record<string, unknown>;
      } | null;
    };
    error?: { message?: string } | null;
  }>;
}

function base64UrlToBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function isUuidString(value: string): boolean {
  return UUID_REGEX.test(String(value || '').trim());
}

export function isJwtFormat(token: string): boolean {
  const trimmed = String(token || '').trim();
  if (!trimmed || trimmed.startsWith('sarp1.')) return false;
  const parts = trimmed.split('.');
  return parts.length === 3 && parts.every((p) => /^[A-Za-z0-9_-]+$/.test(p));
}

export function isMfaAal2Verified(identity: VerifiedSupabaseJwtIdentity): boolean {
  return String(identity.aal || '').toLowerCase() === 'aal2';
}

export function createSignedTestSupabaseJwt(
  payload: Record<string, unknown>,
  jwtSecret: string
): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), 'utf8').toString('base64url');
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', jwtSecret)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

export async function verifySupabaseJwt(
  token: string,
  options?: VerifySupabaseJwtOptions
): Promise<VerifySupabaseJwtResult> {
  const rawToken = String(token || '').trim();
  if (!isJwtFormat(rawToken)) {
    return {
      ok: false,
      statusCode: 401,
      error: 'Format JWT Supabase Auth tidak valid.',
    };
  }

  const jwtSecret = (options?.jwtSecret ?? getServerSupabaseConfig().jwtSecret).trim();
  const nowSec = Math.floor((options?.nowMs ?? Date.now()) / 1000);

  if (jwtSecret) {
    const [headerB64, payloadB64, sigB64] = rawToken.split('.');
    let header: Record<string, unknown>;
    let payload: Record<string, unknown>;
    try {
      header = JSON.parse(base64UrlToBuffer(headerB64).toString('utf8')) as Record<string, unknown>;
      payload = JSON.parse(base64UrlToBuffer(payloadB64).toString('utf8')) as Record<string, unknown>;
    } catch {
      return { ok: false, statusCode: 401, error: 'Payload JWT tidak dapat dibaca.' };
    }

    if (header.alg === 'HS256') {
      const expectedSig = crypto
        .createHmac('sha256', jwtSecret)
        .update(`${headerB64}.${payloadB64}`)
        .digest('base64url');

      if (!constantTimeStringEqual(sigB64, expectedSig)) {
        return {
          ok: false,
          statusCode: 401,
          error: 'Signature JWT Supabase tidak valid.',
        };
      }

      if (typeof payload.exp !== 'number' || nowSec >= payload.exp) {
        return {
          ok: false,
          statusCode: 401,
          error: 'Sesi Supabase Auth telah kedaluwarsa. Silakan login ulang.',
        };
      }
      if (typeof payload.nbf === 'number' && nowSec < payload.nbf) {
        return {
          ok: false,
          statusCode: 401,
          error: 'Token Supabase Auth belum aktif digunakan.',
        };
      }

      const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
      if (!isUuidString(sub)) {
        return {
          ok: false,
          statusCode: 401,
          error: 'Subject (auth.users.id) pada JWT Supabase wajib berformat UUID valid.',
        };
      }

      const roleClaim = typeof payload.role === 'string' ? payload.role.trim() : '';
      if (roleClaim && roleClaim !== 'authenticated') {
        return {
          ok: false,
          statusCode: 403,
          error: 'Token bukan token pengguna terautentikasi Supabase Auth.',
        };
      }

      const appMeta =
        payload.app_metadata && typeof payload.app_metadata === 'object'
          ? (payload.app_metadata as Record<string, unknown>)
          : {};
      const userMeta =
        payload.user_metadata && typeof payload.user_metadata === 'object'
          ? (payload.user_metadata as Record<string, unknown>)
          : {};

      const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
      const emailVerified =
        userMeta.email_verified === true ||
        payload.email_verified === true ||
        Boolean(payload.email_confirmed_at);

      if (!email || !emailVerified) {
        return {
          ok: false,
          statusCode: 403,
          error: 'Email akun Supabase Auth belum terverifikasi.',
        };
      }

      return {
        ok: true,
        verificationMode: 'HS256_LOCAL',
        identity: {
          authUserId: sub,
          email,
          emailVerified: true,
          fullName:
            typeof userMeta.full_name === 'string'
              ? userMeta.full_name.trim()
              : typeof userMeta.name === 'string'
                ? userMeta.name.trim()
                : undefined,
          aal: typeof payload.aal === 'string' ? payload.aal : undefined,
          roleClaim: roleClaim || 'authenticated',
          provider: typeof appMeta.provider === 'string' ? appMeta.provider : undefined,
          tokenVersionClaim:
            typeof appMeta.token_version === 'number' ? appMeta.token_version : undefined,
          issuedAt: typeof payload.iat === 'number' ? payload.iat : undefined,
          expiresAt: payload.exp,
        },
      };
    }
  }

  // Fallback to Supabase Auth API getUser(jwt) (covers asymmetric RS256/ES256 or environments without SUPABASE_JWT_SECRET)
  const getUserFn =
    options?.getUserFn ??
    (async (jwt: string) => {
      const publicClient = createSupabasePublicClient();
      if (!publicClient) {
        return {
          data: { user: null },
          error: { message: 'Supabase Auth client belum dikonfigurasi di server.' },
        };
      }
      return publicClient.auth.getUser(jwt);
    });

  try {
    const res = await getUserFn(rawToken);
    const user = res?.data?.user;
    if (res?.error || !user || !user.id || !isUuidString(user.id)) {
      return {
        ok: false,
        statusCode: 401,
        error: res?.error?.message || 'Token Supabase Auth tidak valid atau kedaluwarsa.',
      };
    }

    const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
    const emailVerified = Boolean(
      user.email_confirmed_at ||
        user.confirmed_at ||
        (user.user_metadata as Record<string, unknown> | undefined)?.email_verified === true
    );
    if (!email || !emailVerified) {
      return {
        ok: false,
        statusCode: 403,
        error: 'Email akun Supabase Auth belum terverifikasi.',
      };
    }

    const userMeta = (user.user_metadata ?? {}) as Record<string, unknown>;
    const appMeta = (user.app_metadata ?? {}) as Record<string, unknown>;

    return {
      ok: true,
      verificationMode: options?.getUserFn ? 'CUSTOM' : 'SUPABASE_AUTH_API',
      identity: {
        authUserId: user.id,
        email,
        emailVerified: true,
        fullName:
          typeof userMeta.full_name === 'string'
            ? userMeta.full_name.trim()
            : typeof userMeta.name === 'string'
              ? userMeta.name.trim()
              : undefined,
        roleClaim: 'authenticated',
        provider: typeof appMeta.provider === 'string' ? appMeta.provider : undefined,
        tokenVersionClaim:
          typeof appMeta.token_version === 'number' ? appMeta.token_version : undefined,
      },
    };
  } catch {
    return {
      ok: false,
      statusCode: 401,
      error: 'Gagal memverifikasi token sesi ke Supabase Auth.',
    };
  }
}

export function mapDbUserRowToCampusUser(row: Record<string, unknown>): CampusUser {
  const rawRole = String(row.role || 'MAHASISWA').trim() as UserRole;
  const role: UserRole = VALID_ROLES.includes(rawRole) ? rawRole : 'MAHASISWA';
  const rawStatus = String(row.account_status || 'PENDING_ACTIVATION').trim() as AccountStatus;
  const accountStatus: AccountStatus = VALID_STATUSES.includes(rawStatus)
    ? rawStatus
    : 'PENDING_ACTIVATION';
  const rawIdType = String(row.campus_id_type || 'NIM').trim().toUpperCase() as CampusIdType;
  const campusIdType: CampusIdType =
    rawIdType === 'NIY' || rawIdType === 'NIDN' ? rawIdType : 'NIM';

  return {
    uid: String(row.uid || ''),
    authUserId: typeof row.auth_user_id === 'string' ? row.auth_user_id : undefined,
    legacyFirebaseUid:
      typeof row.legacy_firebase_uid === 'string' ? row.legacy_firebase_uid : undefined,
    tokenVersion: typeof row.token_version === 'number' ? row.token_version : 1,
    mfaEnrolled: Boolean(row.mfa_enrolled),
    campusId: String(row.campus_id || ''),
    campusIdType,
    name: String(row.name || 'Pengguna Kampus'),
    email: String(row.email || ''),
    unit: String(row.unit || ''),
    role,
    accountStatus,
    whatsappLinked: Boolean(row.whatsapp_linked),
    telegramLinked: Boolean(row.telegram_linked),
    verifiedAt: typeof row.verified_at === 'string' ? row.verified_at : undefined,
    authMethod:
      row.auth_method === 'GOOGLE_ONLY' ||
      row.auth_method === 'CAMPUS_PASSWORD' ||
      row.auth_method === 'HYBRID'
        ? row.auth_method
        : undefined,
    passwordSetAt: typeof row.password_set_at === 'string' ? row.password_set_at : undefined,
    mustChangePassword: Boolean(row.must_change_password),
    lastLoginAt: typeof row.last_login_at === 'string' ? row.last_login_at : undefined,
  };
}

export type ResolveCanonicalUserResult =
  | { ok: true; profile: CampusUser; linkedNow: boolean }
  | { ok: false; statusCode: number; error: string; accountStatus?: AccountStatus };

export async function resolveCanonicalSupabaseUser(params: {
  supabaseService: SupabaseClient;
  identity: VerifiedSupabaseJwtIdentity;
  expectedTokenVersion?: number;
}): Promise<ResolveCanonicalUserResult> {
  const { supabaseService, identity } = params;

  // 1. Canonical lookup by auth_user_id (UUID Supabase Auth)
  const byAuthRes = await supabaseService
    .from('users')
    .select('*')
    .eq('auth_user_id', identity.authUserId)
    .maybeSingle();

  let row = (byAuthRes.data as Record<string, unknown> | null) ?? null;
  let linkedNow = false;

  // 2. Fallback safe lookup by verified email to map pre-existing / migrated campus users
  if (!row && identity.email) {
    const byEmailRes = await supabaseService
      .from('users')
      .select('*')
      .ilike('email', identity.email)
      .maybeSingle();

    const matchedByEmail = (byEmailRes.data as Record<string, unknown> | null) ?? null;
    if (matchedByEmail) {
      // Do not hijack a row already linked to a different auth.users.id UUID
      if (
        typeof matchedByEmail.auth_user_id === 'string' &&
        matchedByEmail.auth_user_id &&
        matchedByEmail.auth_user_id !== identity.authUserId
      ) {
        return {
          ok: false,
          statusCode: 403,
          error: 'Email akun sudah terhubung ke identitas autentikasi lain. Hubungi Super Admin SARPRAS.',
        };
      }

      const nowIso = new Date().toISOString();
      await supabaseService
        .from('users')
        .update({
          auth_user_id: identity.authUserId,
          last_login_at: nowIso,
          updated_at: nowIso,
        })
        .eq('uid', String(matchedByEmail.uid));

      row = { ...matchedByEmail, auth_user_id: identity.authUserId, last_login_at: nowIso };
      linkedNow = true;
    }
  }

  if (!row) {
    return {
      ok: false,
      statusCode: 403,
      accountStatus: 'PENDING_ACTIVATION',
      error:
        'Profil kampus Anda belum terdaftar di database SARPRAS. Jalankan provisioning profil atau minta aktivasi Admin SARPRAS.',
    };
  }

  const profile = mapDbUserRowToCampusUser(row);

  if (
    typeof params.expectedTokenVersion === 'number' &&
    typeof profile.tokenVersion === 'number' &&
    params.expectedTokenVersion < profile.tokenVersion
  ) {
    return {
      ok: false,
      statusCode: 401,
      error: 'Sesi telah dicabut oleh pengguna atau Admin SARPRAS. Silakan login kembali.',
    };
  }

  if (
    typeof identity.tokenVersionClaim === 'number' &&
    typeof profile.tokenVersion === 'number' &&
    identity.tokenVersionClaim < profile.tokenVersion
  ) {
    return {
      ok: false,
      statusCode: 401,
      error: 'Sesi Supabase Anda telah dicabut. Silakan login ulang.',
    };
  }

  if (profile.accountStatus !== 'ACTIVE') {
    return {
      ok: false,
      statusCode: 403,
      accountStatus: profile.accountStatus,
      error:
        profile.accountStatus === 'SUSPENDED'
          ? 'Akses ditolak: akun Anda sedang ditangguhkan oleh Admin SARPRAS.'
          : 'Akses ditolak: akun Anda berstatus PENDING_ACTIVATION dan menunggu aktivasi Admin SARPRAS.',
    };
  }

  return { ok: true, profile, linkedNow };
}

export async function bootstrapOrProvisionSupabaseUser(params: {
  supabaseService: SupabaseClient;
  identity: VerifiedSupabaseJwtIdentity;
  bootstrapPasscode?: string;
  configuredBootstrapPasscode?: string;
  requireMfaForSuperAdminBootstrap?: boolean;
}): Promise<
  | { ok: true; statusCode: number; profile: CampusUser; created: boolean; message: string }
  | { ok: false; statusCode: number; error: string }
> {
  const { supabaseService, identity } = params;

  const existingByAuth = await supabaseService
    .from('users')
    .select('*')
    .eq('auth_user_id', identity.authUserId)
    .maybeSingle();

  const existingByEmail = existingByAuth.data
    ? null
    : await supabaseService
        .from('users')
        .select('*')
        .ilike('email', identity.email)
        .maybeSingle();

  const existingRow =
    (existingByAuth.data as Record<string, unknown> | null) ??
    (existingByEmail?.data as Record<string, unknown> | null) ??
    null;

  if (existingRow) {
    if (
      typeof existingRow.auth_user_id === 'string' &&
      existingRow.auth_user_id &&
      existingRow.auth_user_id !== identity.authUserId
    ) {
      return {
        ok: false,
        statusCode: 409,
        error: 'Konflik pemetaan identitas: email sudah terhubung ke UUID Supabase lain.',
      };
    }

    const nowIso = new Date().toISOString();
    if (!existingRow.auth_user_id) {
      await supabaseService
        .from('users')
        .update({
          auth_user_id: identity.authUserId,
          last_login_at: nowIso,
          updated_at: nowIso,
        })
        .eq('uid', String(existingRow.uid));
    }

    const profile = mapDbUserRowToCampusUser({
      ...existingRow,
      auth_user_id: identity.authUserId,
    });
    return {
      ok: true,
      statusCode: 200,
      profile,
      created: false,
      message: 'Profil kampus terhubung ke identitas kanonis Supabase Auth.',
    };
  }

  const isBootstrapCandidate =
    identity.emailVerified && identity.email.toLowerCase() === SUPABASE_BOOTSTRAP_SUPER_ADMIN_EMAIL;

  if (isBootstrapCandidate) {
    const existingSuperAdmins = await supabaseService
      .from('users')
      .select('uid')
      .eq('role', 'SUPER_ADMIN')
      .limit(1);

    if (Array.isArray(existingSuperAdmins.data) && existingSuperAdmins.data.length > 0) {
      return {
        ok: false,
        statusCode: 403,
        error:
          'Bootstrap Super Admin sudah pernah dilakukan. Penambahan Super Admin baru hanya boleh lewat otorisasi server oleh Super Admin aktif.',
      };
    }

    const expectedPasscode = (
      params.configuredBootstrapPasscode ??
      process.env.SUPER_ADMIN_BOOTSTRAP_PASSCODE ??
      ''
    ).trim();

    if (expectedPasscode) {
      const provided = String(params.bootstrapPasscode ?? '').trim();
      if (!provided || !constantTimeStringEqual(provided, expectedPasscode)) {
        return {
          ok: false,
          statusCode: 403,
          error: 'Passcode bootstrap server SUPER_ADMIN_BOOTSTRAP_PASSCODE wajib cocok.',
        };
      }
    }

    if (params.requireMfaForSuperAdminBootstrap && !isMfaAal2Verified(identity)) {
      return {
        ok: false,
        statusCode: 403,
        error: 'Kebijakan keamanan mewajibkan verifikasi MFA (aal2) untuk bootstrap Super Admin.',
      };
    }

    const nowIso = new Date().toISOString();
    const superRow = {
      uid: `uid_${identity.authUserId}`,
      auth_user_id: identity.authUserId,
      campus_id: SUPABASE_BOOTSTRAP_SUPER_ADMIN_NIY,
      campus_id_type: 'NIY',
      name: SUPABASE_BOOTSTRAP_SUPER_ADMIN_NAME,
      email: identity.email,
      unit: 'Bagian Sarana & Prasarana (Kepala SARPRAS)',
      role: 'SUPER_ADMIN',
      account_status: 'ACTIVE',
      whatsapp_linked: false,
      telegram_linked: false,
      auth_method: 'GOOGLE_ONLY',
      token_version: 1,
      mfa_enrolled: isMfaAal2Verified(identity),
      verified_at: nowIso,
      last_login_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const { error } = await supabaseService.from('users').insert(superRow);
    if (error) {
      return {
        ok: false,
        statusCode: 500,
        error: `Gagal menyimpan profil Super Admin bootstrap: ${error.message}`,
      };
    }

    await supabaseService.from('audit_logs').insert({
      actor_uid: superRow.uid,
      actor_name: superRow.name,
      actor_role: 'SUPER_ADMIN',
      action: 'BOOTSTRAP_SUPER_ADMIN_SUPABASE',
      entity_type: 'USER',
      entity_id: superRow.uid,
      timestamp: nowIso,
      summary: 'Bootstrap awal Super Admin dilakukan secara terkontrol melalui backend Supabase.',
    });

    return {
      ok: true,
      statusCode: 201,
      profile: mapDbUserRowToCampusUser(superRow),
      created: true,
      message: 'Bootstrap Super Admin SARPRAS berhasil diverifikasi dan dibuat di PostgreSQL.',
    };
  }

  // Regular authenticated new user -> strictly safe default MAHASISWA + PENDING_ACTIVATION
  const nowIso = new Date().toISOString();
  const safeUid = `uid_${identity.authUserId}`;
  const defaultRow = {
    uid: safeUid,
    auth_user_id: identity.authUserId,
    campus_id: `PENDING-${identity.authUserId.slice(0, 8).toUpperCase()}`,
    campus_id_type: 'NIM',
    name: identity.fullName || 'Pengguna Kampus',
    email: identity.email,
    unit: 'Menunggu Verifikasi Unit',
    role: 'MAHASISWA',
    account_status: 'PENDING_ACTIVATION',
    whatsapp_linked: false,
    telegram_linked: false,
    auth_method: 'GOOGLE_ONLY',
    token_version: 1,
    mfa_enrolled: isMfaAal2Verified(identity),
    last_login_at: nowIso,
    created_at: nowIso,
    updated_at: nowIso,
  };

  const { error } = await supabaseService.from('users').insert(defaultRow);
  if (error) {
    return {
      ok: false,
      statusCode: 500,
      error: `Gagal membuat profil pengguna baru: ${error.message}`,
    };
  }

  return {
    ok: true,
    statusCode: 201,
    profile: mapDbUserRowToCampusUser(defaultRow),
    created: true,
    message: 'Profil akun dibuat dengan status PENDING_ACTIVATION menunggu aktivasi Admin SARPRAS.',
  };
}

export async function revokeSupabaseUserSessions(params: {
  supabaseService: SupabaseClient;
  actor: CampusUser;
  targetUid: string;
  reason?: string;
}): Promise<
  | { ok: true; targetUid: string; newTokenVersion: number; supabaseGlobalSignOutOk: boolean }
  | { ok: false; statusCode: number; error: string }
> {
  const { supabaseService, actor, targetUid } = params;
  const targetRes = await supabaseService
    .from('users')
    .select('uid, auth_user_id, role, token_version')
    .eq('uid', targetUid)
    .maybeSingle();

  const row = (targetRes.data as Record<string, unknown> | null) ?? null;
  if (!row) {
    return { ok: false, statusCode: 404, error: 'Akun target tidak ditemukan.' };
  }

  if (row.role === 'SUPER_ADMIN' && actor.role !== 'SUPER_ADMIN' && actor.uid !== targetUid) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: sesi akun Super Admin hanya dapat dicabut oleh pemilik akun atau Super Admin lain.',
    };
  }

  const nextTokenVersion = (typeof row.token_version === 'number' ? row.token_version : 1) + 1;
  const nowIso = new Date().toISOString();

  await supabaseService
    .from('users')
    .update({ token_version: nextTokenVersion, updated_at: nowIso })
    .eq('uid', targetUid);

  await supabaseService
    .from('auth_campus_credentials')
    .update({ token_version: nextTokenVersion, updated_at: nowIso })
    .eq('uid', targetUid);

  let supabaseGlobalSignOutOk = false;
  const authUserId = typeof row.auth_user_id === 'string' ? row.auth_user_id : '';
  if (authUserId && supabaseService.auth?.admin && typeof supabaseService.auth.admin.signOut === 'function') {
    try {
      const signOutRes = await supabaseService.auth.admin.signOut(authUserId, 'global');
      supabaseGlobalSignOutOk = !signOutRes?.error;
    } catch {
      supabaseGlobalSignOutOk = false;
    }
  }

  await supabaseService.from('audit_logs').insert({
    actor_uid: actor.uid,
    actor_name: actor.name,
    actor_role: actor.role,
    action: 'SESSION_REVOKED',
    entity_type: 'USER',
    entity_id: targetUid,
    timestamp: nowIso,
    summary: `Mencabut seluruh sesi aktif akun ${targetUid} (token_version -> ${nextTokenVersion}).`,
  });

  return {
    ok: true,
    targetUid,
    newTokenVersion: nextTokenVersion,
    supabaseGlobalSignOutOk,
  };
}
