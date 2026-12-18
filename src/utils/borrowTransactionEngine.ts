import type {
  Asset,
  BorrowRequest,
  BorrowTransaction,
  QrTicket,
  UserRole,
} from '../types/sarpras.ts';
import { verifyQrTicketToken } from './validators.ts';

const ROMAN_MONTHS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

export function formatRomanMonth(month1Based: number): string {
  return ROMAN_MONTHS[month1Based - 1] || 'XII';
}

export function buildOfficialBorrowLetterNo(sequenceNumber: number, date = new Date()): string {
  const padded = String(Math.max(1, sequenceNumber)).padStart(3, '0');
  const romanMonth = formatRomanMonth(date.getMonth() + 1);
  const year = date.getFullYear();
  return `${padded}/SARPRAS-UNIKHAMS/PINJ/${romanMonth}/${year}`;
}

export function generateRandomQrToken(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let suffix = '';
  for (let i = 0; i < bytes.length; i++) {
    suffix += chars[bytes[i] % chars.length];
  }
  return `SARPRAS-TK-${suffix}`;
}

export async function sha256Hex(value: string): Promise<string> {
  const encoded = new TextEncoder().encode(value.trim());
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `sha256:${hex}`;
}

export function computeQrMatrix(payload: string): boolean[][] {
  const size = 21;
  const grid: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const drawFinder = (r0: number, c0: number) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const border = r === 0 || r === 6 || c === 0 || c === 6;
        const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        grid[r0 + r][c0 + c] = border || center;
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  let seed = 0;
  for (let i = 0; i < payload.length; i++) {
    seed = (seed * 31 + payload.charCodeAt(i)) >>> 0;
  }
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const inTopLeft = r < 8 && c < 8;
      const inTopRight = r < 8 && c >= size - 8;
      const inBottomLeft = r >= size - 8 && c < 8;
      if (inTopLeft || inTopRight || inBottomLeft) continue;
      seed = (seed * 1664525 + 1013904223) >>> 0;
      grid[r][c] = (seed & 1) === 1;
    }
  }
  return grid;
}

export function canApproveBorrowRole(role: UserRole): boolean {
  return role === 'ADMIN_SARPRAS' || role === 'SUPER_ADMIN';
}

export function canOperateHandoverRole(role: UserRole): boolean {
  return role === 'PETUGAS_SARPRAS' || role === 'ADMIN_SARPRAS' || role === 'SUPER_ADMIN';
}

export interface TransactionalBorrowState {
  assets: Map<string, Asset>;
  requests: Map<string, BorrowRequest>;
  tickets: Map<string, QrTicket>;
  transactions: Map<string, BorrowTransaction>;
  auditLogs: { action: string; entityId: string; summary: string; actorName: string }[];
  lockChain: Promise<void>;
}

export function createTransactionalBorrowState(initial: {
  assets: Asset[];
  requests: BorrowRequest[];
  tickets?: QrTicket[];
  transactions?: BorrowTransaction[];
}): TransactionalBorrowState {
  return {
    assets: new Map(initial.assets.map((a) => [a.id, structuredClone(a)])),
    requests: new Map(initial.requests.map((r) => [r.id, structuredClone(r)])),
    tickets: new Map((initial.tickets ?? []).map((t) => [t.ticketId, structuredClone(t)])),
    transactions: new Map((initial.transactions ?? []).map((tx) => [tx.id, structuredClone(tx)])),
    auditLogs: [],
    lockChain: Promise.resolve(),
  };
}

function runSerializedTx<T>(
  state: TransactionalBorrowState,
  work: () => Promise<T>
): Promise<T> {
  const result = state.lockChain.then(work, work);
  state.lockChain = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

export async function executeApproveBorrowTx(
  state: TransactionalBorrowState,
  input: {
    requestId: string;
    actorName: string;
    actorRole: UserRole;
    note: string;
    nowStr: string;
    letterSequence?: number;
  }
): Promise<{ ok: boolean; error?: string; statusCode: number; request?: BorrowRequest; ticket?: QrTicket }> {
  if (!canApproveBorrowRole(input.actorRole)) {
    return { ok: false, statusCode: 403, error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin yang dapat menyetujui peminjaman.' };
  }

  return runSerializedTx(state, async () => {
    const req = state.requests.get(input.requestId);
    if (!req) {
      return { ok: false, statusCode: 404, error: 'Permohonan peminjaman tidak ditemukan.' };
    }
    if (req.status !== 'PENDING_REVIEW') {
      return { ok: false, statusCode: 409, error: 'Permohonan ini sudah diproses sebelumnya.' };
    }

    if (!Array.isArray(req.items) || req.items.length === 0) {
      return { ok: false, statusCode: 400, error: 'Daftar barang pinjaman kosong.' };
    }

    // Aggregate requested quantities per assetId & reject non-positive/fractional qty
    const qtyByAssetId = new Map<string, { assetName: string; qty: number }>();
    for (const line of req.items) {
      if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > 1000) {
        return {
          ok: false,
          statusCode: 400,
          error: `Jumlah pinjaman "${line.assetName}" tidak valid (harus bilangan bulat positif).`,
        };
      }
      const prev = qtyByAssetId.get(line.assetId);
      qtyByAssetId.set(line.assetId, {
        assetName: line.assetName,
        qty: (prev?.qty ?? 0) + line.qty,
      });
    }

    // Check all aggregated items against current latest stock inside atomic transaction
    const updates: { asset: Asset; nextAvailable: number }[] = [];
    for (const [assetId, aggregated] of qtyByAssetId.entries()) {
      const asset = state.assets.get(assetId);
      if (!asset) {
        return { ok: false, statusCode: 404, error: `Aset ${aggregated.assetName} tidak ditemukan.` };
      }
      if (asset.availableQty < aggregated.qty) {
        return {
          ok: false,
          statusCode: 409,
          error: `Stok "${aggregated.assetName}" tidak mencukupi (tersedia ${asset.availableQty}, diminta ${aggregated.qty}).`,
        };
      }
      updates.push({ asset, nextAvailable: asset.availableQty - aggregated.qty });
    }

    // Commit stock reservation atomically
    for (const item of updates) {
      item.asset.availableQty = item.nextAvailable;
      item.asset.status = item.nextAvailable === 0 ? 'TIDAK_TERSEDIA' : 'DIPINJAM_SEBAGIAN';
    }

    const token = generateRandomQrToken();
    const tokenHash = await sha256Hex(token);
    const ticketId = `TKT-${Math.floor(100000 + Math.random() * 900000)}`;
    const letterNo = buildOfficialBorrowLetterNo(
      input.letterSequence ?? state.requests.size + 50
    );

    const ticket: QrTicket = {
      ticketId,
      tokenPreview: token,
      tokenHash,
      requestId: req.id,
      expiresAt: req.dueAt,
    };
    state.tickets.set(ticketId, ticket);

    req.status = 'APPROVED';
    req.letterNo = letterNo;
    req.decisionBy = input.actorName;
    req.decisionAt = input.nowStr;
    req.decisionReason = input.note;
    req.qrTicketId = ticketId;
    req.qrTicket = ticket;

    state.auditLogs.push({
      action: 'SETUJUI_PEMINJAMAN',
      entityId: req.requestNo,
      actorName: input.actorName,
      summary: `Menyetujui ${req.requestNo}, mereservasi stok atomik, surat ${letterNo} & tiket ${ticketId}.`,
    });

    return { ok: true, statusCode: 200, request: structuredClone(req), ticket: structuredClone(ticket) };
  });
}

export async function executeHandoverBorrowTx(
  state: TransactionalBorrowState,
  input: {
    requestId: string;
    actorName: string;
    actorRole: UserRole;
    providedToken: string;
    conditionBefore: string;
    nowStr: string;
  }
): Promise<{ ok: boolean; error?: string; statusCode: number; request?: BorrowRequest }> {
  if (!canOperateHandoverRole(input.actorRole)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: serah terima barang hanya boleh dicatat oleh Petugas/Admin SARPRAS yang login.',
    };
  }

  return runSerializedTx(state, async () => {
    const req = state.requests.get(input.requestId);
    if (!req) {
      return { ok: false, statusCode: 404, error: 'Permohonan tidak ditemukan.' };
    }
    if (req.status !== 'APPROVED') {
      return {
        ok: false,
        statusCode: 409,
        error: `Serah terima ditolak karena status permohonan saat ini ${req.status}.`,
      };
    }
    const ticketId = req.qrTicketId ?? req.qrTicket?.ticketId;
    const ticket = ticketId ? state.tickets.get(ticketId) ?? req.qrTicket : undefined;
    const qrCheck = verifyQrTicketToken(ticket, input.providedToken, input.nowStr, 'HANDED_OVER');
    if (!qrCheck.ok) {
      return { ok: false, statusCode: 400, error: qrCheck.error };
    }

    if (ticket) {
      ticket.handoverUsedAt = input.nowStr;
      state.tickets.set(ticket.ticketId, ticket);
    }

    const trx: BorrowTransaction = {
      id: `trx_${Date.now()}_${state.transactions.size + 1}`,
      requestId: req.id,
      handoverAt: input.nowStr,
      handoverBy: input.actorName,
      conditionBefore: input.conditionBefore.trim(),
    };
    state.transactions.set(trx.id, trx);
    req.status = 'HANDED_OVER';
    req.qrTicket = ticket ? structuredClone(ticket) : req.qrTicket;
    req.transaction = trx;

    state.auditLogs.push({
      action: 'SERAH_TERIMA_ASET',
      entityId: req.requestNo,
      actorName: input.actorName,
      summary: `Verifikasi QR ${ticket?.ticketId ?? ''} & mencatat serah terima. Kondisi: ${input.conditionBefore.trim()}`,
    });

    return { ok: true, statusCode: 200, request: structuredClone(req) };
  });
}

export async function executeReturnBorrowTx(
  state: TransactionalBorrowState,
  input: {
    requestId: string;
    actorName: string;
    actorRole: UserRole;
    providedToken?: string;
    conditionAfter: string;
    notes: string;
    nowStr: string;
  }
): Promise<{ ok: boolean; error?: string; statusCode: number; request?: BorrowRequest }> {
  if (!canOperateHandoverRole(input.actorRole)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: pengembalian barang hanya boleh dicatat oleh Petugas/Admin SARPRAS.',
    };
  }

  return runSerializedTx(state, async () => {
    const req = state.requests.get(input.requestId);
    if (!req) {
      return { ok: false, statusCode: 404, error: 'Permohonan tidak ditemukan.' };
    }
    if (req.status !== 'HANDED_OVER' && req.status !== 'OVERDUE') {
      return {
        ok: false,
        statusCode: 409,
        error: `Pengembalian tidak dapat diproses pada status ${req.status}.`,
      };
    }

    const ticketId = req.qrTicketId ?? req.qrTicket?.ticketId;
    const ticket = ticketId ? state.tickets.get(ticketId) ?? req.qrTicket : undefined;
    if (input.providedToken && input.providedToken.trim()) {
      const qrCheck = verifyQrTicketToken(ticket ?? req.qrTicket, input.providedToken.trim(), input.nowStr, 'RETURN');
      if (!qrCheck.ok) {
        return { ok: false, statusCode: 400, error: qrCheck.error };
      }
    }

    if (ticket) {
      ticket.returnUsedAt = input.nowStr;
      ticket.usedAt = input.nowStr;
      state.tickets.set(ticket.ticketId, ticket);
      req.qrTicket = structuredClone(ticket);
    } else if (req.qrTicket) {
      req.qrTicket.returnUsedAt = input.nowStr;
      req.qrTicket.usedAt = input.nowStr;
    }

    const restoreByAssetId = new Map<string, number>();
    for (const line of req.items) {
      if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > 1000) {
        return {
          ok: false,
          statusCode: 400,
          error: `Jumlah pengembalian "${line.assetName}" tidak valid.`,
        };
      }
      restoreByAssetId.set(line.assetId, (restoreByAssetId.get(line.assetId) ?? 0) + line.qty);
    }

    for (const [assetId, restoreQty] of restoreByAssetId.entries()) {
      const asset = state.assets.get(assetId);
      if (!asset) continue;
      const restored = Math.min(asset.totalQty, asset.availableQty + restoreQty);
      asset.availableQty = restored;
      asset.status = restored === asset.totalQty ? 'TERSEDIA' : 'DIPINJAM_SEBAGIAN';
      asset.history.unshift({
        id: `his_${Date.now()}`,
        date: input.nowStr,
        type: 'PENGEMBALIAN',
        summary: `Dikembalikan ${restoreQty} unit (${req.requestNo}). Kondisi: ${input.conditionAfter}${input.notes ? ` · Catatan: ${input.notes}` : ''}`,
        actorName: input.actorName,
      });
    }

    const trx = req.transaction ?? {
      id: `trx_${Date.now()}`,
      requestId: req.id,
    };
    trx.returnAt = input.nowStr;
    trx.returnBy = input.actorName;
    trx.conditionAfter = input.conditionAfter.trim();
    if (input.notes.trim()) {
      trx.missingOrDamageNotes = input.notes.trim();
    }
    state.transactions.set(trx.id, trx);
    req.transaction = trx;
    req.status = 'RETURNED';

    state.auditLogs.push({
      action: 'PENGEMBALIAN_ASET',
      entityId: req.requestNo,
      actorName: input.actorName,
      summary: `Mencatat pengembalian ${req.requestNo} (${input.conditionAfter}) dan memulihkan stok tersedia.`,
    });

    return { ok: true, statusCode: 200, request: structuredClone(req) };
  });
}

export async function executeRevokeQrTx(
  state: TransactionalBorrowState,
  input: {
    requestId: string;
    actorName: string;
    actorRole: UserRole;
    reason: string;
    nowStr: string;
  }
): Promise<{ ok: boolean; error?: string; statusCode: number; ticket?: QrTicket }> {
  if (!canApproveBorrowRole(input.actorRole)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin yang berwenang mencabut tiket QR.',
    };
  }

  return runSerializedTx(state, async () => {
    const req = state.requests.get(input.requestId);
    if (!req) {
      return { ok: false, statusCode: 404, error: 'Permohonan tidak ditemukan.' };
    }
    const ticketId = req.qrTicketId ?? req.qrTicket?.ticketId;
    const ticket = ticketId ? state.tickets.get(ticketId) ?? req.qrTicket : undefined;
    if (!ticket) {
      return { ok: false, statusCode: 404, error: 'Tiket QR tidak ditemukan.' };
    }
    if (ticket.usedAt) {
      return { ok: false, statusCode: 409, error: 'Tiket QR sudah digunakan saat serah terima dan tidak dapat dicabut.' };
    }
    if (ticket.revokedAt) {
      return { ok: false, statusCode: 409, error: 'Tiket QR sudah dicabut sebelumnya.' };
    }

    ticket.revokedAt = input.nowStr;
    state.tickets.set(ticket.ticketId, ticket);
    req.qrTicket = structuredClone(ticket);

    state.auditLogs.push({
      action: 'CABUT_TIKET_QR',
      entityId: req.requestNo,
      actorName: input.actorName,
      summary: `Mencabut tiket QR ${ticket.ticketId} untuk ${req.requestNo}: ${input.reason}`,
    });

    return { ok: true, statusCode: 200, ticket: structuredClone(ticket) };
  });
}
