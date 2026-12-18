import 'dotenv/config';
import crypto from 'crypto';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createSupabaseServiceClient,
  getPublicSupabaseConfigFromEnv,
  getServerSupabaseConfig,
  isServiceRoleConfigured,
} from './server/supabase.ts';
import {
  bootstrapOrProvisionSupabaseUser,
  hasAllowedRole,
  isActiveAccountStatus,
  isJwtFormat,
  isMfaAal2Verified,
  mapDbUserRowToCampusUser,
  resolveCanonicalSupabaseUser,
  revokeSupabaseUserSessions,
  verifySupabaseJwt,
  type VerifiedAuthUser,
  type VerifiedSupabaseJwtIdentity,
} from './server/supabaseAuth.ts';
import {
  SUPABASE_EXPORT_BUCKET,
  syncImportedAssetsToSupabase,
  type SupabaseExportClient,
} from './src/services/supabaseService.ts';
import {
  isPromptInjectionAttempt,
  isValidFirestoreId,
  validateAttachmentMeta,
  validateBookingPayload,
  validateBorrowPayload,
  validateDamageReportPayload,
  verifyQrTicketToken,
} from './src/utils/validators.ts';
import { getRoomAvailabilitySummary } from './src/utils/roomBookingEngine.ts';
import { validateAndMapImportRows, type ImportType } from './src/utils/importEngine.ts';
import {
  createSarprasBackupBundle,
  validateAndVerifyBackupBundle,
  type SarprasBackupBundle,
  type SarprasBackupData,
} from './src/utils/backupReportEngine.ts';
import type {
  AiKnowledgeDocument,
  AiProviderId,
  AiResponseStyle,
  Asset,
  AssetItem,
  BorrowRequest,
  CampusIdType,
  CampusUser,
  ChannelSource,
  DamageStatus,
  DamageUrgency,
  KnowledgeDocumentCategory,
  KnowledgePublicationStatus,
  ProcurementVendorQuote,
  Room,
  RoomSlotLock,
  RoomStatus,
  UserRole,
} from './src/types/sarpras.ts';
import type { ProcurementDraftInput } from './src/utils/procurementEngine.ts';
import {
  getActiveAiConfig,
  getAiProvidersCatalog,
  hydrateAiConfigFromSupabase,
  isValidAiProviderId,
  isValidAiResponseStyle,
  isValidModelIdString,
  persistAiConfigToSupabase,
  setActiveAiConfig,
  testAiProviderConnection,
} from './server/aiProviders.ts';
import {
  deleteUserAiConversation,
  getAiUsageSummary,
  listKnowledgeDocuments,
  listUserAiConversations,
  recordAiUsageLog,
  submitAiFeedback,
  upsertKnowledgeDocument,
} from './server/aiRagEngine.ts';
import {
  runGeminiWhitelistAssistant,
  summarizeBorrowRequestWithGemini,
} from './server/geminiAssistant.ts';
import {
  buildSafeQrNotificationSummary,
  checkAndMarkIdempotency,
  createOtpChallenge,
  createWebhookRuntimeState,
  enqueueOutboundNotification,
  getChannelQueueSummary,
  getTelegramWebhookStatus,
  hashExternalChannelId,
  maskExternalSender,
  parseTelegramWebhookUpdate,
  parseWhatsAppWebhookPayload,
  processNormalizedWebhookMessage,
  processNotificationOutboxQueue,
  recordOutboundNotification,
  registerTelegramWebhook,
  resolveVerifiedChannelRecipient,
  retryOutboxJobNow,
  sendOutboundChannelMessage,
  validateWebhookReplayTimestamp,
  verifyOtpAndLinkChannel,
  verifyTelegramWebhookSecret,
  verifyWhatsAppChallenge,
  verifyWhatsAppHmacSignature,
  type WebhookRuntimeState,
} from './server/webhookEngine.ts';
import {
  CAMPUS_SESSION_PREFIX,
  createCampusAuthEngine,
  type CampusAuthEngine,
} from './server/campusAuth.ts';
import {
  deleteCampusAuthUserInSupabase,
  hydrateCampusAuthFromSupabase,
  persistCampusAuthSnapshotToSupabase,
} from './server/campusAuthSupabaseRepo.ts';
import {
  hydrateWebhookStateFromSupabase,
  isChannelLinkedForUidInSupabase,
  isWebhookEventProcessedInSupabase,
  persistWebhookStateToSupabase,
} from './server/webhookPersistence.ts';
import {
  addAssetInSupabase,
  addAssetItemInSupabase,
  addProcurementVendorQuoteInSupabase,
  addRoomInSupabase,
  appendAuditLogInSupabase,
  approveBookingInSupabase,
  approveBorrowInSupabase,
  assignDamageStaffInSupabase,
  cancelBookingInSupabase,
  checkInBookingInSupabase,
  commitImportBatchInSupabase,
  completeBookingInSupabase,
  createBookingInSupabase,
  createBorrowInSupabase,
  createDamageReportInSupabase,
  createDemoUserInSupabase,
  createProcurementInSupabase,
  decideProcurementInSupabase,
  deleteAssetInSupabase,
  deleteAssetItemInSupabase,
  deleteBookingInSupabase,
  deleteBorrowInSupabase,
  deleteDamageReportInSupabase,
  deleteProcurementInSupabase,
  deleteRoomInSupabase,
  fetchAssetAuditTrailInSupabase,
  fetchLiveAiContextFromSupabase,
  fetchOperationalSnapshotFromSupabase,
  fetchQrTicketByIdInSupabase,
  handoverBorrowInSupabase,
  mutateAssetInSupabase,
  realizeProcurementInSupabase,
  recordStockOpnameInSupabase,
  rejectBookingInSupabase,
  rejectBorrowInSupabase,
  renewQrTicketInSupabase,
  rescheduleBookingInSupabase,
  restoreMasterBackupInSupabase,
  returnBorrowInSupabase,
  revokeQrTicketInSupabase,
  saveAssetMasterRefsInSupabase,
  seedDemoDataInSupabase,
  toggleUserChannelInSupabase,
  updateAssetInSupabase,
  updateAssetItemInSupabase,
  updateBookingInSupabase,
  updateBorrowInSupabase,
  updateDamageProgressInSupabase,
  updateDamageReportInSupabase,
  updateProcurementInSupabase,
  updateRoomInSupabase,
  updateRoomStatusInSupabase,
} from './server/supabaseDataRepo.ts';
import { createLocalOpsSupabaseClient } from './server/localOpsClient.ts';
import { INITIAL_USERS } from './src/data/mockData.ts';

const ADMIN_ROLES: readonly UserRole[] = ['ADMIN_SARPRAS', 'SUPER_ADMIN'];
const STAFF_ROLES: readonly UserRole[] = ['PETUGAS_SARPRAS', 'ADMIN_SARPRAS', 'SUPER_ADMIN'];
const DIRECTORY_READ_ROLES: readonly UserRole[] = [
  'PETUGAS_SARPRAS',
  'ADMIN_SARPRAS',
  'PIMPINAN',
  'SUPER_ADMIN',
];

export type ResolveFirestoreUserResult =
  | { ok: true; profile: CampusUser }
  | { ok: false; statusCode: number; error: string; accountStatus?: string };

export interface DecodedFirebaseToken {
  uid: string;
  email?: string;
  email_verified?: boolean;
}

export interface VerifiedRequest extends Request {
  correlationId?: string;
  rawBody?: Buffer;
  rawIdToken?: string;
  authUser?: VerifiedAuthUser;
  authProvider?: 'CAMPUS_PASSWORD' | 'SUPABASE_AUTH' | 'FIREBASE_GOOGLE';
  supabaseIdentity?: VerifiedSupabaseJwtIdentity;
  firestoreUser?: CampusUser;
  campusSessionUser?: CampusUser;
}

export type VerifyIdTokenFn = (idToken: string) => Promise<DecodedFirebaseToken>;
export type VerifySupabaseJwtFn = (token: string) => ReturnType<typeof verifySupabaseJwt>;

export type ResolveUserProfileFn = (params: {
  uid: string;
  rawIdToken: string;
  authUser: VerifiedAuthUser;
  allowBootstrapFallback?: boolean;
}) => Promise<ResolveFirestoreUserResult>;

export interface AppServerOptions {
  telegramWebhookSecret?: string;
  whatsappAppSecret?: string;
  whatsappVerifyToken?: string;
  webhookState?: WebhookRuntimeState;
  campusAuthEngine?: CampusAuthEngine;
  verifyIdTokenFn?: VerifyIdTokenFn;
  verifySupabaseJwtFn?: VerifySupabaseJwtFn;
  resolveUserProfileFn?: ResolveUserProfileFn;
  supabaseServiceClient?: SupabaseClient | null;
  enableLocalOpsFallback?: boolean;
  aiFetchImpl?: typeof fetch;
  outboundFetchImpl?: typeof fetch;
  outboundBackoffBaseMs?: number;
  webhookMaxTimestampAgeMs?: number;
  aiTestContext?: {
    assets?: Asset[];
    rooms?: Room[];
    slotLocks?: RoomSlotLock[];
    borrowRequests?: BorrowRequest[];
    ragDocs?: AiKnowledgeDocument[];
  };
}

function defaultVerifyIdToken(_idToken: string): Promise<DecodedFirebaseToken> {
  return Promise.reject(
    new Error('Firebase Auth legacy sudah dihentikan. Gunakan Supabase Auth atau ID Kampus.')
  );
}

async function defaultResolveUserProfile(params: {
  uid: string;
  rawIdToken: string;
  authUser: VerifiedAuthUser;
  allowBootstrapFallback?: boolean;
}): Promise<ResolveFirestoreUserResult> {
  const supabaseService = createSupabaseServiceClient();
  if (!supabaseService) {
    return {
      ok: false,
      statusCode: 503,
      error: 'Layanan profil Supabase belum terkonfigurasi di server.',
    };
  }
  const byUid = await supabaseService
    .from('users')
    .select('*')
    .or(`uid.eq.${params.uid},auth_user_id.eq.${params.uid}`)
    .maybeSingle();
  if (byUid.error) {
    return { ok: false, statusCode: 500, error: byUid.error.message };
  }
  if (!byUid.data) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Profil akun pengguna belum terdaftar di database Supabase.',
    };
  }
  return {
    ok: true,
    profile: mapDbUserRowToCampusUser(byUid.data as Record<string, unknown>),
  };
}

function inspectJwtIssuerHint(token: string): 'FIREBASE' | 'SUPABASE' | 'UNKNOWN' {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return 'UNKNOWN';
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as Record<string, unknown>;
    const iss = typeof payload.iss === 'string' ? payload.iss.toLowerCase() : '';
    if (iss.includes('securetoken.google.com')) return 'FIREBASE';
    if (iss.includes('supabase') || iss.includes('/auth/v1') || payload.role === 'authenticated') {
      return 'SUPABASE';
    }
    return 'UNKNOWN';
  } catch {
    return 'UNKNOWN';
  }
}

export function createVerifyFirebaseTokenMiddleware(
  verifyIdTokenFn?: VerifyIdTokenFn,
  campusAuthEngine?: CampusAuthEngine,
  verifySupabaseJwtFn?: VerifySupabaseJwtFn
) {
  return async function verifyFirebaseToken(
    req: VerifiedRequest,
    res: Response,
    next: NextFunction
  ) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ ok: false, error: 'Token autentikasi tidak ditemukan.' });
      return;
    }

    const idToken = authHeader.slice('Bearer '.length).trim();
    if (!idToken) {
      res.status(401).json({ ok: false, error: 'Token autentikasi kosong.' });
      return;
    }

    if (idToken.startsWith(CAMPUS_SESSION_PREFIX) && campusAuthEngine) {
      const sessionCheck = campusAuthEngine.verifySessionToken(idToken);
      if (!sessionCheck.ok) {
        res.status(sessionCheck.statusCode).json({
          ok: false,
          error: sessionCheck.error,
          ...(sessionCheck.accountStatus ? { accountStatus: sessionCheck.accountStatus } : {}),
        });
        return;
      }
      req.rawIdToken = idToken;
      req.authProvider = 'CAMPUS_PASSWORD';
      req.campusSessionUser = sessionCheck.user;
      req.authUser = {
        uid: sessionCheck.user.uid,
        email: sessionCheck.user.email,
        emailVerified: true,
      };
      next();
      return;
    }

    const cfg = getServerSupabaseConfig();
    const issuerHint = inspectJwtIssuerHint(idToken);
    const shouldVerifyAsSupabase =
      Boolean(verifySupabaseJwtFn) ||
      (!verifyIdTokenFn &&
        isJwtFormat(idToken) &&
        issuerHint !== 'FIREBASE' &&
        (Boolean(cfg.jwtSecret) || cfg.clientConfigured || issuerHint === 'SUPABASE'));

    if (shouldVerifyAsSupabase) {
      const verifier = verifySupabaseJwtFn ?? verifySupabaseJwt;
      const supaCheck = await verifier(idToken);
      if (!supaCheck.ok) {
        res.status(supaCheck.statusCode).json({ ok: false, error: supaCheck.error });
        return;
      }
      req.rawIdToken = idToken;
      req.authProvider = 'SUPABASE_AUTH';
      req.supabaseIdentity = supaCheck.identity;
      req.authUser = {
        uid: supaCheck.identity.authUserId,
        email: supaCheck.identity.email,
        emailVerified: supaCheck.identity.emailVerified,
      };
      next();
      return;
    }

    if (!verifyIdTokenFn) {
      res.status(401).json({
        ok: false,
        error: 'Token sesi autentikasi tidak valid atau berasal dari penyedia lama yang telah dihentikan.',
      });
      return;
    }

    try {
      const decoded = await verifyIdTokenFn(idToken);
      if (!decoded || !decoded.uid || !isValidFirestoreId(decoded.uid)) {
        res.status(401).json({ ok: false, error: 'UID pengguna pada token tidak valid.' });
        return;
      }
      if (!decoded.email_verified) {
        res.status(403).json({ ok: false, error: 'Email akun belum terverifikasi.' });
        return;
      }
      req.rawIdToken = idToken;
      req.authProvider = 'FIREBASE_GOOGLE';
      req.authUser = {
        uid: decoded.uid,
        email: decoded.email,
        emailVerified: Boolean(decoded.email_verified),
      };
      next();
    } catch {
      res.status(401).json({ ok: false, error: 'Token sesi autentikasi tidak valid atau kedaluwarsa.' });
    }
  };
}

export const createVerifyAuthTokenMiddleware = createVerifyFirebaseTokenMiddleware;
export const verifyFirebaseToken = createVerifyFirebaseTokenMiddleware();

function createRequireActiveFirestoreUserMiddleware(
  resolveUserProfileFn: ResolveUserProfileFn = defaultResolveUserProfile,
  campusAuthEngine?: CampusAuthEngine,
  getSupabaseServiceFn: () => SupabaseClient | null = createSupabaseServiceClient
) {
  return async function requireActiveFirestoreUser(
    req: VerifiedRequest,
    res: Response,
    next: NextFunction
  ) {
    if (!req.authUser || !req.rawIdToken) {
      res.status(401).json({ ok: false, error: 'Sesi autentikasi tidak ditemukan.' });
      return;
    }

    if (req.campusSessionUser) {
      const liveProfile = campusAuthEngine?.getUserByUid(req.campusSessionUser.uid) ?? req.campusSessionUser;
      if (!isActiveAccountStatus(liveProfile.accountStatus)) {
        res.status(403).json({
          ok: false,
          accountStatus: liveProfile.accountStatus,
          error:
            liveProfile.accountStatus === 'SUSPENDED'
              ? 'Akses ditolak: akun Anda sedang ditangguhkan oleh Admin SARPRAS.'
              : 'Akses ditolak: akun Anda masih menunggu aktivasi Admin SARPRAS.',
        });
        return;
      }
      req.firestoreUser = liveProfile;
      next();
      return;
    }

    if (req.supabaseIdentity) {
      const supabaseService = getSupabaseServiceFn();
      if (supabaseService) {
        const canonical = await resolveCanonicalSupabaseUser({
          supabaseService,
          identity: req.supabaseIdentity,
        });
        if (!canonical.ok) {
          res.status(canonical.statusCode).json({
            ok: false,
            error: canonical.error,
            ...(canonical.accountStatus ? { accountStatus: canonical.accountStatus } : {}),
          });
          return;
        }
        req.firestoreUser = canonical.profile;
        next();
        return;
      }

      if (resolveUserProfileFn === defaultResolveUserProfile) {
        res.status(503).json({
          ok: false,
          error: 'SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di server untuk resolusi profil kanonis.',
        });
        return;
      }
    }

    const resolved = await resolveUserProfileFn({
      uid: req.authUser.uid,
      rawIdToken: req.rawIdToken,
      authUser: req.authUser,
      allowBootstrapFallback: true,
    });

    if (!resolved.ok) {
      res.status(resolved.statusCode).json({
        ok: false,
        error: resolved.error,
        ...(resolved.accountStatus ? { accountStatus: resolved.accountStatus } : {}),
      });
      return;
    }

    if (!isActiveAccountStatus(resolved.profile.accountStatus)) {
      res.status(403).json({
        ok: false,
        accountStatus: resolved.profile.accountStatus,
        error:
          resolved.profile.accountStatus === 'SUSPENDED'
            ? 'Akses ditolak: akun Anda sedang ditangguhkan oleh Admin SARPRAS.'
            : 'Akses ditolak: akun Anda masih menunggu aktivasi Admin SARPRAS.',
      });
      return;
    }

    req.firestoreUser = resolved.profile;
    next();
  };
}

function requireFirestoreRoles(allowedRoles: readonly UserRole[], deniedMessage: string) {
  return function checkFirestoreRole(
    req: VerifiedRequest,
    res: Response,
    next: NextFunction
  ) {
    const profile = req.firestoreUser;
    if (!profile || !isActiveAccountStatus(profile.accountStatus)) {
      res.status(403).json({
        ok: false,
        error: 'Akses ditolak: profil pengguna belum aktif di Firestore.',
      });
      return;
    }

    if (!hasAllowedRole(profile.role, allowedRoles)) {
      res.status(403).json({
        ok: false,
        error: deniedMessage,
      });
      return;
    }

    next();
  };
}

function rejectAiTriggeredAction(req: VerifiedRequest, res: Response, next: NextFunction) {
  const aiHeader =
    req.header('x-ai-actor') || req.header('x-ai-assistant') || req.header('x-channel-bot');
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  if (
    Boolean(aiHeader && aiHeader.trim()) ||
    body.isAiTriggered === true ||
    body.actorType === 'AI' ||
    body.actorType === 'BOT'
  ) {
    res.status(403).json({
      ok: false,
      error:
        'Akses ditolak: AI atau bot kanal tidak pernah diizinkan menyetujui, menolak, atau memproses transaksi.',
    });
    return;
  }
  next();
}

function isAllowedOriginForApi(req: Request, originHeader: string): boolean {
  try {
    const parsedOrigin = new URL(originHeader);
    const reqHost = (req.get('x-forwarded-host') || req.get('host') || '').trim().toLowerCase();
    if (reqHost && parsedOrigin.host.toLowerCase() === reqHost) {
      return true;
    }
    const appUrl = (process.env.APP_URL || '').trim();
    if (appUrl) {
      try {
        const parsedApp = new URL(appUrl);
        if (parsedOrigin.origin.toLowerCase() === parsedApp.origin.toLowerCase()) {
          return true;
        }
      } catch {
        // ignore invalid APP_URL
      }
    }
    if (
      process.env.NODE_ENV !== 'production' &&
      (parsedOrigin.hostname === 'localhost' || parsedOrigin.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function createApp(options?: AppServerOptions) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const incomingCorr = req.header('x-correlation-id');
    const safeCorr =
      incomingCorr && /^[A-Za-z0-9._:-]{6,64}$/.test(incomingCorr.trim())
        ? incomingCorr.trim()
        : `cor_${crypto.randomBytes(5).toString('hex')}`;
    (req as VerifiedRequest).correlationId = safeCorr;
    res.setHeader('X-Correlation-Id', safeCorr);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: blob: https://fonts.gstatic.com; font-src 'self' data: https://fonts.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    );
    if (req.secure || req.header('x-forwarded-proto') === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
      const origin = req.header('origin');
      if (
        origin &&
        ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase()) &&
        !req.path.startsWith('/api/webhooks/') &&
        !isAllowedOriginForApi(req, origin)
      ) {
        res.status(403).json({
          ok: false,
          error: 'Origin tidak diizinkan oleh kebijakan CORS API SARPRAS.',
        });
        return;
      }
    }
    next();
  });

  const getRealSupabaseService = (): SupabaseClient | null =>
    options?.supabaseServiceClient !== undefined
      ? options.supabaseServiceClient
      : createSupabaseServiceClient();

  const initialRealSupabase = getRealSupabaseService();
  const localOpsFallbackClient =
    !initialRealSupabase && options?.enableLocalOpsFallback
      ? createLocalOpsSupabaseClient({ persistToDisk: true })
      : null;

  const getSupabaseService = (): SupabaseClient | null =>
    getRealSupabaseService() ?? localOpsFallbackClient;

  const webhookState = options?.webhookState ?? createWebhookRuntimeState();
  const initialSupabaseService = getSupabaseService();
  const campusAuthEngine =
    options?.campusAuthEngine ??
    createCampusAuthEngine({
      persistToDisk: !initialRealSupabase && (options === undefined || Boolean(options.enableLocalOpsFallback)),
      onPersistSnapshot: initialSupabaseService
        ? async (snapshot) => {
            await persistCampusAuthSnapshotToSupabase(initialSupabaseService, snapshot);
          }
        : undefined,
      onDeleteUserUid: initialSupabaseService
        ? async (uid) => {
            await deleteCampusAuthUserInSupabase(initialSupabaseService, uid);
          }
        : undefined,
    });

  let supabaseHydrated = false;
  let hydratePromise: Promise<void> | null = null;
  const ensureSupabaseHydrated = async (): Promise<void> => {
    if (supabaseHydrated) return;
    if (hydratePromise) {
      await hydratePromise;
      return;
    }
    const supa = getSupabaseService();
    if (!supa) {
      supabaseHydrated = true;
      return;
    }
    hydratePromise = (async () => {
      try {
        if (localOpsFallbackClient && supa === localOpsFallbackClient) {
          const bootActor =
            campusAuthEngine.getUserByCampusId('NIY-2017008') ?? INITIAL_USERS[0];
          await seedDemoDataInSupabase(supa, bootActor, { nodeEnv: 'development' });
          await persistCampusAuthSnapshotToSupabase(supa, campusAuthEngine.exportSnapshot());
        } else {
          if (!options?.campusAuthEngine) {
            await hydrateCampusAuthFromSupabase(supa, campusAuthEngine);
          }
          if (!options?.webhookState) {
            await hydrateWebhookStateFromSupabase(supa, webhookState);
          }
          await hydrateAiConfigFromSupabase(supa);
        }
      } finally {
        supabaseHydrated = true;
      }
    })();
    await hydratePromise;
  };

  const syncCampusEngineToSupabase = async () => {
    const supa = getSupabaseService();
    if (supa) {
      await persistCampusAuthSnapshotToSupabase(supa, campusAuthEngine.exportSnapshot());
    }
  };

  app.use('/api', async (_req, _res, next) => {
    try {
      await ensureSupabaseHydrated();
    } catch {
      // ignore lazy hydration failure so /api/health stays responsive
    }
    next();
  });

  const verifyToken = createVerifyFirebaseTokenMiddleware(
    options?.verifyIdTokenFn,
    campusAuthEngine,
    options?.verifySupabaseJwtFn
  );
  const resolveProfile = options?.resolveUserProfileFn ?? defaultResolveUserProfile;
  const requireActiveUser = createRequireActiveFirestoreUserMiddleware(
    resolveProfile,
    campusAuthEngine,
    getSupabaseService
  );

  app.use(
    express.json({
      limit: '5mb',
      verify: (req, _res, buf) => {
        (req as VerifiedRequest).rawBody = buf;
      },
    })
  );

  app.get('/api/health', (_req, res) => {
    const cfg = getServerSupabaseConfig();
    const hasExternalService = Boolean(getRealSupabaseService()) || cfg.serviceRoleConfigured;
    res.json({
      ok: true,
      mode: hasExternalService ? 'supabase-backend' : 'supabase-only',
      projectId: 'supabase',
      supabaseConfigured: cfg.clientConfigured || Boolean(getRealSupabaseService()),
      supabaseServiceRoleConfigured: hasExternalService,
      localFallbackOpsEnabled: Boolean(localOpsFallbackClient),
    });
  });

  app.get('/api/supabase/client-config', (_req, res) => {
    res.json(getPublicSupabaseConfigFromEnv());
  });

  app.get('/api/supabase/health', async (req: VerifiedRequest, res) => {
    const cfg = getServerSupabaseConfig();
    if (!cfg.serverConfigured) {
      res.json({
        ok: false,
        configured: false,
        tablesReady: false,
        bucketReady: false,
        needsSchemaSetup: false,
        message: 'Supabase environment secrets belum terkonfigurasi di server.',
      });
      return;
    }

    // Diagnostik rinci probe database & bucket hanya dibuka bagi ADMIN_ROLES terautentikasi
    let isPrivilegedAdminCaller = false;
    if (req.headers.authorization?.startsWith('Bearer ')) {
      try {
        let verifiedAdminCandidate = false;
        await new Promise<void>((resolve) => {
          verifyToken(req, {
            status: () => ({ json: () => resolve() }),
            json: () => resolve(),
          } as unknown as Response, () => {
            verifiedAdminCandidate = true;
            resolve();
          });
        });
        if (verifiedAdminCandidate) {
          await new Promise<void>((resolve) => {
            requireActiveUser(req, {
              status: () => ({ json: () => resolve() }),
              json: () => resolve(),
            } as unknown as Response, () => {
              resolve();
            });
          });
          if (req.firestoreUser && hasAllowedRole(req.firestoreUser.role, ADMIN_ROLES)) {
            isPrivilegedAdminCaller = true;
          }
        }
      } catch {
        isPrivilegedAdminCaller = false;
      }
    }

    if (!isPrivilegedAdminCaller) {
      res.json({
        ok: true,
        configured: cfg.clientConfigured,
        serviceRoleConfigured: cfg.serviceRoleConfigured,
        message: 'Supabase terkonfigurasi. Login Admin SARPRAS untuk menjalankan diagnostik probe.',
      });
      return;
    }

    const { createClient } = await import('@supabase/supabase-js');
    const probeKey = async (key: string) => {
      if (!key) return { configured: false, tablesReady: false, bucketReady: false, tableError: 'not set', bucketError: 'not set' };
      const client = createClient(cfg.url, key, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      let tablesReady = false;
      let bucketReady = false;
      let tableError: string | null = null;
      let bucketError: string | null = null;
      try {
        const t = await client.from('settings').select('id').limit(1);
        if (!t.error) tablesReady = true;
        else tableError = t.error.message;
      } catch (e) {
        tableError = e instanceof Error ? e.message : String(e);
      }
      try {
        const b = await client.storage.from('sarpras-exports').list('', { limit: 1 });
        if (!b.error) bucketReady = true;
        else bucketError = b.error.message;
      } catch (e) {
        bucketError = e instanceof Error ? e.message : String(e);
      }
      return { configured: true, tablesReady, bucketReady, tableError, bucketError };
    };

    const [anonProbe, serviceProbe] = await Promise.all([
      probeKey(cfg.anonKey),
      probeKey(cfg.serviceRoleKey),
    ]);

    const keyFormat = (k: string) =>
      !k
        ? 'none'
        : k.startsWith('eyJ')
          ? 'jwt'
          : k.startsWith('sb_publishable_')
            ? 'sb_publishable'
            : k.startsWith('sb_secret_')
              ? 'sb_secret'
              : 'other';

    res.json({
      ok: (anonProbe.tablesReady && anonProbe.bucketReady) || (serviceProbe.tablesReady && serviceProbe.bucketReady),
      configured: true,
      url: cfg.url,
      anonKeyFormat: keyFormat(cfg.anonKey),
      serviceRoleKeyFormat: keyFormat(cfg.serviceRoleKey),
      anonProbe,
      serviceProbe,
    });
  });

  app.post('/api/auth/verify', verifyToken, requireActiveUser, (req: VerifiedRequest, res) => {
    res.json({
      ok: true,
      authMethod: req.authProvider ?? (req.campusSessionUser ? 'CAMPUS_PASSWORD' : 'FIREBASE_GOOGLE'),
      mfaVerified: req.supabaseIdentity ? isMfaAal2Verified(req.supabaseIdentity) : false,
      user: req.authUser,
      profile: {
        uid: req.firestoreUser!.uid,
        authUserId: req.firestoreUser!.authUserId,
        campusId: req.firestoreUser!.campusId,
        campusIdType: req.firestoreUser!.campusIdType,
        role: req.firestoreUser!.role,
        accountStatus: req.firestoreUser!.accountStatus,
        name: req.firestoreUser!.name,
        unit: req.firestoreUser!.unit,
        email: req.firestoreUser!.email,
        whatsappLinked: req.firestoreUser!.whatsappLinked,
        telegramLinked: req.firestoreUser!.telegramLinked,
        authMethod: req.firestoreUser!.authMethod,
        mustChangePassword: req.firestoreUser!.mustChangePassword,
        tokenVersion: req.firestoreUser!.tokenVersion ?? 1,
      },
    });
  });

  // --- Tahap 1 Security: Server-Side Supabase Bootstrap, Session Revoke & Private Storage Signed URL ---
  app.post(
    '/api/auth/supabase/bootstrap-profile',
    verifyToken,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      if (!req.supabaseIdentity) {
        res.status(400).json({
          ok: false,
          error: 'Endpoint ini khusus untuk sesi JWT Supabase Auth yang valid.',
        });
        return;
      }

      const supabaseService = getSupabaseService();
      if (!supabaseService) {
        res.status(503).json({
          ok: false,
          error: 'SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di server.',
        });
        return;
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await bootstrapOrProvisionSupabaseUser({
        supabaseService,
        identity: req.supabaseIdentity,
        bootstrapPasscode: typeof body.bootstrapPasscode === 'string' ? body.bootstrapPasscode : undefined,
      });

      if (!outcome.ok) {
        res.status(outcome.statusCode).json({ ok: false, error: outcome.error });
        return;
      }

      res.status(outcome.statusCode).json({
        ok: true,
        created: outcome.created,
        message: outcome.message,
        profile: outcome.profile,
      });
    }
  );

  app.post(
    '/api/auth/session/revoke',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const actor = req.firestoreUser!;
      const requestedTarget =
        typeof body.targetUid === 'string' && body.targetUid.trim()
          ? body.targetUid.trim()
          : actor.uid;

      if (!isValidFirestoreId(requestedTarget)) {
        res.status(400).json({ ok: false, error: 'UID pengguna target tidak valid.' });
        return;
      }

      const isSelf = requestedTarget === actor.uid;
      if (!isSelf && !hasAllowedRole(actor.role, ADMIN_ROLES)) {
        res.status(403).json({
          ok: false,
          error: 'Akses ditolak: mencabut sesi pengguna lain hanya untuk Admin SARPRAS atau Super Admin.',
        });
        return;
      }

      let campusResult: ReturnType<CampusAuthEngine['revokeUserSessions']> | null = null;
      if (campusAuthEngine.getUserByUid(requestedTarget)) {
        campusResult = campusAuthEngine.revokeUserSessions({
          actor,
          targetUid: requestedTarget,
        });
        if (!campusResult.ok) {
          res.status(campusResult.statusCode).json(campusResult);
          return;
        }
      }

      const supabaseService = getSupabaseService();
      let supabaseResult: Awaited<ReturnType<typeof revokeSupabaseUserSessions>> | null = null;
      if (supabaseService) {
        supabaseResult = await revokeSupabaseUserSessions({
          supabaseService,
          actor,
          targetUid: requestedTarget,
        });
        if (!supabaseResult.ok && !campusResult) {
          res.status(supabaseResult.statusCode).json(supabaseResult);
          return;
        }
      }

      if (!campusResult && !supabaseResult) {
        res.status(404).json({ ok: false, error: 'Akun target tidak ditemukan untuk pencabutan sesi.' });
        return;
      }

      if (campusResult && campusResult.ok) {
        await syncCampusEngineToSupabase();
      }

      res.json({
        ok: true,
        targetUid: requestedTarget,
        newTokenVersion:
          (supabaseResult && supabaseResult.ok ? supabaseResult.newTokenVersion : undefined) ??
          (campusResult && campusResult.ok ? campusResult.newTokenVersion : 1),
        supabaseGlobalSignOutOk:
          supabaseResult && supabaseResult.ok ? supabaseResult.supabaseGlobalSignOutOk : false,
        message: 'Seluruh sesi aktif pengguna berhasil dicabut.',
      });
    }
  );

  // --- Tahap 2: Standar Autentikasi Identitas Kampus (NIM / NIDN / NIY + Password) ---
  app.get('/api/auth/campus/bootstrap-status', (_req, res) => {
    res.json(campusAuthEngine.getBootstrapStatus());
  });

  app.post('/api/auth/campus/bootstrap-setup', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const result = await campusAuthEngine.bootstrapSetupSuperAdmin({
      campusId: typeof body.campusId === 'string' ? body.campusId : '',
      password: typeof body.password === 'string' ? body.password : '',
      passcode: typeof body.passcode === 'string' ? body.passcode : undefined,
    });
    if (result.ok) {
      webhookState.usersByUid.set(result.profile.uid, result.profile);
      await syncCampusEngineToSupabase();
    }
    res.status(result.statusCode).json(result);
  });

  app.post('/api/auth/campus/register', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const result = await campusAuthEngine.registerCampusUser({
      campusId: typeof body.campusId === 'string' ? body.campusId : '',
      campusIdType: typeof body.campusIdType === 'string' ? body.campusIdType : '',
      category: typeof body.category === 'string' ? body.category : '',
      name: typeof body.name === 'string' ? body.name : '',
      unit: typeof body.unit === 'string' ? body.unit : '',
      email: typeof body.email === 'string' ? body.email : undefined,
      password: typeof body.password === 'string' ? body.password : '',
      requestedRole: typeof body.role === 'string' ? body.role : undefined,
    });
    if (result.ok) {
      webhookState.usersByUid.set(result.profile.uid, result.profile);
      await syncCampusEngineToSupabase();
    }
    res.status(result.statusCode).json(result);
  });

  app.post('/api/auth/campus/login', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const clientIp = (req.ip || req.socket?.remoteAddress || 'unknown').toString();
    const result = await campusAuthEngine.loginWithCampusId({
      campusId: typeof body.campusId === 'string' ? body.campusId : '',
      password: typeof body.password === 'string' ? body.password : '',
      clientIp,
    });
    if (!result.ok && result.statusCode === 429 && result.retryAfterSeconds) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
    }
    if (result.ok) {
      await syncCampusEngineToSupabase();
    }
    res.status(result.statusCode).json(result);
  });

  app.post('/api/auth/campus/reset-password', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const clientIp = (req.ip || req.socket?.remoteAddress || 'unknown').toString();
    const result = await campusAuthEngine.completePasswordReset({
      campusId: typeof body.campusId === 'string' ? body.campusId : '',
      resetCode: typeof body.resetCode === 'string' ? body.resetCode : '',
      newPassword: typeof body.newPassword === 'string' ? body.newPassword : '',
      clientIp,
    });
    if (!result.ok && result.statusCode === 429 && result.retryAfterSeconds) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
    }
    if (result.ok) {
      await syncCampusEngineToSupabase();
    }
    res.status(result.statusCode).json(result);
  });

  app.post(
    '/api/auth/campus/change-password',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const result = await campusAuthEngine.changeOwnPassword({
        uid: req.firestoreUser!.uid,
        currentPassword: typeof body.currentPassword === 'string' ? body.currentPassword : '',
        newPassword: typeof body.newPassword === 'string' ? body.newPassword : '',
      });
      if (result.ok) {
        await syncCampusEngineToSupabase();
      }
      res.status(result.statusCode).json(result);
    }
  );

  app.post(
    '/api/auth/campus/bind-password',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const campusIdTypeCandidate =
        typeof body.campusIdType === 'string' &&
        ['NIM', 'NIDN', 'NIY'].includes(body.campusIdType.trim().toUpperCase())
          ? (body.campusIdType.trim().toUpperCase() as CampusUser['campusIdType'])
          : undefined;
      const result = await campusAuthEngine.bindPasswordForAuthenticatedUser({
        actorUser: req.firestoreUser!,
        newPassword: typeof body.newPassword === 'string' ? body.newPassword : '',
        campusId: typeof body.campusId === 'string' ? body.campusId : undefined,
        campusIdType: campusIdTypeCandidate,
      });
      if (result.ok) {
        await syncCampusEngineToSupabase();
      }
      res.status(result.statusCode).json(result);
    }
  );

  app.post(
    '/api/auth/campus/reset-token',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: pembuatan kode reset password hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    async (req: VerifiedRequest, res) => {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const targetUid = typeof body.targetUid === 'string' ? body.targetUid.trim() : '';
      if (!targetUid || !isValidFirestoreId(targetUid)) {
        res.status(400).json({ ok: false, error: 'UID pengguna target tidak valid.' });
        return;
      }
      const result = campusAuthEngine.issuePasswordResetToken({
        actor: req.firestoreUser!,
        targetUid,
      });
      if (result.ok) {
        await syncCampusEngineToSupabase();
      }
      res.status(result.statusCode).json(result);
    }
  );

  app.post(
    '/api/auth/campus/admin-status',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: pengelolaan status akun hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    async (req: VerifiedRequest, res) => {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const targetUid = typeof body.targetUid === 'string' ? body.targetUid.trim() : '';
      if (!targetUid || !isValidFirestoreId(targetUid)) {
        res.status(400).json({ ok: false, error: 'UID pengguna target tidak valid.' });
        return;
      }
      const accountStatus =
        typeof body.accountStatus === 'string' &&
        ['ACTIVE', 'PENDING_ACTIVATION', 'SUSPENDED'].includes(body.accountStatus)
          ? (body.accountStatus as CampusUser['accountStatus'])
          : undefined;
      const role =
        typeof body.role === 'string' &&
        [
          'MAHASISWA',
          'DOSEN',
          'STAF',
          'PETUGAS_SARPRAS',
          'ADMIN_SARPRAS',
          'PIMPINAN',
          'SUPER_ADMIN',
        ].includes(body.role)
          ? (body.role as UserRole)
          : undefined;

      const result = campusAuthEngine.adminUpdateUserStatusOrRole({
        actor: req.firestoreUser!,
        targetUid,
        accountStatus,
        role,
      });
      if (result.ok) {
        webhookState.usersByUid.set(result.profile.uid, result.profile);
        await syncCampusEngineToSupabase();
      }
      res.status(result.statusCode).json(result);
    }
  );

  app.post(
    '/api/auth/campus/admin-profile',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: pengelolaan profil pengguna hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    async (req: VerifiedRequest, res) => {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const targetUid = typeof body.targetUid === 'string' ? body.targetUid.trim() : '';
      if (!targetUid || !isValidFirestoreId(targetUid)) {
        res.status(400).json({ ok: false, error: 'UID pengguna target tidak valid.' });
        return;
      }
      const campusIdType =
        typeof body.campusIdType === 'string' && ['NIM', 'NIDN', 'NIY'].includes(body.campusIdType)
          ? (body.campusIdType as CampusUser['campusIdType'])
          : undefined;
      const role =
        typeof body.role === 'string' &&
        [
          'MAHASISWA',
          'DOSEN',
          'STAF',
          'PETUGAS_SARPRAS',
          'ADMIN_SARPRAS',
          'PIMPINAN',
          'SUPER_ADMIN',
        ].includes(body.role)
          ? (body.role as UserRole)
          : undefined;

      const result = campusAuthEngine.adminUpdateUserProfile({
        actor: req.firestoreUser!,
        targetUid,
        name: typeof body.name === 'string' ? body.name : undefined,
        campusId: typeof body.campusId === 'string' ? body.campusId : undefined,
        campusIdType,
        email: typeof body.email === 'string' ? body.email : undefined,
        unit: typeof body.unit === 'string' ? body.unit : undefined,
        role,
      });
      if (result.ok) {
        webhookState.usersByUid.set(result.profile.uid, result.profile);
        await syncCampusEngineToSupabase();
      }
      res.status(result.statusCode).json(result);
    }
  );

  app.post(
    '/api/auth/campus/admin-delete',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: penghapusan akun pengguna hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    async (req: VerifiedRequest, res) => {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const targetUid = typeof body.targetUid === 'string' ? body.targetUid.trim() : '';
      if (!targetUid || !isValidFirestoreId(targetUid)) {
        res.status(400).json({ ok: false, error: 'UID pengguna target tidak valid.' });
        return;
      }
      const result = campusAuthEngine.adminDeleteUser({
        actor: req.firestoreUser!,
        targetUid,
      });
      if (result.ok) {
        webhookState.usersByUid.delete(result.deletedUid);
        const supa = getSupabaseService();
        if (supa) {
          await deleteCampusAuthUserInSupabase(supa, result.deletedUid);
        }
      }
      res.status(result.statusCode).json(result);
    }
  );

  app.post(
    '/api/auth/campus/sync-directory',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: sinkronisasi direktori pengguna hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    async (req: VerifiedRequest, res) => {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        users?: CampusUser[];
      };
      if (!Array.isArray(body.users)) {
        res.status(400).json({ ok: false, error: 'Daftar pengguna (users[]) wajib berupa array.' });
        return;
      }
      if (body.users.length > 500) {
        res.status(400).json({ ok: false, error: 'Maksimal 500 akun per batch sinkronisasi.' });
        return;
      }
      const actorIsSuperAdmin = req.firestoreUser!.role === 'SUPER_ADMIN';
      const sanitizedBatch: CampusUser[] = body.users
        .filter((u) => u && typeof u.uid === 'string' && isValidFirestoreId(u.uid))
        .map((u) => {
          const existing = campusAuthEngine.getUserByUid(u.uid);
          let safeRole: UserRole = existing?.role ?? u.role ?? 'MAHASISWA';
          if (!actorIsSuperAdmin) {
            // Non-SuperAdmin may never promote or introduce new privileged roles via directory sync
            if (existing) {
              safeRole = existing.role;
            } else if (u.role === 'SUPER_ADMIN' || u.role === 'ADMIN_SARPRAS') {
              safeRole = 'STAF';
            }
          }
          return {
            ...u,
            role: safeRole,
          };
        });

      const outcome = campusAuthEngine.syncDirectoryUsers(sanitizedBatch);
      for (const synced of campusAuthEngine.listSanitizedUsers()) {
        webhookState.usersByUid.set(synced.uid, synced);
      }
      await syncCampusEngineToSupabase();
      res.json({
        ok: true,
        ...outcome,
        verifiedByUid: req.firestoreUser!.uid,
      });
    }
  );

  app.get(
    '/api/auth/campus/directory',
    verifyToken,
    requireActiveUser,
    requireFirestoreRoles(
      DIRECTORY_READ_ROLES,
      'Akses ditolak: daftar direktori akun hanya untuk Petugas, Admin, Pimpinan, atau Super Admin.'
    ),
    (req: VerifiedRequest, res) => {
      res.json({
        ok: true,
        users: campusAuthEngine.listSanitizedUsers(),
        verifiedByUid: req.firestoreUser!.uid,
      });
    }
  );

  app.post('/api/validate/borrow-request', verifyToken, requireActiveUser, (req: VerifiedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    if (typeof body.purpose === 'string' && isPromptInjectionAttempt(body.purpose)) {
      res.status(400).json({ ok: false, error: 'Input terdeteksi mengandung instruksi terlarang.' });
      return;
    }
    const result = validateBorrowPayload({
      requesterName: typeof body.requesterName === 'string' ? body.requesterName : req.firestoreUser!.name,
      requesterCampusId:
        typeof body.requesterCampusId === 'string'
          ? body.requesterCampusId
          : req.firestoreUser!.campusId,
      requesterUnit: typeof body.requesterUnit === 'string' ? body.requesterUnit : req.firestoreUser!.unit,
      purpose: typeof body.purpose === 'string' ? body.purpose : '',
      usageLocation: typeof body.usageLocation === 'string' ? body.usageLocation : '',
      qty: typeof body.qty === 'number' ? body.qty : 0,
      availableQty: typeof body.availableQty === 'number' ? body.availableQty : undefined,
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ok: true, verifiedByUid: req.firestoreUser!.uid });
  });

  app.post('/api/validate/room-booking', verifyToken, requireActiveUser, (req: VerifiedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const result = validateBookingPayload({
      roomId: typeof body.roomId === 'string' ? body.roomId : '',
      roomStatus: typeof body.roomStatus === 'string' ? body.roomStatus : '',
      roomCapacity: typeof body.roomCapacity === 'number' ? body.roomCapacity : 0,
      date: typeof body.date === 'string' ? body.date : '',
      startTime: typeof body.startTime === 'string' ? body.startTime : '',
      endTime: typeof body.endTime === 'string' ? body.endTime : '',
      purpose: typeof body.purpose === 'string' ? body.purpose : '',
      attendeeCount: typeof body.attendeeCount === 'number' ? body.attendeeCount : 0,
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ok: true, verifiedByUid: req.firestoreUser!.uid });
  });

  app.post(
    '/api/validate/qr-token',
    verifyToken,
    requireActiveUser,
    requireFirestoreRoles(
      STAFF_ROLES,
      'Akses ditolak: verifikasi tiket QR hanya untuk Petugas/Admin/Super Admin SARPRAS.'
    ),
    (req: VerifiedRequest, res) => {
      const body = req.body as {
        ticket?: { tokenPreview: string; expiresAt: string; revokedAt?: string; usedAt?: string };
        providedToken?: string;
        nowTimestamp?: string;
      };
      const result = verifyQrTicketToken(body.ticket, body.providedToken ?? '', body.nowTimestamp);
      if (!result.ok) {
        res.status(400).json(result);
        return;
      }
      res.json({ ok: true, verifiedByUid: req.firestoreUser!.uid });
    }
  );

  app.post(
    '/api/borrow-requests/:id/decision',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: hanya Admin SARPRAS atau Super Admin yang dapat memutuskan permohonan.'
    ),
    (req: VerifiedRequest, res) => {
      if (!isValidFirestoreId(req.params.id)) {
        res.status(400).json({ ok: false, error: 'ID permohonan tidak valid.' });
        return;
      }
      const body = req.body as { decision?: string; reason?: string };
      if (!body.decision || !['APPROVED', 'REJECTED'].includes(body.decision)) {
        res.status(400).json({ ok: false, error: 'Keputusan harus APPROVED atau REJECTED.' });
        return;
      }
      if (body.reason && isPromptInjectionAttempt(body.reason)) {
        res.status(400).json({ ok: false, error: 'Catatan keputusan mengandung instruksi terlarang.' });
        return;
      }
      res.json({
        ok: true,
        requestId: req.params.id,
        verifiedByUid: req.firestoreUser!.uid,
        verifiedRole: req.firestoreUser!.role,
      });
    }
  );

  app.post(
    '/api/borrow-transactions/:id/handover',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      STAFF_ROLES,
      'Akses ditolak: serah terima hanya boleh dicatat Petugas/Admin SARPRAS yang aktif.'
    ),
    (req: VerifiedRequest, res) => {
      if (!isValidFirestoreId(req.params.id)) {
        res.status(400).json({ ok: false, error: 'ID permohonan/transaksi tidak valid.' });
        return;
      }
      const body = req.body as {
        ticket?: { tokenPreview: string; expiresAt: string; revokedAt?: string; usedAt?: string };
        providedToken?: string;
        conditionBefore?: string;
        nowTimestamp?: string;
      };
      const qrCheck = verifyQrTicketToken(body.ticket, body.providedToken ?? '', body.nowTimestamp);
      if (!qrCheck.ok) {
        res.status(400).json(qrCheck);
        return;
      }
      if (!body.conditionBefore || body.conditionBefore.trim().length < 3) {
        res.status(400).json({ ok: false, error: 'Kondisi awal barang wajib dicatat minimal 3 karakter.' });
        return;
      }
      res.json({
        ok: true,
        id: req.params.id,
        verifiedByUid: req.firestoreUser!.uid,
        verifiedRole: req.firestoreUser!.role,
      });
    }
  );

  app.post(
    '/api/borrow-transactions/:id/return',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      STAFF_ROLES,
      'Akses ditolak: pengembalian hanya boleh dicatat Petugas/Admin SARPRAS.'
    ),
    (req: VerifiedRequest, res) => {
      if (!isValidFirestoreId(req.params.id)) {
        res.status(400).json({ ok: false, error: 'ID transaksi tidak valid.' });
        return;
      }
      const body = req.body as { conditionAfter?: string };
      if (!body.conditionAfter || body.conditionAfter.trim().length < 3) {
        res.status(400).json({ ok: false, error: 'Kondisi akhir barang wajib diisi minimal 3 karakter.' });
        return;
      }
      res.json({
        ok: true,
        id: req.params.id,
        verifiedByUid: req.firestoreUser!.uid,
        verifiedRole: req.firestoreUser!.role,
      });
    }
  );

  app.post(
    '/api/qr-tickets/:id/revoke',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: pencabutan tiket QR hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    (req: VerifiedRequest, res) => {
      if (!isValidFirestoreId(req.params.id)) {
        res.status(400).json({ ok: false, error: 'ID tiket QR tidak valid.' });
        return;
      }
      res.json({
        ok: true,
        ticketId: req.params.id,
        verifiedByUid: req.firestoreUser!.uid,
        verifiedRole: req.firestoreUser!.role,
      });
    }
  );

  // --- Stage 6: Room Availability, Bookings & Slot Lock RBAC Endpoints ---
  app.get('/api/rooms/availability', verifyToken, requireActiveUser, async (req: VerifiedRequest, res) => {
    const date = typeof req.query.date === 'string' ? req.query.date : '';
    const startTime = typeof req.query.startTime === 'string' ? req.query.startTime : undefined;
    const endTime = typeof req.query.endTime === 'string' ? req.query.endTime : undefined;
    const attendeeCount =
      typeof req.query.attendeeCount === 'string' ? Number(req.query.attendeeCount) : 1;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.status(400).json({ ok: false, error: 'Parameter tanggal wajib berformat YYYY-MM-DD.' });
      return;
    }
    if ((startTime && !/^\d{2}:\d{2}$/.test(startTime)) || (endTime && !/^\d{2}:\d{2}$/.test(endTime))) {
      res.status(400).json({ ok: false, error: 'Parameter jam mulai/selesai wajib berformat HH:mm.' });
      return;
    }

    const supabaseService = getSupabaseService();
    let roomsSource: Room[];
    let locksSource: RoomSlotLock[];
    if (supabaseService) {
      const liveCtx = await fetchLiveAiContextFromSupabase(supabaseService, req.firestoreUser!);
      roomsSource = liveCtx.rooms;
      locksSource = liveCtx.slotLocks;
    } else if (options?.aiTestContext) {
      roomsSource = options.aiTestContext.rooms ?? [];
      locksSource = options.aiTestContext.slotLocks ?? [];
    } else {
      res.status(503).json({
        ok: false,
        error: 'Database Supabase belum terkonfigurasi untuk pengecekan ketersediaan ruangan.',
      });
      return;
    }

    const summary = getRoomAvailabilitySummary(roomsSource, locksSource, date, {
      startTime,
      endTime,
      attendeeCount: Number.isInteger(attendeeCount) && attendeeCount > 0 ? attendeeCount : 1,
    });
    res.json({ ok: true, date, rooms: summary, verifiedByUid: req.firestoreUser!.uid });
  });

  app.post('/api/room-bookings', verifyToken, requireActiveUser, (req: VerifiedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const check = validateBookingPayload({
      roomId: typeof body.roomId === 'string' ? body.roomId : '',
      roomStatus: typeof body.roomStatus === 'string' ? body.roomStatus : 'TERSEDIA',
      roomCapacity: typeof body.roomCapacity === 'number' ? body.roomCapacity : 0,
      operatingHours: typeof body.operatingHours === 'string' ? body.operatingHours : undefined,
      date: typeof body.date === 'string' ? body.date : '',
      startTime: typeof body.startTime === 'string' ? body.startTime : '',
      endTime: typeof body.endTime === 'string' ? body.endTime : '',
      purpose: typeof body.purpose === 'string' ? body.purpose : '',
      attendeeCount: typeof body.attendeeCount === 'number' ? body.attendeeCount : 0,
    });
    if (!check.ok) {
      res.status(400).json(check);
      return;
    }
    res.status(201).json({
      ok: true,
      status: 'PENDING_REVIEW',
      requesterUid: req.firestoreUser!.uid,
      verifiedByUid: req.firestoreUser!.uid,
    });
  });

  app.post(
    '/api/room-bookings/:id/decision',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: persetujuan/penolakan booking hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    (req: VerifiedRequest, res) => {
      if (!isValidFirestoreId(req.params.id)) {
        res.status(400).json({ ok: false, error: 'ID booking tidak valid.' });
        return;
      }
      const body = req.body as { decision?: string; reason?: string };
      if (!body.decision || !['APPROVED', 'REJECTED'].includes(body.decision)) {
        res.status(400).json({ ok: false, error: 'Keputusan harus APPROVED atau REJECTED.' });
        return;
      }
      if (body.reason && isPromptInjectionAttempt(body.reason)) {
        res.status(400).json({ ok: false, error: 'Alasan keputusan mengandung instruksi terlarang.' });
        return;
      }
      res.json({
        ok: true,
        bookingId: req.params.id,
        verifiedByUid: req.firestoreUser!.uid,
        verifiedRole: req.firestoreUser!.role,
      });
    }
  );

  app.post(
    '/api/room-bookings/:id/reschedule',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: perubahan jadwal booking hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    (req: VerifiedRequest, res) => {
      if (!isValidFirestoreId(req.params.id)) {
        res.status(400).json({ ok: false, error: 'ID booking tidak valid.' });
        return;
      }
      const body = req.body as Record<string, unknown>;
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (reason.length < 5 || isPromptInjectionAttempt(reason)) {
        res.status(400).json({ ok: false, error: 'Alasan perubahan jadwal wajib minimal 5 karakter dan aman.' });
        return;
      }
      const check = validateBookingPayload({
        roomId: typeof body.roomId === 'string' ? body.roomId : '',
        roomStatus: typeof body.roomStatus === 'string' ? body.roomStatus : 'TERSEDIA',
        roomCapacity: typeof body.roomCapacity === 'number' ? body.roomCapacity : 0,
        operatingHours: typeof body.operatingHours === 'string' ? body.operatingHours : undefined,
        date: typeof body.date === 'string' ? body.date : '',
        startTime: typeof body.startTime === 'string' ? body.startTime : '',
        endTime: typeof body.endTime === 'string' ? body.endTime : '',
        purpose: typeof body.purpose === 'string' ? body.purpose : 'Perubahan jadwal resmi',
        attendeeCount: typeof body.attendeeCount === 'number' ? body.attendeeCount : 1,
      });
      if (!check.ok) {
        res.status(400).json(check);
        return;
      }
      res.json({
        ok: true,
        bookingId: req.params.id,
        verifiedByUid: req.firestoreUser!.uid,
        verifiedRole: req.firestoreUser!.role,
      });
    }
  );

  app.post(
    '/api/room-bookings/:id/cancel',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: pembatalan booking oleh admin hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    (req: VerifiedRequest, res) => {
      if (!isValidFirestoreId(req.params.id)) {
        res.status(400).json({ ok: false, error: 'ID booking tidak valid.' });
        return;
      }
      const body = req.body as { reason?: string };
      if (!body.reason || body.reason.trim().length < 5) {
        res.status(400).json({ ok: false, error: 'Alasan pembatalan wajib diisi minimal 5 karakter.' });
        return;
      }
      res.json({
        ok: true,
        bookingId: req.params.id,
        verifiedByUid: req.firestoreUser!.uid,
        verifiedRole: req.firestoreUser!.role,
      });
    }
  );

  // --- Stage 6: Damage Report RBAC & Attachment Endpoints ---
  app.post('/api/damage-reports', verifyToken, requireActiveUser, (req: VerifiedRequest, res) => {
    const body = req.body as {
      assetOrLocation?: string;
      description?: string;
      urgency?: string;
      photoName?: string;
      photoSizeBytes?: number;
    };
    const check = validateDamageReportPayload(body);
    if (!check.ok) {
      res.status(400).json(check);
      return;
    }
    res.status(201).json({
      ok: true,
      status: 'OPEN',
      reporterUid: req.firestoreUser!.uid,
      verifiedByUid: req.firestoreUser!.uid,
    });
  });

  app.post(
    '/api/damage-reports/:id/assign',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: penugasan petugas hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    (req: VerifiedRequest, res) => {
      if (!isValidFirestoreId(req.params.id)) {
        res.status(400).json({ ok: false, error: 'ID tiket kerusakan tidak valid.' });
        return;
      }
      const body = req.body as { staffUid?: string };
      if (!body.staffUid || !isValidFirestoreId(body.staffUid)) {
        res.status(400).json({ ok: false, error: 'ID petugas tidak valid.' });
        return;
      }
      res.json({
        ok: true,
        reportId: req.params.id,
        verifiedByUid: req.firestoreUser!.uid,
        verifiedRole: req.firestoreUser!.role,
      });
    }
  );

  app.post(
    '/api/damage-reports/:id/progress',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      STAFF_ROLES,
      'Akses ditolak: pembaruan progres perbaikan hanya untuk Petugas/Admin SARPRAS.'
    ),
    (req: VerifiedRequest, res) => {
      if (!isValidFirestoreId(req.params.id)) {
        res.status(400).json({ ok: false, error: 'ID tiket kerusakan tidak valid.' });
        return;
      }
      const body = req.body as {
        nextStatus?: string;
        note?: string;
        repairProofName?: string;
        repairProofSizeBytes?: number;
      };
      if (!body.nextStatus || !['IN_PROGRESS', 'VERIFICATION'].includes(body.nextStatus)) {
        res.status(400).json({ ok: false, error: 'Status progres petugas hanya boleh IN_PROGRESS atau VERIFICATION.' });
        return;
      }
      if (!body.note || body.note.trim().length < 5 || isPromptInjectionAttempt(body.note)) {
        res.status(400).json({ ok: false, error: 'Catatan progres minimal 5 karakter dan harus valid.' });
        return;
      }
      if (body.repairProofName && typeof body.repairProofSizeBytes === 'number') {
        const fileCheck = validateAttachmentMeta(body.repairProofName, body.repairProofSizeBytes);
        if (!fileCheck.ok) {
          res.status(400).json(fileCheck);
          return;
        }
      }
      res.json({
        ok: true,
        reportId: req.params.id,
        verifiedByUid: req.firestoreUser!.uid,
        verifiedRole: req.firestoreUser!.role,
      });
    }
  );

  app.post(
    '/api/damage-reports/:id/verify-close',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: penutupan tiket setelah verifikasi hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    (req: VerifiedRequest, res) => {
      if (!isValidFirestoreId(req.params.id)) {
        res.status(400).json({ ok: false, error: 'ID tiket kerusakan tidak valid.' });
        return;
      }
      const body = req.body as { decision?: string; note?: string };
      if (!body.decision || !['CLOSE', 'REWORK'].includes(body.decision)) {
        res.status(400).json({ ok: false, error: 'Keputusan verifikasi harus CLOSE atau REWORK.' });
        return;
      }
      res.json({
        ok: true,
        reportId: req.params.id,
        verifiedByUid: req.firestoreUser!.uid,
        verifiedRole: req.firestoreUser!.role,
      });
    }
  );

  // --- Stage 7 & Tahap 4: Server-Side Multi-Provider AI, Capability Matrix, RAG & Usage Control ---
  app.get('/api/ai/providers', (_req, res) => {
    res.json({
      ok: true,
      activeConfig: getActiveAiConfig(),
      providers: getAiProvidersCatalog(),
    });
  });

  app.post(
    '/api/ai/provider',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      STAFF_ROLES,
      'Akses ditolak: pengaturan engine AI server hanya untuk Petugas/Admin/Super Admin.'
    ),
    async (req: VerifiedRequest, res) => {
      const body = req.body as {
        providerId?: unknown;
        modelId?: unknown;
        responseStyle?: unknown;
        fallbackProviderId?: unknown;
        fallbackModelId?: unknown;
        fallbackEnabled?: unknown;
        temperature?: unknown;
        maxTokens?: unknown;
        timeoutMs?: unknown;
        maxRetries?: unknown;
        dailyTokenBudget?: unknown;
        monthlyBudgetUsd?: unknown;
      };
      const updated = setActiveAiConfig({
        providerId: body.providerId,
        modelId: body.modelId,
        responseStyle: body.responseStyle,
        fallbackProviderId: body.fallbackProviderId,
        fallbackModelId: body.fallbackModelId,
        fallbackEnabled: body.fallbackEnabled,
        temperature: body.temperature,
        maxTokens: body.maxTokens,
        timeoutMs: body.timeoutMs,
        maxRetries: body.maxRetries,
        dailyTokenBudget: body.dailyTokenBudget,
        monthlyBudgetUsd: body.monthlyBudgetUsd,
      });
      if (!updated.ok || !updated.config) {
        res.status(updated.statusCode).json({ ok: false, error: updated.error });
        return;
      }

      const supabaseService = getSupabaseService();
      if (supabaseService) {
        await persistAiConfigToSupabase(supabaseService, updated.config, req.firestoreUser!.uid);
      }

      res.json({
        ok: true,
        activeConfig: updated.config,
        providers: getAiProvidersCatalog(),
        persistedToSupabase: Boolean(supabaseService),
        verifiedByUid: req.firestoreUser!.uid,
      });
    }
  );

  app.post(
    '/api/ai/test-connection',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      STAFF_ROLES,
      'Akses ditolak: uji koneksi provider AI hanya untuk Petugas/Admin/Super Admin.'
    ),
    async (req: VerifiedRequest, res) => {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        providerId?: unknown;
        modelId?: unknown;
        timeoutMs?: unknown;
      };
      const active = getActiveAiConfig();
      const providerId: AiProviderId = isValidAiProviderId(body.providerId)
        ? body.providerId
        : active.providerId;
      const modelId = isValidModelIdString(body.modelId) ? body.modelId.trim() : undefined;
      const timeoutMs =
        typeof body.timeoutMs === 'number' && Number.isFinite(body.timeoutMs)
          ? body.timeoutMs
          : active.timeoutMs ?? 8000;

      const testRes = await testAiProviderConnection({
        providerId,
        modelId,
        timeoutMs,
        fetchImpl: options?.aiFetchImpl,
      });

      await recordAiUsageLog(getSupabaseService(), {
        userUid: req.firestoreUser!.uid,
        providerId: testRes.providerId,
        modelId: testRes.modelId,
        fallbackUsed: false,
        operation: 'test_connection',
        status: testRes.ok
          ? 'SUCCESS'
          : testRes.errorCode === 'AUTH_ERROR'
            ? 'AUTH_ERROR'
            : testRes.errorCode === 'RATE_LIMITED'
              ? 'RATE_LIMITED'
              : 'FAILED',
        errorCode: testRes.errorCode,
        latencyMs: testRes.latencyMs,
        promptTokens: 8,
        completionTokens: testRes.ok ? 2 : 0,
        totalTokens: testRes.ok ? 10 : 8,
        estimatedCostUsd: 0,
      });

      res.status(testRes.statusCode).json({
        ...testRes,
        verifiedByUid: req.firestoreUser!.uid,
      });
    }
  );

  app.post('/api/ai/assistant', verifyToken, requireActiveUser, async (req: VerifiedRequest, res) => {
    const body = req.body as {
      message?: string;
      channel?: ChannelSource;
      simulateFailure?: boolean;
      providerId?: unknown;
      modelId?: unknown;
      responseStyle?: unknown;
    };

    if (typeof body.message !== 'string' || !body.message.trim()) {
      res.status(400).json({ ok: false, error: 'Pesan pengguna wajib diisi.' });
      return;
    }
    const channel: ChannelSource =
      body.channel === 'WHATSAPP' || body.channel === 'TELEGRAM' || body.channel === 'DASHBOARD_FALLBACK'
        ? body.channel
        : 'DASHBOARD_FALLBACK';

    const providerId: AiProviderId | undefined = isValidAiProviderId(body.providerId)
      ? body.providerId
      : undefined;
    const modelId: string | undefined = isValidModelIdString(body.modelId)
      ? body.modelId.trim()
      : undefined;
    const responseStyle: AiResponseStyle | undefined = isValidAiResponseStyle(body.responseStyle)
      ? body.responseStyle
      : undefined;

    const verifiedActor = req.firestoreUser!;
    const actorUser = {
      uid: verifiedActor.uid,
      name: verifiedActor.name,
      campusId: verifiedActor.campusId,
      campusIdType: verifiedActor.campusIdType,
      unit: verifiedActor.unit,
      role: verifiedActor.role,
      accountStatus: verifiedActor.accountStatus,
      whatsappLinked: Boolean(verifiedActor.whatsappLinked),
      telegramLinked: Boolean(verifiedActor.telegramLinked),
    } as const;

    const supabaseService = getSupabaseService();
    let liveAssets: Asset[];
    let liveRooms: Room[];
    let liveSlotLocks: RoomSlotLock[];
    let liveBorrowRequests: BorrowRequest[];

    if (supabaseService) {
      const liveCtx = await fetchLiveAiContextFromSupabase(supabaseService, verifiedActor);
      liveAssets = liveCtx.assets;
      liveRooms = liveCtx.rooms;
      liveSlotLocks = liveCtx.slotLocks;
      liveBorrowRequests = liveCtx.borrowRequests;
    } else if (options?.aiTestContext) {
      liveAssets = options.aiTestContext.assets ?? [];
      liveRooms = options.aiTestContext.rooms ?? [];
      liveSlotLocks = options.aiTestContext.slotLocks ?? [];
      liveBorrowRequests = options.aiTestContext.borrowRequests ?? [];
    } else if (options?.verifyIdTokenFn || options?.resolveUserProfileFn) {
      // Isolated auth-guard test without database client: never inject INITIAL_* mock data
      liveAssets = [];
      liveRooms = [];
      liveSlotLocks = [];
      liveBorrowRequests = [];
    } else {
      res.status(503).json({
        ok: false,
        error: 'Database Supabase belum terkonfigurasi untuk konteks data aktual AI.',
      });
      return;
    }

    const result = await runGeminiWhitelistAssistant(
      body.message,
      {
        actorUser,
        channel,
        assets: liveAssets,
        rooms: liveRooms,
        slotLocks: liveSlotLocks,
        borrowRequests: liveBorrowRequests,
      },
      {
        simulateFailure: Boolean(body.simulateFailure),
        providerId,
        modelId,
        responseStyle,
        supabaseService,
        ragDocs: options?.aiTestContext?.ragDocs,
        fetchImpl: options?.aiFetchImpl,
      }
    );

    res.status(result.statusCode).json({
      ...result,
      verifiedByUid: verifiedActor.uid,
      verifiedRole: verifiedActor.role,
    });
  });

  app.post(
    '/api/ai/summarize-request',
    verifyToken,
    requireActiveUser,
    requireFirestoreRoles(
      STAFF_ROLES,
      'Akses ditolak: ringkasan permohonan hanya tersedia untuk Petugas/Admin/Super Admin.'
    ),
    async (req: VerifiedRequest, res) => {
      const body = req.body as {
        requestNo?: string;
        items?: { assetName: string; qty: number }[];
        startAt?: string;
        dueAt?: string;
        purpose?: string;
        usageLocation?: string;
        requesterUnit?: string;
        status?: string;
        providerId?: unknown;
        modelId?: unknown;
      };

      if (!body.requestNo || !Array.isArray(body.items) || body.items.length === 0) {
        res.status(400).json({ ok: false, error: 'Data permohonan tidak lengkap untuk diringkas.' });
        return;
      }

      const result = await summarizeBorrowRequestWithGemini(
        {
          requestNo: String(body.requestNo),
          items: body.items.slice(0, 10).map((i) => ({
            assetName: String(i.assetName ?? ''),
            qty: Number(i.qty ?? 1),
          })),
          startAt: String(body.startAt ?? ''),
          dueAt: String(body.dueAt ?? ''),
          purpose: String(body.purpose ?? ''),
          usageLocation: String(body.usageLocation ?? ''),
          requesterUnit: String(body.requesterUnit ?? ''),
          status: String(body.status ?? 'PENDING_REVIEW'),
        },
        {
          providerId: isValidAiProviderId(body.providerId) ? body.providerId : undefined,
          modelId: isValidModelIdString(body.modelId) ? body.modelId.trim() : undefined,
          supabaseService: getSupabaseService(),
          actorUid: req.firestoreUser!.uid,
        }
      );

      res.status(result.statusCode).json({
        ...result,
        verifiedByUid: req.firestoreUser!.uid,
      });
    }
  );

  app.get('/api/ai/knowledge', verifyToken, requireActiveUser, async (req: VerifiedRequest, res) => {
    const includeAll = req.query.includeAll === 'true';
    const docs = await listKnowledgeDocuments(getSupabaseService(), req.firestoreUser!.role, {
      includeUnpublishedForAdmin: includeAll,
      fallbackDocs: options?.aiTestContext?.ragDocs,
    });
    res.json({
      ok: true,
      documents: docs,
      verifiedByUid: req.firestoreUser!.uid,
      verifiedRole: req.firestoreUser!.role,
    });
  });

  app.post(
    '/api/ai/knowledge',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: pengelolaan dokumen SOP/RAG hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    async (req: VerifiedRequest, res) => {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        id?: string;
        title?: string;
        category?: KnowledgeDocumentCategory;
        content?: string;
        publicationStatus?: KnowledgePublicationStatus;
        effectiveDate?: string;
        version?: number;
        allowedRoles?: UserRole[];
        sourceRef?: string;
        formatHint?: string;
        isActive?: boolean;
      };
      const outcome = await upsertKnowledgeDocument(getSupabaseService(), req.firestoreUser!, {
        id: typeof body.id === 'string' ? body.id : undefined,
        title: typeof body.title === 'string' ? body.title : '',
        category: body.category ?? 'SOP',
        content: typeof body.content === 'string' ? body.content : '',
        publicationStatus: body.publicationStatus,
        effectiveDate: typeof body.effectiveDate === 'string' ? body.effectiveDate : undefined,
        version: typeof body.version === 'number' ? body.version : undefined,
        allowedRoles: Array.isArray(body.allowedRoles) ? body.allowedRoles : undefined,
        sourceRef: typeof body.sourceRef === 'string' ? body.sourceRef : undefined,
        formatHint: typeof body.formatHint === 'string' ? body.formatHint : undefined,
        isActive: typeof body.isActive === 'boolean' ? body.isActive : undefined,
      });
      res.status(outcome.statusCode).json({
        ...outcome,
        verifiedByUid: req.firestoreUser!.uid,
      });
    }
  );

  app.get('/api/ai/conversations', verifyToken, requireActiveUser, async (req: VerifiedRequest, res) => {
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
    const outcome = await listUserAiConversations(
      getSupabaseService(),
      req.firestoreUser!,
      Number.isFinite(limit) ? limit : 50
    );
    res.status(outcome.statusCode).json(outcome);
  });

  app.get('/api/ai/conversations/export', verifyToken, requireActiveUser, async (req: VerifiedRequest, res) => {
    const outcome = await listUserAiConversations(getSupabaseService(), req.firestoreUser!, 200);
    if (!outcome.ok) {
      res.status(outcome.statusCode).json(outcome);
      return;
    }
    res.json({
      ok: true,
      exportedAt: new Date().toISOString(),
      ownerUid: req.firestoreUser!.uid,
      count: outcome.conversations.length,
      conversations: outcome.conversations,
    });
  });

  app.delete(
    '/api/ai/conversations/:id',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      if (!isValidFirestoreId(req.params.id)) {
        res.status(400).json({ ok: false, error: 'ID percakapan AI tidak valid.' });
        return;
      }
      const outcome = await deleteUserAiConversation(
        getSupabaseService(),
        req.firestoreUser!,
        req.params.id
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ai/feedback',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        conversationId?: string;
        rating?: number;
        feedbackText?: string;
      };
      if (!body.conversationId || !isValidFirestoreId(body.conversationId)) {
        res.status(400).json({ ok: false, error: 'ID percakapan wajib valid.' });
        return;
      }
      const outcome = await submitAiFeedback(getSupabaseService(), req.firestoreUser!, {
        conversationId: body.conversationId,
        rating: Number(body.rating),
        feedbackText: typeof body.feedbackText === 'string' ? body.feedbackText : undefined,
      });
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.get('/api/ai/usage', verifyToken, requireActiveUser, async (req: VerifiedRequest, res) => {
    const outcome = await getAiUsageSummary(getSupabaseService(), req.firestoreUser!);
    res.status(outcome.statusCode).json(outcome);
  });

  // --- Stage 8 / Tahap 5: Telegram & WhatsApp Webhooks, Replay Guard, OTP Linking & Notifications ---
  app.post('/api/webhooks/telegram', async (req: VerifiedRequest, res) => {
    const headerSecret = req.header('x-telegram-bot-api-secret-token');
    const secCheck = verifyTelegramWebhookSecret(headerSecret, options?.telegramWebhookSecret);
    if (!secCheck.ok) {
      res.status(secCheck.statusCode).json({ ok: false, error: secCheck.error });
      return;
    }

    const parsed = parseTelegramWebhookUpdate(req.body);
    if (!parsed.ok) {
      res.status(400).json({ ok: false, error: parsed.error });
      return;
    }
    if (parsed.ignored) {
      res.json({ ok: true, ignored: true, reason: parsed.reason });
      return;
    }

    const tsCheck = validateWebhookReplayTimestamp(
      parsed.message.messageTimestampMs,
      req.header('x-webhook-timestamp'),
      options?.webhookMaxTimestampAgeMs
    );
    if (!tsCheck.ok) {
      res.status(tsCheck.statusCode).json({ ok: false, error: tsCheck.error });
      return;
    }

    const supabaseService = getSupabaseService();
    if (
      supabaseService &&
      !webhookState.processedEventIds.has(parsed.message.eventKey) &&
      (await isWebhookEventProcessedInSupabase(supabaseService, parsed.message.eventKey))
    ) {
      webhookState.processedEventIds.set(parsed.message.eventKey, Date.now());
      res.status(200).json({
        ok: true,
        statusCode: 200,
        duplicate: true,
        reply: 'Event duplikat diabaikan (idempotent persisten).',
        toolsUsed: ['idempotency_dedup'],
        delivered: false,
        deliveryReason: 'Event sudah tercatat diproses di Supabase.',
      });
      return;
    }

    let liveDeps: {
      assets?: Asset[];
      rooms?: Room[];
      slotLocks?: RoomSlotLock[];
      borrowRequests?: BorrowRequest[];
    } = options?.aiTestContext ?? {};
    if (supabaseService) {
      const dummyOperator: CampusUser = {
        uid: 'system-webhook',
        campusId: 'SYSTEM',
        campusIdType: 'NIY',
        name: 'Webhook Dispatcher',
        email: 'system@unikhams.internal',
        unit: 'SARPRAS',
        role: 'ADMIN_SARPRAS',
        accountStatus: 'ACTIVE',
        whatsappLinked: false,
        telegramLinked: false,
      };
      liveDeps = await fetchLiveAiContextFromSupabase(supabaseService, dummyOperator);
    }

    const outcome = await processNormalizedWebhookMessage(webhookState, parsed.message, {
      ...liveDeps,
      deliverOutbound: Boolean(process.env.TELEGRAM_BOT_TOKEN),
      fetchImpl: options?.outboundFetchImpl,
      maxTimestampAgeMs: options?.webhookMaxTimestampAgeMs,
    });
    if (supabaseService) {
      await persistWebhookStateToSupabase(supabaseService, webhookState);
    }
    res.status(outcome.statusCode).json(outcome);
  });

  app.get('/api/webhooks/whatsapp', (req, res) => {
    const challengeRes = verifyWhatsAppChallenge(
      {
        mode: typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : undefined,
        verifyToken:
          typeof req.query['hub.verify_token'] === 'string'
            ? req.query['hub.verify_token']
            : undefined,
        challenge:
          typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : undefined,
      },
      options?.whatsappVerifyToken
    );
    if (!challengeRes.ok) {
      res.status(challengeRes.statusCode).json({ ok: false, error: challengeRes.error });
      return;
    }
    res.status(200).type('text/plain').send(challengeRes.challenge);
  });

  app.post('/api/webhooks/whatsapp', async (req: VerifiedRequest, res) => {
    const sigHeader = req.header('x-hub-signature-256');
    const sigCheck = verifyWhatsAppHmacSignature(
      req.rawBody,
      sigHeader,
      options?.whatsappAppSecret
    );
    if (!sigCheck.ok) {
      res.status(sigCheck.statusCode).json({ ok: false, error: sigCheck.error });
      return;
    }

    const parsed = parseWhatsAppWebhookPayload(req.body);
    if (!parsed.ok) {
      res.status(400).json({ ok: false, error: parsed.error });
      return;
    }
    if (parsed.ignored) {
      res.json({ ok: true, ignored: true, reason: parsed.reason });
      return;
    }

    const tsCheck = validateWebhookReplayTimestamp(
      parsed.message.messageTimestampMs,
      req.header('x-webhook-timestamp'),
      options?.webhookMaxTimestampAgeMs
    );
    if (!tsCheck.ok) {
      res.status(tsCheck.statusCode).json({ ok: false, error: tsCheck.error });
      return;
    }

    const supabaseService = getSupabaseService();
    if (
      supabaseService &&
      !webhookState.processedEventIds.has(parsed.message.eventKey) &&
      (await isWebhookEventProcessedInSupabase(supabaseService, parsed.message.eventKey))
    ) {
      webhookState.processedEventIds.set(parsed.message.eventKey, Date.now());
      res.status(200).json({
        ok: true,
        statusCode: 200,
        duplicate: true,
        reply: 'Event duplikat diabaikan (idempotent persisten).',
        toolsUsed: ['idempotency_dedup'],
        delivered: false,
        deliveryReason: 'Event sudah tercatat diproses di Supabase.',
      });
      return;
    }

    let liveDeps: {
      assets?: Asset[];
      rooms?: Room[];
      slotLocks?: RoomSlotLock[];
      borrowRequests?: BorrowRequest[];
    } = options?.aiTestContext ?? {};
    if (supabaseService) {
      const dummyOperator: CampusUser = {
        uid: 'system-webhook',
        campusId: 'SYSTEM',
        campusIdType: 'NIY',
        name: 'Webhook Dispatcher',
        email: 'system@unikhams.internal',
        unit: 'SARPRAS',
        role: 'ADMIN_SARPRAS',
        accountStatus: 'ACTIVE',
        whatsappLinked: false,
        telegramLinked: false,
      };
      liveDeps = await fetchLiveAiContextFromSupabase(supabaseService, dummyOperator);
    }

    const outcome = await processNormalizedWebhookMessage(webhookState, parsed.message, {
      ...liveDeps,
      deliverOutbound: Boolean(
        process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID
      ),
      fetchImpl: options?.outboundFetchImpl,
      maxTimestampAgeMs: options?.webhookMaxTimestampAgeMs,
    });
    if (supabaseService) {
      await persistWebhookStateToSupabase(supabaseService, webhookState);
    }
    res.status(outcome.statusCode).json(outcome);
  });

  app.post('/api/channels/link-challenge', verifyToken, requireActiveUser, rejectAiTriggeredAction, async (req: VerifiedRequest, res) => {
    const body = req.body as {
      channel?: 'WHATSAPP' | 'TELEGRAM';
      targetUid?: string;
      targetUser?: { uid?: string };
    };
    if (body.channel !== 'WHATSAPP' && body.channel !== 'TELEGRAM') {
      res.status(400).json({ ok: false, error: 'Kanal wajib WHATSAPP atau TELEGRAM.' });
      return;
    }

    const candidateTargetUid =
      typeof body.targetUid === 'string' && body.targetUid.trim()
        ? body.targetUid.trim()
        : typeof body.targetUser?.uid === 'string' && body.targetUser.uid.trim()
          ? body.targetUser.uid.trim()
          : req.firestoreUser!.uid;

    if (!isValidFirestoreId(candidateTargetUid)) {
      res.status(400).json({ ok: false, error: 'UID target pengguna tidak valid.' });
      return;
    }

    let targetUserRecord: CampusUser = req.firestoreUser!;
    if (candidateTargetUid !== req.firestoreUser!.uid) {
      if (!hasAllowedRole(req.firestoreUser!.role, ADMIN_ROLES)) {
        res.status(403).json({
          ok: false,
          error: 'Akses ditolak: membuat OTP untuk akun lain hanya diizinkan bagi Admin SARPRAS.',
        });
        return;
      }

      if (req.campusSessionUser) {
        const campusTarget = campusAuthEngine.getUserByUid(candidateTargetUid);
        if (!campusTarget) {
          res.status(403).json({
            ok: false,
            error: 'Profil akun target belum terdaftar di direktori kampus.',
          });
          return;
        }
        if (!isActiveAccountStatus(campusTarget.accountStatus)) {
          res.status(403).json({
            ok: false,
            error: 'Akses ditolak: OTP kanal hanya dapat dibuat untuk akun target berstatus ACTIVE.',
          });
          return;
        }
        targetUserRecord = campusTarget;
      } else {
        const resolvedTarget = await resolveProfile({
          uid: candidateTargetUid,
          rawIdToken: req.rawIdToken!,
          authUser: req.authUser!,
          allowBootstrapFallback: false,
        });

        if (!resolvedTarget.ok) {
          res.status(resolvedTarget.statusCode).json({
            ok: false,
            error: resolvedTarget.error,
          });
          return;
        }

        if (!isActiveAccountStatus(resolvedTarget.profile.accountStatus)) {
          res.status(403).json({
            ok: false,
            error: 'Akses ditolak: OTP kanal hanya dapat dibuat untuk akun target berstatus ACTIVE di Firestore.',
          });
          return;
        }

        targetUserRecord = resolvedTarget.profile;
      }
    }

    const challenge = createOtpChallenge(webhookState, {
      user: targetUserRecord,
      channel: body.channel,
    });
    const supabaseService = getSupabaseService();
    if (supabaseService) {
      await persistWebhookStateToSupabase(supabaseService, webhookState);
    }

    res.json({
      ok: true,
      channel: body.channel,
      uid: targetUserRecord.uid,
      otpCode: challenge.otpCode,
      expiresAtIso: challenge.expiresAtIso,
      instruction: `Kirim "/verifikasi ${challenge.otpCode}" ke bot ${body.channel} dalam 10 menit.`,
    });
  });

  app.post('/api/channels/verify-otp', verifyToken, requireActiveUser, async (req: VerifiedRequest, res) => {
    const body = req.body as {
      channel?: 'WHATSAPP' | 'TELEGRAM';
      otpCode?: string;
      externalSenderHint?: string;
      identityHint?: string;
    };
    if (body.channel !== 'WHATSAPP' && body.channel !== 'TELEGRAM') {
      res.status(400).json({ ok: false, error: 'Kanal wajib WHATSAPP atau TELEGRAM.' });
      return;
    }
    if (typeof body.otpCode !== 'string' || !/^\d{6}$/.test(body.otpCode.trim())) {
      res.status(400).json({ ok: false, error: 'Kode OTP harus 6 digit angka.' });
      return;
    }

    const callerIsAdmin = hasAllowedRole(req.firestoreUser!.role, ADMIN_ROLES);
    const rawSender =
      callerIsAdmin &&
      typeof body.externalSenderHint === 'string' &&
      body.externalSenderHint.trim().length >= 4
        ? body.externalSenderHint.trim()
        : `sim_${req.firestoreUser!.uid}`;

    const result = verifyOtpAndLinkChannel(webhookState, {
      channel: body.channel,
      externalId: rawSender,
      otpCode: body.otpCode.trim(),
      identityHint: typeof body.identityHint === 'string' ? body.identityHint.trim() : undefined,
      expectedUid: callerIsAdmin ? undefined : req.firestoreUser!.uid,
      verifiedByUid: req.firestoreUser!.uid,
    });

    const supabaseService = getSupabaseService();
    if (!result.ok) {
      if (supabaseService) {
        await persistWebhookStateToSupabase(supabaseService, webhookState);
      }
      res.status(result.statusCode ?? 400).json({
        ok: false,
        lockedOut: Boolean(result.lockedOut),
        error: result.message,
      });
      return;
    }

    if (result.linkedUser) {
      const target = campusAuthEngine.getUserByUid(result.linkedUser.uid);
      if (target) {
        if (body.channel === 'WHATSAPP') target.whatsappLinked = true;
        else target.telegramLinked = true;
        await syncCampusEngineToSupabase();
      }
    }
    if (supabaseService) {
      await persistWebhookStateToSupabase(supabaseService, webhookState);
    }

    res.json({
      ok: true,
      message: result.message,
      channel: body.channel,
      maskedSender: maskExternalSender(rawSender),
      externalIdHash: hashExternalChannelId(body.channel, rawSender, webhookState.hashSalt),
      linkedUid: result.linkedUser?.uid,
    });
  });

  app.post(
    '/api/notifications/dispatch',
    verifyToken,
    requireActiveUser,
    requireFirestoreRoles(
      STAFF_ROLES,
      'Akses ditolak: pengiriman notifikasi hanya untuk Petugas/Admin SARPRAS.'
    ),
    async (req: VerifiedRequest, res) => {
      const body = req.body as {
        channel?: 'WHATSAPP' | 'TELEGRAM';
        recipientUid?: string;
        eventType?: 'BORROW_DECISION' | 'QR_ISSUED' | 'BOOKING_DECISION' | 'DAMAGE_UPDATE';
        summary?: string;
        idempotencyKey?: string;
        qrTicketId?: string;
        qrToken?: string;
        qrExpiresAt?: string;
        requestNo?: string;
        letterNo?: string;
        maxAttempts?: number;
        externalRecipientId?: string;
        chatId?: string;
        to?: string;
      };

      if (
        typeof body.externalRecipientId === 'string' ||
        typeof body.chatId === 'string' ||
        typeof body.to === 'string'
      ) {
        res.status(400).json({
          ok: false,
          error:
            'Penerima eksternal tidak boleh dikirim dari browser; backend hanya memakai channel link terverifikasi di database.',
        });
        return;
      }

      if (body.channel !== 'WHATSAPP' && body.channel !== 'TELEGRAM') {
        res.status(400).json({ ok: false, error: 'Kanal notifikasi wajib WHATSAPP atau TELEGRAM.' });
        return;
      }
      if (!body.recipientUid || !isValidFirestoreId(body.recipientUid)) {
        res.status(400).json({ ok: false, error: 'UID penerima tidak valid.' });
        return;
      }

      let finalSummary = typeof body.summary === 'string' ? body.summary.trim() : '';
      if (body.eventType === 'QR_ISSUED' && typeof body.qrToken === 'string') {
        const safeQr = buildSafeQrNotificationSummary({
          requestNo: typeof body.requestNo === 'string' && body.requestNo.trim() ? body.requestNo.trim() : 'PEMINJAMAN',
          ticketId: typeof body.qrTicketId === 'string' && body.qrTicketId.trim() ? body.qrTicketId.trim() : 'TKT-QR',
          qrToken: body.qrToken,
          expiresAt: typeof body.qrExpiresAt === 'string' && body.qrExpiresAt.trim() ? body.qrExpiresAt.trim() : '24 jam',
          letterNo: typeof body.letterNo === 'string' ? body.letterNo.trim() : undefined,
        });
        if (!safeQr.ok) {
          res.status(400).json({ ok: false, error: safeQr.error });
          return;
        }
        if (!finalSummary) finalSummary = safeQr.text;
      }

      if (finalSummary.length < 5 || finalSummary.length > 500 || isPromptInjectionAttempt(finalSummary)) {
        res.status(400).json({ ok: false, error: 'Isi notifikasi wajib 5–500 karakter dan valid.' });
        return;
      }

      // Sync verified link from Supabase if not yet in memory cache
      const supabaseService = getSupabaseService();
      let resolved = resolveVerifiedChannelRecipient(webhookState, body.recipientUid, body.channel);
      if ((!resolved.linked || !resolved.externalRecipientId) && supabaseService) {
        const dbLink = await isChannelLinkedForUidInSupabase(
          supabaseService,
          body.recipientUid,
          body.channel
        );
        if (dbLink.linked && dbLink.externalIdHash) {
          webhookState.channelLinks.set(`${body.channel}:${dbLink.externalIdHash}`, {
            channel: body.channel,
            externalIdHash: dbLink.externalIdHash,
            externalIdEnc: dbLink.externalIdEnc,
            maskedSender: dbLink.maskedSender || '****',
            uid: body.recipientUid,
            linkedAt: new Date().toISOString(),
            isActive: true,
          });
          resolved = resolveVerifiedChannelRecipient(webhookState, body.recipientUid, body.channel);
        }
      }

      const maskedRecipient = resolved.maskedSender || `uid_${body.recipientUid.slice(0, 6)}***`;

      const enqueued = enqueueOutboundNotification(webhookState, {
        channel: body.channel,
        recipientUid: body.recipientUid,
        maskedRecipient,
        eventType: body.eventType ?? 'BORROW_DECISION',
        payloadText: finalSummary,
        idempotencyKey: body.idempotencyKey,
        qrTicketId: body.qrTicketId,
        maxAttempts:
          typeof body.maxAttempts === 'number' && Number.isInteger(body.maxAttempts)
            ? body.maxAttempts
            : undefined,
        correlationId: req.correlationId,
      });

      if (enqueued.duplicate) {
        res.json({
          ok: true,
          duplicate: true,
          message: 'Notifikasi duplikat diabaikan (idempotent).',
          outboxJob: enqueued.job,
        });
        return;
      }

      await processNotificationOutboxQueue(webhookState, {
        jobIds: [enqueued.job.id],
        backoffBaseMs: options?.outboundBackoffBaseMs,
        fetchImpl: options?.outboundFetchImpl,
      });

      if (supabaseService) {
        await persistWebhookStateToSupabase(supabaseService, webhookState);
      }

      const latestNotif =
        webhookState.outboundNotifications.find((n) => n.outboxId === enqueued.job.id) ??
        recordOutboundNotification(webhookState, {
          outboxId: enqueued.job.id,
          channel: body.channel,
          recipientUid: body.recipientUid,
          maskedRecipient,
          eventType: body.eventType ?? 'BORROW_DECISION',
          summary: finalSummary.slice(0, 140),
          delivered: enqueued.job.status === 'DELIVERED',
          deliveryReason: enqueued.job.lastError ?? 'Dalam antrean outbox.',
          status: enqueued.job.status === 'DELIVERED' ? 'SENT' : 'QUEUED',
          attemptCount: enqueued.job.attemptCount,
          correlationId: req.correlationId,
        });

      res.json({
        ok: true,
        notification: latestNotif,
        outboxJob: enqueued.job,
        verifiedByUid: req.firestoreUser!.uid,
      });
    }
  );

  app.get(
    '/api/notifications/outbox',
    verifyToken,
    requireActiveUser,
    requireFirestoreRoles(
      STAFF_ROLES,
      'Akses ditolak: antrean outbox notifikasi hanya untuk Petugas/Admin SARPRAS.'
    ),
    (_req: VerifiedRequest, res) => {
      const jobs = Array.from(webhookState.notificationOutbox.values()).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      );
      res.json({
        ok: true,
        counts: {
          queued: jobs.filter((j) => j.status === 'QUEUED').length,
          retryWait: jobs.filter((j) => j.status === 'RETRY_WAIT').length,
          delivered: jobs.filter((j) => j.status === 'DELIVERED').length,
          deadLetter: jobs.filter((j) => j.status === 'DEAD_LETTER').length,
        },
        jobs: jobs.slice(0, 100),
      });
    }
  );

  app.post(
    '/api/notifications/outbox/retry',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      STAFF_ROLES,
      'Akses ditolak: pemrosesan retry outbox hanya untuk Petugas/Admin SARPRAS.'
    ),
    async (req: VerifiedRequest, res) => {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        jobId?: string;
        forceNow?: boolean;
      };
      if (typeof body.jobId === 'string' && body.jobId.trim()) {
        const requeued = retryOutboxJobNow(webhookState, body.jobId.trim());
        if (!requeued.ok) {
          res.status(400).json({ ok: false, error: requeued.error });
          return;
        }
      } else if (body.forceNow === true) {
        const now = Date.now();
        for (const job of webhookState.notificationOutbox.values()) {
          if (job.status === 'RETRY_WAIT') {
            job.nextRetryAtMs = now;
          }
        }
      }

      const workerResult = await processNotificationOutboxQueue(webhookState, {
        jobIds: typeof body.jobId === 'string' && body.jobId.trim() ? [body.jobId.trim()] : undefined,
        backoffBaseMs: options?.outboundBackoffBaseMs,
        fetchImpl: options?.outboundFetchImpl,
      });

      const supabaseService = getSupabaseService();
      if (supabaseService) {
        await persistWebhookStateToSupabase(supabaseService, webhookState);
      }

      res.json({
        ok: true,
        verifiedByUid: req.firestoreUser!.uid,
        ...workerResult,
      });
    }
  );

  app.get(
    '/api/notifications/recent',
    verifyToken,
    requireActiveUser,
    requireFirestoreRoles(
      STAFF_ROLES,
      'Akses ditolak: daftar notifikasi hanya untuk Petugas/Admin SARPRAS.'
    ),
    (_req: VerifiedRequest, res) => {
      res.json({
        ok: true,
        telegramWebhookSecretConfigured: Boolean(
          options?.telegramWebhookSecret || process.env.TELEGRAM_WEBHOOK_SECRET
        ),
        whatsappSecretConfigured: Boolean(
          (options?.whatsappAppSecret || process.env.WHATSAPP_APP_SECRET) &&
            (options?.whatsappVerifyToken || process.env.WHATSAPP_VERIFY_TOKEN)
        ),
        telegramBotTokenConfigured: Boolean(
          process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_BOT_TOKEN !== 'MY_TELEGRAM_BOT_TOKEN'
        ),
        whatsappAccessTokenConfigured: Boolean(
          process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID
        ),
        notifications: webhookState.outboundNotifications.slice(0, 25),
      });
    }
  );

  app.get(
    '/api/channels/telegram/status',
    verifyToken,
    requireActiveUser,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: status konfigurasi Bot Telegram hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    async (req: VerifiedRequest, res) => {
      const status = await getTelegramWebhookStatus({
        telegramWebhookSecret: options?.telegramWebhookSecret,
      });
      const queueSummary = getChannelQueueSummary(webhookState, 'TELEGRAM');
      res.json({
        ...status,
        linkedUids: queueSummary.linkedUids,
        pendingRequests: queueSummary.pendingRequests,
        verifiedByUid: req.firestoreUser!.uid,
      });
    }
  );

  app.post(
    '/api/channels/telegram/setup-webhook',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: pendaftaran webhook Bot Telegram hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    async (req: VerifiedRequest, res) => {
      const body = req.body as { publicOrigin?: string };
      const originCandidate =
        typeof body.publicOrigin === 'string' && body.publicOrigin.trim()
          ? body.publicOrigin.trim()
          : process.env.APP_URL || '';
      const result = await registerTelegramWebhook({
        publicOrigin: originCandidate,
        telegramWebhookSecret: options?.telegramWebhookSecret,
      });
      res.status(result.statusCode).json({
        ...result,
        verifiedByUid: req.firestoreUser!.uid,
      });
    }
  );

  app.post(
    '/api/validate/import',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: validasi impor massal pengguna, aset, dan ruangan hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    (req: VerifiedRequest, res) => {
      const body = req.body as {
        type?: ImportType;
        headers?: string[];
        dataRows?: string[][];
        mapping?: Record<string, number>;
        existingContext?: {
          existingCampusIds?: string[];
          existingEmails?: string[];
          existingAssetCodes?: string[];
          existingRoomCodes?: string[];
        };
      };

      if (!body.type || !['PENGGUNA', 'ASET', 'RUANGAN'].includes(body.type)) {
        res.status(400).json({ ok: false, error: 'Jenis impor tidak valid.' });
        return;
      }
      if (!Array.isArray(body.headers) || !Array.isArray(body.dataRows) || !body.mapping) {
        res.status(400).json({ ok: false, error: 'Payload tabel impor tidak lengkap.' });
        return;
      }
      if (body.dataRows.length > 1000) {
        res.status(400).json({ ok: false, error: 'Maksimal 1.000 baris per batch validasi server.' });
        return;
      }

      const summary = validateAndMapImportRows(
        body.type,
        body.headers.map(String),
        body.dataRows.map((r) => (Array.isArray(r) ? r.map(String) : [])),
        body.mapping,
        body.existingContext ?? {}
      );

      res.json({
        ok: true,
        verifiedByUid: req.firestoreUser!.uid,
        validCount: summary.validCount,
        duplicateCount: summary.duplicateCount,
        errorCount: summary.errorCount,
        ignoredSensitiveColumns: summary.ignoredSensitiveColumns,
        validRows: summary.validRows,
      });
    }
  );

  app.post(
    '/api/storage/signed-url',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const rawPath = typeof body.path === 'string' ? body.path.trim() : '';
      if (
        !rawPath ||
        rawPath.startsWith('/') ||
        rawPath.includes('..') ||
        rawPath.includes('\\') ||
        !/^[a-zA-Z0-9._\-\/]+$/.test(rawPath)
      ) {
        res.status(400).json({ ok: false, error: 'Path objek Storage tidak valid.' });
        return;
      }

      const actor = req.firestoreUser!;
      const isAdmin = hasAllowedRole(actor.role, ADMIN_ROLES);
      const isStaff = hasAllowedRole(actor.role, STAFF_ROLES);

      let authorized = false;
      if (isAdmin) {
        authorized =
          rawPath.startsWith('reports/') ||
          rawPath.startsWith('backups/') ||
          rawPath.startsWith('imports/') ||
          rawPath.startsWith('knowledge/') ||
          rawPath.startsWith('damage-evidence/');
      } else if (isStaff) {
        authorized = rawPath.startsWith('reports/') || rawPath.startsWith('damage-evidence/');
      } else if (rawPath.startsWith(`damage-evidence/${actor.uid}/`)) {
        authorized = true;
      }

      if (!authorized) {
        res.status(403).json({
          ok: false,
          error: 'Akses ditolak: Anda tidak berwenang mengunduh berkas pada path Storage tersebut.',
        });
        return;
      }

      const supabaseService = getSupabaseService();
      if (!supabaseService) {
        res.status(503).json({
          ok: false,
          error: 'SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di server.',
        });
        return;
      }

      const expiresInRaw = typeof body.expiresInSeconds === 'number' ? body.expiresInSeconds : 300;
      const expiresInSeconds = Math.min(900, Math.max(60, Math.floor(expiresInRaw)));

      const { data, error } = await supabaseService.storage
        .from(SUPABASE_EXPORT_BUCKET)
        .createSignedUrl(rawPath, expiresInSeconds);

      if (error || !data?.signedUrl) {
        res.status(404).json({
          ok: false,
          error: error?.message || 'Gagal membuat signed URL berkas Storage.',
        });
        return;
      }

      res.json({
        ok: true,
        bucket: SUPABASE_EXPORT_BUCKET,
        path: rawPath,
        signedUrl: data.signedUrl,
        expiresInSeconds,
      });
    }
  );

  app.post(
    '/api/storage/upload',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const rawPath = typeof body.path === 'string' ? body.path.trim() : '';
      const contentType = typeof body.contentType === 'string' ? body.contentType.trim().toLowerCase() : '';
      const contentBase64 = typeof body.contentBase64 === 'string' ? body.contentBase64.trim() : '';

      const allowedMimes = new Set([
        'application/json',
        'text/csv',
        'text/plain',
        'application/pdf',
        'image/jpeg',
        'image/png',
        'image/webp',
      ]);

      if (
        !rawPath ||
        rawPath.startsWith('/') ||
        rawPath.includes('..') ||
        rawPath.includes('\\') ||
        !/^[a-zA-Z0-9._\-\/]+$/.test(rawPath)
      ) {
        res.status(400).json({ ok: false, error: 'Path tujuan Storage tidak valid.' });
        return;
      }

      const baseMime = contentType.split(';')[0].trim();
      if (!allowedMimes.has(baseMime)) {
        res.status(400).json({ ok: false, error: 'Tipe MIME file tidak diizinkan oleh kebijakan keamanan.' });
        return;
      }

      if (!contentBase64) {
        res.status(400).json({ ok: false, error: 'Konten file (contentBase64) wajib diisi.' });
        return;
      }

      const fileBuf = Buffer.from(contentBase64, 'base64');
      if (fileBuf.byteLength === 0 || fileBuf.byteLength > 10 * 1024 * 1024) {
        res.status(400).json({ ok: false, error: 'Ukuran file wajib antara 1 byte hingga 10 MB.' });
        return;
      }

      const actor = req.firestoreUser!;
      const isAdmin = hasAllowedRole(actor.role, ADMIN_ROLES);
      const allowedPrefix = isAdmin
        ? rawPath.startsWith('reports/') ||
          rawPath.startsWith('backups/') ||
          rawPath.startsWith('imports/') ||
          rawPath.startsWith('knowledge/') ||
          rawPath.startsWith(`damage-evidence/${actor.uid}/`)
        : rawPath.startsWith(`damage-evidence/${actor.uid}/`);

      if (!allowedPrefix) {
        res.status(403).json({
          ok: false,
          error: 'Akses ditolak: unggah file hanya diizinkan pada folder prefix sesuai role dan kepemilikan.',
        });
        return;
      }

      const supabaseService = getSupabaseService();
      if (!supabaseService) {
        res.status(503).json({
          ok: false,
          error: 'SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di server.',
        });
        return;
      }

      const { data: upData, error: upErr } = await supabaseService.storage
        .from(SUPABASE_EXPORT_BUCKET)
        .upload(rawPath, fileBuf, { contentType: baseMime, upsert: true });

      if (upErr) {
        res.status(502).json({ ok: false, error: upErr.message });
        return;
      }

      const finalPath = upData?.path || rawPath;
      const signed = await supabaseService.storage
        .from(SUPABASE_EXPORT_BUCKET)
        .createSignedUrl(finalPath, 300);

      res.status(201).json({
        ok: true,
        bucket: SUPABASE_EXPORT_BUCKET,
        path: finalPath,
        signedUrl: signed.data?.signedUrl,
        expiresInSeconds: 300,
      });
    }
  );

  app.post(
    '/api/supabase/sync-assets',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: sinkronisasi aset ke Supabase hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    async (req: VerifiedRequest, res) => {
      const supabaseService = getSupabaseService();
      if (!supabaseService) {
        res.status(503).json({
          ok: false,
          configured: false,
          message: 'SUPABASE_SERVICE_ROLE_KEY server belum dikonfigurasi.',
        });
        return;
      }

      const body = req.body as { assets?: Asset[] };
      if (!Array.isArray(body.assets) || body.assets.length === 0) {
        res.status(400).json({ ok: false, message: 'Daftar aset yang akan disinkronkan tidak valid atau kosong.' });
        return;
      }
      if (body.assets.length > 1000) {
        res.status(400).json({ ok: false, message: 'Maksimal 1.000 aset per batch sinkronisasi Supabase.' });
        return;
      }

      const actor = req.firestoreUser!;
      const adminClient = supabaseService as unknown as SupabaseExportClient;
      const result = await syncImportedAssetsToSupabase(
        {
          actorName: actor.name,
          actorUid: actor.uid,
          assets: body.assets,
        },
        adminClient
      );
      res.status(result.ok ? 200 : 502).json(result);
    }
  );

  // --- Stage 9: Checksummed JSON Backup Export & Restore Verification (Admin / Super Admin Only) ---
  app.post(
    '/api/backup/export',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: ekspor cadangan penuh hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    async (req: VerifiedRequest, res) => {
      const body = req.body as { data?: Partial<SarprasBackupData> };
      const actor = req.firestoreUser!;
      const bundle = await createSarprasBackupBundle({
        exportedBy: `${actor.name} (${actor.email || actor.uid})`.slice(0, 120),
        data: {
          users: Array.isArray(body.data?.users) ? body.data.users : [],
          assets: Array.isArray(body.data?.assets) ? body.data.assets : [],
          assetItems: Array.isArray(body.data?.assetItems) ? body.data.assetItems : [],
          rooms: Array.isArray(body.data?.rooms) ? body.data.rooms : [],
          bookings: Array.isArray(body.data?.bookings) ? body.data.bookings : [],
          borrowRequests: Array.isArray(body.data?.borrowRequests) ? body.data.borrowRequests : [],
          damageReports: Array.isArray(body.data?.damageReports) ? body.data.damageReports : [],
          ...(Array.isArray(body.data?.procurements)
            ? { procurements: body.data.procurements }
            : {}),
        },
      });
      res.json({ ok: true, bundle, verifiedByUid: actor.uid });
    }
  );

  app.post(
    '/api/backup/verify-restore',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    requireFirestoreRoles(
      ADMIN_ROLES,
      'Akses ditolak: pemulihan cadangan data hanya untuk Admin SARPRAS atau Super Admin.'
    ),
    async (req: VerifiedRequest, res) => {
      const body = req.body as { rawJsonText?: string };
      if (typeof body.rawJsonText !== 'string' || !body.rawJsonText.trim()) {
        res.status(400).json({ ok: false, error: 'Konten file cadangan JSON wajib dikirim.' });
        return;
      }
      const result = await validateAndVerifyBackupBundle(body.rawJsonText);
      if (!result.ok) {
        res.status(400).json(result);
        return;
      }
      res.json({
        ok: true,
        bundle: result.bundle,
        verifiedByUid: req.firestoreUser!.uid,
      });
    }
  );

  // --- Tahap 2: Supabase-Only Backend Operational Routes ---
  const requireSupa = (res: Response): SupabaseClient | null => {
    const supa = getSupabaseService();
    if (!supa) {
      res.status(503).json({
        ok: false,
        error: 'SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di server.',
      });
      return null;
    }
    return supa;
  };

  app.get('/api/data/snapshot', verifyToken, requireActiveUser, async (req: VerifiedRequest, res) => {
    const supa = requireSupa(res);
    if (!supa) return;
    const outcome = await fetchOperationalSnapshotFromSupabase(supa, req.firestoreUser!);
    res.status(outcome.statusCode).json(outcome);
  });

  app.post(
    '/api/data/seed-demo',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const outcome = await seedDemoDataInSupabase(supa, req.firestoreUser!);
      if (outcome.ok) {
        await hydrateCampusAuthFromSupabase(supa, campusAuthEngine);
        await hydrateWebhookStateFromSupabase(supa, webhookState);
      }
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.get(
    '/api/ops/qr-tickets/:ticketId',
    verifyToken,
    requireActiveUser,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const outcome = await fetchQrTicketByIdInSupabase(supa, req.firestoreUser!, req.params.ticketId);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/borrow-requests',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await createBorrowInSupabase(supa, req.firestoreUser!, {
        requesterUid: typeof body.requesterUid === 'string' ? body.requesterUid : undefined,
        requesterName: typeof body.requesterName === 'string' ? body.requesterName : req.firestoreUser!.name,
        requesterCampusId:
          typeof body.requesterCampusId === 'string' ? body.requesterCampusId : req.firestoreUser!.campusId,
        requesterIdType:
          (typeof body.requesterIdType === 'string' ? body.requesterIdType : req.firestoreUser!.campusIdType) as CampusIdType,
        requesterUnit:
          typeof body.requesterUnit === 'string' ? body.requesterUnit : req.firestoreUser!.unit,
        channelSource:
          (typeof body.channelSource === 'string' ? body.channelSource : 'DASHBOARD_FALLBACK') as ChannelSource,
        assetId:
          typeof body.assetId === 'string'
            ? body.assetId
            : Array.isArray(body.items) &&
                body.items[0] &&
                typeof (body.items[0] as Record<string, unknown>).assetId === 'string'
              ? String((body.items[0] as Record<string, unknown>).assetId)
              : '',
        qty:
          typeof body.qty === 'number'
            ? body.qty
            : Array.isArray(body.items) &&
                body.items[0] &&
                (body.items[0] as Record<string, unknown>).qty !== undefined
              ? Number((body.items[0] as Record<string, unknown>).qty || 1)
              : Number(body.qty || 1),
        items: Array.isArray(body.items)
          ? (body.items as Array<Record<string, unknown>>).map((i) => ({
              assetId: typeof i.assetId === 'string' ? i.assetId : '',
              assetCode: typeof i.assetCode === 'string' ? i.assetCode : undefined,
              assetName: typeof i.assetName === 'string' ? i.assetName : undefined,
              qty: typeof i.qty === 'number' ? i.qty : Number(i.qty || 1),
            }))
          : undefined,
        startAt: typeof body.startAt === 'string' ? body.startAt : '',
        dueAt: typeof body.dueAt === 'string' ? body.dueAt : '',
        purpose: typeof body.purpose === 'string' ? body.purpose : '',
        usageLocation: typeof body.usageLocation === 'string' ? body.usageLocation : '',
      });
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.put(
    '/api/ops/borrow-requests/:id',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await updateBorrowInSupabase(supa, req.firestoreUser!, req.params.id, {
        requesterName: typeof body.requesterName === 'string' ? body.requesterName : '',
        requesterCampusId: typeof body.requesterCampusId === 'string' ? body.requesterCampusId : '',
        requesterIdType: (typeof body.requesterIdType === 'string' ? body.requesterIdType : 'NIM') as CampusIdType,
        requesterUnit: typeof body.requesterUnit === 'string' ? body.requesterUnit : '',
        assetId: typeof body.assetId === 'string' ? body.assetId : '',
        qty: typeof body.qty === 'number' ? body.qty : Number(body.qty || 1),
        startAt: typeof body.startAt === 'string' ? body.startAt : '',
        dueAt: typeof body.dueAt === 'string' ? body.dueAt : '',
        purpose: typeof body.purpose === 'string' ? body.purpose : '',
        usageLocation: typeof body.usageLocation === 'string' ? body.usageLocation : '',
        notes: typeof body.notes === 'string' ? body.notes : undefined,
      });
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.delete(
    '/api/ops/borrow-requests/:id',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const outcome = await deleteBorrowInSupabase(supa, req.firestoreUser!, req.params.id);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/borrow-requests/:id/approve',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await approveBorrowInSupabase(
        supa,
        req.firestoreUser!,
        req.params.id,
        typeof body.note === 'string' ? body.note : ''
      );
      if (
        outcome.ok &&
        outcome.request &&
        outcome.ticket &&
        (outcome.request.channelSource === 'WHATSAPP' || outcome.request.channelSource === 'TELEGRAM')
      ) {
        const ch = outcome.request.channelSource;
        const safeQr = buildSafeQrNotificationSummary({
          requestNo: outcome.request.requestNo,
          ticketId: outcome.ticket.ticketId,
          qrToken: outcome.ticket.tokenPreview,
          expiresAt: outcome.ticket.expiresAt,
          letterNo: outcome.letterNo,
        });
        if (safeQr.ok) {
          let resolved = resolveVerifiedChannelRecipient(webhookState, outcome.request.requesterUid, ch);
          if ((!resolved.linked || !resolved.externalRecipientId)) {
            const dbLink = await isChannelLinkedForUidInSupabase(supa, outcome.request.requesterUid, ch);
            if (dbLink.linked && dbLink.externalIdHash) {
              webhookState.channelLinks.set(`${ch}:${dbLink.externalIdHash}`, {
                channel: ch,
                externalIdHash: dbLink.externalIdHash,
                externalIdEnc: dbLink.externalIdEnc,
                maskedSender: dbLink.maskedSender || '****',
                uid: outcome.request.requesterUid,
                linkedAt: new Date().toISOString(),
                isActive: true,
              });
              resolved = resolveVerifiedChannelRecipient(webhookState, outcome.request.requesterUid, ch);
            }
          }
          const enqueued = enqueueOutboundNotification(webhookState, {
            channel: ch,
            recipientUid: outcome.request.requesterUid,
            maskedRecipient: resolved.maskedSender || `uid_${outcome.request.requesterUid.slice(0, 6)}***`,
            eventType: 'QR_ISSUED',
            payloadText: safeQr.text,
            idempotencyKey: `borrow_approve_${outcome.request.id}`,
            qrTicketId: outcome.ticket.ticketId,
            correlationId: req.correlationId,
          });
          if (!enqueued.duplicate) {
            await processNotificationOutboxQueue(webhookState, {
              jobIds: [enqueued.job.id],
              backoffBaseMs: options?.outboundBackoffBaseMs,
              fetchImpl: options?.outboundFetchImpl,
            });
            await persistWebhookStateToSupabase(supa, webhookState);
          }
        }
      }
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/borrow-requests/:id/reject',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await rejectBorrowInSupabase(
        supa,
        req.firestoreUser!,
        req.params.id,
        typeof body.reason === 'string' ? body.reason : ''
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/borrow-requests/:id/renew-qr',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const outcome = await renewQrTicketInSupabase(supa, req.firestoreUser!, req.params.id);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/borrow-requests/:id/revoke-qr',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await revokeQrTicketInSupabase(
        supa,
        req.firestoreUser!,
        req.params.id,
        typeof body.reason === 'string' ? body.reason : ''
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/borrow-requests/:id/handover',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await handoverBorrowInSupabase(
        supa,
        req.firestoreUser!,
        req.params.id,
        typeof body.qrCodeInput === 'string' ? body.qrCodeInput : '',
        typeof body.conditionBefore === 'string' ? body.conditionBefore : ''
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/borrow-requests/:id/return',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await returnBorrowInSupabase(
        supa,
        req.firestoreUser!,
        req.params.id,
        typeof body.conditionAfter === 'string' ? body.conditionAfter : '',
        typeof body.notes === 'string' ? body.notes : '',
        typeof body.qrCodeInput === 'string' ? body.qrCodeInput : undefined
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/bookings',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await createBookingInSupabase(supa, req.firestoreUser!, {
        roomId: typeof body.roomId === 'string' ? body.roomId : '',
        requesterName: typeof body.requesterName === 'string' ? body.requesterName : req.firestoreUser!.name,
        requesterUnit: typeof body.requesterUnit === 'string' ? body.requesterUnit : req.firestoreUser!.unit,
        date: typeof body.date === 'string' ? body.date : '',
        startTime: typeof body.startTime === 'string' ? body.startTime : '',
        endTime: typeof body.endTime === 'string' ? body.endTime : '',
        purpose: typeof body.purpose === 'string' ? body.purpose : '',
        attendeeCount: typeof body.attendeeCount === 'number' ? body.attendeeCount : Number(body.attendeeCount || 1),
        requestedFacilities: Array.isArray(body.requestedFacilities)
          ? body.requestedFacilities.filter((f): f is string => typeof f === 'string')
          : undefined,
        channelSource:
          (typeof body.channelSource === 'string' ? body.channelSource : 'DASHBOARD_FALLBACK') as ChannelSource,
      });
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.put(
    '/api/ops/bookings/:id',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await updateBookingInSupabase(supa, req.firestoreUser!, req.params.id, {
        roomId: typeof body.roomId === 'string' ? body.roomId : '',
        requesterName: typeof body.requesterName === 'string' ? body.requesterName : '',
        requesterUnit: typeof body.requesterUnit === 'string' ? body.requesterUnit : '',
        date: typeof body.date === 'string' ? body.date : '',
        startTime: typeof body.startTime === 'string' ? body.startTime : '',
        endTime: typeof body.endTime === 'string' ? body.endTime : '',
        purpose: typeof body.purpose === 'string' ? body.purpose : '',
        attendeeCount: typeof body.attendeeCount === 'number' ? body.attendeeCount : Number(body.attendeeCount || 1),
        requestedFacilities: Array.isArray(body.requestedFacilities)
          ? body.requestedFacilities.filter((f): f is string => typeof f === 'string')
          : [],
      });
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.delete(
    '/api/ops/bookings/:id',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const outcome = await deleteBookingInSupabase(supa, req.firestoreUser!, req.params.id);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/bookings/:id/approve',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await approveBookingInSupabase(
        supa,
        req.firestoreUser!,
        req.params.id,
        typeof body.note === 'string' ? body.note : ''
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/bookings/:id/reject',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await rejectBookingInSupabase(
        supa,
        req.firestoreUser!,
        req.params.id,
        typeof body.reason === 'string' ? body.reason : ''
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/bookings/:id/reschedule',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await rescheduleBookingInSupabase(supa, req.firestoreUser!, req.params.id, {
        roomId: typeof body.roomId === 'string' ? body.roomId : '',
        date: typeof body.date === 'string' ? body.date : '',
        startTime: typeof body.startTime === 'string' ? body.startTime : '',
        endTime: typeof body.endTime === 'string' ? body.endTime : '',
        reason: typeof body.reason === 'string' ? body.reason : '',
      });
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/bookings/:id/cancel',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await cancelBookingInSupabase(
        supa,
        req.firestoreUser!,
        req.params.id,
        typeof body.reason === 'string' ? body.reason : ''
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/bookings/:id/check-in',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await checkInBookingInSupabase(
        supa,
        req.firestoreUser!,
        req.params.id,
        typeof body.qrCodeInput === 'string' ? body.qrCodeInput : '',
        typeof body.conditionBefore === 'string' ? body.conditionBefore : undefined
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/bookings/:id/complete',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await completeBookingInSupabase(
        supa,
        req.firestoreUser!,
        req.params.id,
        typeof body.qrCodeInput === 'string' ? body.qrCodeInput : undefined,
        typeof body.conditionAfter === 'string' ? body.conditionAfter : undefined,
        typeof body.notes === 'string' ? body.notes : undefined
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/rooms',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Omit<Room, 'id'>;
      const outcome = await addRoomInSupabase(supa, req.firestoreUser!, body);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.put(
    '/api/ops/rooms/:id',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Omit<Room, 'id'>;
      const outcome = await updateRoomInSupabase(supa, req.firestoreUser!, req.params.id, body);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.patch(
    '/api/ops/rooms/:id/status',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { status?: RoomStatus };
      const outcome = await updateRoomStatusInSupabase(
        supa,
        req.firestoreUser!,
        req.params.id,
        body.status as RoomStatus
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.delete(
    '/api/ops/rooms/:id',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const outcome = await deleteRoomInSupabase(supa, req.firestoreUser!, req.params.id);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/assets',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Omit<
        Asset,
        'id' | 'history'
      >;
      const outcome = await addAssetInSupabase(supa, req.firestoreUser!, body);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.put(
    '/api/ops/assets/:id',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Parameters<
        typeof updateAssetInSupabase
      >[3];
      const outcome = await updateAssetInSupabase(supa, req.firestoreUser!, req.params.id, body);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.delete(
    '/api/ops/assets/:id',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const outcome = await deleteAssetInSupabase(supa, req.firestoreUser!, req.params.id);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/asset-items',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        assetId?: string;
        item?: Omit<AssetItem, 'id' | 'assetId'>;
      };
      const outcome = await addAssetItemInSupabase(
        supa,
        req.firestoreUser!,
        typeof body.assetId === 'string' ? body.assetId : '',
        (body.item ?? {}) as Omit<AssetItem, 'id' | 'assetId'>
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.put(
    '/api/ops/asset-items/:id',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Omit<
        AssetItem,
        'id' | 'assetId'
      >;
      const outcome = await updateAssetItemInSupabase(supa, req.firestoreUser!, req.params.id, body);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.delete(
    '/api/ops/asset-items/:id',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const outcome = await deleteAssetItemInSupabase(supa, req.firestoreUser!, req.params.id);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.get(
    '/api/ops/assets/:id/audit-trail',
    verifyToken,
    requireActiveUser,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const outcome = await fetchAssetAuditTrailInSupabase(supa, req.firestoreUser!, req.params.id);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/assets/:id/stock-opname',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await recordStockOpnameInSupabase(supa, req.firestoreUser!, {
        assetId: req.params.id,
        physicalTotalQty:
          typeof body.physicalTotalQty === 'number'
            ? body.physicalTotalQty
            : Number(body.physicalTotalQty ?? -1),
        location: typeof body.location === 'string' ? body.location : undefined,
        conditionFound: (typeof body.conditionFound === 'string' ? body.conditionFound : 'BAIK') as Asset['condition'],
        notes: typeof body.notes === 'string' ? body.notes : undefined,
      });
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.put(
    '/api/ops/asset-master-refs',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        refs?: { categories?: string[]; pics?: string[]; rooms?: string[] };
        renameSync?: { kind: 'categories' | 'pics' | 'rooms'; oldName: string; newName: string };
      };
      const outcome = await saveAssetMasterRefsInSupabase(
        supa,
        req.firestoreUser!,
        {
          categories: Array.isArray(body.refs?.categories) ? body.refs.categories : [],
          pics: Array.isArray(body.refs?.pics) ? body.refs.pics : [],
          rooms: Array.isArray(body.refs?.rooms) ? body.refs.rooms : [],
        },
        body.renameSync
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/assets/:id/mutate',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await mutateAssetInSupabase(supa, req.firestoreUser!, req.params.id, {
        toLocation: typeof body.toLocation === 'string' ? body.toLocation : '',
        nextPic: typeof body.nextPic === 'string' ? body.nextPic : '',
        nextCondition: (typeof body.nextCondition === 'string' ? body.nextCondition : 'BAIK') as Asset['condition'],
        nextQty: typeof body.nextQty === 'number' ? body.nextQty : undefined,
        reason: typeof body.reason === 'string' ? body.reason : '',
      });
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/damage-reports',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const outcome = await createDamageReportInSupabase(supa, req.firestoreUser!, {
        assetCode: typeof body.assetCode === 'string' ? body.assetCode : undefined,
        assetOrLocation: typeof body.assetOrLocation === 'string' ? body.assetOrLocation : '',
        reporterName: typeof body.reporterName === 'string' ? body.reporterName : req.firestoreUser!.name,
        description: typeof body.description === 'string' ? body.description : '',
        urgency: (typeof body.urgency === 'string' ? body.urgency : 'SEDANG') as DamageUrgency,
        estimatedCost: typeof body.estimatedCost === 'number' ? body.estimatedCost : undefined,
        photoName: typeof body.photoName === 'string' ? body.photoName : undefined,
        photoSizeBytes: typeof body.photoSizeBytes === 'number' ? body.photoSizeBytes : undefined,
        channelSource:
          (typeof body.channelSource === 'string' ? body.channelSource : 'DASHBOARD_FALLBACK') as ChannelSource,
      });
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.put(
    '/api/ops/damage-reports/:id',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Parameters<
        typeof updateDamageReportInSupabase
      >[3];
      const outcome = await updateDamageReportInSupabase(supa, req.firestoreUser!, req.params.id, body);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.delete(
    '/api/ops/damage-reports/:id',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const outcome = await deleteDamageReportInSupabase(supa, req.firestoreUser!, req.params.id);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/damage-reports/:id/assign',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { staffUid?: string };
      const outcome = await assignDamageStaffInSupabase(
        supa,
        req.firestoreUser!,
        req.params.id,
        typeof body.staffUid === 'string' ? body.staffUid : ''
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/damage-reports/:id/progress',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        note?: string;
        nextStatus?: DamageStatus;
        repairProofName?: string;
        estimatedCost?: number;
        actualCost?: number;
      };
      const outcome = await updateDamageProgressInSupabase(
        supa,
        req.firestoreUser!,
        req.params.id,
        typeof body.note === 'string' ? body.note : '',
        (body.nextStatus ?? 'IN_PROGRESS') as DamageStatus,
        typeof body.repairProofName === 'string' ? body.repairProofName : undefined,
        {
          estimatedCost: typeof body.estimatedCost === 'number' ? body.estimatedCost : undefined,
          actualCost: typeof body.actualCost === 'number' ? body.actualCost : undefined,
        }
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/procurements',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as ProcurementDraftInput;
      const outcome = await createProcurementInSupabase(supa, req.firestoreUser!, body);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.put(
    '/api/ops/procurements/:id',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as ProcurementDraftInput;
      const outcome = await updateProcurementInSupabase(supa, req.firestoreUser!, req.params.id, body);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.delete(
    '/api/ops/procurements/:id',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const outcome = await deleteProcurementInSupabase(supa, req.firestoreUser!, req.params.id);
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/procurements/:id/decide',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        decision?: 'APPROVED' | 'REJECTED';
        approverLabel?: string;
        notes?: string;
      };
      const outcome = await decideProcurementInSupabase(
        supa,
        req.firestoreUser!,
        req.params.id,
        body.decision === 'APPROVED' ? 'APPROVED' : 'REJECTED',
        typeof body.approverLabel === 'string' ? body.approverLabel : req.firestoreUser!.name,
        typeof body.notes === 'string' ? body.notes : ''
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/procurements/:id/vendor-quote',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Partial<ProcurementVendorQuote> & {
        supportingDocument?: string;
      };
      const outcome = await addProcurementVendorQuoteInSupabase(supa, req.firestoreUser!, req.params.id, {
        vendorName: typeof body.vendorName === 'string' ? body.vendorName : '',
        quotedTotal: typeof body.quotedTotal === 'number' ? body.quotedTotal : Number(body.quotedTotal ?? -1),
        quoteRef: typeof body.quoteRef === 'string' ? body.quoteRef : undefined,
        notes: typeof body.notes === 'string' ? body.notes : undefined,
        supportingDocument: typeof body.supportingDocument === 'string' ? body.supportingDocument : undefined,
      });
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/procurements/:id/realize',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        realizedBudget?: number;
        realizationNotes?: string;
      };
      const outcome = await realizeProcurementInSupabase(supa, req.firestoreUser!, req.params.id, {
        realizedBudget: typeof body.realizedBudget === 'number' ? body.realizedBudget : undefined,
        realizationNotes: typeof body.realizationNotes === 'string' ? body.realizationNotes : undefined,
      });
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/users/demo',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Parameters<
        typeof createDemoUserInSupabase
      >[2];
      const outcome = await createDemoUserInSupabase(supa, req.firestoreUser!, body);
      if (outcome.ok) {
        campusAuthEngine.syncDirectoryUsers([outcome.user]);
        webhookState.usersByUid.set(outcome.user.uid, outcome.user);
      }
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/users/:uid/toggle-channel',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        channel?: 'whatsapp' | 'telegram';
      };
      const outcome = await toggleUserChannelInSupabase(
        supa,
        req.firestoreUser!,
        req.params.uid,
        body.channel === 'telegram' ? 'telegram' : 'whatsapp'
      );
      if (outcome.ok) {
        campusAuthEngine.syncDirectoryUsers([outcome.user]);
        webhookState.usersByUid.set(outcome.user.uid, outcome.user);
      }
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/imports/commit',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        type?: ImportType;
        validRows?: string[][];
      };
      if (!body.type || !Array.isArray(body.validRows)) {
        res.status(400).json({ ok: false, error: 'Payload commit impor tidak lengkap.' });
        return;
      }
      const outcome = await commitImportBatchInSupabase(
        supa,
        req.firestoreUser!,
        body.type,
        body.validRows
      );
      if (outcome.ok && body.type === 'PENGGUNA') {
        await hydrateCampusAuthFromSupabase(supa, campusAuthEngine);
        await hydrateWebhookStateFromSupabase(supa, webhookState);
      }
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/backup/restore-master',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        bundle?: SarprasBackupBundle;
      };
      if (!body.bundle || !body.bundle.data) {
        res.status(400).json({ ok: false, error: 'Bundle cadangan wajib disertakan.' });
        return;
      }
      const outcome = await restoreMasterBackupInSupabase(
        supa,
        req.firestoreUser!,
        body.bundle,
        req.correlationId
      );
      res.status(outcome.statusCode).json(outcome);
    }
  );

  app.post(
    '/api/ops/audit-logs',
    verifyToken,
    requireActiveUser,
    rejectAiTriggeredAction,
    async (req: VerifiedRequest, res) => {
      const supa = requireSupa(res);
      if (!supa) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        action?: string;
        module?: string;
        targetNo?: string;
        detail?: string;
      };
      if (!body.action || !body.module || !body.detail) {
        res.status(400).json({ ok: false, error: 'Payload log audit tidak lengkap.' });
        return;
      }
      const allowedModules = [
        'ASET',
        'BOOKING_RUANG',
        'IMPOR',
        'KERUSAKAN',
        'LAPORAN',
        'PEMINJAMAN',
        'PENGADAAN',
        'PENGGUNA',
      ] as const;
      const normalizedModule = allowedModules.includes(
        String(body.module) as (typeof allowedModules)[number]
      )
        ? (String(body.module) as (typeof allowedModules)[number])
        : null;
      if (!normalizedModule) {
        res.status(400).json({ ok: false, error: 'Modul log audit tidak valid.' });
        return;
      }
      await appendAuditLogInSupabase(
        supa,
        req.firestoreUser!,
        String(body.action),
        normalizedModule,
        String(body.targetNo || '-'),
        String(body.detail),
        req.correlationId,
        req.correlationId
      );
      res.status(201).json({ ok: true, correlationId: req.correlationId });
    }
  );

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const errObj = err as { type?: string; status?: number };
    if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
      res.status(413).json({
        ok: false,
        error: 'Ukuran payload melebihi batas server (5 MB). Pecah data impor menjadi batch lebih kecil.',
      });
      return;
    }
    if (errObj?.type === 'entity.parse.failed' || errObj?.status === 400) {
      res.status(400).json({ ok: false, error: 'Format JSON permintaan tidak valid.' });
      return;
    }
    next(err);
  });

  return app;
}

async function startServer() {
  if (process.env.NODE_ENV === 'production' && !process.env.SUPER_ADMIN_BOOTSTRAP_PASSCODE?.trim()) {
    throw new Error(
      'Konfigurasi produksi tidak aman: SUPER_ADMIN_BOOTSTRAP_PASSCODE wajib diisi sebelum server SARPRAS dijalankan.'
    );
  }
  const app = createApp({ enableLocalOpsFallback: !isServiceRoleConfigured() });
  const port = Number(process.env.PORT ?? 3000);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (/\/assets\/[^/]+-[A-Za-z0-9_-]+\.(?:js|css|png|jpe?g|webp|svg|ico|woff2?)$/i.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Server SARPRAS UNIKHAMS berjalan di http://0.0.0.0:${port}`);
  });
}

// Start HTTP server only when executed directly (allows unit testing createApp() cleanly)
const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('server.ts');

if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Gagal memulai server:', err);
    process.exit(1);
  });
}
