import crypto from 'crypto';
import type {
  Asset,
  BorrowRequest,
  CampusUser,
  ChannelSource,
  Room,
  RoomSlotLock,
} from '../src/types/sarpras.ts';
import { runGeminiWhitelistAssistant } from './geminiAssistant.ts';
import type { GoogleGenAI } from '@google/genai';

export interface OtpChallengeRecord {
  id: string;
  uid: string;
  campusId: string;
  email: string;
  channel: 'WHATSAPP' | 'TELEGRAM';
  otpHash: string;
  otpSalt: string;
  attemptCount: number;
  maxAttempts: number;
  expiresAtMs: number;
  usedAtMs?: number;
  invalidatedAtMs?: number;
}

export interface ChannelLinkRecord {
  channel: 'WHATSAPP' | 'TELEGRAM';
  externalIdHash: string;
  externalIdEnc?: string;
  maskedSender: string;
  uid: string;
  linkedAt: string;
  isActive?: boolean;
  verifiedByUid?: string;
  revokedAt?: string;
}

export interface OutboundNotificationRecord {
  id: string;
  outboxId?: string;
  channel: 'WHATSAPP' | 'TELEGRAM';
  recipientUid: string;
  maskedRecipient: string;
  eventType:
    | 'BOT_REPLY'
    | 'OTP_LINKED'
    | 'BORROW_DECISION'
    | 'QR_ISSUED'
    | 'BOOKING_DECISION'
    | 'DAMAGE_UPDATE';
  summary: string;
  delivered: boolean;
  deliveryReason: string;
  status?: 'SENT' | 'QUEUED' | 'RETRY_WAIT' | 'FAILED' | 'DEAD_LETTER';
  attemptCount?: number;
  correlationId?: string;
  createdAt: string;
}

export interface OutboundQueueJob {
  id: string;
  idempotencyKey?: string;
  channel: 'WHATSAPP' | 'TELEGRAM';
  recipientUid: string;
  maskedRecipient: string;
  eventType: OutboundNotificationRecord['eventType'];
  payloadText: string;
  qrTicketId?: string;
  status: 'QUEUED' | 'PROCESSING' | 'RETRY_WAIT' | 'DELIVERED' | 'DEAD_LETTER';
  attemptCount: number;
  maxAttempts: number;
  nextRetryAtMs: number;
  lockedAtMs?: number;
  lastError?: string;
  correlationId?: string;
  createdAt: string;
  updatedAt: string;
  deliveredAt?: string;
}

export interface ProcessedWebhookEventMeta {
  eventKey: string;
  channel?: 'WHATSAPP' | 'TELEGRAM' | 'OUTBOX';
  processedAtMs: number;
  eventTimestampMs?: number;
  expiresAtMs?: number;
}

export interface UnlinkedChannelAttempt {
  id: string;
  channel: 'WHATSAPP' | 'TELEGRAM';
  externalIdHash: string;
  maskedSender: string;
  requestedCampusId?: string;
  requestedName?: string;
  lastMessagePreview: string;
  lastSeenAt: string;
}

export interface WebhookRuntimeState {
  hashSalt: string;
  processedEventIds: Map<string, number>;
  processedEventMeta: Map<string, ProcessedWebhookEventMeta>;
  senderRateLimits: Map<string, number[]>;
  otpChallenges: Map<string, OtpChallengeRecord>;
  channelLinks: Map<string, ChannelLinkRecord>;
  unlinkedAttempts: Map<string, UnlinkedChannelAttempt>;
  usersByUid: Map<string, CampusUser>;
  outboundNotifications: OutboundNotificationRecord[];
  notificationOutbox: Map<string, OutboundQueueJob>;
}

export function createWebhookRuntimeState(seedUsers: CampusUser[] = []): WebhookRuntimeState {
  const usersByUid = new Map<string, CampusUser>();
  for (const u of seedUsers) {
    usersByUid.set(u.uid, { ...u });
  }
  const deterministicSeed =
    process.env.CHANNEL_HASH_SALT ||
    (process.env.SUPABASE_SERVICE_ROLE_KEY
      ? crypto
          .createHmac('sha256', 'sarpras-channel-salt-v1')
          .update(process.env.SUPABASE_SERVICE_ROLE_KEY)
          .digest('hex')
      : crypto.randomBytes(32).toString('hex'));

  return {
    hashSalt: deterministicSeed,
    processedEventIds: new Map(),
    processedEventMeta: new Map(),
    senderRateLimits: new Map(),
    otpChallenges: new Map(),
    channelLinks: new Map(),
    unlinkedAttempts: new Map(),
    usersByUid,
    outboundNotifications: [],
    notificationOutbox: new Map(),
  };
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function timingSafeEqualSha256(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function hashExternalChannelId(
  channel: 'WHATSAPP' | 'TELEGRAM',
  externalId: string,
  salt: string
): string {
  return crypto
    .createHmac('sha256', salt)
    .update(`${channel}:${externalId.trim()}`, 'utf8')
    .digest('hex');
}

function deriveEncryptionKey(secretSeed: string): Buffer {
  const raw =
    process.env.CHANNEL_ENCRYPTION_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ||
    secretSeed;
  return crypto.createHash('sha256').update(`sarpras-ch-enc-v1:${raw}`, 'utf8').digest();
}

export function encryptChannelRecipient(externalId: string, secretSeed: string): string {
  const key = deriveEncryptionKey(secretSeed);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(externalId.trim(), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptChannelRecipient(encrypted: string | undefined, secretSeed: string): string | null {
  if (!encrypted || !encrypted.startsWith('v1:')) return null;
  const parts = encrypted.split(':');
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[1], 'hex');
    const tag = Buffer.from(parts[2], 'hex');
    const data = Buffer.from(parts[3], 'hex');
    const key = deriveEncryptionKey(secretSeed);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function maskExternalSender(externalId: string): string {
  const clean = externalId.trim();
  if (clean.length <= 4) return '****';
  return `${clean.slice(0, 2)}***${clean.slice(-2)}`;
}

// --- Webhook Signature, Secret & Timestamp Replay Verifiers (Fail-Closed) ---

export function verifyTelegramWebhookSecret(
  headerSecret: string | undefined,
  expectedSecret: string | undefined = process.env.TELEGRAM_WEBHOOK_SECRET
): { ok: boolean; statusCode: number; error?: string } {
  const normalizedExpected = normalizeTelegramSecret(expectedSecret);
  if (!normalizedExpected) {
    return {
      ok: false,
      statusCode: 503,
      error: 'TELEGRAM_WEBHOOK_SECRET belum dikonfigurasi di server.',
    };
  }
  if (!headerSecret || !timingSafeEqualSha256(headerSecret.trim(), normalizedExpected)) {
    return {
      ok: false,
      statusCode: 401,
      error: 'Header X-Telegram-Bot-Api-Secret-Token tidak valid atau tidak ditemukan.',
    };
  }
  return { ok: true, statusCode: 200 };
}

export function verifyWhatsAppChallenge(
  params: { mode?: string; verifyToken?: string; challenge?: string },
  expectedVerifyToken: string | undefined = process.env.WHATSAPP_VERIFY_TOKEN
): { ok: boolean; statusCode: number; challenge?: string; error?: string } {
  if (!expectedVerifyToken || !expectedVerifyToken.trim()) {
    return {
      ok: false,
      statusCode: 503,
      error: 'WHATSAPP_VERIFY_TOKEN belum dikonfigurasi di server.',
    };
  }
  if (
    params.mode !== 'subscribe' ||
    !params.verifyToken ||
    !timingSafeEqualSha256(params.verifyToken.trim(), expectedVerifyToken.trim())
  ) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Verifikasi token webhook WhatsApp gagal.',
    };
  }
  const challenge = String(params.challenge ?? '').trim();
  if (!/^[a-zA-Z0-9._-]{1,128}$/.test(challenge)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Parameter hub.challenge tidak valid.',
    };
  }
  return { ok: true, statusCode: 200, challenge };
}

export function verifyWhatsAppHmacSignature(
  rawBody: Buffer | string | undefined,
  signatureHeader: string | undefined,
  appSecret: string | undefined = process.env.WHATSAPP_APP_SECRET
): { ok: boolean; statusCode: number; error?: string } {
  if (!appSecret || !appSecret.trim()) {
    return {
      ok: false,
      statusCode: 503,
      error: 'WHATSAPP_APP_SECRET belum dikonfigurasi di server.',
    };
  }
  if (!rawBody || !signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return {
      ok: false,
      statusCode: 401,
      error: 'Header X-Hub-Signature-256 tidak ditemukan atau format tidak valid.',
    };
  }
  const providedHex = signatureHeader.slice('sha256='.length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(providedHex)) {
    return {
      ok: false,
      statusCode: 401,
      error: 'Format signature HMAC WhatsApp tidak valid.',
    };
  }
  const expectedHex = crypto
    .createHmac('sha256', appSecret.trim())
    .update(rawBody)
    .digest('hex');
  const a = Buffer.from(providedHex, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return {
      ok: false,
      statusCode: 401,
      error: 'Signature X-Hub-Signature-256 webhook WhatsApp tidak cocok.',
    };
  }
  return { ok: true, statusCode: 200 };
}

export function validateWebhookReplayTimestamp(
  eventTimestampMs: number | undefined,
  headerTimestampRaw?: string | undefined,
  maxAgeMs = 10 * 60 * 1000,
  nowMs = Date.now()
): { ok: boolean; statusCode: number; error?: string; resolvedTimestampMs?: number } {
  const maxFutureSkewMs = 2 * 60 * 1000;
  let tsToCheck = eventTimestampMs;

  if (headerTimestampRaw && headerTimestampRaw.trim()) {
    const clean = headerTimestampRaw.trim();
    const numeric = Number(clean);
    let parsedHeaderMs = Number.NaN;
    if (Number.isFinite(numeric) && numeric > 0) {
      parsedHeaderMs = numeric < 1e12 ? numeric * 1000 : numeric;
    } else {
      const isoMs = Date.parse(clean);
      if (Number.isFinite(isoMs)) parsedHeaderMs = isoMs;
    }
    if (!Number.isFinite(parsedHeaderMs) || parsedHeaderMs <= 0) {
      return {
        ok: false,
        statusCode: 401,
        error: 'Header X-Webhook-Timestamp tidak valid.',
      };
    }
    if (nowMs - parsedHeaderMs > maxAgeMs || parsedHeaderMs - nowMs > maxFutureSkewMs) {
      return {
        ok: false,
        statusCode: 401,
        error: 'Replay webhook ditolak: header timestamp di luar jendela toleransi.',
      };
    }
    tsToCheck = tsToCheck ?? parsedHeaderMs;
  }

  if (tsToCheck !== undefined) {
    if (!Number.isFinite(tsToCheck) || tsToCheck <= 0) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Timestamp pesan webhook tidak valid.',
      };
    }
    if (nowMs - tsToCheck > maxAgeMs || tsToCheck - nowMs > maxFutureSkewMs) {
      return {
        ok: false,
        statusCode: 401,
        error: 'Replay webhook ditolak: timestamp event pesan sudah kedaluwarsa.',
      };
    }
  }

  return { ok: true, statusCode: 200, resolvedTimestampMs: tsToCheck };
}

// --- Normalized Incoming Webhook Parsers ---

export interface NormalizedIncomingMessage {
  channel: 'WHATSAPP' | 'TELEGRAM';
  eventKey: string;
  externalId: string;
  text: string;
  messageTimestampMs?: number;
}

export function parseTelegramWebhookUpdate(
  body: unknown
):
  | { ok: true; ignored: true; reason: string }
  | { ok: true; ignored: false; message: NormalizedIncomingMessage }
  | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Payload update Telegram harus berupa objek JSON.' };
  }
  const obj = body as Record<string, unknown>;
  const updateId = obj.update_id;
  if (
    (typeof updateId !== 'number' && typeof updateId !== 'string') ||
    !String(updateId).trim()
  ) {
    return { ok: false, error: 'Field update_id Telegram wajib ada.' };
  }

  const msg = obj.message as Record<string, unknown> | undefined;
  if (!msg || typeof msg !== 'object') {
    return { ok: true, ignored: true, reason: 'Update Telegram non-pesan diabaikan.' };
  }
  const chat = msg.chat as Record<string, unknown> | undefined;
  const text = typeof msg.text === 'string' ? msg.text.trim() : '';
  if (!chat || (typeof chat.id !== 'number' && typeof chat.id !== 'string') || !text) {
    return { ok: true, ignored: true, reason: 'Pesan non-teks Telegram diabaikan.' };
  }

  let messageTimestampMs: number | undefined;
  if (msg.date !== undefined) {
    const rawDate = Number(msg.date);
    if (!Number.isFinite(rawDate) || rawDate <= 0) {
      return { ok: false, error: 'Field message.date Telegram tidak valid.' };
    }
    messageTimestampMs = rawDate < 1e12 ? rawDate * 1000 : rawDate;
  }

  return {
    ok: true,
    ignored: false,
    message: {
      channel: 'TELEGRAM',
      eventKey: `tg:${String(updateId)}`,
      externalId: String(chat.id),
      text: text.slice(0, 1000),
      messageTimestampMs,
    },
  };
}

export function parseWhatsAppWebhookPayload(
  body: unknown
):
  | { ok: true; ignored: true; reason: string }
  | { ok: true; ignored: false; message: NormalizedIncomingMessage }
  | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Payload webhook WhatsApp harus berupa objek JSON.' };
  }
  const obj = body as Record<string, unknown>;
  if (obj.object !== 'whatsapp_business_account' || !Array.isArray(obj.entry)) {
    return { ok: false, error: 'Format objek webhook Meta WhatsApp tidak valid.' };
  }

  const firstEntry = obj.entry[0] as Record<string, unknown> | undefined;
  const firstChange = Array.isArray(firstEntry?.changes)
    ? (firstEntry.changes[0] as Record<string, unknown> | undefined)
    : undefined;
  const value = firstChange?.value as Record<string, unknown> | undefined;
  if (!value || typeof value !== 'object') {
    return { ok: true, ignored: true, reason: 'Event perubahan WhatsApp kosong.' };
  }

  const messages = Array.isArray(value.messages) ? value.messages : [];
  if (messages.length === 0) {
    return { ok: true, ignored: true, reason: 'Status/receipt WhatsApp diabaikan.' };
  }

  const msg = messages[0] as Record<string, unknown>;
  const msgId = typeof msg.id === 'string' ? msg.id.trim() : '';
  const from = typeof msg.from === 'string' ? msg.from.trim() : '';
  const textObj = msg.text as Record<string, unknown> | undefined;
  const textBody = typeof textObj?.body === 'string' ? textObj.body.trim() : '';

  if (!msgId || !from) {
    return { ok: false, error: 'Field id atau from pada pesan WhatsApp tidak lengkap.' };
  }
  if (!textBody) {
    return { ok: true, ignored: true, reason: 'Pesan media/non-teks WhatsApp diabaikan.' };
  }

  let messageTimestampMs: number | undefined;
  if (msg.timestamp !== undefined) {
    const rawTs = Number(msg.timestamp);
    if (!Number.isFinite(rawTs) || rawTs <= 0) {
      return { ok: false, error: 'Field timestamp pesan WhatsApp tidak valid.' };
    }
    messageTimestampMs = rawTs < 1e12 ? rawTs * 1000 : rawTs;
  }

  return {
    ok: true,
    ignored: false,
    message: {
      channel: 'WHATSAPP',
      eventKey: `wa:${msgId}`,
      externalId: from,
      text: textBody.slice(0, 1000),
      messageTimestampMs,
    },
  };
}

// --- OTP Account Linking Engine (Salted Hash + Brute-Force Protection) ---

export function createOtpChallenge(
  state: WebhookRuntimeState,
  params: {
    user: CampusUser;
    channel: 'WHATSAPP' | 'TELEGRAM';
    nowMs?: number;
    maxAttempts?: number;
  }
): { otpCode: string; expiresAtIso: string; challengeId: string } {
  const now = params.nowMs ?? Date.now();
  const otpCode = String(crypto.randomInt(100000, 1000000));
  const challengeId = `otp_${crypto.randomUUID().slice(0, 12)}`;
  const otpSalt = crypto.randomBytes(16).toString('hex');
  const expiresAtMs = now + 10 * 60 * 1000;

  state.usersByUid.set(params.user.uid, { ...params.user });

  // Revoke previous unused challenges for the same user & channel
  for (const [key, ch] of state.otpChallenges.entries()) {
    if (ch.uid === params.user.uid && ch.channel === params.channel && !ch.usedAtMs) {
      state.otpChallenges.delete(key);
    }
  }

  // Clear previous per-UID OTP failure bucket on issuing a fresh challenge
  state.senderRateLimits.delete(`otp_fail_uid:${params.channel}:${params.user.uid}`);

  state.otpChallenges.set(challengeId, {
    id: challengeId,
    uid: params.user.uid,
    campusId: params.user.campusId,
    email: params.user.email,
    channel: params.channel,
    otpSalt,
    otpHash: sha256Hex(`${otpSalt}:${params.channel}:${otpCode}`),
    attemptCount: 0,
    maxAttempts: Math.max(3, params.maxAttempts ?? 5),
    expiresAtMs,
  });

  return {
    otpCode,
    expiresAtIso: new Date(expiresAtMs).toISOString(),
    challengeId,
  };
}

export function parseOtpCommand(text: string): { isCommand: boolean; otpCode?: string; hint?: string } {
  const clean = text.trim();
  const match = clean.match(
    /^\/?(?:verifikasi|link|aktivasi)(?:\s*:\s*|\s+)(?:([^\s<>]+)\s+)?[<\[]?(\d{6})[>\]]?$/i
  );
  if (!match) {
    return { isCommand: false };
  }
  return {
    isCommand: true,
    hint: match[1]?.replace(/^[<\[]|[>\]]$/g, '').trim() || undefined,
    otpCode: match[2],
  };
}

export function parseChannelRegisterCommand(text: string): {
  isCommand: boolean;
  incomplete?: boolean;
  campusId?: string;
  name?: string;
} {
  const clean = text.trim();
  if (/^\/daftar(?:\s*)$/i.test(clean)) {
    return { isCommand: true, incomplete: true };
  }
  const match = clean.match(/^\/daftar\s+[<\[]?([A-Za-z0-9./_-]{3,40})[>\]]?(?:\s+(.{2,100}))?$/i);
  if (!match) {
    if (/^\/daftar\b/i.test(clean)) {
      return { isCommand: true, incomplete: true };
    }
    return { isCommand: false };
  }
  const rawName = match[2]?.replace(/^[<\[]|[>\]]$/g, '').trim();
  return {
    isCommand: true,
    incomplete: false,
    campusId: match[1].trim(),
    name: rawName || undefined,
  };
}

export function getChannelQueueSummary(
  state: WebhookRuntimeState,
  channel: 'WHATSAPP' | 'TELEGRAM'
): {
  linkedUids: string[];
  pendingRequests: UnlinkedChannelAttempt[];
} {
  const linkedUids = Array.from(state.channelLinks.values())
    .filter((l) => l.channel === channel && l.isActive !== false)
    .map((l) => l.uid);
  const pendingRequests = Array.from(state.unlinkedAttempts.values())
    .filter((a) => a.channel === channel)
    .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))
    .slice(0, 25);
  return {
    linkedUids: Array.from(new Set(linkedUids)),
    pendingRequests,
  };
}

function recordOtpFailure(
  state: WebhookRuntimeState,
  bucketKey: string,
  nowMs: number,
  windowMs = 10 * 60 * 1000
): number {
  const recent = (state.senderRateLimits.get(bucketKey) ?? []).filter(
    (ts) => ts >= nowMs - windowMs
  );
  recent.push(nowMs);
  state.senderRateLimits.set(bucketKey, recent);
  return recent.length;
}

function isOtpBucketLocked(
  state: WebhookRuntimeState,
  bucketKey: string,
  nowMs: number,
  maxAttempts = 5,
  windowMs = 10 * 60 * 1000
): boolean {
  const recent = (state.senderRateLimits.get(bucketKey) ?? []).filter(
    (ts) => ts >= nowMs - windowMs
  );
  state.senderRateLimits.set(bucketKey, recent);
  return recent.length >= maxAttempts;
}

function doesOtpMatchChallenge(
  ch: OtpChallengeRecord,
  channel: 'WHATSAPP' | 'TELEGRAM',
  otpCode: string
): boolean {
  const target = ch.otpSalt
    ? sha256Hex(`${ch.otpSalt}:${channel}:${otpCode}`)
    : sha256Hex(`${channel}:${otpCode}`);
  return timingSafeEqualSha256(ch.otpHash, target);
}

export function verifyOtpAndLinkChannel(
  state: WebhookRuntimeState,
  params: {
    channel: 'WHATSAPP' | 'TELEGRAM';
    externalId: string;
    otpCode: string;
    identityHint?: string;
    expectedUid?: string;
    verifiedByUid?: string;
    nowMs?: number;
  }
): { ok: boolean; statusCode?: number; lockedOut?: boolean; message: string; linkedUser?: CampusUser } {
  const now = params.nowMs ?? Date.now();
  const cleanOtp = params.otpCode.trim();
  const externalHash = hashExternalChannelId(params.channel, params.externalId, state.hashSalt);
  const senderFailKey = `otp_fail_sender:${params.channel}:${externalHash}`;
  const uidFailKey = params.expectedUid
    ? `otp_fail_uid:${params.channel}:${params.expectedUid}`
    : undefined;

  if (
    isOtpBucketLocked(state, senderFailKey, now) ||
    (uidFailKey && isOtpBucketLocked(state, uidFailKey, now))
  ) {
    return {
      ok: false,
      statusCode: 429,
      lockedOut: true,
      message:
        'Batas percobaan OTP (5x) terlampaui dan tantangan dinonaktifkan sementara. Minta kode OTP baru melalui dashboard SARPRAS.',
    };
  }

  let matched: OtpChallengeRecord | undefined;
  for (const ch of state.otpChallenges.values()) {
    if (
      ch.channel === params.channel &&
      !ch.usedAtMs &&
      !ch.invalidatedAtMs &&
      doesOtpMatchChallenge(ch, params.channel, cleanOtp)
    ) {
      matched = ch;
      break;
    }
  }

  if (!matched) {
    const senderFails = recordOtpFailure(state, senderFailKey, now);
    let invalidatedChallenge = false;

    for (const ch of state.otpChallenges.values()) {
      if (ch.channel !== params.channel || ch.usedAtMs || ch.invalidatedAtMs) continue;
      const matchesExpectedUid = Boolean(params.expectedUid && ch.uid === params.expectedUid);
      const matchesHint = Boolean(
        params.identityHint &&
          (params.identityHint.toLowerCase() === ch.campusId.toLowerCase() ||
            params.identityHint.toLowerCase() === ch.email.toLowerCase())
      );
      if (matchesExpectedUid || matchesHint) {
        ch.attemptCount += 1;
        if (ch.attemptCount >= (ch.maxAttempts || 5)) {
          ch.invalidatedAtMs = now;
          invalidatedChallenge = true;
        }
      }
    }

    const uidFails = uidFailKey ? recordOtpFailure(state, uidFailKey, now) : 0;
    if (invalidatedChallenge || senderFails >= 5 || uidFails >= 5) {
      return {
        ok: false,
        statusCode: 429,
        lockedOut: true,
        message:
          'Kode OTP tidak cocok dan batas percobaan (5x) telah tercapai. Kode OTP dibatalkan demi keamanan; silakan buat OTP baru.',
      };
    }

    return {
      ok: false,
      statusCode: 400,
      message:
        'Kode OTP verifikasi tidak ditemukan, salah, atau sudah digunakan. Minta kode OTP baru melalui dashboard SARPRAS.',
    };
  }

  if (matched.attemptCount >= (matched.maxAttempts || 5) || matched.invalidatedAtMs) {
    matched.invalidatedAtMs = matched.invalidatedAtMs ?? now;
    return {
      ok: false,
      statusCode: 429,
      lockedOut: true,
      message: 'Kode OTP telah dibatalkan karena melebihi batas percobaan. Silakan buat kode OTP baru.',
    };
  }

  if (params.expectedUid && matched.uid !== params.expectedUid) {
    if (uidFailKey) recordOtpFailure(state, uidFailKey, now);
    recordOtpFailure(state, senderFailKey, now);
    return {
      ok: false,
      statusCode: 400,
      message: 'Kode OTP tersebut bukan milik akun Anda.',
    };
  }

  if (now > matched.expiresAtMs) {
    matched.invalidatedAtMs = now;
    return {
      ok: false,
      statusCode: 400,
      message: 'Kode OTP verifikasi telah kedaluwarsa (batas 10 menit). Silakan buat kode baru.',
    };
  }

  if (params.identityHint) {
    const hint = params.identityHint.toLowerCase();
    if (
      hint !== matched.campusId.toLowerCase() &&
      hint !== matched.email.toLowerCase()
    ) {
      matched.attemptCount += 1;
      if (matched.attemptCount >= (matched.maxAttempts || 5)) {
        matched.invalidatedAtMs = now;
      }
      recordOtpFailure(state, senderFailKey, now);
      return {
        ok: false,
        statusCode: 400,
        message: 'Identitas NIM/NIDN/Email tidak cocok dengan pemilik kode OTP.',
      };
    }
  }

  matched.usedAtMs = now;
  state.senderRateLimits.delete(senderFailKey);
  state.senderRateLimits.delete(`otp_fail_uid:${params.channel}:${matched.uid}`);

  const linkKey = `${params.channel}:${externalHash}`;
  const masked = maskExternalSender(params.externalId);
  const externalIdEnc = encryptChannelRecipient(params.externalId, state.hashSalt);

  // Deactivate/replace older active link records for the same uid+channel so recipient resolution stays canonical
  for (const [oldKey, oldLink] of state.channelLinks.entries()) {
    if (oldLink.uid === matched.uid && oldLink.channel === params.channel && oldKey !== linkKey) {
      state.channelLinks.delete(oldKey);
    }
  }

  const linkRecord: ChannelLinkRecord = {
    channel: params.channel,
    externalIdHash: externalHash,
    externalIdEnc,
    maskedSender: masked,
    uid: matched.uid,
    linkedAt: new Date(now).toISOString(),
    isActive: true,
    verifiedByUid: params.verifiedByUid ?? matched.uid,
  };
  state.channelLinks.set(linkKey, linkRecord);
  state.unlinkedAttempts.delete(linkKey);

  const existingUser = state.usersByUid.get(matched.uid);
  let updatedUser: CampusUser | undefined;
  if (existingUser) {
    updatedUser = {
      ...existingUser,
      whatsappLinked: params.channel === 'WHATSAPP' ? true : existingUser.whatsappLinked,
      telegramLinked: params.channel === 'TELEGRAM' ? true : existingUser.telegramLinked,
    };
    state.usersByUid.set(matched.uid, updatedUser);
  }

  recordOutboundNotification(state, {
    channel: params.channel,
    recipientUid: matched.uid,
    maskedRecipient: masked,
    eventType: 'OTP_LINKED',
    summary: `Akun ${existingUser?.name ?? matched.campusId} berhasil ditautkan ke ${params.channel}.`,
    delivered: false,
    deliveryReason: 'Respon langsung webhook verifikasi OTP.',
    status: 'SENT',
  });

  return {
    ok: true,
    statusCode: 200,
    linkedUser: updatedUser,
    message: `Verifikasi berhasil! Akun ${existingUser?.name ?? matched.campusId} (${matched.campusId}) kini tertaut ke ${params.channel}. Anda dapat mulai mengajukan peminjaman atau mengecek jadwal ruangan.`,
  };
}

export function resolveVerifiedChannelRecipient(
  state: WebhookRuntimeState,
  uid: string,
  channel: 'WHATSAPP' | 'TELEGRAM'
): { linked: boolean; maskedSender?: string; externalRecipientId?: string; reason?: string } {
  let matchedLink: ChannelLinkRecord | undefined;
  for (const link of state.channelLinks.values()) {
    if (link.uid === uid && link.channel === channel && link.isActive !== false && !link.revokedAt) {
      matchedLink = link;
      break;
    }
  }
  if (!matchedLink) {
    return {
      linked: false,
      reason: `Penerima belum menautkan akun ${channel} terverifikasi.`,
    };
  }
  if (!matchedLink.externalIdEnc) {
    return {
      linked: true,
      maskedSender: matchedLink.maskedSender,
      reason: `Tautan ${channel} terverifikasi tercatat (${matchedLink.maskedSender}), namun penerima perlu taut ulang OTP satu kali agar enkripsi tujuan aktif.`,
    };
  }
  const decrypted = decryptChannelRecipient(matchedLink.externalIdEnc, state.hashSalt);
  if (!decrypted) {
    return {
      linked: true,
      maskedSender: matchedLink.maskedSender,
      reason: 'Gagal mendekripsi ID penerima kanal terverifikasi di server.',
    };
  }
  return {
    linked: true,
    maskedSender: matchedLink.maskedSender,
    externalRecipientId: decrypted,
  };
}

// --- Idempotency, Rate Limit & Notification Outbox Helpers ---

export function checkAndMarkIdempotency(
  state: WebhookRuntimeState,
  eventKey: string,
  nowMs = Date.now(),
  meta?: {
    channel?: 'WHATSAPP' | 'TELEGRAM' | 'OUTBOX';
    eventTimestampMs?: number;
    ttlMs?: number;
  }
): boolean {
  if (state.processedEventIds.has(eventKey)) {
    return false;
  }
  state.processedEventIds.set(eventKey, nowMs);
  state.processedEventMeta.set(eventKey, {
    eventKey,
    channel: meta?.channel,
    processedAtMs: nowMs,
    eventTimestampMs: meta?.eventTimestampMs,
    expiresAtMs: nowMs + (meta?.ttlMs ?? 7 * 24 * 60 * 60 * 1000),
  });
  if (state.processedEventIds.size > 5000) {
    const oldestKey = state.processedEventIds.keys().next().value;
    if (oldestKey) {
      state.processedEventIds.delete(oldestKey);
      state.processedEventMeta.delete(oldestKey);
    }
  }
  return true;
}

export function checkSenderRateLimit(
  state: WebhookRuntimeState,
  rateKey: string,
  maxPerMinute = 15,
  nowMs = Date.now()
): boolean {
  const windowStart = nowMs - 60_000;
  const recent = (state.senderRateLimits.get(rateKey) ?? []).filter((ts) => ts >= windowStart);
  if (recent.length >= maxPerMinute) {
    state.senderRateLimits.set(rateKey, recent);
    return false;
  }
  recent.push(nowMs);
  state.senderRateLimits.set(rateKey, recent);
  return true;
}

export function recordOutboundNotification(
  state: WebhookRuntimeState,
  entry: Omit<OutboundNotificationRecord, 'id' | 'createdAt'>
): OutboundNotificationRecord {
  const rec: OutboundNotificationRecord = {
    ...entry,
    id: `ntf_${crypto.randomUUID().slice(0, 10)}`,
    createdAt: new Date().toISOString(),
  };
  state.outboundNotifications.unshift(rec);
  if (state.outboundNotifications.length > 200) {
    state.outboundNotifications.length = 200;
  }
  return rec;
}

export function buildSafeQrNotificationSummary(params: {
  requestNo: string;
  ticketId: string;
  qrToken: string;
  expiresAt: string;
  letterNo?: string;
}): { ok: true; text: string } | { ok: false; error: string } {
  const token = params.qrToken.trim();
  if (!/^SARPRAS-TK-[A-Z0-9]{6,24}$/.test(token)) {
    return {
      ok: false,
      error: 'Token QR tidak memenuhi format opaque aman SARPRAS-TK-*.',
    };
  }
  if (/[@]|\b\d{10,16}\b/.test(token)) {
    return {
      ok: false,
      error: 'Token QR dilarang memuat data pribadi (email/NIK/NIM/telepon).',
    };
  }
  const letterPart = params.letterNo ? ` (Surat: ${params.letterNo})` : '';
  const text = `Permohonan ${params.requestNo}${letterPart} disetujui. Tiket QR ${params.ticketId}: ${token} (berlaku s.d. ${params.expiresAt}). Tunjukkan token/QR ini ke petugas SARPRAS saat serah terima.`;
  return { ok: true, text };
}

export function enqueueOutboundNotification(
  state: WebhookRuntimeState,
  params: {
    channel: 'WHATSAPP' | 'TELEGRAM';
    recipientUid: string;
    maskedRecipient: string;
    eventType: OutboundNotificationRecord['eventType'];
    payloadText: string;
    idempotencyKey?: string;
    qrTicketId?: string;
    maxAttempts?: number;
    correlationId?: string;
    nowMs?: number;
  }
): { ok: true; duplicate: boolean; job: OutboundQueueJob } {
  const nowMs = params.nowMs ?? Date.now();
  const idem = params.idempotencyKey?.trim() || undefined;
  if (idem) {
    for (const existing of state.notificationOutbox.values()) {
      if (existing.idempotencyKey === idem) {
        return { ok: true, duplicate: true, job: existing };
      }
    }
    if (!checkAndMarkIdempotency(state, `outbox:${idem}`, nowMs, { channel: 'OUTBOX' })) {
      const placeholder: OutboundQueueJob = {
        id: `out_${sha256Hex(idem).slice(0, 12)}`,
        idempotencyKey: idem,
        channel: params.channel,
        recipientUid: params.recipientUid,
        maskedRecipient: params.maskedRecipient,
        eventType: params.eventType,
        payloadText: params.payloadText.slice(0, 1000),
        qrTicketId: params.qrTicketId,
        status: 'DELIVERED',
        attemptCount: 1,
        maxAttempts: Math.max(1, params.maxAttempts ?? 4),
        nextRetryAtMs: nowMs,
        correlationId: params.correlationId,
        createdAt: new Date(nowMs).toISOString(),
        updatedAt: new Date(nowMs).toISOString(),
      };
      return { ok: true, duplicate: true, job: placeholder };
    }
  }

  const jobId = `out_${crypto.randomUUID().slice(0, 12)}`;
  const isoNow = new Date(nowMs).toISOString();
  const job: OutboundQueueJob = {
    id: jobId,
    idempotencyKey: idem,
    channel: params.channel,
    recipientUid: params.recipientUid,
    maskedRecipient: params.maskedRecipient,
    eventType: params.eventType,
    payloadText: params.payloadText.slice(0, 1000),
    qrTicketId: params.qrTicketId,
    status: 'QUEUED',
    attemptCount: 0,
    maxAttempts: Math.min(10, Math.max(1, params.maxAttempts ?? 4)),
    nextRetryAtMs: nowMs,
    correlationId: params.correlationId,
    createdAt: isoNow,
    updatedAt: isoNow,
  };
  state.notificationOutbox.set(job.id, job);
  return { ok: true, duplicate: false, job };
}

export async function processNotificationOutboxQueue(
  state: WebhookRuntimeState,
  options?: {
    nowMs?: number;
    limit?: number;
    backoffBaseMs?: number;
    jobIds?: string[];
    telegramBotToken?: string;
    whatsappAccessToken?: string;
    whatsappPhoneNumberId?: string;
    fetchImpl?: typeof fetch;
  }
): Promise<{
  processedCount: number;
  deliveredCount: number;
  retryWaitCount: number;
  deadLetterCount: number;
  jobs: OutboundQueueJob[];
}> {
  const nowMs = options?.nowMs ?? Date.now();
  const limit = Math.max(1, Math.min(50, options?.limit ?? 20));
  const backoffBaseMs = Math.max(1, options?.backoffBaseMs ?? 15_000);
  const idFilter = options?.jobIds ? new Set(options.jobIds) : null;

  const candidates = Array.from(state.notificationOutbox.values())
    .filter((job) => {
      if (idFilter && !idFilter.has(job.id)) return false;
      if (job.status !== 'QUEUED' && job.status !== 'RETRY_WAIT') return false;
      return job.nextRetryAtMs <= nowMs;
    })
    .sort((a, b) => a.nextRetryAtMs - b.nextRetryAtMs)
    .slice(0, limit);

  let deliveredCount = 0;
  let retryWaitCount = 0;
  let deadLetterCount = 0;

  for (const job of candidates) {
    job.status = 'PROCESSING';
    job.lockedAtMs = nowMs;
    job.updatedAt = new Date(nowMs).toISOString();

    const resolved = resolveVerifiedChannelRecipient(state, job.recipientUid, job.channel);
    if (resolved.maskedSender) {
      job.maskedRecipient = resolved.maskedSender;
    }

    if (!resolved.linked || !resolved.externalRecipientId) {
      job.attemptCount += 1;
      job.status = 'DEAD_LETTER';
      job.lockedAtMs = undefined;
      job.lastError = resolved.reason ?? `Penerima belum menautkan akun ${job.channel} terverifikasi.`;
      job.updatedAt = new Date(nowMs).toISOString();
      deadLetterCount += 1;

      recordOutboundNotification(state, {
        outboxId: job.id,
        channel: job.channel,
        recipientUid: job.recipientUid,
        maskedRecipient: job.maskedRecipient,
        eventType: job.eventType,
        summary: job.payloadText.slice(0, 140),
        delivered: false,
        deliveryReason: job.lastError,
        status: 'DEAD_LETTER',
        attemptCount: job.attemptCount,
        correlationId: job.correlationId,
      });
      continue;
    }

    const delivery = await sendOutboundChannelMessage(
      job.channel,
      resolved.externalRecipientId,
      job.payloadText,
      {
        telegramBotToken: options?.telegramBotToken,
        whatsappAccessToken: options?.whatsappAccessToken,
        whatsappPhoneNumberId: options?.whatsappPhoneNumberId,
        fetchImpl: options?.fetchImpl,
      }
    );

    job.attemptCount += 1;
    job.lockedAtMs = undefined;
    job.updatedAt = new Date(nowMs).toISOString();

    if (delivery.delivered) {
      job.status = 'DELIVERED';
      job.lastError = undefined;
      job.deliveredAt = new Date(nowMs).toISOString();
      deliveredCount += 1;

      recordOutboundNotification(state, {
        outboxId: job.id,
        channel: job.channel,
        recipientUid: job.recipientUid,
        maskedRecipient: job.maskedRecipient,
        eventType: job.eventType,
        summary: job.payloadText.slice(0, 140),
        delivered: true,
        deliveryReason: delivery.reason,
        status: 'SENT',
        attemptCount: job.attemptCount,
        correlationId: job.correlationId,
      });
    } else if (job.attemptCount >= job.maxAttempts) {
      job.status = 'DEAD_LETTER';
      job.lastError = delivery.reason;
      deadLetterCount += 1;

      recordOutboundNotification(state, {
        outboxId: job.id,
        channel: job.channel,
        recipientUid: job.recipientUid,
        maskedRecipient: job.maskedRecipient,
        eventType: job.eventType,
        summary: job.payloadText.slice(0, 140),
        delivered: false,
        deliveryReason: `${delivery.reason} (Batas percobaan ${job.maxAttempts}x tercapai -> DEAD_LETTER).`,
        status: 'DEAD_LETTER',
        attemptCount: job.attemptCount,
        correlationId: job.correlationId,
      });
    } else {
      const backoffMs = backoffBaseMs * Math.pow(2, Math.max(0, job.attemptCount - 1));
      job.status = 'RETRY_WAIT';
      job.nextRetryAtMs = nowMs + backoffMs;
      job.lastError = delivery.reason;
      retryWaitCount += 1;

      recordOutboundNotification(state, {
        outboxId: job.id,
        channel: job.channel,
        recipientUid: job.recipientUid,
        maskedRecipient: job.maskedRecipient,
        eventType: job.eventType,
        summary: job.payloadText.slice(0, 140),
        delivered: false,
        deliveryReason: `${delivery.reason} (Retry #${job.attemptCount} dijadwalkan).`,
        status: 'RETRY_WAIT',
        attemptCount: job.attemptCount,
        correlationId: job.correlationId,
      });
    }
  }

  return {
    processedCount: candidates.length,
    deliveredCount,
    retryWaitCount,
    deadLetterCount,
    jobs: candidates,
  };
}

export function retryOutboxJobNow(
  state: WebhookRuntimeState,
  jobId: string,
  nowMs = Date.now()
): { ok: boolean; job?: OutboundQueueJob; error?: string } {
  const job = state.notificationOutbox.get(jobId);
  if (!job) {
    return { ok: false, error: 'Job outbox notifikasi tidak ditemukan.' };
  }
  if (job.status === 'DELIVERED') {
    return { ok: false, error: 'Notifikasi sudah berhasil dikirim (DELIVERED).' };
  }
  if (job.status === 'DEAD_LETTER') {
    job.maxAttempts = Math.max(job.maxAttempts, job.attemptCount + 2);
  }
  job.status = 'QUEUED';
  job.nextRetryAtMs = nowMs;
  job.updatedAt = new Date(nowMs).toISOString();
  return { ok: true, job };
}

/**
 * Dispatches outbound messages to official allowlisted Telegram or Meta WhatsApp Cloud APIs.
 * Never invents delivery success when bot tokens or recipient IDs are unconfigured.
 */
export async function sendOutboundChannelMessage(
  channel: 'WHATSAPP' | 'TELEGRAM',
  externalRecipientId: string,
  text: string,
  options?: {
    telegramBotToken?: string;
    whatsappAccessToken?: string;
    whatsappPhoneNumberId?: string;
    fetchImpl?: typeof fetch;
  }
): Promise<{ delivered: boolean; reason: string }> {
  if (!externalRecipientId || !externalRecipientId.trim()) {
    return {
      delivered: false,
      reason: 'ID tujuan kanal terverifikasi kosong; pengiriman dibatalkan.',
    };
  }
  const fetchFn = options?.fetchImpl ?? fetch;

  if (channel === 'TELEGRAM') {
    const token = normalizeTelegramToken(options?.telegramBotToken ?? process.env.TELEGRAM_BOT_TOKEN);
    if (!token || token === 'MY_TELEGRAM_BOT_TOKEN') {
      return {
        delivered: false,
        reason: 'TELEGRAM_BOT_TOKEN belum dikonfigurasi di secrets server.',
      };
    }
    try {
      const resp = await fetchFn(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: externalRecipientId,
          text: text.slice(0, 4000),
        }),
      });
      return resp.ok
        ? { delivered: true, reason: 'Terkirim via Telegram Bot API.' }
        : { delivered: false, reason: `Telegram Bot API merespons status ${resp.status}.` };
    } catch {
      return { delivered: false, reason: 'Gagal menghubungi Telegram Bot API.' };
    }
  }

  const accessToken = options?.whatsappAccessToken ?? process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneId = options?.whatsappPhoneNumberId ?? process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (
    !accessToken ||
    !accessToken.trim() ||
    !phoneId ||
    !phoneId.trim() ||
    accessToken === 'MY_WHATSAPP_ACCESS_TOKEN'
  ) {
    return {
      delivered: false,
      reason: 'WHATSAPP_ACCESS_TOKEN atau WHATSAPP_PHONE_NUMBER_ID belum dikonfigurasi di secrets server.',
    };
  }

  try {
    const safePhoneId = encodeURIComponent(phoneId.trim());
    const resp = await fetchFn(`https://graph.facebook.com/v21.0/${safePhoneId}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken.trim()}`,
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: externalRecipientId,
        type: 'text',
        text: { body: text.slice(0, 4000) },
      }),
    });
    return resp.ok
      ? { delivered: true, reason: 'Terkirim via WhatsApp Cloud API.' }
      : { delivered: false, reason: `WhatsApp Cloud API merespons status ${resp.status}.` };
  } catch {
    return { delivered: false, reason: 'Gagal menghubungi WhatsApp Cloud API.' };
  }
}

export interface HandleWebhookEventResult {
  ok: boolean;
  statusCode: number;
  duplicate?: boolean;
  linked?: boolean;
  reply: string;
  toolsUsed: string[];
  draft?: {
    draftType: 'BORROW_DRAFT' | 'DAMAGE_DRAFT';
    summary: string;
    payload: Record<string, unknown>;
  };
  delivered: boolean;
  deliveryReason: string;
}

export async function processNormalizedWebhookMessage(
  state: WebhookRuntimeState,
  msg: NormalizedIncomingMessage,
  deps?: {
    assets?: Asset[];
    rooms?: Room[];
    slotLocks?: RoomSlotLock[];
    borrowRequests?: BorrowRequest[];
    apiKey?: string;
    aiClient?: GoogleGenAI;
    deliverOutbound?: boolean;
    fetchImpl?: typeof fetch;
    nowMs?: number;
    maxTimestampAgeMs?: number;
  }
): Promise<HandleWebhookEventResult> {
  const nowMs = deps?.nowMs ?? Date.now();
  const tsCheck = validateWebhookReplayTimestamp(
    msg.messageTimestampMs,
    undefined,
    deps?.maxTimestampAgeMs ?? 10 * 60 * 1000,
    nowMs
  );
  if (!tsCheck.ok) {
    return {
      ok: false,
      statusCode: tsCheck.statusCode,
      reply: tsCheck.error ?? 'Webhook timestamp tidak valid.',
      toolsUsed: ['replay_timestamp_guard'],
      delivered: false,
      deliveryReason: tsCheck.error ?? 'Replay timestamp ditolak.',
    };
  }

  const externalHash = hashExternalChannelId(msg.channel, msg.externalId, state.hashSalt);
  const rateKey = `${msg.channel}:${externalHash}`;
  const masked = maskExternalSender(msg.externalId);

  if (!checkSenderRateLimit(state, rateKey, 15, nowMs)) {
    return {
      ok: false,
      statusCode: 429,
      reply: 'Terlalu banyak pesan dalam 1 menit. Silakan tunggu sebentar sebelum mengirim pesan kembali.',
      toolsUsed: ['rate_limiter'],
      delivered: false,
      deliveryReason: 'Rate limit tercapai.',
    };
  }

  if (
    !checkAndMarkIdempotency(state, msg.eventKey, nowMs, {
      channel: msg.channel,
      eventTimestampMs: msg.messageTimestampMs,
    })
  ) {
    return {
      ok: true,
      statusCode: 200,
      duplicate: true,
      reply: 'Event duplikat diabaikan (idempotent).',
      toolsUsed: ['idempotency_dedup'],
      delivered: false,
      deliveryReason: 'Event duplikat tidak dikirim ulang.',
    };
  }

  // 1. Check OTP verification command first
  const otpCmd = parseOtpCommand(msg.text);
  if (otpCmd.isCommand && otpCmd.otpCode) {
    const linkRes = verifyOtpAndLinkChannel(state, {
      channel: msg.channel,
      externalId: msg.externalId,
      otpCode: otpCmd.otpCode,
      identityHint: otpCmd.hint,
      nowMs,
    });
    const delivery = deps?.deliverOutbound
      ? await sendOutboundChannelMessage(msg.channel, msg.externalId, linkRes.message, {
          fetchImpl: deps.fetchImpl,
        })
      : { delivered: false, reason: 'Mode simulasi / outbound dinonaktifkan.' };

    return {
      ok: true,
      statusCode: 200,
      linked: linkRes.ok,
      reply: linkRes.message,
      toolsUsed: ['otp_channel_link'],
      delivered: delivery.delivered,
      deliveryReason: delivery.reason,
    };
  }

  // 2. Verify channel link & active user account
  const link = state.channelLinks.get(rateKey);
  const linkedUser = link && link.isActive !== false ? state.usersByUid.get(link.uid) : undefined;
  const isLinkedActive = Boolean(linkedUser && linkedUser.accountStatus === 'ACTIVE');

  if (!link || !linkedUser || !isLinkedActive) {
    const isBareVerify = /^\/?(?:verifikasi|link|aktivasi)\b/i.test(msg.text.trim());
    const regCmd = parseChannelRegisterCommand(msg.text);
    const existingAttempt = state.unlinkedAttempts.get(rateKey);
    const safePreview = msg.text.replace(/\s+/g, ' ').trim().slice(0, 120);
    state.unlinkedAttempts.set(rateKey, {
      id: existingAttempt?.id ?? `req_${crypto.randomUUID().slice(0, 8)}`,
      channel: msg.channel,
      externalIdHash: externalHash,
      maskedSender: masked,
      requestedCampusId: (!regCmd.incomplete ? regCmd.campusId : undefined) ?? existingAttempt?.requestedCampusId,
      requestedName: (!regCmd.incomplete ? regCmd.name : undefined) ?? existingAttempt?.requestedName,
      lastMessagePreview: safePreview,
      lastSeenAt: new Date(nowMs).toISOString(),
    });
    if (state.unlinkedAttempts.size > 100) {
      const oldestKey = state.unlinkedAttempts.keys().next().value;
      if (oldestKey) state.unlinkedAttempts.delete(oldestKey);
    }

    let unlinkedReply: string;
    if (isBareVerify) {
      unlinkedReply =
        'Format verifikasi OTP perlu 6 digit angka dari Admin SARPRAS di web. Contoh: "/verifikasi 482910" (tanpa tanda kurung <>).';
    } else if (regCmd.isCommand && regCmd.incomplete) {
      unlinkedReply =
        'Format pendaftaran belum lengkap. Kirim dengan format: "/daftar 2025104012 Ahmad Fauzi" (tanpa tanda kurung <>), lalu tunggu Admin membuat akun & memberi OTP 6 digit.';
    } else if (regCmd.isCommand) {
      unlinkedReply = `Permintaan pendaftaran untuk ${regCmd.name || 'pengguna'} (${regCmd.campusId}) sudah masuk ke antrean Admin SARPRAS di web. Setelah Admin membuat & mengaktifkan akun Anda serta memberi kode OTP 6 digit, balas dengan "/verifikasi KODE_OTP" (contoh: /verifikasi 482910).`;
    } else {
      unlinkedReply =
        'Akun Anda belum tertaut di SARPRAS Universitas Islam KH Achmad Muzakki Syah. Jika akun Anda sudah dibuat & diaktifkan Admin di web, minta OTP 6 digit lalu kirim "/verifikasi KODE_OTP" (contoh: /verifikasi 482910). Jika belum punya akun, kirim "/daftar 2025104012 Nama Lengkap". Bot tidak pernah meminta password.';
    }

    const delivery = deps?.deliverOutbound
      ? await sendOutboundChannelMessage(msg.channel, msg.externalId, unlinkedReply, {
          fetchImpl: deps.fetchImpl,
        })
      : { delivered: false, reason: 'Pengirim belum tertaut.' };
    return {
      ok: true,
      statusCode: 200,
      linked: false,
      reply: unlinkedReply,
      toolsUsed: [regCmd.isCommand ? 'channel_register_request' : 'channel_link_guard'],
      delivered: delivery.delivered,
      deliveryReason: delivery.reason,
    };
  }

  // Refresh encrypted recipient if legacy hydrated row lacked externalIdEnc
  if (!link.externalIdEnc) {
    link.externalIdEnc = encryptChannelRecipient(msg.externalId, state.hashSalt);
  }

  // 3. Route verified message to Stage 7 Gemini Whitelist Engine (NO INITIAL_* mock fallback)
  const aiRes = await runGeminiWhitelistAssistant(
    msg.text,
    {
      actorUser: linkedUser,
      channel: msg.channel as ChannelSource,
      assets: deps?.assets ?? [],
      rooms: deps?.rooms ?? [],
      slotLocks: deps?.slotLocks ?? [],
      borrowRequests: deps?.borrowRequests ?? [],
    },
    {
      apiKey: deps?.apiKey,
      aiClient: deps?.aiClient,
    }
  );

  const finalReply = aiRes.ok
    ? aiRes.reply || 'Permintaan selesai diproses.'
    : `${aiRes.error ?? 'Layanan AI sedang tidak tersedia.'} Gunakan menu terstruktur di dashboard web SARPRAS sebagai jalur darurat.`;

  const delivery = deps?.deliverOutbound
    ? await sendOutboundChannelMessage(msg.channel, msg.externalId, finalReply, {
        fetchImpl: deps.fetchImpl,
      })
    : { delivered: false, reason: 'Mode simulasi / respon sinkron webhook.' };

  recordOutboundNotification(state, {
    channel: msg.channel,
    recipientUid: linkedUser.uid,
    maskedRecipient: masked,
    eventType: 'BOT_REPLY',
    summary: finalReply.slice(0, 140),
    delivered: delivery.delivered,
    deliveryReason: delivery.reason,
    status: delivery.delivered ? 'SENT' : 'QUEUED',
  });

  return {
    ok: true,
    statusCode: 200,
    linked: true,
    reply: finalReply,
    toolsUsed: aiRes.ok ? aiRes.toolsUsed : ['fallback_notice'],
    draft: aiRes.draft,
    delivered: delivery.delivered,
    deliveryReason: delivery.reason,
  };
}

function stripEnvWrappingQuotes(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^['"]|['"]$/g, '').trim();
}

export function normalizeTelegramToken(raw: string | undefined): string {
  let clean = stripEnvWrappingQuotes(raw);
  if (/^bot\d+:/i.test(clean)) {
    clean = clean.slice(3);
  }
  return clean;
}

export function normalizeTelegramSecret(raw: string | undefined): string {
  return stripEnvWrappingQuotes(raw);
}

export async function getTelegramWebhookStatus(options?: {
  telegramBotToken?: string;
  telegramWebhookSecret?: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  botTokenConfigured: boolean;
  webhookSecretConfigured: boolean;
  webhookSecretValid?: boolean;
  botUsername?: string;
  webhookUrl?: string;
  pendingUpdateCount?: number;
  lastErrorMessage?: string;
  error?: string;
}> {
  const token = normalizeTelegramToken(options?.telegramBotToken ?? process.env.TELEGRAM_BOT_TOKEN);
  const secret = normalizeTelegramSecret(options?.telegramWebhookSecret ?? process.env.TELEGRAM_WEBHOOK_SECRET);
  const botTokenConfigured = Boolean(token && token !== 'MY_TELEGRAM_BOT_TOKEN');
  const webhookSecretConfigured = Boolean(secret);
  const webhookSecretValid = /^[A-Za-z0-9_-]{8,256}$/.test(secret);

  if (!botTokenConfigured) {
    return {
      ok: true,
      botTokenConfigured: false,
      webhookSecretConfigured,
      webhookSecretValid,
    };
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  try {
    const encodedToken = encodeURIComponent(token);
    const [meRes, infoRes] = await Promise.all([
      fetchFn(`https://api.telegram.org/bot${encodedToken}/getMe`),
      fetchFn(`https://api.telegram.org/bot${encodedToken}/getWebhookInfo`),
    ]);

    const meJson = (await meRes.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: { username?: string };
      description?: string;
    };
    const infoJson = (await infoRes.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: {
        url?: string;
        pending_update_count?: number;
        last_error_message?: string;
      };
      description?: string;
    };

    if (!meRes.ok || !meJson.ok) {
      const hint =
        meRes.status === 401 || meRes.status === 404
          ? 'Token Bot Telegram tidak valid atau bot lama sudah dihapus di @BotFather. Perbarui TELEGRAM_BOT_TOKEN di Secrets.'
          : meJson.description || 'Token Bot Telegram ditolak oleh Telegram API.';
      return {
        ok: false,
        botTokenConfigured,
        webhookSecretConfigured,
        webhookSecretValid,
        error: hint,
      };
    }

    return {
      ok: true,
      botTokenConfigured,
      webhookSecretConfigured,
      webhookSecretValid,
      botUsername: meJson.result?.username,
      webhookUrl: infoJson.result?.url || '',
      pendingUpdateCount: infoJson.result?.pending_update_count ?? 0,
      lastErrorMessage: infoJson.result?.last_error_message,
    };
  } catch {
    return {
      ok: false,
      botTokenConfigured,
      webhookSecretConfigured,
      webhookSecretValid,
      error: 'Gagal menghubungi Telegram Bot API.',
    };
  }
}

export async function registerTelegramWebhook(params: {
  publicOrigin: string;
  telegramBotToken?: string;
  telegramWebhookSecret?: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  statusCode: number;
  webhookUrl?: string;
  message?: string;
  error?: string;
}> {
  const token = normalizeTelegramToken(params.telegramBotToken ?? process.env.TELEGRAM_BOT_TOKEN);
  const secret = normalizeTelegramSecret(params.telegramWebhookSecret ?? process.env.TELEGRAM_WEBHOOK_SECRET);

  if (!token || token === 'MY_TELEGRAM_BOT_TOKEN') {
    return {
      ok: false,
      statusCode: 400,
      error: 'TELEGRAM_BOT_TOKEN belum diisi pada Secrets server AI Studio (atau server perlu di-publish ulang setelah menyimpan Secret).',
    };
  }
  if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Format TELEGRAM_BOT_TOKEN tidak valid. Salin token persis dari @BotFather (contoh: 123456789:AAH...).',
    };
  }
  if (!secret || secret.length < 8) {
    return {
      ok: false,
      statusCode: 400,
      error: 'TELEGRAM_WEBHOOK_SECRET belum diisi pada Secrets server (minimal 8 karakter).',
    };
  }
  if (!/^[A-Za-z0-9_-]{8,256}$/.test(secret)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'TELEGRAM_WEBHOOK_SECRET hanya boleh berisi huruf, angka, garis bawah (_), dan tanda hubung (-). Hindari spasi atau simbol seperti @/!.',
    };
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(params.publicOrigin.trim());
  } catch {
    return {
      ok: false,
      statusCode: 400,
      error: 'URL aplikasi tidak valid. Masukkan URL lengkap berawalan https://.',
    };
  }

  if (parsedOrigin.protocol !== 'https:') {
    return {
      ok: false,
      statusCode: 400,
      error: 'Webhook Telegram wajib menggunakan URL HTTPS publik (buka lewat link aplikasi yang sudah di-publish).',
    };
  }

  if (parsedOrigin.hostname.startsWith('ais-dev-')) {
    return {
      ok: false,
      statusCode: 400,
      error: 'URL pratinjau pribadi (ais-dev-...) tidak dapat diakses oleh server Telegram. Gunakan URL Shared/Publish Anda (https://ais-pre-...).',
    };
  }

  const webhookUrl = `${parsedOrigin.origin}/api/webhooks/telegram`;
  const fetchFn = params.fetchImpl ?? fetch;

  try {
    const resp = await fetchFn(
      `https://api.telegram.org/bot${encodeURIComponent(token)}/setWebhook`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: webhookUrl,
          secret_token: secret,
          allowed_updates: ['message'],
        }),
      }
    );
    const json = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
    };
    if (!resp.ok || !json.ok) {
      const desc = json.description ? ` (${json.description})` : '';
      const hint =
        resp.status === 401 || resp.status === 404
          ? 'Token bot ditolak Telegram — pastikan Anda memakai token bot baru yang masih aktif di @BotFather.'
          : `Telegram menolak pendaftaran webhook${desc}.`;
      return {
        ok: false,
        statusCode: 502,
        error: hint,
      };
    }
    return {
      ok: true,
      statusCode: 200,
      webhookUrl,
      message: `Webhook Telegram berhasil didaftarkan ke ${webhookUrl}.`,
    };
  } catch {
    return {
      ok: false,
      statusCode: 502,
      error: 'Gagal menghubungi Telegram Bot API saat mendaftarkan webhook.',
    };
  }
}
