import type { SupabaseClient } from '@supabase/supabase-js';
import type { CampusUser } from '../src/types/sarpras.ts';
import type {
  CampusAuthEngine,
  PersistedAuthStore,
  StoredCredential,
  StoredResetToken,
} from './campusAuth.ts';
import { mapDbUserRowToCampusUser } from './supabaseAuth.ts';

function toUserDbRow(user: CampusUser): Record<string, unknown> {
  const row: Record<string, unknown> = {
    uid: user.uid,
    campus_id: user.campusId,
    campus_id_type: user.campusIdType,
    name: user.name,
    email: user.email,
    unit: user.unit,
    role: user.role,
    account_status: user.accountStatus,
    whatsapp_linked: Boolean(user.whatsappLinked),
    telegram_linked: Boolean(user.telegramLinked),
    auth_method: user.authMethod ?? 'CAMPUS_PASSWORD',
    token_version: typeof user.tokenVersion === 'number' ? user.tokenVersion : 1,
    mfa_enrolled: Boolean(user.mfaEnrolled),
    verified_at: user.verifiedAt ?? null,
    password_set_at: user.passwordSetAt ?? null,
    must_change_password: Boolean(user.mustChangePassword),
    last_login_at: user.lastLoginAt ?? null,
    updated_at: new Date().toISOString(),
  };
  if (user.authUserId) {
    row.auth_user_id = user.authUserId;
  }
  if (user.legacyFirebaseUid) {
    row.legacy_firebase_uid = user.legacyFirebaseUid;
  }
  return row;
}

function toCredentialDbRow(cred: StoredCredential): Record<string, unknown> {
  return {
    uid: cred.uid,
    password_hash: cred.passwordHash,
    token_version: cred.tokenVersion,
    password_set_at: cred.passwordSetAt,
    must_change_password: Boolean(cred.mustChangePassword),
    last_login_at: cred.lastLoginAt ?? null,
    updated_at: new Date().toISOString(),
  };
}

function toResetTokenDbRow(tok: StoredResetToken): Record<string, unknown> {
  return {
    token_id: tok.tokenId,
    uid: tok.uid,
    code_hash: tok.codeHash,
    issued_by_uid: tok.issuedByUid,
    issued_at_ms: tok.issuedAtMs,
    expires_at_ms: tok.expiresAtMs,
    used_at_ms: tok.usedAtMs ?? null,
  };
}

export async function hydrateCampusAuthFromSupabase(
  supabaseService: SupabaseClient,
  engine: CampusAuthEngine
): Promise<{
  ok: boolean;
  usersCount: number;
  credentialsCount: number;
  resetTokensCount: number;
  error?: string;
}> {
  try {
    const [usersRes, credsRes, tokensRes] = await Promise.all([
      supabaseService.from('users').select('*'),
      supabaseService.from('auth_campus_credentials').select('*'),
      supabaseService.from('auth_password_reset_tokens').select('*'),
    ]);

    if (usersRes.error) {
      return {
        ok: false,
        usersCount: 0,
        credentialsCount: 0,
        resetTokensCount: 0,
        error: usersRes.error.message,
      };
    }

    const users: CampusUser[] = Array.isArray(usersRes.data)
      ? (usersRes.data as Record<string, unknown>[]).map(mapDbUserRowToCampusUser)
      : [];

    const credentials: StoredCredential[] = Array.isArray(credsRes.data)
      ? (credsRes.data as Record<string, unknown>[])
          .filter((r) => typeof r.uid === 'string' && typeof r.password_hash === 'string')
          .map((r) => ({
            uid: String(r.uid),
            passwordHash: String(r.password_hash),
            tokenVersion: typeof r.token_version === 'number' ? r.token_version : 1,
            passwordSetAt: String(r.password_set_at || ''),
            mustChangePassword: Boolean(r.must_change_password),
            lastLoginAt: typeof r.last_login_at === 'string' ? r.last_login_at : undefined,
          }))
      : [];

    const resetTokens: StoredResetToken[] = Array.isArray(tokensRes.data)
      ? (tokensRes.data as Record<string, unknown>[])
          .filter((r) => typeof r.token_id === 'string' && typeof r.code_hash === 'string')
          .map((r) => ({
            tokenId: String(r.token_id),
            uid: String(r.uid),
            codeHash: String(r.code_hash),
            issuedByUid: String(r.issued_by_uid || ''),
            issuedAtMs: Number(r.issued_at_ms || 0),
            expiresAtMs: Number(r.expires_at_ms || 0),
            usedAtMs: typeof r.used_at_ms === 'number' ? r.used_at_ms : undefined,
          }))
      : [];

    engine.hydrateFromSnapshot({
      schemaVersion: 1,
      users,
      credentials,
      resetTokens,
    });

    return {
      ok: true,
      usersCount: users.length,
      credentialsCount: credentials.length,
      resetTokensCount: resetTokens.length,
    };
  } catch (err) {
    return {
      ok: false,
      usersCount: 0,
      credentialsCount: 0,
      resetTokensCount: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function persistCampusAuthSnapshotToSupabase(
  supabaseService: SupabaseClient,
  snapshot: PersistedAuthStore
): Promise<{ ok: boolean; error?: string }> {
  try {
    if (snapshot.users.length > 0) {
      const userRows = snapshot.users.map(toUserDbRow);
      const uRes = await supabaseService.from('users').upsert(userRows, { onConflict: 'uid' });
      if (uRes.error) {
        return { ok: false, error: uRes.error.message };
      }
    }

    if (snapshot.credentials.length > 0) {
      const credRows = snapshot.credentials.map(toCredentialDbRow);
      const cRes = await supabaseService
        .from('auth_campus_credentials')
        .upsert(credRows, { onConflict: 'uid' });
      if (cRes.error) {
        return { ok: false, error: cRes.error.message };
      }
    }

    if (snapshot.resetTokens.length > 0) {
      const tokenRows = snapshot.resetTokens.map(toResetTokenDbRow);
      const tRes = await supabaseService
        .from('auth_password_reset_tokens')
        .upsert(tokenRows, { onConflict: 'token_id' });
      if (tRes.error) {
        return { ok: false, error: tRes.error.message };
      }
    }

    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function deleteCampusAuthUserInSupabase(
  supabaseService: SupabaseClient,
  uid: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    await supabaseService.from('auth_password_reset_tokens').delete().eq('uid', uid);
    await supabaseService.from('auth_campus_credentials').delete().eq('uid', uid);
    const res = await supabaseService.from('users').delete().eq('uid', uid);
    if (res.error) return { ok: false, error: res.error.message };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
