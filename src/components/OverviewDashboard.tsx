import { AlertTriangle, ArrowRight, CheckCircle2, ShieldCheck } from 'lucide-react';
import {
  Asset,
  BorrowRequest,
  DamageReport,
  DashboardRole,
  NavSection,
  ProcurementRequest,
  Room,
  RoomBooking,
} from '../types/sarpras';
import { CAMPUS_IDENTITY } from '../config/campusIdentity';
import { canAccessSection } from '../utils/navigationAccess';
import {
  BookingStatusText,
  BorrowStatusText,
  DamageStatusText,
  ProcurementStatusText,
  UrgencyText,
  channelLabel,
  roleLabel,
} from './StatusText';

interface OverviewDashboardProps {
  activeRole: DashboardRole;
  borrowRequests: BorrowRequest[];
  bookings: RoomBooking[];
  assets: Asset[];
  rooms: Room[];
  damageReports: DamageReport[];
  procurements: ProcurementRequest[];
  onNavigate: (section: NavSection) => void;
  onInspectBorrow: (id: string) => void;
}

export function OverviewDashboard({
  activeRole,
  borrowRequests,
  bookings,
  assets,
  rooms,
  damageReports,
  procurements,
  onNavigate,
  onInspectBorrow,
}: OverviewDashboardProps) {
  const pendingBorrowings = borrowRequests.filter((r) => r.status === 'PENDING_REVIEW');
  const activeBorrowings = borrowRequests.filter(
    (r) => r.status === 'APPROVED' || r.status === 'HANDED_OVER'
  );
  const overdueBorrowings = borrowRequests.filter((r) => r.status === 'OVERDUE');
  const pendingBookings = bookings.filter((b) => b.status === 'PENDING_REVIEW');
  const openDamages = damageReports.filter((d) => d.status !== 'CLOSED');
  const pendingProcurements = procurements.filter((p) => p.status === 'PENDING_REVIEW');

  const totalUnits = assets.reduce((acc, a) => acc + a.totalQty, 0);
  const availableUnits = assets.reduce((acc, a) => acc + a.availableQty, 0);
  const totalValuation = assets.reduce(
    (acc, a) => acc + (a.totalPrice ?? (a.unitPrice ?? 0) * a.totalQty),
    0
  );
  const maintenanceAssetsCount = assets.filter(
    (a) => a.status === 'PERAWATAN' || a.condition !== 'BAIK'
  ).length;
  const availableRooms = rooms.filter((r) => r.status === 'TERSEDIA').length;
  const highPriorityDamages = openDamages.filter(
    (d) => d.urgency === 'KRITIS' || d.urgency === 'TINGGI'
  ).length;
  const todayLabel = new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());

  return (
    <div className="space-y-6">
      {/* Intro & Role Context */}
      <div className="glass-panel rounded-2xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-end justify-between gap-5">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/10 px-2.5 py-1 text-emerald-300 border border-emerald-300/20">
              <CheckCircle2 className="w-3.5 h-3.5" /> Sistem operasional
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/10 px-2.5 py-1 text-amber-200 border border-amber-300/20">
              <ShieldCheck className="w-3.5 h-3.5" /> {roleLabel(activeRole)}
            </span>
          </div>
          <h2 className="mt-1 text-2xl sm:text-3xl font-display font-bold tracking-tight text-white">
            Ikhtisar Layanan SARPRAS Kampus
          </h2>
          <p className="mt-1 text-xs text-slate-300/75">
            {CAMPUS_IDENTITY.name} · {CAMPUS_IDENTITY.address} · {CAMPUS_IDENTITY.sarprasHeadTitle}:{' '}
            {CAMPUS_IDENTITY.sarprasHeadName}
          </p>
          <p className="mt-2 text-xs text-emerald-200/65 capitalize">Pembaruan hari ini · {todayLabel}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('borrowings')}
            className="px-4 py-2 text-xs font-semibold btn-gold rounded-lg whitespace-nowrap shrink-0"
          >
            Tinjau Permohonan
          </button>
          {canAccessSection(activeRole, 'procurement') && (
            <button
              type="button"
              onClick={() => onNavigate('procurement')}
              className="px-4 py-2 text-xs font-medium btn-glass rounded-lg whitespace-nowrap shrink-0"
            >
              Pengadaan ({pendingProcurements.length} ACC)
            </button>
          )}
        </div>
      </div>

      {/* Interactive KPI Strip — dark emerald glass surface, subtle dividers, tabular-nums */}
      <div className="grid grid-cols-2 lg:grid-cols-5 glass-panel rounded-xl overflow-hidden divide-y lg:divide-y-0 lg:divide-x divide-emerald-500/15">
        <button
          type="button"
          onClick={() => onNavigate('borrowings')}
          className="kpi-card p-5 text-left hover:bg-emerald-500/10 transition-colors"
        >
          <div className="text-xs font-medium text-slate-300/85">Menunggu Persetujuan</div>
          <div className="mt-2 text-3xl font-display font-bold text-amber-300 tabular-nums">
            {pendingBorrowings.length + pendingBookings.length}
          </div>
          <div className="mt-1 text-xs text-amber-300/90 tabular-nums">
            {pendingBorrowings.length} pinjaman · {pendingBookings.length} ruang
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('borrowings')}
          className="kpi-card p-5 text-left hover:bg-emerald-500/10 transition-colors"
        >
          <div className="text-xs font-medium text-slate-300/85">Transaksi Berjalan</div>
          <div className="mt-2 text-3xl font-display font-bold text-emerald-400 tabular-nums">
            {activeBorrowings.length}
          </div>
          <div className="mt-1 text-xs text-emerald-300/85">Siap serah terima &amp; dipinjam</div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('borrowings')}
          className="kpi-card p-5 text-left hover:bg-emerald-500/10 transition-colors"
        >
          <div className="text-xs font-medium text-slate-300/85">Pengembalian Terlambat</div>
          <div
            className={`mt-2 text-3xl font-display font-bold tabular-nums ${
              overdueBorrowings.length > 0 ? 'text-amber-400' : 'text-emerald-300'
            }`}
          >
            {overdueBorrowings.length}
          </div>
          <div
            className={`mt-1 text-xs ${
              overdueBorrowings.length > 0 ? 'text-amber-300/90' : 'text-emerald-300/80'
            }`}
          >
            {overdueBorrowings.length > 0 ? 'Perlu tindak lanjut petugas' : 'Tidak ada keterlambatan'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('assets')}
          className="kpi-card p-5 text-left hover:bg-emerald-500/10 transition-colors"
        >
          <div className="text-xs font-medium text-slate-300/85">Unit Aset Tersedia / Total</div>
          <div className="mt-2 text-3xl font-display font-bold text-slate-50 tabular-nums">
            {availableUnits}/{totalUnits}
          </div>
          <div className="mt-1 text-xs text-emerald-400 tabular-nums">
            Ruang siap pakai: {availableRooms} dari {rooms.length}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('damage')}
          className="kpi-card p-5 text-left col-span-2 lg:col-span-1 hover:bg-emerald-500/10 transition-colors"
        >
          <div className="text-xs font-medium text-slate-300/85">Tiket Kerusakan Aktif</div>
          <div className="mt-2 text-3xl font-display font-bold text-amber-300 tabular-nums">
            {openDamages.length}
          </div>
          <div className="mt-1 inline-flex items-center gap-1 text-xs text-amber-300/90 tabular-nums">
            {highPriorityDamages > 0 && <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
            <span>{highPriorityDamages} prioritas tinggi</span>
          </div>
        </button>
      </div>

      {/* Role-specific guidance banner */}
      {activeRole === 'PIMPINAN' && (
        <div className="p-4 glass-panel-gold rounded-xl text-sm text-slate-200 flex flex-wrap items-center justify-between gap-3">
          <span>
            <span className="font-semibold text-amber-300">Mode Akses Pimpinan:</span> Anda dapat
            memantau seluruh antrean, mengekspor laporan, serta memberikan ACC/persetujuan usulan
            pengadaan barang baru ({pendingProcurements.length} menunggu ACC).
          </span>
          <button
            type="button"
            onClick={() => onNavigate('procurement')}
            className="px-3 py-1.5 text-xs font-semibold btn-gold rounded-lg whitespace-nowrap shrink-0"
          >
            Buka Pengadaan Barang
          </button>
        </div>
      )}

      {/* Main 2-column operational panels */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Left 2 cols: Antrean Permohonan & Jadwal Ruangan */}
        <div className="xl:col-span-2 space-y-6">
          <section className="glass-panel-gold rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-emerald-500/15 flex items-center justify-between gap-4">
              <div>
                <h3 className="font-display font-semibold text-base text-amber-300">
                  Antrean Permohonan Peminjaman
                </h3>
                <p className="text-xs text-slate-300/75">
                  Permohonan masuk dari WhatsApp, Telegram, atau form manual
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('borrowings')}
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-300 hover:text-amber-200 whitespace-nowrap shrink-0"
              >
                Lihat semua
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="p-3 sm:p-4 space-y-2.5">
              {(() => {
                const queue = borrowRequests
                  .filter(
                    (r) =>
                      r.status === 'PENDING_REVIEW' ||
                      r.status === 'OVERDUE' ||
                      r.status === 'APPROVED'
                  )
                  .slice(0, 5);
                if (queue.length === 0) {
                  return (
                    <div className="px-5 py-8 text-center text-xs text-slate-400">
                      Tidak ada antrean peminjaman yang memerlukan tindakan saat ini.
                    </div>
                  );
                }
                return queue.map((req) => (
                  <div
                    key={req.id}
                    className="glass-row rounded-lg px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300/80">
                        <span className="font-mono font-medium text-slate-200">{req.requestNo}</span>
                        <span aria-hidden="true">·</span>
                        <span>{channelLabel(req.channelSource)}</span>
                        <span aria-hidden="true">·</span>
                        <BorrowStatusText status={req.status} />
                      </div>
                      <div className="font-semibold text-sm text-white truncate">
                        {req.requesterName} — {req.requesterUnit}
                      </div>
                      <div className="text-xs text-slate-300/75">
                        {req.items.map((i) => `${i.qty}x ${i.assetName}`).join(', ')} ·{' '}
                        <span className="font-mono tabular-nums text-emerald-300/90">{req.startAt}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onInspectBorrow(req.id)}
                      className="self-start sm:self-center px-3.5 py-1.5 text-xs font-medium btn-glass-gold rounded-lg whitespace-nowrap shrink-0"
                    >
                      Buka Detail
                    </button>
                  </div>
                ));
              })()}
            </div>
          </section>

          {/* Room Schedule Snapshot */}
          <section className="glass-panel rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-emerald-500/15 flex items-center justify-between gap-4">
              <div>
                <h3 className="font-display font-semibold text-base text-amber-300">
                  Jadwal Booking Ruangan Terkini
                </h3>
                <p className="text-xs text-slate-300/75">
                  Penguncian slot otomatis mencegah jadwal bentrok
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('rooms')}
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-300 hover:text-amber-200 whitespace-nowrap shrink-0"
              >
                Kelola ruangan
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[540px] text-left text-sm">
                <thead className="bg-emerald-950/50 border-b border-emerald-500/15 text-xs text-emerald-200/80 font-medium">
                  <tr>
                    <th className="px-5 py-3">Ruangan</th>
                    <th className="px-5 py-3">Tanggal &amp; Jam</th>
                    <th className="px-5 py-3">Pemohon</th>
                    <th className="px-5 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-500/12">
                  {bookings.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-5 py-8 text-center text-xs text-slate-400">
                        Belum ada jadwal booking ruangan tercatat.
                      </td>
                    </tr>
                  ) : (
                    bookings.slice(0, 4).map((b) => (
                      <tr
                        key={b.id}
                        onClick={() => onNavigate('rooms')}
                        className="hover:bg-emerald-500/10 cursor-pointer transition-colors"
                      >
                        <td className="px-5 py-3 font-medium text-white">{b.roomName}</td>
                        <td className="px-5 py-3 font-mono text-xs text-emerald-300/90 tabular-nums whitespace-nowrap">
                          {b.date} · {b.startTime}–{b.endTime}
                        </td>
                        <td className="px-5 py-3 text-slate-200">
                          <div>{b.requesterName}</div>
                          <div className="text-xs text-slate-400">{b.requesterUnit}</div>
                        </td>
                        <td className="px-5 py-3">
                          <BookingStatusText status={b.status} />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        {/* Right 1 col: Damage Reports & Inventory/Procurement Summary */}
        <div className="space-y-6">
          <section className="glass-panel-gold rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-emerald-500/15 flex items-center justify-between gap-4">
              <div>
                <h3 className="font-display font-semibold text-base text-amber-300">
                  Laporan Kerusakan
                </h3>
                <p className="text-xs text-slate-300/75">
                  Tiket aktif yang perlu penugasan atau verifikasi
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('damage')}
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-300 hover:text-amber-200 whitespace-nowrap shrink-0"
              >
                Semua
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="p-3 sm:p-4 space-y-2.5">
              {openDamages.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  Tidak ada laporan kerusakan aktif saat ini.
                </div>
              ) : (
                openDamages.slice(0, 4).map((dmg) => (
                  <button
                    key={dmg.id}
                    type="button"
                    onClick={() => onNavigate('damage')}
                    className="w-full text-left glass-row rounded-lg p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono text-slate-300/80">{dmg.reportNo}</span>
                      <UrgencyText urgency={dmg.urgency} />
                    </div>
                    <div className="text-sm font-semibold text-white">{dmg.assetOrLocation}</div>
                    <p className="text-xs text-slate-300/75 line-clamp-2">{dmg.description}</p>
                    <div className="pt-1 flex items-center justify-between gap-2 text-xs">
                      <DamageStatusText status={dmg.status} />
                      <span className="text-slate-400 truncate">
                        {dmg.assignedToName ? `Petugas: ${dmg.assignedToName}` : 'Belum ditugaskan'}
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>
          </section>

          <section className="glass-panel rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-emerald-500/15 flex items-center justify-between gap-4">
              <div>
                <h3 className="font-display font-semibold text-base text-amber-300">
                  Inventaris &amp; Pengadaan
                </h3>
                <p className="text-xs text-slate-300/75">Ringkasan nilai aset tercatat &amp; usulan RKAT</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('assets')}
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-300 hover:text-amber-200 whitespace-nowrap shrink-0"
              >
                Master Aset
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="p-5 border-b border-emerald-500/15 grid grid-cols-2 gap-4">
              <div>
                <div className="text-xs text-slate-400">Nilai Aset Tercatat</div>
                <div className="mt-1 text-sm font-semibold text-amber-200 tabular-nums">
                  Rp {totalValuation.toLocaleString('id-ID')}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Perlu Perawatan</div>
                <div className="mt-1 text-sm font-semibold text-emerald-300 tabular-nums">
                  {maintenanceAssetsCount} Jenis Aset
                </div>
              </div>
            </div>

            {canAccessSection(activeRole, 'procurement') && (
              <div className="p-3 sm:p-4 space-y-2.5">
                {procurements.length === 0 ? (
                  <div className="p-5 text-center text-xs text-slate-400">
                    Belum ada usulan pengadaan barang.
                  </div>
                ) : (
                  procurements.slice(0, 3).map((proc) => (
                    <button
                      key={proc.id}
                      type="button"
                      onClick={() => onNavigate('procurement')}
                      className="w-full text-left glass-row rounded-lg px-4 py-3 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono text-slate-300/80">{proc.procurementNo}</span>
                        <ProcurementStatusText status={proc.status} />
                      </div>
                      <div className="text-sm font-semibold text-white truncate">
                        {proc.requesterUnit}
                      </div>
                      <div className="text-xs text-slate-300/75 tabular-nums">
                        {proc.items.length} item · Rp {proc.totalEstimatedCost.toLocaleString('id-ID')}
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
