import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AccountStatus,
  Asset,
  AssetCondition,
  AssetItem,
  AssetMasterRefKind,
  AssetMasterRefs,
  AssetMovement,
  AssetMovementType,
  AssetStatus,
  AuditLogEntry,
  BorrowRequest,
  BorrowTransaction,
  CampusIdType,
  CampusUser,
  ChannelSource,
  DamageReport,
  DamageStatus,
  DamageStatusHistoryEntry,
  DamageUrgency,
  ProcurementApprovalEntry,
  ProcurementRabRevision,
  ProcurementRequest,
  ProcurementVendorQuote,
  QrTicket,
  Room,
  RoomBooking,
  RoomSlotLock,
  RoomStatus,
  StockOpnameRecord,
  UserRole,
} from '../src/types/sarpras.ts';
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
} from '../src/data/mockData.ts';
import {
  buildOfficialBorrowLetterNo,
  generateRandomQrToken,
  sha256Hex,
} from '../src/utils/borrowTransactionEngine.ts';
import {
  buildProcurementNo,
  buildProcurementProposalLetterNo,
  validateProcurementPayload,
  type ProcurementDraftInput,
} from '../src/utils/procurementEngine.ts';
import {
  buildSlotLockDocId,
  expandTimeRangeToSlotKeys,
} from '../src/utils/roomBookingEngine.ts';
import {
  buildImportedAssetsFromRows,
  type ImportType,
} from '../src/utils/importEngine.ts';
import {
  buildOperationalCsvReport,
  filterByDateRange,
  validateAndVerifyBackupBundle,
  type BackupComponentStatus,
  type ReportCategory,
  type SarprasBackupBundle,
} from '../src/utils/backupReportEngine.ts';
import {
  normalizeMasterRefList,
  validateAndBuildAssetMutation,
  validateMasterRefName,
} from '../src/utils/assetMasterEngine.ts';
import {
  formatJakartaTimestamp,
  JAKARTA_TIMEZONE,
  normalizeRoomPhotoUrl,
  validateAssetItemPayload,
  validateAssetPayload,
  validateBookingPayload,
  validateBorrowPayload,
  validateDamageReportPayload,
  validateDemoUserPayload,
  validateRoomPayload,
  verifyQrTicketToken,
} from '../src/utils/validators.ts';
import { mapDbUserRowToCampusUser } from './supabaseAuth.ts';

export type RepoResult<T = Record<string, unknown>> =
  | ({ ok: true; statusCode: number } & T)
  | { ok: false; statusCode: number; error: string };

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

const OPERATOR_ROLES: readonly UserRole[] = [
  'PETUGAS_SARPRAS',
  'ADMIN_SARPRAS',
  'PIMPINAN',
  'SUPER_ADMIN',
];
const STAFF_ROLES: readonly UserRole[] = ['PETUGAS_SARPRAS', 'ADMIN_SARPRAS', 'SUPER_ADMIN'];
const ADMIN_ROLES: readonly UserRole[] = ['ADMIN_SARPRAS', 'SUPER_ADMIN'];
const ADMIN_OR_LEADER_ROLES: readonly UserRole[] = ['ADMIN_SARPRAS', 'PIMPINAN', 'SUPER_ADMIN'];

// Per-domain serialized transaction lock chain (prevents concurrent race conditions across async HTTP ticks)
const repoLockChains = new Map<string, Promise<void>>();

export async function withRepoTxLock<T>(lockKey: string, work: () => Promise<T>): Promise<T> {
  const prev = repoLockChains.get(lockKey) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  repoLockChains.set(lockKey, chained);
  await prev;
  try {
    return await work();
  } finally {
    release();
    if (repoLockChains.get(lockKey) === chained) {
      repoLockChains.delete(lockKey);
    }
  }
}

export function nowTimestamp(): string {
  return formatJakartaTimestamp(new Date());
}

function computeDamageSlaHours(urgency: DamageUrgency): number {
  switch (urgency) {
    case 'KRITIS':
      return 4;
    case 'TINGGI':
      return 24;
    case 'SEDANG':
      return 72;
    case 'RENDAH':
    default:
      return 120;
  }
}

function formatDbTimestamp(val: unknown): string {
  if (typeof val === 'string' && val.trim()) {
    return val.includes('T') ? val.slice(0, 16).replace('T', ' ') : val;
  }
  return nowTimestamp();
}

// --- Snake_case DB <-> Domain Type Mappers ---

export function mapDbAssetRow(row: Record<string, unknown>): Asset {
  return {
    id: String(row.id || ''),
    inventoryNo: typeof row.inventory_no === 'string' ? row.inventory_no : undefined,
    assetCode: String(row.asset_code || ''),
    nupReg: typeof row.nup_reg === 'string' ? row.nup_reg : undefined,
    name: String(row.name || ''),
    brandSpec: typeof row.brand_spec === 'string' ? row.brand_spec : undefined,
    category: String(row.category || ''),
    location: String(row.location || ''),
    pic: typeof row.pic === 'string' ? row.pic : undefined,
    totalQty: Number(row.total_qty ?? 0),
    availableQty: Number(row.available_qty ?? 0),
    unit: typeof row.unit === 'string' ? row.unit : undefined,
    unitPrice: typeof row.unit_price === 'number' ? row.unit_price : Number(row.unit_price ?? 0) || undefined,
    totalPrice: typeof row.total_price === 'number' ? row.total_price : Number(row.total_price ?? 0) || undefined,
    condition: (String(row.condition || 'BAIK') as AssetCondition),
    acquisitionYear: typeof row.acquisition_year === 'number' ? row.acquisition_year : undefined,
    fundingSource: typeof row.funding_source === 'string' ? row.funding_source : undefined,
    status: (String(row.status || 'TERSEDIA') as AssetStatus),
    qrLabelContent: typeof row.qr_label_content === 'string' ? row.qr_label_content : undefined,
    description: String(row.description || ''),
    history: Array.isArray(row.history) ? (row.history as Asset['history']) : [],
  };
}

export function toDbAssetRow(asset: Asset): Record<string, unknown> {
  return {
    id: asset.id,
    inventory_no: asset.inventoryNo ?? null,
    asset_code: asset.assetCode,
    nup_reg: asset.nupReg ?? null,
    name: asset.name,
    brand_spec: asset.brandSpec ?? null,
    category: asset.category,
    location: asset.location,
    pic: asset.pic ?? null,
    total_qty: asset.totalQty,
    available_qty: asset.availableQty,
    unit: asset.unit ?? 'Unit',
    unit_price: asset.unitPrice ?? 0,
    total_price: asset.totalPrice ?? 0,
    condition: asset.condition,
    acquisition_year: asset.acquisitionYear ?? null,
    funding_source: asset.fundingSource ?? null,
    status: asset.status,
    qr_label_content: asset.qrLabelContent ?? null,
    description: asset.description ?? '',
    history: asset.history ?? [],
    updated_at: new Date().toISOString(),
  };
}

export function mapDbAssetItemRow(row: Record<string, unknown>): AssetItem {
  return {
    id: String(row.id || ''),
    itemCode: String(row.item_code || ''),
    assetId: String(row.asset_id || ''),
    serialNumber: String(row.serial_number || ''),
    condition: String(row.condition || 'BAIK') as AssetCondition,
    location: String(row.location || ''),
    currentStatus: String(row.current_status || 'TERSEDIA') as AssetItem['currentStatus'],
  };
}

export function toDbAssetItemRow(item: AssetItem): Record<string, unknown> {
  return {
    id: item.id,
    item_code: item.itemCode,
    asset_id: item.assetId,
    serial_number: item.serialNumber,
    condition: item.condition,
    location: item.location,
    current_status: item.currentStatus,
  };
}

export function mapDbRoomRow(row: Record<string, unknown>): Room {
  return {
    id: String(row.id || ''),
    roomCode: String(row.room_code || ''),
    name: String(row.name || ''),
    building: String(row.building || ''),
    capacity: Number(row.capacity ?? 0),
    facilities: Array.isArray(row.facilities) ? (row.facilities as string[]) : [],
    status: String(row.status || 'TERSEDIA') as RoomStatus,
    operatingHours: String(row.operating_hours || '07:00 - 21:00'),
    photoUrl: typeof row.photo_url === 'string' ? row.photo_url : undefined,
  };
}

export function toDbRoomRow(room: Room): Record<string, unknown> {
  return {
    id: room.id,
    room_code: room.roomCode,
    name: room.name,
    building: room.building,
    capacity: room.capacity,
    facilities: room.facilities ?? [],
    status: room.status,
    operating_hours: room.operatingHours,
    photo_url: room.photoUrl ?? null,
  };
}

export function mapDbSlotLockRow(row: Record<string, unknown>): RoomSlotLock {
  return {
    id: String(row.id || ''),
    roomId: String(row.room_id || ''),
    date: String(row.date || ''),
    startTime: String(row.start_time || ''),
    endTime: String(row.end_time || ''),
    bookingId: String(row.booking_id || ''),
    lockStatus: row.lock_status === 'RELEASED' ? 'RELEASED' : 'LOCKED',
  };
}

export function toDbSlotLockRow(lock: RoomSlotLock): Record<string, unknown> {
  const parts = lock.id.split('_');
  const slotKey = parts[parts.length - 1] || `${lock.startTime}-${lock.endTime}`;
  return {
    id: lock.id,
    room_id: lock.roomId,
    slot_key: slotKey,
    date: lock.date,
    start_time: lock.startTime,
    end_time: lock.endTime,
    booking_id: lock.bookingId,
    lock_status: lock.lockStatus,
  };
}

export function mapDbBorrowRequestRow(row: Record<string, unknown>): BorrowRequest {
  return {
    id: String(row.id || ''),
    requestNo: String(row.request_no || ''),
    letterNo: typeof row.letter_no === 'string' ? row.letter_no : undefined,
    requesterUid: String(row.requester_uid || ''),
    requesterName: String(row.requester_name || ''),
    requesterCampusId: String(row.requester_campus_id || ''),
    requesterIdType: (String(row.requester_id_type || 'NIM') as CampusIdType),
    requesterUnit: String(row.requester_unit || ''),
    channelSource: (String(row.channel_source || 'DASHBOARD_FALLBACK') as ChannelSource),
    items: Array.isArray(row.items) ? (row.items as BorrowRequest['items']) : [],
    startAt: String(row.start_at || ''),
    dueAt: String(row.due_at || ''),
    purpose: String(row.purpose || ''),
    usageLocation: String(row.usage_location || ''),
    notes: typeof row.notes === 'string' ? row.notes : undefined,
    status: String(row.status || 'PENDING_REVIEW') as BorrowRequest['status'],
    createdAt: formatDbTimestamp(row.created_at),
    decisionBy: typeof row.decision_by === 'string' ? row.decision_by : undefined,
    decisionAt: typeof row.decision_at === 'string' ? row.decision_at : undefined,
    decisionReason: typeof row.decision_reason === 'string' ? row.decision_reason : undefined,
    qrTicketId: typeof row.qr_ticket_id === 'string' ? row.qr_ticket_id : undefined,
    qrTicket:
      row.qr_ticket && typeof row.qr_ticket === 'object' ? (row.qr_ticket as QrTicket) : undefined,
    transaction:
      row.transaction && typeof row.transaction === 'object'
        ? (row.transaction as BorrowTransaction)
        : undefined,
  };
}

export function mapDbQrTicketRow(row: Record<string, unknown>): QrTicket {
  const meta = (row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as Record<string, unknown>;
  return {
    ticketId: String(row.ticket_id || ''),
    requestId: String(row.request_id || ''),
    tokenPreview: String(row.token_preview || ''),
    tokenHash: String(row.token_hash || ''),
    expiresAt: String(row.expires_at || ''),
    revokedAt: typeof row.revoked_at === 'string' ? row.revoked_at : undefined,
    usedAt: typeof row.used_at === 'string' ? row.used_at : undefined,
    handoverUsedAt: typeof meta.handoverUsedAt === 'string' ? meta.handoverUsedAt : (typeof row.handover_used_at === 'string' ? row.handover_used_at : undefined),
    returnUsedAt: typeof meta.returnUsedAt === 'string' ? meta.returnUsedAt : (typeof row.return_used_at === 'string' ? row.return_used_at : undefined),
  };
}

export function mapDbBorrowTransactionRow(row: Record<string, unknown>): BorrowTransaction {
  return {
    id: String(row.id || ''),
    requestId: String(row.request_id || ''),
    handoverAt: typeof row.handover_at === 'string' ? row.handover_at : undefined,
    handoverBy: typeof row.handover_by === 'string' ? row.handover_by : undefined,
    conditionBefore: typeof row.condition_before === 'string' ? row.condition_before : undefined,
    returnAt: typeof row.return_at === 'string' ? row.return_at : undefined,
    returnBy: typeof row.return_by === 'string' ? row.return_by : undefined,
    conditionAfter: typeof row.condition_after === 'string' ? row.condition_after : undefined,
    missingOrDamageNotes:
      typeof row.missing_or_damage_notes === 'string' ? row.missing_or_damage_notes : undefined,
  };
}

export function mapDbRoomBookingRow(row: Record<string, unknown>): RoomBooking {
  return {
    id: String(row.id || ''),
    bookingNo: String(row.booking_no || ''),
    roomId: String(row.room_id || ''),
    roomName: String(row.room_name || ''),
    requesterUid: String(row.requester_uid || ''),
    requesterName: String(row.requester_name || ''),
    requesterUnit: String(row.requester_unit || ''),
    channelSource: String(row.channel_source || 'DASHBOARD_FALLBACK') as ChannelSource,
    date: String(row.date || ''),
    startTime: String(row.start_time || ''),
    endTime: String(row.end_time || ''),
    purpose: String(row.purpose || ''),
    attendeeCount: Number(row.attendee_count ?? 0),
    requestedFacilities: Array.isArray(row.requested_facilities)
      ? (row.requested_facilities as string[])
      : [],
    status: String(row.status || 'PENDING_REVIEW') as RoomBooking['status'],
    createdAt: formatDbTimestamp(row.created_at),
    decisionBy: typeof row.decision_by === 'string' ? row.decision_by : undefined,
    decisionReason: typeof row.decision_reason === 'string' ? row.decision_reason : undefined,
    timezone: typeof row.timezone === 'string' ? row.timezone : JAKARTA_TIMEZONE,
    holdExpiresAt: typeof row.hold_expires_at === 'string' ? row.hold_expires_at : undefined,
    cancelledAt: typeof row.cancelled_at === 'string' ? row.cancelled_at : undefined,
    cancelledReason: typeof row.cancelled_reason === 'string' ? row.cancelled_reason : undefined,
  };
}

export function mapDbDamageReportRow(row: Record<string, unknown>): DamageReport {
  return {
    id: String(row.id || ''),
    reportNo: String(row.report_no || ''),
    assetOrLocation: String(row.asset_or_location || ''),
    assetCode: typeof row.asset_code === 'string' ? row.asset_code : undefined,
    assetId: typeof row.asset_id === 'string' ? row.asset_id : undefined,
    roomId: typeof row.room_id === 'string' ? row.room_id : undefined,
    reporterUid: String(row.reporter_uid || ''),
    reporterName: String(row.reporter_name || ''),
    channelSource: String(row.channel_source || 'DASHBOARD_FALLBACK') as ChannelSource,
    description: String(row.description || ''),
    urgency: String(row.urgency || 'SEDANG') as DamageUrgency,
    hasPhoto: Boolean(row.has_photo),
    photoName: typeof row.photo_name === 'string' ? row.photo_name : undefined,
    assignedToUid: typeof row.assigned_to_uid === 'string' ? row.assigned_to_uid : undefined,
    assignedToName: typeof row.assigned_to_name === 'string' ? row.assigned_to_name : undefined,
    progressNotes: Array.isArray(row.progress_notes) ? (row.progress_notes as string[]) : [],
    repairProofName: typeof row.repair_proof_name === 'string' ? row.repair_proof_name : undefined,
    status: String(row.status || 'OPEN') as DamageStatus,
    createdAt: formatDbTimestamp(row.created_at),
    closedAt: typeof row.closed_at === 'string' ? row.closed_at : undefined,
    slaHours: typeof row.sla_hours === 'number' ? row.sla_hours : undefined,
    slaTargetAt: typeof row.sla_target_at === 'string' ? row.sla_target_at : undefined,
    estimatedCost: typeof row.estimated_cost === 'number' ? row.estimated_cost : undefined,
    actualCost: typeof row.actual_cost === 'number' ? row.actual_cost : undefined,
    statusHistory: Array.isArray(row.status_history)
      ? (row.status_history as DamageStatusHistoryEntry[])
      : undefined,
  };
}

export function mapDbProcurementRow(row: Record<string, unknown>): ProcurementRequest {
  return {
    id: String(row.id || ''),
    procurementNo: String(row.procurement_no || ''),
    proposalLetterNo: typeof row.proposal_letter_no === 'string' ? row.proposal_letter_no : undefined,
    requesterUid: String(row.requester_uid || ''),
    requesterName: String(row.requester_name || ''),
    requesterUnit: String(row.requester_unit || ''),
    fiscalYear: Number(row.fiscal_year ?? new Date().getFullYear()),
    fundingSource: String(row.funding_source || ''),
    urgency: String(row.urgency || 'SEDANG') as ProcurementRequest['urgency'],
    justification: String(row.justification || ''),
    items: Array.isArray(row.items) ? (row.items as ProcurementRequest['items']) : [],
    totalEstimatedCost: Number(row.total_estimated_cost ?? 0),
    status: String(row.status || 'PENDING_REVIEW') as ProcurementRequest['status'],
    createdAt: formatDbTimestamp(row.created_at),
    decisionBy: typeof row.decision_by === 'string' ? row.decision_by : undefined,
    decisionAt: typeof row.decision_at === 'string' ? row.decision_at : undefined,
    decisionNotes: typeof row.decision_notes === 'string' ? row.decision_notes : undefined,
    realizedAt: typeof row.realized_at === 'string' ? row.realized_at : undefined,
    realizedBy: typeof row.realized_by === 'string' ? row.realized_by : undefined,
    realizedAssetCodes: Array.isArray(row.realized_asset_codes)
      ? (row.realized_asset_codes as string[])
      : undefined,
    approvalHistory: Array.isArray(row.approval_history)
      ? (row.approval_history as ProcurementApprovalEntry[])
      : undefined,
    rabRevisions: Array.isArray(row.rab_revisions)
      ? (row.rab_revisions as ProcurementRabRevision[])
      : undefined,
    vendorQuotes: Array.isArray(row.vendor_quotes)
      ? (row.vendor_quotes as ProcurementVendorQuote[])
      : undefined,
    supportingDocuments: Array.isArray(row.supporting_documents)
      ? (row.supporting_documents as string[])
      : undefined,
    realizedBudget: typeof row.realized_budget === 'number' ? row.realized_budget : undefined,
    realizationNotes: typeof row.realization_notes === 'string' ? row.realization_notes : undefined,
  };
}

export function mapDbAuditLogRow(row: Record<string, unknown>): AuditLogEntry {
  return {
    id: String(row.id || ''),
    actorName: String(row.actor_name || ''),
    actorRole: String(row.actor_role || 'MAHASISWA') as UserRole,
    action: String(row.action || ''),
    entityType: String(row.entity_type || 'LAPORAN') as AuditLogEntry['entityType'],
    entityId: String(row.entity_id || ''),
    timestamp: formatDbTimestamp(row.timestamp ?? row.created_at),
    summary: String(row.summary || ''),
    correlationId:
      typeof row.correlation_id === 'string'
        ? row.correlation_id
        : typeof row.request_id === 'string'
          ? row.request_id
          : undefined,
  };
}

export async function appendAuditLogInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  action: string,
  entityType: AuditLogEntry['entityType'],
  entityId: string,
  summary: string,
  requestId?: string,
  correlationId?: string
): Promise<void> {
  const corr = correlationId ?? requestId ?? `cor_${crypto.randomBytes(5).toString('hex')}`;
  await supabase.from('audit_logs').insert({
    id: `aud_${crypto.randomBytes(6).toString('hex')}`,
    actor_uid: actor.uid,
    actor_name: actor.name,
    actor_role: actor.role,
    action,
    entity_type: entityType,
    entity_id: entityId,
    timestamp: nowTimestamp(),
    summary,
    request_id: corr,
    correlation_id: corr,
    changes_safe: {},
  });
}

export async function recordAssetMovementInSupabase(
  supabase: SupabaseClient,
  movement: Omit<AssetMovement, 'id' | 'createdAt'>
): Promise<void> {
  try {
    await supabase.from('asset_movements').insert({
      id: `mov_${crypto.randomBytes(6).toString('hex')}`,
      asset_id: movement.assetId ?? null,
      asset_code: movement.assetCode,
      movement_type: movement.movementType,
      qty_delta: movement.qtyDelta,
      previous_qty: movement.previousQty ?? null,
      next_qty: movement.nextQty ?? null,
      from_location: movement.fromLocation ?? null,
      to_location: movement.toLocation ?? null,
      previous_condition: movement.previousCondition ?? null,
      next_condition: movement.nextCondition ?? null,
      previous_pic: movement.previousPic ?? null,
      next_pic: movement.nextPic ?? null,
      actor_uid: movement.actorUid ?? null,
      actor_name: movement.actorName,
      reason: movement.reason,
      created_at: new Date().toISOString(),
    });
  } catch {
    // non-fatal if table is absent in legacy test mocks without asset_movements
  }
}

export async function syncBorrowRequestItemsInSupabase(
  supabase: SupabaseClient,
  requestId: string,
  items: BorrowRequest['items']
): Promise<void> {
  try {
    await supabase.from('borrow_request_items').delete().eq('request_id', requestId);
    if (items.length > 0) {
      await supabase.from('borrow_request_items').upsert(
        items.map((item, idx) => ({
          id: `bri_${requestId}_${idx}_${crypto.randomBytes(2).toString('hex')}`,
          request_id: requestId,
          asset_id: item.assetId,
          asset_code: item.assetCode,
          asset_name: item.assetName,
          qty: item.qty,
        })),
        { onConflict: 'id' }
      );
    }
  } catch {
    // non-fatal if relational table is not present in older mock DBs
  }
}

export async function recordQrVerificationLogInSupabase(
  supabase: SupabaseClient,
  entry: {
    ticketId: string;
    requestId: string;
    outcome: 'VALID' | 'INVALID_TOKEN' | 'EXPIRED' | 'REVOKED' | 'REPLAY_BLOCKED';
    actorUid: string;
    actorName: string;
    details: string;
  }
): Promise<void> {
  try {
    await supabase.from('qr_verification_logs').insert({
      id: `qrv_${crypto.randomBytes(6).toString('hex')}`,
      ticket_id: entry.ticketId,
      request_id: entry.requestId,
      outcome: entry.outcome,
      actor_uid: entry.actorUid,
      actor_name: entry.actorName,
      details: entry.details,
      created_at: new Date().toISOString(),
    });
  } catch {
    // non-fatal on mocks without qr_verification_logs
  }
}

// --- Live Snapshot & AI Grounding Fetch ---

export async function fetchOperationalSnapshotFromSupabase(
  supabase: SupabaseClient,
  actor: CampusUser
): Promise<RepoResult<{ snapshot: OperationalSnapshotPayload }>> {
  const isOperator = OPERATOR_ROLES.includes(actor.role);
  const isAdminOrLeader = ADMIN_OR_LEADER_ROLES.includes(actor.role);

  const borrowQuery = isOperator
    ? supabase.from('borrow_requests').select('*').order('created_at', { ascending: false }).limit(200)
    : supabase
        .from('borrow_requests')
        .select('*')
        .eq('requester_uid', actor.uid)
        .order('created_at', { ascending: false })
        .limit(100);

  const bookingQuery = isOperator
    ? supabase.from('room_bookings').select('*').order('created_at', { ascending: false }).limit(200)
    : supabase
        .from('room_bookings')
        .select('*')
        .eq('requester_uid', actor.uid)
        .order('created_at', { ascending: false })
        .limit(100);

  const damageQuery = isOperator
    ? supabase.from('damage_reports').select('*').order('created_at', { ascending: false }).limit(200)
    : supabase
        .from('damage_reports')
        .select('*')
        .eq('reporter_uid', actor.uid)
        .order('created_at', { ascending: false })
        .limit(100);

  const procurementQuery = isOperator
    ? supabase.from('procurement_requests').select('*').order('created_at', { ascending: false }).limit(200)
    : supabase
        .from('procurement_requests')
        .select('*')
        .eq('requester_uid', actor.uid)
        .order('created_at', { ascending: false })
        .limit(100);

  const [
    assetsRes,
    itemsRes,
    movementsRes,
    masterRefsRes,
    roomsRes,
    locksRes,
    borrowRes,
    bookingRes,
    damageRes,
    procRes,
    usersRes,
    auditRes,
    seedRes,
    txRes,
    qrRes,
  ] = await Promise.all([
    supabase.from('assets').select('*').limit(500),
    supabase.from('asset_items').select('*').limit(200),
    isOperator
      ? supabase.from('asset_movements').select('*').order('created_at', { ascending: false }).limit(200)
      : Promise.resolve({ data: null, error: null }),
    supabase.from('settings').select('*').eq('id', 'asset_master_refs').maybeSingle(),
    supabase.from('rooms').select('*').limit(100),
    supabase.from('room_slots_locks').select('*').limit(200),
    borrowQuery,
    bookingQuery,
    damageQuery,
    procurementQuery,
    isOperator ? supabase.from('users').select('*').limit(300) : Promise.resolve({ data: null, error: null }),
    isAdminOrLeader
      ? supabase.from('audit_logs').select('*').order('timestamp', { ascending: false }).limit(150)
      : Promise.resolve({ data: null, error: null }),
    supabase.from('settings').select('id, seeded').eq('id', 'seed_status').maybeSingle(),
    isOperator
      ? supabase.from('borrow_transactions').select('*').limit(200)
      : Promise.resolve({ data: null, error: null }),
    isOperator
      ? supabase.from('qr_tickets').select('*').limit(200)
      : Promise.resolve({ data: null, error: null }),
  ]);

  if (assetsRes.error) {
    return {
      ok: false,
      statusCode: 502,
      error: `Gagal mengambil data aset dari Supabase: ${assetsRes.error.message}`,
    };
  }

  const assets = Array.isArray(assetsRes.data)
    ? (assetsRes.data as Record<string, unknown>[]).map(mapDbAssetRow)
    : [];
  const assetItems = Array.isArray(itemsRes.data)
    ? (itemsRes.data as Record<string, unknown>[]).map(mapDbAssetItemRow)
    : [];
  const rooms = Array.isArray(roomsRes.data)
    ? (roomsRes.data as Record<string, unknown>[]).map(mapDbRoomRow)
    : [];
  const slotLocks = Array.isArray(locksRes.data)
    ? (locksRes.data as Record<string, unknown>[]).map(mapDbSlotLockRow)
    : [];
  const borrowRequests = Array.isArray(borrowRes.data)
    ? (borrowRes.data as Record<string, unknown>[]).map(mapDbBorrowRequestRow)
    : [];
  const bookings = Array.isArray(bookingRes.data)
    ? (bookingRes.data as Record<string, unknown>[]).map(mapDbRoomBookingRow)
    : [];
  const damageReports = Array.isArray(damageRes.data)
    ? (damageRes.data as Record<string, unknown>[]).map(mapDbDamageReportRow)
    : [];
  const procurements = Array.isArray(procRes.data)
    ? (procRes.data as Record<string, unknown>[]).map(mapDbProcurementRow)
    : [];

  const users = isOperator && Array.isArray(usersRes.data)
    ? (usersRes.data as Record<string, unknown>[]).map(mapDbUserRowToCampusUser)
    : [actor];

  const auditLogs = isAdminOrLeader && Array.isArray(auditRes.data)
    ? (auditRes.data as Record<string, unknown>[]).map(mapDbAuditLogRow)
    : [];

  const borrowTransactionsByReq: Record<string, BorrowTransaction> = {};
  if (Array.isArray(txRes.data)) {
    for (const row of txRes.data as Record<string, unknown>[]) {
      const tx = mapDbBorrowTransactionRow(row);
      if (tx.requestId) borrowTransactionsByReq[tx.requestId] = tx;
    }
  }
  for (const br of borrowRequests) {
    if (br.transaction && !borrowTransactionsByReq[br.id]) {
      borrowTransactionsByReq[br.id] = br.transaction;
    }
  }

  const qrTicketsById: Record<string, QrTicket> = {};
  if (Array.isArray(qrRes.data)) {
    for (const row of qrRes.data as Record<string, unknown>[]) {
      const tkt = mapDbQrTicketRow(row);
      if (tkt.ticketId) qrTicketsById[tkt.ticketId] = tkt;
    }
  }
  for (const br of borrowRequests) {
    if (br.qrTicket && br.qrTicket.ticketId && !qrTicketsById[br.qrTicket.ticketId]) {
      qrTicketsById[br.qrTicket.ticketId] = br.qrTicket;
    }
  }

  const isSeeded = Boolean((seedRes.data as { seeded?: boolean } | null)?.seeded);

  const assetMovements: AssetMovement[] = Array.isArray(movementsRes.data)
    ? (movementsRes.data as Record<string, unknown>[]).map((r) => ({
        id: String(r.id || ''),
        assetId: typeof r.asset_id === 'string' ? r.asset_id : undefined,
        assetCode: String(r.asset_code || ''),
        movementType: String(r.movement_type || 'MUTASI_LOKASI') as AssetMovementType,
        qtyDelta: Number(r.qty_delta ?? 0),
        previousQty: typeof r.previous_qty === 'number' ? r.previous_qty : undefined,
        nextQty: typeof r.next_qty === 'number' ? r.next_qty : undefined,
        fromLocation: typeof r.from_location === 'string' ? r.from_location : undefined,
        toLocation: typeof r.to_location === 'string' ? r.to_location : undefined,
        previousCondition: typeof r.previous_condition === 'string' ? (r.previous_condition as AssetCondition) : undefined,
        nextCondition: typeof r.next_condition === 'string' ? (r.next_condition as AssetCondition) : undefined,
        previousPic: typeof r.previous_pic === 'string' ? r.previous_pic : undefined,
        nextPic: typeof r.next_pic === 'string' ? r.next_pic : undefined,
        actorUid: typeof r.actor_uid === 'string' ? r.actor_uid : undefined,
        actorName: String(r.actor_name || ''),
        reason: String(r.reason || ''),
        createdAt: formatDbTimestamp(r.created_at),
      }))
    : [];

  const rawRefsData = (masterRefsRes?.data as { data?: Partial<AssetMasterRefs> } | null)?.data;
  const assetMasterRefs: AssetMasterRefs | undefined =
    rawRefsData && typeof rawRefsData === 'object'
      ? {
          categories: normalizeMasterRefList(Array.isArray(rawRefsData.categories) ? rawRefsData.categories : []),
          pics: normalizeMasterRefList(Array.isArray(rawRefsData.pics) ? rawRefsData.pics : []),
          rooms: normalizeMasterRefList(Array.isArray(rawRefsData.rooms) ? rawRefsData.rooms : []),
        }
      : undefined;

  return {
    ok: true,
    statusCode: 200,
    snapshot: {
      users,
      assets,
      assetItems,
      assetMovements,
      assetMasterRefs,
      rooms,
      slotLocks,
      borrowRequests,
      borrowTransactionsByReq,
      qrTicketsById,
      bookings,
      damageReports,
      procurements,
      auditLogs,
      isSeeded,
    },
  };
}

export async function fetchLiveAiContextFromSupabase(
  supabase: SupabaseClient,
  actor: CampusUser
): Promise<{
  assets: Asset[];
  rooms: Room[];
  slotLocks: RoomSlotLock[];
  borrowRequests: BorrowRequest[];
}> {
  const isOperator = OPERATOR_ROLES.includes(actor.role);
  const borrowQuery = isOperator
    ? supabase.from('borrow_requests').select('*').order('created_at', { ascending: false }).limit(100)
    : supabase
        .from('borrow_requests')
        .select('*')
        .eq('requester_uid', actor.uid)
        .order('created_at', { ascending: false })
        .limit(50);

  const [assetsRes, roomsRes, locksRes, borrowRes] = await Promise.all([
    supabase.from('assets').select('*').limit(500),
    supabase.from('rooms').select('*').limit(100),
    supabase.from('room_slots_locks').select('*').limit(200),
    borrowQuery,
  ]);

  return {
    assets: Array.isArray(assetsRes.data)
      ? (assetsRes.data as Record<string, unknown>[]).map(mapDbAssetRow)
      : [],
    rooms: Array.isArray(roomsRes.data)
      ? (roomsRes.data as Record<string, unknown>[]).map(mapDbRoomRow)
      : [],
    slotLocks: Array.isArray(locksRes.data)
      ? (locksRes.data as Record<string, unknown>[]).map(mapDbSlotLockRow)
      : [],
    borrowRequests: Array.isArray(borrowRes.data)
      ? (borrowRes.data as Record<string, unknown>[]).map(mapDbBorrowRequestRow)
      : [],
  };
}

// --- Seed Demo (Strictly Guarded for Non-Production Only) ---

export async function seedDemoDataInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  options?: { nodeEnv?: string }
): Promise<RepoResult<{ message: string; alreadySeeded?: boolean }>> {
  const envName = options?.nodeEnv ?? process.env.NODE_ENV;
  if (envName === 'production') {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: pemuatan data dummy tidak diizinkan pada environment production.',
    };
  }
  if (!ADMIN_ROLES.includes(actor.role)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin yang dapat memuat data demo.',
    };
  }

  const seedCheck = await supabase
    .from('settings')
    .select('id, seeded')
    .eq('id', 'seed_status')
    .maybeSingle();

  if ((seedCheck.data as { seeded?: boolean } | null)?.seeded) {
    return { ok: true, statusCode: 200, alreadySeeded: true, message: 'Data demo sudah pernah dimuat sebelumnya.' };
  }

  const demoUsers = INITIAL_USERS.slice(0, 6)
    .filter((u) => u.email.toLowerCase() !== actor.email.toLowerCase())
    .map((u) => ({
      uid: u.uid,
      campus_id: u.campusId,
      campus_id_type: u.campusIdType,
      name: u.name,
      email: u.email,
      unit: u.unit,
      role: u.role,
      account_status: u.accountStatus,
      whatsapp_linked: u.whatsappLinked,
      telegram_linked: u.telegramLinked,
      auth_method: 'GOOGLE_ONLY',
    }));

  if (demoUsers.length > 0) {
    await supabase.from('users').upsert(demoUsers, { onConflict: 'uid' });
  }
  await supabase.from('assets').upsert(INITIAL_ASSETS.map(toDbAssetRow), { onConflict: 'id' });
  await supabase.from('asset_items').upsert(INITIAL_ASSET_ITEMS.map(toDbAssetItemRow), { onConflict: 'id' });
  await supabase.from('rooms').upsert(INITIAL_ROOMS.map(toDbRoomRow), { onConflict: 'id' });
  await supabase.from('room_slots_locks').upsert(INITIAL_SLOT_LOCKS.map(toDbSlotLockRow), { onConflict: 'id' });

  await supabase.from('borrow_requests').upsert(
    INITIAL_BORROW_REQUESTS.map((r) => ({
      id: r.id,
      request_no: r.requestNo,
      letter_no: r.letterNo ?? null,
      requester_uid: r.requesterUid,
      requester_name: r.requesterName,
      requester_campus_id: r.requesterCampusId,
      requester_id_type: r.requesterIdType,
      requester_unit: r.requesterUnit,
      channel_source: r.channelSource,
      items: r.items,
      start_at: r.startAt,
      due_at: r.dueAt,
      purpose: r.purpose,
      usage_location: r.usageLocation,
      notes: r.notes ?? null,
      status: r.status,
      decision_by: r.decisionBy ?? null,
      decision_at: r.decisionAt ?? null,
      decision_reason: r.decisionReason ?? null,
      qr_ticket_id: r.qrTicket?.ticketId ?? r.qrTicketId ?? null,
      qr_ticket: r.qrTicket ?? null,
      transaction: r.transaction ?? null,
    })),
    { onConflict: 'id' }
  );

  for (const r of INITIAL_BORROW_REQUESTS) {
    await syncBorrowRequestItemsInSupabase(supabase, r.id, r.items);
    if (r.qrTicket) {
      await supabase.from('qr_tickets').upsert(
        {
          ticket_id: r.qrTicket.ticketId,
          request_id: r.id,
          token_preview: r.qrTicket.tokenPreview,
          token_hash: r.qrTicket.tokenHash,
          expires_at: r.qrTicket.expiresAt,
          revoked_at: r.qrTicket.revokedAt ?? null,
          used_at: r.qrTicket.usedAt ?? null,
        },
        { onConflict: 'ticket_id' }
      );
    }
    if (r.transaction) {
      await supabase.from('borrow_transactions').upsert(
        {
          id: r.transaction.id,
          request_id: r.id,
          handover_at: r.transaction.handoverAt || nowTimestamp(),
          handover_by: r.transaction.handoverBy || actor.name,
          condition_before: r.transaction.conditionBefore || 'Baik',
          return_at: r.transaction.returnAt ?? null,
          return_by: r.transaction.returnBy ?? null,
          condition_after: r.transaction.conditionAfter ?? null,
          missing_or_damage_notes: r.transaction.missingOrDamageNotes ?? null,
        },
        { onConflict: 'id' }
      );
    }
  }

  await supabase.from('room_bookings').upsert(
    INITIAL_BOOKINGS.map((b) => ({
      id: b.id,
      booking_no: b.bookingNo,
      room_id: b.roomId,
      room_name: b.roomName,
      requester_uid: b.requesterUid,
      requester_name: b.requesterName,
      requester_unit: b.requesterUnit,
      channel_source: b.channelSource,
      date: b.date,
      start_time: b.startTime,
      end_time: b.endTime,
      purpose: b.purpose,
      attendee_count: b.attendeeCount,
      requested_facilities: b.requestedFacilities,
      status: b.status,
      decision_by: b.decisionBy ?? null,
      decision_reason: b.decisionReason ?? null,
      timezone: b.timezone ?? JAKARTA_TIMEZONE,
    })),
    { onConflict: 'id' }
  );

  await supabase.from('damage_reports').upsert(
    INITIAL_DAMAGE_REPORTS.map((d) => {
      const slaHours = d.slaHours ?? computeDamageSlaHours(d.urgency);
      return {
        id: d.id,
        report_no: d.reportNo,
        asset_or_location: d.assetOrLocation,
        asset_code: d.assetCode ?? null,
        asset_id: d.assetId ?? null,
        room_id: d.roomId ?? null,
        reporter_uid: d.reporterUid,
        reporter_name: d.reporterName,
        channel_source: d.channelSource,
        description: d.description,
        urgency: d.urgency,
        has_photo: d.hasPhoto,
        photo_name: d.photoName ?? null,
        assigned_to_uid: d.assignedToUid ?? null,
        assigned_to_name: d.assignedToName ?? null,
        progress_notes: d.progressNotes ?? [],
        repair_proof_name: d.repairProofName ?? null,
        status: d.status,
        closed_at: d.closedAt ?? null,
        sla_hours: slaHours,
        sla_target_at: d.slaTargetAt ?? formatJakartaTimestamp(new Date(), slaHours),
        status_history: d.statusHistory ?? [
          {
            status: d.status,
            at: d.createdAt || nowTimestamp(),
            actorName: d.reporterName,
            note: 'Tiket awal dimuat.',
          },
        ],
      };
    }),
    { onConflict: 'id' }
  );

  await supabase.from('procurement_requests').upsert(
    INITIAL_PROCUREMENT_REQUESTS.map((p) => ({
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
      items: p.items,
      total_estimated_cost: p.totalEstimatedCost,
      status: p.status,
      decision_by: p.decisionBy ?? null,
      decision_at: p.decisionAt ?? null,
      decision_notes: p.decisionNotes ?? null,
      realized_at: p.realizedAt ?? null,
      realized_by: p.realizedBy ?? null,
      realized_asset_codes: p.realizedAssetCodes ?? [],
      approval_history: p.approvalHistory ?? [],
      rab_revisions: p.rabRevisions ?? [],
      vendor_quotes: p.vendorQuotes ?? [],
      supporting_documents: p.supportingDocuments ?? [],
      realized_budget: p.realizedBudget ?? 0,
    })),
    { onConflict: 'id' }
  );

  await supabase.from('settings').upsert(
    {
      id: 'seed_status',
      seeded: true,
      seeded_by: actor.uid,
      seeded_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );

  await appendAuditLogInSupabase(
    supabase,
    actor,
    'SEED_DATA_DEMO_SUPABASE',
    'LAPORAN',
    'seed_status',
    `Memuat data demo awal ke Supabase oleh ${actor.name}.`
  );

  return { ok: true, statusCode: 200, message: 'Data demo berhasil dimuat ke Supabase PostgreSQL.' };
}

// --- Operational CRUD & Workflow Operations ---

export async function createBorrowInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  payload: {
    requesterUid?: string;
    requesterName: string;
    requesterCampusId: string;
    requesterIdType: CampusIdType;
    requesterUnit: string;
    channelSource?: ChannelSource;
    assetId?: string;
    qty?: number;
    items?: Array<{ assetId: string; assetCode?: string; assetName?: string; qty: number }>;
    startAt: string;
    dueAt: string;
    purpose: string;
    usageLocation: string;
  }
): Promise<RepoResult<{ request: BorrowRequest; message: string }>> {
  const rawItems =
    Array.isArray(payload.items) && payload.items.length > 0
      ? payload.items
      : [{ assetId: payload.assetId ?? '', qty: payload.qty ?? 1 }];

  const resolvedItems: Array<{ assetId: string; assetCode: string; assetName: string; qty: number }> = [];
  for (const raw of rawItems) {
    if (!raw.assetId) continue;
    const aRes = await supabase.from('assets').select('*').eq('id', raw.assetId).maybeSingle();
    if (!aRes.data) {
      return { ok: false, statusCode: 404, error: `Master aset dengan ID ${raw.assetId} tidak ditemukan di Supabase.` };
    }
    const asset = mapDbAssetRow(aRes.data as Record<string, unknown>);
    const lineQty = Number.isInteger(raw.qty) && raw.qty > 0 ? raw.qty : 1;
    resolvedItems.push({
      assetId: asset.id,
      assetCode: asset.assetCode,
      assetName: asset.name,
      qty: lineQty,
    });
  }
  if (resolvedItems.length === 0) {
    return { ok: false, statusCode: 400, error: 'Daftar barang/aset pinjaman wajib diisi.' };
  }

  const check = validateBorrowPayload({
    requesterName: payload.requesterName,
    requesterCampusId: payload.requesterCampusId,
    requesterUnit: payload.requesterUnit,
    purpose: payload.purpose,
    usageLocation: payload.usageLocation,
    qty: resolvedItems.reduce((acc, i) => acc + i.qty, 0),
    startAt: payload.startAt,
    dueAt: payload.dueAt,
  });
  if (!check.ok) {
    return { ok: false, statusCode: 400, error: check.error || 'Input peminjaman tidak valid.' };
  }

  const countRes = await supabase.from('borrow_requests').select('id');
  const existingCount = Array.isArray(countRes.data) ? countRes.data.length : 0;
  const requestNo = `PJM-2026-0${143 + existingCount}`;
  const reqId = `req_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  const ownerUid =
    STAFF_ROLES.includes(actor.role) && payload.requesterUid?.trim()
      ? payload.requesterUid.trim()
      : actor.uid;

  const created: BorrowRequest = {
    id: reqId,
    requestNo,
    requesterUid: ownerUid,
    requesterName: payload.requesterName.trim(),
    requesterCampusId: payload.requesterCampusId.trim(),
    requesterIdType: payload.requesterIdType,
    requesterUnit: payload.requesterUnit.trim(),
    channelSource: payload.channelSource ?? 'DASHBOARD_FALLBACK',
    items: resolvedItems,
    startAt: payload.startAt.trim(),
    dueAt: payload.dueAt.trim(),
    purpose: payload.purpose.trim(),
    usageLocation: payload.usageLocation.trim(),
    status: 'PENDING_REVIEW',
    createdAt: nowTimestamp(),
  };

  const ins = await supabase.from('borrow_requests').insert({
    id: created.id,
    request_no: created.requestNo,
    requester_uid: created.requesterUid,
    requester_name: created.requesterName,
    requester_campus_id: created.requesterCampusId,
    requester_id_type: created.requesterIdType,
    requester_unit: created.requesterUnit,
    channel_source: created.channelSource,
    items: created.items,
    start_at: created.startAt,
    due_at: created.dueAt,
    purpose: created.purpose,
    usage_location: created.usageLocation,
    status: created.status,
  });

  if (ins.error) {
    return { ok: false, statusCode: 500, error: ins.error.message };
  }

  await syncBorrowRequestItemsInSupabase(supabase, created.id, created.items);

  await appendAuditLogInSupabase(
    supabase,
    actor,
    'BUAT_PERMOHONAN_PEMINJAMAN',
    'PEMINJAMAN',
    created.requestNo,
    `Membuat permohonan peminjaman ${created.requestNo} (${resolvedItems[0]?.assetName || 'Aset'} x${resolvedItems.reduce((acc, i) => acc + i.qty, 0)}).`
  );

  return { ok: true, statusCode: 201, request: created, message: `Permohonan ${requestNo} disimpan ke Supabase (PENDING_REVIEW).` };
}

export async function updateBorrowInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  id: string,
  updates: {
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
): Promise<RepoResult<{ message: string }>> {
  const existingRes = await supabase.from('borrow_requests').select('*').eq('id', id).maybeSingle();
  if (!existingRes.data) {
    return { ok: false, statusCode: 404, error: 'Permohonan peminjaman tidak ditemukan.' };
  }
  const req = mapDbBorrowRequestRow(existingRes.data as Record<string, unknown>);
  if (!STAFF_ROLES.includes(actor.role) && req.requesterUid !== actor.uid) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: bukan pemilik permohonan.' };
  }
  if (req.status === 'RETURNED' || req.status === 'REJECTED') {
    return { ok: false, statusCode: 400, error: 'Permohonan yang sudah selesai atau ditolak tidak dapat diedit.' };
  }

  const assetRes = await supabase.from('assets').select('*').eq('id', updates.assetId).maybeSingle();
  const asset = assetRes.data ? mapDbAssetRow(assetRes.data as Record<string, unknown>) : null;
  if (!asset) return { ok: false, statusCode: 404, error: 'Master aset tidak ditemukan.' };

  const check = validateBorrowPayload({
    requesterName: updates.requesterName,
    requesterCampusId: updates.requesterCampusId,
    requesterUnit: updates.requesterUnit,
    purpose: updates.purpose,
    usageLocation: updates.usageLocation,
    qty: updates.qty,
    availableQty: req.status === 'PENDING_REVIEW' ? asset.availableQty : undefined,
    startAt: updates.startAt,
    dueAt: updates.dueAt,
  });
  if (!check.ok) return { ok: false, statusCode: 400, error: check.error || 'Data perubahan tidak valid.' };

  const nextItems = [{ assetId: asset.id, assetCode: asset.assetCode, assetName: asset.name, qty: updates.qty }];
  const patchPayload: Record<string, unknown> =
    req.status === 'PENDING_REVIEW'
      ? {
          requester_name: updates.requesterName.trim(),
          requester_campus_id: updates.requesterCampusId.trim(),
          requester_id_type: updates.requesterIdType,
          requester_unit: updates.requesterUnit.trim(),
          items: nextItems,
          start_at: updates.startAt.trim(),
          due_at: updates.dueAt.trim(),
          purpose: updates.purpose.trim(),
          usage_location: updates.usageLocation.trim(),
          notes: updates.notes?.trim() || null,
        }
      : {
          start_at: updates.startAt.trim(),
          due_at: updates.dueAt.trim(),
          purpose: updates.purpose.trim(),
          usage_location: updates.usageLocation.trim(),
          notes: updates.notes?.trim() || null,
        };

  const upd = await supabase.from('borrow_requests').update(patchPayload).eq('id', id);
  if (upd.error) return { ok: false, statusCode: 500, error: upd.error.message };

  if (req.status === 'PENDING_REVIEW') {
    await syncBorrowRequestItemsInSupabase(supabase, id, nextItems);
  }

  await appendAuditLogInSupabase(
    supabase,
    actor,
    'UBAH_PEMINJAMAN',
    'PEMINJAMAN',
    req.requestNo,
    `Memperbarui data peminjaman ${req.requestNo}.`
  );
  return { ok: true, statusCode: 200, message: `Data peminjaman ${req.requestNo} berhasil diperbarui.` };
}

export async function approveBorrowInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  id: string,
  note: string
): Promise<RepoResult<{ ticket: QrTicket; letterNo: string; request: BorrowRequest; message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin yang dapat menyetujui permohonan.',
    };
  }
  return withRepoTxLock('borrow_and_assets', async () => {
    const existingRes = await supabase.from('borrow_requests').select('*').eq('id', id).maybeSingle();
    if (!existingRes.data) return { ok: false, statusCode: 404, error: 'Permohonan tidak ditemukan.' };
    const req = mapDbBorrowRequestRow(existingRes.data as Record<string, unknown>);
    if (req.status !== 'PENDING_REVIEW') {
      return { ok: false, statusCode: 409, error: 'Permohonan ini sudah diproses sebelumnya.' };
    }
    if (!Array.isArray(req.items) || req.items.length === 0) {
      return { ok: false, statusCode: 400, error: 'Daftar barang pinjaman tidak boleh kosong.' };
    }

    // Aggregate duplicate assetId lines so split lines cannot bypass available stock check
    const aggregatedMap = new Map<string, { assetId: string; assetName: string; qty: number }>();
    for (const line of req.items) {
      if (!Number.isInteger(line.qty) || line.qty < 1) {
        return { ok: false, statusCode: 400, error: 'Jumlah unit pinjaman tidak valid.' };
      }
      const prev = aggregatedMap.get(line.assetId);
      if (prev) {
        prev.qty += line.qty;
      } else {
        aggregatedMap.set(line.assetId, {
          assetId: line.assetId,
          assetName: line.assetName,
          qty: line.qty,
        });
      }
    }

    const assetSnapshots: Array<{ before: Asset; nextAvailable: number; qtyDeducted: number; nextStatus: AssetStatus }> = [];
    for (const agg of aggregatedMap.values()) {
      const aRes = await supabase.from('assets').select('*').eq('id', agg.assetId).maybeSingle();
      if (!aRes.data) {
        return { ok: false, statusCode: 400, error: `Aset "${agg.assetName}" tidak ditemukan.` };
      }
      const asset = mapDbAssetRow(aRes.data as Record<string, unknown>);
      if (asset.availableQty < agg.qty) {
        return {
          ok: false,
          statusCode: 409,
          error: `Stok "${agg.assetName}" tidak mencukupi (tersedia ${asset.availableQty}, diminta ${agg.qty}).`,
        };
      }
      const nextAvailable = asset.availableQty - agg.qty;
      assetSnapshots.push({
        before: asset,
        nextAvailable,
        qtyDeducted: agg.qty,
        nextStatus: nextAvailable === 0 ? 'TIDAK_TERSEDIA' : 'DIPINJAM_SEBAGIAN',
      });
    }

    const countRes = await supabase.from('borrow_requests').select('id');
    const seq = 50 + (Array.isArray(countRes.data) ? countRes.data.length : 0);
    const letterNo = buildOfficialBorrowLetterNo(seq);
    const token = generateRandomQrToken();
    const tokenHash = await sha256Hex(token);
    const ticketId = `TKT-${crypto.randomInt(100000, 999999)}`;
    const minValidExpiry = formatJakartaTimestamp(new Date(), 24);
    const safeExpiresAt = req.dueAt > minValidExpiry ? req.dueAt : minValidExpiry;
    const ticket: QrTicket = {
      ticketId,
      tokenPreview: token,
      tokenHash,
      requestId: req.id,
      expiresAt: safeExpiresAt,
    };
    const decisionAt = nowTimestamp();

    // Try DB-level PostgreSQL atomic RPC if available; fallback to serialized JS transaction
    let usedAtomicRpc = false;
    const supaWithRpc = supabase as unknown as {
      rpc?: (fn: string, params: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
    };
    if (typeof supaWithRpc.rpc === 'function') {
      try {
        const rpcRes = await supaWithRpc.rpc('rpc_approve_borrow_atomic', {
          p_request_id: req.id,
          p_actor_name: actor.name,
          p_note: note,
          p_ticket_id: ticket.ticketId,
          p_token_preview: ticket.tokenPreview,
          p_token_hash: ticket.tokenHash,
          p_expires_at: ticket.expiresAt,
          p_letter_no: letterNo,
          p_decision_at: decisionAt,
        });
        if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object' && 'ok' in rpcRes.data) {
          const payload = rpcRes.data as { ok: boolean; status_code?: number; error?: string };
          if (!payload.ok) {
            return {
              ok: false,
              statusCode: Number(payload.status_code ?? 409),
              error: String(payload.error ?? 'Gagal menyetujui permohonan peminjaman.'),
            };
          }
          usedAtomicRpc = true;
        }
      } catch {
        // Fallback cleanly when running against minimal mock clients
      }
    }

    if (!usedAtomicRpc) {
      for (const snap of assetSnapshots) {
        await supabase
          .from('assets')
          .update({
            available_qty: snap.nextAvailable,
            status: snap.nextStatus,
            updated_at: new Date().toISOString(),
          })
          .eq('id', snap.before.id);
      }

      await supabase.from('qr_tickets').upsert(
        {
          ticket_id: ticket.ticketId,
          request_id: ticket.requestId,
          token_preview: ticket.tokenPreview,
          token_hash: ticket.tokenHash,
          expires_at: ticket.expiresAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'ticket_id' }
      );

      await supabase
        .from('borrow_requests')
        .update({
          status: 'APPROVED',
          letter_no: letterNo,
          decision_by: actor.name,
          decision_at: decisionAt,
          decision_reason: note,
          qr_ticket_id: ticket.ticketId,
          qr_ticket: ticket,
        })
        .eq('id', req.id);
    }

    for (const snap of assetSnapshots) {
      await recordAssetMovementInSupabase(supabase, {
        assetId: snap.before.id,
        assetCode: snap.before.assetCode,
        movementType: 'SERAH_TERIMA_PINJAM',
        qtyDelta: -snap.qtyDeducted,
        previousQty: snap.before.availableQty,
        nextQty: snap.nextAvailable,
        actorUid: actor.uid,
        actorName: actor.name,
        reason: `Reservasi stok persetujuan ${req.requestNo} (${letterNo}).`,
      });
    }
    await syncBorrowRequestItemsInSupabase(supabase, req.id, req.items);

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'SETUJUI_PEMINJAMAN',
      'PEMINJAMAN',
      req.requestNo,
      `Menyetujui ${req.requestNo}, mereservasi stok, menerbitkan surat ${letterNo} dan tiket QR ${ticket.ticketId}.`
    );

    return {
      ok: true,
      statusCode: 200,
      ticket,
      letterNo,
      request: {
        ...req,
        status: 'APPROVED',
        letterNo,
        decisionBy: actor.name,
        decisionAt,
        decisionReason: note,
        qrTicketId: ticket.ticketId,
        qrTicket: ticket,
      },
      message: `Permohonan ${req.requestNo} disetujui. Surat resmi (${letterNo}) dan tiket QR telah diterbitkan.`,
    };
  });
}

export async function rejectBorrowInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  id: string,
  reason: string
): Promise<RepoResult<{ message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  return withRepoTxLock('borrow_and_assets', async () => {
    const existingRes = await supabase.from('borrow_requests').select('*').eq('id', id).maybeSingle();
    if (!existingRes.data) return { ok: false, statusCode: 404, error: 'Permohonan tidak ditemukan.' };
    const req = mapDbBorrowRequestRow(existingRes.data as Record<string, unknown>);
    if (req.status !== 'PENDING_REVIEW') {
      return { ok: false, statusCode: 409, error: 'Permohonan ini sudah diproses sebelumnya.' };
    }

    await supabase
      .from('borrow_requests')
      .update({
        status: 'REJECTED',
        decision_by: actor.name,
        decision_at: nowTimestamp(),
        decision_reason: reason,
      })
      .eq('id', id);

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'TOLAK_PEMINJAMAN',
      'PEMINJAMAN',
      req.requestNo,
      `Menolak ${req.requestNo}: ${reason}`
    );
    return { ok: true, statusCode: 200, message: `Permohonan ${req.requestNo} ditolak.` };
  });
}

export async function revokeQrTicketInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  id: string,
  reason: string
): Promise<RepoResult<{ revokedAt: string; message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  const existingRes = await supabase.from('borrow_requests').select('*').eq('id', id).maybeSingle();
  if (!existingRes.data) return { ok: false, statusCode: 404, error: 'Permohonan tidak ditemukan.' };
  const req = mapDbBorrowRequestRow(existingRes.data as Record<string, unknown>);
  const ticketId = req.qrTicketId ?? req.qrTicket?.ticketId;
  if (!ticketId) return { ok: false, statusCode: 404, error: 'Tiket QR tidak ditemukan.' };

  const qrRes = await supabase.from('qr_tickets').select('*').eq('ticket_id', ticketId).maybeSingle();
  const ticket = qrRes.data ? mapDbQrTicketRow(qrRes.data as Record<string, unknown>) : req.qrTicket;
  if (!ticket) return { ok: false, statusCode: 404, error: 'Tiket QR tidak ditemukan.' };
  if (ticket.usedAt) {
    return { ok: false, statusCode: 400, error: 'Tiket QR sudah dipakai saat serah terima dan tidak dapat dicabut.' };
  }
  if (ticket.revokedAt) {
    return { ok: false, statusCode: 400, error: 'Tiket QR sudah dicabut sebelumnya.' };
  }

  const revokedAt = nowTimestamp();
  const nextTicket = { ...ticket, revokedAt };
  await supabase
    .from('qr_tickets')
    .update({ revoked_at: revokedAt, updated_at: new Date().toISOString() })
    .eq('ticket_id', ticketId);
  await supabase
    .from('borrow_requests')
    .update({ qr_ticket: nextTicket })
    .eq('id', id);

  await appendAuditLogInSupabase(
    supabase,
    actor,
    'CABUT_TIKET_QR',
    'PEMINJAMAN',
    req.requestNo,
    `Mencabut tiket QR ${ticketId}: ${reason}`
  );
  return {
    ok: true,
    statusCode: 200,
    revokedAt,
    message: `Tiket QR ${ticketId} dicabut dan akan ditolak saat pemindaian.`,
  };
}

export async function renewQrTicketInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  id: string
): Promise<RepoResult<{ expiresAt: string; message: string }>> {
  if (!STAFF_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Petugas/Admin SARPRAS.' };
  }
  const existingRes = await supabase.from('borrow_requests').select('*').eq('id', id).maybeSingle();
  if (!existingRes.data) return { ok: false, statusCode: 404, error: 'Permohonan tidak ditemukan.' };
  const req = mapDbBorrowRequestRow(existingRes.data as Record<string, unknown>);
  const ticketId = req.qrTicketId ?? req.qrTicket?.ticketId;
  if (!ticketId) return { ok: false, statusCode: 400, error: 'Tiket QR belum diterbitkan.' };

  const qrRes = await supabase.from('qr_tickets').select('*').eq('ticket_id', ticketId).maybeSingle();
  const ticket = qrRes.data ? mapDbQrTicketRow(qrRes.data as Record<string, unknown>) : req.qrTicket;
  if (!ticket) return { ok: false, statusCode: 404, error: 'Tiket QR belum diterbitkan.' };
  if (ticket.usedAt) return { ok: false, statusCode: 400, error: 'Tiket QR sudah dipakai.' };
  if (ticket.revokedAt) return { ok: false, statusCode: 400, error: 'Tiket QR sudah dicabut.' };

  const nextExpiresAt = formatJakartaTimestamp(new Date(), 24);
  const nextTicket = { ...ticket, expiresAt: nextExpiresAt };

  await supabase
    .from('qr_tickets')
    .update({ expires_at: nextExpiresAt, updated_at: new Date().toISOString() })
    .eq('ticket_id', ticketId);
  await supabase.from('borrow_requests').update({ qr_ticket: nextTicket }).eq('id', id);

  await appendAuditLogInSupabase(
    supabase,
    actor,
    'PERPANJANG_TIKET_QR',
    'PEMINJAMAN',
    req.requestNo,
    `Memperpanjang masa berlaku tiket QR ${ticketId} hingga ${nextExpiresAt}.`
  );
  return {
    ok: true,
    statusCode: 200,
    expiresAt: nextExpiresAt,
    message: `Masa berlaku tiket QR ${ticketId} diperpanjang hingga ${nextExpiresAt}.`,
  };
}

export async function handoverBorrowInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  id: string,
  qrCodeInput: string,
  conditionBefore: string
): Promise<RepoResult<{ usedAt: string; transaction: BorrowTransaction; message: string }>> {
  if (!STAFF_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: serah terima hanya boleh dicatat Petugas/Admin.' };
  }
  return withRepoTxLock('borrow_and_assets', async () => {
    const existingRes = await supabase.from('borrow_requests').select('*').eq('id', id).maybeSingle();
    if (!existingRes.data) return { ok: false, statusCode: 404, error: 'Permohonan tidak ditemukan.' };
    const req = mapDbBorrowRequestRow(existingRes.data as Record<string, unknown>);
    const ticketId = req.qrTicketId ?? req.qrTicket?.ticketId;

    if (req.status === 'HANDED_OVER' || req.status === 'RETURNED') {
      if (ticketId) {
        await recordQrVerificationLogInSupabase(supabase, {
          ticketId,
          requestId: req.id,
          outcome: 'REPLAY_BLOCKED',
          actorUid: actor.uid,
          actorName: actor.name,
          details: `Pemakaian ulang QR ditolak (status permohonan: ${req.status}).`,
        });
      }
      return { ok: false, statusCode: 409, error: 'Tiket QR ini sudah pernah digunakan (pemakaian ulang ditolak).' };
    }
    if (req.status !== 'APPROVED') {
      return { ok: false, statusCode: 400, error: `Serah terima ditolak karena status saat ini ${req.status}.` };
    }

    const qrRes = ticketId
      ? await supabase.from('qr_tickets').select('*').eq('ticket_id', ticketId).maybeSingle()
      : { data: null };
    const ticket = qrRes.data ? mapDbQrTicketRow(qrRes.data as Record<string, unknown>) : req.qrTicket;

    const now = nowTimestamp();
    const qrCheck = verifyQrTicketToken(ticket, qrCodeInput, now, 'HANDED_OVER');
    if (!qrCheck.ok) {
      const outcome: 'INVALID_TOKEN' | 'EXPIRED' | 'REVOKED' | 'REPLAY_BLOCKED' = ticket?.revokedAt
        ? 'REVOKED'
        : ticket?.handoverUsedAt
          ? 'REPLAY_BLOCKED'
          : ticket && ticket.expiresAt < now
            ? 'EXPIRED'
            : 'INVALID_TOKEN';
      if (ticketId) {
        await recordQrVerificationLogInSupabase(supabase, {
          ticketId,
          requestId: req.id,
          outcome,
          actorUid: actor.uid,
          actorName: actor.name,
          details: qrCheck.error || 'Token QR ditolak.',
        });
      }
      return {
        ok: false,
        statusCode: outcome === 'REPLAY_BLOCKED' ? 409 : 400,
        error: qrCheck.error || 'Tiket QR tidak valid.',
      };
    }
    if (!conditionBefore || conditionBefore.trim().length < 3) {
      return { ok: false, statusCode: 400, error: 'Kondisi awal barang wajib dicatat minimal 3 karakter.' };
    }

    const trx: BorrowTransaction = {
      id: `trx_${Date.now().toString(36)}`,
      requestId: req.id,
      handoverAt: now,
      handoverBy: actor.name,
      conditionBefore: conditionBefore.trim(),
    };
    const usedTicket = ticket ? { ...ticket, handoverUsedAt: now } : undefined;

    if (ticketId) {
      await supabase
        .from('qr_tickets')
        .update({
          last_verified_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('ticket_id', ticketId);
      await recordQrVerificationLogInSupabase(supabase, {
        ticketId,
        requestId: req.id,
        outcome: 'VALID',
        actorUid: actor.uid,
        actorName: actor.name,
        details: `Verifikasi QR berhasil saat serah terima (${trx.conditionBefore}).`,
      });
    }
    await supabase.from('borrow_transactions').upsert(
      {
        id: trx.id,
        request_id: trx.requestId,
        handover_at: trx.handoverAt,
        handover_by: trx.handoverBy,
        condition_before: trx.conditionBefore,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
    await supabase
      .from('borrow_requests')
      .update({
        status: 'HANDED_OVER',
        qr_ticket: usedTicket ?? null,
        transaction: trx,
      })
      .eq('id', req.id);

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'SERAH_TERIMA_ASET',
      'PEMINJAMAN',
      req.requestNo,
      `Verifikasi QR ${ticketId ?? ''} & mencatat serah terima. Kondisi awal: ${trx.conditionBefore}`
    );

    return {
      ok: true,
      statusCode: 200,
      usedAt: now,
      transaction: trx,
      message: `Serah terima untuk ${req.requestNo} berhasil dicatat.`,
    };
  });
}

export async function returnBorrowInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  id: string,
  conditionAfter: string,
  notes: string,
  qrCodeInput?: string
): Promise<RepoResult<{ message: string }>> {
  if (!STAFF_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: pengembalian hanya untuk Petugas/Admin.' };
  }
  if (!conditionAfter || conditionAfter.trim().length < 3) {
    return { ok: false, statusCode: 400, error: 'Kondisi akhir barang wajib diisi minimal 3 karakter.' };
  }
  return withRepoTxLock('borrow_and_assets', async () => {
    const existingRes = await supabase.from('borrow_requests').select('*').eq('id', id).maybeSingle();
    if (!existingRes.data) return { ok: false, statusCode: 404, error: 'Transaksi tidak ditemukan.' };
    const req = mapDbBorrowRequestRow(existingRes.data as Record<string, unknown>);
    if (req.status === 'RETURNED') {
      return { ok: false, statusCode: 409, error: 'Peminjaman ini sudah dikembalikan sebelumnya.' };
    }
    if (req.status !== 'HANDED_OVER' && req.status !== 'OVERDUE') {
      return { ok: false, statusCode: 400, error: `Pengembalian tidak valid untuk status ${req.status}.` };
    }

    const returnAt = nowTimestamp();
    const ticketId = req.qrTicketId ?? req.qrTicket?.ticketId;
    let updatedQrTicket = req.qrTicket;
    if (qrCodeInput && qrCodeInput.trim() && req.qrTicket) {
      const qrCheck = verifyQrTicketToken(req.qrTicket, qrCodeInput.trim(), returnAt, 'RETURN');
      if (!qrCheck.ok) {
        if (ticketId) {
          await recordQrVerificationLogInSupabase(supabase, {
            ticketId,
            requestId: req.id,
            outcome: 'INVALID_TOKEN',
            actorUid: actor.uid,
            actorName: actor.name,
            details: `Verifikasi QR pengembalian gagal: ${qrCheck.error}`,
          });
        }
        return { ok: false, statusCode: 400, error: qrCheck.error || 'Token QR pengembalian tidak valid/cocok.' };
      }
      if (ticketId) {
        await recordQrVerificationLogInSupabase(supabase, {
          ticketId,
          requestId: req.id,
          outcome: 'VALID',
          actorUid: actor.uid,
          actorName: actor.name,
          details: `Verifikasi QR pengembalian berhasil (${conditionAfter.trim()}).`,
        });
      }
    }
    if (req.qrTicket) {
      updatedQrTicket = { ...req.qrTicket, returnUsedAt: returnAt, usedAt: returnAt };
    }
    if (ticketId) {
      await supabase
        .from('qr_tickets')
        .update({
          used_at: returnAt,
          used_by: actor.name,
          last_verified_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('ticket_id', ticketId);
    }
    for (const line of req.items) {
      const aRes = await supabase.from('assets').select('*').eq('id', line.assetId).maybeSingle();
      if (!aRes.data) continue;
      const asset = mapDbAssetRow(aRes.data as Record<string, unknown>);
      const restored = Math.min(asset.totalQty, asset.availableQty + line.qty);
      const nextHistory = [
        {
          id: `his_${Date.now().toString(36)}`,
          date: returnAt,
          type: 'PENGEMBALIAN' as const,
          summary: `Dikembalikan ${line.qty} unit (${req.requestNo}). ${conditionAfter.trim()}`,
          actorName: actor.name,
        },
        ...asset.history,
      ];
      await supabase
        .from('assets')
        .update({
          available_qty: restored,
          status: restored === asset.totalQty ? 'TERSEDIA' : 'DIPINJAM_SEBAGIAN',
          history: nextHistory,
          updated_at: new Date().toISOString(),
        })
        .eq('id', asset.id);
      await recordAssetMovementInSupabase(supabase, {
        assetId: asset.id,
        assetCode: asset.assetCode,
        movementType: 'PENGEMBALIAN_PINJAM',
        qtyDelta: restored - asset.availableQty,
        previousQty: asset.availableQty,
        nextQty: restored,
        actorUid: actor.uid,
        actorName: actor.name,
        reason: `Pengembalian ${req.requestNo} (${conditionAfter.trim()}).`,
      });
    }

    const existingTxRes = await supabase
      .from('borrow_transactions')
      .select('*')
      .eq('request_id', req.id)
      .maybeSingle();
    const baseTx = existingTxRes.data
      ? mapDbBorrowTransactionRow(existingTxRes.data as Record<string, unknown>)
      : req.transaction ?? { id: `trx_${Date.now().toString(36)}`, requestId: req.id };

    const completedTx: BorrowTransaction = {
      ...baseTx,
      returnAt,
      returnBy: actor.name,
      conditionAfter: conditionAfter.trim(),
      missingOrDamageNotes: notes?.trim() || undefined,
    };

    await supabase.from('borrow_transactions').upsert(
      {
        id: completedTx.id,
        request_id: req.id,
        handover_at: completedTx.handoverAt ?? returnAt,
        handover_by: completedTx.handoverBy ?? actor.name,
        condition_before: completedTx.conditionBefore ?? 'Baik',
        return_at: completedTx.returnAt,
        return_by: completedTx.returnBy,
        condition_after: completedTx.conditionAfter,
        missing_or_damage_notes: completedTx.missingOrDamageNotes ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );

    await supabase
      .from('borrow_requests')
      .update({ status: 'RETURNED', transaction: completedTx, qr_ticket: updatedQrTicket ?? null })
      .eq('id', req.id);

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'PENGEMBALIAN_ASET',
      'PEMINJAMAN',
      req.requestNo,
      `Mencatat pengembalian ${req.requestNo} (${conditionAfter.trim()}) dan memulihkan stok.`
    );

    return { ok: true, statusCode: 200, message: `Pengembalian ${req.requestNo} selesai dicatat dan stok dipulihkan.` };
  });
}

export async function deleteBorrowInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  id: string
): Promise<RepoResult<{ message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  return withRepoTxLock('borrow_and_assets', async () => {
    const existingRes = await supabase.from('borrow_requests').select('*').eq('id', id).maybeSingle();
    if (!existingRes.data) return { ok: false, statusCode: 404, error: 'Permohonan peminjaman tidak ditemukan.' };
    const req = mapDbBorrowRequestRow(existingRes.data as Record<string, unknown>);

    if (req.status === 'RETURNED' || req.status === 'REJECTED') {
      return {
        ok: false,
        statusCode: 409,
        error: `Peminjaman ${req.requestNo} berstatus ${req.status} dan menjadi riwayat permanen; gunakan arsip, bukan hapus permanen.`,
      };
    }

    if (req.status === 'APPROVED' || req.status === 'HANDED_OVER' || req.status === 'OVERDUE') {
      for (const line of req.items) {
        const aRes = await supabase.from('assets').select('*').eq('id', line.assetId).maybeSingle();
        if (!aRes.data) continue;
        const asset = mapDbAssetRow(aRes.data as Record<string, unknown>);
        const restored = Math.min(asset.totalQty, asset.availableQty + line.qty);
        await supabase
          .from('assets')
          .update({
            available_qty: restored,
            status: restored === asset.totalQty ? 'TERSEDIA' : 'DIPINJAM_SEBAGIAN',
            updated_at: new Date().toISOString(),
          })
          .eq('id', asset.id);
        await recordAssetMovementInSupabase(supabase, {
          assetId: asset.id,
          assetCode: asset.assetCode,
          movementType: 'PENYESUAIAN',
          qtyDelta: restored - asset.availableQty,
          previousQty: asset.availableQty,
          nextQty: restored,
          actorUid: actor.uid,
          actorName: actor.name,
          reason: `Pemulihan stok akibat penghapusan peminjaman ${req.requestNo}.`,
        });
      }
    }

    await supabase.from('qr_tickets').delete().eq('request_id', id);
    await supabase.from('borrow_transactions').delete().eq('request_id', id);
    await supabase.from('borrow_request_items').delete().eq('request_id', id);
    await supabase.from('borrow_requests').delete().eq('id', id);

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'HAPUS_PEMINJAMAN',
      'PEMINJAMAN',
      req.requestNo,
      `Menghapus data peminjaman ${req.requestNo} (${req.requesterName}).`
    );
    return { ok: true, statusCode: 200, message: `Peminjaman ${req.requestNo} berhasil dihapus.` };
  });
}

export async function fetchQrTicketByIdInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  ticketId: string
): Promise<RepoResult<{ ticket: QrTicket }>> {
  const res = await supabase.from('qr_tickets').select('*').eq('ticket_id', ticketId).maybeSingle();
  if (!res.data) return { ok: false, statusCode: 404, error: 'Tiket QR tidak ditemukan.' };
  const ticket = mapDbQrTicketRow(res.data as Record<string, unknown>);
  if (!OPERATOR_ROLES.includes(actor.role)) {
    const reqRes = await supabase
      .from('borrow_requests')
      .select('requester_uid')
      .eq('id', ticket.requestId)
      .maybeSingle();
    const ownerUid = (reqRes.data as { requester_uid?: string } | null)?.requester_uid;
    if (ownerUid !== actor.uid) {
      return { ok: false, statusCode: 403, error: 'Akses ditolak terhadap tiket QR ini.' };
    }
  }
  return { ok: true, statusCode: 200, ticket };
}

// --- Bookings & Rooms ---

export async function createBookingInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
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
): Promise<RepoResult<{ booking: RoomBooking; message: string }>> {
  return withRepoTxLock('room_bookings', async () => {
    const [roomRes, locksRes] = await Promise.all([
      supabase.from('rooms').select('*').eq('id', payload.roomId).maybeSingle(),
      supabase.from('room_slots_locks').select('*').eq('room_id', payload.roomId).eq('date', payload.date),
    ]);
    if (!roomRes.data) return { ok: false, statusCode: 404, error: 'Ruangan tidak ditemukan.' };
    const room = mapDbRoomRow(roomRes.data as Record<string, unknown>);
    const existingLocks = Array.isArray(locksRes.data)
      ? (locksRes.data as Record<string, unknown>[]).map(mapDbSlotLockRow)
      : [];

    const check = validateBookingPayload({
      roomId: room.id,
      roomStatus: room.status,
      roomCapacity: room.capacity,
      operatingHours: room.operatingHours,
      date: payload.date,
      startTime: payload.startTime,
      endTime: payload.endTime,
      purpose: payload.purpose,
      attendeeCount: payload.attendeeCount,
      slotLocks: existingLocks,
    });
    if (!check.ok) {
      const isConflict = (check.error || '').toLowerCase().includes('konflik');
      return {
        ok: false,
        statusCode: isConflict ? 409 : 400,
        error: check.error || 'Booking ditolak.',
      };
    }

    const countRes = await supabase.from('room_bookings').select('id');
    const bookingNo = `BKG-2026-00${87 + (Array.isArray(countRes.data) ? countRes.data.length : 0)}`;
    const chosenFacilities =
      payload.requestedFacilities && payload.requestedFacilities.length > 0
        ? payload.requestedFacilities
        : room.facilities.slice(0, 2);
    const holdExpiresAt = formatJakartaTimestamp(new Date(), 48);

    const created: RoomBooking = {
      id: `bkg_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      bookingNo,
      roomId: room.id,
      roomName: room.name,
      requesterUid: actor.uid,
      requesterName: payload.requesterName.trim(),
      requesterUnit: payload.requesterUnit.trim(),
      channelSource: payload.channelSource ?? 'DASHBOARD_FALLBACK',
      date: payload.date,
      startTime: payload.startTime,
      endTime: payload.endTime,
      purpose: payload.purpose.trim(),
      attendeeCount: payload.attendeeCount,
      requestedFacilities: chosenFacilities,
      status: 'PENDING_REVIEW',
      createdAt: nowTimestamp(),
      timezone: JAKARTA_TIMEZONE,
      holdExpiresAt,
    };

    const ins = await supabase.from('room_bookings').insert({
      id: created.id,
      booking_no: created.bookingNo,
      room_id: created.roomId,
      room_name: created.roomName,
      requester_uid: created.requesterUid,
      requester_name: created.requesterName,
      requester_unit: created.requesterUnit,
      channel_source: created.channelSource,
      date: created.date,
      start_time: created.startTime,
      end_time: created.endTime,
      purpose: created.purpose,
      attendee_count: created.attendeeCount,
      requested_facilities: created.requestedFacilities,
      status: created.status,
      timezone: created.timezone,
      hold_expires_at: created.holdExpiresAt,
    });
    if (ins.error) return { ok: false, statusCode: 500, error: ins.error.message };

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'AJUKAN_BOOKING_RUANG',
      'BOOKING_RUANG',
      bookingNo,
      `Mengajukan ${room.name} (${payload.date} ${payload.startTime}-${payload.endTime} WIB).`
    );
    return { ok: true, statusCode: 201, booking: created, message: `Permohonan booking ${bookingNo} disimpan ke Supabase.` };
  });
}

export async function approveBookingInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  bookingId: string,
  note: string
): Promise<RepoResult<{ message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  return withRepoTxLock('room_bookings', async () => {
    const bRes = await supabase.from('room_bookings').select('*').eq('id', bookingId).maybeSingle();
    if (!bRes.data) return { ok: false, statusCode: 404, error: 'Booking tidak ditemukan.' };
    const b = mapDbRoomBookingRow(bRes.data as Record<string, unknown>);
    if (b.status !== 'PENDING_REVIEW') {
      return { ok: false, statusCode: 409, error: `Booking sudah berstatus ${b.status}.` };
    }

    const [roomRes, locksRes] = await Promise.all([
      supabase.from('rooms').select('*').eq('id', b.roomId).maybeSingle(),
      supabase.from('room_slots_locks').select('*').eq('room_id', b.roomId).eq('date', b.date),
    ]);
    if (!roomRes.data) return { ok: false, statusCode: 404, error: 'Master ruangan tidak ditemukan.' };
    const room = mapDbRoomRow(roomRes.data as Record<string, unknown>);
    const slotLocks = Array.isArray(locksRes.data)
      ? (locksRes.data as Record<string, unknown>[]).map(mapDbSlotLockRow)
      : [];

    const check = validateBookingPayload({
      roomId: room.id,
      roomStatus: room.status,
      roomCapacity: room.capacity,
      operatingHours: room.operatingHours,
      date: b.date,
      startTime: b.startTime,
      endTime: b.endTime,
      purpose: b.purpose,
      attendeeCount: b.attendeeCount,
      slotLocks,
    });
    if (!check.ok) return { ok: false, statusCode: 409, error: check.error || 'Slot bentrok.' };

    const buckets = expandTimeRangeToSlotKeys(b.startTime, b.endTime);
    const newLocks: RoomSlotLock[] = buckets.map((bucket) => ({
      id: buildSlotLockDocId(b.roomId, b.date, bucket.slotCode),
      roomId: b.roomId,
      date: b.date,
      startTime: b.startTime,
      endTime: b.endTime,
      bookingId: b.id,
      lockStatus: 'LOCKED',
    }));

    const lockRes = await supabase.from('room_slots_locks').upsert(newLocks.map(toDbSlotLockRow), { onConflict: 'id' });
    if (lockRes.error) {
      const msg = lockRes.error.message || 'Konflik penguncian slot ruangan.';
      return { ok: false, statusCode: 409, error: msg };
    }
    const token = generateRandomQrToken();
    const tokenHash = await sha256Hex(token);
    const ticketId = `TKT-BKG-${Math.floor(100000 + Math.random() * 900000)}`;
    const ticket: QrTicket = {
      ticketId,
      tokenPreview: token,
      tokenHash,
      requestId: b.id,
      expiresAt: `${b.date} 23:59`,
    };

    try {
      await supabase.from('qr_tickets').upsert(
        {
          ticket_id: ticketId,
          request_id: b.id,
          token_preview: token,
          token_hash: tokenHash,
          expires_at: ticket.expiresAt,
        },
        { onConflict: 'ticket_id' }
      );
    } catch {
      // non-fatal
    }

    await supabase
      .from('room_bookings')
      .update({
        status: 'APPROVED',
        decision_by: actor.name,
        decision_reason: note,
        timezone: JAKARTA_TIMEZONE,
        qr_ticket_id: ticketId,
        qr_ticket: ticket,
      })
      .eq('id', b.id);

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'SETUJUI_BOOKING_RUANG',
      'BOOKING_RUANG',
      b.bookingNo,
      `Menyetujui & mengunci ${buckets.length} bucket slot ${b.roomName} (${b.date} ${b.startTime}-${b.endTime} WIB), menerbitkan tiket ${ticketId}.`
    );
    return {
      ok: true,
      statusCode: 200,
      ticket,
      message: `Booking ${b.bookingNo} disetujui, tiket QR ${ticketId} diterbitkan, dan slot waktu telah dikunci.`,
    };
  });
}

export async function checkInBookingInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  bookingId: string,
  qrCodeInput: string,
  conditionBefore?: string
): Promise<RepoResult<{ booking: RoomBooking; message: string }>> {
  if (!STAFF_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: check-in ruangan hanya boleh dicatat Petugas/Admin.' };
  }
  return withRepoTxLock('room_bookings', async () => {
    const bRes = await supabase.from('room_bookings').select('*').eq('id', bookingId).maybeSingle();
    if (!bRes.data) return { ok: false, statusCode: 404, error: 'Booking tidak ditemukan.' };
    const b = mapDbRoomBookingRow(bRes.data as Record<string, unknown>);
    if (b.status === 'CHECKED_IN') {
      return { ok: false, statusCode: 409, error: 'Ruangan ini sudah di-check-in sebelumnya.' };
    }
    if (b.status !== 'APPROVED') {
      return { ok: false, statusCode: 400, error: `Check-in ditolak karena status saat ini ${b.status}.` };
    }

    const ticketId = b.qrTicketId ?? b.qrTicket?.ticketId;
    const ticket = b.qrTicket;
    const now = nowTimestamp();
    const qrCheck = verifyQrTicketToken(ticket, qrCodeInput, now);
    if (!qrCheck.ok) {
      return { ok: false, statusCode: 400, error: qrCheck.error || 'Tiket QR booking tidak valid.' };
    }

    const trx: BorrowTransaction = {
      id: `trx_bkg_${Date.now().toString(36)}`,
      requestId: b.id,
      handoverAt: now,
      handoverBy: actor.name,
      conditionBefore: conditionBefore?.trim() || 'Ruangan bersih, fasilitas lengkap, siap digunakan',
    };

    const usedTicket = ticket ? { ...ticket, usedAt: now } : undefined;
    if (ticketId) {
      try {
        await supabase
          .from('qr_tickets')
          .update({
            used_at: now,
            used_by: actor.name,
            last_verified_at: new Date().toISOString(),
          })
          .eq('ticket_id', ticketId);
      } catch {
        // non-fatal
      }
    }

    await supabase
      .from('room_bookings')
      .update({
        status: 'CHECKED_IN',
        qr_ticket: usedTicket ?? null,
        transaction: trx,
      })
      .eq('id', b.id);

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'CHECK_IN_BOOKING_RUANG',
      'BOOKING_RUANG',
      b.bookingNo,
      `Verifikasi QR & mencatat check-in ${b.roomName} (${b.bookingNo}).`
    );

    const updatedBooking: RoomBooking = {
      ...b,
      status: 'CHECKED_IN',
      qrTicket: usedTicket,
      transaction: trx,
    };

    return {
      ok: true,
      statusCode: 200,
      booking: updatedBooking,
      message: `Check-in ruangan ${b.roomName} (${b.bookingNo}) berhasil dicatat.`,
    };
  });
}

export async function completeBookingInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  bookingId: string,
  qrCodeInput?: string,
  conditionAfter?: string,
  notes?: string
): Promise<RepoResult<{ booking: RoomBooking; message: string }>> {
  if (!STAFF_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: penyelesaian booking hanya boleh dicatat Petugas/Admin.' };
  }
  return withRepoTxLock('room_bookings', async () => {
    const bRes = await supabase.from('room_bookings').select('*').eq('id', bookingId).maybeSingle();
    if (!bRes.data) return { ok: false, statusCode: 404, error: 'Booking tidak ditemukan.' };
    const b = mapDbRoomBookingRow(bRes.data as Record<string, unknown>);
    if (b.status === 'COMPLETED') {
      return { ok: false, statusCode: 409, error: 'Booking ini sudah diselesaikan sebelumnya.' };
    }
    if (b.status !== 'CHECKED_IN' && b.status !== 'APPROVED') {
      return { ok: false, statusCode: 400, error: `Penyelesaian tidak valid untuk status ${b.status}.` };
    }

    const now = nowTimestamp();
    if (qrCodeInput && qrCodeInput.trim() && b.qrTicket) {
      const qrCheck = verifyQrTicketToken(b.qrTicket, qrCodeInput.trim(), now);
      if (!qrCheck.ok && qrCheck.error !== 'Tiket QR ini sudah pernah digunakan sebelumnya.') {
        return { ok: false, statusCode: 400, error: qrCheck.error || 'Tiket QR booking tidak cocok.' };
      }
    }

    // Release slot locks
    await supabase
      .from('room_slots_locks')
      .update({ lock_status: 'RELEASED' })
      .eq('booking_id', b.id);

    const trx: BorrowTransaction = {
      ...(b.transaction ?? { id: `trx_bkg_${Date.now().toString(36)}`, requestId: b.id }),
      returnAt: now,
      returnBy: actor.name,
      conditionAfter: conditionAfter?.trim() || 'Ruangan rapi, fasilitas utuh, kunci dikembalikan',
      missingOrDamageNotes: notes?.trim() || undefined,
    };

    await supabase
      .from('room_bookings')
      .update({
        status: 'COMPLETED',
        transaction: trx,
      })
      .eq('id', b.id);

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'SELESAI_BOOKING_RUANG',
      'BOOKING_RUANG',
      b.bookingNo,
      `Menyelesaikan pemakaian ${b.roomName} (${b.bookingNo}) dan melepaskan slot lock.`
    );

    const updatedBooking: RoomBooking = {
      ...b,
      status: 'COMPLETED',
      transaction: trx,
    };

    return {
      ok: true,
      statusCode: 200,
      booking: updatedBooking,
      message: `Pemakaian ruangan ${b.roomName} (${b.bookingNo}) selesai dan kunci telah dikembalikan.`,
    };
  });
}

export async function rejectBookingInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  bookingId: string,
  reason: string
): Promise<RepoResult<{ message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  return withRepoTxLock('room_bookings', async () => {
    const bRes = await supabase.from('room_bookings').select('*').eq('id', bookingId).maybeSingle();
    if (!bRes.data) return { ok: false, statusCode: 404, error: 'Booking tidak ditemukan.' };
    const b = mapDbRoomBookingRow(bRes.data as Record<string, unknown>);
    if (b.status !== 'PENDING_REVIEW') {
      return { ok: false, statusCode: 409, error: `Booking sudah berstatus ${b.status}.` };
    }
    await supabase
      .from('room_bookings')
      .update({ status: 'REJECTED', decision_by: actor.name, decision_reason: reason })
      .eq('id', bookingId);
    await appendAuditLogInSupabase(
      supabase,
      actor,
      'TOLAK_BOOKING_RUANG',
      'BOOKING_RUANG',
      b.bookingNo,
      `Menolak ${b.bookingNo}: ${reason}`
    );
    return { ok: true, statusCode: 200, message: `Booking ${b.bookingNo} ditolak.` };
  });
}

export async function rescheduleBookingInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  bookingId: string,
  payload: { roomId: string; date: string; startTime: string; endTime: string; reason: string }
): Promise<RepoResult<{ message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  return withRepoTxLock('room_bookings', async () => {
    const bRes = await supabase.from('room_bookings').select('*').eq('id', bookingId).maybeSingle();
    if (!bRes.data) return { ok: false, statusCode: 404, error: 'Booking tidak ditemukan.' };
    const b = mapDbRoomBookingRow(bRes.data as Record<string, unknown>);
    if (b.status !== 'PENDING_REVIEW' && b.status !== 'APPROVED') {
      return { ok: false, statusCode: 409, error: `Booking berstatus ${b.status} tidak dapat diubah jadwalnya.` };
    }
    if (!payload.reason || payload.reason.trim().length < 5) {
      return { ok: false, statusCode: 400, error: 'Alasan perubahan jadwal wajib diisi minimal 5 karakter.' };
    }

    const [roomRes, locksRes] = await Promise.all([
      supabase.from('rooms').select('*').eq('id', payload.roomId).maybeSingle(),
      supabase.from('room_slots_locks').select('*').eq('room_id', payload.roomId).eq('date', payload.date),
    ]);
    if (!roomRes.data) return { ok: false, statusCode: 404, error: 'Ruangan tujuan tidak ditemukan.' };
    const targetRoom = mapDbRoomRow(roomRes.data as Record<string, unknown>);
    const slotLocks = Array.isArray(locksRes.data)
      ? (locksRes.data as Record<string, unknown>[]).map(mapDbSlotLockRow)
      : [];

    const check = validateBookingPayload({
      roomId: targetRoom.id,
      roomStatus: targetRoom.status,
      roomCapacity: targetRoom.capacity,
      operatingHours: targetRoom.operatingHours,
      date: payload.date,
      startTime: payload.startTime,
      endTime: payload.endTime,
      purpose: b.purpose,
      attendeeCount: b.attendeeCount,
      excludeBookingId: b.id,
      slotLocks,
    });
    if (!check.ok) {
      const isConflict = (check.error || '').toLowerCase().includes('konflik');
      return { ok: false, statusCode: isConflict ? 409 : 400, error: check.error || 'Jadwal baru tidak valid atau bentrok.' };
    }

    if (b.status === 'APPROVED') {
      await supabase
        .from('room_slots_locks')
        .update({ lock_status: 'RELEASED' })
        .eq('booking_id', b.id);
      const buckets = expandTimeRangeToSlotKeys(payload.startTime, payload.endTime);
      const acquiredLocks: RoomSlotLock[] = buckets.map((bucket) => ({
        id: buildSlotLockDocId(targetRoom.id, payload.date, bucket.slotCode),
        roomId: targetRoom.id,
        date: payload.date,
        startTime: payload.startTime,
        endTime: payload.endTime,
        bookingId: b.id,
        lockStatus: 'LOCKED',
      }));
      const lockRes = await supabase.from('room_slots_locks').upsert(acquiredLocks.map(toDbSlotLockRow), { onConflict: 'id' });
      if (lockRes.error) {
        return { ok: false, statusCode: 409, error: lockRes.error.message || 'Konflik slot jadwal baru.' };
      }
    }

    await supabase
      .from('room_bookings')
      .update({
        room_id: targetRoom.id,
        room_name: targetRoom.name,
        date: payload.date,
        start_time: payload.startTime,
        end_time: payload.endTime,
        decision_by: actor.name,
        decision_reason: `Jadwal diubah: ${payload.reason.trim()}`,
        timezone: JAKARTA_TIMEZONE,
      })
      .eq('id', bookingId);

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'UBAH_JADWAL_BOOKING',
      'BOOKING_RUANG',
      b.bookingNo,
      `Mengubah jadwal ${b.bookingNo} ke ${targetRoom.name} (${payload.date} ${payload.startTime}-${payload.endTime} WIB).`
    );
    return {
      ok: true,
      statusCode: 200,
      message: `Jadwal ${b.bookingNo} berhasil diubah ke ${targetRoom.name} (${payload.date} ${payload.startTime}–${payload.endTime}).`,
    };
  });
}

export async function cancelBookingInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  bookingId: string,
  reason: string
): Promise<RepoResult<{ message: string }>> {
  return withRepoTxLock('room_bookings', async () => {
    const bRes = await supabase.from('room_bookings').select('*').eq('id', bookingId).maybeSingle();
    if (!bRes.data) return { ok: false, statusCode: 404, error: 'Booking tidak ditemukan.' };
    const b = mapDbRoomBookingRow(bRes.data as Record<string, unknown>);
    if (!ADMIN_ROLES.includes(actor.role) && !(b.requesterUid === actor.uid && b.status === 'PENDING_REVIEW')) {
      return { ok: false, statusCode: 403, error: 'Akses ditolak untuk membatalkan booking ini.' };
    }
    if (b.status === 'CANCELLED') {
      return { ok: false, statusCode: 409, error: 'Booking sudah dibatalkan sebelumnya.' };
    }
    if (b.status !== 'PENDING_REVIEW' && b.status !== 'APPROVED') {
      return { ok: false, statusCode: 400, error: `Booking berstatus ${b.status} tidak dapat dibatalkan.` };
    }
    if (!reason || reason.trim().length < 5) {
      return { ok: false, statusCode: 400, error: 'Alasan pembatalan wajib diisi minimal 5 karakter.' };
    }

    const cancelledAt = nowTimestamp();
    await supabase.from('room_slots_locks').update({ lock_status: 'RELEASED' }).eq('booking_id', b.id);
    await supabase
      .from('room_bookings')
      .update({
        status: 'CANCELLED',
        decision_by: actor.name,
        decision_reason: `Dibatalkan: ${reason.trim()}`,
        cancelled_at: cancelledAt,
        cancelled_reason: reason.trim(),
      })
      .eq('id', bookingId);

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'BATALKAN_BOOKING_RUANG',
      'BOOKING_RUANG',
      b.bookingNo,
      `Membatalkan ${b.bookingNo} & melepas kunci slot. Alasan: ${reason.trim()}`
    );
    return { ok: true, statusCode: 200, message: `Booking ${b.bookingNo} dibatalkan dan slot waktu telah dibuka kembali.` };
  });
}

export async function updateBookingInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  bookingId: string,
  updates: {
    roomId: string;
    requesterName: string;
    requesterUnit: string;
    date: string;
    startTime: string;
    endTime: string;
    purpose: string;
    attendeeCount: number;
    requestedFacilities: string[];
  }
): Promise<RepoResult<{ message: string }>> {
  return withRepoTxLock('room_bookings', async () => {
    const bRes = await supabase.from('room_bookings').select('*').eq('id', bookingId).maybeSingle();
    if (!bRes.data) return { ok: false, statusCode: 404, error: 'Booking tidak ditemukan.' };
    const b = mapDbRoomBookingRow(bRes.data as Record<string, unknown>);
    if (!ADMIN_ROLES.includes(actor.role) && !(b.requesterUid === actor.uid && b.status === 'PENDING_REVIEW')) {
      return { ok: false, statusCode: 403, error: 'Akses ditolak untuk mengubah booking ini.' };
    }
    if (b.status !== 'PENDING_REVIEW' && b.status !== 'APPROVED') {
      return { ok: false, statusCode: 400, error: `Booking berstatus ${b.status} tidak dapat diedit.` };
    }

    const [roomRes, locksRes] = await Promise.all([
      supabase.from('rooms').select('*').eq('id', updates.roomId).maybeSingle(),
      supabase.from('room_slots_locks').select('*').eq('room_id', updates.roomId).eq('date', updates.date),
    ]);
    if (!roomRes.data) return { ok: false, statusCode: 404, error: 'Ruangan tidak ditemukan.' };
    const targetRoom = mapDbRoomRow(roomRes.data as Record<string, unknown>);
    const slotLocks = Array.isArray(locksRes.data)
      ? (locksRes.data as Record<string, unknown>[]).map(mapDbSlotLockRow)
      : [];

    const check = validateBookingPayload({
      roomId: targetRoom.id,
      roomStatus: targetRoom.status,
      roomCapacity: targetRoom.capacity,
      operatingHours: targetRoom.operatingHours,
      date: updates.date,
      startTime: updates.startTime,
      endTime: updates.endTime,
      purpose: updates.purpose,
      attendeeCount: updates.attendeeCount,
      excludeBookingId: b.id,
      slotLocks,
    });
    if (!check.ok) {
      const isConflict = (check.error || '').toLowerCase().includes('konflik');
      return { ok: false, statusCode: isConflict ? 409 : 400, error: check.error || 'Jadwal atau data booking tidak valid.' };
    }

    if (b.status === 'APPROVED') {
      await supabase.from('room_slots_locks').update({ lock_status: 'RELEASED' }).eq('booking_id', b.id);
      const buckets = expandTimeRangeToSlotKeys(updates.startTime, updates.endTime);
      const acquiredLocks: RoomSlotLock[] = buckets.map((bucket) => ({
        id: buildSlotLockDocId(targetRoom.id, updates.date, bucket.slotCode),
        roomId: targetRoom.id,
        date: updates.date,
        startTime: updates.startTime,
        endTime: updates.endTime,
        bookingId: b.id,
        lockStatus: 'LOCKED',
      }));
      await supabase.from('room_slots_locks').upsert(acquiredLocks.map(toDbSlotLockRow), { onConflict: 'id' });
    }

    await supabase
      .from('room_bookings')
      .update({
        room_id: targetRoom.id,
        room_name: targetRoom.name,
        requester_name: updates.requesterName.trim(),
        requester_unit: updates.requesterUnit.trim(),
        date: updates.date,
        start_time: updates.startTime,
        end_time: updates.endTime,
        purpose: updates.purpose.trim(),
        attendee_count: updates.attendeeCount,
        requested_facilities: updates.requestedFacilities,
        timezone: JAKARTA_TIMEZONE,
      })
      .eq('id', bookingId);

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'UBAH_BOOKING_RUANG',
      'BOOKING_RUANG',
      b.bookingNo,
      `Memperbarui booking ${b.bookingNo} (${targetRoom.name}, ${updates.date} ${updates.startTime}-${updates.endTime} WIB).`
    );
    return { ok: true, statusCode: 200, message: `Booking ${b.bookingNo} berhasil diperbarui.` };
  });
}

export async function deleteBookingInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  bookingId: string
): Promise<RepoResult<{ message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  return withRepoTxLock('room_bookings', async () => {
    const bRes = await supabase.from('room_bookings').select('*').eq('id', bookingId).maybeSingle();
    if (!bRes.data) return { ok: false, statusCode: 404, error: 'Booking tidak ditemukan.' };
    const b = mapDbRoomBookingRow(bRes.data as Record<string, unknown>);

    if (b.status === 'APPROVED' || b.status === 'CHECKED_IN' || b.status === 'COMPLETED') {
      return {
        ok: false,
        statusCode: 409,
        error: `Booking ${b.bookingNo} berstatus ${b.status} dan tidak dapat dihapus. Batalkan atau selesaikan melalui alur booking.`,
      };
    }

    await supabase.from('room_slots_locks').delete().eq('booking_id', bookingId);
    await supabase.from('room_bookings').delete().eq('id', bookingId);
    await appendAuditLogInSupabase(
      supabase,
      actor,
      'HAPUS_BOOKING_RUANG',
      'BOOKING_RUANG',
      b.bookingNo,
      `Menghapus booking ruangan ${b.bookingNo}.`
    );
    return { ok: true, statusCode: 200, message: `Booking ${b.bookingNo} berhasil dihapus.` };
  });
}

export async function addRoomInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  payload: Omit<Room, 'id'>
): Promise<RepoResult<{ room: Room; message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  const normalizedPayload: Omit<Room, 'id'> = {
    ...payload,
    photoUrl: normalizeRoomPhotoUrl(payload.photoUrl),
  };
  const existingRes = await supabase.from('rooms').select('room_code');
  const existingCodes = Array.isArray(existingRes.data)
    ? (existingRes.data as { room_code?: string }[]).map((r) => String(r.room_code || ''))
    : [];
  const check = validateRoomPayload({ ...normalizedPayload, existingRoomCodes: existingCodes });
  if (!check.ok) return { ok: false, statusCode: 400, error: check.error || 'Data ruangan tidak valid.' };

  const room: Room = { ...normalizedPayload, id: `rm_${Date.now().toString(36)}` };
  const ins = await supabase.from('rooms').insert(toDbRoomRow(room));
  if (ins.error) return { ok: false, statusCode: 500, error: ins.error.message };
  await appendAuditLogInSupabase(supabase, actor, 'TAMBAH_RUANGAN', 'BOOKING_RUANG', room.roomCode, `Menambahkan ruangan ${room.name}.`);
  return { ok: true, statusCode: 201, room, message: `Master ruangan ${room.roomCode} berhasil disimpan ke Supabase.` };
}

export async function updateRoomInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  roomId: string,
  updates: Omit<Room, 'id'>
): Promise<RepoResult<{ message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  const normalizedUpdates: Omit<Room, 'id'> = {
    ...updates,
    photoUrl: normalizeRoomPhotoUrl(updates.photoUrl),
  };
  const existingRes = await supabase.from('rooms').select('id, room_code');
  const rows = (existingRes.data ?? []) as { id: string; room_code: string }[];
  if (!rows.some((r) => r.id === roomId)) {
    return { ok: false, statusCode: 404, error: 'Ruangan tidak ditemukan.' };
  }
  const check = validateRoomPayload({
    ...normalizedUpdates,
    existingRoomCodes: rows.filter((r) => r.id !== roomId).map((r) => r.room_code),
  });
  if (!check.ok) return { ok: false, statusCode: 400, error: check.error || 'Data ruangan tidak valid.' };

  await supabase.from('rooms').update(toDbRoomRow({ id: roomId, ...normalizedUpdates })).eq('id', roomId);
  await supabase.from('room_bookings').update({ room_name: normalizedUpdates.name }).eq('room_id', roomId);
  await appendAuditLogInSupabase(supabase, actor, 'UBAH_RUANGAN', 'BOOKING_RUANG', normalizedUpdates.roomCode, `Memperbarui data ruangan ${normalizedUpdates.name}.`);
  return { ok: true, statusCode: 200, message: `Ruangan ${normalizedUpdates.name} berhasil diperbarui.` };
}

export async function updateRoomStatusInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  roomId: string,
  nextStatus: RoomStatus
): Promise<RepoResult<{ message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  const res = await supabase.from('rooms').select('*').eq('id', roomId).maybeSingle();
  if (!res.data) return { ok: false, statusCode: 404, error: 'Ruangan tidak ditemukan.' };
  const room = mapDbRoomRow(res.data as Record<string, unknown>);
  await supabase.from('rooms').update({ status: nextStatus }).eq('id', roomId);
  await appendAuditLogInSupabase(supabase, actor, 'UBAH_STATUS_RUANGAN', 'BOOKING_RUANG', room.roomCode, `Mengubah status ${room.name} menjadi ${nextStatus}.`);
  return { ok: true, statusCode: 200, message: `Status ruangan ${room.name} diubah menjadi ${nextStatus}.` };
}

export async function deleteRoomInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  roomId: string
): Promise<RepoResult<{ message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  return withRepoTxLock('room_bookings', async () => {
    const res = await supabase.from('rooms').select('*').eq('id', roomId).maybeSingle();
    if (!res.data) return { ok: false, statusCode: 404, error: 'Ruangan tidak ditemukan.' };
    const room = mapDbRoomRow(res.data as Record<string, unknown>);

    const [activeBookingsRes, activeLocksRes] = await Promise.all([
      supabase.from('room_bookings').select('id, status').eq('room_id', roomId),
      supabase.from('room_slots_locks').select('id, lock_status').eq('room_id', roomId),
    ]);
    const activeBooking = ((activeBookingsRes.data ?? []) as { status?: string }[]).some(
      (b) => b.status === 'PENDING_REVIEW' || b.status === 'APPROVED'
    );
    const activeLock = ((activeLocksRes.data ?? []) as { lock_status?: string }[]).some(
      (l) => l.lock_status === 'LOCKED'
    );
    if (activeBooking || activeLock) {
      return {
        ok: false,
        statusCode: 409,
        error: `Ruangan ${room.name} masih memiliki jadwal/booking aktif dan tidak dapat dihapus sebelum dibatalkan atau diselesaikan.`,
      };
    }

    await supabase.from('room_slots_locks').delete().eq('room_id', roomId);
    await supabase.from('room_bookings').delete().eq('room_id', roomId);
    await supabase.from('rooms').delete().eq('id', roomId);
    await appendAuditLogInSupabase(supabase, actor, 'HAPUS_RUANGAN', 'BOOKING_RUANG', room.roomCode, `Menghapus master ruangan ${room.name}.`);
    return { ok: true, statusCode: 200, message: `Ruangan ${room.name} berhasil dihapus.` };
  });
}

// --- Assets & Asset Items ---

export async function addAssetInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  payload: Omit<Asset, 'id' | 'history'>
): Promise<RepoResult<{ asset: Asset; message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  return withRepoTxLock('borrow_and_assets', async () => {
    const existingRes = await supabase.from('assets').select('asset_code');
    const existingAssetCodes = Array.isArray(existingRes.data)
      ? (existingRes.data as { asset_code?: string }[]).map((a) => String(a.asset_code || ''))
      : [];
    const check = validateAssetPayload({ ...payload, existingAssetCodes });
    if (!check.ok) {
      const isDup = (check.error || '').toLowerCase().includes('sudah terdaftar');
      return { ok: false, statusCode: isDup ? 409 : 400, error: check.error || 'Data aset tidak valid.' };
    }

    const newAsset: Asset = {
      ...payload,
      assetCode: payload.assetCode.trim().toUpperCase(),
      id: `ast_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      history: [
        {
          id: `his_${Date.now().toString(36)}`,
          date: nowTimestamp(),
          type: 'INSPEKSI',
          summary: 'Aset didaftarkan ke Master Aset SARPRAS.',
          actorName: actor.name,
        },
      ],
    };
    const ins = await supabase.from('assets').insert(toDbAssetRow(newAsset));
    if (ins.error) {
      const isUniqueErr = /duplicate|unique|23505/i.test(ins.error.message || '');
      return { ok: false, statusCode: isUniqueErr ? 409 : 500, error: ins.error.message };
    }

    await recordAssetMovementInSupabase(supabase, {
      assetId: newAsset.id,
      assetCode: newAsset.assetCode,
      movementType: 'REGISTRASI',
      qtyDelta: newAsset.totalQty,
      previousQty: 0,
      nextQty: newAsset.totalQty,
      toLocation: newAsset.location,
      nextCondition: newAsset.condition,
      nextPic: newAsset.pic,
      actorUid: actor.uid,
      actorName: actor.name,
      reason: `Registrasi aset baru ${newAsset.name} (${newAsset.totalQty} ${newAsset.unit || 'unit'}).`,
    });

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'TAMBAH_ASET',
      'ASET',
      newAsset.assetCode,
      `Menambahkan aset baru ${newAsset.name} (${newAsset.totalQty} ${newAsset.unit || 'unit'}).`
    );
    return { ok: true, statusCode: 201, asset: newAsset, message: `Master aset ${newAsset.assetCode} berhasil disimpan ke Supabase.` };
  });
}

export async function updateAssetInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  assetId: string,
  updates: {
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
): Promise<RepoResult<{ message: string }>> {
  if (!STAFF_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Petugas/Admin SARPRAS.' };
  }
  return withRepoTxLock('borrow_and_assets', async () => {
    const res = await supabase.from('assets').select('*').eq('id', assetId).maybeSingle();
    if (!res.data) return { ok: false, statusCode: 404, error: 'Aset tidak ditemukan.' };
    const target = mapDbAssetRow(res.data as Record<string, unknown>);

    if (!Number.isInteger(updates.totalQty) || updates.totalQty < 0) {
      return { ok: false, statusCode: 400, error: 'Jumlah total aset harus bilangan bulat >= 0.' };
    }
    const borrowedCount = Math.max(0, target.totalQty - target.availableQty);
    if (updates.totalQty < borrowedCount) {
      return {
        ok: false,
        statusCode: 409,
        error: `Jumlah total tidak boleh kurang dari unit yang sedang dipinjam (${borrowedCount} unit).`,
      };
    }
    const nextAvailable = Math.max(0, updates.totalQty - borrowedCount);
    const nextAsset: Asset = {
      ...target,
      ...updates,
      availableQty: nextAvailable,
      history: [
        {
          id: `his_${Date.now().toString(36)}`,
          date: nowTimestamp(),
          type: updates.status === 'PERAWATAN' ? 'PERAWATAN' : 'INSPEKSI',
          summary: `Pembaruan master: ruangan ${updates.location}, qty ${updates.totalQty}, kondisi ${updates.condition}.`,
          actorName: actor.name,
        },
        ...target.history,
      ],
    };

    const upd = await supabase.from('assets').update(toDbAssetRow(nextAsset)).eq('id', assetId);
    if (upd.error) return { ok: false, statusCode: 500, error: upd.error.message };

    const movementType: AssetMovementType =
      target.location !== updates.location
        ? 'MUTASI_LOKASI'
        : target.condition !== updates.condition
          ? 'PERUBAHAN_KONDISI'
          : updates.status === 'PERAWATAN'
            ? 'PERBAIKAN'
            : 'PENYESUAIAN';

    await recordAssetMovementInSupabase(supabase, {
      assetId: target.id,
      assetCode: target.assetCode,
      movementType,
      qtyDelta: updates.totalQty - target.totalQty,
      previousQty: target.totalQty,
      nextQty: updates.totalQty,
      fromLocation: target.location,
      toLocation: updates.location,
      previousCondition: target.condition,
      nextCondition: updates.condition,
      previousPic: target.pic,
      nextPic: updates.pic,
      actorUid: actor.uid,
      actorName: actor.name,
      reason: `Pembaruan master aset ${target.assetCode}: lokasi ${updates.location}, qty ${updates.totalQty}, kondisi ${updates.condition}.`,
    });

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'UBAH_MASTER_ASET',
      'ASET',
      target.assetCode,
      `Memperbarui ${target.name} (${updates.totalQty} ${updates.unit || 'unit'}).`
    );
    return { ok: true, statusCode: 200, message: `Master aset ${target.assetCode} berhasil diperbarui.` };
  });
}

export async function deleteAssetInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  assetId: string
): Promise<RepoResult<{ message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  return withRepoTxLock('borrow_and_assets', async () => {
    const res = await supabase.from('assets').select('*').eq('id', assetId).maybeSingle();
    if (!res.data) return { ok: false, statusCode: 404, error: 'Master aset tidak ditemukan.' };
    const target = mapDbAssetRow(res.data as Record<string, unknown>);
    if (target.availableQty < target.totalQty) {
      return {
        ok: false,
        statusCode: 409,
        error: 'Aset memiliki unit yang sedang dipinjam dan tidak dapat dihapus sebelum pengembalian selesai.',
      };
    }

    const [childItemsRes, borrowsRes] = await Promise.all([
      supabase.from('asset_items').select('id').eq('asset_id', assetId),
      supabase.from('borrow_requests').select('id, status, items'),
    ]);
    if (Array.isArray(childItemsRes.data) && childItemsRes.data.length > 0) {
      return {
        ok: false,
        statusCode: 409,
        error: `Aset ${target.assetCode} masih memiliki ${childItemsRes.data.length} unit satuan terdaftar (asset_items). Hapus atau pindahkan unit satuan terlebih dahulu.`,
      };
    }
    const activeBorrowFound = ((borrowsRes.data ?? []) as Record<string, unknown>[]).some((raw) => {
      const br = mapDbBorrowRequestRow(raw);
      const isActiveStatus = br.status === 'PENDING_REVIEW' || br.status === 'APPROVED' || br.status === 'HANDED_OVER' || br.status === 'OVERDUE';
      return isActiveStatus && br.items.some((it) => it.assetId === assetId);
    });
    if (activeBorrowFound) {
      return {
        ok: false,
        statusCode: 409,
        error: `Aset ${target.assetCode} masih terhubung dengan transaksi peminjaman aktif dan tidak dapat dihapus.`,
      };
    }

    await recordAssetMovementInSupabase(supabase, {
      assetId: target.id,
      assetCode: target.assetCode,
      movementType: 'PENGHAPUSAN',
      qtyDelta: -target.totalQty,
      previousQty: target.totalQty,
      nextQty: 0,
      fromLocation: target.location,
      previousCondition: target.condition,
      actorUid: actor.uid,
      actorName: actor.name,
      reason: `Penghapusan master aset ${target.name} (${target.assetCode}).`,
    });

    await supabase.from('assets').delete().eq('id', assetId);
    await appendAuditLogInSupabase(
      supabase,
      actor,
      'HAPUS_MASTER_ASET',
      'ASET',
      target.assetCode,
      `Menghapus master aset ${target.name} (${target.assetCode}).`
    );
    return { ok: true, statusCode: 200, message: `Master aset ${target.assetCode} berhasil dihapus.` };
  });
}

export async function addAssetItemInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  assetId: string,
  item: Omit<AssetItem, 'id' | 'assetId'>
): Promise<RepoResult<{ item: AssetItem; message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  return withRepoTxLock('borrow_and_assets', async () => {
    const [assetRes, itemsRes] = await Promise.all([
      supabase.from('assets').select('id').eq('id', assetId).maybeSingle(),
      supabase.from('asset_items').select('item_code, serial_number'),
    ]);
    if (!assetRes.data) return { ok: false, statusCode: 404, error: 'Master aset tidak ditemukan.' };
    const existingRows = (itemsRes.data ?? []) as { item_code?: string; serial_number?: string }[];
    const check = validateAssetItemPayload({
      itemCode: item.itemCode,
      assetId,
      serialNumber: item.serialNumber,
      location: item.location,
      condition: item.condition,
      existingItemCodes: existingRows.map((i) => String(i.item_code || '')),
      existingSerials: existingRows.map((i) => String(i.serial_number || '')),
    });
    if (!check.ok) {
      const isDup = (check.error || '').toLowerCase().includes('sudah terdaftar');
      return { ok: false, statusCode: isDup ? 409 : 400, error: check.error || 'Unit satuan tidak valid.' };
    }

    const created: AssetItem = { id: `itm_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`, assetId, ...item };
    const ins = await supabase.from('asset_items').insert(toDbAssetItemRow(created));
    if (ins.error) {
      const isDupErr = /duplicate|unique|23505/i.test(ins.error.message || '');
      return { ok: false, statusCode: isDupErr ? 409 : 500, error: ins.error.message };
    }
    await appendAuditLogInSupabase(
      supabase,
      actor,
      'TAMBAH_UNIT_SATUAN',
      'ASET',
      item.itemCode,
      `Menambahkan unit ${item.itemCode} (SN: ${item.serialNumber}).`
    );
    return { ok: true, statusCode: 201, item: created, message: `Unit satuan ${item.itemCode} disimpan ke Supabase.` };
  });
}

export async function updateAssetItemInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  itemId: string,
  updates: Omit<AssetItem, 'id' | 'assetId'>
): Promise<RepoResult<{ message: string }>> {
  if (!STAFF_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Petugas/Admin SARPRAS.' };
  }
  return withRepoTxLock('borrow_and_assets', async () => {
    const itemsRes = await supabase.from('asset_items').select('*');
    const rows = ((itemsRes.data ?? []) as Record<string, unknown>[]).map(mapDbAssetItemRow);
    const target = rows.find((r) => r.id === itemId);
    if (!target) return { ok: false, statusCode: 404, error: 'Unit satuan tidak ditemukan.' };
    const others = rows.filter((r) => r.id !== itemId);
    const check = validateAssetItemPayload({
      itemCode: updates.itemCode,
      assetId: target.assetId,
      serialNumber: updates.serialNumber,
      location: updates.location,
      condition: updates.condition,
      existingItemCodes: others.map((i) => i.itemCode),
      existingSerials: others.map((i) => i.serialNumber),
    });
    if (!check.ok) {
      const isDup = (check.error || '').toLowerCase().includes('sudah terdaftar');
      return { ok: false, statusCode: isDup ? 409 : 400, error: check.error || 'Data unit satuan tidak valid.' };
    }

    await supabase.from('asset_items').update(toDbAssetItemRow({ id: itemId, assetId: target.assetId, ...updates })).eq('id', itemId);
    await appendAuditLogInSupabase(
      supabase,
      actor,
      'UBAH_UNIT_SATUAN',
      'ASET',
      updates.itemCode,
      `Memperbarui unit ${updates.itemCode} (SN: ${updates.serialNumber}).`
    );
    return { ok: true, statusCode: 200, message: `Unit satuan ${updates.itemCode} berhasil diperbarui.` };
  });
}

export async function deleteAssetItemInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  itemId: string
): Promise<RepoResult<{ message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  return withRepoTxLock('borrow_and_assets', async () => {
    const res = await supabase.from('asset_items').select('*').eq('id', itemId).maybeSingle();
    if (!res.data) return { ok: false, statusCode: 404, error: 'Unit satuan tidak ditemukan.' };
    const target = mapDbAssetItemRow(res.data as Record<string, unknown>);
    if (target.currentStatus === 'DIPINJAM') {
      return { ok: false, statusCode: 409, error: `Unit ${target.itemCode} sedang dipinjam dan tidak dapat dihapus.` };
    }
    await supabase.from('asset_items').delete().eq('id', itemId);
    await appendAuditLogInSupabase(
      supabase,
      actor,
      'HAPUS_UNIT_SATUAN',
      'ASET',
      target.itemCode,
      `Menghapus unit ${target.itemCode} (SN: ${target.serialNumber}).`
    );
    return { ok: true, statusCode: 200, message: `Unit satuan ${target.itemCode} berhasil dihapus.` };
  });
}

export async function recordStockOpnameInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  payload: {
    assetId: string;
    physicalTotalQty: number;
    location?: string;
    conditionFound: AssetCondition;
    notes?: string;
  }
): Promise<RepoResult<{ opname: StockOpnameRecord; message: string }>> {
  if (!STAFF_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: Stock Opname hanya untuk Petugas/Admin SARPRAS.' };
  }
  if (!Number.isInteger(payload.physicalTotalQty) || payload.physicalTotalQty < 0 || payload.physicalTotalQty > 10000) {
    return { ok: false, statusCode: 400, error: 'Jumlah fisik hasil opname harus bilangan bulat 0–10.000.' };
  }
  return withRepoTxLock('borrow_and_assets', async () => {
    const res = await supabase.from('assets').select('*').eq('id', payload.assetId).maybeSingle();
    if (!res.data) return { ok: false, statusCode: 404, error: 'Master aset tidak ditemukan.' };
    const target = mapDbAssetRow(res.data as Record<string, unknown>);
    const borrowedCount = Math.max(0, target.totalQty - target.availableQty);
    if (payload.physicalTotalQty < borrowedCount) {
      return {
        ok: false,
        statusCode: 409,
        error: `Jumlah fisik (${payload.physicalTotalQty}) tidak boleh kurang dari unit yang sedang dipinjam (${borrowedCount}).`,
      };
    }

    const opnameCountRes = await supabase.from('stock_opnames').select('id');
    const opSeq = 1 + (Array.isArray(opnameCountRes.data) ? opnameCountRes.data.length : 0);
    const opnameNo = `OPN-2026-${String(opSeq).padStart(4, '0')}`;
    const discrepancy = payload.physicalTotalQty - target.totalQty;
    const nextLocation = (payload.location ?? target.location).trim() || target.location;
    const nextAvailable = Math.max(0, payload.physicalTotalQty - borrowedCount);
    const nowStr = nowTimestamp();

    const opnameRecord: StockOpnameRecord = {
      id: `opn_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      opnameNo,
      assetId: target.id,
      assetCode: target.assetCode,
      systemTotalQty: target.totalQty,
      physicalTotalQty: payload.physicalTotalQty,
      discrepancy,
      location: nextLocation,
      conditionFound: payload.conditionFound,
      notes: (payload.notes ?? '').trim(),
      status: 'COMPLETED',
      conductedByUid: actor.uid,
      conductedByName: actor.name,
      createdAt: nowStr,
    };

    const ins = await supabase.from('stock_opnames').insert({
      id: opnameRecord.id,
      opname_no: opnameRecord.opnameNo,
      asset_id: opnameRecord.assetId,
      asset_code: opnameRecord.assetCode,
      system_total_qty: opnameRecord.systemTotalQty,
      physical_total_qty: opnameRecord.physicalTotalQty,
      discrepancy: opnameRecord.discrepancy,
      location: opnameRecord.location,
      condition_found: opnameRecord.conditionFound,
      notes: opnameRecord.notes,
      status: opnameRecord.status,
      conducted_by_uid: opnameRecord.conductedByUid,
      conducted_by_name: opnameRecord.conductedByName,
      created_at: new Date().toISOString(),
    });
    if (ins.error) return { ok: false, statusCode: 500, error: ins.error.message };

    const nextHistory = [
      {
        id: `his_opn_${Date.now().toString(36)}`,
        date: nowStr,
        type: 'INSPEKSI' as const,
        summary: `Stock Opname ${opnameNo}: sistem ${target.totalQty}, fisik ${payload.physicalTotalQty} (selisih ${discrepancy}), kondisi ${payload.conditionFound}.`,
        actorName: actor.name,
      },
      ...target.history,
    ];

    await supabase
      .from('assets')
      .update({
        total_qty: payload.physicalTotalQty,
        available_qty: nextAvailable,
        location: nextLocation,
        condition: payload.conditionFound,
        status: nextAvailable === 0 ? 'TIDAK_TERSEDIA' : nextAvailable < payload.physicalTotalQty ? 'DIPINJAM_SEBAGIAN' : 'TERSEDIA',
        history: nextHistory,
        updated_at: new Date().toISOString(),
      })
      .eq('id', target.id);

    await recordAssetMovementInSupabase(supabase, {
      assetId: target.id,
      assetCode: target.assetCode,
      movementType: 'STOCK_OPNAME',
      qtyDelta: discrepancy,
      previousQty: target.totalQty,
      nextQty: payload.physicalTotalQty,
      fromLocation: target.location,
      toLocation: nextLocation,
      previousCondition: target.condition,
      nextCondition: payload.conditionFound,
      actorUid: actor.uid,
      actorName: actor.name,
      reason: `Stock Opname ${opnameNo}${opnameRecord.notes ? `: ${opnameRecord.notes}` : ''}`,
    });

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'STOCK_OPNAME_ASET',
      'ASET',
      target.assetCode,
      `Mencatat Stock Opname ${opnameNo} (${target.assetCode}: sistem=${target.totalQty}, fisik=${payload.physicalTotalQty}).`
    );

    return {
      ok: true,
      statusCode: 201,
      opname: opnameRecord,
      message: `Stock Opname ${opnameNo} untuk ${target.assetCode} berhasil dicatat.`,
    };
  });
}

export async function fetchAssetAuditTrailInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  assetId: string
): Promise<RepoResult<{ movements: AssetMovement[]; opnames: StockOpnameRecord[] }>> {
  if (!OPERATOR_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Petugas/Admin/Pimpinan SARPRAS.' };
  }
  const [movRes, opnRes] = await Promise.all([
    supabase.from('asset_movements').select('*').eq('asset_id', assetId).order('created_at', { ascending: false }).limit(100),
    supabase.from('stock_opnames').select('*').eq('asset_id', assetId).order('created_at', { ascending: false }).limit(50),
  ]);
  const movements: AssetMovement[] = Array.isArray(movRes.data)
    ? (movRes.data as Record<string, unknown>[]).map((r) => ({
        id: String(r.id || ''),
        assetId: typeof r.asset_id === 'string' ? r.asset_id : undefined,
        assetCode: String(r.asset_code || ''),
        movementType: String(r.movement_type || 'PENYESUAIAN') as AssetMovementType,
        qtyDelta: Number(r.qty_delta ?? 0),
        previousQty: typeof r.previous_qty === 'number' ? r.previous_qty : undefined,
        nextQty: typeof r.next_qty === 'number' ? r.next_qty : undefined,
        fromLocation: typeof r.from_location === 'string' ? r.from_location : undefined,
        toLocation: typeof r.to_location === 'string' ? r.to_location : undefined,
        previousCondition: typeof r.previous_condition === 'string' ? (r.previous_condition as AssetCondition) : undefined,
        nextCondition: typeof r.next_condition === 'string' ? (r.next_condition as AssetCondition) : undefined,
        previousPic: typeof r.previous_pic === 'string' ? r.previous_pic : undefined,
        nextPic: typeof r.next_pic === 'string' ? r.next_pic : undefined,
        actorUid: typeof r.actor_uid === 'string' ? r.actor_uid : undefined,
        actorName: String(r.actor_name || ''),
        reason: String(r.reason || ''),
        createdAt: formatDbTimestamp(r.created_at),
      }))
    : [];
  const opnames: StockOpnameRecord[] = Array.isArray(opnRes.data)
    ? (opnRes.data as Record<string, unknown>[]).map((r) => ({
        id: String(r.id || ''),
        opnameNo: String(r.opname_no || ''),
        assetId: String(r.asset_id || ''),
        assetCode: String(r.asset_code || ''),
        systemTotalQty: Number(r.system_total_qty ?? 0),
        physicalTotalQty: Number(r.physical_total_qty ?? 0),
        discrepancy: Number(r.discrepancy ?? 0),
        location: String(r.location || ''),
        conditionFound: String(r.condition_found || 'BAIK') as AssetCondition,
        notes: String(r.notes || ''),
        status: (r.status === 'DRAFT' ? 'DRAFT' : 'COMPLETED'),
        conductedByUid: typeof r.conducted_by_uid === 'string' ? r.conducted_by_uid : undefined,
        conductedByName: String(r.conducted_by_name || ''),
        createdAt: formatDbTimestamp(r.created_at),
      }))
    : [];
  return { ok: true, statusCode: 200, movements, opnames };
}

export async function saveAssetMasterRefsInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  refs: AssetMasterRefs,
  renameSync?: { kind: AssetMasterRefKind; oldName: string; newName: string }
): Promise<RepoResult<{ refs: AssetMasterRefs; updatedAssetsCount: number; message: string }>> {
  if (!STAFF_ROLES.includes(actor.role)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: hanya Petugas/Admin SARPRAS yang dapat mengelola master Kategori, PIC, dan Ruangan.',
    };
  }
  const normalized: AssetMasterRefs = {
    categories: normalizeMasterRefList(Array.isArray(refs?.categories) ? refs.categories : []),
    pics: normalizeMasterRefList(Array.isArray(refs?.pics) ? refs.pics : []),
    rooms: normalizeMasterRefList(Array.isArray(refs?.rooms) ? refs.rooms : []),
  };

  if (renameSync) {
    const check = validateMasterRefName(renameSync.kind, renameSync.newName);
    if (!check.ok) {
      return { ok: false, statusCode: 400, error: check.error };
    }
  }

  return withRepoTxLock('borrow_and_assets', async () => {
    const up = await supabase.from('settings').upsert(
      {
        id: 'asset_master_refs',
        data: normalized,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
    if (up.error) {
      return { ok: false, statusCode: 500, error: up.error.message };
    }

    let updatedAssetsCount = 0;
    if (renameSync && renameSync.oldName.trim() && renameSync.newName.trim()) {
      const assetsRes = await supabase.from('assets').select('*').limit(500);
      const rows = (Array.isArray(assetsRes.data) ? assetsRes.data : []) as Record<string, unknown>[];
      const oldClean = renameSync.oldName.trim().toLowerCase();
      const newClean = renameSync.newName.trim();
      for (const raw of rows) {
        const asset = mapDbAssetRow(raw);
        const currentVal =
          renameSync.kind === 'categories'
            ? asset.category
            : renameSync.kind === 'pics'
              ? asset.pic ?? ''
              : asset.location;
        if (currentVal.trim().toLowerCase() !== oldClean) continue;
        updatedAssetsCount += 1;
        const patch =
          renameSync.kind === 'categories'
            ? { category: newClean, updated_at: new Date().toISOString() }
            : renameSync.kind === 'pics'
              ? { pic: newClean, updated_at: new Date().toISOString() }
              : { location: newClean, updated_at: new Date().toISOString() };
        await supabase.from('assets').update(patch).eq('id', asset.id);
      }
      await appendAuditLogInSupabase(
        supabase,
        actor,
        'UBAH_REFERENSI_ASET',
        'ASET',
        renameSync.kind.toUpperCase(),
        `Mengubah ${renameSync.kind} "${renameSync.oldName}" -> "${newClean}" (${updatedAssetsCount} aset disinkronkan).`
      );
    }

    return {
      ok: true,
      statusCode: 200,
      refs: normalized,
      updatedAssetsCount,
      message: renameSync
        ? `Referensi ${renameSync.newName} diperbarui (${updatedAssetsCount} aset disesuaikan).`
        : 'Master Kategori, PIC, dan Ruangan berhasil disimpan.',
    };
  });
}

export async function mutateAssetInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  assetId: string,
  payload: {
    toLocation: string;
    nextPic?: string;
    nextCondition: AssetCondition;
    nextQty?: number;
    reason: string;
  }
): Promise<RepoResult<{ asset: Asset; movement: AssetMovement; message: string }>> {
  if (!STAFF_ROLES.includes(actor.role)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: mutasi barang hanya untuk Petugas/Admin SARPRAS.',
    };
  }
  return withRepoTxLock('borrow_and_assets', async () => {
    const res = await supabase.from('assets').select('*').eq('id', assetId).maybeSingle();
    if (!res.data) return { ok: false, statusCode: 404, error: 'Master aset tidak ditemukan.' };
    const target = mapDbAssetRow(res.data as Record<string, unknown>);

    const built = validateAndBuildAssetMutation({
      asset: target,
      toLocation: payload.toLocation,
      nextPic: payload.nextPic,
      nextCondition: payload.nextCondition,
      nextQty: payload.nextQty,
      reason: payload.reason,
      actorUid: actor.uid,
      actorName: actor.name,
      movementId: `mov_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      timestamp: nowTimestamp(),
    });
    if (!built.ok || !built.updatedAsset || !built.movement) {
      return { ok: false, statusCode: 400, error: built.error || 'Data mutasi barang tidak valid.' };
    }

    const upd = await supabase
      .from('assets')
      .update(toDbAssetRow(built.updatedAsset))
      .eq('id', target.id);
    if (upd.error) {
      return { ok: false, statusCode: 500, error: upd.error.message };
    }

    await recordAssetMovementInSupabase(supabase, {
      assetId: target.id,
      assetCode: target.assetCode,
      movementType: built.movement.movementType,
      qtyDelta: built.movement.qtyDelta,
      previousQty: built.movement.previousQty,
      nextQty: built.movement.nextQty,
      fromLocation: built.movement.fromLocation,
      toLocation: built.movement.toLocation,
      previousCondition: built.movement.previousCondition,
      nextCondition: built.movement.nextCondition,
      previousPic: built.movement.previousPic,
      nextPic: built.movement.nextPic,
      actorUid: actor.uid,
      actorName: actor.name,
      reason: built.movement.reason,
    });

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'MUTASI_ASET',
      'ASET',
      target.assetCode,
      built.movement.reason
    );

    return {
      ok: true,
      statusCode: 200,
      asset: built.updatedAsset,
      movement: built.movement,
      message: `Mutasi barang ${target.assetCode} (${target.name}) berhasil dicatat.`,
    };
  });
}

// --- Damage Reports ---

export async function createDamageReportInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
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
): Promise<RepoResult<{ report: DamageReport; message: string }>> {
  const check = validateDamageReportPayload(payload);
  if (!check.ok) return { ok: false, statusCode: 400, error: check.error || 'Data laporan kerusakan tidak valid.' };

  const [countRes, assetsRes, roomsRes] = await Promise.all([
    supabase.from('damage_reports').select('id'),
    payload.assetCode
      ? supabase.from('assets').select('id, asset_code').ilike('asset_code', payload.assetCode.trim()).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase.from('rooms').select('id, room_code, name'),
  ]);

  const matchedAssetId = (assetsRes.data as { id?: string } | null)?.id;
  const locLower = payload.assetOrLocation.trim().toLowerCase();
  const matchedRoom = ((roomsRes.data ?? []) as { id?: string; room_code?: string; name?: string }[]).find(
    (r) =>
      String(r.room_code || '').trim().toLowerCase() === locLower ||
      String(r.name || '').trim().toLowerCase() === locLower
  );

  const reportNo = `KRS-2026-00${53 + (Array.isArray(countRes.data) ? countRes.data.length : 0)}`;
  const createdAt = nowTimestamp();
  const slaHours = computeDamageSlaHours(payload.urgency);
  const slaTargetAt = formatJakartaTimestamp(new Date(), slaHours);
  const estimatedCost =
    typeof payload.estimatedCost === 'number' && Number.isFinite(payload.estimatedCost) && payload.estimatedCost >= 0
      ? Math.round(payload.estimatedCost)
      : 0;
  const statusHistory: DamageStatusHistoryEntry[] = [
    {
      status: 'OPEN',
      at: createdAt,
      actorName: payload.reporterName.trim() || actor.name,
      note: 'Laporan kerusakan baru diterima.',
    },
  ];

  const created: DamageReport = {
    id: `dmg_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
    reportNo,
    assetCode: payload.assetCode?.trim() || undefined,
    assetId: matchedAssetId,
    roomId: matchedRoom?.id,
    assetOrLocation: payload.assetOrLocation.trim(),
    reporterUid: actor.uid,
    reporterName: payload.reporterName.trim() || actor.name,
    channelSource: payload.channelSource ?? 'DASHBOARD_FALLBACK',
    description: payload.description.trim(),
    urgency: payload.urgency,
    hasPhoto: Boolean(payload.photoName),
    photoName: payload.photoName,
    progressNotes: [],
    status: 'OPEN',
    createdAt,
    slaHours,
    slaTargetAt,
    estimatedCost,
    actualCost: 0,
    statusHistory,
  };

  const ins = await supabase.from('damage_reports').insert({
    id: created.id,
    report_no: created.reportNo,
    asset_or_location: created.assetOrLocation,
    asset_code: created.assetCode ?? null,
    asset_id: created.assetId ?? null,
    room_id: created.roomId ?? null,
    reporter_uid: created.reporterUid,
    reporter_name: created.reporterName,
    channel_source: created.channelSource,
    description: created.description,
    urgency: created.urgency,
    has_photo: created.hasPhoto,
    photo_name: created.photoName ?? null,
    progress_notes: [],
    status: created.status,
    sla_hours: created.slaHours,
    sla_target_at: created.slaTargetAt,
    estimated_cost: created.estimatedCost,
    actual_cost: 0,
    status_history: statusHistory,
  });
  if (ins.error) return { ok: false, statusCode: 500, error: ins.error.message };
  await appendAuditLogInSupabase(
    supabase,
    actor,
    'BUAT_TIKET_KERUSAKAN',
    'KERUSAKAN',
    reportNo,
    `Tiket kerusakan baru: ${created.assetOrLocation} (SLA ${slaHours} jam)`
  );
  return { ok: true, statusCode: 201, report: created, message: `Tiket kerusakan ${reportNo} berhasil disimpan ke Supabase.` };
}

export async function assignDamageStaffInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  reportId: string,
  staffUid: string
): Promise<RepoResult<{ message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  const [repRes, staffRes] = await Promise.all([
    supabase.from('damage_reports').select('*').eq('id', reportId).maybeSingle(),
    supabase.from('users').select('*').eq('uid', staffUid).maybeSingle(),
  ]);
  if (!repRes.data || !staffRes.data) {
    return { ok: false, statusCode: 404, error: 'Tiket kerusakan atau petugas tidak ditemukan.' };
  }
  const rep = mapDbDamageReportRow(repRes.data as Record<string, unknown>);
  if (rep.status === 'CLOSED') {
    return { ok: false, statusCode: 409, error: 'Tiket kerusakan yang sudah ditutup tidak dapat ditugaskan ulang.' };
  }
  const staff = mapDbUserRowToCampusUser(staffRes.data as Record<string, unknown>);
  const nextStatus: DamageStatus = rep.status === 'OPEN' ? 'ASSIGNED' : rep.status;
  const at = nowTimestamp();
  const nextNotes = [...rep.progressNotes, `${at} — Ditugaskan kepada ${staff.name}.`];
  const nextHistory: DamageStatusHistoryEntry[] = [
    ...(rep.statusHistory ?? []),
    {
      status: nextStatus,
      at,
      actorName: actor.name,
      note: `Ditugaskan kepada ${staff.name}.`,
    },
  ];

  await supabase
    .from('damage_reports')
    .update({
      assigned_to_uid: staff.uid,
      assigned_to_name: staff.name,
      status: nextStatus,
      progress_notes: nextNotes,
      status_history: nextHistory,
    })
    .eq('id', reportId);

  await appendAuditLogInSupabase(
    supabase,
    actor,
    'TUGASKAN_PETUGAS_KERUSAKAN',
    'KERUSAKAN',
    rep.reportNo,
    `Menugaskan ${staff.name} untuk tiket ${rep.reportNo}.`
  );
  return { ok: true, statusCode: 200, message: `Petugas ${staff.name} ditugaskan ke ${rep.reportNo}.` };
}

export async function updateDamageProgressInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  reportId: string,
  note: string,
  nextStatus: DamageStatus,
  repairProofName?: string,
  costs?: { estimatedCost?: number; actualCost?: number }
): Promise<RepoResult<{ message: string }>> {
  if (!STAFF_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Petugas/Admin SARPRAS.' };
  }
  if (nextStatus === 'CLOSED' && !ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Hanya Admin SARPRAS atau Super Admin yang dapat menutup tiket kerusakan.' };
  }
  const repRes = await supabase.from('damage_reports').select('*').eq('id', reportId).maybeSingle();
  if (!repRes.data) return { ok: false, statusCode: 404, error: 'Tiket kerusakan tidak ditemukan.' };
  const rep = mapDbDamageReportRow(repRes.data as Record<string, unknown>);
  if (rep.status === 'CLOSED') {
    return { ok: false, statusCode: 409, error: 'Tiket kerusakan sudah ditutup.' };
  }
  if (nextStatus === 'CLOSED' && rep.status !== 'VERIFICATION') {
    return {
      ok: false,
      statusCode: 409,
      error: `Penutupan tiket (CLOSED) hanya diizinkan setelah tahap verifikasi (VERIFICATION). Status saat ini: ${rep.status}.`,
    };
  }

  const at = nowTimestamp();
  const proofSuffix = repairProofName ? ` [Bukti: ${repairProofName}]` : '';
  const closedAt = nextStatus === 'CLOSED' ? at : rep.closedAt ?? null;
  const nextNotes = [...rep.progressNotes, `${at} — ${actor.name}: ${note}${proofSuffix}`];
  const nextHistory: DamageStatusHistoryEntry[] = [
    ...(rep.statusHistory ?? []),
    {
      status: nextStatus,
      at,
      actorName: actor.name,
      note: `${note}${proofSuffix}`,
    },
  ];
  const nextEstimatedCost =
    typeof costs?.estimatedCost === 'number' && Number.isFinite(costs.estimatedCost) && costs.estimatedCost >= 0
      ? Math.round(costs.estimatedCost)
      : rep.estimatedCost ?? 0;
  const nextActualCost =
    typeof costs?.actualCost === 'number' && Number.isFinite(costs.actualCost) && costs.actualCost >= 0
      ? Math.round(costs.actualCost)
      : rep.actualCost ?? 0;

  await supabase
    .from('damage_reports')
    .update({
      status: nextStatus,
      repair_proof_name: repairProofName ?? rep.repairProofName ?? null,
      closed_at: closedAt,
      progress_notes: nextNotes,
      status_history: nextHistory,
      estimated_cost: nextEstimatedCost,
      actual_cost: nextActualCost,
    })
    .eq('id', reportId);

  const auditAction =
    nextStatus === 'CLOSED'
      ? 'TUTUP_TIKET_KERUSAKAN'
      : nextStatus === 'IN_PROGRESS' && rep.status === 'VERIFICATION'
        ? 'REVISI_PERBAIKAN_KERUSAKAN'
        : 'PROGRES_KERUSAKAN';
  await appendAuditLogInSupabase(
    supabase,
    actor,
    auditAction,
    'KERUSAKAN',
    rep.reportNo,
    `Status ${nextStatus}: ${note}${proofSuffix}`
  );
  return { ok: true, statusCode: 200, message: `Progres tiket ${rep.reportNo} disimpan (${nextStatus}).` };
}

export async function updateDamageReportInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  reportId: string,
  updates: {
    assetCode?: string;
    assetOrLocation: string;
    reporterName: string;
    description: string;
    urgency: DamageUrgency;
    estimatedCost?: number;
  }
): Promise<RepoResult<{ message: string }>> {
  const repRes = await supabase.from('damage_reports').select('*').eq('id', reportId).maybeSingle();
  if (!repRes.data) return { ok: false, statusCode: 404, error: 'Tiket kerusakan tidak ditemukan.' };
  const rep = mapDbDamageReportRow(repRes.data as Record<string, unknown>);
  if (!STAFF_ROLES.includes(actor.role) && !(rep.reporterUid === actor.uid && rep.status === 'OPEN')) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak untuk mengubah laporan ini.' };
  }
  if (rep.status === 'CLOSED') {
    return { ok: false, statusCode: 409, error: 'Tiket kerusakan yang sudah ditutup tidak dapat diedit.' };
  }
  const check = validateDamageReportPayload({
    assetOrLocation: updates.assetOrLocation,
    description: updates.description,
    urgency: updates.urgency,
  });
  if (!check.ok) return { ok: false, statusCode: 400, error: check.error || 'Data perubahan kerusakan tidak valid.' };

  let matchedAssetId = rep.assetId ?? null;
  if (updates.assetCode && updates.assetCode.trim()) {
    const assetMatch = await supabase
      .from('assets')
      .select('id')
      .ilike('asset_code', updates.assetCode.trim())
      .maybeSingle();
    matchedAssetId = (assetMatch.data as { id?: string } | null)?.id ?? null;
  } else {
    matchedAssetId = null;
  }
  const slaHours = computeDamageSlaHours(updates.urgency);
  const slaTargetAt =
    updates.urgency === rep.urgency && rep.slaTargetAt
      ? rep.slaTargetAt
      : formatJakartaTimestamp(new Date(), slaHours);

  await supabase
    .from('damage_reports')
    .update({
      asset_code: updates.assetCode?.trim() || null,
      asset_id: matchedAssetId,
      asset_or_location: updates.assetOrLocation.trim(),
      reporter_name: updates.reporterName.trim() || rep.reporterName,
      description: updates.description.trim(),
      urgency: updates.urgency,
      sla_hours: slaHours,
      sla_target_at: slaTargetAt,
      ...(typeof updates.estimatedCost === 'number' && updates.estimatedCost >= 0
        ? { estimated_cost: Math.round(updates.estimatedCost) }
        : {}),
    })
    .eq('id', reportId);

  await appendAuditLogInSupabase(supabase, actor, 'UBAH_TIKET_KERUSAKAN', 'KERUSAKAN', rep.reportNo, `Memperbarui tiket ${rep.reportNo}.`);
  return { ok: true, statusCode: 200, message: `Tiket ${rep.reportNo} berhasil diperbarui.` };
}

export async function deleteDamageReportInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  reportId: string
): Promise<RepoResult<{ message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  const repRes = await supabase.from('damage_reports').select('*').eq('id', reportId).maybeSingle();
  if (!repRes.data) return { ok: false, statusCode: 404, error: 'Tiket kerusakan tidak ditemukan.' };
  const rep = mapDbDamageReportRow(repRes.data as Record<string, unknown>);
  if (rep.status !== 'OPEN') {
    return {
      ok: false,
      statusCode: 409,
      error: `Tiket ${rep.reportNo} sudah berstatus ${rep.status} dan tidak dapat dihapus setelah diproses.`,
    };
  }
  await supabase.from('damage_reports').delete().eq('id', reportId);
  await appendAuditLogInSupabase(supabase, actor, 'HAPUS_TIKET_KERUSAKAN', 'KERUSAKAN', rep.reportNo, `Menghapus tiket ${rep.reportNo}.`);
  return { ok: true, statusCode: 200, message: `Tiket kerusakan ${rep.reportNo} berhasil dihapus.` };
}

// --- Procurements ---

export async function createProcurementInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  draft: ProcurementDraftInput & { supportingDocuments?: string[]; vendorQuotes?: ProcurementVendorQuote[] }
): Promise<RepoResult<{ createdId: string; procurement: ProcurementRequest; message: string }>> {
  if (actor.role === 'MAHASISWA') {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: mahasiswa tidak memiliki izin untuk mengajukan pengadaan barang.',
    };
  }
  const check = validateProcurementPayload(draft);
  if (!check.ok || !check.normalizedItems) {
    return { ok: false, statusCode: 400, error: check.error || 'Data usulan pengadaan tidak valid.' };
  }

  const countRes = await supabase.from('procurement_requests').select('id');
  const seqNumber = 12 + (Array.isArray(countRes.data) ? countRes.data.length : 0);
  const createdId = `pgd_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  const procurementNo = buildProcurementNo(seqNumber);
  const proposalLetterNo = buildProcurementProposalLetterNo(seqNumber);
  const supportingDocuments = Array.isArray(draft.supportingDocuments) ? draft.supportingDocuments.slice(0, 20) : [];
  const vendorQuotes = Array.isArray(draft.vendorQuotes) ? draft.vendorQuotes.slice(0, 20) : [];

  const created: ProcurementRequest = {
    id: createdId,
    procurementNo,
    proposalLetterNo,
    requesterUid: actor.uid,
    requesterName: actor.name,
    requesterUnit: draft.requesterUnit.trim(),
    fiscalYear: Number(draft.fiscalYear),
    fundingSource: draft.fundingSource.trim(),
    urgency: draft.urgency,
    justification: draft.justification.trim(),
    items: check.normalizedItems,
    totalEstimatedCost: check.totalEstimatedCost ?? 0,
    status: 'PENDING_REVIEW',
    createdAt: nowTimestamp(),
    approvalHistory: [],
    rabRevisions: [],
    vendorQuotes,
    supportingDocuments,
    realizedBudget: 0,
  };

  const ins = await supabase.from('procurement_requests').insert({
    id: created.id,
    procurement_no: created.procurementNo,
    proposal_letter_no: created.proposalLetterNo,
    requester_uid: created.requesterUid,
    requester_name: created.requesterName,
    requester_unit: created.requesterUnit,
    fiscal_year: created.fiscalYear,
    funding_source: created.fundingSource,
    urgency: created.urgency,
    justification: created.justification,
    items: created.items,
    total_estimated_cost: created.totalEstimatedCost,
    status: created.status,
    approval_history: [],
    rab_revisions: [],
    vendor_quotes: vendorQuotes,
    supporting_documents: supportingDocuments,
    realized_budget: 0,
  });
  if (ins.error) return { ok: false, statusCode: 500, error: ins.error.message };

  await appendAuditLogInSupabase(
    supabase,
    actor,
    'AJUKAN_PENGADAAN_BARANG',
    'PENGADAAN',
    procurementNo,
    `Mengajukan usulan pengadaan ${procurementNo} (${created.items.length} jenis barang).`
  );
  return {
    ok: true,
    statusCode: 201,
    createdId,
    procurement: created,
    message: `Usulan ${procurementNo} berhasil disimpan ke Supabase.`,
  };
}

export async function updateProcurementInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  id: string,
  draft: ProcurementDraftInput & { revisionNotes?: string; supportingDocuments?: string[] }
): Promise<RepoResult<{ message: string }>> {
  if (actor.role === 'MAHASISWA') {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: mahasiswa tidak memiliki izin untuk mengelola usulan pengadaan.' };
  }
  return withRepoTxLock('procurements', async () => {
    const pRes = await supabase.from('procurement_requests').select('*').eq('id', id).maybeSingle();
    if (!pRes.data) return { ok: false, statusCode: 404, error: 'Usulan pengadaan tidak ditemukan.' };
    const req = mapDbProcurementRow(pRes.data as Record<string, unknown>);
    const isPrivileged = ADMIN_OR_LEADER_ROLES.includes(actor.role);
    const isOwner = req.requesterUid === actor.uid || req.requesterName === actor.name;
    if (!isPrivileged && !isOwner) {
      return { ok: false, statusCode: 403, error: 'Akses ditolak: Anda hanya dapat mengubah usulan pengadaan milik sendiri.' };
    }
    if (req.status !== 'PENDING_REVIEW') {
      return { ok: false, statusCode: 409, error: 'Hanya usulan berstatus Menunggu ACC yang dapat diubah.' };
    }
    const check = validateProcurementPayload(draft);
    if (!check.ok || !check.normalizedItems) {
      return { ok: false, statusCode: 400, error: check.error || 'Data perubahan usulan pengadaan tidak valid.' };
    }

    const newTotal = check.totalEstimatedCost ?? 0;
    const prevRevisions = req.rabRevisions ?? [];
    let baseRevisions = prevRevisions;
    if (baseRevisions.length === 0) {
      baseRevisions = [
        {
          revisionNo: 1,
          revisedAt: req.createdAt,
          revisedBy: req.requesterName,
          previousTotalCost: req.totalEstimatedCost,
          newTotalCost: req.totalEstimatedCost,
          notes: 'Usulan awal RAB',
        },
      ];
    }
    const nextRevisions: ProcurementRabRevision[] = [
      ...baseRevisions,
      {
        revisionNo: baseRevisions.length + 1,
        revisedAt: nowTimestamp(),
        revisedBy: actor.name,
        previousTotalCost: req.totalEstimatedCost,
        newTotalCost: newTotal,
        notes: (draft.revisionNotes ?? 'Pembaruan item & RAB pengadaan').trim(),
      },
    ];

    await supabase
      .from('procurement_requests')
      .update({
        requester_unit: draft.requesterUnit.trim(),
        fiscal_year: Number(draft.fiscalYear),
        funding_source: draft.fundingSource.trim(),
        urgency: draft.urgency,
        justification: draft.justification.trim(),
        items: check.normalizedItems,
        total_estimated_cost: newTotal,
        rab_revisions: nextRevisions,
        ...(Array.isArray(draft.supportingDocuments)
          ? { supporting_documents: draft.supportingDocuments.slice(0, 20) }
          : {}),
      })
      .eq('id', id);

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'UBAH_PENGADAAN_BARANG',
      'PENGADAAN',
      req.procurementNo,
      `Memperbarui RAB usulan ${req.procurementNo} (Revisi #${nextRevisions.length}: Rp ${newTotal.toLocaleString('id-ID')}).`
    );
    return { ok: true, statusCode: 200, message: `Usulan ${req.procurementNo} berhasil diperbarui.` };
  });
}

export async function addProcurementVendorQuoteInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  id: string,
  quote: ProcurementVendorQuote & { supportingDocument?: string }
): Promise<RepoResult<{ message: string }>> {
  if (!ADMIN_OR_LEADER_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS, Pimpinan, atau Super Admin.' };
  }
  if (!quote.vendorName || quote.vendorName.trim().length < 2 || !Number.isFinite(quote.quotedTotal) || quote.quotedTotal < 0) {
    return { ok: false, statusCode: 400, error: 'Nama vendor dan nilai penawaran wajib diisi dengan benar.' };
  }
  return withRepoTxLock('procurements', async () => {
    const pRes = await supabase.from('procurement_requests').select('*').eq('id', id).maybeSingle();
    if (!pRes.data) return { ok: false, statusCode: 404, error: 'Usulan pengadaan tidak ditemukan.' };
    const req = mapDbProcurementRow(pRes.data as Record<string, unknown>);

    const nextQuotes: ProcurementVendorQuote[] = [
      ...(req.vendorQuotes ?? []),
      {
        vendorName: quote.vendorName.trim(),
        quotedTotal: Math.round(quote.quotedTotal),
        quoteRef: quote.quoteRef?.trim() || undefined,
        notes: quote.notes?.trim() || undefined,
      },
    ];
    const nextDocs = quote.supportingDocument?.trim()
      ? Array.from(new Set([...(req.supportingDocuments ?? []), quote.supportingDocument.trim()]))
      : req.supportingDocuments ?? [];

    await supabase
      .from('procurement_requests')
      .update({
        vendor_quotes: nextQuotes,
        supporting_documents: nextDocs,
      })
      .eq('id', id);

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'TAMBAH_PENAWARAN_VENDOR',
      'PENGADAAN',
      req.procurementNo,
      `Menambahkan penawaran vendor ${quote.vendorName.trim()} untuk ${req.procurementNo}.`
    );
    return { ok: true, statusCode: 200, message: `Penawaran vendor ${quote.vendorName.trim()} disimpan untuk ${req.procurementNo}.` };
  });
}

export async function decideProcurementInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  id: string,
  decision: 'APPROVED' | 'REJECTED',
  approverLabel: string,
  notes: string
): Promise<RepoResult<{ message: string }>> {
  if (!ADMIN_OR_LEADER_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Hanya Pimpinan, Admin SARPRAS, atau Super Admin yang berwenang mencatat ACC.' };
  }
  return withRepoTxLock('procurements', async () => {
    const pRes = await supabase.from('procurement_requests').select('*').eq('id', id).maybeSingle();
    if (!pRes.data) return { ok: false, statusCode: 404, error: 'Usulan pengadaan tidak ditemukan.' };
    const req = mapDbProcurementRow(pRes.data as Record<string, unknown>);
    if (req.status !== 'PENDING_REVIEW') {
      return { ok: false, statusCode: 409, error: `Usulan ${req.procurementNo} sudah diproses sebelumnya.` };
    }
    const cleanNotes = notes.trim();
    if (decision === 'REJECTED' && cleanNotes.length < 3) {
      return { ok: false, statusCode: 400, error: 'Alasan penolakan atau catatan revisi wajib diisi.' };
    }

    const finalApprover = (approverLabel.trim() || actor.name).slice(0, 120);
    const finalNotes = cleanNotes || (decision === 'APPROVED' ? 'Disetujui (ACC Pimpinan) untuk direalisasikan.' : '');
    const decidedAt = nowTimestamp();
    const nextApprovalHistory: ProcurementApprovalEntry[] = [
      ...(req.approvalHistory ?? []),
      {
        decision,
        actorName: finalApprover,
        actorRole: actor.role,
        decidedBy: finalApprover,
        decidedAt,
        at: decidedAt,
        notes: finalNotes,
      },
    ];

    await supabase
      .from('procurement_requests')
      .update({
        status: decision,
        decision_by: finalApprover,
        decision_at: decidedAt,
        decision_notes: finalNotes,
        approval_history: nextApprovalHistory,
      })
      .eq('id', id);

    await appendAuditLogInSupabase(
      supabase,
      actor,
      decision === 'APPROVED' ? 'ACC_PENGADAAN_PIMPINAN' : 'TOLAK_PENGADAAN_PIMPINAN',
      'PENGADAAN',
      req.procurementNo,
      decision === 'APPROVED'
        ? `Mencatat ACC Pimpinan (${finalApprover}) untuk usulan ${req.procurementNo}.`
        : `Menolak/revisi usulan ${req.procurementNo}: ${finalNotes}`
    );
    return {
      ok: true,
      statusCode: 200,
      message:
        decision === 'APPROVED'
          ? `ACC Pimpinan untuk ${req.procurementNo} berhasil dicatat.`
          : `Usulan ${req.procurementNo} ditandai ditolak/perlu revisi.`,
    };
  });
}

export async function realizeProcurementInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  id: string,
  realizationInput?: { realizedBudget?: number; realizationNotes?: string }
): Promise<RepoResult<{ createdAssetCodes: string[]; realizedBudget: number; message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Hanya Admin SARPRAS atau Super Admin yang berwenang merealisasikan barang ke Master Aset.',
    };
  }
  return withRepoTxLock('procurements', async () => {
    const [pRes, assetsRes] = await Promise.all([
      supabase.from('procurement_requests').select('*').eq('id', id).maybeSingle(),
      supabase.from('assets').select('id, asset_code'),
    ]);
    if (!pRes.data) return { ok: false, statusCode: 404, error: 'Usulan pengadaan tidak ditemukan.' };
    const req = mapDbProcurementRow(pRes.data as Record<string, unknown>);
    if (req.status === 'COMPLETED' || (req.realizedAssetCodes && req.realizedAssetCodes.length > 0)) {
      return {
        ok: false,
        statusCode: 409,
        error: `Usulan ${req.procurementNo} sudah direalisasikan sebelumnya (pencatatan ganda ditolak).`,
      };
    }
    if (req.status !== 'APPROVED') {
      return { ok: false, statusCode: 400, error: 'Realisasi ke inventaris hanya dapat dicatat setelah ACC Pimpinan.' };
    }

    const existingCodes = new Set(
      ((assetsRes.data ?? []) as { asset_code?: string }[]).map((a) => String(a.asset_code || '').toUpperCase())
    );
    let seqCursor = Array.isArray(assetsRes.data) ? assetsRes.data.length : 0;
    const nowStr = nowTimestamp();
    const yearShort = String(req.fiscalYear).slice(-2);

    const createdAssets: Asset[] = req.items.map((item, idx) => {
      const catCode = item.category.slice(0, 2).toUpperCase().replace(/[^A-Z]/g, 'AS');
      let assetCode = '';
      do {
        seqCursor += 1;
        assetCode = `G.A/PGD/${catCode}/${yearShort}/${String(seqCursor).padStart(3, '0')}`;
      } while (existingCodes.has(assetCode.toUpperCase()));
      existingCodes.add(assetCode.toUpperCase());

      return {
        id: `ast_pgd_${Date.now().toString(36)}_${idx}_${crypto.randomBytes(2).toString('hex')}`,
        assetCode,
        name: item.itemName,
        brandSpec: item.brandSpec || '-',
        category: item.category,
        location: item.targetLocation,
        pic: req.requesterName,
        totalQty: item.qty,
        availableQty: item.qty,
        unit: item.unit,
        unitPrice: item.estimatedUnitPrice,
        totalPrice: item.subtotal,
        condition: 'BAIK',
        acquisitionYear: req.fiscalYear,
        fundingSource: req.fundingSource,
        status: 'TERSEDIA',
        description: `Pengadaan baru dari usulan ${req.procurementNo} (${req.requesterUnit}).`,
        history: [
          {
            id: `his_pgd_${Date.now().toString(36)}_${idx}`,
            date: nowStr,
            type: 'INSPEKSI',
            summary: `Diterima dari realisasi pengadaan ${req.procurementNo} (${item.qty} ${item.unit}).`,
            actorName: actor.name,
          },
        ],
      };
    });

    const createdAssetCodes = createdAssets.map((a) => a.assetCode);
    const realizedBudget =
      typeof realizationInput?.realizedBudget === 'number' &&
      Number.isFinite(realizationInput.realizedBudget) &&
      realizationInput.realizedBudget >= 0
        ? Math.round(realizationInput.realizedBudget)
        : req.totalEstimatedCost;
    const realizationNotes = realizationInput?.realizationNotes?.trim() || null;

    await supabase.from('assets').upsert(createdAssets.map(toDbAssetRow), { onConflict: 'id' });
    for (const ast of createdAssets) {
      await recordAssetMovementInSupabase(supabase, {
        assetId: ast.id,
        assetCode: ast.assetCode,
        movementType: 'REGISTRASI',
        qtyDelta: ast.totalQty,
        previousQty: 0,
        nextQty: ast.totalQty,
        toLocation: ast.location,
        nextCondition: ast.condition,
        nextPic: ast.pic,
        actorUid: actor.uid,
        actorName: actor.name,
        reason: `Realisasi pengadaan ${req.procurementNo} (${ast.totalQty} ${ast.unit || 'unit'}).`,
      });
    }

    await supabase
      .from('procurement_requests')
      .update({
        status: 'COMPLETED',
        realized_at: nowStr,
        realized_by: actor.name,
        realized_asset_codes: createdAssetCodes,
        realized_budget: realizedBudget,
        realization_notes: realizationNotes,
      })
      .eq('id', id);

    await appendAuditLogInSupabase(
      supabase,
      actor,
      'REALISASI_PENGADAAN_ASET',
      'PENGADAAN',
      req.procurementNo,
      `Merealisasikan ${req.procurementNo} (Rp ${realizedBudget.toLocaleString('id-ID')}) dan menambahkan ${createdAssetCodes.length} item ke Master Aset (${createdAssetCodes.join(', ')}).`
    );
    return {
      ok: true,
      statusCode: 200,
      createdAssetCodes,
      realizedBudget,
      message: `Realisasi ${req.procurementNo} selesai dan ${createdAssetCodes.length} barang baru masuk ke Master Aset.`,
    };
  });
}

export async function deleteProcurementInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  id: string
): Promise<RepoResult<{ message: string }>> {
  if (actor.role === 'MAHASISWA') {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: mahasiswa tidak memiliki izin untuk mengelola usulan pengadaan.' };
  }
  const pRes = await supabase.from('procurement_requests').select('*').eq('id', id).maybeSingle();
  if (!pRes.data) return { ok: false, statusCode: 404, error: 'Usulan pengadaan tidak ditemukan.' };
  const req = mapDbProcurementRow(pRes.data as Record<string, unknown>);
  const isPrivileged = ADMIN_OR_LEADER_ROLES.includes(actor.role);
  const isOwner = req.requesterUid === actor.uid || req.requesterName === actor.name;
  if (!isPrivileged && !isOwner) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: Anda hanya dapat menghapus usulan pengadaan milik sendiri.' };
  }
  if (req.status !== 'PENDING_REVIEW') {
    return {
      ok: false,
      statusCode: 409,
      error: `Usulan ${req.procurementNo} berstatus ${req.status} dan tidak dapat dihapus. Gunakan pembatalan atau penyesuaian dengan jejak audit.`,
    };
  }
  await supabase.from('procurement_requests').delete().eq('id', id);
  await appendAuditLogInSupabase(
    supabase,
    actor,
    'HAPUS_PENGADAAN_BARANG',
    'PENGADAAN',
    req.procurementNo,
    `Menghapus usulan pengadaan ${req.procurementNo}.`
  );
  return { ok: true, statusCode: 200, message: `Usulan pengadaan ${req.procurementNo} berhasil dihapus.` };
}

// --- Users & Channel Flags, Imports, Backup Restore ---

export async function createDemoUserInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  payload: {
    campusId: string;
    campusIdType: CampusIdType;
    name: string;
    email: string;
    unit: string;
    role: 'MAHASISWA' | 'DOSEN' | 'STAF' | 'PETUGAS_SARPRAS';
  }
): Promise<RepoResult<{ user: CampusUser; message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  const usersRes = await supabase.from('users').select('campus_id, email');
  const rows = (usersRes.data ?? []) as { campus_id?: string; email?: string }[];
  const check = validateDemoUserPayload({
    ...payload,
    existingCampusIds: rows.map((r) => String(r.campus_id || '')),
    existingEmails: rows.map((r) => String(r.email || '')),
  });
  if (!check.ok) return { ok: false, statusCode: 400, error: check.error || 'Data akun tidak valid.' };

  const created: CampusUser = {
    uid: `usr_demo_${Date.now().toString(36)}`,
    campusId: payload.campusId.trim().toUpperCase(),
    campusIdType: payload.campusIdType,
    name: payload.name.trim(),
    email: payload.email.trim().toLowerCase(),
    unit: payload.unit.trim(),
    role: payload.role,
    accountStatus: 'PENDING_ACTIVATION',
    whatsappLinked: false,
    telegramLinked: false,
    authMethod: 'GOOGLE_ONLY',
  };

  const ins = await supabase.from('users').insert({
    uid: created.uid,
    campus_id: created.campusId,
    campus_id_type: created.campusIdType,
    name: created.name,
    email: created.email,
    unit: created.unit,
    role: created.role,
    account_status: created.accountStatus,
    whatsapp_linked: false,
    telegram_linked: false,
    auth_method: created.authMethod,
  });
  if (ins.error) return { ok: false, statusCode: 500, error: ins.error.message };
  await appendAuditLogInSupabase(supabase, actor, 'TAMBAH_AKUN_DEMO', 'PENGGUNA', created.campusId, `Menambahkan akun ${created.name} (PENDING_ACTIVATION).`);
  return { ok: true, statusCode: 201, user: created, message: `Akun ${created.name} disimpan ke Supabase (PENDING_ACTIVATION).` };
}

export async function toggleUserChannelInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  targetUid: string,
  channel: 'whatsapp' | 'telegram'
): Promise<RepoResult<{ user: CampusUser; message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin.' };
  }
  const uRes = await supabase.from('users').select('*').eq('uid', targetUid).maybeSingle();
  if (!uRes.data) return { ok: false, statusCode: 404, error: 'Pengguna tidak ditemukan.' };
  const target = mapDbUserRowToCampusUser(uRes.data as Record<string, unknown>);
  const nextWa = channel === 'whatsapp' ? !target.whatsappLinked : target.whatsappLinked;
  const nextTg = channel === 'telegram' ? !target.telegramLinked : target.telegramLinked;

  await supabase
    .from('users')
    .update({
      whatsapp_linked: nextWa,
      telegram_linked: nextTg,
      updated_at: new Date().toISOString(),
    })
    .eq('uid', targetUid);

  await appendAuditLogInSupabase(
    supabase,
    actor,
    'UBAH_TAUTAN_KANAL',
    'PENGGUNA',
    target.campusId,
    `Mengubah status tautan ${channel} untuk ${target.name}.`
  );
  return {
    ok: true,
    statusCode: 200,
    user: { ...target, whatsappLinked: nextWa, telegramLinked: nextTg },
    message: `Status tautan ${channel} diperbarui.`,
  };
}

export async function commitImportBatchInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  type: ImportType,
  validRows: string[][]
): Promise<RepoResult<{ count: number; message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: impor data hanya untuk Admin SARPRAS atau Super Admin.' };
  }
  const stamp = Date.now();

  if (type === 'ASET') {
    const addedAssets = buildImportedAssetsFromRows(validRows, stamp);
    const res = await supabase.from('assets').upsert(addedAssets.map(toDbAssetRow), { onConflict: 'id' });
    if (res.error) return { ok: false, statusCode: 500, error: res.error.message };
    await appendAuditLogInSupabase(
      supabase,
      actor,
      'IMPOR_ASET',
      'IMPOR',
      `IMP-${addedAssets.length}`,
      `Mengimpor ${addedAssets.length} master aset ke Supabase.`
    );
    return {
      ok: true,
      statusCode: 200,
      count: addedAssets.length,
      message: `${addedAssets.length} master aset berhasil diimpor ke Supabase.`,
    };
  }

  if (type === 'PENGGUNA') {
    const addedUsers: CampusUser[] = validRows.map((cols, idx) => ({
      uid: `usr_imp_${stamp}_${idx}`,
      campusId: String(cols[0] || '').trim().toUpperCase(),
      campusIdType: (['NIM', 'NIDN', 'NIY'].includes(cols[1]) ? cols[1] : 'NIM') as CampusIdType,
      name: String(cols[2] || '').trim(),
      email: String(cols[3] || '').trim().toLowerCase(),
      unit: String(cols[4] || '').trim(),
      role: (['MAHASISWA', 'DOSEN', 'STAF', 'PETUGAS_SARPRAS'].includes(cols[5]) ? cols[5] : 'MAHASISWA') as UserRole,
      accountStatus: 'PENDING_ACTIVATION' as AccountStatus,
      whatsappLinked: false,
      telegramLinked: false,
      authMethod: 'GOOGLE_ONLY',
    }));

    const res = await supabase.from('users').upsert(
      addedUsers.map((u) => ({
        uid: u.uid,
        campus_id: u.campusId,
        campus_id_type: u.campusIdType,
        name: u.name,
        email: u.email,
        unit: u.unit,
        role: u.role,
        account_status: u.accountStatus,
        whatsapp_linked: false,
        telegram_linked: false,
        auth_method: 'GOOGLE_ONLY',
      })),
      { onConflict: 'uid' }
    );
    if (res.error) return { ok: false, statusCode: 500, error: res.error.message };
    await appendAuditLogInSupabase(
      supabase,
      actor,
      'IMPOR_PENGGUNA',
      'IMPOR',
      `IMP-${addedUsers.length}`,
      `Mengimpor ${addedUsers.length} akun baru (status Menunggu Aktivasi) ke Supabase.`
    );
    return {
      ok: true,
      statusCode: 200,
      count: addedUsers.length,
      message: `${addedUsers.length} akun pengguna berhasil diimpor dengan status Menunggu Aktivasi.`,
    };
  }

  const addedRooms: Room[] = validRows.map((cols, idx) => ({
    id: `rm_imp_${stamp}_${idx}`,
    roomCode: String(cols[0] || '').trim(),
    name: String(cols[1] || '').trim(),
    building: String(cols[2] || '').trim(),
    capacity: Math.round(Number(cols[3] || 0)),
    facilities: cols[5]
      ? String(cols[5])
          .split(/[;,]/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 25)
      : ['Proyektor', 'AC'],
    status: 'TERSEDIA',
    operatingHours: cols[4] || '07:00 - 17:00',
  }));
  const res = await supabase.from('rooms').upsert(addedRooms.map(toDbRoomRow), { onConflict: 'id' });
  if (res.error) return { ok: false, statusCode: 500, error: res.error.message };
  await appendAuditLogInSupabase(
    supabase,
    actor,
    'IMPOR_RUANGAN',
    'IMPOR',
    `IMP-${addedRooms.length}`,
    `Mengimpor ${addedRooms.length} master ruangan ke Supabase.`
  );
  return {
    ok: true,
    statusCode: 200,
    count: addedRooms.length,
    message: `${addedRooms.length} master ruangan berhasil diimpor ke Supabase.`,
  };
}

export async function restoreMasterBackupInSupabase(
  supabase: SupabaseClient,
  actor: CampusUser,
  bundle: SarprasBackupBundle,
  correlationId?: string
): Promise<RepoResult<{ addedAssets: number; addedRooms: number; componentStatus: BackupComponentStatus; message: string }>> {
  if (!ADMIN_ROLES.includes(actor.role)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: pemulihan cadangan hanya untuk Admin SARPRAS atau Super Admin.' };
  }
  const verified = await validateAndVerifyBackupBundle(JSON.stringify(bundle));
  if (!verified.ok) {
    return { ok: false, statusCode: 400, error: verified.error || 'Checksum cadangan JSON tidak valid.' };
  }

  const [existingAssetsRes, existingRoomsRes] = await Promise.all([
    supabase.from('assets').select('asset_code'),
    supabase.from('rooms').select('room_code'),
  ]);
  const existingAssetCodes = new Set(
    ((existingAssetsRes.data ?? []) as { asset_code?: string }[]).map((a) => String(a.asset_code || '').toUpperCase())
  );
  const existingRoomCodes = new Set(
    ((existingRoomsRes.data ?? []) as { room_code?: string }[]).map((r) => String(r.room_code || '').toUpperCase())
  );

  const newAssets = bundle.data.assets
    .filter((a) => !existingAssetCodes.has(String(a.assetCode || '').toUpperCase()))
    .map((a, idx) => ({
      ...a,
      id: a.id || `ast_rst_${Date.now().toString(36)}_${idx}`,
      history: a.history ?? [],
    }));
  const newRooms = bundle.data.rooms
    .filter((r) => !existingRoomCodes.has(String(r.roomCode || '').toUpperCase()))
    .map((r, idx) => ({
      ...r,
      id: r.id || `rm_rst_${Date.now().toString(36)}_${idx}`,
    }));

  if (newAssets.length > 0) {
    await supabase.from('assets').upsert(newAssets.map(toDbAssetRow), { onConflict: 'id' });
    for (const ast of newAssets) {
      await recordAssetMovementInSupabase(supabase, {
        assetId: ast.id,
        assetCode: ast.assetCode,
        movementType: 'REGISTRASI',
        qtyDelta: ast.totalQty,
        previousQty: 0,
        nextQty: ast.totalQty,
        toLocation: ast.location,
        nextCondition: ast.condition,
        nextPic: ast.pic,
        actorUid: actor.uid,
        actorName: actor.name,
        reason: `Pemulihan cadangan SHA-256 ${bundle.checksumSha256.slice(0, 12)}.`,
      });
    }
  }
  if (newRooms.length > 0) {
    await supabase.from('rooms').upsert(newRooms.map(toDbRoomRow), { onConflict: 'id' });
  }

  const componentStatus: BackupComponentStatus = {
    database: 'VERIFIED',
    storageFiles: 'NOT_BUNDLED',
    metadata: 'READY',
    checksum: 'VERIFIED',
    restoreDrill: 'VERIFIED',
  };

  try {
    await supabase.from('backup_exports').insert({
      id: `bkp_${crypto.randomBytes(6).toString('hex')}`,
      exported_by: actor.uid,
      checksum_sha256: bundle.checksumSha256,
      row_counts: {
        addedAssets: newAssets.length,
        addedRooms: newRooms.length,
      },
      db_status: 'VERIFIED',
      storage_status: 'NOT_BUNDLED',
      metadata_status: 'READY',
      restore_verified_at: new Date().toISOString(),
      restore_verified_by: actor.name,
      component_status: componentStatus,
    });
  } catch {
    // non-fatal on legacy mock tables
  }

  await appendAuditLogInSupabase(
    supabase,
    actor,
    'PULIHKAN_BACKUP_JSON',
    'LAPORAN',
    bundle.checksumSha256.slice(0, 24),
    `Memulihkan ${newAssets.length} aset & ${newRooms.length} ruangan baru dari cadangan ${bundle.exportedAt}.`,
    undefined,
    correlationId
  );
  return {
    ok: true,
    statusCode: 200,
    addedAssets: newAssets.length,
    addedRooms: newRooms.length,
    componentStatus,
    message: `Pemulihan cadangan terverifikasi selesai ke Supabase (${newAssets.length} aset baru, ${newRooms.length} ruangan baru ditambahkan; histori transaksi tetap immutable).`,
  };
}
