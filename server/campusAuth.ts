import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  AccountStatus,
  AuthMethod,
  CampusIdType,
  CampusUser,
  UserRole,
} from '../src/types/sarpras.ts';
import { isValidFirestoreId } from '../src/utils/validators.ts';
import { SUPABASE_BOOTSTRAP_SUPER_ADMIN_EMAIL as BOOTSTRAP_SUPER_ADMIN_EMAIL } from './supabaseAuth.ts';

export const CAMPUS_SESSION_PREFIX = 'sarp1.';
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LEN = 64;
const MAX_LOGIN_ATTEMPTS = 5;
const MAX_IP_ATTEMPTS = 25;
const RATE_WINDOW_MS = 15 * 60_000;
const LOCKOUT_MS = 15 * 60_000;
const RESET_TOKEN_TTL_MS = 15 * 60_000;
const DEFAULT_SESSION_TTL_SEC = 8 * 3600;

const SELF_REG_ROLE_ID_MAP: Record<'MAHASISWA' | 'DOSEN' | 'STAF', CampusIdType> = {
  MAHASISWA: 'NIM',
  DOSEN: 'NIDN',
  STAF: 'NIY',
};

const WEAK_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  'qwerty123',
  'admin123',
  'admin1234',
  'sarpras123',
  'unikhams123',
]);

export interface StoredCredential {
  uid: string;
  passwordHash: string;
  tokenVersion: number;
  passwordSetAt: string;
  mustChangePassword: boolean;
  lastLoginAt?: string;
}

export interface StoredResetToken {
  tokenId: string;
  uid: string;
  codeHash: string;
  issuedByUid: string;
  issuedAtMs: number;
  expiresAtMs: number;
  usedAtMs?: number;
}

interface RateLimitBucket {
  failures: number[];
  blockedUntilMs: number;
}

export interface PersistedAuthStore {
  schemaVersion: 1;
  users: CampusUser[];
  credentials: StoredCredential[];
  resetTokens: StoredResetToken[];
}

export interface CampusSessionClaims {
  ver: 1;
  typ: 'CAMPUS_SESSION';
  uid: string;
  tv: number;
  iat: number;
  exp: number;
}

export interface CampusAuthEngineOptions {
  seedUsers?: CampusUser[];
  signingSecret?: string;
  bootstrapPasscode?: string;
  persistToDisk?: boolean;
  storeFilePath?: string;
  sessionTtlSeconds?: number;
  nowMsFn?: () => number;
  onPersistSnapshot?: (snapshot: PersistedAuthStore) => void | Promise<void>;
  onDeleteUserUid?: (uid: string) => void | Promise<void>;
}

export type CampusAuthResult<T = Record<string, unknown>> =
  | ({ ok: true; statusCode: number } & T)
  | {
      ok: false;
      statusCode: number;
      error: string;
      accountStatus?: AccountStatus;
      retryAfterSeconds?: number;
    };

export function normalizeCampusId(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

export function validateCampusIdFormat(campusId: string): { ok: boolean; normalized: string; error?: string } {
  const normalized = normalizeCampusId(campusId);
  if (normalized.length < 4 || normalized.length > 40) {
    return {
      ok: false,
      normalized,
      error: 'Identitas kampus (NIM/NIDN/NIY) harus 4 sampai 40 karakter.',
    };
  }
  if (!/^[A-Z0-9._\-\/]+$/.test(normalized)) {
    return {
      ok: false,
      normalized,
      error: 'Identitas kampus hanya boleh berisi huruf, angka, titik, strip (-), garis bawah (_), atau garis miring (/).',
    };
  }
  return { ok: true, normalized };
}

export function validatePasswordStrength(
  password: string,
  campusId?: string
): { ok: boolean; error?: string } {
  if (typeof password !== 'string') {
    return { ok: false, error: 'Password wajib diisi.' };
  }
  if (password.length < 8 || password.length > 128) {
    return { ok: false, error: 'Password wajib minimal 8 karakter (maksimal 128 karakter).' };
  }
  if (!password.trim()) {
    return { ok: false, error: 'Password tidak boleh hanya berisi spasi.' };
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return {
      ok: false,
      error: 'Password wajib mengandung kombinasi huruf dan angka demi keamanan akun kampus.',
    };
  }
  const lower = password.toLowerCase();
  if (WEAK_PASSWORDS.has(lower)) {
    return {
      ok: false,
      error: 'Password terlalu umum dan mudah ditebak. Gunakan kombinasi yang lebih kuat.',
    };
  }
  if (campusId && normalizeCampusId(password) === normalizeCampusId(campusId)) {
    return {
      ok: false,
      error: 'Password tidak boleh sama dengan NIM/NIDN/NIY Anda.',
    };
  }
  return { ok: true };
}

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      SCRYPT_KEY_LEN,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P },
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(derivedKey);
      }
    );
  });
}

export async function hashPasswordScrypt(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(password, salt);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export async function verifyPasswordScrypt(password: string, storedHash: string): Promise<boolean> {
  if (typeof password !== 'string' || typeof storedHash !== 'string') {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false;
  }
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const saltHex = parts[4];
  const hashHex = parts[5];

  if (
    !Number.isInteger(n) ||
    !Number.isInteger(r) ||
    !Number.isInteger(p) ||
    n < 1024 ||
    !/^[0-9a-f]+$/i.test(saltHex) ||
    !/^[0-9a-f]+$/i.test(hashHex)
  ) {
    return false;
  }

  const saltBuf = Buffer.from(saltHex, 'hex');
  const expectedBuf = Buffer.from(hashHex, 'hex');
  if (saltBuf.length < 8 || expectedBuf.length !== SCRYPT_KEY_LEN) {
    return false;
  }

  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, saltBuf, expectedBuf.length, { N: n, r, p }, (err, dk) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(dk);
    });
  });

  if (derived.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expectedBuf);
}

let cachedDummyHashPromise: Promise<string> | null = null;
function getDummyScryptHash(): Promise<string> {
  if (!cachedDummyHashPromise) {
    cachedDummyHashPromise = hashPasswordScrypt(crypto.randomBytes(24).toString('hex'));
  }
  return cachedDummyHashPromise;
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function generateResetCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

function normalizeResetCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\s\-]+/g, '');
}

function buildFallbackInternalEmail(normalizedCampusId: string): string {
  const slug = normalizedCampusId.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'user';
  return `${slug}@id.unikhams.internal`;
}

export function sanitizeCampusUser(
  user: CampusUser,
  cred?: StoredCredential
): CampusUser {
  const authMethod: AuthMethod =
    user.authMethod ??
    (cred ? (user.email && !user.email.endsWith('@id.unikhams.internal') ? 'HYBRID' : 'CAMPUS_PASSWORD') : 'GOOGLE_ONLY');
  return {
    uid: user.uid,
    campusId: user.campusId,
    campusIdType: user.campusIdType,
    name: user.name,
    email: user.email,
    unit: user.unit,
    role: user.role,
    accountStatus: user.accountStatus,
    whatsappLinked: Boolean(user.whatsappLinked),
    telegramLinked: Boolean(user.telegramLinked),
    ...(user.verifiedAt ? { verifiedAt: user.verifiedAt } : {}),
    authMethod,
    ...(cred?.passwordSetAt || user.passwordSetAt
      ? { passwordSetAt: cred?.passwordSetAt || user.passwordSetAt }
      : {}),
    ...(cred ? { mustChangePassword: cred.mustChangePassword } : {}),
    ...(cred?.lastLoginAt || user.lastLoginAt
      ? { lastLoginAt: cred?.lastLoginAt || user.lastLoginAt }
      : {}),
  };
}

export function buildCanonicalBootstrapUser(): CampusUser {
  return {
    uid: 'usr_super_admin',
    campusId: 'NIY-2017008',
    campusIdType: 'NIY',
    name: 'Husni Marzuki Sadali, S.Pd',
    email: BOOTSTRAP_SUPER_ADMIN_EMAIL,
    unit: 'Bagian Sarana & Prasarana (Kepala SARPRAS)',
    role: 'SUPER_ADMIN',
    accountStatus: 'ACTIVE',
    whatsappLinked: false,
    telegramLinked: false,
    authMethod: 'GOOGLE_ONLY',
  };
}

export function createCampusAuthEngine(options?: CampusAuthEngineOptions) {
  const nowMsFn = options?.nowMsFn ?? (() => Date.now());
  const sessionTtlSeconds = options?.sessionTtlSeconds ?? DEFAULT_SESSION_TTL_SEC;
  const persistToDisk = options?.persistToDisk ?? false;
  const defaultStoreDir = path.resolve(process.cwd(), 'server', 'data');
  const storeFilePath = options?.storeFilePath
    ? path.resolve(options.storeFilePath)
    : path.join(defaultStoreDir, 'campusAuthStore.json');

  const envSigningSecret = process.env.CAMPUS_AUTH_SECRET?.trim();
  const signingSecret =
    options?.signingSecret?.trim() ||
    (envSigningSecret && envSigningSecret.length >= 16 ? envSigningSecret : '') ||
    crypto.randomBytes(32).toString('hex');

  const configuredBootstrapPasscode =
    options?.bootstrapPasscode?.trim() || process.env.SUPER_ADMIN_BOOTSTRAP_PASSCODE?.trim() || '';

  const usersByUid = new Map<string, CampusUser>();
  const uidByCampusId = new Map<string, string>();
  const credentialsByUid = new Map<string, StoredCredential>();
  const resetTokensById = new Map<string, StoredResetToken>();
  const rateLimits = new Map<string, RateLimitBucket>();

  function indexUser(user: CampusUser) {
    const existing = usersByUid.get(user.uid);
    if (existing) {
      const oldNorm = normalizeCampusId(existing.campusId);
      if (uidByCampusId.get(oldNorm) === user.uid) {
        uidByCampusId.delete(oldNorm);
      }
    }
    const cleanCampusId = normalizeCampusId(user.campusId);
    const normalizedUser: CampusUser = {
      ...user,
      campusId: cleanCampusId,
    };
    usersByUid.set(user.uid, normalizedUser);
    uidByCampusId.set(cleanCampusId, user.uid);
  }

  function exportSnapshot(): PersistedAuthStore {
    return {
      schemaVersion: 1,
      users: Array.from(usersByUid.values()),
      credentials: Array.from(credentialsByUid.values()),
      resetTokens: Array.from(resetTokensById.values()),
    };
  }

  function hydrateFromSnapshot(parsed: Partial<PersistedAuthStore>) {
    if (Array.isArray(parsed.users)) {
      for (const u of parsed.users) {
        if (u && typeof u.uid === 'string' && isValidFirestoreId(u.uid) && u.campusId) {
          indexUser(u);
        }
      }
    }
    if (Array.isArray(parsed.credentials)) {
      for (const c of parsed.credentials) {
        if (c && typeof c.uid === 'string' && typeof c.passwordHash === 'string') {
          credentialsByUid.set(c.uid, c);
        }
      }
    }
    if (Array.isArray(parsed.resetTokens)) {
      for (const rt of parsed.resetTokens) {
        if (rt && typeof rt.tokenId === 'string' && typeof rt.codeHash === 'string') {
          resetTokensById.set(rt.tokenId, rt);
        }
      }
    }
  }

  function persistStore() {
    const snapshot = exportSnapshot();
    if (options?.onPersistSnapshot) {
      Promise.resolve(options.onPersistSnapshot(snapshot)).catch(() => {
        // Persistence errors logged/handled by repository without crashing auth flow
      });
    }
    if (!persistToDisk || options?.onPersistSnapshot) return;
    try {
      const dir = path.dirname(storeFilePath);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmpPath = `${storeFilePath}.tmp.${process.pid}`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, storeFilePath);
    } catch {
      // Do not crash request flow on transient filesystem write error
    }
  }

  function loadStoreFromDisk() {
    if (!persistToDisk || !fs.existsSync(storeFilePath)) return;
    try {
      const raw = fs.readFileSync(storeFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedAuthStore>;
      if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.users)) return;
      for (const u of parsed.users) {
        if (u && typeof u.uid === 'string' && isValidFirestoreId(u.uid) && u.campusId) {
          indexUser(u);
        }
      }
      if (Array.isArray(parsed.credentials)) {
        for (const c of parsed.credentials) {
          if (c && typeof c.uid === 'string' && typeof c.passwordHash === 'string') {
            credentialsByUid.set(c.uid, c);
          }
        }
      }
      if (Array.isArray(parsed.resetTokens)) {
        for (const rt of parsed.resetTokens) {
          if (rt && typeof rt.tokenId === 'string' && typeof rt.codeHash === 'string') {
            resetTokensById.set(rt.tokenId, rt);
          }
        }
      }
    } catch {
      // Ignore corrupt cache file cleanly
    }
  }

  // Initialize from disk if enabled, then ensure initial directory + canonical bootstrap super admin
  loadStoreFromDisk();
  if (options?.seedUsers) {
    for (const u of options.seedUsers) {
      if (!usersByUid.has(u.uid)) {
        indexUser(u);
      }
    }
  }
  const canonicalBootstrap = buildCanonicalBootstrapUser();
  if (!uidByCampusId.has(normalizeCampusId(canonicalBootstrap.campusId))) {
    indexUser(canonicalBootstrap);
  }

  function pruneBucket(bucket: RateLimitBucket, nowMs: number) {
    bucket.failures = bucket.failures.filter((ts) => nowMs - ts <= RATE_WINDOW_MS);
    if (bucket.blockedUntilMs > 0 && nowMs >= bucket.blockedUntilMs) {
      bucket.blockedUntilMs = 0;
    }
  }

  function checkRateLimit(keys: string[]): { allowed: boolean; retryAfterSeconds?: number } {
    const nowMs = nowMsFn();
    let maxRetry = 0;
    for (const key of keys) {
      const bucket = rateLimits.get(key);
      if (!bucket) continue;
      pruneBucket(bucket, nowMs);
      if (bucket.blockedUntilMs > nowMs) {
        maxRetry = Math.max(maxRetry, Math.ceil((bucket.blockedUntilMs - nowMs) / 1000));
      }
    }
    if (maxRetry > 0) {
      return { allowed: false, retryAfterSeconds: maxRetry };
    }
    return { allowed: true };
  }

  function recordFailure(key: string, maxAttempts: number) {
    const nowMs = nowMsFn();
    const bucket = rateLimits.get(key) ?? { failures: [], blockedUntilMs: 0 };
    pruneBucket(bucket, nowMs);
    bucket.failures.push(nowMs);
    if (bucket.failures.length >= maxAttempts) {
      bucket.blockedUntilMs = nowMs + LOCKOUT_MS;
    }
    rateLimits.set(key, bucket);
  }

  function clearRateLimit(key: string) {
    rateLimits.delete(key);
  }

  function signSessionToken(user: CampusUser, cred: StoredCredential): {
    token: string;
    expiresAtIso: string;
  } {
    const nowSec = Math.floor(nowMsFn() / 1000);
    const expSec = nowSec + sessionTtlSeconds;
    const claims: CampusSessionClaims = {
      ver: 1,
      typ: 'CAMPUS_SESSION',
      uid: user.uid,
      tv: cred.tokenVersion,
      iat: nowSec,
      exp: expSec,
    };
    const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
    const sigB64 = crypto
      .createHmac('sha256', signingSecret)
      .update(`${CAMPUS_SESSION_PREFIX}${payloadB64}`, 'utf8')
      .digest('base64url');
    return {
      token: `${CAMPUS_SESSION_PREFIX}${payloadB64}.${sigB64}`,
      expiresAtIso: new Date(expSec * 1000).toISOString(),
    };
  }

  function verifySessionToken(rawToken: string):
    | { ok: true; user: CampusUser; claims: CampusSessionClaims }
    | { ok: false; statusCode: number; error: string; accountStatus?: AccountStatus } {
    if (typeof rawToken !== 'string' || !rawToken.startsWith(CAMPUS_SESSION_PREFIX)) {
      return { ok: false, statusCode: 401, error: 'Format token sesi kampus tidak valid.' };
    }
    const rest = rawToken.slice(CAMPUS_SESSION_PREFIX.length);
    const dotIdx = rest.indexOf('.');
    if (dotIdx <= 0 || dotIdx === rest.length - 1) {
      return { ok: false, statusCode: 401, error: 'Struktur token sesi kampus tidak valid.' };
    }
    const payloadB64 = rest.slice(0, dotIdx);
    const sigB64 = rest.slice(dotIdx + 1);
    const expectedSigB64 = crypto
      .createHmac('sha256', signingSecret)
      .update(`${CAMPUS_SESSION_PREFIX}${payloadB64}`, 'utf8')
      .digest('base64url');

    const sigBuf = Buffer.from(sigB64, 'utf8');
    const expBuf = Buffer.from(expectedSigB64, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return { ok: false, statusCode: 401, error: 'Tanda tangan token sesi kampus tidak valid.' };
    }

    let claims: CampusSessionClaims;
    try {
      claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as CampusSessionClaims;
    } catch {
      return { ok: false, statusCode: 401, error: 'Payload token sesi tidak dapat dibaca.' };
    }

    if (
      claims.ver !== 1 ||
      claims.typ !== 'CAMPUS_SESSION' ||
      !claims.uid ||
      !isValidFirestoreId(claims.uid) ||
      typeof claims.exp !== 'number'
    ) {
      return { ok: false, statusCode: 401, error: 'Klaim token sesi kampus tidak lengkap.' };
    }

    const nowSec = Math.floor(nowMsFn() / 1000);
    if (nowSec >= claims.exp) {
      return { ok: false, statusCode: 401, error: 'Sesi login kampus telah berakhir. Silakan login ulang.' };
    }

    const user = usersByUid.get(claims.uid);
    const cred = credentialsByUid.get(claims.uid);
    if (!user || !cred) {
      return { ok: false, statusCode: 401, error: 'Akun sesi kampus tidak ditemukan.' };
    }

    if (cred.tokenVersion !== claims.tv) {
      return {
        ok: false,
        statusCode: 401,
        error: 'Sesi login telah dicabut karena pembaruan password. Silakan login ulang.',
      };
    }

    if (user.accountStatus !== 'ACTIVE') {
      return {
        ok: false,
        statusCode: 403,
        accountStatus: user.accountStatus,
        error:
          user.accountStatus === 'SUSPENDED'
            ? 'Akses ditolak: akun Anda sedang ditangguhkan oleh Admin SARPRAS.'
            : 'Akses ditolak: akun Anda masih menunggu aktivasi Admin SARPRAS.',
      };
    }

    return { ok: true, user: sanitizeCampusUser(user, cred), claims };
  }

  function hasAnySuperAdminPassword(): boolean {
    for (const user of usersByUid.values()) {
      if (user.role === 'SUPER_ADMIN' && credentialsByUid.has(user.uid)) {
        return true;
      }
    }
    return false;
  }

  function getBootstrapStatus() {
    return {
      ok: true,
      bootstrapPasswordConfigured: hasAnySuperAdminPassword(),
      requiresEnvPasscode: Boolean(configuredBootstrapPasscode),
    };
  }

  async function bootstrapSetupSuperAdmin(params: {
    campusId: string;
    password: string;
    passcode?: string;
  }): Promise<CampusAuthResult<{ profile: CampusUser; message: string }>> {
    if (hasAnySuperAdminPassword()) {
      return {
        ok: false,
        statusCode: 409,
        error: 'Password Super Admin awal sudah pernah dikonfigurasi. Gunakan Login atau Reset Password.',
      };
    }

    const idCheck = validateCampusIdFormat(params.campusId);
    if (!idCheck.ok) {
      return { ok: false, statusCode: 400, error: idCheck.error! };
    }

    const bootstrapNormId = normalizeCampusId(canonicalBootstrap.campusId);
    if (idCheck.normalized !== bootstrapNormId) {
      return {
        ok: false,
        statusCode: 403,
        error: `Setup awal hanya berlaku untuk identitas resmi Super Admin (${bootstrapNormId}).`,
      };
    }

    if (configuredBootstrapPasscode) {
      if (!params.passcode || !constantTimeStringEqual(params.passcode.trim(), configuredBootstrapPasscode)) {
        return {
          ok: false,
          statusCode: 403,
          error: 'Passcode otorisasi setup Super Admin tidak valid.',
        };
      }
    }

    const pwCheck = validatePasswordStrength(params.password, idCheck.normalized);
    if (!pwCheck.ok) {
      return { ok: false, statusCode: 400, error: pwCheck.error! };
    }

    const existingUid = uidByCampusId.get(bootstrapNormId) ?? canonicalBootstrap.uid;
    const user = usersByUid.get(existingUid) ?? canonicalBootstrap;
    const nowIso = new Date(nowMsFn()).toISOString().slice(0, 16).replace('T', ' ');
    const passwordHash = await hashPasswordScrypt(params.password);

    const cred: StoredCredential = {
      uid: user.uid,
      passwordHash,
      tokenVersion: 1,
      passwordSetAt: nowIso,
      mustChangePassword: false,
    };

    const updatedUser: CampusUser = {
      ...user,
      authMethod: 'HYBRID',
      passwordSetAt: nowIso,
      mustChangePassword: false,
    };

    indexUser(updatedUser);
    credentialsByUid.set(user.uid, cred);
    persistStore();

    return {
      ok: true,
      statusCode: 200,
      profile: sanitizeCampusUser(updatedUser, cred),
      message: `Password awal Super Admin (${updatedUser.campusId}) berhasil dikonfigurasi. Silakan login menggunakan NIY dan password tersebut.`,
    };
  }

  async function registerCampusUser(params: {
    campusId: string;
    campusIdType: string;
    category: string;
    name: string;
    unit: string;
    email?: string;
    password: string;
    requestedRole?: string;
  }): Promise<CampusAuthResult<{ profile: CampusUser; message: string }>> {
    // Reject privileged role requests explicitly
    const category = String(params.category || '').trim().toUpperCase();
    const reqRole = params.requestedRole ? String(params.requestedRole).trim().toUpperCase() : category;
    if (
      !['MAHASISWA', 'DOSEN', 'STAF'].includes(category) ||
      !['MAHASISWA', 'DOSEN', 'STAF'].includes(reqRole) ||
      reqRole !== category
    ) {
      return {
        ok: false,
        statusCode: 403,
        error:
          'Pendaftaran mandiri hanya diizinkan untuk kategori MAHASISWA, DOSEN, atau STAF. Peran petugas/admin ditetapkan oleh Super Admin.',
      };
    }

    const typedCategory = category as 'MAHASISWA' | 'DOSEN' | 'STAF';
    const expectedIdType = SELF_REG_ROLE_ID_MAP[typedCategory];
    const submittedIdType = String(params.campusIdType || '').trim().toUpperCase();
    if (submittedIdType !== expectedIdType) {
      return {
        ok: false,
        statusCode: 400,
        error: `Kategori ${typedCategory} wajib menggunakan jenis identitas ${expectedIdType}.`,
      };
    }

    const idCheck = validateCampusIdFormat(params.campusId);
    if (!idCheck.ok) {
      return { ok: false, statusCode: 400, error: idCheck.error! };
    }

    if (uidByCampusId.has(idCheck.normalized)) {
      return {
        ok: false,
        statusCode: 409,
        error: `Identitas ${expectedIdType} ${idCheck.normalized} sudah terdaftar di sistem. Gunakan menu Login atau hubungi Admin SARPRAS untuk kode reset password.`,
      };
    }

    const cleanName = String(params.name || '').trim();
    const cleanUnit = String(params.unit || '').trim();
    if (cleanName.length < 2 || cleanName.length > 120) {
      return { ok: false, statusCode: 400, error: 'Nama lengkap wajib 2 sampai 120 karakter.' };
    }
    if (cleanUnit.length < 2 || cleanUnit.length > 120) {
      return { ok: false, statusCode: 400, error: 'Unit / Prodi / Fakultas wajib 2 sampai 120 karakter.' };
    }

    const pwCheck = validatePasswordStrength(params.password, idCheck.normalized);
    if (!pwCheck.ok) {
      return { ok: false, statusCode: 400, error: pwCheck.error! };
    }

    const rawEmail = String(params.email || '').trim().toLowerCase();
    if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      return { ok: false, statusCode: 400, error: 'Format email opsional tidak valid.' };
    }
    const finalEmail = rawEmail || buildFallbackInternalEmail(idCheck.normalized);

    const uid = `usr_reg_${crypto.randomBytes(6).toString('hex')}`;
    const nowIso = new Date(nowMsFn()).toISOString().slice(0, 16).replace('T', ' ');
    const passwordHash = await hashPasswordScrypt(params.password);

    const newUser: CampusUser = {
      uid,
      campusId: idCheck.normalized,
      campusIdType: expectedIdType,
      name: cleanName,
      email: finalEmail,
      unit: cleanUnit,
      role: typedCategory,
      accountStatus: 'PENDING_ACTIVATION',
      whatsappLinked: false,
      telegramLinked: false,
      authMethod: 'CAMPUS_PASSWORD',
      passwordSetAt: nowIso,
      mustChangePassword: false,
    };

    const cred: StoredCredential = {
      uid,
      passwordHash,
      tokenVersion: 1,
      passwordSetAt: nowIso,
      mustChangePassword: false,
    };

    indexUser(newUser);
    credentialsByUid.set(uid, cred);
    persistStore();

    return {
      ok: true,
      statusCode: 201,
      profile: sanitizeCampusUser(newUser, cred),
      message: `Pendaftaran ${cleanName} (${expectedIdType} ${idCheck.normalized}) berhasil dan berstatus Menunggu Aktivasi Admin SARPRAS.`,
    };
  }

  async function loginWithCampusId(params: {
    campusId: string;
    password: string;
    clientIp?: string;
  }): Promise<
    CampusAuthResult<{
      token: string;
      expiresAtIso: string;
      profile: CampusUser;
      mustChangePassword: boolean;
    }>
  > {
    const idCheck = validateCampusIdFormat(params.campusId);
    const clientIp = (params.clientIp || 'unknown').slice(0, 64);
    const subjectKey = `login:${idCheck.normalized || 'invalid'}|${clientIp}`;
    const ipKey = `ip:${clientIp}`;

    const limitCheck = checkRateLimit([subjectKey, ipKey]);
    if (!limitCheck.allowed) {
      return {
        ok: false,
        statusCode: 429,
        retryAfterSeconds: limitCheck.retryAfterSeconds,
        error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${Math.ceil(
          (limitCheck.retryAfterSeconds || 60) / 60
        )} menit.`,
      };
    }

    if (!idCheck.ok || typeof params.password !== 'string' || !params.password) {
      await verifyPasswordScrypt(params.password || 'invalid', await getDummyScryptHash());
      recordFailure(subjectKey, MAX_LOGIN_ATTEMPTS);
      recordFailure(ipKey, MAX_IP_ATTEMPTS);
      return {
        ok: false,
        statusCode: 401,
        error: 'Identitas kampus atau password tidak valid.',
      };
    }

    const uid = uidByCampusId.get(idCheck.normalized);
    const user = uid ? usersByUid.get(uid) : undefined;
    const cred = uid ? credentialsByUid.get(uid) : undefined;

    // Constant-time anti-enumeration: always execute scrypt verification even if user/credential does not exist
    const hashToVerify = cred?.passwordHash ?? (await getDummyScryptHash());
    const passwordMatches = await verifyPasswordScrypt(params.password, hashToVerify);

    if (!user || !cred || !passwordMatches) {
      recordFailure(subjectKey, MAX_LOGIN_ATTEMPTS);
      recordFailure(ipKey, MAX_IP_ATTEMPTS);
      return {
        ok: false,
        statusCode: 401,
        error: 'Identitas kampus atau password tidak valid.',
      };
    }

    // Only check accountStatus AFTER password verification succeeds
    if (user.accountStatus !== 'ACTIVE') {
      return {
        ok: false,
        statusCode: 403,
        accountStatus: user.accountStatus,
        error:
          user.accountStatus === 'SUSPENDED'
            ? 'Akun Anda sedang ditangguhkan oleh Admin SARPRAS.'
            : 'Akun Anda belum diaktifkan. Hubungi Admin SARPRAS atau Petugas untuk aktivasi akun.',
      };
    }

    clearRateLimit(subjectKey);
    const nowStr = new Date(nowMsFn()).toISOString().slice(0, 16).replace('T', ' ');
    cred.lastLoginAt = nowStr;
    user.lastLoginAt = nowStr;
    persistStore();

    const signed = signSessionToken(user, cred);
    return {
      ok: true,
      statusCode: 200,
      token: signed.token,
      expiresAtIso: signed.expiresAtIso,
      profile: sanitizeCampusUser(user, cred),
      mustChangePassword: cred.mustChangePassword,
    };
  }

  async function bindPasswordForAuthenticatedUser(params: {
    actorUser: CampusUser;
    newPassword: string;
    campusId?: string;
    campusIdType?: CampusIdType;
  }): Promise<CampusAuthResult<{ profile: CampusUser; message: string }>> {
    let existingUser = usersByUid.get(params.actorUser.uid);
    if (!existingUser) {
      // Non-destructive migration: import the existing Google user into Campus Auth store keeping exact uid & role
      existingUser = {
        ...params.actorUser,
        campusId: normalizeCampusId(params.actorUser.campusId),
        authMethod: 'GOOGLE_ONLY',
      };
    }

    let nextCampusId = existingUser.campusId;
    let nextIdType = existingUser.campusIdType;

    // Allow setting official NIM/NIDN/NIY ONLY if requested or updating placeholder UID-... while preventing collision
    if (params.campusId && params.campusId.trim()) {
      const idCheck = validateCampusIdFormat(params.campusId);
      if (!idCheck.ok) {
        return { ok: false, statusCode: 400, error: idCheck.error! };
      }
      const ownerOfRequested = uidByCampusId.get(idCheck.normalized);
      if (ownerOfRequested && ownerOfRequested !== existingUser.uid) {
        return {
          ok: false,
          statusCode: 409,
          error: `Identitas ${idCheck.normalized} sudah digunakan oleh akun lain.`,
        };
      }
      // Only allow upgrading placeholder UID-* unless user is SUPER_ADMIN or keeping same ID
      const isPlaceholder = existingUser.campusId.startsWith('UID-');
      if (!isPlaceholder && idCheck.normalized !== existingUser.campusId && existingUser.role !== 'SUPER_ADMIN') {
        return {
          ok: false,
          statusCode: 403,
          error: 'Perubahan NIM/NIDN/NIY yang sudah terverifikasi hanya dapat dilakukan oleh Admin SARPRAS.',
        };
      }
      nextCampusId = idCheck.normalized;
      if (params.campusIdType && ['NIM', 'NIDN', 'NIY'].includes(params.campusIdType)) {
        nextIdType = params.campusIdType;
      }
    }

    const pwCheck = validatePasswordStrength(params.newPassword, nextCampusId);
    if (!pwCheck.ok) {
      return { ok: false, statusCode: 400, error: pwCheck.error! };
    }

    const nowStr = new Date(nowMsFn()).toISOString().slice(0, 16).replace('T', ' ');
    const passwordHash = await hashPasswordScrypt(params.newPassword);
    const prevCred = credentialsByUid.get(existingUser.uid);

    const nextCred: StoredCredential = {
      uid: existingUser.uid,
      passwordHash,
      tokenVersion: (prevCred?.tokenVersion ?? 0) + 1,
      passwordSetAt: nowStr,
      mustChangePassword: false,
      lastLoginAt: prevCred?.lastLoginAt,
    };

    const nextUser: CampusUser = {
      ...existingUser,
      campusId: nextCampusId,
      campusIdType: nextIdType,
      authMethod: 'HYBRID',
      passwordSetAt: nowStr,
      mustChangePassword: false,
    };

    indexUser(nextUser);
    credentialsByUid.set(nextUser.uid, nextCred);
    persistStore();

    return {
      ok: true,
      statusCode: 200,
      profile: sanitizeCampusUser(nextUser, nextCred),
      message: `Password kampus berhasil ditautkan untuk ${nextUser.campusIdType} ${nextUser.campusId}. Akun Google dan seluruh data lama Anda tetap utuh.`,
    };
  }

  async function changeOwnPassword(params: {
    uid: string;
    currentPassword: string;
    newPassword: string;
  }): Promise<CampusAuthResult<{ token: string; expiresAtIso: string; profile: CampusUser; message: string }>> {
    const user = usersByUid.get(params.uid);
    const cred = credentialsByUid.get(params.uid);
    if (!user || !cred) {
      return {
        ok: false,
        statusCode: 404,
        error: 'Kredensial password kampus belum diatur. Gunakan menu Set Password Kampus terlebih dahulu.',
      };
    }

    const matches = await verifyPasswordScrypt(params.currentPassword || '', cred.passwordHash);
    if (!matches) {
      return {
        ok: false,
        statusCode: 401,
        error: 'Password saat ini tidak sesuai.',
      };
    }

    const pwCheck = validatePasswordStrength(params.newPassword, user.campusId);
    if (!pwCheck.ok) {
      return { ok: false, statusCode: 400, error: pwCheck.error! };
    }

    if (params.currentPassword === params.newPassword) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Password baru tidak boleh sama dengan password lama.',
      };
    }

    const nowStr = new Date(nowMsFn()).toISOString().slice(0, 16).replace('T', ' ');
    const nextCred: StoredCredential = {
      uid: user.uid,
      passwordHash: await hashPasswordScrypt(params.newPassword),
      tokenVersion: cred.tokenVersion + 1,
      passwordSetAt: nowStr,
      mustChangePassword: false,
      lastLoginAt: nowStr,
    };

    user.passwordSetAt = nowStr;
    user.mustChangePassword = false;
    credentialsByUid.set(user.uid, nextCred);
    persistStore();

    const signed = signSessionToken(user, nextCred);
    return {
      ok: true,
      statusCode: 200,
      token: signed.token,
      expiresAtIso: signed.expiresAtIso,
      profile: sanitizeCampusUser(user, nextCred),
      message: 'Password berhasil diperbarui dan sesi lama pada perangkat lain telah dicabut.',
    };
  }

  function issuePasswordResetToken(params: {
    actor: CampusUser;
    targetUid: string;
  }): CampusAuthResult<{
    resetCode: string;
    expiresAtIso: string;
    targetUser: CampusUser;
    instruction: string;
  }> {
    if (!['ADMIN_SARPRAS', 'SUPER_ADMIN'].includes(params.actor.role)) {
      return {
        ok: false,
        statusCode: 403,
        error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin yang dapat menerbitkan kode reset password.',
      };
    }

    const target = usersByUid.get(params.targetUid);
    if (!target) {
      return {
        ok: false,
        statusCode: 404,
        error: 'Pengguna target tidak ditemukan di direktori autentikasi kampus.',
      };
    }

    if (target.role === 'SUPER_ADMIN' && params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Hanya Super Admin yang dapat menerbitkan kode reset untuk akun Super Admin.',
      };
    }

    const nowMs = nowMsFn();
    // Invalidate previous active reset tokens for this user
    for (const token of resetTokensById.values()) {
      if (token.uid === target.uid && !token.usedAtMs) {
        token.usedAtMs = nowMs;
      }
    }

    const resetCode = generateResetCode();
    const tokenId = `rst_${crypto.randomBytes(6).toString('hex')}`;
    const expiresAtMs = nowMs + RESET_TOKEN_TTL_MS;
    const record: StoredResetToken = {
      tokenId,
      uid: target.uid,
      codeHash: sha256Hex(normalizeResetCode(resetCode)),
      issuedByUid: params.actor.uid,
      issuedAtMs: nowMs,
      expiresAtMs,
    };

    resetTokensById.set(tokenId, record);
    persistStore();

    return {
      ok: true,
      statusCode: 200,
      resetCode,
      expiresAtIso: new Date(expiresAtMs).toISOString(),
      targetUser: sanitizeCampusUser(target, credentialsByUid.get(target.uid)),
      instruction: `Serahkan kode reset ${resetCode} kepada ${target.name} (${target.campusId}). Berlaku 15 menit dan hanya dapat dipakai 1 kali.`,
    };
  }

  async function completePasswordReset(params: {
    campusId: string;
    resetCode: string;
    newPassword: string;
    clientIp?: string;
  }): Promise<CampusAuthResult<{ profile: CampusUser; message: string }>> {
    const idCheck = validateCampusIdFormat(params.campusId);
    const clientIp = (params.clientIp || 'unknown').slice(0, 64);
    const limitKey = `reset:${idCheck.normalized || 'invalid'}|${clientIp}`;
    const limitCheck = checkRateLimit([limitKey]);
    if (!limitCheck.allowed) {
      return {
        ok: false,
        statusCode: 429,
        retryAfterSeconds: limitCheck.retryAfterSeconds,
        error: `Terlalu banyak percobaan reset password gagal. Coba lagi dalam ${Math.ceil(
          (limitCheck.retryAfterSeconds || 60) / 60
        )} menit.`,
      };
    }

    const cleanCode = normalizeResetCode(params.resetCode);
    if (!idCheck.ok || cleanCode.length < 6) {
      recordFailure(limitKey, MAX_LOGIN_ATTEMPTS);
      return {
        ok: false,
        statusCode: 400,
        error: 'Identitas kampus atau kode reset tidak valid.',
      };
    }

    const uid = uidByCampusId.get(idCheck.normalized);
    const user = uid ? usersByUid.get(uid) : undefined;
    const nowMs = nowMsFn();
    const submittedHash = sha256Hex(cleanCode);

    let matchedToken: StoredResetToken | undefined;
    if (user) {
      for (const token of resetTokensById.values()) {
        if (
          token.uid === user.uid &&
          !token.usedAtMs &&
          nowMs <= token.expiresAtMs &&
          constantTimeStringEqual(token.codeHash, submittedHash)
        ) {
          matchedToken = token;
          break;
        }
      }
    }

    if (!user || !matchedToken) {
      recordFailure(limitKey, MAX_LOGIN_ATTEMPTS);
      return {
        ok: false,
        statusCode: 400,
        error: 'Kode reset tidak ditemukan, salah, atau sudah kedaluwarsa.',
      };
    }

    const pwCheck = validatePasswordStrength(params.newPassword, user.campusId);
    if (!pwCheck.ok) {
      return { ok: false, statusCode: 400, error: pwCheck.error! };
    }

    clearRateLimit(limitKey);
    matchedToken.usedAtMs = nowMs;

    const nowStr = new Date(nowMs).toISOString().slice(0, 16).replace('T', ' ');
    const prevCred = credentialsByUid.get(user.uid);
    const nextCred: StoredCredential = {
      uid: user.uid,
      passwordHash: await hashPasswordScrypt(params.newPassword),
      tokenVersion: (prevCred?.tokenVersion ?? 0) + 1,
      passwordSetAt: nowStr,
      mustChangePassword: false,
      lastLoginAt: prevCred?.lastLoginAt,
    };

    const nextAuthMethod: AuthMethod =
      user.email && !user.email.endsWith('@id.unikhams.internal') ? 'HYBRID' : 'CAMPUS_PASSWORD';
    const nextUser: CampusUser = {
      ...user,
      authMethod: nextAuthMethod,
      passwordSetAt: nowStr,
      mustChangePassword: false,
    };

    indexUser(nextUser);
    credentialsByUid.set(user.uid, nextCred);
    persistStore();

    return {
      ok: true,
      statusCode: 200,
      profile: sanitizeCampusUser(nextUser, nextCred),
      message:
        nextUser.accountStatus === 'ACTIVE'
          ? 'Password baru berhasil ditetapkan. Silakan masuk menggunakan ID kampus dan password baru.'
          : 'Password baru berhasil ditetapkan. Akun akan siap digunakan setelah diaktifkan Admin SARPRAS.',
    };
  }

  function adminUpdateUserStatusOrRole(params: {
    actor: CampusUser;
    targetUid: string;
    accountStatus?: AccountStatus;
    role?: UserRole;
  }): CampusAuthResult<{ profile: CampusUser; message: string }> {
    if (!['ADMIN_SARPRAS', 'SUPER_ADMIN'].includes(params.actor.role)) {
      return {
        ok: false,
        statusCode: 403,
        error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin yang dapat mengelola akun.',
      };
    }

    const target = usersByUid.get(params.targetUid);
    if (!target) {
      return { ok: false, statusCode: 404, error: 'Akun pengguna tidak ditemukan.' };
    }

    if (target.role === 'SUPER_ADMIN' && params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Akses ditolak: hanya Super Admin yang dapat mengelola akun Super Admin.',
      };
    }

    if (params.role && params.role !== target.role) {
      if (params.actor.role !== 'SUPER_ADMIN') {
        return {
          ok: false,
          statusCode: 403,
          error: 'Hanya Super Admin yang berwenang mengubah role pengguna.',
        };
      }
      target.role = params.role;
    }

    if (params.accountStatus) {
      if (target.role === 'SUPER_ADMIN' && params.accountStatus !== 'ACTIVE') {
        return {
          ok: false,
          statusCode: 403,
          error: 'Akun Super Admin utama tidak dapat dinonaktifkan atau ditangguhkan.',
        };
      }
      target.accountStatus = params.accountStatus;
      if (params.accountStatus === 'ACTIVE' && !target.verifiedAt) {
        target.verifiedAt = new Date(nowMsFn()).toISOString().slice(0, 16).replace('T', ' ');
      }
      if (params.accountStatus !== 'ACTIVE') {
        const cred = credentialsByUid.get(target.uid);
        if (cred) {
          cred.tokenVersion += 1; // Immediately revoke active tokens on suspension
        }
      }
    }

    indexUser(target);
    persistStore();
    return {
      ok: true,
      statusCode: 200,
      profile: sanitizeCampusUser(target, credentialsByUid.get(target.uid)),
      message: `Status akun ${target.name} diperbarui menjadi ${target.accountStatus}.`,
    };
  }

  function adminUpdateUserProfile(params: {
    actor: CampusUser;
    targetUid: string;
    name?: string;
    campusId?: string;
    campusIdType?: CampusUser['campusIdType'];
    email?: string;
    unit?: string;
    role?: UserRole;
  }): CampusAuthResult<{ profile: CampusUser; message: string }> {
    if (!['ADMIN_SARPRAS', 'SUPER_ADMIN'].includes(params.actor.role)) {
      return {
        ok: false,
        statusCode: 403,
        error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin yang dapat mengubah data akun.',
      };
    }
    const target = usersByUid.get(params.targetUid);
    if (!target) {
      return { ok: false, statusCode: 404, error: 'Akun pengguna tidak ditemukan.' };
    }
    if (target.role === 'SUPER_ADMIN' && params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Akses ditolak: hanya Super Admin yang dapat mengubah akun Super Admin.',
      };
    }

    if (typeof params.campusId === 'string' && params.campusId.trim()) {
      const nextCid = normalizeCampusId(params.campusId);
      if (nextCid.length < 3 || nextCid.length > 40) {
        return { ok: false, statusCode: 400, error: 'ID kampus (NIM/NIDN/NIY) harus 3–40 karakter.' };
      }
      const ownerUid = uidByCampusId.get(nextCid);
      if (ownerUid && ownerUid !== target.uid) {
        return { ok: false, statusCode: 409, error: `ID kampus ${nextCid} sudah digunakan akun lain.` };
      }
      target.campusId = nextCid;
    }
    if (params.campusIdType && ['NIM', 'NIDN', 'NIY'].includes(params.campusIdType)) {
      target.campusIdType = params.campusIdType;
    }
    if (typeof params.name === 'string') {
      const cleanName = params.name.trim();
      if (cleanName.length < 2 || cleanName.length > 120) {
        return { ok: false, statusCode: 400, error: 'Nama lengkap harus 2–120 karakter.' };
      }
      target.name = cleanName;
    }
    if (typeof params.email === 'string') {
      const cleanEmail = params.email.trim().toLowerCase();
      if (cleanEmail.length < 5 || cleanEmail.length > 160 || !cleanEmail.includes('@')) {
        return { ok: false, statusCode: 400, error: 'Format email tidak valid.' };
      }
      target.email = cleanEmail;
    }
    if (typeof params.unit === 'string') {
      const cleanUnit = params.unit.trim();
      if (cleanUnit.length < 2 || cleanUnit.length > 120) {
        return { ok: false, statusCode: 400, error: 'Unit/Prodi wajib 2–120 karakter.' };
      }
      target.unit = cleanUnit;
    }
    if (params.role && params.role !== target.role) {
      if (params.actor.role !== 'SUPER_ADMIN') {
        return {
          ok: false,
          statusCode: 403,
          error: 'Hanya Super Admin yang berwenang mengubah role pengguna.',
        };
      }
      if (target.email.toLowerCase() === BOOTSTRAP_SUPER_ADMIN_EMAIL && params.role !== 'SUPER_ADMIN') {
        return {
          ok: false,
          statusCode: 403,
          error: 'Role Super Admin utama tidak dapat diturunkan.',
        };
      }
      target.role = params.role;
    }

    indexUser(target);
    persistStore();
    return {
      ok: true,
      statusCode: 200,
      profile: sanitizeCampusUser(target, credentialsByUid.get(target.uid)),
      message: `Data akun ${target.name} berhasil diperbarui.`,
    };
  }

  function adminDeleteUser(params: {
    actor: CampusUser;
    targetUid: string;
  }): CampusAuthResult<{ deletedUid: string; message: string }> {
    if (!['ADMIN_SARPRAS', 'SUPER_ADMIN'].includes(params.actor.role)) {
      return {
        ok: false,
        statusCode: 403,
        error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin yang dapat menghapus akun.',
      };
    }
    const target = usersByUid.get(params.targetUid);
    if (!target) {
      return { ok: false, statusCode: 404, error: 'Akun pengguna tidak ditemukan.' };
    }
    if (target.uid === params.actor.uid) {
      return { ok: false, statusCode: 400, error: 'Anda tidak dapat menghapus akun Anda sendiri yang sedang aktif.' };
    }
    if (
      target.email.toLowerCase() === BOOTSTRAP_SUPER_ADMIN_EMAIL ||
      (target.role === 'SUPER_ADMIN' && params.actor.role !== 'SUPER_ADMIN')
    ) {
      return { ok: false, statusCode: 403, error: 'Akun Super Admin utama tidak dapat dihapus.' };
    }

    const normCid = normalizeCampusId(target.campusId);
    if (uidByCampusId.get(normCid) === target.uid) {
      uidByCampusId.delete(normCid);
    }
    usersByUid.delete(target.uid);
    credentialsByUid.delete(target.uid);
    for (const [tokenId, tok] of resetTokensById.entries()) {
      if (tok.uid === target.uid) resetTokensById.delete(tokenId);
    }
    if (options?.onDeleteUserUid) {
      Promise.resolve(options.onDeleteUserUid(target.uid)).catch(() => {});
    }
    persistStore();
    return {
      ok: true,
      statusCode: 200,
      deletedUid: target.uid,
      message: `Akun ${target.name} (${target.campusId}) berhasil dihapus.`,
    };
  }

  function syncDirectoryUsers(incomingUsers: CampusUser[]): {
    syncedCount: number;
    preservedCredentialsCount: number;
  } {
    let syncedCount = 0;
    let preservedCredentialsCount = 0;

    for (const incoming of incomingUsers) {
      if (!incoming || typeof incoming.uid !== 'string' || !isValidFirestoreId(incoming.uid)) continue;
      if (typeof incoming.campusId !== 'string' || !incoming.campusId.trim()) continue;

      const normId = normalizeCampusId(incoming.campusId);
      const ownerOfNormId = uidByCampusId.get(normId);
      if (ownerOfNormId && ownerOfNormId !== incoming.uid) {
        // Avoid overwriting another user's campusId mapping
        continue;
      }

      const existing = usersByUid.get(incoming.uid);
      const existingCred = credentialsByUid.get(incoming.uid);
      if (existingCred) preservedCredentialsCount += 1;

      const merged: CampusUser = {
        uid: incoming.uid,
        campusId: normId,
        campusIdType: ['NIM', 'NIDN', 'NIY'].includes(incoming.campusIdType)
          ? incoming.campusIdType
          : existing?.campusIdType ?? 'NIM',
        name: incoming.name || existing?.name || 'Pengguna Kampus',
        email: incoming.email || existing?.email || buildFallbackInternalEmail(normId),
        unit: incoming.unit || existing?.unit || 'Universitas Islam KH Achmad Muzakki Syah',
        role: incoming.role ?? existing?.role ?? 'MAHASISWA',
        accountStatus: incoming.accountStatus ?? existing?.accountStatus ?? 'PENDING_ACTIVATION',
        whatsappLinked: Boolean(incoming.whatsappLinked ?? existing?.whatsappLinked),
        telegramLinked: Boolean(incoming.telegramLinked ?? existing?.telegramLinked),
        verifiedAt: incoming.verifiedAt ?? existing?.verifiedAt,
        authMethod: existing?.authMethod ?? incoming.authMethod ?? (existingCred ? 'HYBRID' : 'GOOGLE_ONLY'),
        passwordSetAt: existingCred?.passwordSetAt ?? existing?.passwordSetAt,
        mustChangePassword: existingCred?.mustChangePassword ?? existing?.mustChangePassword,
        lastLoginAt: existingCred?.lastLoginAt ?? existing?.lastLoginAt,
      };

      indexUser(merged);
      syncedCount += 1;
    }

    persistStore();
    return { syncedCount, preservedCredentialsCount };
  }

  function getUserByUid(uid: string): CampusUser | null {
    const u = usersByUid.get(uid);
    if (!u) return null;
    return sanitizeCampusUser(u, credentialsByUid.get(uid));
  }

  function getUserByCampusId(campusId: string): CampusUser | null {
    const uid = uidByCampusId.get(normalizeCampusId(campusId));
    if (!uid) return null;
    const u = usersByUid.get(uid);
    if (!u) return null;
    return sanitizeCampusUser(u, credentialsByUid.get(uid));
  }

  function listSanitizedUsers(): CampusUser[] {
    return Array.from(usersByUid.values()).map((u) =>
      sanitizeCampusUser(u, credentialsByUid.get(u.uid))
    );
  }

  function hasCredential(uid: string): boolean {
    return credentialsByUid.has(uid);
  }

  function getTokenVersion(uid: string): number {
    return credentialsByUid.get(uid)?.tokenVersion ?? 0;
  }

  function revokeUserSessions(params: {
    actor: CampusUser;
    targetUid: string;
  }): CampusAuthResult<{ targetUid: string; newTokenVersion: number; message: string }> {
    const isSelf = params.actor.uid === params.targetUid;
    const isAdminActor = ['ADMIN_SARPRAS', 'SUPER_ADMIN'].includes(params.actor.role);
    if (!isSelf && !isAdminActor) {
      return {
        ok: false,
        statusCode: 403,
        error: 'Akses ditolak: mencabut sesi pengguna lain hanya untuk Admin SARPRAS atau Super Admin.',
      };
    }

    const target = usersByUid.get(params.targetUid);
    if (!target) {
      return { ok: false, statusCode: 404, error: 'Akun target tidak ditemukan.' };
    }
    if (target.role === 'SUPER_ADMIN' && !isSelf && params.actor.role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Akses ditolak: hanya Super Admin yang dapat mencabut sesi Super Admin lain.',
      };
    }

    const cred = credentialsByUid.get(target.uid);
    let newVersion = (target.tokenVersion ?? cred?.tokenVersion ?? 1) + 1;
    if (cred) {
      cred.tokenVersion = Math.max(cred.tokenVersion + 1, newVersion);
      newVersion = cred.tokenVersion;
    }
    target.tokenVersion = newVersion;
    indexUser(target);
    persistStore();

    return {
      ok: true,
      statusCode: 200,
      targetUid: target.uid,
      newTokenVersion: newVersion,
      message: `Seluruh sesi aktif untuk akun ${target.name} telah dicabut (token_version=${newVersion}).`,
    };
  }

  return {
    getBootstrapStatus,
    bootstrapSetupSuperAdmin,
    registerCampusUser,
    loginWithCampusId,
    verifySessionToken,
    bindPasswordForAuthenticatedUser,
    changeOwnPassword,
    issuePasswordResetToken,
    completePasswordReset,
    adminUpdateUserStatusOrRole,
    adminUpdateUserProfile,
    adminDeleteUser,
    syncDirectoryUsers,
    getUserByUid,
    getUserByCampusId,
    listSanitizedUsers,
    hasCredential,
    getTokenVersion,
    revokeUserSessions,
    exportSnapshot,
    hydrateFromSnapshot,
  };
}

export type CampusAuthEngine = ReturnType<typeof createCampusAuthEngine>;
