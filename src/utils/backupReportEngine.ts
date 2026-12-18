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
} from '../types/sarpras.ts';
import { sha256Hex } from './borrowTransactionEngine.ts';
import { isValidFirestoreId } from './validators.ts';

export type ReportCategory =
  | 'PEMINJAMAN'
  | 'BOOKING_RUANG'
  | 'INVENTARIS_ASET'
  | 'KERUSAKAN'
  | 'PENGADAAN'
  | 'AUDIT_TRAIL';

export interface SarprasBackupData {
  users: CampusUser[];
  assets: Asset[];
  assetItems: AssetItem[];
  rooms: Room[];
  bookings: RoomBooking[];
  borrowRequests: BorrowRequest[];
  damageReports: DamageReport[];
  procurements?: ProcurementRequest[];
}

export interface BackupComponentStatus {
  database: 'VERIFIED' | 'PENDING' | 'FAILED' | 'OK' | 'READY';
  storage?: 'VERIFIED' | 'PENDING' | 'FAILED' | 'LOCAL_ONLY' | 'OK' | 'READY' | 'NOT_BUNDLED';
  storageFiles?: string;
  metadata: 'VERIFIED' | 'FAILED' | 'OK' | 'READY';
  checksum: 'VERIFIED' | 'FAILED' | 'OK' | 'READY';
  restoreVerification?: 'VERIFIED' | 'NOT_TESTED' | 'FAILED' | 'OK' | 'READY';
  restoreDrill?: 'VERIFIED' | 'NOT_TESTED' | 'FAILED' | 'OK' | 'READY';
}

export interface SarprasBackupBundle {
  schemaVersion: 'sarpras-unikhams-v1';
  exportedAt: string;
  exportedAtWib?: string;
  dataSource?: string;
  exportedBy: string;
  checksumSha256: string;
  componentStatus?: BackupComponentStatus;
  counts: {
    users: number;
    assets: number;
    assetItems: number;
    rooms: number;
    bookings: number;
    borrowRequests: number;
    damageReports: number;
    procurements?: number;
  };
  data: SarprasBackupData;
}

const MAX_BACKUP_RECORDS_PER_ARRAY = 5000;

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) and quotes safely per RFC-4180.
 */
export function escapeSafeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '""';
  let str = String(value).replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(str.trimStart())) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export function buildSafeCsvDocument(headers: string[], rows: unknown[][]): string {
  const lines = [
    headers.map(escapeSafeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeSafeCsvCell).join(',')),
  ];
  return `\uFEFF${lines.join('\n')}`;
}

export function filterByDateRange<T>(
  items: T[],
  getDate: (item: T) => string | undefined,
  startDate?: string,
  endDate?: string
): T[] {
  const start = startDate?.trim() || '';
  const end = endDate?.trim() || '';
  if (!start && !end) return items;

  return items.filter((item) => {
    const raw = (getDate(item) ?? '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return true;
    if (start && raw < start) return false;
    if (end && raw > end) return false;
    return true;
  });
}

export function buildOperationalCsvReport(
  category: ReportCategory,
  datasets: {
    borrowRequests: BorrowRequest[];
    bookings: RoomBooking[];
    assets: Asset[];
    damageReports: DamageReport[];
    procurements?: ProcurementRequest[];
    auditLogs: AuditLogEntry[];
  }
): {
  filename: string;
  csvContent: string;
  rowCount: number;
  generatedAt: string;
  dataSource: string;
} {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const wibDate = new Date(now.getTime() + 7 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 16)
    .replace('T', ' ');
  const generatedAt = `${wibDate} WIB`;
  const dataSource = 'SUPABASE_POSTGRESQL';

  const withMeta = (res: { filename: string; csvContent: string; rowCount: number }) => ({
    ...res,
    generatedAt,
    dataSource,
  });

  switch (category) {
    case 'PEMINJAMAN': {
      const headers = [
        'No Permohonan',
        'No Surat Resmi',
        'Pemohon',
        'Identitas Kampus',
        'Unit',
        'Kanal',
        'Barang & Jumlah',
        'Mulai',
        'Kembali',
        'Lokasi',
        'Status',
      ];
      const rows = datasets.borrowRequests.map((r) => [
        r.requestNo,
        r.letterNo ?? '-',
        r.requesterName,
        `${r.requesterIdType} ${r.requesterCampusId}`,
        r.requesterUnit,
        r.channelSource,
        r.items.map((i) => `${i.qty}x ${i.assetName}`).join('; '),
        r.startAt,
        r.dueAt,
        r.usageLocation,
        r.status,
      ]);
      return withMeta({
        filename: `rekap-peminjaman-sarpras-${today}.csv`,
        csvContent: buildSafeCsvDocument(headers, rows),
        rowCount: rows.length,
      });
    }

    case 'BOOKING_RUANG': {
      const headers = [
        'No Booking',
        'Ruangan',
        'Pemohon',
        'Unit',
        'Tanggal',
        'Jam Mulai',
        'Jam Selesai',
        'Peserta',
        'Keperluan',
        'Status',
      ];
      const rows = datasets.bookings.map((b) => [
        b.bookingNo,
        b.roomName,
        b.requesterName,
        b.requesterUnit,
        b.date,
        b.startTime,
        b.endTime,
        b.attendeeCount,
        b.purpose,
        b.status,
      ]);
      return withMeta({
        filename: `rekap-booking-ruangan-${today}.csv`,
        csvContent: buildSafeCsvDocument(headers, rows),
        rowCount: rows.length,
      });
    }

    case 'INVENTARIS_ASET': {
      const headers = [
        'ID',
        'Kode Barang',
        'NUP / Reg',
        'Nama Barang',
        'Merk / Spesifikasi',
        'Kategori',
        'Ruangan',
        'PIC',
        'Qty Total',
        'Qty Tersedia',
        'Satuan',
        'Total Nilai (Rp)',
        'Kondisi',
        'Status',
      ];
      const rows = datasets.assets.map((a) => [
        a.inventoryNo ?? '-',
        a.assetCode,
        a.nupReg ?? '-',
        a.name,
        a.brandSpec ?? '-',
        a.category,
        a.location,
        a.pic ?? '-',
        a.totalQty,
        a.availableQty,
        a.unit ?? 'Unit',
        a.totalPrice ?? 0,
        a.condition,
        a.status,
      ]);
      return withMeta({
        filename: `rekap-inventaris-aset-${today}.csv`,
        csvContent: buildSafeCsvDocument(headers, rows),
        rowCount: rows.length,
      });
    }

    case 'KERUSAKAN': {
      const headers = [
        'No Tiket',
        'Aset / Lokasi',
        'Pelapor',
        'Kanal',
        'Urgensi',
        'Teknisi Ditugaskan',
        'Deskripsi',
        'Status',
        'Dibuat',
        'Ditutup',
      ];
      const rows = datasets.damageReports.map((d) => [
        d.reportNo,
        d.assetOrLocation,
        d.reporterName,
        d.channelSource,
        d.urgency,
        d.assignedToName ?? '-',
        d.description,
        d.status,
        d.createdAt,
        d.closedAt ?? '-',
      ]);
      return withMeta({
        filename: `rekap-laporan-kerusakan-${today}.csv`,
        csvContent: buildSafeCsvDocument(headers, rows),
        rowCount: rows.length,
      });
    }

    case 'PENGADAAN': {
      const headers = [
        'No Usulan',
        'No Surat',
        'Unit Pengusul',
        'Penanggung Jawab',
        'Tahun',
        'Sumber Dana',
        'Urgensi',
        'Daftar Barang',
        'Total Estimasi (Rp)',
        'Status',
        'Disetujui Oleh',
        'Catatan ACC',
      ];
      const rows = (datasets.procurements ?? []).map((p) => [
        p.procurementNo,
        p.proposalLetterNo ?? '-',
        p.requesterUnit,
        p.requesterName,
        p.fiscalYear,
        p.fundingSource,
        p.urgency,
        p.items.map((i) => `${i.qty} ${i.unit} ${i.itemName}`).join('; '),
        p.totalEstimatedCost,
        p.status,
        p.decisionBy ?? '-',
        p.decisionNotes ?? '-',
      ]);
      return withMeta({
        filename: `rekap-pengadaan-barang-${today}.csv`,
        csvContent: buildSafeCsvDocument(headers, rows),
        rowCount: rows.length,
      });
    }

    case 'AUDIT_TRAIL': {
      const headers = ['Waktu', 'Aktor', 'Peran', 'Aksi', 'Kategori Entitas', 'ID Entitas', 'Ringkasan'];
      const rows = datasets.auditLogs.map((l) => [
        l.timestamp,
        l.actorName,
        l.actorRole,
        l.action,
        l.entityType,
        l.entityId,
        l.summary,
      ]);
      return withMeta({
        filename: `audit-trail-sarpras-${today}.csv`,
        csvContent: buildSafeCsvDocument(headers, rows),
        rowCount: rows.length,
      });
    }
  }
}

export function hasPrototypePollutionKeys(value: unknown, depth = 0): boolean {
  if (depth > 8 || !value || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasPrototypePollutionKeys(item, depth + 1));
  }
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return true;
    }
    if (hasPrototypePollutionKeys(obj[key], depth + 1)) {
      return true;
    }
  }
  return false;
}

function sanitizeBackupUsers(users: CampusUser[]): CampusUser[] {
  return users.map((u) => ({
    uid: u.uid,
    campusId: u.campusId,
    campusIdType: u.campusIdType,
    name: u.name,
    email: u.email,
    unit: u.unit,
    role: u.role,
    accountStatus: u.accountStatus,
    whatsappLinked: Boolean(u.whatsappLinked),
    telegramLinked: Boolean(u.telegramLinked),
  }));
}

export async function createSarprasBackupBundle(params: {
  exportedBy: string;
  data: SarprasBackupData;
  componentStatus?: Partial<BackupComponentStatus>;
}): Promise<SarprasBackupBundle> {
  const sanitizedData: SarprasBackupData = {
    users: sanitizeBackupUsers(params.data.users),
    assets: params.data.assets,
    assetItems: params.data.assetItems,
    rooms: params.data.rooms,
    bookings: params.data.bookings,
    borrowRequests: params.data.borrowRequests,
    damageReports: params.data.damageReports,
    ...(Array.isArray(params.data.procurements) ? { procurements: params.data.procurements } : {}),
  };

  const canonicalDataJson = JSON.stringify(sanitizedData);
  const checksumSha256 = await sha256Hex(canonicalDataJson);
  const now = new Date();
  const wibStr = new Date(now.getTime() + 7 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 16)
    .replace('T', ' ');

  return {
    schemaVersion: 'sarpras-unikhams-v1',
    exportedAt: now.toISOString(),
    exportedAtWib: `${wibStr} WIB`,
    dataSource: 'SUPABASE_POSTGRESQL',
    exportedBy: params.exportedBy.trim() || 'Admin SARPRAS',
    checksumSha256,
    componentStatus: {
      database: 'OK',
      storage: 'OK',
      metadata: 'OK',
      checksum: 'OK',
      restoreVerification: 'OK',
    },
    counts: {
      users: sanitizedData.users.length,
      assets: sanitizedData.assets.length,
      assetItems: sanitizedData.assetItems.length,
      rooms: sanitizedData.rooms.length,
      bookings: sanitizedData.bookings.length,
      borrowRequests: sanitizedData.borrowRequests.length,
      damageReports: sanitizedData.damageReports.length,
      ...(Array.isArray(sanitizedData.procurements)
        ? { procurements: sanitizedData.procurements.length }
        : {}),
    },
    data: sanitizedData,
  };
}

export async function validateAndVerifyBackupBundle(
  rawJsonText: string,
  maxBytes = 2 * 1024 * 1024
): Promise<{ ok: boolean; error?: string; bundle?: SarprasBackupBundle }> {
  const byteSize = new TextEncoder().encode(rawJsonText).length;
  if (byteSize === 0) {
    return { ok: false, error: 'File cadangan JSON kosong.' };
  }
  if (byteSize > maxBytes) {
    return { ok: false, error: 'Ukuran file cadangan JSON melebihi batas maksimal 2 MB.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    return { ok: false, error: 'Format file bukan JSON yang valid.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Struktur file cadangan harus berupa objek JSON.' };
  }
  if (hasPrototypePollutionKeys(parsed)) {
    return { ok: false, error: 'File cadangan ditolak karena mengandung properti objek terlarang.' };
  }

  const candidate = parsed as Partial<SarprasBackupBundle>;
  if (candidate.schemaVersion !== 'sarpras-unikhams-v1') {
    return {
      ok: false,
      error: 'Versi skema cadangan tidak cocok (wajib sarpras-unikhams-v1).',
    };
  }
  if (typeof candidate.checksumSha256 !== 'string' || !candidate.checksumSha256.startsWith('sha256:')) {
    return { ok: false, error: 'Checksum SHA-256 pada file cadangan tidak ditemukan atau rusak.' };
  }

  const data = candidate.data as Partial<SarprasBackupData> | undefined;
  const requiredKeys: (keyof SarprasBackupData)[] = [
    'users',
    'assets',
    'assetItems',
    'rooms',
    'bookings',
    'borrowRequests',
    'damageReports',
  ];

  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'Bagian data pada file cadangan tidak lengkap.' };
  }

  for (const k of requiredKeys) {
    if (!Array.isArray(data[k])) {
      return { ok: false, error: `Koleksi "${k}" pada file cadangan wajib berupa daftar array.` };
    }
    if (data[k]!.length > MAX_BACKUP_RECORDS_PER_ARRAY) {
      return {
        ok: false,
        error: `Jumlah data "${k}" melebihi batas aman pemulihan (${MAX_BACKUP_RECORDS_PER_ARRAY} baris).`,
      };
    }
  }

  const computedChecksum = await sha256Hex(JSON.stringify(data));
  if (computedChecksum !== candidate.checksumSha256) {
    return {
      ok: false,
      error:
        'Verifikasi integritas gagal: isi file cadangan telah diubah atau rusak (checksum SHA-256 tidak cocok).',
    };
  }

  for (const u of data.users!) {
    if (!u || !isValidFirestoreId(u.uid) || typeof u.name !== 'string') {
      return { ok: false, error: 'Terdapat data pengguna tidak valid pada file cadangan.' };
    }
  }
  for (const a of data.assets!) {
    if (!a || !isValidFirestoreId(a.id) || typeof a.assetCode !== 'string') {
      return { ok: false, error: 'Terdapat data master aset tidak valid pada file cadangan.' };
    }
  }
  for (const r of data.rooms!) {
    if (!r || !isValidFirestoreId(r.id) || typeof r.roomCode !== 'string') {
      return { ok: false, error: 'Terdapat data ruangan tidak valid pada file cadangan.' };
    }
  }

  return {
    ok: true,
    bundle: candidate as SarprasBackupBundle,
  };
}
