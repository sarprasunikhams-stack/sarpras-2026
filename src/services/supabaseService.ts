import { getSupabaseStatus, hydrateSupabaseConfigFromServer, supabase } from '../supabase.ts';
import {
  INITIAL_ASSETS,
  INITIAL_ASSET_ITEMS,
  INITIAL_BOOKINGS,
  INITIAL_BORROW_REQUESTS,
  INITIAL_DAMAGE_REPORTS,
  INITIAL_PROCUREMENT_REQUESTS,
  INITIAL_ROOMS,
  INITIAL_SLOT_LOCKS,
  INITIAL_USERS,
} from '../data/mockData.ts';
import type {
  Asset,
  AssetItem,
  AuditLogEntry,
  BorrowRequest,
  CampusUser,
  DamageReport,
  ProcurementRequest,
  Room,
  RoomBooking,
  RoomSlotLock,
} from '../types/sarpras.ts';
import {
  type ReportCategory,
  type SarprasBackupBundle,
  buildOperationalCsvReport,
  createSarprasBackupBundle,
} from '../utils/backupReportEngine.ts';
import { buildSlotLockDocId, expandTimeRangeToSlotKeys } from '../utils/roomBookingEngine.ts';

/**
 * Full Supabase Database & Storage Service Layer for SARPRAS UNIKHAMS
 */

export const SUPABASE_EXPORT_BUCKET = 'sarpras-exports';

export interface SupabaseQueryResult<T = unknown> {
  data?: T | null;
  error?: { message?: string; code?: string; statusCode?: string | number } | null;
}

export interface SupabaseExportClient {
  from: (table: string) => {
    select: (columns?: string) => any;
    upsert: (values: any, options?: { onConflict?: string }) => Promise<SupabaseQueryResult>;
    insert: (values: any) => Promise<SupabaseQueryResult>;
  };
  storage: {
    from: (bucket: string) => {
      upload: (
        path: string,
        fileBody: Blob | Uint8Array | string,
        options?: { contentType?: string; upsert?: boolean }
      ) => Promise<SupabaseQueryResult<{ path?: string }>>;
      getPublicUrl?: (path: string) => { data: { publicUrl: string } };
      createSignedUrl?: (
        path: string,
        expiresIn: number
      ) => Promise<SupabaseQueryResult<{ signedUrl: string }>>;
      list?: (path?: string, options?: { limit?: number }) => Promise<SupabaseQueryResult<any[]>>;
    };
  };
}

export interface SupabaseSyncDataset {
  users: CampusUser[];
  assets: Asset[];
  assetItems: AssetItem[];
  rooms: Room[];
  bookings: RoomBooking[];
  slotLocks?: RoomSlotLock[];
  borrowRequests: BorrowRequest[];
  damageReports: DamageReport[];
  procurements?: ProcurementRequest[];
  auditLogs?: AuditLogEntry[];
}

export interface SupabaseSyncTableCounts {
  users: number;
  assets: number;
  asset_items: number;
  rooms: number;
  borrow_requests: number;
  room_bookings: number;
  room_slots_locks: number;
  damage_reports: number;
  procurement_requests: number;
  audit_logs: number;
}

export interface SupabaseStorageUploadResult {
  ok: boolean;
  bucket: string;
  path?: string;
  signedUrl?: string;
  publicUrl?: string;
  needsSchemaSetup?: boolean;
  error?: string;
}

export interface SupabaseSyncResult {
  ok: boolean;
  syncedCounts: SupabaseSyncTableCounts;
  tableErrors: Record<string, string>;
  needsSchemaSetup: boolean;
  message: string;
}

export interface SupabaseCsvExportResult {
  ok: boolean;
  filename: string;
  rowCount: number;
  bucket: string;
  storagePath?: string;
  publicUrl?: string;
  needsSchemaSetup?: boolean;
  metadataWarning?: string;
  message: string;
  error?: string;
}

export interface SupabaseBackupExportResult {
  ok: boolean;
  storageOk: boolean;
  dbSyncOk: boolean;
  bucket: string;
  filename: string;
  storagePath?: string;
  publicUrl?: string;
  checksumSha256?: string;
  syncedCounts: SupabaseSyncTableCounts;
  tableErrors: Record<string, string>;
  storageError?: string;
  needsSchemaSetup: boolean;
  message: string;
}

export function classifySupabaseError(rawMessage: string): {
  needsSchemaSetup: boolean;
  friendlyMessage: string;
} {
  const msg = rawMessage || 'Terjadi kesalahan pada koneksi Supabase.';
  const lower = msg.toLowerCase();

  if (lower.includes('bucket not found')) {
    return {
      needsSchemaSetup: true,
      friendlyMessage:
        `Bucket Storage "${SUPABASE_EXPORT_BUCKET}" belum dibuat di Supabase. Unduh & jalankan file Skema SQL (.sql) pada SQL Editor Supabase Anda.`,
    };
  }

  if (
    lower.includes('does not exist') ||
    lower.includes('42p01') ||
    lower.includes('pgrst205') ||
    lower.includes('could not find the table')
  ) {
    return {
      needsSchemaSetup: true,
      friendlyMessage:
        'Tabel database SARPRAS belum tersedia di Supabase. Unduh & jalankan file Skema SQL (.sql) di SQL Editor Supabase terlebih dahulu.',
    };
  }

  if (
    lower.includes('row-level security') ||
    lower.includes('42501') ||
    lower.includes('permission denied') ||
    lower.includes('unauthorized')
  ) {
    return {
      needsSchemaSetup: true,
      friendlyMessage:
        'Akses ditolak kebijakan RLS Supabase. Pastikan policy RLS Storage & tabel pada Skema SQL sudah dijalankan (atau periksa Anon Key Anda).',
    };
  }

  if (lower.includes('invalid api key') || lower.includes('jwt')) {
    return {
      needsSchemaSetup: false,
      friendlyMessage:
        'Kunci API Supabase tidak valid atau kedaluwarsa. Periksa kembali URL Project dan Anon Key Supabase Anda.',
    };
  }

  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('enotfound')) {
    return {
      needsSchemaSetup: false,
      friendlyMessage:
        'Gagal menghubungi server Supabase. Periksa koneksi internet dan pastikan Project URL Supabase diawali https:// dan valid.',
    };
  }

  return {
    needsSchemaSetup: false,
    friendlyMessage: msg,
  };
}

function makeTimestampSlug(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

function toUploadBody(content: string, contentType: string): Blob | Uint8Array {
  if (typeof Blob !== 'undefined') {
    return new Blob([content], { type: contentType });
  }
  return new TextEncoder().encode(content);
}

async function ensureClientConfiguredAsync(
  customClient?: SupabaseExportClient
): Promise<{ ok: boolean; error?: string }> {
  if (customClient) return { ok: true };
  let status = getSupabaseStatus();
  if (!status.configured) {
    await hydrateSupabaseConfigFromServer();
    status = getSupabaseStatus();
  }
  if (!status.configured) {
    return {
      ok: false,
      error:
        'Konfigurasi Supabase (URL & Anon Key) belum terdeteksi di browser maupun Environment/Secret server. Masukkan kredensial Supabase melalui tombol Atur Koneksi di panel ini atau isi VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY.',
    };
  }
  return { ok: true };
}

export interface SupabaseConnectionTestResult {
  ok: boolean;
  configured: boolean;
  source: 'BROWSER_STORAGE' | 'ENVIRONMENT' | 'UNCONFIGURED';
  url: string;
  tablesReady: boolean;
  bucketReady: boolean;
  needsSchemaSetup: boolean;
  message: string;
}

export async function testSupabaseConnection(
  customClient?: SupabaseExportClient
): Promise<SupabaseConnectionTestResult> {
  const cfg = await ensureClientConfiguredAsync(customClient);
  const status = customClient
    ? { configured: true, url: 'custom-client', source: 'BROWSER_STORAGE' as const }
    : getSupabaseStatus();

  if (!cfg.ok) {
    return {
      ok: false,
      configured: false,
      source: status.source,
      url: status.url,
      tablesReady: false,
      bucketReady: false,
      needsSchemaSetup: false,
      message: cfg.error!,
    };
  }

  const client = customClient ?? (supabase as unknown as SupabaseExportClient);
  let tablesReady = false;
  let bucketReady = false;
  let needsSchemaSetup = false;
  let tableErrorMsg = '';
  let bucketErrorMsg = '';

  try {
    const res = await client.from('settings').select('id').limit(1);
    if (!res?.error) {
      tablesReady = true;
    } else {
      const classified = classifySupabaseError(res.error.message || '');
      if (classified.needsSchemaSetup) needsSchemaSetup = true;
      tableErrorMsg = classified.friendlyMessage;
    }
  } catch (err) {
    const classified = classifySupabaseError(err instanceof Error ? err.message : String(err));
    if (classified.needsSchemaSetup) needsSchemaSetup = true;
    tableErrorMsg = classified.friendlyMessage;
  }

  try {
    const storageBucket = client.storage.from(SUPABASE_EXPORT_BUCKET);
    if (typeof storageBucket.list === 'function') {
      const listRes = await storageBucket.list('', { limit: 1 });
      if (!listRes?.error) {
        bucketReady = true;
      } else {
        const classified = classifySupabaseError(listRes.error.message || '');
        if (classified.needsSchemaSetup) needsSchemaSetup = true;
        bucketErrorMsg = classified.friendlyMessage;
      }
    } else {
      bucketReady = true;
    }
  } catch (err) {
    const classified = classifySupabaseError(err instanceof Error ? err.message : String(err));
    if (classified.needsSchemaSetup) needsSchemaSetup = true;
    bucketErrorMsg = classified.friendlyMessage;
  }

  const sourceLabel =
    status.source === 'BROWSER_STORAGE' ? 'Browser (Secret Panel)' : 'Environment / Server Secret';

  if (tablesReady && bucketReady) {
    return {
      ok: true,
      configured: true,
      source: status.source,
      url: status.url,
      tablesReady: true,
      bucketReady: true,
      needsSchemaSetup: false,
      message: `Koneksi Supabase aktif (${status.url}, sumber: ${sourceLabel}). Tabel database dan bucket "${SUPABASE_EXPORT_BUCKET}" siap digunakan.`,
    };
  }

  const detail = [tableErrorMsg, bucketErrorMsg].filter(Boolean).join(' ');
  return {
    ok: false,
    configured: true,
    source: status.source,
    url: status.url,
    tablesReady,
    bucketReady,
    needsSchemaSetup,
    message: detail || `Koneksi ke ${status.url} terdeteksi, namun skema database/storage belum siap.`,
  };
}

export function buildSupabaseRowPayloads(dataset: SupabaseSyncDataset, actorUid?: string) {
  const nowIso = new Date().toISOString();

  const userRows = dataset.users.map((u) => ({
    uid: u.uid,
    campus_id: u.campusId,
    campus_id_type: u.campusIdType,
    name: u.name,
    email: u.email,
    unit: u.unit,
    role: u.role,
    account_status: u.accountStatus,
    whatsapp_linked: Boolean(u.whatsappLinked),
    telegram_linked: Boolean(u.telegramLinked),
    auth_method: u.authMethod ?? null,
    updated_at: nowIso,
  }));

  const assetRows = dataset.assets.map((a) => ({
    id: a.id,
    inventory_no: a.inventoryNo ?? null,
    asset_code: a.assetCode,
    nup_reg: a.nupReg ?? null,
    name: a.name,
    brand_spec: a.brandSpec ?? null,
    category: a.category,
    location: a.location,
    pic: a.pic ?? null,
    total_qty: a.totalQty,
    available_qty: a.availableQty,
    unit: a.unit ?? 'Unit',
    unit_price: a.unitPrice ?? 0,
    total_price: a.totalPrice ?? 0,
    condition: a.condition,
    acquisition_year: a.acquisitionYear ?? 2025,
    funding_source: a.fundingSource ?? 'Yayasan',
    status: a.status,
    qr_label_content: a.qrLabelContent ?? null,
    description: a.description ?? '',
    history: a.history ?? [],
    updated_at: nowIso,
  }));

  const itemRows = dataset.assetItems.map((i) => ({
    id: i.id,
    item_code: i.itemCode,
    asset_id: i.assetId,
    serial_number: i.serialNumber,
    condition: i.condition,
    location: i.location,
    current_status: i.currentStatus,
  }));

  const roomRows = dataset.rooms.map((r) => ({
    id: r.id,
    room_code: r.roomCode,
    name: r.name,
    building: r.building,
    capacity: r.capacity,
    facilities: r.facilities ?? [],
    status: r.status,
    operating_hours: r.operatingHours,
    photo_url: r.photoUrl ?? null,
  }));

  const borrowRows = dataset.borrowRequests.map((b) => ({
    id: b.id,
    request_no: b.requestNo,
    letter_no: b.letterNo ?? null,
    requester_uid: b.requesterUid,
    requester_name: b.requesterName,
    requester_campus_id: b.requesterCampusId,
    requester_id_type: b.requesterIdType,
    requester_unit: b.requesterUnit,
    channel_source: b.channelSource,
    items: b.items ?? [],
    start_at: b.startAt,
    due_at: b.dueAt,
    purpose: b.purpose,
    usage_location: b.usageLocation,
    notes: b.notes ?? null,
    status: b.status,
    decision_by: b.decisionBy ?? null,
    decision_at: b.decisionAt ?? null,
    decision_reason: b.decisionReason ?? null,
    qr_ticket_id: b.qrTicketId ?? null,
    qr_ticket: b.qrTicket ?? null,
    transaction: b.transaction ?? null,
  }));

  const bookingRows = dataset.bookings.map((bk) => ({
    id: bk.id,
    booking_no: bk.bookingNo,
    room_id: bk.roomId,
    room_name: bk.roomName,
    requester_uid: bk.requesterUid,
    requester_name: bk.requesterName,
    requester_unit: bk.requesterUnit,
    channel_source: bk.channelSource,
    date: bk.date,
    start_time: bk.startTime,
    end_time: bk.endTime,
    purpose: bk.purpose,
    attendee_count: bk.attendeeCount,
    requested_facilities: bk.requestedFacilities ?? [],
    status: bk.status,
    decision_by: bk.decisionBy ?? null,
    decision_reason: bk.decisionReason ?? null,
  }));

  const slotLockMap = new Map<
    string,
    {
      id: string;
      room_id: string;
      slot_key: string;
      date: string;
      start_time: string;
      end_time: string;
      booking_id: string;
      lock_status: string;
    }
  >();

  for (const lck of dataset.slotLocks ?? []) {
    const buckets = expandTimeRangeToSlotKeys(lck.startTime, lck.endTime);
    if (buckets.length === 0) {
      slotLockMap.set(lck.id, {
        id: lck.id,
        room_id: lck.roomId,
        slot_key: `${lck.date}_${lck.startTime}-${lck.endTime}`,
        date: lck.date,
        start_time: lck.startTime,
        end_time: lck.endTime,
        booking_id: lck.bookingId,
        lock_status: lck.lockStatus,
      });
    } else {
      for (const b of buckets) {
        const lockId = buildSlotLockDocId(lck.roomId, lck.date, b.slotCode);
        slotLockMap.set(lockId, {
          id: lockId,
          room_id: lck.roomId,
          slot_key: `${lck.date}_${b.slotStart}-${b.slotEnd}`,
          date: lck.date,
          start_time: lck.startTime,
          end_time: lck.endTime,
          booking_id: lck.bookingId,
          lock_status: lck.lockStatus,
        });
      }
    }
  }
  const slotLockRows = Array.from(slotLockMap.values());

  const damageRows = dataset.damageReports.map((d) => ({
    id: d.id,
    report_no: d.reportNo,
    asset_or_location: d.assetOrLocation,
    asset_code: d.assetCode ?? null,
    reporter_uid: d.reporterUid,
    reporter_name: d.reporterName,
    channel_source: d.channelSource,
    description: d.description,
    urgency: d.urgency,
    has_photo: Boolean(d.hasPhoto),
    photo_name: d.photoName ?? null,
    assigned_to_uid: d.assignedToUid ?? null,
    assigned_to_name: d.assignedToName ?? null,
    progress_notes: d.progressNotes ?? [],
    repair_proof_name: d.repairProofName ?? null,
    status: d.status,
    closed_at: d.closedAt ?? null,
  }));

  const procurementRows = (dataset.procurements ?? []).map((p) => ({
    id: p.id,
    procurement_no: p.procurementNo,
    proposal_letter_no: p.proposalLetterNo ?? null,
    requester_uid: p.requesterUid,
    requester_name: p.requesterName,
    requester_unit: p.requesterUnit,
    fiscal_year: p.fiscalYear,
    funding_source: p.fundingSource,
    urgency: p.urgency,
    justification: p.justification,
    items: p.items ?? [],
    total_estimated_cost: p.totalEstimatedCost,
    status: p.status,
    decision_by: p.decisionBy ?? null,
    decision_at: p.decisionAt ?? null,
    decision_notes: p.decisionNotes ?? null,
    realized_at: p.realizedAt ?? null,
    realized_by: p.realizedBy ?? null,
    realized_asset_codes: p.realizedAssetCodes ?? [],
  }));

  const auditRows = (dataset.auditLogs ?? []).map((l) => ({
    id: l.id,
    actor_uid: null,
    actor_name: l.actorName,
    actor_role: l.actorRole,
    action: l.action,
    entity_type: l.entityType,
    entity_id: l.entityId,
    timestamp: l.timestamp,
    summary: l.summary,
  }));

  const settingsRow = {
    id: 'seed_status',
    seeded: true,
    seeded_by: actorUid ?? 'admin_sarpras',
    seeded_at: nowIso,
    updated_at: nowIso,
  };

  return {
    userRows,
    assetRows,
    itemRows,
    roomRows,
    borrowRows,
    bookingRows,
    slotLockRows,
    damageRows,
    procurementRows,
    auditRows,
    settingsRow,
  };
}

export async function uploadFileToSupabaseStorage(
  params: {
    bucket?: string;
    path: string;
    content: string;
    contentType: string;
    upsert?: boolean;
  },
  customClient?: SupabaseExportClient
): Promise<SupabaseStorageUploadResult> {
  const bucket = params.bucket || SUPABASE_EXPORT_BUCKET;
  const cfg = await ensureClientConfiguredAsync(customClient);
  if (!cfg.ok) {
    return { ok: false, bucket, needsSchemaSetup: false, error: cfg.error };
  }

  const client = customClient ?? (supabase as unknown as SupabaseExportClient);

  try {
    const body = toUploadBody(params.content, params.contentType);
    const { data, error } = await client.storage.from(bucket).upload(params.path, body, {
      contentType: params.contentType,
      upsert: params.upsert ?? true,
    });

    if (error) {
      const classified = classifySupabaseError(error.message || 'Gagal mengunggah berkas ke Supabase Storage.');
      return {
        ok: false,
        bucket,
        needsSchemaSetup: classified.needsSchemaSetup,
        error: classified.friendlyMessage,
      };
    }

    const uploadedPath = data?.path || params.path;
    const bucketClient = client.storage.from(bucket);
    let signedUrl: string | undefined;
    if (typeof bucketClient.createSignedUrl === 'function') {
      try {
        const signedRes = await bucketClient.createSignedUrl(uploadedPath, 300);
        if (!signedRes?.error && signedRes?.data?.signedUrl) {
          signedUrl = signedRes.data.signedUrl;
        }
      } catch {
        // fallback handled below if mock client only supports getPublicUrl
      }
    }

    const legacyPublicUrl =
      !signedUrl && typeof bucketClient.getPublicUrl === 'function'
        ? bucketClient.getPublicUrl(uploadedPath)?.data?.publicUrl
        : undefined;

    return {
      ok: true,
      bucket,
      path: uploadedPath,
      signedUrl,
      publicUrl: signedUrl || legacyPublicUrl,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const classified = classifySupabaseError(rawMsg);
    return {
      ok: false,
      bucket,
      needsSchemaSetup: classified.needsSchemaSetup,
      error: classified.friendlyMessage,
    };
  }
}

export async function syncOperationalDataToSupabase(
  params: {
    actorName: string;
    actorUid?: string;
    dataset: SupabaseSyncDataset;
  },
  customClient?: SupabaseExportClient
): Promise<SupabaseSyncResult> {
  const emptyCounts: SupabaseSyncTableCounts = {
    users: 0,
    assets: 0,
    asset_items: 0,
    rooms: 0,
    borrow_requests: 0,
    room_bookings: 0,
    room_slots_locks: 0,
    damage_reports: 0,
    procurement_requests: 0,
    audit_logs: 0,
  };

  const cfg = await ensureClientConfiguredAsync(customClient);
  if (!cfg.ok) {
    return {
      ok: false,
      syncedCounts: emptyCounts,
      tableErrors: { config: cfg.error! },
      needsSchemaSetup: false,
      message: cfg.error!,
    };
  }

  const client = customClient ?? (supabase as unknown as SupabaseExportClient);
  const payloads = buildSupabaseRowPayloads(params.dataset, params.actorUid);

  const tableJobs: Array<{
    table: keyof SupabaseSyncTableCounts;
    rows: any[];
    onConflict: string;
  }> = [
    { table: 'users', rows: payloads.userRows, onConflict: 'uid' },
    { table: 'assets', rows: payloads.assetRows, onConflict: 'id' },
    { table: 'asset_items', rows: payloads.itemRows, onConflict: 'id' },
    { table: 'rooms', rows: payloads.roomRows, onConflict: 'id' },
    { table: 'borrow_requests', rows: payloads.borrowRows, onConflict: 'id' },
    { table: 'room_bookings', rows: payloads.bookingRows, onConflict: 'id' },
    { table: 'room_slots_locks', rows: payloads.slotLockRows, onConflict: 'id' },
    { table: 'damage_reports', rows: payloads.damageRows, onConflict: 'id' },
    { table: 'procurement_requests', rows: payloads.procurementRows, onConflict: 'id' },
    { table: 'audit_logs', rows: payloads.auditRows, onConflict: 'id' },
  ];

  const syncedCounts: SupabaseSyncTableCounts = { ...emptyCounts };
  const tableErrors: Record<string, string> = {};
  let needsSchemaSetup = false;

  for (const job of tableJobs) {
    if (job.rows.length === 0) continue;
    try {
      const { error } = await client.from(job.table).upsert(job.rows, { onConflict: job.onConflict });
      if (error) {
        const classified = classifySupabaseError(error.message || `Gagal upsert tabel ${job.table}`);
        if (classified.needsSchemaSetup) needsSchemaSetup = true;
        tableErrors[job.table] = classified.friendlyMessage;
      } else {
        syncedCounts[job.table] = job.rows.length;
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const classified = classifySupabaseError(rawMsg);
      if (classified.needsSchemaSetup) needsSchemaSetup = true;
      tableErrors[job.table] = classified.friendlyMessage;
    }
  }

  // Best-effort settings update
  try {
    await client.from('settings').upsert(payloads.settingsRow, { onConflict: 'id' });
  } catch {
    // ignore settings marker warning
  }

  const failedTables = Object.keys(tableErrors);
  const totalSyncedRows = Object.values(syncedCounts).reduce((sum, n) => sum + n, 0);

  if (failedTables.length === 0) {
    return {
      ok: true,
      syncedCounts,
      tableErrors,
      needsSchemaSetup: false,
      message: `Sinkronisasi database Supabase berhasil (${totalSyncedRows} baris data tersimpan di ${tableJobs.filter((j) => j.rows.length > 0).length} tabel).`,
    };
  }

  const firstErr = tableErrors[failedTables[0]];
  return {
    ok: false,
    syncedCounts,
    tableErrors,
    needsSchemaSetup,
    message:
      totalSyncedRows > 0
        ? `Sebagian tabel berhasil (${totalSyncedRows} baris), namun ${failedTables.length} tabel gagal (${failedTables.join(', ')}): ${firstErr}`
        : `Ekspor ke tabel Supabase gagal (${failedTables[0]}): ${firstErr}`,
  };
}

export async function exportCsvReportToSupabase(
  params: {
    category: ReportCategory;
    exportedBy: string;
    datasets: {
      borrowRequests: BorrowRequest[];
      bookings: RoomBooking[];
      assets: Asset[];
      damageReports: DamageReport[];
      procurements?: ProcurementRequest[];
      auditLogs: AuditLogEntry[];
    };
  },
  customClient?: SupabaseExportClient
): Promise<SupabaseCsvExportResult> {
  const { filename, csvContent, rowCount } = buildOperationalCsvReport(params.category, params.datasets);
  const storagePath = `reports/${makeTimestampSlug()}-${filename}`;

  const uploadRes = await uploadFileToSupabaseStorage(
    {
      bucket: SUPABASE_EXPORT_BUCKET,
      path: storagePath,
      content: csvContent,
      contentType: 'text/csv;charset=utf-8',
      upsert: true,
    },
    customClient
  );

  if (!uploadRes.ok) {
    return {
      ok: false,
      filename,
      rowCount,
      bucket: SUPABASE_EXPORT_BUCKET,
      needsSchemaSetup: uploadRes.needsSchemaSetup,
      error: uploadRes.error,
      message: uploadRes.error || 'Gagal mengekspor file CSV ke Supabase Storage.',
    };
  }

  let metadataWarning: string | undefined;
  try {
    const client = customClient ?? (supabase as unknown as SupabaseExportClient);
    const { error: metaErr } = await client.from('backup_exports').insert({
      export_type: `CSV_${params.category}`,
      file_name: filename,
      storage_bucket: SUPABASE_EXPORT_BUCKET,
      storage_path: uploadRes.path || storagePath,
      exported_by: params.exportedBy,
      row_counts: { rows: rowCount },
    });
    if (metaErr?.message) {
      metadataWarning = metaErr.message;
    }
  } catch (err) {
    metadataWarning = err instanceof Error ? err.message : String(err);
  }

  return {
    ok: true,
    filename,
    rowCount,
    bucket: SUPABASE_EXPORT_BUCKET,
    storagePath: uploadRes.path || storagePath,
    publicUrl: uploadRes.publicUrl,
    metadataWarning,
    message: `File CSV "${filename}" (${rowCount} baris) berhasil diekspor ke Supabase Storage (${SUPABASE_EXPORT_BUCKET}/${uploadRes.path || storagePath}).`,
  };
}

export async function exportBackupAndSyncToSupabase(
  params: {
    actorName: string;
    actorUid?: string;
    dataset: SupabaseSyncDataset;
    precomputedBundle?: SarprasBackupBundle;
  },
  customClient?: SupabaseExportClient
): Promise<SupabaseBackupExportResult> {
  const cfg = await ensureClientConfiguredAsync(customClient);
  const filename = `backup-sarpras-unikhams-${makeTimestampSlug()}.json`;

  if (!cfg.ok) {
    return {
      ok: false,
      storageOk: false,
      dbSyncOk: false,
      bucket: SUPABASE_EXPORT_BUCKET,
      filename,
      syncedCounts: {
        users: 0,
        assets: 0,
        asset_items: 0,
        rooms: 0,
        borrow_requests: 0,
        room_bookings: 0,
        room_slots_locks: 0,
        damage_reports: 0,
        procurement_requests: 0,
        audit_logs: 0,
      },
      tableErrors: { config: cfg.error! },
      storageError: cfg.error,
      needsSchemaSetup: false,
      message: cfg.error!,
    };
  }

  const bundle =
    params.precomputedBundle ??
    (await createSarprasBackupBundle({
      exportedBy: params.actorName,
      data: {
        users: params.dataset.users,
        assets: params.dataset.assets,
        assetItems: params.dataset.assetItems,
        rooms: params.dataset.rooms,
        bookings: params.dataset.bookings,
        borrowRequests: params.dataset.borrowRequests,
        damageReports: params.dataset.damageReports,
        procurements: params.dataset.procurements,
      },
    }));

  const jsonText = JSON.stringify(bundle, null, 2);
  const storagePath = `backups/${filename}`;

  const storageRes = await uploadFileToSupabaseStorage(
    {
      bucket: SUPABASE_EXPORT_BUCKET,
      path: storagePath,
      content: jsonText,
      contentType: 'application/json;charset=utf-8',
      upsert: true,
    },
    customClient
  );

  const syncRes = await syncOperationalDataToSupabase(
    {
      actorName: params.actorName,
      actorUid: params.actorUid,
      dataset: params.dataset,
    },
    customClient
  );

  if (storageRes.ok) {
    try {
      const client = customClient ?? (supabase as unknown as SupabaseExportClient);
      await client.from('backup_exports').insert({
        export_type: 'JSON_BACKUP_FULL',
        file_name: filename,
        storage_bucket: SUPABASE_EXPORT_BUCKET,
        storage_path: storageRes.path || storagePath,
        checksum_sha256: bundle.checksumSha256,
        exported_by: params.actorName,
        row_counts: bundle.counts,
      });
    } catch {
      // ignore metadata log failure when backup_exports table doesn't exist
    }
  }

  const needsSchemaSetup = Boolean(storageRes.needsSchemaSetup || syncRes.needsSchemaSetup);
  const totalSynced = Object.values(syncRes.syncedCounts).reduce((sum, n) => sum + n, 0);

  let message = '';
  if (storageRes.ok && syncRes.ok) {
    message = `Berhasil mengekspor file backup "${storageRes.path}" ke Supabase Storage (${SUPABASE_EXPORT_BUCKET}) & menyinkronkan ${totalSynced} baris data ke tabel PostgreSQL Supabase.`;
  } else if (storageRes.ok && !syncRes.ok) {
    message = `File backup JSON berhasil diunggah ke Storage (${storageRes.path}), namun sinkronisasi tabel database gagal: ${syncRes.message}`;
  } else if (!storageRes.ok && syncRes.ok) {
    message = `Sinkronisasi tabel PostgreSQL berhasil (${totalSynced} baris), namun unggah file ke Storage gagal: ${storageRes.error}`;
  } else {
    message = storageRes.error || syncRes.message;
  }

  return {
    ok: storageRes.ok || syncRes.ok,
    storageOk: storageRes.ok,
    dbSyncOk: syncRes.ok,
    bucket: SUPABASE_EXPORT_BUCKET,
    filename,
    storagePath: storageRes.path,
    publicUrl: storageRes.publicUrl,
    checksumSha256: bundle.checksumSha256,
    syncedCounts: syncRes.syncedCounts,
    tableErrors: syncRes.tableErrors,
    storageError: storageRes.error,
    needsSchemaSetup,
    message,
  };
}

export async function checkSupabaseSeedStatus(): Promise<boolean> {
  const { data, error } = await supabase
    .from('settings')
    .select('seeded')
    .eq('id', 'seed_status')
    .maybeSingle();
  if (error || !data) return false;
  return Boolean(data.seeded);
}

export async function seedDummyDataToSupabase(actor: CampusUser): Promise<void> {
  const seeded = await checkSupabaseSeedStatus();
  if (seeded) return;

  await syncOperationalDataToSupabase({
    actorName: actor.name,
    actorUid: actor.uid,
    dataset: {
      users: INITIAL_USERS.map((u) => ({
        ...u,
        accountStatus: u.uid === actor.uid ? 'ACTIVE' : 'PENDING_ACTIVATION',
      })),
      assets: INITIAL_ASSETS,
      assetItems: INITIAL_ASSET_ITEMS,
      rooms: INITIAL_ROOMS,
      borrowRequests: INITIAL_BORROW_REQUESTS,
      bookings: INITIAL_BOOKINGS,
      slotLocks: INITIAL_SLOT_LOCKS,
      damageReports: INITIAL_DAMAGE_REPORTS,
      procurements: INITIAL_PROCUREMENT_REQUESTS,
    },
  });

  await supabase.from('audit_logs').insert({
    actor_uid: actor.uid,
    actor_name: actor.name,
    actor_role: actor.role,
    action: 'SEED_DATA_DUMMY',
    entity_type: 'ASET',
    entity_id: 'SEED-SUPABASE-V1',
    timestamp: new Date().toISOString(),
    summary: 'Memuat data dummy awal ke database Supabase.',
  });
}

export async function ensureSupabaseUserProfile(authIdentity: {
  uid: string;
  authUserId?: string;
  email?: string | null;
  displayName?: string | null;
}): Promise<CampusUser> {
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .eq(authIdentity.authUserId ? 'auth_user_id' : 'uid', authIdentity.authUserId || authIdentity.uid)
    .maybeSingle();

  if (!error && data) {
    return {
      uid: data.uid,
      authUserId: data.auth_user_id ?? undefined,
      legacyFirebaseUid: data.legacy_firebase_uid ?? undefined,
      tokenVersion: typeof data.token_version === 'number' ? data.token_version : 1,
      mfaEnrolled: Boolean(data.mfa_enrolled),
      campusId: data.campus_id,
      campusIdType: data.campus_id_type,
      name: data.name,
      email: data.email,
      unit: data.unit,
      role: data.role,
      accountStatus: data.account_status,
      whatsappLinked: Boolean(data.whatsapp_linked),
      telegramLinked: Boolean(data.telegram_linked),
      authMethod: data.auth_method,
    };
  }

  // Keamanan wajib: klien tidak pernah boleh menentukan role SUPER_ADMIN atau status ACTIVE sendiri.
  // Bootstrap Super Admin wajib melalui endpoint server /api/auth/supabase/bootstrap-profile.
  const newProfile = {
    uid: authIdentity.uid,
    ...(authIdentity.authUserId ? { auth_user_id: authIdentity.authUserId } : {}),
    campus_id: `UID-${authIdentity.uid.slice(0, 8).toUpperCase()}`,
    campus_id_type: 'NIM',
    name: authIdentity.displayName || 'Pengguna Kampus',
    email: authIdentity.email || '',
    unit: 'Menunggu Verifikasi Unit',
    role: 'MAHASISWA',
    account_status: 'PENDING_ACTIVATION',
    whatsapp_linked: false,
    telegram_linked: false,
    auth_method: 'GOOGLE_ONLY',
    created_at: new Date().toISOString(),
  };

  await supabase.from('users').upsert(newProfile, { onConflict: 'uid' });
  return {
    uid: newProfile.uid,
    authUserId: authIdentity.authUserId,
    campusId: newProfile.campus_id,
    campusIdType: newProfile.campus_id_type as any,
    name: newProfile.name,
    email: newProfile.email,
    unit: newProfile.unit,
    role: 'MAHASISWA',
    accountStatus: 'PENDING_ACTIVATION',
    whatsappLinked: false,
    telegramLinked: false,
    authMethod: 'GOOGLE_ONLY',
  };
}

export async function writeSupabaseAuditLog(
  actor: CampusUser,
  action: string,
  entityType: string,
  entityId: string,
  summary: string
): Promise<void> {
  await supabase.from('audit_logs').insert({
    actor_uid: actor.uid,
    actor_name: actor.name,
    actor_role: actor.role,
    action,
    entity_type: entityType,
    entity_id: entityId,
    timestamp: new Date().toISOString(),
    summary,
  });
}

export interface SupabaseAssetImportSyncResult {
  ok: boolean;
  configured: boolean;
  tableOk: boolean;
  storageOk: boolean;
  syncedCount: number;
  storagePath?: string;
  needsSchemaSetup: boolean;
  message: string;
}

export async function syncImportedAssetsToSupabase(
  params: {
    actorName: string;
    actorUid?: string;
    assets: Asset[];
  },
  customClient?: SupabaseExportClient
): Promise<SupabaseAssetImportSyncResult> {
  if (params.assets.length === 0) {
    return {
      ok: true,
      configured: true,
      tableOk: true,
      storageOk: false,
      syncedCount: 0,
      needsSchemaSetup: false,
      message: 'Tidak ada baris aset baru untuk disinkronkan ke Supabase.',
    };
  }

  const cfg = await ensureClientConfiguredAsync(customClient);
  if (!cfg.ok) {
    return {
      ok: false,
      configured: false,
      tableOk: false,
      storageOk: false,
      syncedCount: 0,
      needsSchemaSetup: false,
      message: cfg.error || 'Supabase belum dikonfigurasi.',
    };
  }

  const client = customClient ?? (supabase as unknown as SupabaseExportClient);
  const { assetRows } = buildSupabaseRowPayloads(
    {
      users: [],
      assets: params.assets,
      assetItems: [],
      rooms: [],
      bookings: [],
      borrowRequests: [],
      damageReports: [],
    },
    params.actorUid
  );

  let syncedCount = 0;
  let needsSchemaSetup = false;
  let tableErrorMsg = '';
  const CHUNK_SIZE = 200;

  for (let offset = 0; offset < assetRows.length; offset += CHUNK_SIZE) {
    const chunk = assetRows.slice(offset, offset + CHUNK_SIZE);
    try {
      const { error } = await client.from('assets').upsert(chunk, { onConflict: 'id' });
      if (error) {
        const classified = classifySupabaseError(error.message || 'Gagal menyimpan aset ke tabel Supabase.');
        if (classified.needsSchemaSetup) needsSchemaSetup = true;
        tableErrorMsg = classified.friendlyMessage;
        break;
      }
      syncedCount += chunk.length;
    } catch (err) {
      const classified = classifySupabaseError(err instanceof Error ? err.message : String(err));
      if (classified.needsSchemaSetup) needsSchemaSetup = true;
      tableErrorMsg = classified.friendlyMessage;
      break;
    }
  }

  const tableOk = syncedCount === assetRows.length && !tableErrorMsg;

  if (tableOk) {
    try {
      await client.from('audit_logs').insert({
        actor_uid: null,
        actor_name: params.actorName,
        actor_role: 'ADMIN_SARPRAS',
        action: 'IMPOR_ASET',
        entity_type: 'IMPOR',
        entity_id: `IMP-${syncedCount}`,
        timestamp: new Date().toISOString(),
        summary: `Mengimpor ${syncedCount} master aset otomatis ke tabel assets Supabase.`,
      });
    } catch {
      // non-fatal audit log insert
    }
  }

  // Best-effort CSV snapshot upload to Supabase Storage for imported assets
  let storageOk = false;
  let storagePath: string | undefined;
  try {
    const { csvContent, filename } = buildOperationalCsvReport('INVENTARIS_ASET', {
      borrowRequests: [],
      bookings: [],
      assets: params.assets,
      damageReports: [],
      procurements: [],
      auditLogs: [],
    });
    const importPath = `imports/impor-aset-${makeTimestampSlug()}-${filename}`;
    const upRes = await uploadFileToSupabaseStorage(
      {
        bucket: SUPABASE_EXPORT_BUCKET,
        path: importPath,
        content: csvContent,
        contentType: 'text/csv;charset=utf-8',
        upsert: true,
      },
      customClient
    );
    if (upRes.ok) {
      storageOk = true;
      storagePath = upRes.path || importPath;
      try {
        await client.from('backup_exports').insert({
          export_type: 'IMPORT_ASET_CSV',
          file_name: filename,
          storage_bucket: SUPABASE_EXPORT_BUCKET,
          storage_path: storagePath,
          exported_by: params.actorName,
          row_counts: { assets: params.assets.length },
        });
      } catch {
        // non-fatal metadata insert
      }
    }
  } catch {
    // non-fatal storage upload
  }

  if (tableOk) {
    return {
      ok: true,
      configured: true,
      tableOk: true,
      storageOk,
      syncedCount,
      storagePath,
      needsSchemaSetup: false,
      message: storageOk
        ? `${syncedCount} aset otomatis tersimpan ke tabel PostgreSQL Supabase & arsip CSV di Storage (${storagePath}).`
        : `${syncedCount} aset otomatis tersimpan ke tabel assets Supabase.`,
    };
  }

  return {
    ok: false,
    configured: true,
    tableOk: false,
    storageOk,
    syncedCount,
    storagePath,
    needsSchemaSetup,
    message: tableErrorMsg || 'Gagal menyimpan data impor aset ke Supabase.',
  };
}

export async function syncSingleAssetToSupabase(asset: Asset): Promise<boolean> {
  const cfg = await ensureClientConfiguredAsync();
  if (!cfg.ok) return false;
  try {
    const { assetRows } = buildSupabaseRowPayloads({
      users: [],
      assets: [asset],
      assetItems: [],
      rooms: [],
      bookings: [],
      borrowRequests: [],
      damageReports: [],
    });
    const { error } = await supabase.from('assets').upsert(assetRows, { onConflict: 'id' });
    return !error;
  } catch {
    return false;
  }
}

export async function deleteAssetFromSupabase(assetId: string): Promise<boolean> {
  const cfg = await ensureClientConfiguredAsync();
  if (!cfg.ok) return false;
  try {
    const { error } = await supabase.from('assets').delete().eq('id', assetId);
    return !error;
  } catch {
    return false;
  }
}

export async function syncImportedUsersToSupabase(users: CampusUser[]): Promise<boolean> {
  if (users.length === 0) return true;
  const cfg = await ensureClientConfiguredAsync();
  if (!cfg.ok) return false;
  try {
    const { userRows } = buildSupabaseRowPayloads({
      users,
      assets: [],
      assetItems: [],
      rooms: [],
      bookings: [],
      borrowRequests: [],
      damageReports: [],
    });
    const { error } = await supabase.from('users').upsert(userRows, { onConflict: 'uid' });
    return !error;
  } catch {
    return false;
  }
}

export async function syncImportedRoomsToSupabase(rooms: Room[]): Promise<boolean> {
  if (rooms.length === 0) return true;
  const cfg = await ensureClientConfiguredAsync();
  if (!cfg.ok) return false;
  try {
    const { roomRows } = buildSupabaseRowPayloads({
      users: [],
      assets: [],
      assetItems: [],
      rooms,
      bookings: [],
      borrowRequests: [],
      damageReports: [],
    });
    const { error } = await supabase.from('rooms').upsert(roomRows, { onConflict: 'id' });
    return !error;
  } catch {
    return false;
  }
}

