import type {
  Room,
  RoomBooking,
  RoomSlotLock,
  UserRole,
  QrTicket,
} from '../types/sarpras.ts';
import {
  canApproveBorrowRole,
  canOperateHandoverRole,
  generateRandomQrToken,
  sha256Hex,
} from './borrowTransactionEngine.ts';
import {
  hasRoomSlotConflict,
  isPromptInjectionAttempt,
  parseOperatingHoursRange,
  validateBookingPayload,
  verifyQrTicketToken,
} from './validators.ts';

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function fromMinutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Generates deterministic 30-minute bucket slot IDs covering [startTime, endTime).
 * Used inside Firestore transactions and in-memory slot locking so partially
 * overlapping requests (e.g. 08:00-12:00 vs 09:00-11:00) touch common lock docs.
 */
export function expandTimeRangeToSlotKeys(
  startTime: string,
  endTime: string
): { slotCode: string; slotStart: string; slotEnd: string }[] {
  const startMin = toMinutes(startTime);
  const endMin = toMinutes(endTime);
  if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || startMin >= endMin) {
    return [];
  }
  const bucketStart = Math.floor(startMin / 30) * 30;
  const slots: { slotCode: string; slotStart: string; slotEnd: string }[] = [];
  for (let cur = bucketStart; cur < endMin; cur += 30) {
    const slotStart = fromMinutes(cur);
    const slotEnd = fromMinutes(cur + 30);
    slots.push({
      slotCode: slotStart.replace(':', ''),
      slotStart,
      slotEnd,
    });
  }
  return slots;
}

export function buildSlotLockDocId(roomId: string, date: string, slotCode: string): string {
  return `${roomId}_${date}_${slotCode}`;
}

export interface RoomAvailabilityItem {
  roomId: string;
  roomCode: string;
  roomName: string;
  building: string;
  capacity: number;
  status: Room['status'];
  operatingHours: string;
  facilities: string[];
  lockedIntervals: {
    bookingId: string;
    startTime: string;
    endTime: string;
  }[];
  isRequestedSlotAvailable?: boolean;
  conflictReason?: string;
}

export function getRoomAvailabilitySummary(
  rooms: Room[],
  slotLocks: RoomSlotLock[],
  date: string,
  checkWindow?: { startTime?: string; endTime?: string; attendeeCount?: number }
): RoomAvailabilityItem[] {
  return rooms.map((room) => {
    const activeLocks = slotLocks.filter(
      (l) => l.roomId === room.id && l.date === date && l.lockStatus === 'LOCKED'
    );
    const mergedByBooking = new Map<string, { bookingId: string; startTime: string; endTime: string }>();
    for (const lock of activeLocks) {
      if (!mergedByBooking.has(lock.bookingId)) {
        mergedByBooking.set(lock.bookingId, {
          bookingId: lock.bookingId,
          startTime: lock.startTime,
          endTime: lock.endTime,
        });
      }
    }
    const lockedIntervals = Array.from(mergedByBooking.values()).sort((a, b) =>
      a.startTime.localeCompare(b.startTime)
    );

    let isRequestedSlotAvailable: boolean | undefined;
    let conflictReason: string | undefined;

    if (checkWindow?.startTime && checkWindow?.endTime) {
      const check = validateBookingPayload({
        roomId: room.id,
        roomStatus: room.status,
        roomCapacity: room.capacity,
        operatingHours: room.operatingHours,
        date,
        startTime: checkWindow.startTime,
        endTime: checkWindow.endTime,
        purpose: 'Pengecekan ketersediaan slot',
        attendeeCount: checkWindow.attendeeCount ?? 1,
        slotLocks,
      });
      isRequestedSlotAvailable = check.ok;
      conflictReason = check.error;
    }

    return {
      roomId: room.id,
      roomCode: room.roomCode,
      roomName: room.name,
      building: room.building,
      capacity: room.capacity,
      status: room.status,
      operatingHours: room.operatingHours,
      facilities: room.facilities,
      lockedIntervals,
      isRequestedSlotAvailable,
      conflictReason,
    };
  });
}

export interface TransactionalBookingState {
  rooms: Map<string, Room>;
  bookings: Map<string, RoomBooking>;
  slotLocks: Map<string, RoomSlotLock>;
  auditLogs: { action: string; entityId: string; summary: string; actorName: string }[];
  lockChain: Promise<void>;
}

export function createTransactionalBookingState(initial: {
  rooms: Room[];
  bookings: RoomBooking[];
  slotLocks?: RoomSlotLock[];
}): TransactionalBookingState {
  const slotLockMap = new Map<string, RoomSlotLock>();
  for (const lock of initial.slotLocks ?? []) {
    if (lock.lockStatus !== 'LOCKED') continue;
    const buckets = expandTimeRangeToSlotKeys(lock.startTime, lock.endTime);
    for (const b of buckets) {
      const docId = buildSlotLockDocId(lock.roomId, lock.date, b.slotCode);
      slotLockMap.set(docId, {
        id: docId,
        roomId: lock.roomId,
        date: lock.date,
        startTime: lock.startTime,
        endTime: lock.endTime,
        bookingId: lock.bookingId,
        lockStatus: 'LOCKED',
      });
    }
  }
  return {
    rooms: new Map(initial.rooms.map((r) => [r.id, structuredClone(r)])),
    bookings: new Map(initial.bookings.map((b) => [b.id, structuredClone(b)])),
    slotLocks: slotLockMap,
    auditLogs: [],
    lockChain: Promise.resolve(),
  };
}

function runSerializedBookingTx<T>(
  state: TransactionalBookingState,
  work: () => Promise<T>
): Promise<T> {
  const result = state.lockChain.then(work, work);
  state.lockChain = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

export async function executeCreateBookingTx(
  state: TransactionalBookingState,
  input: {
    bookingId?: string;
    bookingNo: string;
    roomId: string;
    requesterUid: string;
    requesterName: string;
    requesterUnit: string;
    channelSource: RoomBooking['channelSource'];
    date: string;
    startTime: string;
    endTime: string;
    purpose: string;
    attendeeCount: number;
    requestedFacilities?: string[];
    nowStr: string;
  }
): Promise<{ ok: boolean; statusCode: number; error?: string; booking?: RoomBooking }> {
  return runSerializedBookingTx(state, async () => {
    const room = state.rooms.get(input.roomId);
    if (!room) {
      return { ok: false, statusCode: 404, error: 'Ruangan tidak ditemukan.' };
    }
    const existingLocks = Array.from(state.slotLocks.values());
    const validation = validateBookingPayload({
      roomId: room.id,
      roomStatus: room.status,
      roomCapacity: room.capacity,
      operatingHours: room.operatingHours,
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      purpose: input.purpose,
      attendeeCount: input.attendeeCount,
      slotLocks: existingLocks,
    });
    if (!validation.ok) {
      return {
        ok: false,
        statusCode: validation.error?.includes('Konflik') ? 409 : 400,
        error: validation.error,
      };
    }

    const booking: RoomBooking = {
      id: input.bookingId ?? `bkg_${Date.now()}_${state.bookings.size + 1}`,
      bookingNo: input.bookingNo,
      roomId: room.id,
      roomName: room.name,
      requesterUid: input.requesterUid,
      requesterName: input.requesterName.trim(),
      requesterUnit: input.requesterUnit.trim(),
      channelSource: input.channelSource,
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      purpose: input.purpose.trim(),
      attendeeCount: input.attendeeCount,
      requestedFacilities:
        input.requestedFacilities && input.requestedFacilities.length > 0
          ? input.requestedFacilities
          : room.facilities.slice(0, 2),
      status: 'PENDING_REVIEW',
      createdAt: input.nowStr,
    };

    state.bookings.set(booking.id, booking);
    state.auditLogs.push({
      action: 'AJUKAN_BOOKING_RUANG',
      entityId: booking.bookingNo,
      actorName: booking.requesterName,
      summary: `Mengajukan ${room.name} (${booking.date} ${booking.startTime}-${booking.endTime}).`,
    });

    return { ok: true, statusCode: 201, booking: structuredClone(booking) };
  });
}

export async function executeApproveBookingTx(
  state: TransactionalBookingState,
  input: {
    bookingId: string;
    actorName: string;
    actorRole: UserRole;
    note: string;
  }
): Promise<{ ok: boolean; statusCode: number; error?: string; booking?: RoomBooking }> {
  if (!canApproveBorrowRole(input.actorRole)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: hanya Admin SARPRAS atau Super Admin yang dapat menyetujui booking ruangan.',
    };
  }

  return runSerializedBookingTx(state, async () => {
    const booking = state.bookings.get(input.bookingId);
    if (!booking) {
      return { ok: false, statusCode: 404, error: 'Permohonan booking tidak ditemukan.' };
    }
    if (booking.status !== 'PENDING_REVIEW') {
      return { ok: false, statusCode: 409, error: `Booking sudah berstatus ${booking.status}.` };
    }
    const room = state.rooms.get(booking.roomId);
    if (!room) {
      return { ok: false, statusCode: 404, error: 'Master ruangan tidak ditemukan.' };
    }
    if (room.status !== 'TERSEDIA') {
      return {
        ok: false,
        statusCode: 409,
        error: `Ruangan ${room.name} sedang berstatus ${room.status} dan tidak dapat dikunci.`,
      };
    }
    const opRange = parseOperatingHoursRange(room.operatingHours);
    if (opRange && (booking.startTime < opRange.open || booking.endTime > opRange.close)) {
      return {
        ok: false,
        statusCode: 400,
        error: `Jadwal di luar jam operasional (${opRange.open}–${opRange.close}).`,
      };
    }
    if (booking.attendeeCount > room.capacity) {
      return {
        ok: false,
        statusCode: 400,
        error: `Jumlah peserta (${booking.attendeeCount}) melebihi kapasitas (${room.capacity}).`,
      };
    }

    const buckets = expandTimeRangeToSlotKeys(booking.startTime, booking.endTime);
    if (buckets.length === 0) {
      return { ok: false, statusCode: 400, error: 'Rentang jam booking tidak valid.' };
    }

    // Check slot lock buckets atomically
    for (const b of buckets) {
      const lockId = buildSlotLockDocId(booking.roomId, booking.date, b.slotCode);
      const existing = state.slotLocks.get(lockId);
      if (existing && existing.lockStatus === 'LOCKED' && existing.bookingId !== booking.id) {
        return {
          ok: false,
          statusCode: 409,
          error: `Konflik jadwal terdeteksi: slot ${b.slotStart}–${b.slotEnd} pada ${booking.date} sudah dikunci oleh booking lain.`,
        };
      }
    }

    const allActiveLocks = Array.from(state.slotLocks.values());
    if (
      hasRoomSlotConflict(
        allActiveLocks,
        booking.roomId,
        booking.date,
        booking.startTime,
        booking.endTime
      )
    ) {
      return {
        ok: false,
        statusCode: 409,
        error: `Konflik interval jadwal pada ${booking.roomName} (${booking.date} ${booking.startTime}-${booking.endTime}).`,
      };
    }

    // Acquire all slot lock docs atomically
    for (const b of buckets) {
      const lockId = buildSlotLockDocId(booking.roomId, booking.date, b.slotCode);
      state.slotLocks.set(lockId, {
        id: lockId,
        roomId: booking.roomId,
        date: booking.date,
        startTime: booking.startTime,
        endTime: booking.endTime,
        bookingId: booking.id,
        lockStatus: 'LOCKED',
      });
    }

    const token = generateRandomQrToken();
    const tokenHash = await sha256Hex(token);
    const ticketId = `TKT-BKG-${Math.floor(100000 + Math.random() * 900000)}`;
    const ticket: QrTicket = {
      ticketId,
      tokenPreview: token,
      tokenHash,
      requestId: booking.id,
      expiresAt: `${booking.date} 23:59`,
    };

    booking.status = 'APPROVED';
    booking.decisionBy = input.actorName;
    booking.decisionReason = input.note.trim() || 'Disetujui admin & slot dikunci.';
    booking.qrTicketId = ticketId;
    booking.qrTicket = ticket;

    state.auditLogs.push({
      action: 'SETUJUI_BOOKING_RUANG',
      entityId: booking.bookingNo,
      actorName: input.actorName,
      summary: `Menyetujui & mengunci slot ${booking.roomName} (${booking.date} ${booking.startTime}-${booking.endTime}), menerbitkan tiket ${ticketId}.`,
    });

    return { ok: true, statusCode: 200, booking: structuredClone(booking) };
  });
}

export async function executeCheckInBookingTx(
  state: TransactionalBookingState,
  input: {
    bookingId: string;
    actorName: string;
    actorRole: UserRole;
    providedToken: string;
    nowStr: string;
  }
): Promise<{ ok: boolean; statusCode: number; error?: string; booking?: RoomBooking }> {
  if (!canOperateHandoverRole(input.actorRole)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: check-in ruangan hanya boleh dicatat oleh Petugas/Admin SARPRAS.',
    };
  }

  return runSerializedBookingTx(state, async () => {
    const booking = state.bookings.get(input.bookingId);
    if (!booking) {
      return { ok: false, statusCode: 404, error: 'Booking tidak ditemukan.' };
    }
    if (booking.status !== 'APPROVED') {
      return {
        ok: false,
        statusCode: 409,
        error: `Check-in ditolak karena status booking saat ini ${booking.status}.`,
      };
    }
    const ticket = booking.qrTicket;
    const qrCheck = verifyQrTicketToken(ticket, input.providedToken, input.nowStr);
    if (!qrCheck.ok) {
      return { ok: false, statusCode: 400, error: qrCheck.error };
    }

    if (ticket) {
      ticket.usedAt = input.nowStr;
    }

    const trx = {
      id: `trx_bkg_${Date.now()}`,
      requestId: booking.id,
      handoverAt: input.nowStr,
      handoverBy: input.actorName,
      conditionBefore: 'Ruangan bersih, fasilitas lengkap, siap digunakan',
    };

    booking.status = 'CHECKED_IN';
    booking.qrTicket = ticket ? structuredClone(ticket) : booking.qrTicket;
    booking.transaction = trx;

    state.auditLogs.push({
      action: 'CHECK_IN_BOOKING_RUANG',
      entityId: booking.bookingNo,
      actorName: input.actorName,
      summary: `Verifikasi QR & mencatat check-in ${booking.roomName} (${booking.bookingNo}).`,
    });

    return { ok: true, statusCode: 200, booking: structuredClone(booking) };
  });
}

export async function executeCompleteBookingTx(
  state: TransactionalBookingState,
  input: {
    bookingId: string;
    actorName: string;
    actorRole: UserRole;
    nowStr: string;
    notes?: string;
  }
): Promise<{ ok: boolean; statusCode: number; error?: string; booking?: RoomBooking }> {
  if (!canOperateHandoverRole(input.actorRole)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: penyelesaian booking ruangan hanya boleh dicatat oleh Petugas/Admin SARPRAS.',
    };
  }

  return runSerializedBookingTx(state, async () => {
    const booking = state.bookings.get(input.bookingId);
    if (!booking) {
      return { ok: false, statusCode: 404, error: 'Booking tidak ditemukan.' };
    }
    if (booking.status !== 'CHECKED_IN' && booking.status !== 'APPROVED') {
      return {
        ok: false,
        statusCode: 409,
        error: `Penyelesaian booking tidak dapat diproses pada status ${booking.status}.`,
      };
    }

    for (const [lockId, lock] of state.slotLocks.entries()) {
      if (lock.bookingId === booking.id && lock.lockStatus === 'LOCKED') {
        state.slotLocks.set(lockId, { ...lock, lockStatus: 'RELEASED' });
      }
    }

    const trx = booking.transaction ?? {
      id: `trx_bkg_${Date.now()}`,
      requestId: booking.id,
    };
    trx.returnAt = input.nowStr;
    trx.returnBy = input.actorName;
    trx.conditionAfter = 'Ruangan rapi, fasilitas utuh, kunci dikembalikan';
    if (input.notes?.trim()) {
      trx.missingOrDamageNotes = input.notes.trim();
    }

    booking.status = 'COMPLETED';
    booking.transaction = trx;

    state.auditLogs.push({
      action: 'SELESAI_BOOKING_RUANG',
      entityId: booking.bookingNo,
      actorName: input.actorName,
      summary: `Menyelesaikan booking ${booking.bookingNo} (${booking.roomName}) & merilis slot lock.`,
    });

    return { ok: true, statusCode: 200, booking: structuredClone(booking) };
  });
}

export async function executeRescheduleBookingTx(
  state: TransactionalBookingState,
  input: {
    bookingId: string;
    actorName: string;
    actorRole: UserRole;
    roomId: string;
    date: string;
    startTime: string;
    endTime: string;
    reason: string;
  }
): Promise<{ ok: boolean; statusCode: number; error?: string; booking?: RoomBooking }> {
  if (!canApproveBorrowRole(input.actorRole)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: perubahan jadwal booking hanya boleh dilakukan Admin SARPRAS atau Super Admin.',
    };
  }
  if (!input.reason.trim() || input.reason.trim().length < 5) {
    return { ok: false, statusCode: 400, error: 'Alasan perubahan jadwal wajib diisi minimal 5 karakter.' };
  }
  if (isPromptInjectionAttempt(input.reason)) {
    return { ok: false, statusCode: 400, error: 'Alasan perubahan jadwal mengandung teks terlarang.' };
  }

  return runSerializedBookingTx(state, async () => {
    const booking = state.bookings.get(input.bookingId);
    if (!booking) {
      return { ok: false, statusCode: 404, error: 'Booking tidak ditemukan.' };
    }
    if (booking.status !== 'PENDING_REVIEW' && booking.status !== 'APPROVED') {
      return {
        ok: false,
        statusCode: 409,
        error: `Booking berstatus ${booking.status} tidak dapat diubah jadwalnya.`,
      };
    }

    const targetRoom = state.rooms.get(input.roomId);
    if (!targetRoom) {
      return { ok: false, statusCode: 404, error: 'Ruangan tujuan tidak ditemukan.' };
    }

    const otherLocks = Array.from(state.slotLocks.values()).filter(
      (l) => l.bookingId !== booking.id
    );
    const check = validateBookingPayload({
      roomId: targetRoom.id,
      roomStatus: targetRoom.status,
      roomCapacity: targetRoom.capacity,
      operatingHours: targetRoom.operatingHours,
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      purpose: booking.purpose,
      attendeeCount: booking.attendeeCount,
      slotLocks: otherLocks,
    });
    if (!check.ok) {
      return {
        ok: false,
        statusCode: check.error?.includes('Konflik') ? 409 : 400,
        error: check.error,
      };
    }

    const oldSummary = `${booking.roomName} (${booking.date} ${booking.startTime}-${booking.endTime})`;

    // If booking already held slot locks, release old locks & acquire new ones atomically
    if (booking.status === 'APPROVED') {
      for (const [lockId, lock] of state.slotLocks.entries()) {
        if (lock.bookingId === booking.id && lock.lockStatus === 'LOCKED') {
          state.slotLocks.set(lockId, { ...lock, lockStatus: 'RELEASED' });
        }
      }
      const newBuckets = expandTimeRangeToSlotKeys(input.startTime, input.endTime);
      for (const b of newBuckets) {
        const lockId = buildSlotLockDocId(targetRoom.id, input.date, b.slotCode);
        state.slotLocks.set(lockId, {
          id: lockId,
          roomId: targetRoom.id,
          date: input.date,
          startTime: input.startTime,
          endTime: input.endTime,
          bookingId: booking.id,
          lockStatus: 'LOCKED',
        });
      }
    }

    booking.roomId = targetRoom.id;
    booking.roomName = targetRoom.name;
    booking.date = input.date;
    booking.startTime = input.startTime;
    booking.endTime = input.endTime;
    booking.decisionBy = input.actorName;
    booking.decisionReason = `Jadwal diubah: ${input.reason.trim()}`;

    state.auditLogs.push({
      action: 'UBAH_JADWAL_BOOKING',
      entityId: booking.bookingNo,
      actorName: input.actorName,
      summary: `Mengubah jadwal ${booking.bookingNo} dari ${oldSummary} ke ${targetRoom.name} (${input.date} ${input.startTime}-${input.endTime}). Alasan: ${input.reason.trim()}`,
    });

    return { ok: true, statusCode: 200, booking: structuredClone(booking) };
  });
}

export async function executeCancelBookingTx(
  state: TransactionalBookingState,
  input: {
    bookingId: string;
    actorName: string;
    actorRole: UserRole;
    reason: string;
  }
): Promise<{ ok: boolean; statusCode: number; error?: string; booking?: RoomBooking }> {
  if (!canApproveBorrowRole(input.actorRole)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Akses ditolak: pembatalan booking ruangan oleh admin hanya untuk Admin SARPRAS atau Super Admin.',
    };
  }
  if (!input.reason.trim() || input.reason.trim().length < 5) {
    return { ok: false, statusCode: 400, error: 'Alasan pembatalan wajib diisi minimal 5 karakter.' };
  }

  return runSerializedBookingTx(state, async () => {
    const booking = state.bookings.get(input.bookingId);
    if (!booking) {
      return { ok: false, statusCode: 404, error: 'Booking tidak ditemukan.' };
    }
    if (booking.status !== 'PENDING_REVIEW' && booking.status !== 'APPROVED') {
      return {
        ok: false,
        statusCode: 409,
        error: `Booking berstatus ${booking.status} tidak dapat dibatalkan.`,
      };
    }

    let releasedCount = 0;
    for (const [lockId, lock] of state.slotLocks.entries()) {
      if (lock.bookingId === booking.id && lock.lockStatus === 'LOCKED') {
        state.slotLocks.set(lockId, { ...lock, lockStatus: 'RELEASED' });
        releasedCount++;
      }
    }

    booking.status = 'CANCELLED';
    booking.decisionBy = input.actorName;
    booking.decisionReason = `Dibatalkan: ${input.reason.trim()}`;

    state.auditLogs.push({
      action: 'BATALKAN_BOOKING_RUANG',
      entityId: booking.bookingNo,
      actorName: input.actorName,
      summary: `Membatalkan ${booking.bookingNo} (${booking.roomName} ${booking.date} ${booking.startTime}-${booking.endTime}) & melepas ${releasedCount} slot lock. Alasan: ${input.reason.trim()}`,
    });

    return { ok: true, statusCode: 200, booking: structuredClone(booking) };
  });
}
