import type {
  AuditLogEntry,
  ProcurementItemLine,
  ProcurementRequest,
  ProcurementUrgency,
  UserRole,
} from '../types/sarpras.ts';
import { formatRomanMonth } from './borrowTransactionEngine.ts';
import { isValidFirestoreId } from './validators.ts';

export interface ProcurementDraftInput {
  requesterUnit: string;
  fiscalYear: number;
  fundingSource: string;
  urgency: ProcurementUrgency;
  justification: string;
  items: {
    itemName: string;
    brandSpec?: string;
    category: string;
    qty: number;
    unit: string;
    estimatedUnitPrice: number;
    targetLocation: string;
    notes?: string;
  }[];
}

export interface ValidatedProcurementResult {
  ok: boolean;
  error?: string;
  normalizedItems?: ProcurementItemLine[];
  totalEstimatedCost?: number;
}

export function formatRupiah(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  return `Rp ${safe.toLocaleString('id-ID')}`;
}

export function buildProcurementProposalLetterNo(seqNumber: number, date = new Date()): string {
  const padded = String(Math.max(1, Math.floor(seqNumber))).padStart(3, '0');
  const romanMonth = formatRomanMonth(date.getMonth() + 1);
  return `${padded}/SARPRAS-UNIKHAMS/PGD/${romanMonth}/${date.getFullYear()}`;
}

export function buildProcurementNo(seqNumber: number, date = new Date()): string {
  const padded = String(Math.max(1, Math.floor(seqNumber))).padStart(4, '0');
  return `PGD-${date.getFullYear()}-${padded}`;
}

export function canProposeProcurementRole(role: UserRole): boolean {
  return role !== 'MAHASISWA';
}

export function canRecordProcurementDecisionRole(role: UserRole): boolean {
  return role === 'PIMPINAN' || role === 'ADMIN_SARPRAS' || role === 'SUPER_ADMIN';
}

export function canRealizeProcurementRole(role: UserRole): boolean {
  return role === 'ADMIN_SARPRAS' || role === 'SUPER_ADMIN';
}

export function validateProcurementPayload(input: ProcurementDraftInput): ValidatedProcurementResult {
  const unit = (input.requesterUnit ?? '').trim();
  if (unit.length < 2 || unit.length > 120) {
    return { ok: false, error: 'Unit / Prodi pengusul wajib diisi (2–120 karakter).' };
  }

  const fiscalYear = Number(input.fiscalYear);
  if (!Number.isInteger(fiscalYear) || fiscalYear < 2020 || fiscalYear > 2040) {
    return { ok: false, error: 'Tahun anggaran harus bilangan bulat antara 2020 dan 2040.' };
  }

  const fundingSource = (input.fundingSource ?? '').trim();
  if (fundingSource.length < 2 || fundingSource.length > 80) {
    return { ok: false, error: 'Sumber dana wajib diisi (2–80 karakter).' };
  }

  if (!['RENDAH', 'SEDANG', 'TINGGI', 'PRIORITAS'].includes(input.urgency)) {
    return { ok: false, error: 'Tingkat urgensi pengadaan tidak valid.' };
  }

  const justification = (input.justification ?? '').trim();
  if (justification.length < 5 || justification.length > 600) {
    return { ok: false, error: 'Latar belakang / justifikasi kebutuhan minimal 5 karakter (maks. 600).' };
  }

  if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 25) {
    return { ok: false, error: 'Daftar barang pengadaan wajib berisi 1 hingga 25 baris item.' };
  }

  const normalizedItems: ProcurementItemLine[] = [];
  let totalEstimatedCost = 0;

  for (let i = 0; i < input.items.length; i++) {
    const raw = input.items[i];
    const rowNo = i + 1;
    const itemName = (raw.itemName ?? '').trim();
    const brandSpec = (raw.brandSpec ?? '-').trim() || '-';
    const category = (raw.category ?? '').trim();
    const unitName = (raw.unit ?? '').trim() || 'Unit';
    const targetLocation = (raw.targetLocation ?? '').trim() || 'Gudang SARPRAS';
    const qty = Number(raw.qty);
    const estimatedUnitPrice = Math.round(Number(raw.estimatedUnitPrice));

    if (itemName.length < 2 || itemName.length > 140) {
      return { ok: false, error: `Baris ${rowNo}: nama barang wajib 2–140 karakter.` };
    }
    if (category.length < 2 || category.length > 80) {
      return { ok: false, error: `Baris ${rowNo}: kategori barang wajib diisi.` };
    }
    if (!Number.isInteger(qty) || qty < 1 || qty > 1000) {
      return { ok: false, error: `Baris ${rowNo}: jumlah barang harus bilangan bulat 1–1.000.` };
    }
    if (!Number.isFinite(estimatedUnitPrice) || estimatedUnitPrice < 0 || estimatedUnitPrice > 10_000_000_000) {
      return { ok: false, error: `Baris ${rowNo}: estimasi harga satuan tidak valid.` };
    }

    const subtotal = qty * estimatedUnitPrice;
    totalEstimatedCost += subtotal;

    normalizedItems.push({
      itemName,
      brandSpec: brandSpec.slice(0, 140),
      category,
      qty,
      unit: unitName.slice(0, 30),
      estimatedUnitPrice,
      subtotal,
      targetLocation: targetLocation.slice(0, 140),
      ...(raw.notes?.trim() ? { notes: raw.notes.trim().slice(0, 200) } : {}),
    });
  }

  return {
    ok: true,
    normalizedItems,
    totalEstimatedCost,
  };
}

export interface TransactionalProcurementState {
  procurements: Map<string, ProcurementRequest>;
  auditLogs: AuditLogEntry[];
}

export function createTransactionalProcurementState(
  initial: ProcurementRequest[] = []
): TransactionalProcurementState {
  return {
    procurements: new Map(initial.map((p) => [p.id, structuredClone(p)])),
    auditLogs: [],
  };
}

export function executeCreateProcurementTx(
  state: TransactionalProcurementState,
  params: {
    procurementId: string;
    procurementNo: string;
    proposalLetterNo: string;
    requesterUid: string;
    requesterName: string;
    nowStr: string;
    draft: ProcurementDraftInput;
  }
): { ok: boolean; statusCode: number; error?: string; procurement?: ProcurementRequest } {
  if (!isValidFirestoreId(params.procurementId) || !isValidFirestoreId(params.requesterUid)) {
    return { ok: false, statusCode: 400, error: 'ID dokumen atau pengusul tidak valid.' };
  }

  const check = validateProcurementPayload(params.draft);
  if (!check.ok || !check.normalizedItems) {
    return { ok: false, statusCode: 400, error: check.error };
  }

  const record: ProcurementRequest = {
    id: params.procurementId,
    procurementNo: params.procurementNo,
    proposalLetterNo: params.proposalLetterNo,
    requesterUid: params.requesterUid,
    requesterName: params.requesterName.trim(),
    requesterUnit: params.draft.requesterUnit.trim(),
    fiscalYear: params.draft.fiscalYear,
    fundingSource: params.draft.fundingSource.trim(),
    urgency: params.draft.urgency,
    justification: params.draft.justification.trim(),
    items: check.normalizedItems,
    totalEstimatedCost: check.totalEstimatedCost ?? 0,
    status: 'PENDING_REVIEW',
    createdAt: params.nowStr,
  };

  state.procurements.set(record.id, record);
  state.auditLogs.unshift({
    id: `aud_pgd_${Date.now()}`,
    actorName: params.requesterName,
    actorRole: 'ADMIN_SARPRAS',
    action: 'AJUKAN_PENGADAAN_BARANG',
    entityType: 'PENGADAAN',
    entityId: record.procurementNo,
    timestamp: params.nowStr,
    summary: `Mengajukan usulan pengadaan ${record.items.length} jenis barang (${formatRupiah(record.totalEstimatedCost)}).`,
  });

  return { ok: true, statusCode: 201, procurement: structuredClone(record) };
}

export function executeDecideProcurementTx(
  state: TransactionalProcurementState,
  params: {
    procurementId: string;
    actorName: string;
    actorRole: UserRole;
    approverLabel?: string;
    decision: 'APPROVED' | 'REJECTED';
    notes: string;
    nowStr: string;
  }
): { ok: boolean; statusCode: number; error?: string; procurement?: ProcurementRequest } {
  if (!canRecordProcurementDecisionRole(params.actorRole)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Hanya Pimpinan, Admin SARPRAS, atau Super Admin yang berwenang mencatat ACC/penolakan pengadaan.',
    };
  }

  const existing = state.procurements.get(params.procurementId);
  if (!existing) {
    return { ok: false, statusCode: 404, error: 'Usulan pengadaan tidak ditemukan.' };
  }
  if (existing.status !== 'PENDING_REVIEW') {
    return {
      ok: false,
      statusCode: 409,
      error: `Usulan ${existing.procurementNo} sudah diproses (${existing.status}).`,
    };
  }
  const cleanNotes = params.notes.trim();
  if (params.decision === 'REJECTED' && cleanNotes.length < 3) {
    return { ok: false, statusCode: 400, error: 'Alasan penolakan atau catatan revisi wajib diisi.' };
  }

  const updated: ProcurementRequest = {
    ...existing,
    status: params.decision,
    decisionBy: (params.approverLabel?.trim() || params.actorName).slice(0, 120),
    decisionAt: params.nowStr,
    decisionNotes: cleanNotes || (params.decision === 'APPROVED' ? 'Disetujui (ACC Pimpinan) untuk direalisasikan.' : ''),
  };

  state.procurements.set(existing.id, updated);
  state.auditLogs.unshift({
    id: `aud_pgd_dec_${Date.now()}`,
    actorName: params.actorName,
    actorRole: params.actorRole,
    action: params.decision === 'APPROVED' ? 'ACC_PENGADAAN_PIMPINAN' : 'TOLAK_PENGADAAN_PIMPINAN',
    entityType: 'PENGADAAN',
    entityId: existing.procurementNo,
    timestamp: params.nowStr,
    summary:
      params.decision === 'APPROVED'
        ? `Mencatat ACC Pimpinan (${updated.decisionBy}) untuk usulan ${existing.procurementNo}.`
        : `Menolak/revisi usulan ${existing.procurementNo}: ${updated.decisionNotes}`,
  });

  return { ok: true, statusCode: 200, procurement: structuredClone(updated) };
}

export function executeRealizeProcurementTx(
  state: TransactionalProcurementState,
  params: {
    procurementId: string;
    actorName: string;
    actorRole: UserRole;
    nowStr: string;
    createdAssetCodes: string[];
  }
): { ok: boolean; statusCode: number; error?: string; procurement?: ProcurementRequest } {
  if (!canRealizeProcurementRole(params.actorRole)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Hanya Admin SARPRAS atau Super Admin yang berwenang mencatat realisasi barang ke inventaris.',
    };
  }

  const existing = state.procurements.get(params.procurementId);
  if (!existing) {
    return { ok: false, statusCode: 404, error: 'Usulan pengadaan tidak ditemukan.' };
  }
  if (existing.status !== 'APPROVED') {
    return {
      ok: false,
      statusCode: 409,
      error: 'Realisasi ke inventaris hanya dapat dicatat setelah usulan mendapat ACC Pimpinan.',
    };
  }

  const updated: ProcurementRequest = {
    ...existing,
    status: 'COMPLETED',
    realizedAt: params.nowStr,
    realizedBy: params.actorName,
    realizedAssetCodes: params.createdAssetCodes.slice(0, 25),
  };

  state.procurements.set(existing.id, updated);
  state.auditLogs.unshift({
    id: `aud_pgd_done_${Date.now()}`,
    actorName: params.actorName,
    actorRole: params.actorRole,
    action: 'REALISASI_PENGADAAN_ASET',
    entityType: 'PENGADAAN',
    entityId: existing.procurementNo,
    timestamp: params.nowStr,
    summary: `Merealisasikan usulan ${existing.procurementNo} ke Master Aset (${params.createdAssetCodes.join(', ')}).`,
  });

  return { ok: true, statusCode: 200, procurement: structuredClone(updated) };
}
