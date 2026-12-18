export type UserRole =
  | 'MAHASISWA'
  | 'DOSEN'
  | 'STAF'
  | 'PETUGAS_SARPRAS'
  | 'ADMIN_SARPRAS'
  | 'PIMPINAN'
  | 'SUPER_ADMIN';

export type DashboardRole = UserRole;

export type CampusIdType = 'NIM' | 'NIDN' | 'NIY';

export type AccountStatus = 'ACTIVE' | 'PENDING_ACTIVATION' | 'SUSPENDED';

export type ChannelSource = 'WHATSAPP' | 'TELEGRAM' | 'DASHBOARD_FALLBACK';

export type AuthMethod = 'GOOGLE_ONLY' | 'CAMPUS_PASSWORD' | 'HYBRID';

export interface CampusUser {
  uid: string;
  authUserId?: string;
  legacyFirebaseUid?: string;
  tokenVersion?: number;
  mfaEnrolled?: boolean;
  campusId: string;
  campusIdType: CampusIdType;
  name: string;
  email: string;
  unit: string;
  role: UserRole;
  accountStatus: AccountStatus;
  whatsappLinked: boolean;
  telegramLinked: boolean;
  verifiedAt?: string;
  authMethod?: AuthMethod;
  passwordSetAt?: string;
  mustChangePassword?: boolean;
  lastLoginAt?: string;
}

export type AssetCondition = 'BAIK' | 'RUSAK_RINGAN' | 'PERLU_PERBAIKAN' | 'RUSAK_BERAT';
export type AssetStatus = 'TERSEDIA' | 'DIPINJAM_SEBAGIAN' | 'TIDAK_TERSEDIA' | 'PERAWATAN';

export interface AssetItem {
  id: string;
  itemCode: string;
  assetId: string;
  serialNumber: string;
  condition: AssetCondition;
  location: string;
  currentStatus: 'TERSEDIA' | 'DIPINJAM' | 'PERAWATAN';
}

export interface AssetHistoryEntry {
  id: string;
  date: string;
  type: 'PEMINJAMAN' | 'PENGEMBALIAN' | 'PERAWATAN' | 'INSPEKSI';
  summary: string;
  actorName: string;
}

export type AssetMovementType =
  | 'REGISTRASI'
  | 'MUTASI_LOKASI'
  | 'PERUBAHAN_KONDISI'
  | 'SERAH_TERIMA_PINJAM'
  | 'PENGEMBALIAN_PINJAM'
  | 'STOCK_OPNAME'
  | 'PERBAIKAN'
  | 'PENGHAPUSAN'
  | 'PENYESUAIAN';

export interface AssetMovement {
  id: string;
  assetId?: string;
  assetCode: string;
  movementType: AssetMovementType;
  qtyDelta: number;
  previousQty?: number;
  nextQty?: number;
  fromLocation?: string;
  toLocation?: string;
  previousCondition?: string;
  nextCondition?: string;
  previousPic?: string;
  nextPic?: string;
  actorUid?: string;
  actorName: string;
  reason: string;
  createdAt: string;
}

export interface StockOpnameRecord {
  id: string;
  opnameNo: string;
  assetId: string;
  assetCode: string;
  systemTotalQty: number;
  physicalTotalQty: number;
  discrepancy: number;
  location: string;
  conditionFound: AssetCondition;
  notes: string;
  status: 'DRAFT' | 'COMPLETED';
  conductedByUid?: string;
  conductedByName: string;
  createdAt: string;
}

export interface Asset {
  id: string;
  inventoryNo?: string;
  assetCode: string;
  nupReg?: string;
  name: string;
  brandSpec?: string;
  category: string;
  location: string;
  pic?: string;
  totalQty: number;
  availableQty: number;
  unit?: string;
  unitPrice?: number;
  totalPrice?: number;
  condition: AssetCondition;
  acquisitionYear?: number;
  fundingSource?: string;
  status: AssetStatus;
  qrLabelContent?: string;
  description: string;
  history: AssetHistoryEntry[];
}

export type BorrowStatus =
  | 'PENDING_REVIEW'
  | 'APPROVED'
  | 'HANDED_OVER'
  | 'OVERDUE'
  | 'RETURNED'
  | 'REJECTED';

export interface BorrowItemLine {
  assetId: string;
  assetCode: string;
  assetName: string;
  qty: number;
}

export interface QrTicket {
  ticketId: string;
  tokenPreview: string;
  tokenHash: string;
  requestId: string;
  expiresAt: string;
  revokedAt?: string;
  usedAt?: string;
  handoverUsedAt?: string;
  returnUsedAt?: string;
}

export interface BorrowTransaction {
  id: string;
  requestId: string;
  handoverAt?: string;
  handoverBy?: string;
  conditionBefore?: string;
  returnAt?: string;
  returnBy?: string;
  conditionAfter?: string;
  missingOrDamageNotes?: string;
}

export interface BorrowRequest {
  id: string;
  requestNo: string;
  letterNo?: string;
  requesterUid: string;
  requesterName: string;
  requesterCampusId: string;
  requesterIdType: CampusIdType;
  requesterUnit: string;
  channelSource: ChannelSource;
  items: BorrowItemLine[];
  startAt: string;
  dueAt: string;
  purpose: string;
  usageLocation: string;
  notes?: string;
  status: BorrowStatus;
  createdAt: string;
  decisionBy?: string;
  decisionAt?: string;
  decisionReason?: string;
  qrTicketId?: string;
  qrTicket?: QrTicket;
  transaction?: BorrowTransaction;
}

export type RoomStatus = 'TERSEDIA' | 'PEMELIHARAAN' | 'NONAKTIF';

export interface Room {
  id: string;
  roomCode: string;
  name: string;
  building: string;
  capacity: number;
  facilities: string[];
  status: RoomStatus;
  operatingHours: string;
  photoUrl?: string;
}

export type BookingStatus =
  | 'PENDING_REVIEW'
  | 'APPROVED'
  | 'CHECKED_IN'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED';

export interface RoomBooking {
  id: string;
  bookingNo: string;
  roomId: string;
  roomName: string;
  requesterUid: string;
  requesterName: string;
  requesterUnit: string;
  channelSource: ChannelSource;
  date: string; // YYYY-MM-DD (Asia/Jakarta)
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  purpose: string;
  attendeeCount: number;
  requestedFacilities: string[];
  status: BookingStatus;
  createdAt: string;
  decisionBy?: string;
  decisionReason?: string;
  timezone?: string;
  holdExpiresAt?: string;
  cancelledAt?: string;
  cancelledReason?: string;
  qrTicketId?: string;
  qrTicket?: QrTicket;
  transaction?: BorrowTransaction;
}

export interface RoomSlotLock {
  id: string;
  roomId: string;
  date: string;
  startTime: string;
  endTime: string;
  bookingId: string;
  lockStatus: 'LOCKED' | 'RELEASED';
}

export type DamageUrgency = 'RENDAH' | 'SEDANG' | 'TINGGI' | 'KRITIS';
export type DamageStatus = 'OPEN' | 'ASSIGNED' | 'IN_PROGRESS' | 'VERIFICATION' | 'CLOSED';

export interface DamageStatusHistoryEntry {
  status: DamageStatus;
  changedAt?: string;
  at?: string;
  actorName: string;
  note: string;
}

export interface DamageReport {
  id: string;
  reportNo: string;
  assetOrLocation: string;
  assetCode?: string;
  assetId?: string;
  roomId?: string;
  reporterUid: string;
  reporterName: string;
  channelSource: ChannelSource;
  description: string;
  urgency: DamageUrgency;
  hasPhoto: boolean;
  photoName?: string;
  assignedToUid?: string;
  assignedToName?: string;
  progressNotes: string[];
  repairProofName?: string;
  status: DamageStatus;
  createdAt: string;
  closedAt?: string;
  slaHours?: number;
  slaTargetAt?: string;
  estimatedCost?: number;
  actualCost?: number;
  statusHistory?: DamageStatusHistoryEntry[];
}

export type ProcurementStatus = 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'COMPLETED';
export type ProcurementUrgency = 'RENDAH' | 'SEDANG' | 'TINGGI' | 'PRIORITAS';

export interface ProcurementItemLine {
  itemName: string;
  brandSpec: string;
  category: string;
  qty: number;
  unit: string;
  estimatedUnitPrice: number;
  subtotal: number;
  targetLocation: string;
  notes?: string;
}

export interface ProcurementRabRevision {
  revisionNo?: number;
  version?: number;
  revisedAt: string;
  revisedBy: string;
  previousTotalCost: number;
  newTotalCost?: number;
  nextTotalCost?: number;
  notes?: string;
  reason?: string;
}

export interface ProcurementVendorQuote {
  vendorName: string;
  quotedTotal: number;
  quoteRef?: string;
  notes?: string;
  supportingDocument?: string;
  documentName?: string;
  selected?: boolean;
  recordedAt?: string;
}

export interface ProcurementApprovalEntry {
  decision: ProcurementStatus;
  actorName: string;
  actorRole: UserRole;
  at?: string;
  decidedBy?: string;
  decidedAt?: string;
  notes: string;
}

export interface ProcurementRequest {
  id: string;
  procurementNo: string;
  proposalLetterNo?: string;
  requesterUid: string;
  requesterName: string;
  requesterUnit: string;
  fiscalYear: number;
  fundingSource: string;
  urgency: ProcurementUrgency;
  justification: string;
  items: ProcurementItemLine[];
  totalEstimatedCost: number;
  status: ProcurementStatus;
  createdAt: string;
  decisionBy?: string;
  decisionAt?: string;
  decisionNotes?: string;
  realizedAt?: string;
  realizedBy?: string;
  realizedAssetCodes?: string[];
  approvalHistory?: ProcurementApprovalEntry[];
  rabRevisions?: ProcurementRabRevision[];
  vendorQuotes?: ProcurementVendorQuote[];
  supportingDocuments?: string[];
  realizedBudget?: number;
  realizationNotes?: string;
}

export interface AuditLogEntry {
  id: string;
  actorName: string;
  actorRole: UserRole | DashboardRole;
  action: string;
  entityType:
    | 'PEMINJAMAN'
    | 'BOOKING_RUANG'
    | 'ASET'
    | 'KERUSAKAN'
    | 'PENGGUNA'
    | 'IMPOR'
    | 'LAPORAN'
    | 'PENGADAAN';
  entityId: string;
  timestamp: string;
  summary: string;
  correlationId?: string;
}

export type NavSection =
  | 'overview'
  | 'borrowings'
  | 'rooms'
  | 'assets'
  | 'procurement'
  | 'damage'
  | 'users'
  | 'reports';

export type AiProviderId =
  | 'gemini'
  | 'deepseek'
  | 'claude'
  | 'openai'
  | 'groq'
  | 'qwen'
  | 'custom';

export type AiResponseStyle = 'RINGKAS' | 'STANDAR' | 'DETAIL';

export interface AiModelCapabilities {
  chat: boolean;
  streaming: boolean;
  tools: boolean;
  jsonOutput: boolean;
  vision: boolean;
  embedding: boolean;
}

export interface AiProviderModelInfo {
  id: string;
  label: string;
  note: string;
  capabilities?: AiModelCapabilities;
  costPer1MTokensUsd?: { input: number; output: number };
}

export interface AiProviderCatalogItem {
  id: AiProviderId;
  name: string;
  vendor: string;
  description: string;
  defaultModel: string;
  models: AiProviderModelInfo[];
  envVarHint: string;
  configured: boolean;
  supportsTools: boolean;
  capabilities?: AiModelCapabilities;
}

export interface AiEngineConfig {
  providerId: AiProviderId;
  modelId: string;
  responseStyle: AiResponseStyle;
  fallbackProviderId?: AiProviderId | null;
  fallbackModelId?: string | null;
  fallbackEnabled?: boolean;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  maxRetries?: number;
  dailyTokenBudget?: number;
  monthlyBudgetUsd?: number;
}

export type KnowledgeDocumentCategory = 'SOP' | 'PANDUAN_MENU' | 'KEBIJAKAN' | 'FAQ';
export type KnowledgePublicationStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

export interface AiKnowledgeDocument {
  id: string;
  title: string;
  category: KnowledgeDocumentCategory;
  content: string;
  isActive: boolean;
  publicationStatus: KnowledgePublicationStatus;
  effectiveDate: string;
  version: number;
  allowedRoles: UserRole[];
  ownerUid?: string;
  sourceRef?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AiRagCitation {
  documentId: string;
  title: string;
  category: string;
  version: number;
  effectiveDate: string;
  snippet: string;
  score: number;
}

export interface AiUsageMetrics {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  latencyMs: number;
  estimatedCostUsd: number;
}

export interface AiConversationLogEntry {
  id: string;
  userUid: string;
  userRole: UserRole;
  channel: string;
  providerId?: AiProviderId;
  modelId?: string;
  userMessage: string;
  aiResponse: string;
  toolsUsed: string[];
  citations: AiRagCitation[];
  blockedBySecurity: boolean;
  latencyMs: number;
  tokensUsed: number;
  createdAt: string;
  retentionExpiresAt?: string;
}

export interface AiFeedbackEntry {
  id: string;
  conversationId: string;
  userUid: string;
  rating: number;
  feedbackText?: string;
  createdAt: string;
}

export interface AiUsageLogEntry {
  id: string;
  userUid?: string;
  providerId: AiProviderId;
  modelId: string;
  fallbackUsed: boolean;
  fallbackFromProvider?: string;
  operation: 'assistant' | 'summarize' | 'test_connection' | 'embedding';
  status: 'SUCCESS' | 'FAILED' | 'RATE_LIMITED' | 'AUTH_ERROR' | 'BUDGET_EXCEEDED';
  errorCode?: string;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  createdAt: string;
}

export interface AiTestConnectionResult {
  ok: boolean;
  statusCode: number;
  providerId: AiProviderId;
  modelId: string;
  latencyMs: number;
  configured: boolean;
  capabilities: AiModelCapabilities;
  message: string;
  errorCode?: string;
}

export type AssetMasterRefKind = 'categories' | 'pics' | 'rooms';

export interface AssetMasterRefs {
  categories: string[];
  pics: string[];
  rooms: string[];
}
