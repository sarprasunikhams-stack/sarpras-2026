import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTransactionalBookingState,
  executeApproveBookingTx,
  executeCheckInBookingTx,
  executeCompleteBookingTx,
} from '../src/utils/roomBookingEngine';
import { Room, RoomBooking } from '../src/types/sarpras';

test('Room Booking QR Lifecycle State Transactions', async (t) => {
  const room: Room = {
    id: 'room_test_1',
    roomCode: 'AUD-01',
    name: 'Auditorium Testing',
    building: 'Gedung Rektorat',
    capacity: 200,
    operatingHours: '07:00 - 17:00',
    facilities: ['Proyektor', 'AC'],
    status: 'TERSEDIA',
  };

  const booking: RoomBooking = {
    id: 'bkg_test_1',
    bookingNo: 'BKG-202612-9999',
    roomId: room.id,
    roomName: room.name,
    requesterUid: 'usr_1',
    requesterName: 'Budi Santoso',
    requesterUnit: 'HIMATIF',
    date: '2026-12-28',
    startTime: '09:00',
    endTime: '11:00',
    purpose: 'Seminar Teknologi Kampus',
    attendeeCount: 100,
    requestedFacilities: ['Proyektor'],
    status: 'PENDING_REVIEW',
    channelSource: 'DASHBOARD_FALLBACK' as const,
    createdAt: '2026-12-15 10:00',
  };

  const state = createTransactionalBookingState({
    rooms: [room],
    bookings: [booking],
    slotLocks: [],
  });

  // Approve
  const approveRes = await executeApproveBookingTx(state, {
    bookingId: booking.id,
    actorName: 'Admin SARPRAS',
    actorRole: 'ADMIN_SARPRAS',
    note: 'Disetujui untuk kegiatan mahasiswa.',
  });
  assert.equal(approveRes.ok, true);
  assert.ok(approveRes.booking?.qrTicket);
  assert.equal(approveRes.booking.status, 'APPROVED');

  const ticket = approveRes.booking.qrTicket!;
  assert.ok(ticket.tokenPreview.startsWith('SARPRAS-TK-'));

  // Negative Check-in with invalid token
  const badCheckIn = await executeCheckInBookingTx(state, {
    bookingId: booking.id,
    actorName: 'Petugas Lapangan',
    actorRole: 'PETUGAS_SARPRAS',
    providedToken: 'SARPRAS-TK-INVALID',
    nowStr: '2026-12-28 08:30',
  });
  assert.equal(badCheckIn.ok, false);

  // Valid Check-in
  const goodCheckIn = await executeCheckInBookingTx(state, {
    bookingId: booking.id,
    actorName: 'Petugas Lapangan',
    actorRole: 'PETUGAS_SARPRAS',
    providedToken: ticket.tokenPreview,
    nowStr: '2026-12-28 08:45',
  });
  assert.equal(goodCheckIn.ok, true);
  assert.equal(goodCheckIn.booking?.status, 'CHECKED_IN');
  assert.equal(goodCheckIn.booking?.transaction?.handoverBy, 'Petugas Lapangan');

  // Complete
  const completeRes = await executeCompleteBookingTx(state, {
    bookingId: booking.id,
    actorName: 'Petugas Lapangan',
    actorRole: 'PETUGAS_SARPRAS',
    nowStr: '2026-12-28 11:15',
    notes: 'Selesai tepat waktu',
  });
  assert.equal(completeRes.ok, true);
  assert.equal(completeRes.booking?.status, 'COMPLETED');
  assert.equal(completeRes.booking?.transaction?.returnBy, 'Petugas Lapangan');

  // Verify slot locks released
  const activeLocks = Array.from(state.slotLocks.values()).filter(
    (l) => l.bookingId === booking.id && l.lockStatus === 'LOCKED'
  );
  assert.equal(activeLocks.length, 0, 'Slot locks must be released after completion');
});
