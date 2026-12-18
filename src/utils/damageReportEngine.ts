import type {
  ChannelSource,
  DamageReport,
  DamageStatus,
  DamageUrgency,
  UserRole,
} from '../types/sarpras.ts';
import {
  canApproveBorrowRole,
  canOperateHandoverRole,
} from './borrowTransactionEngine.ts';
import {
  validateAttachmentMeta,
  validateDamageReportPayload,
} from './validators.ts';

export function buildDamageReportNo(sequence: number, year = 2026): string {
  return `KRS-${year}-${String(Math.max(1, sequence)).padStart(4, '0')}`;
}

export interface TransactionalDamageState {
  reports: Map<string, DamageReport>;
  auditLogs: { action: string; entityId: string; summary: string; actorName: string }[];
}

export function createTransactionalDamageState(
  initialReports: DamageReport[] = []
): TransactionalDamageState {
  return {
    reports: new Map(initialReports.map((r) => [r.id, structuredClone(r)])),
    auditLogs: [],
  };
}

export function executeCreateDamageTx(
  state: TransactionalDamageState,
  input: {
    reportId?: string;
    reportNo: string;
    assetCode?: string;
    assetOrLocation: string;
    reporterUid: string;
    reporterName: string;
    channelSource: ChannelSource;
    description: string;
    urgency: DamageUrgency;
    photoName?: string;
    photoSizeBytes?: number;
    nowStr: string;
  }
): { ok: boolean; statusCode: number; error?: string; report?: DamageReport } {
  const check = validateDamageReportPayload({
    assetOrLocation: input.assetOrLocation,
    description: input.description,
    urgency: input.urgency,
    photoName: input.photoName,
    photoSizeBytes: input.photoSizeBytes,
  });
  if (!check.ok) {
    return { ok: false, statusCode: 400, error: check.error };
  }

  const report: DamageReport = {
    id: input.reportId ?? `dmg_${Date.now()}_${state.reports.size + 1}`,
    reportNo: input.reportNo,
    ...(input.assetCode ? { assetCode: input.assetCode } : {}),
    assetOrLocation: input.assetOrLocation.trim(),
    reporterUid: input.reporterUid,
    reporterName: input.reporterName.trim() || 'Pelapor Kampus',
    channelSource: input.channelSource,
    description: input.description.trim(),
    urgency: input.urgency,
    hasPhoto: Boolean(input.photoName),
    ...(input.photoName ? { photoName: input.photoName.trim() } : {}),
    progressNotes: [],
    status: 'OPEN',
    createdAt: input.nowStr,
  };

  state.reports.set(report.id, report);
  state.auditLogs.push({
    action: 'BUAT_TIKET_KERUSAKAN',
    entityId: report.reportNo,
    actorName: report.reporterName,
    summary: `Tiket kerusakan ${report.reportNo} (${report.urgency}): ${report.assetOrLocation}`,
  });

  return { ok: true, statusCode: 201, report: structuredClone(report) };
}

export function executeAssignDamageTx(
  state: TransactionalDamageState,
  input: {
    reportId: string;
    actorName: string;
    actorRole: UserRole;
    staffUid: string;
    staffName: string;
    nowStr: string;
  }
): { ok: boolean; statusCode: number; error?: string; report?: DamageReport } {
  if (!canApproveBorrowRole(input.actorRole)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin yang dapat menugaskan petugas.',
    };
  }
  const rep = state.reports.get(input.reportId);
  if (!rep) {
    return { ok: false, statusCode: 404, error: 'Tiket kerusakan tidak ditemukan.' };
  }
  if (rep.status === 'CLOSED') {
    return { ok: false, statusCode: 409, error: 'Tiket yang sudah ditutup tidak dapat diubah.' };
  }

  rep.assignedToUid = input.staffUid;
  rep.assignedToName = input.staffName;
  if (rep.status === 'OPEN') {
    rep.status = 'ASSIGNED';
  }
  rep.progressNotes.push(`${input.nowStr} — Ditugaskan kepada ${input.staffName}.`);

  state.auditLogs.push({
    action: 'TUGASKAN_PETUGAS_KERUSAKAN',
    entityId: rep.reportNo,
    actorName: input.actorName,
    summary: `Menugaskan ${input.staffName} untuk tiket ${rep.reportNo}.`,
  });

  return { ok: true, statusCode: 200, report: structuredClone(rep) };
}

export function executeUpdateDamageProgressTx(
  state: TransactionalDamageState,
  input: {
    reportId: string;
    actorName: string;
    actorRole: UserRole;
    note: string;
    nextStatus: 'IN_PROGRESS' | 'VERIFICATION';
    repairProofName?: string;
    repairProofSizeBytes?: number;
    nowStr: string;
  }
): { ok: boolean; statusCode: number; error?: string; report?: DamageReport } {
  if (!canOperateHandoverRole(input.actorRole)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: pembaruan progres perbaikan hanya boleh dilakukan Petugas/Admin SARPRAS.',
    };
  }
  if (!input.note.trim() || input.note.trim().length < 5) {
    return { ok: false, statusCode: 400, error: 'Catatan progres perbaikan minimal 5 karakter.' };
  }
  if (input.repairProofName && typeof input.repairProofSizeBytes === 'number') {
    const fileCheck = validateAttachmentMeta(input.repairProofName, input.repairProofSizeBytes);
    if (!fileCheck.ok) {
      return { ok: false, statusCode: 400, error: fileCheck.error };
    }
  }

  const rep = state.reports.get(input.reportId);
  if (!rep) {
    return { ok: false, statusCode: 404, error: 'Tiket kerusakan tidak ditemukan.' };
  }
  if (rep.status === 'CLOSED') {
    return { ok: false, statusCode: 409, error: 'Tiket sudah ditutup dan bersifat final.' };
  }

  rep.status = input.nextStatus as DamageStatus;
  if (input.repairProofName) {
    rep.repairProofName = input.repairProofName.trim();
  }
  const proofSuffix = input.repairProofName ? ` [Bukti: ${input.repairProofName.trim()}]` : '';
  rep.progressNotes.push(`${input.nowStr} — ${input.actorName}: ${input.note.trim()}${proofSuffix}`);

  state.auditLogs.push({
    action: 'PROGRES_KERUSAKAN',
    entityId: rep.reportNo,
    actorName: input.actorName,
    summary: `Status ${input.nextStatus}: ${input.note.trim()}${proofSuffix}`,
  });

  return { ok: true, statusCode: 200, report: structuredClone(rep) };
}

export function executeVerifyCloseDamageTx(
  state: TransactionalDamageState,
  input: {
    reportId: string;
    actorName: string;
    actorRole: UserRole;
    decision: 'CLOSE' | 'REWORK';
    note: string;
    nowStr: string;
  }
): { ok: boolean; statusCode: number; error?: string; report?: DamageReport } {
  if (!canApproveBorrowRole(input.actorRole)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: verifikasi dan penutupan tiket hanya boleh dilakukan Admin SARPRAS atau Super Admin.',
    };
  }
  const rep = state.reports.get(input.reportId);
  if (!rep) {
    return { ok: false, statusCode: 404, error: 'Tiket kerusakan tidak ditemukan.' };
  }
  if (rep.status === 'CLOSED') {
    return { ok: false, statusCode: 409, error: 'Tiket sudah ditutup sebelumnya.' };
  }
  if (rep.status !== 'VERIFICATION') {
    return {
      ok: false,
      statusCode: 409,
      error: `Tiket harus berstatus VERIFICATION terlebih dahulu sebelum diverifikasi/ditutup (saat ini ${rep.status}).`,
    };
  }

  const cleanNote = input.note.trim() || (input.decision === 'CLOSE' ? 'Perbaikan terverifikasi selesai.' : 'Perlu perbaikan ulang.');
  if (input.decision === 'CLOSE') {
    rep.status = 'CLOSED';
    rep.closedAt = input.nowStr;
  } else {
    rep.status = 'IN_PROGRESS';
  }
  rep.progressNotes.push(`${input.nowStr} — ${input.actorName}: ${cleanNote}`);

  state.auditLogs.push({
    action: input.decision === 'CLOSE' ? 'TUTUP_TIKET_KERUSAKAN' : 'REVISI_PERBAIKAN_KERUSAKAN',
    entityId: rep.reportNo,
    actorName: input.actorName,
    summary: `${input.decision === 'CLOSE' ? 'Menutup' : 'Mengembalikan untuk perbaikan ulang'} ${rep.reportNo}: ${cleanNote}`,
  });

  return { ok: true, statusCode: 200, report: structuredClone(rep) };
}
