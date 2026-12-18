import React, { useState } from 'react';
import {
  ArchiveRestore,
  CloudUpload,
  Download,
  FileText,
  Printer,
  Upload,
} from 'lucide-react';
import {
  Asset,
  AssetItem,
  AuditLogEntry,
  BorrowRequest,
  CampusUser,
  DamageReport,
  DashboardRole,
  ProcurementRequest,
  Room,
  RoomBooking,
} from '../types/sarpras';
import {
  ReportCategory,
  SarprasBackupBundle,
  buildOperationalCsvReport,
  createSarprasBackupBundle,
  filterByDateRange,
  validateAndVerifyBackupBundle,
} from '../utils/backupReportEngine';
import { downloadOperationalReportPdf, downloadAllBorrowLettersAndQrsPdf } from '../utils/borrowPdfGenerator';
import {
  type SupabaseCsvExportResult,
  exportCsvReportToSupabase,
} from '../services/supabaseService';
import { CAMPUS_IDENTITY } from '../config/campusIdentity';
import {
  BookingStatusText,
  BorrowStatusText,
  DamageStatusText,
  ProcurementStatusText,
  UrgencyText,
  roleLabel,
} from './StatusText';

interface ReportsAuditViewProps {
  activeRole: DashboardRole;
  actorName: string;
  actorUid?: string;
  supabaseConfigured?: boolean;
  users: CampusUser[];
  borrowRequests: BorrowRequest[];
  bookings: RoomBooking[];
  assets: Asset[];
  assetItems: AssetItem[];
  rooms: Room[];
  damageReports: DamageReport[];
  procurements: ProcurementRequest[];
  auditLogs: AuditLogEntry[];
  onRecordExport: (reportType: string) => Promise<void> | void;
  onServerExportBackup?: () => Promise<{ ok: boolean; bundle?: SarprasBackupBundle; error?: string }>;
  onServerVerifyRestore?: (
    rawJsonText: string
  ) => Promise<{ ok: boolean; bundle?: SarprasBackupBundle; error?: string }>;
  onRestoreBackup: (bundle: SarprasBackupBundle) => Promise<string> | string;
}

export function ReportsAuditView({
  activeRole,
  actorName,
  supabaseConfigured = false,
  users,
  borrowRequests,
  bookings,
  assets,
  assetItems,
  rooms,
  damageReports,
  procurements,
  auditLogs,
  onRecordExport,
  onServerExportBackup,
  onServerVerifyRestore,
  onRestoreBackup,
}: ReportsAuditViewProps) {
  const [reportCategory, setReportCategory] = useState<ReportCategory>('PEMINJAMAN');
  const [unitFilter, setUnitFilter] = useState('SEMUA');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [auditFilter, setAuditFilter] = useState('SEMUA');
  const [auditSearch, setAuditSearch] = useState('');
  const [backupMessage, setBackupMessage] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [csvSupabaseStatus, setCsvSupabaseStatus] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [pendingRestoreBundle, setPendingRestoreBundle] = useState<SarprasBackupBundle | null>(null);
  const [isBusyBackup, setIsBusyBackup] = useState(false);
  const [isBusyCsvSupabase, setIsBusyCsvSupabase] = useState(false);

  const canExport =
    activeRole === 'ADMIN_SARPRAS' || activeRole === 'PIMPINAN' || activeRole === 'SUPER_ADMIN';
  const canBackupRestore = activeRole === 'ADMIN_SARPRAS' || activeRole === 'SUPER_ADMIN';
  const supportsUnitFilter =
    reportCategory === 'PEMINJAMAN' ||
    reportCategory === 'BOOKING_RUANG' ||
    reportCategory === 'PENGADAAN';

  const units = [
    'SEMUA',
    ...Array.from(
      new Set([
        ...borrowRequests.map((r) => r.requesterUnit),
        ...bookings.map((b) => b.requesterUnit),
        ...procurements.map((p) => p.requesterUnit),
      ])
    ).filter(Boolean),
  ];

  const filteredRequests = filterByDateRange(
    borrowRequests.filter((r) => unitFilter === 'SEMUA' || r.requesterUnit === unitFilter),
    (r) => r.createdAt || r.startAt,
    startDate,
    endDate
  );

  const filteredBookings = filterByDateRange(
    bookings.filter((b) => unitFilter === 'SEMUA' || b.requesterUnit === unitFilter),
    (b) => b.date,
    startDate,
    endDate
  );

  const filteredProcurements = filterByDateRange(
    procurements.filter((p) => unitFilter === 'SEMUA' || p.requesterUnit === unitFilter),
    (p) => p.createdAt,
    startDate,
    endDate
  );

  const filteredDamages = filterByDateRange(
    damageReports,
    (d) => d.createdAt,
    startDate,
    endDate
  );

  const filteredAudit = filterByDateRange(
    auditLogs.filter((a) => {
      const matchType = auditFilter === 'SEMUA' || a.entityType === auditFilter;
      const q = auditSearch.trim().toLowerCase();
      const matchSearch =
        !q ||
        a.actorName.toLowerCase().includes(q) ||
        a.action.toLowerCase().includes(q) ||
        a.entityId.toLowerCase().includes(q) ||
        a.summary.toLowerCase().includes(q);
      return matchType && matchSearch;
    }),
    (a) => a.timestamp,
    startDate,
    endDate
  );

  const handleExportCsv = () => {
    if (!canExport) return;
    const { filename, csvContent, rowCount } = buildOperationalCsvReport(reportCategory, {
      borrowRequests: filteredRequests,
      bookings: filteredBookings,
      assets,
      damageReports: filteredDamages,
      procurements: filteredProcurements,
      auditLogs: filteredAudit,
    });

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);

    void onRecordExport(`Ekspor CSV ${reportCategory} (${rowCount} baris)`);
  };

  const handleDownloadPdfReport = () => {
    if (!canExport) return;
    const periodLabel =
      startDate || endDate ? `${startDate || 'Awal'} s/d ${endDate || 'Sekarang'}` : 'Semua Periode';

    if (reportCategory === 'PEMINJAMAN') {
      downloadOperationalReportPdf({
        title: 'Rekap Peminjaman Aset',
        periodLabel,
        unitLabel: unitFilter,
        generatedBy: actorName,
        metrics: [
          { label: 'Total Permohonan', value: filteredRequests.length },
          { label: 'Disetujui/Dipinjam', value: filteredRequests.filter((r) => ['APPROVED', 'HANDED_OVER', 'RETURNED'].includes(r.status)).length },
          { label: 'Menunggu Review', value: filteredRequests.filter((r) => r.status === 'PENDING_REVIEW').length },
          { label: 'Ditolak', value: filteredRequests.filter((r) => r.status === 'REJECTED').length },
        ],
        columns: ['No Permohonan', 'Pemohon', 'Unit', 'Barang', 'Mulai', 'Status'],
        rows: filteredRequests.map((r) => [
          r.requestNo,
          r.requesterName,
          r.requesterUnit,
          r.items.map((i) => `${i.qty}x ${i.assetName}`).join(', '),
          r.startAt,
          r.status,
        ]),
      });
    } else if (reportCategory === 'BOOKING_RUANG') {
      downloadOperationalReportPdf({
        title: 'Rekap Booking Ruangan',
        periodLabel,
        unitLabel: unitFilter,
        generatedBy: actorName,
        metrics: [
          { label: 'Total Booking', value: filteredBookings.length },
          { label: 'Disetujui', value: filteredBookings.filter((b) => b.status === 'APPROVED').length },
          { label: 'Menunggu', value: filteredBookings.filter((b) => b.status === 'PENDING_REVIEW').length },
          { label: 'Batal / Tolak', value: filteredBookings.filter((b) => b.status === 'CANCELLED' || b.status === 'REJECTED').length },
        ],
        columns: ['No Booking', 'Ruangan', 'Pemohon', 'Tanggal', 'Jam', 'Status'],
        rows: filteredBookings.map((b) => [
          b.bookingNo,
          b.roomName,
          b.requesterName,
          b.date,
          `${b.startTime}-${b.endTime}`,
          b.status,
        ]),
      });
    } else if (reportCategory === 'INVENTARIS_ASET') {
      downloadOperationalReportPdf({
        title: 'Inventaris Master Aset',
        periodLabel,
        unitLabel: 'Semua Ruangan',
        generatedBy: actorName,
        metrics: [
          { label: 'Jenis Aset', value: assets.length },
          { label: 'Total Unit', value: assets.reduce((acc, a) => acc + a.totalQty, 0) },
          { label: 'Unit Tersedia', value: assets.reduce((acc, a) => acc + a.availableQty, 0) },
          { label: 'Perlu Perhatian', value: assets.filter((a) => a.condition !== 'BAIK').length },
        ],
        columns: ['Kode Barang', 'Nama Barang', 'Kategori', 'Ruangan', 'Tersedia/Total', 'Kondisi'],
        rows: assets.map((a) => [
          a.assetCode,
          a.name,
          a.category,
          a.location,
          `${a.availableQty}/${a.totalQty}`,
          a.condition,
        ]),
      });
    } else if (reportCategory === 'KERUSAKAN') {
      downloadOperationalReportPdf({
        title: 'Rekap Laporan Kerusakan',
        periodLabel,
        unitLabel: 'Seluruh Kampus',
        generatedBy: actorName,
        metrics: [
          { label: 'Total Laporan', value: filteredDamages.length },
          { label: 'Terbuka / Proses', value: filteredDamages.filter((d) => d.status !== 'CLOSED').length },
          { label: 'Selesai Ditutup', value: filteredDamages.filter((d) => d.status === 'CLOSED').length },
          { label: 'Urgensi Tinggi/Kritis', value: filteredDamages.filter((d) => d.urgency === 'TINGGI' || d.urgency === 'KRITIS').length },
        ],
        columns: ['No Tiket', 'Aset / Lokasi', 'Pelapor', 'Urgensi', 'Teknisi', 'Status'],
        rows: filteredDamages.map((d) => [
          d.reportNo,
          d.assetOrLocation,
          d.reporterName,
          d.urgency,
          d.assignedToName ?? '-',
          d.status,
        ]),
      });
    } else if (reportCategory === 'PENGADAAN') {
      downloadOperationalReportPdf({
        title: 'Rekap Usulan Pengadaan Barang Baru',
        periodLabel,
        unitLabel: unitFilter,
        generatedBy: actorName,
        metrics: [
          { label: 'Total Usulan', value: filteredProcurements.length },
          { label: 'Menunggu ACC Pimpinan', value: filteredProcurements.filter((p) => p.status === 'PENDING_REVIEW').length },
          { label: 'Disetujui / Realisasi', value: filteredProcurements.filter((p) => p.status === 'APPROVED' || p.status === 'COMPLETED').length },
          {
            label: 'Total Nilai (Rp)',
            value: `Rp ${filteredProcurements.reduce((s, p) => s + p.totalEstimatedCost, 0).toLocaleString('id-ID')}`,
          },
        ],
        columns: ['No Usulan', 'Unit Pengusul', 'TA & Sumber', 'Item', 'Estimasi Biaya', 'Status'],
        rows: filteredProcurements.map((p) => [
          p.procurementNo,
          p.requesterUnit,
          `${p.fiscalYear} ${p.fundingSource}`,
          p.items.map((i) => `${i.qty} ${i.unit} ${i.itemName}`).join(', '),
          `Rp ${p.totalEstimatedCost.toLocaleString('id-ID')}`,
          p.status,
        ]),
      });
    }

    void onRecordExport(`Unduh PDF ${reportCategory}`);
  };

  const handlePrint = () => {
    if (!canExport) return;
    void onRecordExport(`Cetak Layar ${reportCategory}`);
    window.print();
  };

  const handleExportJsonBackup = async () => {
    if (!canBackupRestore || isBusyBackup) return;
    setIsBusyBackup(true);
    setBackupMessage(null);
    try {
      let bundle: SarprasBackupBundle | undefined;
      if (onServerExportBackup) {
        const res = await onServerExportBackup();
        if (!res.ok || !res.bundle) {
          setBackupMessage({ type: 'err', text: res.error || 'Ekspor cadangan server gagal.' });
          return;
        }
        bundle = res.bundle;
      } else {
        bundle = await createSarprasBackupBundle({
          exportedBy: actorName,
          data: {
            users,
            assets,
            assetItems,
            rooms,
            bookings,
            borrowRequests,
            damageReports,
            procurements,
          },
        });
      }

      const jsonText = JSON.stringify(bundle, null, 2);
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `backup-sarpras-unikhams-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);

      void onRecordExport(`Ekspor Backup JSON Terenkripsi Checksum (${bundle.checksumSha256.slice(0, 18)}...)`);
      setBackupMessage({
        type: 'ok',
        text: `Cadangan JSON berhasil diunduh (${bundle.counts.assets} aset, ${bundle.counts.rooms} ruangan, ${bundle.counts.borrowRequests} peminjaman) dengan verifikasi SHA-256.`,
      });
    } finally {
      setIsBusyBackup(false);
    }
  };

  const handleBackupFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canBackupRestore) return;

    setIsBusyBackup(true);
    setBackupMessage(null);
    setPendingRestoreBundle(null);
    try {
      if (!file.name.toLowerCase().endsWith('.json')) {
        setBackupMessage({ type: 'err', text: 'File pemulihan wajib berekstensi .json.' });
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        setBackupMessage({ type: 'err', text: 'Ukuran file cadangan melebihi batas maksimal 2 MB.' });
        return;
      }

      const rawText = await file.text();
      const verified = onServerVerifyRestore
        ? await onServerVerifyRestore(rawText)
        : await validateAndVerifyBackupBundle(rawText);

      if (!verified.ok || !verified.bundle) {
        setBackupMessage({
          type: 'err',
          text: verified.error || 'File cadangan gagal lolos pemeriksaan integritas.',
        });
        return;
      }

      setPendingRestoreBundle(verified.bundle);
    } finally {
      setIsBusyBackup(false);
    }
  };

  const handleExportCsvToSupabase = async () => {
    if (!canExport || isBusyCsvSupabase) return;
    setIsBusyCsvSupabase(true);
    setCsvSupabaseStatus(null);
    try {
      const res: SupabaseCsvExportResult = await exportCsvReportToSupabase({
        category: reportCategory,
        exportedBy: actorName,
        datasets: {
          borrowRequests: filteredRequests,
          bookings: filteredBookings,
          assets,
          damageReports: filteredDamages,
          procurements: filteredProcurements,
          auditLogs: filteredAudit,
        },
      });

      if (res.ok) {
        void onRecordExport(
          `Ekspor CSV ${reportCategory} ke Supabase (${res.storagePath}, ${res.rowCount} baris)`
        );
        setCsvSupabaseStatus({
          type: 'ok',
          text: res.message,
        });
      } else {
        setCsvSupabaseStatus({
          type: 'err',
          text: res.message,
        });
      }
    } catch (err) {
      setCsvSupabaseStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengekspor CSV ke Supabase.',
      });
    } finally {
      setIsBusyCsvSupabase(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestoreBundle || !canBackupRestore || isBusyBackup) return;
    setIsBusyBackup(true);
    try {
      const msg = await onRestoreBackup(pendingRestoreBundle);
      setBackupMessage({ type: 'ok', text: msg });
      setPendingRestoreBundle(null);
    } finally {
      setIsBusyBackup(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="hidden print:block text-center border-b-2 border-slate-900 pb-3 mb-4 space-y-0.5">
        <div className="text-xs font-bold tracking-wide text-slate-800">
          {CAMPUS_IDENTITY.upperName}
        </div>
        <div className="text-base font-display font-bold text-slate-900">
          {CAMPUS_IDENTITY.unitUpperName}
        </div>
        <div className="text-[11px] text-slate-600">
          {CAMPUS_IDENTITY.address} · {CAMPUS_IDENTITY.sarprasHeadTitle}: {CAMPUS_IDENTITY.sarprasHeadName}
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h2 className="text-xl font-display font-bold text-white">
            Rekap Laporan, Cadangan Data &amp; Audit
          </h2>
          <p className="text-xs text-slate-300/75">
            Ekspor laporan operasional ke CSV atau PDF siap cetak, kelola cadangan arsip JSON, dan pantau log audit aktivitas sistem.
          </p>
        </div>

        {canExport ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold btn-gold rounded-lg whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Ekspor CSV Aman
            </button>
            {reportCategory === 'PEMINJAMAN' && (
              <button
                type="button"
                onClick={() => downloadAllBorrowLettersAndQrsPdf(filteredRequests.length > 0 ? filteredRequests : borrowRequests)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium btn-glass-gold rounded-lg whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                Unduh Surat &amp; QR PDF
              </button>
            )}
            {supabaseConfigured && (
              <button
                type="button"
                disabled={isBusyCsvSupabase}
                onClick={handleExportCsvToSupabase}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                {isBusyCsvSupabase ? 'Mengunggah CSV...' : 'Ekspor CSV ke Cloud'}
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadPdfReport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium btn-glass rounded-lg whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              Unduh PDF Laporan
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium btn-glass rounded-lg whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Cetak
            </button>
          </div>
        ) : (
          <span className="text-xs text-slate-400">
            Ekspor laporan hanya untuk Admin SARPRAS, Pimpinan, dan Super Admin.
          </span>
        )}
      </div>

      {csvSupabaseStatus && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-3 no-print ${
            csvSupabaseStatus.type === 'ok'
              ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-100'
              : 'bg-rose-500/15 border-rose-400/35 text-rose-100'
          }`}
        >
          <span>{csvSupabaseStatus.text}</span>
          <button
            type="button"
            onClick={() => setCsvSupabaseStatus(null)}
            className="underline font-medium shrink-0"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Filters & Report Preview */}
      <div className="glass-panel rounded-xl p-5 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 no-print">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Jenis Laporan</label>
            <select
              value={reportCategory}
              onChange={(e) => setReportCategory(e.target.value as ReportCategory)}
              className="w-full h-9 px-3 text-xs glass-input rounded-lg"
            >
              <option value="PEMINJAMAN">Peminjaman Barang</option>
              <option value="BOOKING_RUANG">Booking Ruangan</option>
              <option value="INVENTARIS_ASET">Inventaris Master Aset</option>
              <option value="PENGADAAN">Pengadaan Barang Baru</option>
              <option value="KERUSAKAN">Laporan Kerusakan</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Unit / Prodi / Ormawa</label>
            <select
              disabled={!supportsUnitFilter}
              value={supportsUnitFilter ? unitFilter : 'SEMUA'}
              onChange={(e) => setUnitFilter(e.target.value)}
              className="w-full h-9 px-3 text-xs glass-input rounded-lg disabled:opacity-50"
            >
              {units.map((u) => (
                <option key={u} value={u}>
                  {u === 'SEMUA' ? 'Semua Unit / Prodi / Ormawa' : u}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Dari Tanggal</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full h-9 px-3 text-xs glass-input rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Sampai Tanggal</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full h-9 px-3 text-xs glass-input rounded-lg"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-b border-emerald-500/15 py-4">
          {reportCategory === 'PEMINJAMAN' && (
            <>
              <div>
                <div className="text-xs text-slate-400">Total Permohonan</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-white">
                  {filteredRequests.length}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Menunggu Review</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-amber-300">
                  {filteredRequests.filter((r) => r.status === 'PENDING_REVIEW').length}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Disetujui / Dipinjam</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-emerald-400">
                  {filteredRequests.filter((r) => ['APPROVED', 'HANDED_OVER', 'RETURNED'].includes(r.status)).length}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Terlambat / Ditolak</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-rose-300">
                  {filteredRequests.filter((r) => r.status === 'OVERDUE' || r.status === 'REJECTED').length}
                </div>
              </div>
            </>
          )}
          {reportCategory === 'BOOKING_RUANG' && (
            <>
              <div>
                <div className="text-xs text-slate-400">Total Booking</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-white">
                  {filteredBookings.length}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Menunggu Review</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-amber-300">
                  {filteredBookings.filter((b) => b.status === 'PENDING_REVIEW').length}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Disetujui / Check-in</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-emerald-400">
                  {filteredBookings.filter((b) => b.status === 'APPROVED' || b.status === 'CHECKED_IN' || b.status === 'COMPLETED').length}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Dibatalkan / Ditolak</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-rose-300">
                  {filteredBookings.filter((b) => b.status === 'CANCELLED' || b.status === 'REJECTED').length}
                </div>
              </div>
            </>
          )}
          {reportCategory === 'INVENTARIS_ASET' && (
            <>
              <div>
                <div className="text-xs text-slate-400">Jenis Master Aset</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-white">
                  {assets.length}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Total Unit</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-white">
                  {assets.reduce((acc, a) => acc + a.totalQty, 0)}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Unit Tersedia</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-emerald-400">
                  {assets.reduce((acc, a) => acc + a.availableQty, 0)}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Perlu Perhatian</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-amber-300">
                  {assets.filter((a) => a.condition !== 'BAIK').length}
                </div>
              </div>
            </>
          )}
          {reportCategory === 'PENGADAAN' && (
            <>
              <div>
                <div className="text-xs text-slate-400">Usulan Pengadaan</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-white">
                  {filteredProcurements.length}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Menunggu ACC</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-amber-300">
                  {filteredProcurements.filter((p) => p.status === 'PENDING_REVIEW').length}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Disetujui / Realisasi</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-emerald-400">
                  {filteredProcurements.filter((p) => p.status === 'APPROVED' || p.status === 'COMPLETED').length}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Total Estimasi (Rp)</div>
                <div className="mt-1 text-xl font-display font-bold font-mono tabular-nums text-amber-200">
                  Rp {filteredProcurements.reduce((s, p) => s + p.totalEstimatedCost, 0).toLocaleString('id-ID')}
                </div>
              </div>
            </>
          )}
          {reportCategory === 'KERUSAKAN' && (
            <>
              <div>
                <div className="text-xs text-slate-400">Total Laporan</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-white">
                  {filteredDamages.length}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Masih Aktif</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-amber-300">
                  {filteredDamages.filter((d) => d.status !== 'CLOSED').length}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Selesai Ditutup</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-emerald-400">
                  {filteredDamages.filter((d) => d.status === 'CLOSED').length}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Urgensi Tinggi/Kritis</div>
                <div className="mt-1 text-2xl font-display font-bold font-mono tabular-nums text-rose-300">
                  {filteredDamages.filter((d) => d.urgency === 'TINGGI' || d.urgency === 'KRITIS').length}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="overflow-x-auto -mx-1 px-1">
          {reportCategory === 'PEMINJAMAN' && (
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="bg-emerald-950/50 border-b border-emerald-500/15 text-emerald-200/80">
                <tr>
                  <th className="px-4 py-2.5">Nomor</th>
                  <th className="px-4 py-2.5">Pemohon</th>
                  <th className="px-4 py-2.5">Unit</th>
                  <th className="px-4 py-2.5">Aset</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-500/12">
                {filteredRequests.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                      Tidak ada transaksi peminjaman pada rentang filter yang dipilih.
                    </td>
                  </tr>
                ) : (
                  filteredRequests.map((r) => (
                    <tr key={r.id} className="hover:bg-emerald-500/10 transition-colors">
                      <td className="px-4 py-2.5 font-mono text-amber-200 whitespace-nowrap">{r.requestNo}</td>
                      <td className="px-4 py-2.5 font-medium text-white">{r.requesterName}</td>
                      <td className="px-4 py-2.5 text-slate-300/80">{r.requesterUnit}</td>
                      <td className="px-4 py-2.5 text-slate-200">
                        {r.items.map((i) => `${i.qty}x ${i.assetName}`).join(', ')}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <BorrowStatusText status={r.status} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {reportCategory === 'BOOKING_RUANG' && (
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="bg-emerald-950/50 border-b border-emerald-500/15 text-emerald-200/80">
                <tr>
                  <th className="px-4 py-2.5">No. Booking</th>
                  <th className="px-4 py-2.5">Ruangan</th>
                  <th className="px-4 py-2.5">Pemohon</th>
                  <th className="px-4 py-2.5">Jadwal</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-500/12">
                {filteredBookings.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                      Tidak ada booking ruangan pada rentang filter yang dipilih.
                    </td>
                  </tr>
                ) : (
                  filteredBookings.map((b) => (
                    <tr key={b.id} className="hover:bg-emerald-500/10 transition-colors">
                      <td className="px-4 py-2.5 font-mono text-amber-200 whitespace-nowrap">{b.bookingNo}</td>
                      <td className="px-4 py-2.5 font-medium text-white">{b.roomName}</td>
                      <td className="px-4 py-2.5 text-slate-300/80">{b.requesterName} · {b.requesterUnit}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-emerald-300/90 whitespace-nowrap">{b.date} {b.startTime}–{b.endTime}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <BookingStatusText status={b.status} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {reportCategory === 'INVENTARIS_ASET' && (
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="bg-emerald-950/50 border-b border-emerald-500/15 text-emerald-200/80">
                <tr>
                  <th className="px-4 py-2.5">Kode Barang</th>
                  <th className="px-4 py-2.5">Nama Barang</th>
                  <th className="px-4 py-2.5">Ruangan</th>
                  <th className="px-4 py-2.5 text-right">Tersedia / Total</th>
                  <th className="px-4 py-2.5">Kondisi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-500/12">
                {assets.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                      Belum ada data master aset tercatat.
                    </td>
                  </tr>
                ) : (
                  assets.map((a) => (
                    <tr key={a.id} className="hover:bg-emerald-500/10 transition-colors">
                      <td className="px-4 py-2.5 font-mono text-amber-200 whitespace-nowrap">{a.assetCode}</td>
                      <td className="px-4 py-2.5 font-medium text-white">{a.name}</td>
                      <td className="px-4 py-2.5 text-slate-300/80">{a.location}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-300 whitespace-nowrap">
                        {a.availableQty} / {a.totalQty}
                      </td>
                      <td className="px-4 py-2.5 text-slate-200 whitespace-nowrap">
                        {a.condition === 'BAIK'
                          ? 'Baik'
                          : a.condition === 'RUSAK_RINGAN'
                            ? 'Rusak Ringan'
                            : 'Rusak Berat'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {reportCategory === 'PENGADAAN' && (
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="bg-emerald-950/50 border-b border-emerald-500/15 text-emerald-200/80">
                <tr>
                  <th className="px-4 py-2.5">No. Usulan</th>
                  <th className="px-4 py-2.5">Unit Pengusul</th>
                  <th className="px-4 py-2.5">Daftar Barang</th>
                  <th className="px-4 py-2.5 text-right">Estimasi Biaya</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-500/12">
                {filteredProcurements.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                      Tidak ada usulan pengadaan barang pada rentang filter yang dipilih.
                    </td>
                  </tr>
                ) : (
                  filteredProcurements.map((p) => (
                    <tr key={p.id} className="hover:bg-emerald-500/10 transition-colors">
                      <td className="px-4 py-2.5 font-mono text-amber-200 whitespace-nowrap">{p.procurementNo}</td>
                      <td className="px-4 py-2.5 font-medium text-white">{p.requesterUnit}</td>
                      <td className="px-4 py-2.5 text-slate-200">
                        {p.items.map((i) => `${i.qty} ${i.unit} ${i.itemName}`).join(', ')}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-amber-200 whitespace-nowrap">
                        Rp {p.totalEstimatedCost.toLocaleString('id-ID')}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <ProcurementStatusText status={p.status} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {reportCategory === 'KERUSAKAN' && (
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="bg-emerald-950/50 border-b border-emerald-500/15 text-emerald-200/80">
                <tr>
                  <th className="px-4 py-2.5">No. Tiket</th>
                  <th className="px-4 py-2.5">Aset / Lokasi</th>
                  <th className="px-4 py-2.5">Pelapor</th>
                  <th className="px-4 py-2.5">Urgensi</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-500/12">
                {filteredDamages.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                      Tidak ada laporan kerusakan pada rentang filter yang dipilih.
                    </td>
                  </tr>
                ) : (
                  filteredDamages.map((d) => (
                    <tr key={d.id} className="hover:bg-emerald-500/10 transition-colors">
                      <td className="px-4 py-2.5 font-mono text-amber-200 whitespace-nowrap">{d.reportNo}</td>
                      <td className="px-4 py-2.5 font-medium text-white">{d.assetOrLocation}</td>
                      <td className="px-4 py-2.5 text-slate-300/80">{d.reporterName}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <UrgencyText urgency={d.urgency} />
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <DamageStatusText status={d.status} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

        </div>
      </div>

      {/* JSON Backup & Restore (Admin SARPRAS & Super Admin) */}
      {canBackupRestore && (
        <div className="glass-panel-gold rounded-xl p-5 space-y-4 no-print">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display font-semibold text-base text-amber-300">
                Cadangan &amp; Pemulihan Data (JSON SHA-256)
              </h3>
              <p className="text-xs text-slate-300/75">
                Unduh salinan lengkap data operasional dalam format JSON ber-checksum atau pulihkan dari arsip resmi.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isBusyBackup}
                onClick={() => void handleExportJsonBackup()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold btn-gold rounded-lg disabled:opacity-50 whitespace-nowrap"
              >
                <ArchiveRestore className="w-3.5 h-3.5" />
                {isBusyBackup ? 'Memproses...' : 'Unduh Cadangan JSON'}
              </button>
              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium btn-glass rounded-lg cursor-pointer whitespace-nowrap">
                <Upload className="w-3.5 h-3.5" />
                Pulihkan dari JSON
                <input
                  type="file"
                  accept=".json"
                  onChange={handleBackupFileSelected}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {backupMessage && (
            <div
              className={`p-3 rounded-lg border text-xs flex items-center justify-between gap-3 ${
                backupMessage.type === 'ok'
                  ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-100'
                  : 'bg-rose-500/15 border-rose-400/35 text-rose-100'
              }`}
            >
              <span>{backupMessage.text}</span>
              <button
                type="button"
                onClick={() => setBackupMessage(null)}
                className="underline font-medium shrink-0"
              >
                Tutup
              </button>
            </div>
          )}

          {pendingRestoreBundle && (
            <div className="p-4 bg-amber-500/15 border border-amber-400/35 rounded-lg text-xs text-amber-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="font-semibold text-amber-300">Konfirmasi Pemulihan Data</div>
                <div className="text-amber-100/80 mt-0.5 tabular-nums">
                  Arsip {pendingRestoreBundle.exportedAt} · {pendingRestoreBundle.counts.assets} aset ·{' '}
                  {pendingRestoreBundle.counts.rooms} ruangan · {pendingRestoreBundle.counts.borrowRequests} peminjaman
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setPendingRestoreBundle(null)}
                  className="px-3 py-1.5 btn-glass rounded-md font-medium"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isBusyBackup}
                  onClick={() => void handleConfirmRestore()}
                  className="px-3 py-1.5 btn-gold rounded-md font-semibold disabled:opacity-50"
                >
                  Pulihkan Sekarang
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Audit Log */}
      <div className="glass-panel rounded-xl overflow-hidden no-print">
        <div className="px-5 py-4 border-b border-emerald-500/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display font-semibold text-base text-amber-300">
              Log Audit Aktivitas Sistem
            </h3>
            <p className="text-xs text-slate-300/75">
              Merekam siapa melakukan apa, kapan, dan ringkasan perubahannya (append-only).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Cari aktor, kode, atau ringkasan..."
              className="h-9 px-3 text-xs glass-input rounded-lg"
            />
            <select
              value={auditFilter}
              onChange={(e) => setAuditFilter(e.target.value)}
              className="h-9 px-3 text-xs glass-input rounded-lg"
            >
              <option value="SEMUA">Semua Kategori Audit</option>
              <option value="PEMINJAMAN">Peminjaman</option>
              <option value="BOOKING_RUANG">Booking Ruang</option>
              <option value="ASET">Master Aset</option>
              <option value="PENGADAAN">Pengadaan Barang</option>
              <option value="KERUSAKAN">Kerusakan</option>
              <option value="PENGGUNA">Pengguna &amp; Role</option>
              <option value="IMPOR">Impor Excel</option>
              <option value="LAPORAN">Laporan &amp; Cadangan</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-emerald-950/50 border-b border-emerald-500/15 text-emerald-200/80">
              <tr>
                <th className="px-5 py-3">Waktu</th>
                <th className="px-5 py-3">Aktor &amp; Peran</th>
                <th className="px-5 py-3">Aksi</th>
                <th className="px-5 py-3">Entitas</th>
                <th className="px-5 py-3">Ringkasan Perubahan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-emerald-500/12">
              {filteredAudit.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-slate-400">
                    Tidak ada catatan audit yang cocok dengan filter.
                  </td>
                </tr>
              ) : (
                filteredAudit.map((log) => (
                  <tr key={log.id} className="hover:bg-emerald-500/10 transition-colors">
                    <td className="px-5 py-3 font-mono tabular-nums text-emerald-300/85 whitespace-nowrap">
                      {log.timestamp}
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap">
                      <div className="font-medium text-white">{log.actorName}</div>
                      <div className="text-slate-400">{roleLabel(log.actorRole)}</div>
                    </td>
                    <td className="px-5 py-3 font-mono font-medium text-amber-200 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="px-5 py-3 font-mono text-slate-300 whitespace-nowrap">
                      {log.entityType} · {log.entityId}
                    </td>
                    <td className="px-5 py-3 text-slate-200">{log.summary}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
