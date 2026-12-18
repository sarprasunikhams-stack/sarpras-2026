import {
  getSupabaseClient,
  getSupabaseStatus,
  hydrateSupabaseConfigFromServer,
} from '../supabase';
import type {
  AccountStatus,
  AiConversationLogEntry,
  AiEngineConfig,
  AiKnowledgeDocument,
  AiProviderCatalogItem,
  AiProviderId,
  AiRagCitation,
  AiResponseStyle,
  AiTestConnectionResult,
  AiUsageLogEntry,
  AiUsageMetrics,
  Asset,
  AssetCondition,
  AssetItem,
  AssetMasterRefKind,
  AssetMasterRefs,
  AssetMovement,
  AssetStatus,
  AuditLogEntry,
  BorrowRequest,
  BorrowTransaction,
  CampusIdType,
  CampusUser,
  ChannelSource,
  DamageReport,
  DamageStatus,
  DamageUrgency,
  ProcurementRequest,
  ProcurementVendorQuote,
  QrTicket,
  Room,
  RoomBooking,
  RoomSlotLock,
  RoomStatus,
  StockOpnameRecord,
  UserRole,
} from '../types/sarpras';
import type { SarprasBackupBundle } from '../utils/backupReportEngine';
import type { ImportType } from '../utils/importEngine';
import type { ProcurementDraftInput } from '../utils/procurementEngine';

export interface SupabaseAuthSession {
  uid: string;
  email: string;
  displayName?: string;
  accessToken: string;
}

export interface OperationalSnapshotPayload {
  users: CampusUser[];
  assets: Asset[];
  assetItems: AssetItem[];
  assetMovements?: AssetMovement[];
  assetMasterRefs?: AssetMasterRefs;
  rooms: Room[];
  slotLocks: RoomSlotLock[];
  borrowRequests: BorrowRequest[];
  borrowTransactionsByReq: Record<string, BorrowTransaction>;
  qrTicketsById: Record<string, QrTicket>;
  bookings: RoomBooking[];
  damageReports: DamageReport[];
  procurements: ProcurementRequest[];
  auditLogs: AuditLogEntry[];
  isSeeded: boolean;
}

type JsonObject = Record<string, unknown>;

async function apiRequest<T extends JsonObject = JsonObject>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    token?: string | null;
    body?: unknown;
    fallbackError?: string;
  } = {}
): Promise<{ ok: boolean; status: number; data: T & { ok?: boolean; error?: string; message?: string } }> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  try {
    const res = await fetch(path, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const json = (await res.json().catch(() => ({}))) as T & {
      ok?: boolean;
      error?: string;
      message?: string;
    };
    const ok = Boolean(res.ok && json.ok !== false);
    if (!ok && !json.error && !json.message && options.fallbackError) {
      json.error = options.fallbackError;
    }
    return { ok, status: res.status, data: json };
  } catch {
    return {
      ok: false,
      status: 0,
      data: {
        ok: false,
        error: options.fallbackError || 'Server backend SARPRAS tidak terjangkau saat ini.',
      } as T & { ok?: boolean; error?: string; message?: string },
    };
  }
}

function mapSupabaseSession(session: {
  access_token?: string;
  user?: {
    id?: string;
    email?: string | null;
    user_metadata?: Record<string, unknown>;
  } | null;
} | null): SupabaseAuthSession | null {
  if (!session?.access_token || !session.user?.id) return null;
  const meta = session.user.user_metadata ?? {};
  const displayName =
    typeof meta.full_name === 'string'
      ? meta.full_name
      : typeof meta.name === 'string'
        ? meta.name
        : undefined;
  return {
    uid: session.user.id,
    email: session.user.email || '',
    displayName,
    accessToken: session.access_token,
  };
}

export async function signInWithSupabaseGoogle(): Promise<void> {
  await hydrateSupabaseConfigFromServer();
  const status = getSupabaseStatus();
  if (!status.configured) {
    throw new Error(
      'Konfigurasi Supabase Auth (URL & Anon Key) belum aktif. Gunakan Login ID Kampus (NIM/NIDN/NIY) atau lengkapi konfigurasi Supabase server.'
    );
  }
  const client = getSupabaseClient();
  const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: redirectTo ? { redirectTo } : undefined,
  });
  if (error) {
    throw new Error(error.message || 'Gagal memulai login Google via Supabase Auth.');
  }
}

export async function signOutSupabaseSession(): Promise<void> {
  const status = getSupabaseStatus();
  if (!status.configured) return;
  try {
    await getSupabaseClient().auth.signOut();
  } catch {
    // ignore signOut failure when offline/placeholder
  }
}

export function subscribeSupabaseAuthSession(
  onChange: (session: SupabaseAuthSession | null) => void | Promise<void>
): () => void {
  let disposed = false;
  let subscription: { unsubscribe: () => void } | null = null;

  const init = async () => {
    await hydrateSupabaseConfigFromServer();
    if (disposed) return;

    const status = getSupabaseStatus();
    if (!status.configured) {
      await onChange(null);
      return;
    }

    const client = getSupabaseClient();
    try {
      const { data } = await client.auth.getSession();
      if (!disposed) {
        await onChange(mapSupabaseSession(data.session));
      }
    } catch {
      if (!disposed) {
        await onChange(null);
      }
    }

    const { data: authListener } = client.auth.onAuthStateChange((_event, session) => {
      if (!disposed) {
        void onChange(mapSupabaseSession(session));
      }
    });
    subscription = authListener.subscription;
  };

  void init();

  return () => {
    disposed = true;
    subscription?.unsubscribe();
  };
}

export function subscribeSupabaseOpsRealtime(onTableChange: () => void): () => void {
  const status = getSupabaseStatus();
  if (!status.configured) return () => {};

  const client = getSupabaseClient();
  const tables = [
    'assets',
    'asset_items',
    'rooms',
    'room_slots_locks',
    'borrow_requests',
    'borrow_transactions',
    'qr_tickets',
    'room_bookings',
    'damage_reports',
    'procurement_requests',
    'users',
    'audit_logs',
  ];

  const channel = client.channel(`sarpras-ops-sync-${Date.now()}`);
  for (const table of tables) {
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table },
      () => {
        onTableChange();
      }
    );
  }
  channel.subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}

export async function bootstrapSupabaseUserProfile(token: string): Promise<{
  ok: boolean;
  created?: boolean;
  profile?: CampusUser;
  message?: string;
  error?: string;
}> {
  const res = await apiRequest<{ created?: boolean; profile?: CampusUser }>(
    '/api/auth/supabase/bootstrap-profile',
    {
      method: 'POST',
      token,
      body: {},
      fallbackError: 'Gagal melakukan provisioning profil pengguna Supabase.',
    }
  );
  return {
    ok: res.ok,
    created: res.data.created,
    profile: res.data.profile,
    message: res.data.message,
    error: res.data.error,
  };
}

export async function verifySessionWithServer(
  token: string
): Promise<{ verified: boolean; error?: string; profile?: CampusUser }> {
  const res = await apiRequest<{ profile?: CampusUser }>('/api/auth/verify', {
    method: 'POST',
    token,
    fallbackError: 'Verifikasi token server gagal.',
  });
  return {
    verified: res.ok,
    profile: res.data.profile,
    error: res.ok ? undefined : res.data.error,
  };
}

export async function fetchCampusBootstrapStatus(): Promise<{
  ok: boolean;
  bootstrapPasswordConfigured: boolean;
  requiresEnvPasscode: boolean;
}> {
  const res = await apiRequest<{
    bootstrapPasswordConfigured?: boolean;
    requiresEnvPasscode?: boolean;
  }>('/api/auth/campus/bootstrap-status', {
    fallbackError: 'Gagal memeriksa status bootstrap server.',
  });
  return {
    ok: res.ok,
    bootstrapPasswordConfigured: Boolean(res.data.bootstrapPasswordConfigured),
    requiresEnvPasscode: Boolean(res.data.requiresEnvPasscode),
  };
}

export async function claimCampusBootstrapPassword(payload: {
  campusId: string;
  password: string;
  passcode?: string;
}): Promise<{ ok: boolean; message?: string; error?: string }> {
  const res = await apiRequest('/api/auth/campus/bootstrap-setup', {
    method: 'POST',
    body: payload,
    fallbackError: 'Setup awal password Super Admin gagal.',
  });
  return { ok: res.ok, message: res.data.message, error: res.data.error };
}

export async function loginWithCampusId(payload: {
  campusId: string;
  password: string;
}): Promise<{
  ok: boolean;
  token?: string;
  expiresAtIso?: string;
  profile?: CampusUser;
  error?: string;
}> {
  const res = await apiRequest<{
    token?: string;
    expiresAtIso?: string;
    profile?: CampusUser;
  }>('/api/auth/campus/login', {
    method: 'POST',
    body: payload,
    fallbackError: 'Login identitas kampus gagal.',
  });
  return {
    ok: res.ok,
    token: res.data.token,
    expiresAtIso: res.data.expiresAtIso,
    profile: res.data.profile,
    error: res.data.error,
  };
}

export async function registerWithCampusId(payload: {
  campusId: string;
  campusIdType: CampusIdType;
  category: 'MAHASISWA' | 'DOSEN' | 'STAF';
  name: string;
  unit: string;
  email?: string;
  password: string;
}): Promise<{ ok: boolean; message?: string; error?: string }> {
  const res = await apiRequest('/api/auth/campus/register', {
    method: 'POST',
    body: payload,
    fallbackError: 'Pendaftaran akun kampus gagal.',
  });
  return { ok: res.ok, message: res.data.message, error: res.data.error };
}

export async function resetPasswordWithCode(payload: {
  campusId: string;
  resetCode: string;
  newPassword: string;
}): Promise<{ ok: boolean; message?: string; error?: string }> {
  const res = await apiRequest('/api/auth/campus/reset-password', {
    method: 'POST',
    body: payload,
    fallbackError: 'Reset password gagal.',
  });
  return { ok: res.ok, message: res.data.message, error: res.data.error };
}

export async function changeCampusPassword(
  token: string,
  payload: { currentPassword: string; newPassword: string }
): Promise<{
  ok: boolean;
  token?: string;
  expiresAtIso?: string;
  profile?: CampusUser;
  message?: string;
  error?: string;
}> {
  const res = await apiRequest<{
    token?: string;
    expiresAtIso?: string;
    profile?: CampusUser;
  }>('/api/auth/campus/change-password', {
    method: 'POST',
    token,
    body: payload,
    fallbackError: 'Gagal memperbarui password akun.',
  });
  return {
    ok: res.ok,
    token: res.data.token,
    expiresAtIso: res.data.expiresAtIso,
    profile: res.data.profile,
    message: res.data.message,
    error: res.data.error,
  };
}

export async function bindCampusPassword(
  token: string,
  payload: { newPassword: string; campusId?: string; campusIdType?: CampusIdType }
): Promise<{ ok: boolean; profile?: CampusUser; message?: string; error?: string }> {
  const res = await apiRequest<{ profile?: CampusUser }>('/api/auth/campus/bind-password', {
    method: 'POST',
    token,
    body: payload,
    fallbackError: 'Gagal menautkan password ID kampus.',
  });
  return {
    ok: res.ok,
    profile: res.data.profile,
    message: res.data.message,
    error: res.data.error,
  };
}

export async function requestAdminResetCode(
  token: string,
  targetUid: string
): Promise<{ ok: boolean; resetCode?: string; expiresAtIso?: string; error?: string }> {
  const res = await apiRequest<{ resetCode?: string; expiresAtIso?: string }>(
    '/api/auth/campus/reset-token',
    {
      method: 'POST',
      token,
      body: { targetUid },
      fallbackError: 'Gagal menerbitkan kode reset password.',
    }
  );
  return {
    ok: res.ok,
    resetCode: res.data.resetCode,
    expiresAtIso: res.data.expiresAtIso,
    error: res.data.error,
  };
}

export async function updateCampusAccountStatusOnServer(
  token: string,
  payload: { targetUid: string; accountStatus?: AccountStatus; role?: UserRole }
): Promise<{ ok: boolean; profile?: CampusUser; error?: string }> {
  const res = await apiRequest<{ profile?: CampusUser }>('/api/auth/campus/admin-status', {
    method: 'POST',
    token,
    body: payload,
    fallbackError: 'Gagal memperbarui status/role akun di server.',
  });
  return { ok: res.ok, profile: res.data.profile, error: res.data.error };
}

export async function updateCampusUserProfileOnServer(
  token: string,
  payload: {
    targetUid: string;
    campusId?: string;
    campusIdType?: CampusIdType;
    name?: string;
    email?: string;
    unit?: string;
    role?: UserRole;
  }
): Promise<{ ok: boolean; profile?: CampusUser; message?: string; error?: string }> {
  const res = await apiRequest<{ profile?: CampusUser }>('/api/auth/campus/admin-profile', {
    method: 'POST',
    token,
    body: payload,
    fallbackError: 'Gagal memperbarui profil pengguna di server.',
  });
  return {
    ok: res.ok,
    profile: res.data.profile,
    message: res.data.message,
    error: res.data.error,
  };
}

export async function deleteCampusUserOnServer(
  token: string,
  targetUid: string
): Promise<{ ok: boolean; message?: string; error?: string }> {
  const res = await apiRequest('/api/auth/campus/admin-delete', {
    method: 'POST',
    token,
    body: { targetUid },
    fallbackError: 'Gagal menghapus akun pengguna di server.',
  });
  return { ok: res.ok, message: res.data.message, error: res.data.error };
}

export async function syncCampusDirectoryWithServer(
  token: string,
  users: CampusUser[]
): Promise<{ ok: boolean; error?: string }> {
  const res = await apiRequest('/api/auth/campus/sync-directory', {
    method: 'POST',
    token,
    body: { users },
    fallbackError: 'Gagal menyinkronkan direktori kampus.',
  });
  return { ok: res.ok, error: res.data.error };
}

export async function fetchCampusDirectoryFromServer(
  token: string
): Promise<{ ok: boolean; users?: CampusUser[]; error?: string }> {
  const res = await apiRequest<{ users?: CampusUser[] }>('/api/auth/campus/directory', {
    token,
    fallbackError: 'Gagal memuat direktori akun kampus.',
  });
  return { ok: res.ok, users: res.data.users, error: res.data.error };
}

// --- Operational Snapshot & Seed ---

export async function fetchOperationalSnapshot(
  token: string
): Promise<{ ok: boolean; snapshot?: OperationalSnapshotPayload; error?: string }> {
  const res = await apiRequest<{ snapshot?: OperationalSnapshotPayload }>('/api/data/snapshot', {
    token,
    fallbackError: 'Gagal memuat snapshot operasional dari Supabase.',
  });
  return {
    ok: res.ok,
    snapshot: res.data.snapshot,
    error: res.data.error,
  };
}

export async function seedDemoDataOnServer(
  token: string
): Promise<{ ok: boolean; alreadySeeded?: boolean; message?: string; error?: string }> {
  const res = await apiRequest<{ alreadySeeded?: boolean }>('/api/data/seed-demo', {
    method: 'POST',
    token,
    body: {},
    fallbackError: 'Gagal memuat data dummy ke Supabase.',
  });
  return {
    ok: res.ok,
    alreadySeeded: res.data.alreadySeeded,
    message: res.data.message,
    error: res.data.error,
  };
}

// --- Operational CRUD & Workflows (/api/ops/*) ---

export async function fetchQrTicketById(
  token: string,
  ticketId: string
): Promise<QrTicket | null> {
  const res = await apiRequest<{ ticket?: QrTicket }>(
    `/api/ops/qr-tickets/${encodeURIComponent(ticketId)}`,
    { token }
  );
  return res.ok && res.data.ticket ? res.data.ticket : null;
}

export async function createBorrowOnServer(
  token: string,
  payload: {
    requesterUid?: string;
    requesterName: string;
    requesterCampusId: string;
    requesterIdType: CampusIdType;
    requesterUnit: string;
    channelSource?: ChannelSource;
    assetId: string;
    qty: number;
    startAt: string;
    dueAt: string;
    purpose: string;
    usageLocation: string;
  }
): Promise<{ ok: boolean; request?: BorrowRequest; message: string }> {
  const res = await apiRequest<{ request?: BorrowRequest }>('/api/ops/borrow-requests', {
    method: 'POST',
    token,
    body: payload,
    fallbackError: 'Gagal menyimpan permohonan peminjaman.',
  });
  return {
    ok: res.ok,
    request: res.data.request,
    message: res.data.message || res.data.error || 'Proses selesai.',
  };
}

export async function updateBorrowOnServer(
  token: string,
  id: string,
  payload: {
    requesterName: string;
    requesterCampusId: string;
    requesterIdType: CampusIdType;
    requesterUnit: string;
    assetId: string;
    qty: number;
    startAt: string;
    dueAt: string;
    purpose: string;
    usageLocation: string;
    notes?: string;
  }
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/borrow-requests/${encodeURIComponent(id)}`, {
    method: 'PUT',
    token,
    body: payload,
    fallbackError: 'Gagal memperbarui data peminjaman.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Data peminjaman diperbarui.',
  };
}

export async function deleteBorrowOnServer(
  token: string,
  id: string
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/borrow-requests/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    token,
    fallbackError: 'Gagal menghapus data peminjaman.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Data peminjaman dihapus.',
  };
}

export async function approveBorrowOnServer(
  token: string,
  id: string,
  note: string
): Promise<{ ok: boolean; message: string; ticket?: QrTicket; letterNo?: string }> {
  const res = await apiRequest<{ ticket?: QrTicket; letterNo?: string }>(
    `/api/ops/borrow-requests/${encodeURIComponent(id)}/approve`,
    {
      method: 'POST',
      token,
      body: { note },
      fallbackError: 'Gagal menyetujui permohonan peminjaman.',
    }
  );
  return {
    ok: res.ok,
    ticket: res.data.ticket,
    letterNo: res.data.letterNo,
    message: res.data.message || res.data.error || 'Persetujuan gagal.',
  };
}

export async function rejectBorrowOnServer(
  token: string,
  id: string,
  reason: string
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/borrow-requests/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    token,
    body: { reason },
    fallbackError: 'Gagal menolak permohonan peminjaman.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Permohonan ditolak.',
  };
}

export async function renewBorrowQrTicketOnServer(
  token: string,
  id: string
): Promise<{ ok: boolean; message: string; expiresAt?: string }> {
  const res = await apiRequest<{ expiresAt?: string }>(
    `/api/ops/borrow-requests/${encodeURIComponent(id)}/renew-qr`,
    {
      method: 'POST',
      token,
      body: {},
      fallbackError: 'Gagal memperpanjang masa berlaku tiket QR.',
    }
  );
  return {
    ok: res.ok,
    expiresAt: res.data.expiresAt,
    message: res.data.message || res.data.error || 'Tiket QR diperpanjang.',
  };
}

export async function revokeQrTicketOnServer(
  token: string,
  id: string,
  reason: string
): Promise<{ ok: boolean; message: string; revokedAt?: string }> {
  const res = await apiRequest<{ revokedAt?: string }>(
    `/api/ops/borrow-requests/${encodeURIComponent(id)}/revoke-qr`,
    {
      method: 'POST',
      token,
      body: { reason },
      fallbackError: 'Gagal mencabut tiket QR.',
    }
  );
  return {
    ok: res.ok,
    revokedAt: res.data.revokedAt,
    message: res.data.message || res.data.error || 'Tiket QR dicabut.',
  };
}

export async function handoverBorrowOnServer(
  token: string,
  id: string,
  qrCodeInput: string,
  conditionBefore: string
): Promise<{ ok: boolean; message: string; usedAt?: string; transaction?: BorrowTransaction }> {
  const res = await apiRequest<{ usedAt?: string; transaction?: BorrowTransaction }>(
    `/api/ops/borrow-requests/${encodeURIComponent(id)}/handover`,
    {
      method: 'POST',
      token,
      body: { qrCodeInput, conditionBefore },
      fallbackError: 'Gagal mencatat serah terima aset.',
    }
  );
  return {
    ok: res.ok,
    usedAt: res.data.usedAt,
    transaction: res.data.transaction,
    message: res.data.message || res.data.error || 'Serah terima dicatat.',
  };
}

export async function returnBorrowOnServer(
  token: string,
  id: string,
  conditionAfter: string,
  notes: string,
  qrCodeInput?: string
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/borrow-requests/${encodeURIComponent(id)}/return`, {
    method: 'POST',
    token,
    body: { conditionAfter, notes, qrCodeInput },
    fallbackError: 'Gagal mencatat pengembalian aset.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Pengembalian dicatat.',
  };
}

export async function createBookingOnServer(
  token: string,
  payload: {
    roomId: string;
    requesterName: string;
    requesterUnit: string;
    date: string;
    startTime: string;
    endTime: string;
    purpose: string;
    attendeeCount: number;
    requestedFacilities?: string[];
    channelSource?: ChannelSource;
  }
): Promise<{ ok: boolean; booking?: RoomBooking; message: string }> {
  const res = await apiRequest<{ booking?: RoomBooking }>('/api/ops/bookings', {
    method: 'POST',
    token,
    body: payload,
    fallbackError: 'Gagal mengajukan booking ruangan.',
  });
  return {
    ok: res.ok,
    booking: res.data.booking,
    message: res.data.message || res.data.error || 'Booking diajukan.',
  };
}

export async function updateBookingOnServer(
  token: string,
  id: string,
  payload: {
    roomId: string;
    requesterName: string;
    requesterUnit: string;
    date: string;
    startTime: string;
    endTime: string;
    purpose: string;
    attendeeCount: number;
    requestedFacilities?: string[];
    notes?: string;
  }
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/bookings/${encodeURIComponent(id)}`, {
    method: 'PUT',
    token,
    body: payload,
    fallbackError: 'Gagal memperbarui booking ruangan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Booking diperbarui.',
  };
}

export async function deleteBookingOnServer(
  token: string,
  id: string
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/bookings/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    token,
    fallbackError: 'Gagal menghapus booking ruangan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Booking dihapus.',
  };
}

export async function approveBookingOnServer(
  token: string,
  id: string,
  note: string
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/bookings/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    token,
    body: { note },
    fallbackError: 'Gagal menyetujui booking ruangan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Booking disetujui.',
  };
}

export async function rejectBookingOnServer(
  token: string,
  id: string,
  reason: string
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/bookings/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    token,
    body: { reason },
    fallbackError: 'Gagal menolak booking ruangan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Booking ditolak.',
  };
}

export async function rescheduleBookingOnServer(
  token: string,
  id: string,
  payload: { roomId: string; date: string; startTime: string; endTime: string; reason: string }
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/bookings/${encodeURIComponent(id)}/reschedule`, {
    method: 'POST',
    token,
    body: payload,
    fallbackError: 'Gagal mengubah jadwal booking ruangan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Jadwal booking diubah.',
  };
}

export async function cancelBookingOnServer(
  token: string,
  id: string,
  reason: string
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/bookings/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    token,
    body: { reason },
    fallbackError: 'Gagal membatalkan booking ruangan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Booking dibatalkan.',
  };
}

export async function checkInBookingOnServer(
  token: string,
  id: string,
  qrCodeInput: string,
  conditionBefore?: string
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/bookings/${encodeURIComponent(id)}/check-in`, {
    method: 'POST',
    token,
    body: { qrCodeInput, conditionBefore },
    fallbackError: 'Gagal mencatat check-in ruangan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Check-in ruangan dicatat.',
  };
}

export async function completeBookingOnServer(
  token: string,
  id: string,
  qrCodeInput?: string,
  conditionAfter?: string,
  notes?: string
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/bookings/${encodeURIComponent(id)}/complete`, {
    method: 'POST',
    token,
    body: { qrCodeInput, conditionAfter, notes },
    fallbackError: 'Gagal menyelesaikan pemakaian ruangan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Pemakaian ruangan selesai.',
  };
}

export async function addRoomOnServer(
  token: string,
  payload: Omit<Room, 'id'>
): Promise<{ ok: boolean; room?: Room; message: string }> {
  const res = await apiRequest<{ room?: Room }>('/api/ops/rooms', {
    method: 'POST',
    token,
    body: payload,
    fallbackError: 'Gagal menambahkan ruangan baru.',
  });
  return {
    ok: res.ok,
    room: res.data.room,
    message: res.data.message || res.data.error || 'Ruangan disimpan.',
  };
}

export async function updateRoomOnServer(
  token: string,
  id: string,
  payload: Omit<Room, 'id'>
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/rooms/${encodeURIComponent(id)}`, {
    method: 'PUT',
    token,
    body: payload,
    fallbackError: 'Gagal memperbarui data ruangan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Ruangan diperbarui.',
  };
}

export async function updateRoomStatusOnServer(
  token: string,
  id: string,
  status: RoomStatus
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/rooms/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    token,
    body: { status },
    fallbackError: 'Gagal mengubah status ruangan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Status ruangan diubah.',
  };
}

export async function deleteRoomOnServer(
  token: string,
  id: string
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/rooms/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    token,
    fallbackError: 'Gagal menghapus ruangan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Ruangan dihapus.',
  };
}

export async function addAssetOnServer(
  token: string,
  payload: Omit<Asset, 'id' | 'history'>
): Promise<{ ok: boolean; asset?: Asset; message: string }> {
  const res = await apiRequest<{ asset?: Asset }>('/api/ops/assets', {
    method: 'POST',
    token,
    body: payload,
    fallbackError: 'Gagal menambahkan master aset.',
  });
  return {
    ok: res.ok,
    asset: res.data.asset,
    message: res.data.message || res.data.error || 'Master aset disimpan.',
  };
}

export async function updateAssetOnServer(
  token: string,
  id: string,
  payload: {
    inventoryNo?: string;
    nupReg?: string;
    brandSpec?: string;
    category?: string;
    location: string;
    pic?: string;
    totalQty: number;
    unit?: string;
    unitPrice?: number;
    totalPrice?: number;
    acquisitionYear?: number;
    fundingSource?: string;
    condition: AssetCondition;
    status: AssetStatus;
    description: string;
  }
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/assets/${encodeURIComponent(id)}`, {
    method: 'PUT',
    token,
    body: payload,
    fallbackError: 'Gagal memperbarui master aset.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Master aset diperbarui.',
  };
}

export async function deleteAssetOnServer(
  token: string,
  id: string
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/assets/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    token,
    fallbackError: 'Gagal menghapus master aset.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Master aset dihapus.',
  };
}

export async function addAssetItemOnServer(
  token: string,
  assetId: string,
  item: Omit<AssetItem, 'id' | 'assetId'>
): Promise<{ ok: boolean; item?: AssetItem; message: string }> {
  const res = await apiRequest<{ item?: AssetItem }>('/api/ops/asset-items', {
    method: 'POST',
    token,
    body: { assetId, item },
    fallbackError: 'Gagal menambahkan unit satuan aset.',
  });
  return {
    ok: res.ok,
    item: res.data.item,
    message: res.data.message || res.data.error || 'Unit satuan disimpan.',
  };
}

export async function updateAssetItemOnServer(
  token: string,
  id: string,
  payload: Omit<AssetItem, 'id' | 'assetId'>
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/asset-items/${encodeURIComponent(id)}`, {
    method: 'PUT',
    token,
    body: payload,
    fallbackError: 'Gagal memperbarui unit satuan aset.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Unit satuan diperbarui.',
  };
}

export async function deleteAssetItemOnServer(
  token: string,
  id: string
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/asset-items/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    token,
    fallbackError: 'Gagal menghapus unit satuan aset.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Unit satuan dihapus.',
  };
}

export async function fetchAssetAuditTrailFromServer(
  token: string,
  assetId: string
): Promise<{ ok: boolean; movements?: AssetMovement[]; opnames?: StockOpnameRecord[]; error?: string }> {
  const res = await apiRequest<{ movements?: AssetMovement[]; opnames?: StockOpnameRecord[] }>(
    `/api/ops/assets/${encodeURIComponent(assetId)}/audit-trail`,
    {
      token,
      fallbackError: 'Gagal memuat jejak mutasi dan opname aset.',
    }
  );
  return {
    ok: res.ok,
    movements: res.data.movements,
    opnames: res.data.opnames,
    error: res.data.error,
  };
}

export async function recordStockOpnameOnServer(
  token: string,
  assetId: string,
  payload: {
    physicalTotalQty: number;
    location?: string;
    conditionFound: AssetCondition;
    notes?: string;
  }
): Promise<{ ok: boolean; opname?: StockOpnameRecord; message: string }> {
  const res = await apiRequest<{ opname?: StockOpnameRecord }>(
    `/api/ops/assets/${encodeURIComponent(assetId)}/stock-opname`,
    {
      method: 'POST',
      token,
      body: payload,
      fallbackError: 'Gagal mencatat Stock Opname aset.',
    }
  );
  return {
    ok: res.ok,
    opname: res.data.opname,
    message: res.data.message || res.data.error || 'Stock Opname dicatat.',
  };
}

export async function saveAssetMasterRefsOnServer(
  token: string,
  refs: AssetMasterRefs,
  renameSync?: { kind: AssetMasterRefKind; oldName: string; newName: string }
): Promise<{ ok: boolean; refs?: AssetMasterRefs; updatedAssetsCount?: number; message: string }> {
  const res = await apiRequest<{ refs?: AssetMasterRefs; updatedAssetsCount?: number }>(
    '/api/ops/asset-master-refs',
    {
      method: 'PUT',
      token,
      body: { refs, renameSync },
      fallbackError: 'Gagal menyimpan master Kategori, PIC, dan Ruangan.',
    }
  );
  return {
    ok: res.ok,
    refs: res.data.refs,
    updatedAssetsCount: res.data.updatedAssetsCount,
    message: res.data.message || res.data.error || 'Master referensi aset disimpan.',
  };
}

export async function mutateAssetOnServer(
  token: string,
  assetId: string,
  payload: {
    toLocation: string;
    nextPic?: string;
    nextCondition: AssetCondition;
    nextQty?: number;
    reason: string;
  }
): Promise<{ ok: boolean; asset?: Asset; movement?: AssetMovement; message: string }> {
  const res = await apiRequest<{ asset?: Asset; movement?: AssetMovement }>(
    `/api/ops/assets/${encodeURIComponent(assetId)}/mutate`,
    {
      method: 'POST',
      token,
      body: payload,
      fallbackError: 'Gagal mencatat mutasi barang.',
    }
  );
  return {
    ok: res.ok,
    asset: res.data.asset,
    movement: res.data.movement,
    message: res.data.message || res.data.error || 'Mutasi barang dicatat.',
  };
}

export async function createDamageOnServer(
  token: string,
  payload: {
    assetCode?: string;
    assetOrLocation: string;
    reporterName: string;
    description: string;
    urgency: DamageUrgency;
    estimatedCost?: number;
    photoName?: string;
    photoSizeBytes?: number;
    channelSource?: ChannelSource;
  }
): Promise<{ ok: boolean; report?: DamageReport; message: string }> {
  const res = await apiRequest<{ report?: DamageReport }>('/api/ops/damage-reports', {
    method: 'POST',
    token,
    body: payload,
    fallbackError: 'Gagal membuat laporan kerusakan.',
  });
  return {
    ok: res.ok,
    report: res.data.report,
    message: res.data.message || res.data.error || 'Laporan kerusakan disimpan.',
  };
}

export async function updateDamageOnServer(
  token: string,
  id: string,
  payload: {
    assetCode?: string;
    assetOrLocation: string;
    reporterName: string;
    description: string;
    urgency: DamageUrgency;
  }
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/damage-reports/${encodeURIComponent(id)}`, {
    method: 'PUT',
    token,
    body: payload,
    fallbackError: 'Gagal memperbarui laporan kerusakan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Laporan kerusakan diperbarui.',
  };
}

export async function deleteDamageOnServer(
  token: string,
  id: string
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/damage-reports/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    token,
    fallbackError: 'Gagal menghapus laporan kerusakan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Laporan kerusakan dihapus.',
  };
}

export async function assignDamageStaffOnServer(
  token: string,
  id: string,
  staffUid: string
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/damage-reports/${encodeURIComponent(id)}/assign`, {
    method: 'POST',
    token,
    body: { staffUid },
    fallbackError: 'Gagal menugaskan petugas perbaikan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Petugas ditugaskan.',
  };
}

export async function updateDamageProgressOnServer(
  token: string,
  id: string,
  note: string,
  nextStatus: DamageStatus,
  repairProofName?: string,
  costs?: { estimatedCost?: number; actualCost?: number }
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/damage-reports/${encodeURIComponent(id)}/progress`, {
    method: 'POST',
    token,
    body: {
      note,
      nextStatus,
      repairProofName,
      estimatedCost: costs?.estimatedCost,
      actualCost: costs?.actualCost,
    },
    fallbackError: 'Gagal memperbarui progres laporan kerusakan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Progres diperbarui.',
  };
}

export async function createProcurementOnServer(
  token: string,
  draft: ProcurementDraftInput
): Promise<{ ok: boolean; createdId?: string; message: string }> {
  const res = await apiRequest<{ createdId?: string }>('/api/ops/procurements', {
    method: 'POST',
    token,
    body: draft,
    fallbackError: 'Gagal menyimpan usulan pengadaan.',
  });
  return {
    ok: res.ok,
    createdId: res.data.createdId,
    message: res.data.message || res.data.error || 'Usulan pengadaan disimpan.',
  };
}

export async function updateProcurementOnServer(
  token: string,
  id: string,
  draft: ProcurementDraftInput
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/procurements/${encodeURIComponent(id)}`, {
    method: 'PUT',
    token,
    body: draft,
    fallbackError: 'Gagal memperbarui usulan pengadaan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Usulan pengadaan diperbarui.',
  };
}

export async function deleteProcurementOnServer(
  token: string,
  id: string
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/procurements/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    token,
    fallbackError: 'Gagal menghapus usulan pengadaan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Usulan pengadaan dihapus.',
  };
}

export async function decideProcurementOnServer(
  token: string,
  id: string,
  decision: 'APPROVED' | 'REJECTED',
  approverLabel: string,
  notes: string
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/procurements/${encodeURIComponent(id)}/decide`, {
    method: 'POST',
    token,
    body: { decision, approverLabel, notes },
    fallbackError: 'Gagal mencatat keputusan ACC pimpinan.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Keputusan dicatat.',
  };
}

export async function addProcurementVendorQuoteOnServer(
  token: string,
  id: string,
  quote: ProcurementVendorQuote & { supportingDocument?: string }
): Promise<{ ok: boolean; message: string }> {
  const res = await apiRequest(`/api/ops/procurements/${encodeURIComponent(id)}/vendor-quote`, {
    method: 'POST',
    token,
    body: quote,
    fallbackError: 'Gagal menambahkan penawaran vendor.',
  });
  return {
    ok: res.ok,
    message: res.data.message || res.data.error || 'Penawaran vendor disimpan.',
  };
}

export async function realizeProcurementOnServer(
  token: string,
  id: string,
  realizationInput?: { realizedBudget?: number; realizationNotes?: string }
): Promise<{ ok: boolean; createdAssetCodes?: string[]; realizedBudget?: number; message: string }> {
  const res = await apiRequest<{ createdAssetCodes?: string[]; realizedBudget?: number }>(
    `/api/ops/procurements/${encodeURIComponent(id)}/realize`,
    {
      method: 'POST',
      token,
      body: realizationInput ?? {},
      fallbackError: 'Gagal merealisasikan usulan pengadaan.',
    }
  );
  return {
    ok: res.ok,
    createdAssetCodes: res.data.createdAssetCodes,
    realizedBudget: res.data.realizedBudget,
    message: res.data.message || res.data.error || 'Realisasi dicatat.',
  };
}

export async function createDemoUserOnServer(
  token: string,
  payload: {
    campusId: string;
    campusIdType: CampusIdType;
    name: string;
    email: string;
    unit: string;
    role: 'MAHASISWA' | 'DOSEN' | 'STAF' | 'PETUGAS_SARPRAS';
  }
): Promise<{ ok: boolean; user?: CampusUser; message: string }> {
  const res = await apiRequest<{ user?: CampusUser }>('/api/ops/users/demo', {
    method: 'POST',
    token,
    body: payload,
    fallbackError: 'Gagal menambahkan akun pengguna.',
  });
  return {
    ok: res.ok,
    user: res.data.user,
    message: res.data.message || res.data.error || 'Akun pengguna disimpan.',
  };
}

export async function toggleUserChannelOnServer(
  token: string,
  uid: string,
  channel: 'whatsapp' | 'telegram'
): Promise<{ ok: boolean; user?: CampusUser; message: string }> {
  const res = await apiRequest<{ user?: CampusUser }>(
    `/api/ops/users/${encodeURIComponent(uid)}/toggle-channel`,
    {
      method: 'POST',
      token,
      body: { channel },
      fallbackError: 'Gagal mengubah status tautan kanal.',
    }
  );
  return {
    ok: res.ok,
    user: res.data.user,
    message: res.data.message || res.data.error || 'Tautan kanal diperbarui.',
  };
}

export async function commitImportBatchOnServer(
  token: string,
  type: ImportType,
  validRows: string[][]
): Promise<{ ok: boolean; count?: number; message: string }> {
  const res = await apiRequest<{ count?: number }>('/api/ops/imports/commit', {
    method: 'POST',
    token,
    body: { type, validRows },
    fallbackError: 'Gagal menyimpan batch impor ke Supabase.',
  });
  return {
    ok: res.ok,
    count: res.data.count,
    message: res.data.message || res.data.error || 'Impor selesai.',
  };
}

export async function restoreMasterBackupOnServer(
  token: string,
  bundle: SarprasBackupBundle
): Promise<{ ok: boolean; addedAssets?: number; addedRooms?: number; message: string }> {
  const res = await apiRequest<{ addedAssets?: number; addedRooms?: number }>(
    '/api/ops/backup/restore-master',
    {
      method: 'POST',
      token,
      body: { bundle },
      fallbackError: 'Gagal memulihkan cadangan ke Supabase.',
    }
  );
  return {
    ok: res.ok,
    addedAssets: res.data.addedAssets,
    addedRooms: res.data.addedRooms,
    message: res.data.message || res.data.error || 'Pemulihan selesai.',
  };
}

export async function appendAuditLogOnServer(
  token: string,
  action: string,
  module: string,
  targetNo: string,
  detail: string
): Promise<boolean> {
  const res = await apiRequest('/api/ops/audit-logs', {
    method: 'POST',
    token,
    body: { action, module, targetNo, detail },
  });
  return res.ok;
}

// --- Validation, AI Providers, Channels, Notifications & Backup ---

export async function verifyImportWithServer(
  token: string,
  payload: {
    type: ImportType;
    headers: string[];
    dataRows: string[][];
    mapping: Record<string, number>;
    existingContext: {
      existingCampusIds: string[];
      existingEmails: string[];
      existingAssetCodes: string[];
      existingRoomCodes: string[];
    };
  }
): Promise<{ ok: boolean; error?: string }> {
  try {
    const BATCH_SIZE = 300;
    const runningContext = {
      existingCampusIds:
        payload.type === 'PENGGUNA' ? [...payload.existingContext.existingCampusIds] : [],
      existingEmails:
        payload.type === 'PENGGUNA' ? [...payload.existingContext.existingEmails] : [],
      existingAssetCodes:
        payload.type === 'ASET' ? [...payload.existingContext.existingAssetCodes] : [],
      existingRoomCodes:
        payload.type === 'RUANGAN' ? [...payload.existingContext.existingRoomCodes] : [],
    };

    for (let offset = 0; offset < payload.dataRows.length; offset += BATCH_SIZE) {
      const batchRows = payload.dataRows.slice(offset, offset + BATCH_SIZE);
      const res = await fetch('/api/validate/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          type: payload.type,
          headers: payload.headers,
          dataRows: batchRows,
          mapping: payload.mapping,
          existingContext: runningContext,
        }),
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        return { ok: false, error: errJson.error || 'Validasi impor server ditolak.' };
      }

      const json = (await res.json().catch(() => ({}))) as { validRows?: string[][] };
      const validated = Array.isArray(json.validRows) ? json.validRows : [];
      if (payload.type === 'PENGGUNA') {
        validated.forEach((cols) => {
          if (cols[0]) runningContext.existingCampusIds.push(cols[0]);
          if (cols[3]) runningContext.existingEmails.push(cols[3]);
        });
      } else if (payload.type === 'ASET') {
        validated.forEach((cols) => {
          if (cols[0]) runningContext.existingAssetCodes.push(cols[0]);
        });
      } else {
        validated.forEach((cols) => {
          if (cols[0]) runningContext.existingRoomCodes.push(cols[0]);
        });
      }
    }

    return { ok: true };
  } catch {
    return { ok: false, error: 'Gagal menghubungi server validasi impor.' };
  }
}

export async function fetchAiProvidersFromServer(): Promise<{
  ok: boolean;
  activeConfig?: AiEngineConfig;
  providers?: AiProviderCatalogItem[];
  error?: string;
}> {
  const res = await apiRequest<{
    activeConfig?: AiEngineConfig;
    providers?: AiProviderCatalogItem[];
  }>('/api/ai/providers', {
    fallbackError: 'Gagal memuat daftar engine AI dari server.',
  });
  return {
    ok: res.ok,
    activeConfig: res.data.activeConfig,
    providers: res.data.providers,
    error: res.data.error,
  };
}

export async function updateServerAiProvider(
  token: string,
  config: Partial<AiEngineConfig> & { providerId: AiProviderId }
): Promise<{
  ok: boolean;
  activeConfig?: AiEngineConfig;
  providers?: AiProviderCatalogItem[];
  error?: string;
}> {
  const res = await apiRequest<{
    activeConfig?: AiEngineConfig;
    providers?: AiProviderCatalogItem[];
  }>('/api/ai/provider', {
    method: 'POST',
    token,
    body: config,
    fallbackError: 'Gagal menyimpan pilihan engine AI di server.',
  });
  return {
    ok: res.ok,
    activeConfig: res.data.activeConfig,
    providers: res.data.providers,
    error: res.data.error,
  };
}

export async function testServerAiConnection(
  token: string,
  params: { providerId: AiProviderId; modelId?: string; timeoutMs?: number }
): Promise<AiTestConnectionResult> {
  const res = await apiRequest<{
    providerId?: AiProviderId;
    modelId?: string;
    latencyMs?: number;
    configured?: boolean;
    capabilities?: AiTestConnectionResult['capabilities'];
    errorCode?: string;
    message?: string;
    error?: string;
  }>('/api/ai/test-connection', {
    method: 'POST',
    token,
    body: params,
    fallbackError: 'Gagal menguji koneksi nyata ke provider AI.',
  });
  return {
    ok: res.ok,
    statusCode: res.status || (res.ok ? 200 : 502),
    providerId: res.data.providerId ?? params.providerId,
    modelId: res.data.modelId ?? params.modelId ?? '',
    latencyMs: res.data.latencyMs ?? 0,
    configured: Boolean(res.data.configured),
    capabilities: res.data.capabilities ?? {
      chat: true,
      streaming: false,
      tools: false,
      jsonOutput: false,
      vision: false,
      embedding: false,
    },
    errorCode: res.data.errorCode,
    message:
      res.data.message ||
      res.data.error ||
      (res.ok ? 'Koneksi provider AI berhasil.' : 'Uji koneksi provider AI gagal.'),
  };
}

export async function fetchAiUsageSummaryFromServer(token: string): Promise<{
  ok: boolean;
  summary?: {
    totalCalls: number;
    successCalls: number;
    fallbackCalls: number;
    totalTokens: number;
    estimatedCostUsd: number;
    avgLatencyMs: number;
    recentLogs: AiUsageLogEntry[];
  };
  error?: string;
}> {
  const res = await apiRequest<{
    summary?: {
      totalCalls: number;
      successCalls: number;
      fallbackCalls: number;
      totalTokens: number;
      estimatedCostUsd: number;
      avgLatencyMs: number;
      recentLogs: AiUsageLogEntry[];
    };
  }>('/api/ai/usage', {
    token,
    fallbackError: 'Gagal memuat ringkasan penggunaan AI.',
  });
  return { ok: res.ok, summary: res.data.summary, error: res.data.error };
}

export async function fetchAiKnowledgeDocsFromServer(
  token: string,
  includeAll = false
): Promise<{ ok: boolean; documents?: AiKnowledgeDocument[]; error?: string }> {
  const res = await apiRequest<{ documents?: AiKnowledgeDocument[] }>(
    `/api/ai/knowledge${includeAll ? '?includeAll=true' : ''}`,
    {
      token,
      fallbackError: 'Gagal memuat dokumen pengetahuan RAG.',
    }
  );
  return { ok: res.ok, documents: res.data.documents, error: res.data.error };
}

export async function saveAiKnowledgeDocOnServer(
  token: string,
  doc: Partial<AiKnowledgeDocument> & { title: string; content: string }
): Promise<{ ok: boolean; document?: AiKnowledgeDocument; chunkCount?: number; error?: string }> {
  const res = await apiRequest<{ document?: AiKnowledgeDocument; chunkCount?: number }>(
    '/api/ai/knowledge',
    {
      method: 'POST',
      token,
      body: doc,
      fallbackError: 'Gagal menyimpan dokumen pengetahuan RAG.',
    }
  );
  return {
    ok: res.ok,
    document: res.data.document,
    chunkCount: res.data.chunkCount,
    error: res.data.error,
  };
}

export async function fetchAiConversationsFromServer(
  token: string
): Promise<{ ok: boolean; conversations?: AiConversationLogEntry[]; error?: string }> {
  const res = await apiRequest<{ conversations?: AiConversationLogEntry[] }>(
    '/api/ai/conversations',
    {
      token,
      fallbackError: 'Gagal memuat riwayat percakapan AI.',
    }
  );
  return { ok: res.ok, conversations: res.data.conversations, error: res.data.error };
}

export async function submitAiFeedbackOnServer(
  token: string,
  params: { conversationId: string; rating: number; feedbackText?: string }
): Promise<{ ok: boolean; error?: string }> {
  const res = await apiRequest('/api/ai/feedback', {
    method: 'POST',
    token,
    body: params,
    fallbackError: 'Gagal menyimpan feedback AI.',
  });
  return { ok: res.ok, error: res.data.error };
}

export async function askServerGeminiAssistant(
  token: string,
  payload: {
    message: string;
    channel: ChannelSource;
    simulateFailure?: boolean;
    providerId?: AiProviderId;
    modelId?: string;
    responseStyle?: AiResponseStyle;
    actorUser?: CampusUser;
  }
): Promise<{
  ok: boolean;
  reply?: string;
  toolsUsed?: string[];
  draft?: {
    draftType: 'BORROW_DRAFT' | 'DAMAGE_DRAFT';
    summary: string;
    payload: Record<string, unknown>;
  };
  citations?: AiRagCitation[];
  usage?: AiUsageMetrics;
  conversationId?: string;
  fallbackUsed?: boolean;
  fallbackFromProvider?: AiProviderId;
  fallbackRecommended?: boolean;
  providerId?: AiProviderId;
  providerLabel?: string;
  modelId?: string;
  errorCode?: string;
  error?: string;
}> {
  const res = await apiRequest<{
    reply?: string;
    toolsUsed?: string[];
    draft?: {
      draftType: 'BORROW_DRAFT' | 'DAMAGE_DRAFT';
      summary: string;
      payload: Record<string, unknown>;
    };
    citations?: AiRagCitation[];
    usage?: AiUsageMetrics;
    conversationId?: string;
    fallbackUsed?: boolean;
    fallbackFromProvider?: AiProviderId;
    fallbackRecommended?: boolean;
    providerId?: AiProviderId;
    providerLabel?: string;
    modelId?: string;
    errorCode?: string;
  }>('/api/ai/assistant', {
    method: 'POST',
    token,
    body: {
      message: payload.message,
      channel: payload.channel,
      simulateFailure: payload.simulateFailure,
      providerId: payload.providerId,
      modelId: payload.modelId,
      responseStyle: payload.responseStyle,
    },
    fallbackError: 'Gagal memanggil asisten AI di server.',
  });
  return {
    ok: res.ok,
    reply: res.data.reply,
    toolsUsed: res.data.toolsUsed,
    draft: res.data.draft,
    citations: res.data.citations,
    usage: res.data.usage,
    conversationId: res.data.conversationId,
    fallbackUsed: res.data.fallbackUsed,
    fallbackFromProvider: res.data.fallbackFromProvider,
    fallbackRecommended: res.status === 0 ? true : res.data.fallbackRecommended,
    providerId: res.data.providerId,
    providerLabel: res.data.providerLabel,
    modelId: res.data.modelId,
    errorCode: res.data.errorCode,
    error: res.data.error,
  };
}

export async function summarizeRequestWithServerGemini(
  token: string,
  actorRole: UserRole,
  req: BorrowRequest
): Promise<{ ok: boolean; summary?: string; error?: string }> {
  const res = await apiRequest<{ summary?: string }>('/api/ai/summarize-request', {
    method: 'POST',
    token,
    body: {
      actorRole,
      requestNo: req.requestNo,
      items: req.items.map((i) => ({ assetName: i.assetName, qty: i.qty })),
      startAt: req.startAt,
      dueAt: req.dueAt,
      purpose: req.purpose,
      usageLocation: req.usageLocation,
      requesterUnit: req.requesterUnit,
      status: req.status,
    },
    fallbackError: 'Gagal merangkum permohonan.',
  });
  return { ok: res.ok, summary: res.data.summary, error: res.data.error };
}

export async function requestChannelOtpChallenge(
  token: string,
  params: {
    channel: 'WHATSAPP' | 'TELEGRAM';
    actorRole: UserRole;
    targetUser: CampusUser;
  }
): Promise<{
  ok: boolean;
  otpCode?: string;
  expiresAtIso?: string;
  instruction?: string;
  error?: string;
}> {
  const res = await apiRequest<{
    otpCode?: string;
    expiresAtIso?: string;
    instruction?: string;
  }>('/api/channels/link-challenge', {
    method: 'POST',
    token,
    body: params,
    fallbackError: 'Gagal membuat kode OTP tautan kanal.',
  });
  return {
    ok: res.ok,
    otpCode: res.data.otpCode,
    expiresAtIso: res.data.expiresAtIso,
    instruction: res.data.instruction,
    error: res.data.error,
  };
}

export async function fetchTelegramStatusFromServer(
  token: string,
  actorRole: UserRole
): Promise<{
  ok: boolean;
  botTokenConfigured?: boolean;
  webhookSecretConfigured?: boolean;
  webhookSecretValid?: boolean;
  botUsername?: string;
  webhookUrl?: string;
  pendingUpdateCount?: number;
  lastErrorMessage?: string;
  linkedUids?: string[];
  pendingRequests?: {
    id: string;
    channel: 'WHATSAPP' | 'TELEGRAM';
    externalIdHash: string;
    maskedSender: string;
    requestedCampusId?: string;
    requestedName?: string;
    lastMessagePreview: string;
    lastSeenAt: string;
  }[];
  error?: string;
}> {
  const res = await apiRequest<{
    botTokenConfigured?: boolean;
    webhookSecretConfigured?: boolean;
    webhookSecretValid?: boolean;
    botUsername?: string;
    webhookUrl?: string;
    pendingUpdateCount?: number;
    lastErrorMessage?: string;
    linkedUids?: string[];
    pendingRequests?: {
      id: string;
      channel: 'WHATSAPP' | 'TELEGRAM';
      externalIdHash: string;
      maskedSender: string;
      requestedCampusId?: string;
      requestedName?: string;
      lastMessagePreview: string;
      lastSeenAt: string;
    }[];
  }>(`/api/channels/telegram/status?actorRole=${encodeURIComponent(actorRole)}`, {
    token,
    fallbackError: 'Gagal memeriksa status Bot Telegram.',
  });
  return {
    ok: res.ok,
    botTokenConfigured: res.data.botTokenConfigured,
    webhookSecretConfigured: res.data.webhookSecretConfigured,
    webhookSecretValid: res.data.webhookSecretValid,
    botUsername: res.data.botUsername,
    webhookUrl: res.data.webhookUrl,
    pendingUpdateCount: res.data.pendingUpdateCount,
    lastErrorMessage: res.data.lastErrorMessage,
    linkedUids: res.data.linkedUids,
    pendingRequests: res.data.pendingRequests,
    error: res.data.error,
  };
}

export async function setupTelegramWebhookOnServer(
  token: string,
  params: { actorRole: UserRole; publicOrigin: string }
): Promise<{ ok: boolean; webhookUrl?: string; message?: string; error?: string }> {
  const res = await apiRequest<{ webhookUrl?: string }>('/api/channels/telegram/setup-webhook', {
    method: 'POST',
    token,
    body: params,
    fallbackError: 'Gagal mendaftarkan webhook Telegram.',
  });
  return {
    ok: res.ok,
    webhookUrl: res.data.webhookUrl,
    message: res.data.message,
    error: res.data.error,
  };
}

export async function verifyChannelOtpOnServer(
  token: string,
  params: {
    channel: 'WHATSAPP' | 'TELEGRAM';
    otpCode: string;
    externalSenderHint?: string;
    identityHint?: string;
  }
): Promise<{ ok: boolean; message?: string; maskedSender?: string; error?: string }> {
  const res = await apiRequest<{ maskedSender?: string }>('/api/channels/verify-otp', {
    method: 'POST',
    token,
    body: params,
    fallbackError: 'Verifikasi OTP kanal gagal.',
  });
  return {
    ok: res.ok,
    message: res.data.message,
    maskedSender: res.data.maskedSender,
    error: res.data.error,
  };
}

export async function dispatchChannelNotification(
  token: string,
  params: {
    actorRole: UserRole;
    channel: 'WHATSAPP' | 'TELEGRAM';
    recipientUid: string;
    eventType: 'BORROW_DECISION' | 'QR_ISSUED' | 'BOOKING_DECISION' | 'DAMAGE_UPDATE';
    summary: string;
    idempotencyKey?: string;
    qrTicketId?: string;
    qrToken?: string;
    qrExpiresAt?: string;
    requestNo?: string;
    letterNo?: string;
  }
): Promise<{ ok: boolean; duplicate?: boolean; delivered?: boolean; reason?: string }> {
  const res = await apiRequest<{
    duplicate?: boolean;
    notification?: { delivered?: boolean; deliveryReason?: string };
  }>('/api/notifications/dispatch', {
    method: 'POST',
    token,
    body: params,
  });
  return {
    ok: res.ok,
    duplicate: res.data.duplicate,
    delivered: res.data.notification?.delivered,
    reason: res.data.notification?.deliveryReason || res.data.error,
  };
}

export async function fetchNotificationOutboxFromServer(token: string): Promise<{
  ok: boolean;
  counts?: { queued: number; retryWait: number; delivered: number; deadLetter: number };
  jobs?: Array<{
    id: string;
    channel: 'WHATSAPP' | 'TELEGRAM';
    recipientUid: string;
    maskedRecipient: string;
    eventType: string;
    status: string;
    attemptCount: number;
    maxAttempts: number;
    lastError?: string;
    createdAt: string;
  }>;
  error?: string;
}> {
  const res = await apiRequest<{
    counts?: { queued: number; retryWait: number; delivered: number; deadLetter: number };
    jobs?: Array<{
      id: string;
      channel: 'WHATSAPP' | 'TELEGRAM';
      recipientUid: string;
      maskedRecipient: string;
      eventType: string;
      status: string;
      attemptCount: number;
      maxAttempts: number;
      lastError?: string;
      createdAt: string;
    }>;
  }>('/api/notifications/outbox', {
    token,
    fallbackError: 'Gagal memuat antrean outbox notifikasi.',
  });
  return {
    ok: res.ok,
    counts: res.data.counts,
    jobs: res.data.jobs,
    error: res.data.error,
  };
}

export async function retryNotificationOutboxOnServer(
  token: string,
  params?: { jobId?: string; forceNow?: boolean }
): Promise<{
  ok: boolean;
  processedCount?: number;
  deliveredCount?: number;
  retryWaitCount?: number;
  deadLetterCount?: number;
  error?: string;
}> {
  const res = await apiRequest<{
    processedCount?: number;
    deliveredCount?: number;
    retryWaitCount?: number;
    deadLetterCount?: number;
  }>('/api/notifications/outbox/retry', {
    method: 'POST',
    token,
    body: params ?? {},
    fallbackError: 'Gagal memproses ulang antrean outbox.',
  });
  return {
    ok: res.ok,
    processedCount: res.data.processedCount,
    deliveredCount: res.data.deliveredCount,
    retryWaitCount: res.data.retryWaitCount,
    deadLetterCount: res.data.deadLetterCount,
    error: res.data.error,
  };
}

export async function exportBackupWithServer(
  token: string,
  params: {
    actorRole: UserRole;
    actorName: string;
    data: {
      users: CampusUser[];
      assets: Asset[];
      assetItems: AssetItem[];
      rooms: Room[];
      bookings: RoomBooking[];
      borrowRequests: BorrowRequest[];
      damageReports: DamageReport[];
      procurements?: ProcurementRequest[];
    };
  }
): Promise<{ ok: boolean; bundle?: unknown; error?: string }> {
  const res = await apiRequest<{ bundle?: unknown }>('/api/backup/export', {
    method: 'POST',
    token,
    body: params,
    fallbackError: 'Gagal mengekspor cadangan dari server.',
  });
  return { ok: res.ok, bundle: res.data.bundle, error: res.data.error };
}

export async function verifyRestoreBackupWithServer(
  token: string,
  params: { actorRole: UserRole; rawJsonText: string }
): Promise<{ ok: boolean; bundle?: unknown; error?: string }> {
  const res = await apiRequest<{ bundle?: unknown }>('/api/backup/verify-restore', {
    method: 'POST',
    token,
    body: params,
    fallbackError: 'Verifikasi file cadangan ditolak server.',
  });
  return { ok: res.ok, bundle: res.data.bundle, error: res.data.error };
}
