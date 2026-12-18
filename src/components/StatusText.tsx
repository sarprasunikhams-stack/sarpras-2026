import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ShieldAlert,
  Wrench,
  XCircle,
} from 'lucide-react';
import {
  AccountStatus,
  AssetStatus,
  BookingStatus,
  BorrowStatus,
  ChannelSource,
  DamageStatus,
  DamageUrgency,
  DashboardRole,
  ProcurementStatus,
  ProcurementUrgency,
  UserRole,
} from '../types/sarpras';

export function roleLabel(role: UserRole | DashboardRole): string {
  switch (role) {
    case 'MAHASISWA':
      return 'Mahasiswa';
    case 'DOSEN':
      return 'Dosen';
    case 'STAF':
      return 'Pegawai / Staf';
    case 'PETUGAS_SARPRAS':
      return 'Petugas SARPRAS';
    case 'ADMIN_SARPRAS':
      return 'Admin SARPRAS';
    case 'PIMPINAN':
      return 'Pimpinan';
    case 'SUPER_ADMIN':
      return 'Super Admin';
  }
}

export function channelLabel(channel: ChannelSource): string {
  switch (channel) {
    case 'WHATSAPP':
      return 'WhatsApp';
    case 'TELEGRAM':
      return 'Telegram';
    case 'DASHBOARD_FALLBACK':
      return 'Input Dashboard';
  }
}

export function BorrowStatusText({
  status,
  compact = false,
}: {
  status: BorrowStatus;
  compact?: boolean;
}) {
  const layoutClass = compact
    ? 'inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] leading-tight font-medium max-w-[135px]'
    : 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap';

  switch (status) {
    case 'PENDING_REVIEW':
      return (
        <span className={`${layoutClass} bg-amber-500/12 border border-amber-400/35 text-amber-300`}>
          <Clock className="w-3.5 h-3.5 shrink-0" />
          Menunggu Persetujuan
        </span>
      );
    case 'APPROVED':
      return (
        <span className={`${layoutClass} bg-emerald-500/15 border border-emerald-400/35 text-emerald-300`}>
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Disetujui (Siap Serah Terima)
        </span>
      );
    case 'HANDED_OVER':
      return (
        <span className={`${layoutClass} bg-teal-500/15 border border-teal-400/35 text-teal-300`}>
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Sedang Dipinjam
        </span>
      );
    case 'OVERDUE':
      return (
        <span className={`${layoutClass} bg-amber-600/18 border border-amber-400/45 text-amber-200`}>
          <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
          Terlambat Kembali
        </span>
      );
    case 'RETURNED':
      return (
        <span className={`${layoutClass} bg-slate-500/15 border border-slate-400/25 text-slate-300`}>
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Selesai Dikembalikan
        </span>
      );
    case 'REJECTED':
      return (
        <span className={`${layoutClass} bg-rose-500/15 border border-rose-400/35 text-rose-300`}>
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          Ditolak
        </span>
      );
  }
}

export function BookingStatusText({ status }: { status: BookingStatus }) {
  switch (status) {
    case 'PENDING_REVIEW':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-500/12 border border-amber-400/35 text-amber-300 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          Menunggu Persetujuan
        </span>
      );
    case 'APPROVED':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Disetujui (Siap Check-in)
        </span>
      );
    case 'CHECKED_IN':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-teal-500/15 border border-teal-400/35 text-teal-300 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Sedang Digunakan
        </span>
      );
    case 'COMPLETED':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-500/15 border border-slate-400/25 text-slate-300 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Selesai Digunakan
        </span>
      );
    case 'REJECTED':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-rose-500/15 border border-rose-400/35 text-rose-300 whitespace-nowrap">
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          Ditolak
        </span>
      );
    case 'CANCELLED':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-500/15 border border-slate-400/25 text-slate-400 whitespace-nowrap">
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          Dibatalkan
        </span>
      );
  }
}

export function AssetStatusText({ status }: { status: AssetStatus }) {
  switch (status) {
    case 'TERSEDIA':
      return <span className="text-xs font-medium text-emerald-300 whitespace-nowrap">Tersedia Penuh</span>;
    case 'DIPINJAM_SEBAGIAN':
      return <span className="text-xs font-medium text-amber-300 whitespace-nowrap">Dipinjam Sebagian</span>;
    case 'TIDAK_TERSEDIA':
      return <span className="text-xs font-medium text-rose-300 whitespace-nowrap">Stok Kosong</span>;
    case 'PERAWATAN':
      return <span className="text-xs font-medium text-slate-300 whitespace-nowrap">Dalam Perawatan</span>;
  }
}

export function DamageStatusText({ status }: { status: DamageStatus }) {
  switch (status) {
    case 'OPEN':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-rose-500/15 border border-rose-400/35 text-rose-300 whitespace-nowrap">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          Laporan Baru
        </span>
      );
    case 'ASSIGNED':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-500/15 border border-amber-400/35 text-amber-300 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          Petugas Ditugaskan
        </span>
      );
    case 'IN_PROGRESS':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 whitespace-nowrap">
          <Wrench className="w-3.5 h-3.5 shrink-0" />
          Dalam Perbaikan
        </span>
      );
    case 'VERIFICATION':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-500/15 border border-amber-400/35 text-amber-300 whitespace-nowrap">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
          Menunggu Verifikasi
        </span>
      );
    case 'CLOSED':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Selesai &amp; Ditutup
        </span>
      );
  }
}

export function UrgencyText({ urgency }: { urgency: DamageUrgency }) {
  switch (urgency) {
    case 'KRITIS':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-rose-500/18 border border-rose-400/40 text-rose-300 whitespace-nowrap">
          Kritis
        </span>
      );
    case 'TINGGI':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-amber-500/15 border border-amber-400/35 text-amber-300 whitespace-nowrap">
          Tinggi
        </span>
      );
    case 'SEDANG':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-amber-500/10 border border-amber-400/25 text-amber-200 whitespace-nowrap">
          Sedang
        </span>
      );
    case 'RENDAH':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-slate-500/15 border border-slate-400/25 text-slate-300 whitespace-nowrap">
          Rendah
        </span>
      );
  }
}

export function ProcurementStatusText({ status }: { status: ProcurementStatus }) {
  switch (status) {
    case 'PENDING_REVIEW':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-500/12 border border-amber-400/35 text-amber-300 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          Menunggu ACC Pimpinan
        </span>
      );
    case 'APPROVED':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Disetujui (ACC Pimpinan)
        </span>
      );
    case 'COMPLETED':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-teal-500/15 border border-teal-400/35 text-teal-300 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Terealisasi (Masuk Aset)
        </span>
      );
    case 'REJECTED':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-rose-500/15 border border-rose-400/35 text-rose-300 whitespace-nowrap">
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          Ditolak / Revisi
        </span>
      );
  }
}

export function ProcurementUrgencyText({ urgency }: { urgency: ProcurementUrgency }) {
  switch (urgency) {
    case 'PRIORITAS':
      return <span className="text-xs font-semibold text-rose-300 whitespace-nowrap">Prioritas</span>;
    case 'TINGGI':
      return <span className="text-xs font-semibold text-amber-300 whitespace-nowrap">Tinggi</span>;
    case 'SEDANG':
      return <span className="text-xs font-medium text-amber-200 whitespace-nowrap">Sedang</span>;
    case 'RENDAH':
      return <span className="text-xs font-medium text-slate-300 whitespace-nowrap">Rendah</span>;
  }
}

export function AccountStatusText({ status }: { status: AccountStatus }) {
  switch (status) {
    case 'ACTIVE':
      return <span className="text-xs font-medium text-emerald-300 whitespace-nowrap">Aktif</span>;
    case 'PENDING_ACTIVATION':
      return <span className="text-xs font-medium text-amber-300 whitespace-nowrap">Menunggu Aktivasi</span>;
    case 'SUSPENDED':
      return <span className="text-xs font-medium text-rose-300 whitespace-nowrap">Dinonaktifkan</span>;
  }
}
