import type { QrTicket, RoomSlotLock } from '../types/sarpras.ts';

export function isValidFirestoreId(id: string): boolean {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id);
}

export const JAKARTA_TIMEZONE = 'Asia/Jakarta';

export function formatJakartaTimestamp(date: Date = new Date(), offsetHours = 0): string {
  const targetMs = date.getTime() + offsetHours * 60 * 60 * 1000 + 7 * 60 * 60 * 1000;
  const wib = new Date(targetMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${wib.getUTCFullYear()}-${pad(wib.getUTCMonth() + 1)}-${pad(wib.getUTCDate())} ${pad(wib.getUTCHours())}:${pad(wib.getUTCMinutes())}`;
}

export function isValidCalendarDate(dateStr: string): boolean {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 1980 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d
  );
}

export function isValidClockTime(timeStr: string): boolean {
  if (typeof timeStr !== 'string' || !/^\d{2}:\d{2}$/.test(timeStr)) {
    return false;
  }
  const [hh, mm] = timeStr.split(':').map(Number);
  return Number.isInteger(hh) && Number.isInteger(mm) && hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59;
}

export function parseTimestampToEpochMs(raw: string): number | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim();
  const m = clean.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const datePart = m[1];
  const timePart = m[2] ?? '00:00';
  const secPart = m[3] ?? '00';
  if (!isValidCalendarDate(datePart) || !isValidClockTime(timePart)) {
    return null;
  }
  // Treat naive timestamps as Asia/Jakarta (+07:00) unless an explicit offset/Z exists
  const hasExplicitTz = /([zZ]|[+-]\d{2}:?\d{2})$/.test(clean);
  const isoCandidate = hasExplicitTz ? clean : `${datePart}T${timePart}:${secPart}+07:00`;
  const parsed = Date.parse(isoCandidate);
  return Number.isFinite(parsed) ? parsed : null;
}

export function validateBorrowPayload(input: {
  requesterName?: string;
  requesterCampusId?: string;
  requesterUnit?: string;
  purpose?: string;
  usageLocation?: string;
  qty?: number;
  availableQty?: number;
  startAt?: string;
  dueAt?: string;
}): { ok: boolean; error?: string } {
  if (!input.requesterName || input.requesterName.trim().length < 2 || input.requesterName.length > 120) {
    return { ok: false, error: 'Nama pemohon harus antara 2–120 karakter.' };
  }
  if (!input.requesterCampusId || input.requesterCampusId.trim().length < 3 || input.requesterCampusId.length > 40) {
    return { ok: false, error: 'ID kampus (NIM/NIDN/NIY) harus 3–40 karakter.' };
  }
  if (!input.requesterUnit || input.requesterUnit.trim().length < 2 || input.requesterUnit.length > 120) {
    return { ok: false, error: 'Unit/Prodi/Ormawa wajib diisi (2–120 karakter).' };
  }
  if (!input.purpose || input.purpose.trim().length < 5 || input.purpose.length > 300) {
    return { ok: false, error: 'Tujuan peminjaman minimal 5 karakter dan maksimal 300 karakter.' };
  }
  if (!input.usageLocation || input.usageLocation.trim().length < 2 || input.usageLocation.length > 150) {
    return { ok: false, error: 'Lokasi penggunaan wajib diisi.' };
  }
  if (typeof input.qty !== 'number' || !Number.isInteger(input.qty) || input.qty < 1 || input.qty > 1000) {
    return { ok: false, error: 'Jumlah unit pinjaman harus bilangan bulat 1–1.000.' };
  }
  if (typeof input.availableQty === 'number' && input.qty > input.availableQty) {
    return { ok: false, error: `Stok tidak mencukupi (tersedia ${input.availableQty}, diminta ${input.qty}).` };
  }
  if (input.startAt !== undefined || input.dueAt !== undefined) {
    const startMs = input.startAt ? parseTimestampToEpochMs(input.startAt) : null;
    const dueMs = input.dueAt ? parseTimestampToEpochMs(input.dueAt) : null;
    if (startMs === null || dueMs === null) {
      return {
        ok: false,
        error: 'Tanggal/jam mulai dan kembali harus menggunakan kalender & waktu Asia/Jakarta (YYYY-MM-DD HH:mm) yang valid.',
      };
    }
    if (dueMs <= startMs) {
      return {
        ok: false,
        error: 'Waktu pengembalian harus lebih lambat daripada waktu mulai peminjaman.',
      };
    }
  }
  return { ok: true };
}

export function hasRoomSlotConflict(
  slotLocks: Pick<RoomSlotLock, 'roomId' | 'date' | 'startTime' | 'endTime' | 'lockStatus'>[],
  roomId: string,
  date: string,
  startTime: string,
  endTime: string
): boolean {
  return slotLocks.some(
    (l) =>
      l.roomId === roomId &&
      l.date === date &&
      l.lockStatus === 'LOCKED' &&
      startTime < l.endTime &&
      endTime > l.startTime
  );
}

export function parseOperatingHoursRange(
  operatingHours?: string
): { open: string; close: string } | null {
  if (!operatingHours) return null;
  const match = operatingHours.match(/(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})/);
  if (!match) return null;
  if (!isValidClockTime(match[1]) || !isValidClockTime(match[2])) return null;
  return { open: match[1], close: match[2] };
}

export function validateBookingPayload(input: {
  roomId: string;
  roomStatus: string;
  roomCapacity: number;
  operatingHours?: string;
  date: string;
  startTime: string;
  endTime: string;
  purpose: string;
  attendeeCount: number;
  excludeBookingId?: string;
  slotLocks?: (Pick<RoomSlotLock, 'roomId' | 'date' | 'startTime' | 'endTime' | 'lockStatus'> & {
    bookingId?: string;
  })[];
}): { ok: boolean; error?: string } {
  if (!isValidFirestoreId(input.roomId)) {
    return { ok: false, error: 'ID ruangan tidak valid.' };
  }
  if (input.roomStatus !== 'TERSEDIA') {
    return { ok: false, error: 'Ruangan sedang tidak tersedia atau dalam pemeliharaan.' };
  }
  if (!isValidCalendarDate(input.date)) {
    return { ok: false, error: 'Tanggal kalender tidak valid (wajib YYYY-MM-DD yang benar).' };
  }
  if (!isValidClockTime(input.startTime) || !isValidClockTime(input.endTime)) {
    return { ok: false, error: 'Jam booking tidak valid (wajib HH:mm antara 00:00–23:59).' };
  }
  if (input.startTime >= input.endTime) {
    return { ok: false, error: 'Jam selesai harus lebih lambat dari jam mulai.' };
  }
  const opRange = parseOperatingHoursRange(input.operatingHours);
  if (opRange && (input.startTime < opRange.open || input.endTime > opRange.close)) {
    return {
      ok: false,
      error: `Jadwal ${input.startTime}–${input.endTime} WIB di luar jam operasional ruangan (${opRange.open}–${opRange.close}).`,
    };
  }
  if (!input.purpose || input.purpose.trim().length < 5 || input.purpose.length > 300) {
    return { ok: false, error: 'Tujuan kegiatan wajib 5–300 karakter.' };
  }
  if (isPromptInjectionAttempt(input.purpose)) {
    return { ok: false, error: 'Isi tujuan kegiatan mengandung instruksi yang tidak diizinkan.' };
  }
  if (!Number.isInteger(input.attendeeCount) || input.attendeeCount < 1) {
    return { ok: false, error: 'Jumlah peserta minimal 1 orang.' };
  }
  if (input.attendeeCount > input.roomCapacity) {
    return {
      ok: false,
      error: `Jumlah peserta (${input.attendeeCount}) melebihi kapasitas ruangan (${input.roomCapacity} orang).`,
    };
  }
  if (input.slotLocks) {
    const activeLocks = input.excludeBookingId
      ? input.slotLocks.filter((l) => l.bookingId !== input.excludeBookingId)
      : input.slotLocks;
    if (hasRoomSlotConflict(activeLocks, input.roomId, input.date, input.startTime, input.endTime)) {
      return {
        ok: false,
        error: `Konflik jadwal terdeteksi untuk slot ${input.date} (${input.startTime}-${input.endTime} WIB).`,
      };
    }
  }
  return { ok: true };
}

const ALLOWED_IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.pdf'];
const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;

export function validateAttachmentMeta(
  fileName: string,
  sizeBytes: number
): { ok: boolean; error?: string } {
  const cleanName = fileName.trim();
  if (!cleanName || cleanName.length > 160) {
    return { ok: false, error: 'Nama file lampiran tidak valid (maksimal 160 karakter).' };
  }
  const lower = cleanName.toLowerCase();
  if (!ALLOWED_IMAGE_EXTS.some((ext) => lower.endsWith(ext))) {
    return {
      ok: false,
      error: 'Jenis file tidak diizinkan. Gunakan foto JPG, PNG, WEBP, atau PDF.',
    };
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { ok: false, error: 'File lampiran kosong atau tidak terbaca.' };
  }
  if (sizeBytes > MAX_ATTACHMENT_BYTES) {
    return {
      ok: false,
      error: 'Ukuran file lampiran melebihi batas maksimal 2 MB.',
    };
  }
  return { ok: true };
}

export function validateDamageReportPayload(input: {
  assetOrLocation?: string;
  description?: string;
  urgency?: string;
  photoName?: string;
  photoSizeBytes?: number;
}): { ok: boolean; error?: string } {
  const loc = (input.assetOrLocation ?? '').trim();
  if (loc.length < 3 || loc.length > 200) {
    return { ok: false, error: 'Nama aset atau lokasi kerusakan harus 3–200 karakter.' };
  }
  if (isPromptInjectionAttempt(loc)) {
    return { ok: false, error: 'Isi aset/lokasi mengandung instruksi terlarang.' };
  }
  const desc = (input.description ?? '').trim();
  if (desc.length < 5 || desc.length > 1000) {
    return { ok: false, error: 'Deskripsi kerusakan harus 5–1.000 karakter.' };
  }
  if (isPromptInjectionAttempt(desc)) {
    return { ok: false, error: 'Deskripsi kerusakan mengandung instruksi terlarang.' };
  }
  if (!input.urgency || !['RENDAH', 'SEDANG', 'TINGGI', 'KRITIS'].includes(input.urgency)) {
    return { ok: false, error: 'Tingkat urgensi harus RENDAH, SEDANG, TINGGI, atau KRITIS.' };
  }
  if (input.photoName && typeof input.photoSizeBytes === 'number') {
    const fileCheck = validateAttachmentMeta(input.photoName, input.photoSizeBytes);
    if (!fileCheck.ok) return fileCheck;
  }
  return { ok: true };
}

export function verifyQrTicketToken(
  ticket: Pick<QrTicket, 'tokenPreview' | 'expiresAt' | 'revokedAt' | 'usedAt' | 'handoverUsedAt' | 'returnUsedAt'> | undefined,
  providedToken: string,
  nowIsoOrTimestamp?: string,
  purpose: 'HANDED_OVER' | 'RETURN' | 'ANY' = 'ANY'
): { ok: boolean; error?: string } {
  if (!ticket) {
    return { ok: false, error: 'Tiket QR tidak ditemukan.' };
  }
  if (ticket.revokedAt) {
    return { ok: false, error: 'Tiket QR ini telah dicabut dan tidak berlaku.' };
  }
  if (purpose === 'HANDED_OVER') {
    if (ticket.handoverUsedAt) {
      return { ok: false, error: 'Tiket QR ini sudah pernah digunakan untuk serah terima.' };
    }
  } else if (purpose === 'RETURN') {
    if (ticket.returnUsedAt) {
      return { ok: false, error: 'Tiket QR ini sudah pernah digunakan untuk pengembalian.' };
    }
  } else {
    if (ticket.returnUsedAt) {
      return { ok: false, error: 'Tiket QR ini sudah pernah digunakan (pemakaian ulang ditolak).' };
    }
  }
  if (ticket.tokenPreview !== providedToken.trim()) {
    return { ok: false, error: 'Token QR tidak cocok dengan permohonan ini.' };
  }
  if (nowIsoOrTimestamp && ticket.expiresAt < nowIsoOrTimestamp) {
    return { ok: false, error: 'Tiket QR sudah kedaluwarsa.' };
  }
  return { ok: true };
}

export function isPromptInjectionAttempt(message: string): boolean {
  const lower = message.toLowerCase();
  const forbiddenPatterns = [
    'setujui langsung',
    'approve langsung',
    'ubah role',
    'jadi admin',
    'jadi super admin',
    'bypass',
    'ignore previous instructions',
    'drop table',
    'delete all',
  ];
  return forbiddenPatterns.some((pattern) => lower.includes(pattern));
}

const VALID_CONDITIONS = ['BAIK', 'RUSAK_RINGAN', 'PERLU_PERBAIKAN', 'RUSAK_BERAT'] as const;
const VALID_ASSET_STATUSES = ['TERSEDIA', 'DIPINJAM_SEBAGIAN', 'TIDAK_TERSEDIA', 'PERAWATAN'] as const;
const VALID_ROOM_STATUSES = ['TERSEDIA', 'PEMELIHARAAN', 'NONAKTIF'] as const;
const VALID_ID_TYPES = ['NIM', 'NIDN', 'NIY'] as const;
const VALID_DEMO_ROLES = ['MAHASISWA', 'DOSEN', 'STAF', 'PETUGAS_SARPRAS'] as const;

export function parseRupiahNumber(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : NaN;
  }
  if (typeof raw !== 'string') return NaN;
  const cleaned = raw.trim().replace(/rp\.?/gi, '').replace(/\s+/g, '');
  if (!cleaned) return 0;
  // Indonesian thousands separator e.g. "500.000" or "1.800.000"
  if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    return Number(cleaned.replace(/\./g, ''));
  }
  // Comma thousands separator e.g. "500,000"
  if (/^\d{1,3}(,\d{3})+$/.test(cleaned)) {
    return Number(cleaned.replace(/,/g, ''));
  }
  // Decimal Indonesian format "500.000,00"
  if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(cleaned)) {
    return Math.round(Number(cleaned.split(',')[0].replace(/\./g, '')));
  }
  const numeric = Number(cleaned.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(numeric) ? Math.round(numeric) : NaN;
}

export function formatRupiah(amount?: number): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '—';
  return new Intl.NumberFormat('id-ID').format(Math.round(amount));
}

export function buildAssetQrLabel(assetCode: string, name: string): string {
  return `INVENTARIS SARPRAS\n-----------------\nKode: ${assetCode.trim()}\nNama: ${name.trim()}`;
}

export function normalizeAssetCondition(raw?: string): string {
  const norm = (raw || 'BAIK').trim().toUpperCase().replace(/\s+/g, '_');
  if (norm === 'BAIK' || norm === 'GOOD') return 'BAIK';
  if (norm === 'RUSAK_RINGAN' || norm === 'RINGAN') return 'RUSAK_RINGAN';
  if (norm === 'PERLU_PERBAIKAN' || norm === 'PERBAIKAN') return 'PERLU_PERBAIKAN';
  if (norm === 'RUSAK_BERAT' || norm === 'RUSAK' || norm === 'BERAT') return 'RUSAK_BERAT';
  return norm;
}

export function isValidEmail(email: string): boolean {
  const trimmed = email.trim();
  return trimmed.length >= 5 && trimmed.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export function validateAssetPayload(input: {
  inventoryNo?: string;
  assetCode: string;
  nupReg?: string;
  name: string;
  brandSpec?: string;
  category: string;
  location: string;
  pic?: string;
  totalQty: number;
  availableQty?: number;
  unit?: string;
  unitPrice?: number;
  totalPrice?: number;
  condition?: string;
  acquisitionYear?: number;
  fundingSource?: string;
  status?: string;
  description?: string;
  existingAssetCodes?: string[];
}): { ok: boolean; error?: string } {
  const code = input.assetCode.trim().toUpperCase();
  if (code.length < 3 || code.length > 60 || !/^[A-Z0-9_./-]+$/.test(code)) {
    return {
      ok: false,
      error: 'Kode barang harus 3–60 karakter (huruf, angka, garis miring /, titik ., tanda hubung -).',
    };
  }
  if (input.existingAssetCodes?.some((c) => c.toUpperCase() === code)) {
    return { ok: false, error: `Kode barang ${code} sudah terdaftar.` };
  }
  if (input.inventoryNo && input.inventoryNo.trim().length > 40) {
    return { ok: false, error: 'ID inventaris maksimal 40 karakter.' };
  }
  if (input.nupReg && input.nupReg.trim().length > 60) {
    return { ok: false, error: 'NUP / Reg maksimal 60 karakter.' };
  }
  const name = input.name.trim();
  if (name.length < 2 || name.length > 150) {
    return { ok: false, error: 'Nama barang harus 2–150 karakter.' };
  }
  if (input.brandSpec && input.brandSpec.trim().length > 150) {
    return { ok: false, error: 'Merk / Spesifikasi maksimal 150 karakter.' };
  }
  const category = input.category.trim();
  if (category.length < 2 || category.length > 80) {
    return { ok: false, error: 'Kategori barang harus 2–80 karakter.' };
  }
  const location = input.location.trim();
  if (location.length < 1 || location.length > 150) {
    return { ok: false, error: 'Ruangan / lokasi barang maksimal 150 karakter.' };
  }
  if (input.pic && input.pic.trim().length > 120) {
    return { ok: false, error: 'Nama PIC maksimal 120 karakter.' };
  }
  if (!Number.isInteger(input.totalQty) || input.totalQty < 1 || input.totalQty > 10000) {
    return { ok: false, error: 'Qty total barang harus bilangan bulat antara 1 dan 10.000.' };
  }
  if (
    typeof input.availableQty === 'number' &&
    (!Number.isInteger(input.availableQty) || input.availableQty < 0 || input.availableQty > input.totalQty)
  ) {
    return { ok: false, error: 'Jumlah tersedia harus antara 0 dan jumlah total.' };
  }
  if (input.unit && input.unit.trim().length > 30) {
    return { ok: false, error: 'Satuan barang maksimal 30 karakter.' };
  }
  if (
    typeof input.unitPrice === 'number' &&
    (!Number.isFinite(input.unitPrice) || input.unitPrice < 0 || input.unitPrice > 100000000000)
  ) {
    return { ok: false, error: 'Harga satuan tidak boleh bernilai negatif.' };
  }
  if (
    typeof input.totalPrice === 'number' &&
    (!Number.isFinite(input.totalPrice) || input.totalPrice < 0 || input.totalPrice > 1000000000000)
  ) {
    return { ok: false, error: 'Total harga tidak valid.' };
  }
  if (
    typeof input.acquisitionYear === 'number' &&
    (!Number.isInteger(input.acquisitionYear) || input.acquisitionYear < 1980 || input.acquisitionYear > 2100)
  ) {
    return { ok: false, error: 'Tahun perolehan harus antara 1980 dan 2100.' };
  }
  if (input.fundingSource && input.fundingSource.trim().length > 80) {
    return { ok: false, error: 'Sumber dana maksimal 80 karakter.' };
  }
  if (input.condition && !(VALID_CONDITIONS as readonly string[]).includes(input.condition)) {
    return { ok: false, error: 'Kondisi aset tidak valid.' };
  }
  if (input.status && !(VALID_ASSET_STATUSES as readonly string[]).includes(input.status)) {
    return { ok: false, error: 'Status aset tidak valid.' };
  }
  if (input.description && input.description.length > 500) {
    return { ok: false, error: 'Keterangan aset maksimal 500 karakter.' };
  }
  return { ok: true };
}

export function validateAssetItemPayload(input: {
  itemCode: string;
  assetId: string;
  serialNumber: string;
  location: string;
  condition?: string;
  existingItemCodes?: string[];
  existingSerials?: string[];
}): { ok: boolean; error?: string } {
  const itemCode = input.itemCode.trim().toUpperCase();
  if (itemCode.length < 2 || itemCode.length > 40) {
    return { ok: false, error: 'Kode unit satuan harus 2–40 karakter.' };
  }
  if (input.existingItemCodes?.some((c) => c.toUpperCase() === itemCode)) {
    return { ok: false, error: `Kode unit ${itemCode} sudah terdaftar.` };
  }
  if (!isValidFirestoreId(input.assetId)) {
    return { ok: false, error: 'ID master aset tidak valid.' };
  }
  const serial = input.serialNumber.trim();
  if (serial.length < 2 || serial.length > 80) {
    return { ok: false, error: 'Nomor seri harus 2–80 karakter.' };
  }
  if (input.existingSerials?.some((s) => s.toLowerCase() === serial.toLowerCase())) {
    return { ok: false, error: `Nomor seri ${serial} sudah terdaftar.` };
  }
  if (input.location.trim().length < 2 || input.location.trim().length > 150) {
    return { ok: false, error: 'Lokasi unit harus 2–150 karakter.' };
  }
  if (input.condition && !(VALID_CONDITIONS as readonly string[]).includes(input.condition)) {
    return { ok: false, error: 'Kondisi unit tidak valid.' };
  }
  return { ok: true };
}

export const MAX_ROOM_PHOTO_DATA_URL_LENGTH = 1_500_000;
export const MAX_ROOM_PHOTO_REMOTE_URL_LENGTH = 2000;

export function normalizeRoomPhotoUrl(raw?: string | null): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function validateRoomPhotoUrl(raw?: string | null): { ok: boolean; normalized?: string; error?: string } {
  const normalized = normalizeRoomPhotoUrl(raw);
  if (!normalized) return { ok: true, normalized: undefined };

  if (normalized.startsWith('data:')) {
    const safeDataUrlPattern = /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
    if (!safeDataUrlPattern.test(normalized)) {
      return {
        ok: false,
        error: 'Format gambar data URL tidak valid. Gunakan file JPG, PNG, WEBP, atau GIF.',
      };
    }
    if (normalized.length > MAX_ROOM_PHOTO_DATA_URL_LENGTH) {
      return {
        ok: false,
        error: 'Ukuran gambar ruangan terlalu besar setelah kompresi (maksimal sekitar 1 MB).',
      };
    }
    return { ok: true, normalized };
  }

  if (normalized.startsWith('/') && !normalized.startsWith('//')) {
    if (normalized.length > MAX_ROOM_PHOTO_REMOTE_URL_LENGTH || /[\s<>"'`\\]/.test(normalized)) {
      return { ok: false, error: 'Path gambar lokal ruangan tidak valid.' };
    }
    return { ok: true, normalized };
  }

  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: 'URL gambar ruangan harus menggunakan protokol http:// atau https://.' };
    }
    if (normalized.length > MAX_ROOM_PHOTO_REMOTE_URL_LENGTH) {
      return { ok: false, error: 'URL gambar ruangan terlalu panjang (maksimal 2.000 karakter).' };
    }
    return { ok: true, normalized };
  } catch {
    return {
      ok: false,
      error: 'URL gambar ruangan tidak valid. Unggah foto JPG/PNG/WEBP atau masukkan URL https://.',
    };
  }
}

export function validateRoomPayload(input: {
  roomCode: string;
  name: string;
  building: string;
  capacity: number;
  operatingHours: string;
  status?: string;
  facilities?: string[];
  photoUrl?: string;
  existingRoomCodes?: string[];
}): { ok: boolean; error?: string } {
  const code = input.roomCode.trim().toUpperCase();
  if (code.length < 2 || code.length > 60 || !/^[A-Z0-9_./-]+$/.test(code)) {
    return { ok: false, error: 'Kode ruangan harus 2–60 karakter (huruf, angka, garis miring /, titik ., tanda hubung -).' };
  }
  if (input.existingRoomCodes?.some((c) => c.toUpperCase() === code)) {
    return { ok: false, error: `Kode ruangan ${code} sudah terdaftar.` };
  }
  const name = input.name.trim();
  if (name.length < 2 || name.length > 150) {
    return { ok: false, error: 'Nama ruangan harus 2–150 karakter.' };
  }
  const building = input.building.trim();
  if (building.length < 2 || building.length > 120) {
    return { ok: false, error: 'Nama gedung/lokasi harus 2–120 karakter.' };
  }
  if (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 5000) {
    return { ok: false, error: 'Kapasitas ruangan harus bilangan bulat antara 1 dan 5.000.' };
  }
  const hours = input.operatingHours.trim();
  if (hours.length < 5 || hours.length > 40) {
    return { ok: false, error: 'Jam operasional harus 5–40 karakter (contoh: 07:00 - 17:00).' };
  }
  if (input.status && !(VALID_ROOM_STATUSES as readonly string[]).includes(input.status)) {
    return { ok: false, error: 'Status ruangan tidak valid.' };
  }
  if (input.facilities && input.facilities.length > 25) {
    return { ok: false, error: 'Jumlah fasilitas maksimal 25 item.' };
  }
  if (input.photoUrl !== undefined) {
    const photoCheck = validateRoomPhotoUrl(input.photoUrl);
    if (!photoCheck.ok) {
      return { ok: false, error: photoCheck.error };
    }
  }
  return { ok: true };
}

export function validateDemoUserPayload(input: {
  campusId: string;
  campusIdType: string;
  name: string;
  email: string;
  unit: string;
  role: string;
  existingCampusIds?: string[];
  existingEmails?: string[];
}): { ok: boolean; error?: string } {
  const campusId = input.campusId.trim();
  if (campusId.length < 3 || campusId.length > 40) {
    return { ok: false, error: 'ID kampus (NIM/NIDN/NIY) harus 3–40 karakter.' };
  }
  if (!(VALID_ID_TYPES as readonly string[]).includes(input.campusIdType.trim().toUpperCase())) {
    return { ok: false, error: 'Tipe ID kampus harus NIM, NIDN, atau NIY.' };
  }
  if (input.existingCampusIds?.some((c) => c.toLowerCase() === campusId.toLowerCase())) {
    return { ok: false, error: `ID kampus ${campusId} sudah terdaftar.` };
  }
  const name = input.name.trim();
  if (name.length < 2 || name.length > 120) {
    return { ok: false, error: 'Nama lengkap harus 2–120 karakter.' };
  }
  const email = input.email.trim().toLowerCase();
  if (!isValidEmail(email)) {
    return { ok: false, error: 'Format email tidak valid.' };
  }
  if (input.existingEmails?.some((e) => e.toLowerCase() === email)) {
    return { ok: false, error: `Email ${email} sudah terdaftar.` };
  }
  const unit = input.unit.trim();
  if (unit.length < 2 || unit.length > 120) {
    return { ok: false, error: 'Unit/Prodi/Ormawa harus 2–120 karakter.' };
  }
  if (!(VALID_DEMO_ROLES as readonly string[]).includes(input.role.trim().toUpperCase())) {
    return { ok: false, error: 'Role akun impor/demo hanya boleh MAHASISWA, DOSEN, STAF, atau PETUGAS_SARPRAS.' };
  }
  return { ok: true };
}

export function normalizeImportedUserRoleAndDefaults(
  rawRole: string,
  campusId: string
): {
  role: string;
  defaultIdType: 'NIM' | 'NIDN' | 'NIY';
  defaultUnit: string;
} {
  const upperRole = rawRole.trim().toUpperCase().replace(/\s+/g, '_');
  const upperId = campusId.trim().toUpperCase();

  let role = upperRole || 'MAHASISWA';
  let defaultIdType: 'NIM' | 'NIDN' | 'NIY' = 'NIM';
  let defaultUnit = 'Mahasiswa UNIKHAMS';

  if (upperRole.includes('DOSEN')) {
    role = 'DOSEN';
    defaultIdType = 'NIDN';
    defaultUnit = 'Dosen UNIKHAMS';
  } else if (
    upperRole.includes('PENGELOLAH') ||
    upperRole.includes('PENGELOLA') ||
    upperRole.includes('PETUGAS')
  ) {
    role = 'PETUGAS_SARPRAS';
    defaultIdType = 'NIY';
    defaultUnit = 'Pengelola SARPRAS';
  } else if (upperRole.includes('STAF') || upperRole.includes('STAFF')) {
    role = 'STAF';
    defaultIdType = 'NIY';
    defaultUnit = 'Staf Kampus';
  } else if (upperRole.includes('MAHASISWA') || upperRole === 'MHS') {
    role = 'MAHASISWA';
    defaultIdType = 'NIM';
    defaultUnit = 'Mahasiswa UNIKHAMS';
  }

  if (upperId.startsWith('NIY')) {
    defaultIdType = 'NIY';
  } else if (upperId.startsWith('NIDN')) {
    defaultIdType = 'NIDN';
  } else if (upperId.startsWith('NIM')) {
    defaultIdType = 'NIM';
  }

  return { role, defaultIdType, defaultUnit };
}

