import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  Building2,
  CalendarClock,
  CalendarPlus,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Image as ImageIcon,
  Lock,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Search,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { DashboardRole, Room, RoomBooking, RoomSlotLock, RoomStatus } from '../types/sarpras';
import { getRoomAvailabilitySummary } from '../utils/roomBookingEngine';
import {
  normalizeRoomPhotoUrl,
  validateBookingPayload,
  validateRoomPayload,
  validateRoomPhotoUrl,
} from '../utils/validators';
import { BookingStatusText, channelLabel } from './StatusText';
import { RealQrImageCode, RealQrScannerModal } from './RealQrScanner';
import { downloadOfficialRoomBookingPdf, downloadQrTicketCardImage } from '../utils/borrowPdfGenerator';
import { CAMPUS_IDENTITY } from '../config/campusIdentity';

interface RoomsViewProps {
  rooms: Room[];
  bookings: RoomBooking[];
  slotLocks: RoomSlotLock[];
  activeRole: DashboardRole;
  defaultRequesterName?: string;
  defaultRequesterUnit?: string;
  onApproveBooking: (bookingId: string, note: string) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onRejectBooking: (bookingId: string, reason: string) => Promise<void> | void;
  onRescheduleBooking: (
    bookingId: string,
    payload: { roomId: string; date: string; startTime: string; endTime: string; reason: string }
  ) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onCancelBooking: (
    bookingId: string,
    reason: string
  ) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onCheckInBooking?: (
    bookingId: string,
    qrCodeInput: string,
    conditionBefore?: string
  ) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onCompleteBooking?: (
    bookingId: string,
    qrCodeInput?: string,
    conditionAfter?: string,
    notes?: string
  ) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onCreateBooking: (payload: {
    roomId: string;
    requesterName: string;
    requesterUnit: string;
    date: string;
    startTime: string;
    endTime: string;
    purpose: string;
    attendeeCount: number;
    requestedFacilities?: string[];
  }) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onUpdateBooking?: (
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
  ) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onDeleteBooking?: (bookingId: string) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onAddRoom: (room: Omit<Room, 'id'>) => Promise<{ ok: boolean; message: string }>;
  onUpdateRoom?: (roomId: string, updates: Omit<Room, 'id'>) => Promise<{ ok: boolean; message: string }>;
  onDeleteRoom?: (roomId: string) => Promise<{ ok: boolean; message: string }>;
  onUpdateRoomStatus: (roomId: string, nextStatus: RoomStatus) => Promise<void>;
}

const TIME_PRESETS: { label: string; start: string; end: string }[] = [
  { label: '08:00 – 10:00', start: '08:00', end: '10:00' },
  { label: '10:00 – 12:00', start: '10:00', end: '12:00' },
  { label: '13:00 – 15:00', start: '13:00', end: '15:00' },
  { label: '15:00 – 17:00', start: '15:00', end: '17:00' },
];

function getDateOffsetStr(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const ALLOWED_ROOM_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

async function readAndCompressRoomImageFile(file: File): Promise<string> {
  if (!ALLOWED_ROOM_IMAGE_MIME_TYPES.has(file.type.toLowerCase())) {
    throw new Error('Format file harus berupa JPG, PNG, WEBP, atau GIF.');
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('Ukuran file gambar maksimal 8 MB sebelum kompresi.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal membaca file gambar.'));
      }
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });

  if (file.type.toLowerCase() === 'image/gif') {
    const check = validateRoomPhotoUrl(rawDataUrl);
    if (!check.ok) throw new Error(check.error);
    return rawDataUrl;
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gambar tidak dapat dimuat.'));
      el.src = rawDataUrl;
    });

    const maxW = 1200;
    const maxH = 800;
    const ratio = Math.min(1, maxW / Math.max(1, img.width), maxH / Math.max(1, img.height));
    const targetW = Math.max(1, Math.round(img.width * ratio));
    const targetH = Math.max(1, Math.round(img.height * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      const check = validateRoomPhotoUrl(rawDataUrl);
      if (!check.ok) throw new Error(check.error);
      return rawDataUrl;
    }

    ctx.drawImage(img, 0, 0, targetW, targetH);
    const preferredMime = file.type.toLowerCase() === 'image/png' ? 'image/webp' : 'image/jpeg';
    let compressed = canvas.toDataURL(preferredMime, 0.84);
    if (!compressed.startsWith(`data:${preferredMime}`)) {
      compressed = canvas.toDataURL('image/jpeg', 0.84);
    }

    const check = validateRoomPhotoUrl(compressed);
    if (!check.ok) {
      throw new Error(check.error);
    }
    return compressed;
  } catch (err) {
    const check = validateRoomPhotoUrl(rawDataUrl);
    if (check.ok) return rawDataUrl;
    throw err instanceof Error ? err : new Error('Gagal memproses gambar ruangan.');
  }
}

interface RoomPhotoEditorFieldProps {
  value: string;
  onChange: (nextUrl: string) => void;
  onError: (msg: string | null) => void;
  roomNamePreview?: string;
}

function RoomPhotoEditorField({
  value,
  onChange,
  onError,
  roomNamePreview,
}: RoomPhotoEditorFieldProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [processing, setProcessing] = useState(false);
  const trimmed = value.trim();

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProcessing(true);
    onError(null);
    try {
      const compressedDataUrl = await readAndCompressRoomImageFile(file);
      setPreviewFailed(false);
      onChange(compressedDataUrl);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal memproses foto ruangan.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-xs font-medium text-emerald-100/85">
          Gambar Ruangan (Opsional)
        </label>
        {trimmed && (
          <button
            type="button"
            onClick={() => {
              setPreviewFailed(false);
              onError(null);
              onChange('');
            }}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-300 hover:text-rose-200"
          >
            <Trash2 className="w-3 h-3" />
            Hapus Gambar
          </button>
        )}
      </div>

      <div className="relative h-36 w-full rounded-lg overflow-hidden border border-emerald-500/20 bg-emerald-950/50 flex items-center justify-center">
        {trimmed && !previewFailed ? (
          <img
            key={trimmed}
            src={trimmed}
            alt={roomNamePreview ? `Foto ${roomNamePreview}` : 'Pratinjau foto ruangan'}
            referrerPolicy="no-referrer"
            onError={() => setPreviewFailed(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="text-center px-4 space-y-1">
            <ImageIcon className="w-7 h-7 mx-auto text-amber-300/70" />
            <div className="text-xs font-medium text-slate-200">
              {previewFailed ? 'Pratinjau gambar tidak dapat dimuat' : 'Belum ada gambar ruangan'}
            </div>
            <div className="text-[11px] text-slate-400">
              Unggah foto JPG/PNG/WEBP atau masukkan URL gambar di bawah.
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          onChange={handleFileChange}
          className="hidden"
        />
        <button
          type="button"
          disabled={processing}
          onClick={() => fileInputRef.current?.click()}
          className="btn-glass-gold inline-flex items-center justify-center gap-1.5 px-3 h-9 text-xs font-medium rounded-lg shrink-0 disabled:opacity-50"
        >
          <Upload className="w-3.5 h-3.5" />
          {processing ? 'Memproses...' : trimmed ? 'Ganti Foto' : 'Unggah Foto'}
        </button>
        <input
          type="text"
          aria-label="URL gambar ruangan"
          value={value}
          onChange={(e) => {
            setPreviewFailed(false);
            onError(null);
            onChange(e.target.value);
          }}
          placeholder="Atau tempel URL gambar (https://... / /assets/...)"
          className="glass-input flex-1 h-9 px-3 rounded-lg text-xs"
        />
      </div>
    </div>
  );
}

export function RoomsView({
  rooms,
  bookings,
  slotLocks,
  activeRole,
  defaultRequesterName = '',
  defaultRequesterUnit = '',
  onApproveBooking,
  onRejectBooking,
  onRescheduleBooking,
  onCancelBooking,
  onCheckInBooking,
  onCompleteBooking,
  onCreateBooking,
  onUpdateBooking,
  onDeleteBooking,
  onAddRoom,
  onUpdateRoom,
  onDeleteRoom,
  onUpdateRoomStatus,
}: RoomsViewProps) {
  const todayStr = useMemo(() => getDateOffsetStr(0), []);
  const tomorrowStr = useMemo(() => getDateOffsetStr(1), []);

  const [activeTab, setActiveTab] = useState<'rooms' | 'bookings'>('rooms');
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [roomSearch, setRoomSearch] = useState('');
  const [bookingSearch, setBookingSearch] = useState('');
  const [bookingFilter, setBookingFilter] = useState<'SEMUA' | 'PENDING_REVIEW' | 'APPROVED' | 'CHECKED_IN' | 'COMPLETED' | 'CLOSED'>('SEMUA');

  const [showBookingModal, setShowBookingModal] = useState(false);
  const [showAddRoomModal, setShowAddRoomModal] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Check-In & Complete Room Booking state
  const [checkInTarget, setCheckInTarget] = useState<RoomBooking | null>(null);
  const [checkInQrInput, setCheckInQrInput] = useState('');
  const [checkInCondition, setCheckInCondition] = useState('');
  const [showCheckInScanner, setShowCheckInScanner] = useState(false);

  const [completeTarget, setCompleteTarget] = useState<RoomBooking | null>(null);
  const [completeQrInput, setCompleteQrInput] = useState('');
  const [completeCondition, setCompleteCondition] = useState('');
  const [completeNotes, setCompleteNotes] = useState('');
  const [showCompleteScanner, setShowCompleteScanner] = useState(false);

  // Letter & QR Modal state
  const [letterModalBooking, setLetterModalBooking] = useState<RoomBooking | null>(null);

  // Reject / Cancel / Reschedule modal states
  const [rejectTargetId, setRejectTargetId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const [cancelTarget, setCancelTarget] = useState<RoomBooking | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const [rescheduleTarget, setRescheduleTarget] = useState<RoomBooking | null>(null);
  const [rescheduleRoomId, setRescheduleRoomId] = useState('');
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleStart, setRescheduleStart] = useState('');
  const [rescheduleEnd, setRescheduleEnd] = useState('');
  const [rescheduleReason, setRescheduleReason] = useState('');

  // Edit & Delete Room state
  const [editRoomTarget, setEditRoomTarget] = useState<Room | null>(null);
  const [erCode, setErCode] = useState('');
  const [erName, setErName] = useState('');
  const [erBuilding, setErBuilding] = useState('');
  const [erCapacity, setErCapacity] = useState(40);
  const [erHours, setErHours] = useState('07:00 - 17:00');
  const [erFacilities, setErFacilities] = useState('');
  const [erStatus, setErStatus] = useState<RoomStatus>('TERSEDIA');
  const [erPhotoUrl, setErPhotoUrl] = useState('');
  const [deleteRoomTarget, setDeleteRoomTarget] = useState<Room | null>(null);

  // Edit & Delete Booking state
  const [editBookingTarget, setEditBookingTarget] = useState<RoomBooking | null>(null);
  const [ebRoomId, setEbRoomId] = useState('');
  const [ebRequesterName, setEbRequesterName] = useState('');
  const [ebRequesterUnit, setEbRequesterUnit] = useState('');
  const [ebDate, setEbDate] = useState('');
  const [ebStart, setEbStart] = useState('');
  const [ebEnd, setEbEnd] = useState('');
  const [ebPurpose, setEbPurpose] = useState('');
  const [ebAttendeeCount, setEbAttendeeCount] = useState(1);
  const [ebFacilities, setEbFacilities] = useState<string[]>([]);
  const [deleteBookingTarget, setDeleteBookingTarget] = useState<RoomBooking | null>(null);

  // Booking form state
  const [roomId, setRoomId] = useState(rooms[0]?.id ?? '');
  const [requesterName, setRequesterName] = useState(defaultRequesterName);
  const [requesterUnit, setRequesterUnit] = useState(defaultRequesterUnit);
  const [date, setDate] = useState(todayStr);
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('10:00');
  const [purpose, setPurpose] = useState('');
  const [attendeeCount, setAttendeeCount] = useState(25);
  const [selectedFacilities, setSelectedFacilities] = useState<string[]>([]);

  // Master Room form state
  const [newRoomCode, setNewRoomCode] = useState('');
  const [newRoomName, setNewRoomName] = useState('');
  const [newBuilding, setNewBuilding] = useState('');
  const [newCapacity, setNewCapacity] = useState(40);
  const [newHours, setNewHours] = useState('07:00 - 17:00');
  const [newFacilities, setNewFacilities] = useState('Proyektor, AC, Papan Tulis');
  const [newRoomStatus, setNewRoomStatus] = useState<RoomStatus>('TERSEDIA');
  const [newRoomPhotoUrl, setNewRoomPhotoUrl] = useState('');

  const canDecide = activeRole === 'ADMIN_SARPRAS' || activeRole === 'SUPER_ADMIN';
  const pendingCount = useMemo(
    () => bookings.filter((b) => b.status === 'PENDING_REVIEW').length,
    [bookings]
  );

  const availabilityByRoom = useMemo(
    () => getRoomAvailabilitySummary(rooms, slotLocks, selectedDate),
    [rooms, slotLocks, selectedDate]
  );

  const modalAvailabilityByRoom = useMemo(
    () => getRoomAvailabilitySummary(rooms, slotLocks, date),
    [rooms, slotLocks, date]
  );

  const filteredRooms = useMemo(() => {
    const q = roomSearch.trim().toLowerCase();
    if (!q) return rooms;
    return rooms.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.building.toLowerCase().includes(q) ||
        r.roomCode.toLowerCase().includes(q) ||
        r.facilities.some((f) => f.toLowerCase().includes(q))
    );
  }, [rooms, roomSearch]);

  const filteredBookings = useMemo(() => {
    const q = bookingSearch.trim().toLowerCase();
    return bookings.filter((b) => {
      const matchStatus =
        bookingFilter === 'SEMUA'
          ? true
          : bookingFilter === 'CLOSED'
          ? b.status === 'REJECTED' || b.status === 'CANCELLED'
          : b.status === bookingFilter;
      const matchQuery =
        !q ||
        b.bookingNo.toLowerCase().includes(q) ||
        b.roomName.toLowerCase().includes(q) ||
        b.purpose.toLowerCase().includes(q) ||
        b.requesterName.toLowerCase().includes(q) ||
        b.requesterUnit.toLowerCase().includes(q);
      return matchStatus && matchQuery;
    });
  }, [bookings, bookingFilter, bookingSearch]);

  const selectedBookingRoom = rooms.find((r) => r.id === (roomId || rooms[0]?.id));
  const selectedRoomLockedOnModalDate = useMemo(
    () => modalAvailabilityByRoom.find((a) => a.roomId === selectedBookingRoom?.id)?.lockedIntervals ?? [],
    [modalAvailabilityByRoom, selectedBookingRoom]
  );

  const liveSlotCheck = useMemo(() => {
    if (!selectedBookingRoom) return { ok: false, error: 'Pilih ruangan terlebih dahulu.' };
    return validateBookingPayload({
      roomId: selectedBookingRoom.id,
      roomStatus: selectedBookingRoom.status,
      roomCapacity: selectedBookingRoom.capacity,
      operatingHours: selectedBookingRoom.operatingHours,
      date,
      startTime,
      endTime,
      purpose: purpose.trim().length >= 5 ? purpose.trim() : 'Pengecekan ketersediaan jadwal',
      attendeeCount: Number.isFinite(attendeeCount) && attendeeCount > 0 ? attendeeCount : 1,
      slotLocks,
    });
  }, [selectedBookingRoom, date, startTime, endTime, purpose, attendeeCount, slotLocks]);

  const openBookingModalFor = (targetRoomId?: string) => {
    setFeedback(null);
    const availableRoom = rooms.find((r) => r.status === 'TERSEDIA') ?? rooms[0];
    const chosenId = targetRoomId || availableRoom?.id || '';
    setRoomId(chosenId);
    const chosen = rooms.find((r) => r.id === chosenId);
    setSelectedFacilities(chosen ? chosen.facilities.slice(0, 2) : []);
    setDate(selectedDate);
    if (!requesterName.trim() && defaultRequesterName) {
      setRequesterName(defaultRequesterName);
    }
    if (!requesterUnit.trim() && defaultRequesterUnit) {
      setRequesterUnit(defaultRequesterUnit);
    }
    if (chosen && attendeeCount > chosen.capacity) {
      setAttendeeCount(Math.min(25, chosen.capacity));
    }
    setShowBookingModal(true);
  };

  const handleToggleFacility = (fac: string) => {
    setSelectedFacilities((prev) =>
      prev.includes(fac) ? prev.filter((item) => item !== fac) : [...prev, fac]
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!liveSlotCheck.ok) {
      setFeedback({ type: 'err', text: liveSlotCheck.error || 'Jadwal atau data booking belum valid.' });
      return;
    }
    setSubmitting(true);
    try {
      const res = await onCreateBooking({
        roomId: roomId || rooms[0]?.id || '',
        requesterName: requesterName.trim(),
        requesterUnit: requesterUnit.trim(),
        date,
        startTime,
        endTime,
        purpose: purpose.trim(),
        attendeeCount,
        requestedFacilities: selectedFacilities,
      });
      if (res.ok) {
        setFeedback({ type: 'ok', text: res.message });
        setShowBookingModal(false);
        setPurpose('');
        setSelectedDate(date);
        setActiveTab('bookings');
      } else {
        setFeedback({ type: 'err', text: res.message });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const openEditRoomModal = (room: Room) => {
    setModalError(null);
    setEditRoomTarget(room);
    setErCode(room.roomCode);
    setErName(room.name);
    setErBuilding(room.building);
    setErCapacity(room.capacity);
    setErHours(room.operatingHours);
    setErFacilities(room.facilities.join(', '));
    setErStatus(room.status);
    setErPhotoUrl(room.photoUrl ?? '');
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    const code = newRoomCode.trim().toUpperCase();
    const facilities = newFacilities
      .split(',')
      .map((f) => f.trim())
      .filter(Boolean)
      .slice(0, 25);
    const normalizedPhotoUrl = normalizeRoomPhotoUrl(newRoomPhotoUrl);

    const validation = validateRoomPayload({
      roomCode: code,
      name: newRoomName,
      building: newBuilding,
      capacity: newCapacity,
      operatingHours: newHours,
      status: newRoomStatus,
      facilities,
      photoUrl: normalizedPhotoUrl,
      existingRoomCodes: rooms.map((r) => r.roomCode),
    });

    if (!validation.ok) {
      setModalError(validation.error || 'Data ruangan tidak valid.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await onAddRoom({
        roomCode: code,
        name: newRoomName.trim(),
        building: newBuilding.trim(),
        capacity: newCapacity,
        facilities: facilities.length > 0 ? facilities : ['Standar Ruang'],
        status: newRoomStatus,
        operatingHours: newHours.trim(),
        photoUrl: normalizedPhotoUrl,
      });

      if (!res.ok) {
        setModalError(res.message);
        return;
      }
      setFeedback({ type: 'ok', text: res.message });
      setNewRoomCode('');
      setNewRoomName('');
      setNewBuilding('');
      setNewCapacity(40);
      setNewRoomPhotoUrl('');
      setShowAddRoomModal(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleApprove = async (id: string) => {
    const res = await onApproveBooking(id, 'Disetujui Admin SARPRAS.');
    setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTargetId || !rejectReason.trim()) return;
    await onRejectBooking(rejectTargetId, rejectReason.trim());
    setFeedback({ type: 'ok', text: 'Permohonan booking ruangan ditolak beserta alasannya.' });
    setRejectTargetId(null);
    setRejectReason('');
  };

  const handleConfirmReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleTarget || !rescheduleReason.trim()) return;
    const res = await onRescheduleBooking(rescheduleTarget.id, {
      roomId: rescheduleRoomId || rescheduleTarget.roomId,
      date: rescheduleDate,
      startTime: rescheduleStart,
      endTime: rescheduleEnd,
      reason: rescheduleReason.trim(),
    });
    setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
    if (res.ok) {
      setSelectedDate(rescheduleDate);
      setRescheduleTarget(null);
      setRescheduleReason('');
    }
  };

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget || !cancelReason.trim()) return;
    const res = await onCancelBooking(cancelTarget.id, cancelReason.trim());
    setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
    if (res.ok) {
      setCancelTarget(null);
      setCancelReason('');
    }
  };

  const handleConfirmCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkInTarget || !onCheckInBooking) return;
    setSubmitting(true);
    setModalError(null);
    try {
      const res = await onCheckInBooking(
        checkInTarget.id,
        checkInQrInput.trim(),
        checkInCondition.trim()
      );
      if (!res.ok) {
        setModalError(res.message);
        return;
      }
      setFeedback({ type: 'ok', text: res.message });
      setCheckInTarget(null);
      setCheckInQrInput('');
      setCheckInCondition('');
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Gagal memproses check-in ruangan.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completeTarget || !onCompleteBooking) return;
    setSubmitting(true);
    setModalError(null);
    try {
      const res = await onCompleteBooking(
        completeTarget.id,
        completeQrInput.trim(),
        completeCondition.trim(),
        completeNotes.trim()
      );
      if (!res.ok) {
        setModalError(res.message);
        return;
      }
      setFeedback({ type: 'ok', text: res.message });
      setCompleteTarget(null);
      setCompleteQrInput('');
      setCompleteCondition('');
      setCompleteNotes('');
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Gagal menyelesaikan penggunaan ruangan.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-display font-bold text-white">
            Booking Ruangan &amp; Jadwal
          </h2>
          <p className="text-xs text-slate-300/75">
            Pilih ruangan yang tersedia, cek jam kosong pada tanggal kegiatan, lalu ajukan booking dalam beberapa detik.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {canDecide && (
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setModalError(null);
                setShowAddRoomModal(true);
              }}
              className="btn-glass inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Tambah Ruangan
            </button>
          )}
          <button
            type="button"
            onClick={() => openBookingModalFor()}
            className="btn-gold inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg whitespace-nowrap"
          >
            <CalendarPlus className="w-4 h-4" />
            Booking Ruangan
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-xl border text-sm flex items-center justify-between gap-4 backdrop-blur-md ${
            feedback.type === 'ok'
              ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-100'
              : 'bg-rose-500/15 border-rose-400/35 text-rose-100'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-xs font-medium underline shrink-0">
            Tutup
          </button>
        </div>
      )}

      {/* Focused View Tabs */}
      <div className="flex items-center gap-2 border-b border-emerald-500/15">
        <button
          type="button"
          onClick={() => setActiveTab('rooms')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
            activeTab === 'rooms'
              ? 'border-amber-400 text-amber-200'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          1. Pilih Ruangan ({rooms.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('bookings')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors inline-flex items-center gap-2 ${
            activeTab === 'bookings'
              ? 'border-amber-400 text-amber-200'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          <span>2. Daftar Booking &amp; Persetujuan ({bookings.length})</span>
          {pendingCount > 0 && (
            <span className="text-[11px] font-semibold text-amber-300 tabular-nums">
              · {pendingCount} Menunggu
            </span>
          )}
        </button>
      </div>

      {activeTab === 'rooms' ? (
        <div className="space-y-5">
          {/* Single Clean Filter & Date Bar */}
          <div className="glass-panel rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={roomSearch}
                onChange={(e) => setRoomSearch(e.target.value)}
                placeholder="Cari ruangan, gedung, atau fasilitas..."
                className="glass-input w-full h-9 pl-9 pr-3 text-sm rounded-lg"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-300/80 font-medium">Cek Jadwal Tanggal:</span>
              <button
                type="button"
                onClick={() => setSelectedDate(todayStr)}
                className={`px-2.5 h-8 rounded-md font-medium border transition-colors ${
                  selectedDate === todayStr
                    ? 'glass-nav-active text-amber-200 border-amber-400/40 font-semibold'
                    : 'btn-glass text-slate-300'
                }`}
              >
                Hari Ini
              </button>
              <button
                type="button"
                onClick={() => setSelectedDate(tomorrowStr)}
                className={`px-2.5 h-8 rounded-md font-medium border transition-colors ${
                  selectedDate === tomorrowStr
                    ? 'glass-nav-active text-amber-200 border-amber-400/40 font-semibold'
                    : 'btn-glass text-slate-300'
                }`}
              >
                Besok
              </button>
              <input
                aria-label="Pilih tanggal cek jadwal"
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="glass-input h-8 px-2.5 rounded-md font-mono text-xs"
              />
            </div>
          </div>

          {/* Room Cards Grid */}
          {filteredRooms.length === 0 ? (
            <div className="glass-panel rounded-xl p-10 text-center text-sm text-slate-400">
              Tidak ada ruangan yang cocok dengan kata kunci pencarian Anda.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {filteredRooms.map((room) => {
                const summary = availabilityByRoom.find((a) => a.roomId === room.id);
                const intervals = summary?.lockedIntervals ?? [];
                const isReady = room.status === 'TERSEDIA';

                return (
                  <div
                    key={room.id}
                    className="glass-panel rounded-xl overflow-hidden flex flex-col justify-between"
                  >
                    <div>
                      <div className="relative">
                        {room.photoUrl ? (
                          <img
                            key={room.photoUrl}
                            src={room.photoUrl}
                            alt={room.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-40 object-cover border-b border-emerald-500/15 bg-emerald-950/50"
                          />
                        ) : (
                          <div className="w-full h-36 bg-emerald-950/50 border-b border-emerald-500/15 flex flex-col items-center justify-center text-slate-400">
                            <Building2 className="w-7 h-7 mb-1 text-amber-300/75" />
                            <span className="text-xs font-medium text-white">{room.name}</span>
                            <span className="text-[11px] text-slate-400">{room.building}</span>
                          </div>
                        )}
                        {canDecide && onUpdateRoom && (
                          <button
                            type="button"
                            onClick={() => openEditRoomModal(room)}
                            aria-label={`Ubah foto ${room.name}`}
                            className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-emerald-950/80 hover:bg-emerald-900/90 text-amber-200 border border-amber-400/35 backdrop-blur-md transition-colors"
                          >
                            <Camera className="w-3.5 h-3.5" />
                            {room.photoUrl ? 'Ubah Foto' : 'Tambah Foto'}
                          </button>
                        )}
                      </div>

                      <div className="p-5 space-y-3">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono text-amber-200">{room.roomCode}</span>
                          {canDecide ? (
                            <select
                              aria-label={`Ubah status ${room.name}`}
                              value={room.status}
                              onChange={async (e) => {
                                const next = e.target.value as RoomStatus;
                                await onUpdateRoomStatus(room.id, next);
                                setFeedback({
                                  type: 'ok',
                                  text: `Status ${room.name} diubah.`,
                                });
                              }}
                              className={`glass-input h-7 px-2 text-xs font-medium rounded-md ${
                                isReady
                                  ? 'text-emerald-300'
                                  : room.status === 'PEMELIHARAAN'
                                  ? 'text-amber-300'
                                  : 'text-rose-300'
                              }`}
                            >
                              <option value="TERSEDIA">Siap Digunakan</option>
                              <option value="PEMELIHARAAN">Dalam Pemeliharaan</option>
                              <option value="NONAKTIF">Nonaktif</option>
                            </select>
                          ) : (
                            <span
                              className={`font-medium ${
                                isReady
                                  ? 'text-emerald-300'
                                  : room.status === 'PEMELIHARAAN'
                                  ? 'text-amber-300'
                                  : 'text-rose-300'
                              }`}
                            >
                              {isReady
                                ? 'Siap Digunakan'
                                : room.status === 'PEMELIHARAAN'
                                ? 'Dalam Pemeliharaan'
                                : 'Nonaktif'}
                            </span>
                          )}
                        </div>

                        <div>
                          <h3 className="font-display font-semibold text-base text-white">{room.name}</h3>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300/80">
                            <span>{room.building}</span>
                            <span className="inline-flex items-center gap-1">
                              <Users className="w-3.5 h-3.5 text-emerald-300/70" />
                              Maks <strong className="font-mono text-white">{room.capacity}</strong> orang
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5 text-amber-300/70" />
                              <span className="font-mono">{room.operatingHours}</span>
                            </span>
                          </div>
                        </div>

                        <div className="text-xs text-slate-300/75">
                          Fasilitas: {room.facilities.join(' · ')}
                        </div>

                        <div className="pt-2.5 border-t border-emerald-500/15 text-xs">
                          <div className="font-medium text-emerald-100/85 mb-1">
                            Jadwal pada {selectedDate}:
                          </div>
                          {!isReady ? (
                            <span className="text-amber-300">
                              Sementara tidak dapat dibooking ({room.status === 'PEMELIHARAAN' ? 'Pemeliharaan' : 'Nonaktif'}).
                            </span>
                          ) : intervals.length === 0 ? (
                            <span className="inline-flex items-center gap-1 text-emerald-300 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Sepanjang jam operasional masih kosong
                            </span>
                          ) : (
                            <div className="space-y-1">
                              {intervals.map((iv) => (
                                <div
                                  key={iv.bookingId}
                                  className="inline-flex items-center gap-1.5 mr-3 text-rose-300 font-mono text-xs tabular-nums"
                                >
                                  <Lock className="w-3 h-3 shrink-0" />
                                  Terpakai {iv.startTime}–{iv.endTime}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="px-5 py-3 bg-emerald-950/50 border-t border-emerald-500/15 flex flex-wrap items-center justify-between gap-2">
                      {canDecide ? (
                        <div className="flex items-center gap-1.5">
                          {onUpdateRoom && (
                            <button
                              type="button"
                              onClick={() => openEditRoomModal(room)}
                              className="btn-glass inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Edit
                            </button>
                          )}
                          {onDeleteRoom && (
                            <button
                              type="button"
                              onClick={() => {
                                setModalError(null);
                                setDeleteRoomTarget(room);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-rose-400/35 bg-rose-500/15 text-rose-200 rounded-md hover:bg-rose-500/25"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Hapus
                            </button>
                          )}
                        </div>
                      ) : (
                        <span />
                      )}
                      <button
                        type="button"
                        disabled={!isReady}
                        onClick={() => openBookingModalFor(room.id)}
                        className="btn-gold w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <CalendarPlus className="w-3.5 h-3.5" />
                        {isReady ? 'Booking Ruangan Ini' : 'Tidak Tersedia'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Tab 2: Clean Bookings & Approvals Table */
        <div className="glass-panel rounded-xl overflow-hidden">
          <div className="p-4 border-b border-emerald-500/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={bookingSearch}
                onChange={(e) => setBookingSearch(e.target.value)}
                placeholder="Cari nomor booking, ruangan, atau pemohon..."
                className="glass-input w-full h-9 pl-9 pr-3 text-sm rounded-lg"
              />
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-300/80">Status:</span>
              <select
                value={bookingFilter}
                onChange={(e) =>
                  setBookingFilter(e.target.value as 'SEMUA' | 'PENDING_REVIEW' | 'APPROVED' | 'CHECKED_IN' | 'COMPLETED' | 'CLOSED')
                }
                className="glass-input h-9 px-3 rounded-lg text-xs font-medium"
              >
                <option value="SEMUA">Semua Status</option>
                <option value="PENDING_REVIEW">Menunggu Persetujuan</option>
                <option value="APPROVED">Disetujui</option>
                <option value="CHECKED_IN">Sedang Digunakan</option>
                <option value="COMPLETED">Selesai Digunakan</option>
                <option value="CLOSED">Ditolak / Dibatalkan</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-emerald-950/50 border-b border-emerald-500/15 text-xs font-medium text-emerald-200/80">
                <tr>
                  <th className="px-5 py-3">No. Booking</th>
                  <th className="px-5 py-3">Ruangan</th>
                  <th className="px-5 py-3">Jadwal</th>
                  <th className="px-5 py-3">Pemohon &amp; Acara</th>
                  <th className="px-5 py-3 text-right">Peserta</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-500/12">
                {filteredBookings.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-10 text-center text-sm text-slate-400">
                      Belum ada pengajuan booking yang cocok dengan filter ini.
                    </td>
                  </tr>
                ) : (
                  filteredBookings.map((b) => (
                    <tr key={b.id} className="hover:bg-emerald-500/10 transition-colors">
                      <td className="px-5 py-3.5 font-mono text-xs text-amber-200 whitespace-nowrap">
                        <div>{b.bookingNo}</div>
                        <div className="text-[11px] text-slate-400">{channelLabel(b.channelSource)}</div>
                      </td>
                      <td className="px-5 py-3.5 font-medium text-white">{b.roomName}</td>
                      <td className="px-5 py-3.5 font-mono text-xs text-emerald-200 tabular-nums whitespace-nowrap">
                        {b.date} · {b.startTime}–{b.endTime}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-white">{b.purpose}</div>
                        <div className="text-xs text-slate-300/75">
                          {b.requesterName} · {b.requesterUnit}
                        </div>
                        {b.requestedFacilities.length > 0 && (
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            Fasilitas: {b.requestedFacilities.join(', ')}
                          </div>
                        )}
                        {b.decisionReason && (
                          <div className="text-xs text-amber-200/90 mt-0.5">Catatan: {b.decisionReason}</div>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-200">
                        {b.attendeeCount}
                      </td>
                      <td className="px-5 py-3.5">
                        <BookingStatusText status={b.status} />
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex flex-wrap justify-end items-center gap-1.5">
                          {(b.status === 'APPROVED' || b.status === 'CHECKED_IN' || b.status === 'COMPLETED') && (
                            <button
                              type="button"
                              onClick={() => setLetterModalBooking(b)}
                              className="btn-glass-gold inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap"
                              title="Lihat Surat & Gambar Tiket QR"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              Surat &amp; QR
                            </button>
                          )}

                          {canDecide ? (
                            <>
                              {b.status === 'PENDING_REVIEW' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleApprove(b.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-emerald-600/85 border border-emerald-400/40 text-white rounded-md hover:bg-emerald-600 whitespace-nowrap"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    Setujui
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setRejectTargetId(b.id)}
                                    className="px-2.5 py-1.5 text-xs font-medium border border-rose-400/35 text-rose-200 bg-rose-500/15 rounded-md hover:bg-rose-500/25 whitespace-nowrap"
                                  >
                                    Tolak
                                  </button>
                                </>
                              )}

                              {b.status === 'APPROVED' && onCheckInBooking && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setModalError(null);
                                    setCheckInTarget(b);
                                    setCheckInQrInput(b.qrTicket?.tokenPreview ?? '');
                                    setCheckInCondition('Ruangan dibuka, fasilitas AC/proyektor siap digunakan, kunci diserahkan.');
                                  }}
                                  className="btn-gold inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap"
                                >
                                  <QrCode className="w-3.5 h-3.5" />
                                  Check-in (Scan QR)
                                </button>
                              )}

                              {b.status === 'CHECKED_IN' && onCompleteBooking && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setModalError(null);
                                    setCompleteTarget(b);
                                    setCompleteQrInput(b.qrTicket?.tokenPreview ?? '');
                                    setCompleteCondition('Selesai penggunaan, ruangan rapi, AC/listrik dimatikan, kunci dikembalikan.');
                                    setCompleteNotes('');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-emerald-600/85 border border-emerald-400/40 text-white rounded-md hover:bg-emerald-600 whitespace-nowrap"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Selesai (Scan QR)
                                </button>
                              )}

                              {(b.status === 'PENDING_REVIEW' || b.status === 'APPROVED') && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRescheduleTarget(b);
                                      setRescheduleRoomId(b.roomId);
                                      setRescheduleDate(b.date);
                                      setRescheduleStart(b.startTime);
                                      setRescheduleEnd(b.endTime);
                                      setRescheduleReason('');
                                    }}
                                    className="btn-glass inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap"
                                  >
                                    <CalendarClock className="w-3.5 h-3.5" />
                                    Ubah Jadwal
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCancelTarget(b);
                                      setCancelReason('');
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-amber-400/35 text-amber-200 bg-amber-500/15 rounded-md hover:bg-amber-500/25 whitespace-nowrap"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                    Batalkan
                                  </button>
                                  {onUpdateBooking && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setModalError(null);
                                        setEditBookingTarget(b);
                                        setEbRoomId(b.roomId);
                                        setEbRequesterName(b.requesterName);
                                        setEbRequesterUnit(b.requesterUnit);
                                        setEbDate(b.date);
                                        setEbStart(b.startTime);
                                        setEbEnd(b.endTime);
                                        setEbPurpose(b.purpose);
                                        setEbAttendeeCount(b.attendeeCount);
                                        setEbFacilities(b.requestedFacilities);
                                      }}
                                      className="btn-glass inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md"
                                      aria-label={`Edit ${b.bookingNo}`}
                                      title="Edit booking"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </>
                              )}
                              {onDeleteBooking && b.status !== 'APPROVED' && b.status !== 'CHECKED_IN' && b.status !== 'COMPLETED' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setModalError(null);
                                    setDeleteBookingTarget(b);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium border border-rose-400/35 text-rose-200 bg-rose-500/15 rounded-md hover:bg-rose-500/25"
                                  aria-label={`Hapus ${b.bookingNo}`}
                                  title="Hapus booking"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          ) : (
                            b.status !== 'APPROVED' && b.status !== 'CHECKED_IN' && b.status !== 'COMPLETED' && (
                              <span className="text-xs text-slate-400">—</span>
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Simplified Create Booking Modal */}
      {showBookingModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreate}
            className="glass-modal rounded-xl max-w-lg w-full overflow-hidden max-h-[92vh] flex flex-col text-slate-200"
          >
            <div className="px-6 py-4 border-b border-emerald-500/15 flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-white">
                Ajukan Booking Ruangan
              </h3>
              <button
                type="button"
                onClick={() => setShowBookingModal(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-sm overflow-y-auto">
              {/* Step 1: Room & Date */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Ruangan</label>
                  <select
                    value={roomId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setRoomId(nextId);
                      const nextRoom = rooms.find((r) => r.id === nextId);
                      setSelectedFacilities(nextRoom ? nextRoom.facilities.slice(0, 2) : []);
                    }}
                    className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                  >
                    {rooms.filter((r) => r.status === 'TERSEDIA').map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} (Kap. {r.capacity})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Tanggal</label>
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="glass-input w-full h-9 px-2.5 rounded-lg font-mono text-xs"
                  />
                </div>
              </div>

              {/* Step 2: Quick Time Presets + Custom Start/End */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-emerald-100/85">Pilih Waktu Pemakaian</label>
                  {selectedBookingRoom && (
                    <span className="text-[11px] text-slate-400 font-mono">
                      Jam buka: {selectedBookingRoom.operatingHours}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {TIME_PRESETS.map((preset) => {
                    const active = startTime === preset.start && endTime === preset.end;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setStartTime(preset.start);
                          setEndTime(preset.end);
                        }}
                        className={`h-8 px-2 text-xs font-mono rounded-md border transition-colors ${
                          active
                            ? 'glass-nav-active text-amber-200 border-amber-400/40 font-semibold'
                            : 'btn-glass text-slate-300'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Jam Mulai</label>
                    <input
                      type="time"
                      required
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Jam Selesai</label>
                    <input
                      type="time"
                      required
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* Instant Live Availability Feedback */}
              <div
                className={`p-3 rounded-lg border text-xs space-y-1 ${
                  liveSlotCheck.ok
                    ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-100'
                    : 'bg-rose-500/15 border-rose-400/35 text-rose-100'
                }`}
              >
                <div className="flex items-start gap-2 font-medium">
                  {liveSlotCheck.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-300" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
                  )}
                  <span>
                    {liveSlotCheck.ok
                      ? `Jadwal ${startTime}–${endTime} di ${selectedBookingRoom?.name} tersedia.`
                      : liveSlotCheck.error}
                  </span>
                </div>
                {selectedRoomLockedOnModalDate.length > 0 && (
                  <div className="pl-6 text-[11px] opacity-90">
                    Sudah terpakai pada {date}:{' '}
                    <span className="font-mono font-semibold text-amber-200">
                      {selectedRoomLockedOnModalDate.map((iv) => `${iv.startTime}–${iv.endTime}`).join(', ')}
                    </span>
                  </div>
                )}
              </div>

              {/* Step 3: Event Info & Requester */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Nama Kegiatan / Tujuan</label>
                  <input
                    required
                    minLength={5}
                    value={purpose}
                    onChange={(e) => setPurpose(e.target.value)}
                    placeholder="Contoh: Rapat Koordinasi Fakultas"
                    className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Jumlah Peserta</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={attendeeCount}
                    onChange={(e) => setAttendeeCount(Number(e.target.value))}
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Nama Pemohon</label>
                  <input
                    required
                    value={requesterName}
                    onChange={(e) => setRequesterName(e.target.value)}
                    placeholder="Nama mahasiswa / dosen / staf"
                    className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Unit / Prodi / Ormawa</label>
                  <input
                    required
                    value={requesterUnit}
                    onChange={(e) => setRequesterUnit(e.target.value)}
                    placeholder="Contoh: Prodi Informatika"
                    className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                  />
                </div>
              </div>

              {selectedBookingRoom && selectedBookingRoom.facilities.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1.5">
                    Fasilitas Ruangan (Opsional)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedBookingRoom.facilities.map((fac) => {
                      const active = selectedFacilities.includes(fac);
                      return (
                        <label
                          key={fac}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs border rounded-md cursor-pointer transition-colors ${
                            active
                              ? 'glass-nav-active text-amber-200 border-amber-400/40 font-semibold'
                              : 'btn-glass text-slate-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            className="sr-only"
                            checked={active}
                            onChange={() => handleToggleFacility(fac)}
                          />
                          {fac}
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="px-6 py-3 bg-emerald-950/50 border-t border-emerald-500/15 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowBookingModal(false)}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting || !liveSlotCheck.ok}
                className="btn-gold px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {submitting ? 'Mengirim...' : 'Kirim Booking'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Room Modal */}
      {showAddRoomModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateRoom}
            className="glass-modal rounded-xl max-w-lg w-full max-h-[92vh] flex flex-col overflow-hidden text-slate-200"
          >
            <div className="px-6 py-4 border-b border-emerald-500/15 flex items-center justify-between shrink-0">
              <h3 className="text-base font-display font-bold text-white">
                Tambah Ruangan Baru
              </h3>
              <button
                type="button"
                onClick={() => setShowAddRoomModal(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-sm overflow-y-auto">
              {modalError && (
                <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-200">
                  {modalError}
                </div>
              )}
              <RoomPhotoEditorField
                value={newRoomPhotoUrl}
                onChange={setNewRoomPhotoUrl}
                onError={setModalError}
                roomNamePreview={newRoomName}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Kode Ruangan</label>
                  <input
                    required
                    value={newRoomCode}
                    onChange={(e) => setNewRoomCode(e.target.value)}
                    placeholder="Contoh: RG-KUL-201"
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Kapasitas Orang</label>
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    required
                    value={newCapacity}
                    onChange={(e) => setNewCapacity(Number(e.target.value))}
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-emerald-100/85 mb-1">Nama Ruangan</label>
                <input
                  required
                  value={newRoomName}
                  onChange={(e) => setNewRoomName(e.target.value)}
                  placeholder="Contoh: Ruang Sidang Skripsi Terpadu"
                  className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Gedung &amp; Lantai</label>
                  <input
                    required
                    value={newBuilding}
                    onChange={(e) => setNewBuilding(e.target.value)}
                    placeholder="Gedung Kuliah B Lt. 2"
                    className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Jam Operasional</label>
                  <input
                    required
                    value={newHours}
                    onChange={(e) => setNewHours(e.target.value)}
                    placeholder="07:00 - 17:00"
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Status Awal</label>
                  <select
                    value={newRoomStatus}
                    onChange={(e) => setNewRoomStatus(e.target.value as RoomStatus)}
                    className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                  >
                    <option value="TERSEDIA">Siap Digunakan</option>
                    <option value="PEMELIHARAAN">Dalam Pemeliharaan</option>
                    <option value="NONAKTIF">Nonaktif</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">
                    Fasilitas (pisahkan koma)
                  </label>
                  <input
                    value={newFacilities}
                    onChange={(e) => setNewFacilities(e.target.value)}
                    placeholder="Proyektor, AC, Mic"
                    className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                  />
                </div>
              </div>
            </div>
            <div className="px-6 py-3 bg-emerald-950/50 border-t border-emerald-500/15 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowAddRoomModal(false)}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="btn-gold px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50"
              >
                {submitting ? 'Menyimpan...' : 'Simpan Ruangan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reschedule Modal */}
      {rescheduleTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmReschedule}
            className="glass-modal rounded-xl max-w-md w-full overflow-hidden text-slate-200"
          >
            <div className="px-6 py-4 border-b border-emerald-500/15 flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-white">
                Ubah Jadwal {rescheduleTarget.bookingNo}
              </h3>
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-sm">
              <p className="text-xs text-slate-300">
                Jadwal lama akan otomatis dilepas dan diganti dengan jadwal baru apabila ruangan tersedia.
              </p>
              <div>
                <label className="block text-xs font-medium text-emerald-100/85 mb-1">Ruangan Tujuan</label>
                <select
                  value={rescheduleRoomId}
                  onChange={(e) => setRescheduleRoomId(e.target.value)}
                  className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                >
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} (Kap. {r.capacity})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Tanggal</label>
                  <input
                    type="date"
                    required
                    value={rescheduleDate}
                    onChange={(e) => setRescheduleDate(e.target.value)}
                    className="glass-input w-full h-9 px-2 rounded-lg font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Mulai</label>
                  <input
                    type="time"
                    required
                    value={rescheduleStart}
                    onChange={(e) => setRescheduleStart(e.target.value)}
                    className="glass-input w-full h-9 px-2 rounded-lg font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Selesai</label>
                  <input
                    type="time"
                    required
                    value={rescheduleEnd}
                    onChange={(e) => setRescheduleEnd(e.target.value)}
                    className="glass-input w-full h-9 px-2 rounded-lg font-mono text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-emerald-100/85 mb-1">
                  Alasan Perubahan Jadwal
                </label>
                <textarea
                  required
                  minLength={5}
                  rows={2}
                  value={rescheduleReason}
                  onChange={(e) => setRescheduleReason(e.target.value)}
                  placeholder="Contoh: Penyesuaian agenda pimpinan / pengalihan ruangan sesuai peserta."
                  className="glass-input w-full p-2.5 rounded-lg text-sm"
                />
              </div>
            </div>
            <div className="px-6 py-3 bg-emerald-950/50 border-t border-emerald-500/15 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                className="btn-gold px-4 py-2 text-xs font-semibold rounded-lg"
              >
                Simpan Jadwal Baru
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cancel Booking Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmCancel}
            className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4 text-slate-200"
          >
            <h3 className="text-base font-display font-bold text-white">
              Batalkan Booking {cancelTarget.bookingNo}
            </h3>
            <p className="text-xs text-slate-300">
              Jadwal untuk <strong className="text-white">{cancelTarget.roomName}</strong> ({cancelTarget.date}{' '}
              {cancelTarget.startTime}–{cancelTarget.endTime}) akan dibuka kembali agar dapat digunakan pemohon lain.
            </p>
            <textarea
              required
              minLength={5}
              rows={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Contoh: Kegiatan ditunda oleh panitia."
              className="glass-input w-full p-3 rounded-lg text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Tutup
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium bg-amber-600/85 border border-amber-400/40 text-white rounded-lg hover:bg-amber-600"
              >
                Konfirmasi Batalkan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reject Reason Modal */}
      {rejectTargetId && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmReject}
            className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4 text-slate-200"
          >
            <h3 className="text-base font-display font-bold text-white">
              Tolak Permohonan Booking Ruangan
            </h3>
            <p className="text-xs text-slate-300">
              Tuliskan alasan penolakan agar pemohon mengetahui penyebabnya.
            </p>
            <textarea
              required
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Contoh: Kapasitas ruangan tidak mencukupi atau bertepatan dengan agenda kampus."
              className="glass-input w-full p-3 rounded-lg text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRejectTargetId(null);
                  setRejectReason('');
                }}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium bg-rose-600/85 border border-rose-400/40 text-white rounded-lg hover:bg-rose-600"
              >
                Konfirmasi Tolak
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Room Modal */}
      {editRoomTarget && onUpdateRoom && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSubmitting(true);
              setModalError(null);
              try {
                const facilities = erFacilities
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean);
                const normalizedPhotoUrl = normalizeRoomPhotoUrl(erPhotoUrl);
                const photoCheck = validateRoomPhotoUrl(normalizedPhotoUrl);
                if (!photoCheck.ok) {
                  setModalError(photoCheck.error || 'URL gambar ruangan tidak valid.');
                  return;
                }
                const res = await onUpdateRoom(editRoomTarget.id, {
                  roomCode: erCode.trim().toUpperCase(),
                  name: erName.trim(),
                  building: erBuilding.trim(),
                  capacity: erCapacity,
                  operatingHours: erHours.trim(),
                  facilities,
                  status: erStatus,
                  photoUrl: normalizedPhotoUrl,
                });
                if (!res.ok) {
                  setModalError(res.message);
                  return;
                }
                setFeedback({ type: 'ok', text: res.message });
                setEditRoomTarget(null);
              } catch (err) {
                setModalError(err instanceof Error ? err.message : 'Gagal memperbarui ruangan.');
              } finally {
                setSubmitting(false);
              }
            }}
            className="glass-modal rounded-xl max-w-lg w-full max-h-[92vh] flex flex-col overflow-hidden text-slate-200"
          >
            <div className="px-6 py-4 border-b border-emerald-500/15 flex items-center justify-between shrink-0">
              <h3 className="text-base font-display font-bold text-white">
                Edit Ruangan {editRoomTarget.roomCode}
              </h3>
              <button
                type="button"
                onClick={() => setEditRoomTarget(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-sm overflow-y-auto">
              {modalError && (
                <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-200">
                  {modalError}
                </div>
              )}
              <RoomPhotoEditorField
                value={erPhotoUrl}
                onChange={setErPhotoUrl}
                onError={setModalError}
                roomNamePreview={erName}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Kode Ruangan</label>
                  <input
                    required
                    value={erCode}
                    onChange={(e) => setErCode(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Kapasitas Orang</label>
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    required
                    value={erCapacity}
                    onChange={(e) => setErCapacity(Number(e.target.value))}
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-emerald-100/85 mb-1">Nama Ruangan</label>
                <input
                  required
                  value={erName}
                  onChange={(e) => setErName(e.target.value)}
                  className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Gedung &amp; Lantai</label>
                  <input
                    required
                    value={erBuilding}
                    onChange={(e) => setErBuilding(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Jam Operasional</label>
                  <input
                    required
                    value={erHours}
                    onChange={(e) => setErHours(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Status</label>
                  <select
                    value={erStatus}
                    onChange={(e) => setErStatus(e.target.value as RoomStatus)}
                    className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                  >
                    <option value="TERSEDIA">Siap Digunakan</option>
                    <option value="PEMELIHARAAN">Dalam Pemeliharaan</option>
                    <option value="NONAKTIF">Nonaktif</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">
                    Fasilitas (pisahkan koma)
                  </label>
                  <input
                    value={erFacilities}
                    onChange={(e) => setErFacilities(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                  />
                </div>
              </div>
            </div>
            <div className="px-6 py-3 bg-emerald-950/50 border-t border-emerald-500/15 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setEditRoomTarget(null)}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="btn-gold px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50"
              >
                {submitting ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Room Confirmation Modal */}
      {deleteRoomTarget && onDeleteRoom && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4 text-slate-200">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-base font-display font-bold text-white">
                  Hapus Ruangan {deleteRoomTarget.name}?
                </h3>
                <p className="text-xs text-slate-300">
                  Master ruangan ({deleteRoomTarget.roomCode}) beserta seluruh jadwal dan booking pada ruangan ini akan dihapus permanen.
                </p>
              </div>
            </div>
            {modalError && (
              <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-200">
                {modalError}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setDeleteRoomTarget(null)}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  setSubmitting(true);
                  setModalError(null);
                  try {
                    const res = await onDeleteRoom(deleteRoomTarget.id);
                    if (!res.ok) {
                      setModalError(res.message);
                      return;
                    }
                    setFeedback({ type: 'ok', text: res.message });
                    setDeleteRoomTarget(null);
                  } catch (err) {
                    setModalError(err instanceof Error ? err.message : 'Gagal menghapus ruangan.');
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className="px-4 py-2 text-xs font-medium bg-rose-600/85 border border-rose-400/40 text-white rounded-lg hover:bg-rose-600 disabled:opacity-50"
              >
                {submitting ? 'Menghapus...' : 'Ya, Hapus Ruangan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Booking Modal */}
      {editBookingTarget && onUpdateBooking && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSubmitting(true);
              setModalError(null);
              try {
                const res = await onUpdateBooking(editBookingTarget.id, {
                  roomId: ebRoomId,
                  requesterName: ebRequesterName.trim(),
                  requesterUnit: ebRequesterUnit.trim(),
                  date: ebDate,
                  startTime: ebStart,
                  endTime: ebEnd,
                  purpose: ebPurpose.trim(),
                  attendeeCount: ebAttendeeCount,
                  requestedFacilities: ebFacilities,
                });
                if (!res.ok) {
                  setModalError(res.message);
                  return;
                }
                setFeedback({ type: 'ok', text: res.message });
                setEditBookingTarget(null);
              } catch (err) {
                setModalError(err instanceof Error ? err.message : 'Gagal memperbarui booking.');
              } finally {
                setSubmitting(false);
              }
            }}
            className="glass-modal rounded-xl max-w-lg w-full overflow-hidden max-h-[92vh] flex flex-col text-slate-200"
          >
            <div className="px-6 py-4 border-b border-emerald-500/15 flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-white">
                Edit Booking {editBookingTarget.bookingNo}
              </h3>
              <button
                type="button"
                onClick={() => setEditBookingTarget(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-sm overflow-y-auto">
              {modalError && (
                <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-200">
                  {modalError}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Ruangan</label>
                  <select
                    value={ebRoomId}
                    onChange={(e) => setEbRoomId(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                  >
                    {rooms.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} (Kap. {r.capacity})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Tanggal</label>
                  <input
                    type="date"
                    required
                    value={ebDate}
                    onChange={(e) => setEbDate(e.target.value)}
                    className="glass-input w-full h-9 px-2.5 rounded-lg font-mono text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Jam Mulai</label>
                  <input
                    type="time"
                    required
                    value={ebStart}
                    onChange={(e) => setEbStart(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Jam Selesai</label>
                  <input
                    type="time"
                    required
                    value={ebEnd}
                    onChange={(e) => setEbEnd(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Nama Kegiatan / Tujuan</label>
                  <input
                    required
                    minLength={5}
                    value={ebPurpose}
                    onChange={(e) => setEbPurpose(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Jumlah Peserta</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={ebAttendeeCount}
                    onChange={(e) => setEbAttendeeCount(Number(e.target.value))}
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Nama Pemohon</label>
                  <input
                    required
                    value={ebRequesterName}
                    onChange={(e) => setEbRequesterName(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Unit / Prodi / Ormawa</label>
                  <input
                    required
                    value={ebRequesterUnit}
                    onChange={(e) => setEbRequesterUnit(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg text-sm"
                  />
                </div>
              </div>
            </div>
            <div className="px-6 py-3 bg-emerald-950/50 border-t border-emerald-500/15 flex justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setEditBookingTarget(null)}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="btn-gold px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50"
              >
                {submitting ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Booking Confirmation Modal */}
      {deleteBookingTarget && onDeleteBooking && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4 text-slate-200">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-base font-display font-bold text-white">
                  Hapus Booking {deleteBookingTarget.bookingNo}?
                </h3>
                <p className="text-xs text-slate-300">
                  Booking untuk <strong className="text-white">{deleteBookingTarget.roomName}</strong> ({deleteBookingTarget.date} {deleteBookingTarget.startTime}–{deleteBookingTarget.endTime}) dan kunci slot waktunya akan dihapus permanen.
                </p>
              </div>
            </div>
            {modalError && (
              <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-200">
                {modalError}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setDeleteBookingTarget(null)}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  setSubmitting(true);
                  setModalError(null);
                  try {
                    const res = await onDeleteBooking(deleteBookingTarget.id);
                    if (!res.ok) {
                      setModalError(res.message);
                      return;
                    }
                    setFeedback({ type: 'ok', text: res.message });
                    setDeleteBookingTarget(null);
                  } catch (err) {
                    setModalError(err instanceof Error ? err.message : 'Gagal menghapus booking.');
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className="px-4 py-2 text-xs font-medium bg-rose-600/85 border border-rose-400/40 text-white rounded-lg hover:bg-rose-600 disabled:opacity-50"
              >
                {submitting ? 'Menghapus...' : 'Ya, Hapus Booking'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Check-In Modal with QR Scanner */}
      {checkInTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmCheckIn}
            className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4 text-slate-200"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-display font-bold text-white">
                  Check-in / Serah Kunci Ruangan
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  Booking <strong className="text-amber-200">{checkInTarget.bookingNo}</strong> — {checkInTarget.roomName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCheckInTarget(null);
                  setModalError(null);
                }}
                className="text-slate-400 hover:text-white rounded-lg p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-300">
              Pindai atau masukkan tiket QR yang dibawa pemohon untuk memvalidasi izin penggunaan dan mengubah status menjadi sedang digunakan.
            </p>

            {modalError && (
              <div className="p-3 text-xs bg-rose-500/15 border border-rose-400/35 text-rose-200 rounded-lg flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-300" />
                <span>{modalError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-emerald-100/85">Token Tiket QR Booking</label>
                <button
                  type="button"
                  onClick={() => setShowCheckInScanner(true)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-amber-300 hover:text-amber-200 underline"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  Buka Kamera / Scan QR
                </button>
              </div>
              <input
                required
                value={checkInQrInput}
                onChange={(e) => setCheckInQrInput(e.target.value)}
                placeholder="SARPRAS-TK-..."
                className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
              />
            </div>

            <RealQrScannerModal
              isOpen={showCheckInScanner}
              onClose={() => setShowCheckInScanner(false)}
              onScanSuccess={(scanned) => {
                setCheckInQrInput(scanned.trim());
                setShowCheckInScanner(false);
                setFeedback({ type: 'ok', text: `Berhasil memindai QR: ${scanned.trim()}` });
              }}
            />

            <div>
              <label className="block text-xs font-medium text-emerald-100/85 mb-1">
                Kondisi Ruangan &amp; Kelengkapan Awal
              </label>
              <textarea
                required
                rows={2}
                value={checkInCondition}
                onChange={(e) => setCheckInCondition(e.target.value)}
                className="glass-input w-full p-3 rounded-lg text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setCheckInTarget(null);
                  setModalError(null);
                }}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="btn-gold px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50"
              >
                {submitting ? 'Memproses...' : 'Verifikasi QR & Konfirmasi Check-in'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Complete / Check-Out Modal with QR Scanner */}
      {completeTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmComplete}
            className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4 text-slate-200"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-display font-bold text-white">
                  Selesai Penggunaan &amp; Pengembalian Kunci
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  Booking <strong className="text-amber-200">{completeTarget.bookingNo}</strong> — {completeTarget.roomName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCompleteTarget(null);
                  setModalError(null);
                }}
                className="text-slate-400 hover:text-white rounded-lg p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-300">
              Pindai atau masukkan tiket QR pemohon dan periksa kondisi akhir ruangan untuk menyelesaikan booking serta melepas kunci slot waktu.
            </p>

            {modalError && (
              <div className="p-3 text-xs bg-rose-500/15 border border-rose-400/35 text-rose-200 rounded-lg flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-300" />
                <span>{modalError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-emerald-100/85">Token Tiket QR (Opsional / Verifikasi)</label>
                <button
                  type="button"
                  onClick={() => setShowCompleteScanner(true)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-amber-300 hover:text-amber-200 underline"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  Buka Kamera / Scan QR
                </button>
              </div>
              <input
                value={completeQrInput}
                onChange={(e) => setCompleteQrInput(e.target.value)}
                placeholder="SARPRAS-TK-... (opsional jika input manual)"
                className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
              />
            </div>

            <RealQrScannerModal
              isOpen={showCompleteScanner}
              onClose={() => setShowCompleteScanner(false)}
              onScanSuccess={(scanned) => {
                setCompleteQrInput(scanned.trim());
                setShowCompleteScanner(false);
                setFeedback({ type: 'ok', text: `Berhasil memindai QR: ${scanned.trim()}` });
              }}
            />

            <div>
              <label className="block text-xs font-medium text-emerald-100/85 mb-1">
                Kondisi Akhir Ruangan
              </label>
              <input
                required
                value={completeCondition}
                onChange={(e) => setCompleteCondition(e.target.value)}
                className="glass-input w-full h-9 px-3 rounded-lg text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-emerald-100/85 mb-1">
                Catatan Fasilitas / Kebersihan (Opsional)
              </label>
              <textarea
                rows={2}
                value={completeNotes}
                onChange={(e) => setCompleteNotes(e.target.value)}
                placeholder="Kosongkan bila ruangan rapi dan fasilitas aman..."
                className="glass-input w-full p-3 rounded-lg text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setCompleteTarget(null);
                  setModalError(null);
                }}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="btn-gold px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50"
              >
                {submitting ? 'Menyimpan...' : 'Tutup Penggunaan & Lepas Kunci Slot'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Letter & QR Code Preview Modal */}
      {letterModalBooking && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="glass-modal rounded-xl max-w-2xl w-full p-6 space-y-5 my-8 shadow-2xl">
            <div className="flex items-start justify-between border-b border-emerald-500/15 pb-4">
              <div>
                <h3 className="text-lg font-display font-bold text-white">
                  Surat Izin Penggunaan Ruangan &amp; Tiket QR
                </h3>
                <p className="text-xs text-slate-300/75 mt-0.5">
                  Dokumen resmi persetujuan pemakaian fasilitas kampus UNIKHAMS.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLetterModalBooking(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Letterhead Preview Card (White paper preserved for print & QR legibility) */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-slate-900">
              <div className="text-center border-b border-slate-200 pb-3">
                <div className="text-xs font-bold tracking-wider text-slate-700">
                  {CAMPUS_IDENTITY.upperName}
                </div>
                <div className="text-xs text-slate-500">{CAMPUS_IDENTITY.unitUpperName}</div>
                <div className="text-sm font-display font-bold text-slate-900 mt-2">
                  SURAT IZIN PENGGUNAAN RUANGAN / FASILITAS
                </div>
                <div className="font-mono text-xs text-slate-600">
                  No: {letterModalBooking.bookingNo}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-slate-500">Ruangan:</span>{' '}
                  <span className="font-semibold text-slate-900">{letterModalBooking.roomName}</span>
                </div>
                <div>
                  <span className="text-slate-500">Jadwal:</span>{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {letterModalBooking.date} ({letterModalBooking.startTime}–{letterModalBooking.endTime})
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Nama Pemohon:</span>{' '}
                  <span className="font-semibold text-slate-900">{letterModalBooking.requesterName}</span>
                </div>
                <div>
                  <span className="text-slate-500">Unit / Ormawa:</span>{' '}
                  <span className="text-slate-900">{letterModalBooking.requesterUnit}</span>
                </div>
                <div className="sm:col-span-2">
                  <span className="text-slate-500">Keperluan:</span>{' '}
                  <span className="text-slate-900">{letterModalBooking.purpose}</span>
                </div>
              </div>

              {/* QR Code Presentation Box */}
              <div className="flex flex-col items-center justify-center p-4 bg-white border border-slate-200 rounded-lg space-y-2">
                <div className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
                  Tiket QR Digital (Tunjukkan kepada Petugas)
                </div>
                <RealQrImageCode
                  value={letterModalBooking.qrTicket?.tokenPreview || `SARPRAS-ROOM-${letterModalBooking.bookingNo}`}
                  className="w-40 h-40"
                  alt={`QR Tiket ${letterModalBooking.bookingNo}`}
                />
                <div className="font-mono text-xs font-bold text-slate-900 tracking-wider">
                  {letterModalBooking.qrTicket?.tokenPreview || `SARPRAS-ROOM-${letterModalBooking.bookingNo}`}
                </div>
                <div className="text-[11px] text-slate-500 text-center max-w-sm">
                  Pindai QR ini saat penyerahan kunci (check-in) dan saat selesai penggunaan ruangan (check-out).
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-emerald-500/15">
              <button
                type="button"
                onClick={() => {
                  const token = letterModalBooking.qrTicket?.tokenPreview || `SARPRAS-ROOM-${letterModalBooking.bookingNo}`;
                  downloadQrTicketCardImage({
                    title: 'TIKET QR BOOKING RUANGAN RESMI',
                    refNo: letterModalBooking.bookingNo,
                    requesterName: letterModalBooking.requesterName,
                    unit: letterModalBooking.requesterUnit,
                    details: `${letterModalBooking.roomName} (${letterModalBooking.date} ${letterModalBooking.startTime}–${letterModalBooking.endTime})`,
                    token,
                    expiresAt: letterModalBooking.qrTicket?.expiresAt || `${letterModalBooking.date} ${letterModalBooking.endTime}`,
                    filename: `Tiket_QR_${letterModalBooking.bookingNo}.png`,
                  });
                }}
                className="btn-glass-gold inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg"
              >
                <ImageIcon className="w-4 h-4 text-amber-300" />
                Unduh Gambar QR (PNG)
              </button>

              <button
                type="button"
                onClick={() => downloadOfficialRoomBookingPdf(letterModalBooking)}
                className="btn-gold inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg"
              >
                <Download className="w-4 h-4" />
                Unduh Surat Izin (PDF)
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                className="btn-glass inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg"
              >
                <Printer className="w-4 h-4" />
                Cetak
              </button>

              <button
                type="button"
                onClick={() => setLetterModalBooking(null)}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
