import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  PackageCheck,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  DashboardRole,
  ProcurementRequest,
  ProcurementStatus,
  ProcurementUrgency,
} from '../types/sarpras';
import { buildOperationalCsvReport } from '../utils/backupReportEngine';
import { downloadProcurementApprovalPdf } from '../utils/borrowPdfGenerator';
import { CAMPUS_IDENTITY } from '../config/campusIdentity';
import {
  ProcurementDraftInput,
  canProposeProcurementRole,
  canRealizeProcurementRole,
  canRecordProcurementDecisionRole,
  formatRupiah,
} from '../utils/procurementEngine';
import { ProcurementStatusText, ProcurementUrgencyText } from './StatusText';

interface ProcurementViewProps {
  procurements: ProcurementRequest[];
  activeRole: DashboardRole;
  actorName: string;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onCreateProcurement: (
    draft: ProcurementDraftInput
  ) => Promise<{ ok: boolean; message: string; createdId?: string }> | { ok: boolean; message: string; createdId?: string };
  onUpdateProcurement?: (
    id: string,
    draft: ProcurementDraftInput
  ) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onDeleteProcurement?: (
    id: string
  ) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onDecideProcurement: (
    id: string,
    decision: 'APPROVED' | 'REJECTED',
    approverLabel: string,
    notes: string
  ) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onRealizeProcurement: (
    id: string
  ) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
}

interface DraftItemRow {
  itemName: string;
  brandSpec: string;
  category: string;
  qty: number;
  unit: string;
  estimatedUnitPrice: number;
  targetLocation: string;
}

const EMPTY_ITEM_ROW: DraftItemRow = {
  itemName: '',
  brandSpec: '',
  category: 'Elektronik',
  qty: 1,
  unit: 'Unit',
  estimatedUnitPrice: 0,
  targetLocation: 'Gudang SARPRAS Lt. 1',
};

export function ProcurementView({
  procurements,
  activeRole,
  actorName,
  selectedId,
  onSelect,
  onCreateProcurement,
  onUpdateProcurement,
  onDeleteProcurement,
  onDecideProcurement,
  onRealizeProcurement,
}: ProcurementViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'SEMUA' | ProcurementStatus>('SEMUA');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [requesterUnit, setRequesterUnit] = useState('Bagian Sarana & Prasarana');
  const [fiscalYear, setFiscalYear] = useState(2026);
  const [fundingSource, setFundingSource] = useState('Dana Kampus (RKAT 2026)');
  const [urgency, setUrgency] = useState<ProcurementUrgency>('TINGGI');
  const [justification, setJustification] = useState('');
  const [draftItems, setDraftItems] = useState<DraftItemRow[]>([{ ...EMPTY_ITEM_ROW }]);

  const [editTarget, setEditTarget] = useState<ProcurementRequest | null>(null);
  const [eUnit, setEUnit] = useState('');
  const [eFiscalYear, setEFiscalYear] = useState(2026);
  const [eFundingSource, setEFundingSource] = useState('');
  const [eUrgency, setEUrgency] = useState<ProcurementUrgency>('SEDANG');
  const [eJustification, setEJustification] = useState('');
  const [eItems, setEItems] = useState<DraftItemRow[]>([]);

  const [deleteTarget, setDeleteTarget] = useState<ProcurementRequest | null>(null);

  const [decisionModal, setDecisionModal] = useState<{
    req: ProcurementRequest;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [approverLabel, setApproverLabel] = useState('Wakil Rektor II Bid. Administrasi & Sarpras');
  const [decisionNotes, setDecisionNotes] = useState('');

  const canCreate = canProposeProcurementRole(activeRole);
  const canDecide = canRecordProcurementDecisionRole(activeRole);
  const canRealize = canRealizeProcurementRole(activeRole);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return procurements.filter((p) => {
      const matchStatus = statusFilter === 'SEMUA' || p.status === statusFilter;
      const matchSearch =
        !q ||
        p.procurementNo.toLowerCase().includes(q) ||
        (p.proposalLetterNo ?? '').toLowerCase().includes(q) ||
        p.requesterUnit.toLowerCase().includes(q) ||
        p.requesterName.toLowerCase().includes(q) ||
        p.items.some((i) => i.itemName.toLowerCase().includes(q));
      return matchStatus && matchSearch;
    });
  }, [procurements, statusFilter, search]);

  const selected =
    filtered.find((p) => p.id === selectedId) ??
    procurements.find((p) => p.id === selectedId) ??
    filtered[0] ??
    null;

  const pendingCount = procurements.filter((p) => p.status === 'PENDING_REVIEW').length;
  const approvedCount = procurements.filter((p) => p.status === 'APPROVED').length;
  const approvedTotalBudget = procurements
    .filter((p) => p.status === 'APPROVED' || p.status === 'COMPLETED')
    .reduce((acc, p) => acc + p.totalEstimatedCost, 0);

  const draftTotalEstimate = draftItems.reduce(
    (sum, item) => sum + Math.max(0, Number(item.qty) || 0) * Math.max(0, Number(item.estimatedUnitPrice) || 0),
    0
  );

  const handleExportCsv = () => {
    const { filename, csvContent } = buildOperationalCsvReport('PENGADAAN', {
      borrowRequests: [],
      bookings: [],
      assets: [],
      damageReports: [],
      procurements: filtered,
      auditLogs: [],
    });
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
    setFeedback({ type: 'ok', text: `Rekap ${filtered.length} usulan pengadaan diunduh sebagai CSV.` });
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setModalError(null);
    try {
      const res = await onCreateProcurement({
        requesterUnit,
        fiscalYear,
        fundingSource,
        urgency,
        justification,
        items: draftItems,
      });
      if (res.ok) {
        setFeedback({ type: 'ok', text: res.message });
        setShowCreateModal(false);
        setJustification('');
        setDraftItems([{ ...EMPTY_ITEM_ROW }]);
        if (res.createdId) onSelect(res.createdId);
      } else {
        setModalError(res.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDecisionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionModal || busy) return;
    setBusy(true);
    setModalError(null);
    try {
      const res = await onDecideProcurement(
        decisionModal.req.id,
        decisionModal.decision,
        approverLabel.trim() || actorName,
        decisionNotes.trim()
      );
      if (res.ok) {
        setFeedback({ type: 'ok', text: res.message });
        setDecisionModal(null);
        setDecisionNotes('');
      } else {
        setModalError(res.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRealizeClick = async (req: ProcurementRequest) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await onRealizeProcurement(req.id);
      setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
    } finally {
      setBusy(false);
    }
  };

  const updateDraftItem = (idx: number, patch: Partial<DraftItemRow>) => {
    setDraftItems((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  };

  const openEditModal = (req: ProcurementRequest) => {
    setModalError(null);
    setEditTarget(req);
    setEUnit(req.requesterUnit);
    setEFiscalYear(req.fiscalYear);
    setEFundingSource(req.fundingSource);
    setEUrgency(req.urgency);
    setEJustification(req.justification);
    setEItems(
      req.items.map((x) => ({
        itemName: x.itemName,
        brandSpec: x.brandSpec,
        category: x.category,
        qty: x.qty,
        unit: x.unit,
        estimatedUnitPrice: x.estimatedUnitPrice,
        targetLocation: x.targetLocation,
      }))
    );
  };

  const filterTabs: { key: 'SEMUA' | ProcurementStatus; label: string }[] = [
    { key: 'SEMUA', label: 'Semua' },
    { key: 'PENDING_REVIEW', label: 'Menunggu ACC' },
    { key: 'APPROVED', label: 'ACC Pimpinan' },
    { key: 'COMPLETED', label: 'Terealisasi' },
    { key: 'REJECTED', label: 'Ditolak' },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h2 className="text-xl font-display font-bold text-white">
            Pengadaan Barang Baru &amp; Persetujuan Pimpinan
          </h2>
          <p className="text-xs text-slate-300/75">
            Buat usulan kebutuhan barang, unduh PDF resmi atau cetak langsung untuk dimintakan ACC pimpinan, lalu catat realisasi ke Master Aset.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="btn-glass inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Ekspor Rekap CSV
          </button>
          {canCreate && (
            <button
              type="button"
              onClick={() => {
                setModalError(null);
                setShowCreateModal(true);
              }}
              className="btn-gold inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Ajukan Pengadaan Baru
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-xl border text-xs flex items-center justify-between gap-4 backdrop-blur-md no-print ${
            feedback.type === 'ok'
              ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-100'
              : 'bg-rose-500/15 border-rose-400/35 text-rose-100'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="underline font-medium">
            Tutup
          </button>
        </div>
      )}

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 glass-panel rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-emerald-500/15 no-print">
        <div className="p-4">
          <div className="text-xs text-slate-300/75">Total Usulan Pengadaan</div>
          <div className="mt-1.5 text-2xl font-display font-bold font-mono tabular-nums text-white">
            {procurements.length}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-300/75">Menunggu ACC Pimpinan</div>
          <div className="mt-1.5 text-2xl font-display font-bold font-mono tabular-nums text-amber-300">
            {pendingCount}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-300/75">Siap Belanja (Sudah ACC)</div>
          <div className="mt-1.5 text-2xl font-display font-bold font-mono tabular-nums text-sky-300">
            {approvedCount}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-300/75">Anggaran Disetujui / Realisasi</div>
          <div className="mt-1.5 text-xl font-display font-bold font-mono tabular-nums text-emerald-300">
            {formatRupiah(approvedTotalBudget)}
          </div>
        </div>
      </div>

      {/* Main Split Workspace: List (Left) + Official Printable ACC Sheet (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Queue & Filters */}
        <div className="xl:col-span-5 glass-panel rounded-xl overflow-hidden no-print">
          <div className="p-4 border-b border-emerald-500/15 space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-emerald-300/60 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nomor usulan, unit, atau nama barang..."
                className="glass-input w-full h-9 pl-9 pr-3 text-xs rounded-lg"
              />
            </div>

            <div className="flex flex-wrap gap-1 p-1 bg-emerald-950/60 border border-emerald-500/15 rounded-lg">
              {filterTabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatusFilter(tab.key)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    statusFilter === tab.key
                      ? 'glass-nav-active text-amber-200 font-semibold'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-emerald-500/12 max-h-[640px] overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                Belum ada usulan pengadaan yang cocok dengan filter ini.
              </div>
            ) : (
              filtered.map((item) => {
                const isSelected = selected?.id === item.id;
                return (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelect(item.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelect(item.id);
                      }
                    }}
                    className={`w-full text-left p-4 transition-colors space-y-1.5 cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-500/15 border-l-2 border-l-amber-400'
                        : 'hover:bg-emerald-500/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-amber-200">
                        {item.procurementNo}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <ProcurementStatusText status={item.status} />
                        {canCreate && onUpdateProcurement && item.status === 'PENDING_REVIEW' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditModal(item);
                            }}
                            className="p-1 text-slate-300 hover:text-white hover:bg-emerald-500/15 rounded"
                            aria-label={`Edit ${item.procurementNo}`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canCreate && onDeleteProcurement && item.status === 'PENDING_REVIEW' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteTarget(item);
                            }}
                            className="p-1 text-rose-300 hover:text-rose-200 hover:bg-rose-500/15 rounded"
                            aria-label={`Hapus ${item.procurementNo}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-sm font-semibold text-white truncate">
                      {item.requesterUnit}
                    </div>
                    <div className="text-xs text-slate-300/80 line-clamp-1">
                      {item.items.map((x) => `${x.qty} ${x.unit} ${x.itemName}`).join(', ')}
                    </div>
                    <div className="flex items-center justify-between pt-1 text-xs">
                      <span className="text-slate-400">
                        {item.createdAt.slice(0, 10)} · <ProcurementUrgencyText urgency={item.urgency} />
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-emerald-200">
                        {formatRupiah(item.totalEstimatedCost)}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Printable Official Nota Usulan & ACC Pimpinan Sheet */}
        <div className="xl:col-span-7 space-y-4">
          {selected ? (
            <>
              {/* Action Toolbar */}
              <div className="glass-panel rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 no-print">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => downloadProcurementApprovalPdf(selected)}
                    className="btn-gold inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Unduh PDF (ACC Pimpinan)
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="btn-glass inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Cetak Berkas
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {selected.status === 'PENDING_REVIEW' && canDecide && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setModalError(null);
                          setDecisionNotes('Disetujui untuk diproses pengadaannya.');
                          setDecisionModal({ req: selected, decision: 'APPROVED' });
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-emerald-600/80 border border-emerald-400/40 text-white rounded-lg hover:bg-emerald-600 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Catat ACC Pimpinan
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setModalError(null);
                          setDecisionNotes('');
                          setDecisionModal({ req: selected, decision: 'REJECTED' });
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-rose-400/35 text-rose-200 bg-rose-500/15 rounded-lg hover:bg-rose-500/25 whitespace-nowrap"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Tolak / Revisi
                      </button>
                    </>
                  )}

                  {selected.status === 'APPROVED' && canRealize && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRealizeClick(selected)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-sky-600/80 border border-sky-400/40 text-white rounded-lg hover:bg-sky-600 whitespace-nowrap disabled:opacity-50"
                    >
                      <PackageCheck className="w-3.5 h-3.5" />
                      Realisasikan &amp; Masuk Master Aset
                    </button>
                  )}

                  {canCreate && onUpdateProcurement && selected.status === 'PENDING_REVIEW' && (
                    <button
                      type="button"
                      onClick={() => openEditModal(selected)}
                      className="btn-glass inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg whitespace-nowrap"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit
                    </button>
                  )}

                  {canCreate && onDeleteProcurement && (
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(selected)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-rose-400/35 bg-rose-500/15 text-rose-200 rounded-lg hover:bg-rose-500/25 whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Hapus
                    </button>
                  )}
                </div>
              </div>

              {/* Formal Printable A4 Document Preview */}
              <article className="bg-white border border-slate-200 rounded-lg p-6 sm:p-8 space-y-6 text-slate-900">
                {/* Kop Surat */}
                <div className="text-center border-b-2 border-slate-900 pb-4 space-y-1">
                  <div className="text-xs font-bold tracking-wide text-slate-800">
                    {CAMPUS_IDENTITY.upperName}
                  </div>
                  <div className="text-base font-display font-bold text-slate-900">
                    {CAMPUS_IDENTITY.unitUpperName}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {CAMPUS_IDENTITY.address} · Lembar Pengajuan Pengadaan Barang Baru
                  </div>
                </div>

                {/* Title & Document Ref */}
                <div className="text-center space-y-1">
                  <h3 className="text-sm font-display font-bold tracking-tight text-slate-900">
                    LEMBAR USULAN &amp; PERSETUJUAN PENGADAAN BARANG BARU
                  </h3>
                  <div className="text-xs font-mono text-slate-600">
                    No. Surat: {selected.proposalLetterNo || '-'} · Ref: {selected.procurementNo}
                  </div>
                </div>

                {/* Metadata Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs border border-slate-200 rounded-lg p-4 bg-slate-50/70">
                  <div>
                    <span className="text-slate-500">Unit Pengusul:</span>{' '}
                    <span className="font-semibold text-slate-900">{selected.requesterUnit}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Tahun &amp; Sumber Dana:</span>{' '}
                    <span className="font-medium text-slate-900">
                      TA {selected.fiscalYear} · {selected.fundingSource}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Penanggung Jawab:</span>{' '}
                    <span className="font-medium text-slate-900">{selected.requesterName}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Urgensi &amp; Tanggal:</span>{' '}
                    <ProcurementUrgencyText urgency={selected.urgency} /> ·{' '}
                    <span className="font-mono tabular-nums">{selected.createdAt}</span>
                  </div>
                  <div className="sm:col-span-2 pt-1 border-t border-slate-200 mt-1">
                    <span className="text-slate-500 block mb-0.5">Justifikasi / Latar Belakang Kebutuhan:</span>
                    <p className="text-slate-800 leading-relaxed">{selected.justification}</p>
                  </div>
                </div>

                {/* Line Items Table */}
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-900 text-white">
                      <tr>
                        <th className="px-3 py-2.5 w-8">No</th>
                        <th className="px-3 py-2.5">Nama Barang &amp; Spesifikasi</th>
                        <th className="px-3 py-2.5 text-right whitespace-nowrap">Qty</th>
                        <th className="px-3 py-2.5 text-right whitespace-nowrap">Harga Satuan</th>
                        <th className="px-3 py-2.5 text-right whitespace-nowrap">Subtotal</th>
                        <th className="px-3 py-2.5">Penempatan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {selected.items.map((item, idx) => (
                        <tr key={`${item.itemName}-${idx}`} className={idx % 2 === 1 ? 'bg-slate-50' : ''}>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-slate-500">{idx + 1}</td>
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-slate-900">{item.itemName}</div>
                            <div className="text-[11px] text-slate-500">
                              {item.brandSpec || '-'} · {item.category}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                            {item.qty} {item.unit}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatRupiah(item.estimatedUnitPrice)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                            {formatRupiah(item.subtotal)}
                          </td>
                          <td className="px-3 py-2.5 text-slate-700">{item.targetLocation}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100 border-t-2 border-slate-300 font-semibold">
                        <td colSpan={4} className="px-3 py-3 text-right text-slate-800">
                          TOTAL ESTIMASI ANGGARAN PENGADAAN
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-sm tabular-nums text-slate-900 whitespace-nowrap">
                          {formatRupiah(selected.totalEstimatedCost)}
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Disposition & Signature Block (Ready for Print / Wet Signature / Digital ACC) */}
                <div className="border border-slate-300 rounded-lg p-4 bg-slate-50 space-y-2 text-xs">
                  <div className="font-bold text-slate-900">LEMBAR DISPOSISI / ACC PIMPINAN</div>
                  <div className="flex flex-wrap gap-6 font-mono text-slate-800 pt-0.5">
                    <span>
                      {selected.status === 'APPROVED' || selected.status === 'COMPLETED' ? '[X]' : '[ ]'} DISETUJUI (ACC)
                    </span>
                    <span>[ ] DISETUJUI DENGAN REVISI</span>
                    <span>{selected.status === 'REJECTED' ? '[X]' : '[ ]'} DITOLAK / DITUNDA</span>
                  </div>
                  <div className="text-slate-700 pt-1">
                    {selected.decisionNotes
                      ? `Catatan (${selected.decisionBy || 'Pimpinan'} · ${selected.decisionAt || ''}): ${selected.decisionNotes}`
                      : 'Catatan Disposisi: ...............................................................................................................'}
                  </div>
                  {selected.status === 'COMPLETED' && selected.realizedAssetCodes && (
                    <div className="pt-1 text-emerald-800 font-medium">
                      Terealisasi pada {selected.realizedAt} oleh {selected.realizedBy} · Kode Master Aset:{' '}
                      <span className="font-mono">{selected.realizedAssetCodes.join(', ')}</span>
                    </div>
                  )}
                </div>

                {/* Two-column signature block */}
                <div className="grid grid-cols-2 gap-8 pt-2 text-xs text-slate-700">
                  <div className="space-y-12">
                    <div>
                      <div>Diajukan / Diketahui oleh,</div>
                      <div className="text-slate-500">
                        {CAMPUS_IDENTITY.sarprasHeadTitle} · Bagian Sarana &amp; Prasarana
                      </div>
                    </div>
                    <div>
                      <div className="font-bold text-slate-900 underline decoration-slate-400 underline-offset-4">
                        {CAMPUS_IDENTITY.sarprasHeadName}
                      </div>
                      <div className="text-slate-500 mt-0.5">
                        Pengusul: {selected.requesterName} ({selected.requesterUnit})
                      </div>
                    </div>
                  </div>

                  <div className="space-y-12">
                    <div>
                      <div>
                        {CAMPUS_IDENTITY.city},{' '}
                        {selected.decisionAt ? selected.decisionAt.slice(0, 10) : '........................ 2026'}
                      </div>
                      <div className="text-slate-500">Menyetujui (ACC Pimpinan),</div>
                    </div>
                    <div>
                      <div className="font-bold text-slate-900 underline decoration-slate-400 underline-offset-4">
                        {selected.decisionBy || 'Rektor / Wakil Rektor II'}
                      </div>
                      <div className="text-slate-500 mt-0.5">{CAMPUS_IDENTITY.name}</div>
                    </div>
                  </div>
                </div>
              </article>
            </>
          ) : (
            <div className="glass-panel rounded-xl p-10 text-center text-xs text-slate-400">
              Pilih salah satu usulan pengadaan di sebelah kiri atau ajukan usulan baru untuk mencetak berkas ACC pimpinan.
            </div>
          )}
        </div>
      </div>

      {/* Create New Procurement Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <div className="glass-modal rounded-xl max-w-4xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-emerald-500/15 pb-3">
              <div>
                <h3 className="text-base font-display font-bold text-white">
                  Buat Usulan Pengadaan Barang Baru
                </h3>
                <p className="text-xs text-slate-300/75">
                  Isi rincian barang beserta estimasi biaya agar langsung siap diunduh PDF / dicetak untuk ACC pimpinan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="space-y-4 text-xs">
              {modalError && (
                <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-100 flex items-start justify-between gap-2">
                  <span>{modalError}</span>
                  <button type="button" onClick={() => setModalError(null)} className="text-rose-300 hover:text-white">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-emerald-100/85 mb-1">Unit / Prodi Pengusul</label>
                  <input
                    type="text"
                    required
                    value={requesterUnit}
                    onChange={(e) => setRequesterUnit(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg"
                    placeholder="Contoh: Lab Komputer Terpadu"
                  />
                </div>
                <div>
                  <label className="block font-medium text-emerald-100/85 mb-1">Tahun Anggaran</label>
                  <input
                    type="number"
                    required
                    min={2020}
                    max={2040}
                    value={fiscalYear}
                    onChange={(e) => setFiscalYear(Number(e.target.value))}
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-emerald-100/85 mb-1">Tingkat Urgensi</label>
                  <select
                    value={urgency}
                    onChange={(e) => setUrgency(e.target.value as ProcurementUrgency)}
                    className="glass-input w-full h-9 px-3 rounded-lg"
                  >
                    <option value="RENDAH">Rendah</option>
                    <option value="SEDANG">Sedang</option>
                    <option value="TINGGI">Tinggi</option>
                    <option value="PRIORITAS">Prioritas</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-emerald-100/85 mb-1">Sumber Dana</label>
                  <input
                    type="text"
                    required
                    value={fundingSource}
                    onChange={(e) => setFundingSource(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg"
                    placeholder="Dana Kampus / RKAT / Hibah"
                  />
                </div>
                <div>
                  <label className="block font-medium text-emerald-100/85 mb-1">Justifikasi Kebutuhan</label>
                  <input
                    type="text"
                    required
                    value={justification}
                    onChange={(e) => setJustification(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg"
                    placeholder="Alasan mendesak pengadaan barang baru ini..."
                  />
                </div>
              </div>

              <div className="space-y-2.5 pt-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">Daftar Barang yang Diajukan</span>
                  <button
                    type="button"
                    onClick={() => setDraftItems((prev) => [...prev, { ...EMPTY_ITEM_ROW }])}
                    className="btn-glass-gold inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Tambah Baris Barang
                  </button>
                </div>

                <div className="space-y-3">
                  {draftItems.map((row, idx) => (
                    <div
                      key={idx}
                      className="p-3 glass-card rounded-lg grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
                    >
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] text-slate-300/80 mb-1">Nama Barang</label>
                        <input
                          type="text"
                          required
                          value={row.itemName}
                          onChange={(e) => updateDraftItem(idx, { itemName: e.target.value })}
                          placeholder="Proyektor Epson EB-E500"
                          className="glass-input w-full h-8 px-2.5 rounded"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] text-slate-300/80 mb-1">Merk / Spesifikasi</label>
                        <input
                          type="text"
                          value={row.brandSpec}
                          onChange={(e) => updateDraftItem(idx, { brandSpec: e.target.value })}
                          placeholder="Epson 4000lm"
                          className="glass-input w-full h-8 px-2.5 rounded"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] text-slate-300/80 mb-1">Kategori</label>
                        <select
                          value={row.category}
                          onChange={(e) => updateDraftItem(idx, { category: e.target.value })}
                          className="glass-input w-full h-8 px-2 rounded"
                        >
                          <option value="Elektronik">Elektronik</option>
                          <option value="Furniture">Furniture</option>
                          <option value="Alat Kebersihan">Alat Kebersihan</option>
                          <option value="Multimedia">Multimedia</option>
                          <option value="Laboratorium">Laboratorium</option>
                        </select>
                      </div>
                      <div className="sm:col-span-1">
                        <label className="block text-[11px] text-slate-300/80 mb-1">Qty</label>
                        <input
                          type="number"
                          required
                          min={1}
                          max={1000}
                          value={row.qty}
                          onChange={(e) => updateDraftItem(idx, { qty: Number(e.target.value) })}
                          className="glass-input w-full h-8 px-2 rounded font-mono"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] text-slate-300/80 mb-1">Harga Satuan (Rp)</label>
                        <input
                          type="number"
                          required
                          min={0}
                          value={row.estimatedUnitPrice}
                          onChange={(e) =>
                            updateDraftItem(idx, { estimatedUnitPrice: Number(e.target.value) })
                          }
                          className="glass-input w-full h-8 px-2 rounded font-mono"
                        />
                      </div>
                      <div className="sm:col-span-2 flex items-center gap-1.5">
                        <div className="flex-1">
                          <label className="block text-[11px] text-slate-300/80 mb-1">Ruang Tujuan</label>
                          <input
                            type="text"
                            required
                            value={row.targetLocation}
                            onChange={(e) => updateDraftItem(idx, { targetLocation: e.target.value })}
                            className="glass-input w-full h-8 px-2 rounded"
                          />
                        </div>
                        {draftItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setDraftItems((prev) => prev.filter((_, i) => i !== idx))}
                            className="h-8 px-2 text-rose-300 hover:bg-rose-500/15 rounded"
                            aria-label="Hapus baris barang"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-emerald-500/15">
                <div className="text-sm font-semibold text-white">
                  Total Estimasi RAB:{' '}
                  <span className="font-mono tabular-nums text-amber-300">{formatRupiah(draftTotalEstimate)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setShowCreateModal(false)}
                    className="btn-glass px-4 py-2 rounded-lg disabled:opacity-50"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="btn-gold px-4 py-2 font-semibold rounded-lg disabled:opacity-50"
                  >
                    {busy ? 'Menyimpan...' : 'Simpan Usulan Pengadaan'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ACC / Rejection Modal */}
      {decisionModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <div className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-emerald-500/15 pb-3">
              <h3 className="text-base font-display font-bold text-white">
                {decisionModal.decision === 'APPROVED'
                  ? `Catat ACC Pimpinan (${decisionModal.req.procurementNo})`
                  : `Tolak / Revisi Usulan (${decisionModal.req.procurementNo})`}
              </h3>
              <button
                type="button"
                onClick={() => setDecisionModal(null)}
                className="p-1.5 text-slate-400 hover:text-white rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {modalError && (
              <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-100 flex items-start justify-between gap-2">
                <span>{modalError}</span>
                <button type="button" onClick={() => setModalError(null)} className="text-rose-300 hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <form onSubmit={handleDecisionSubmit} className="space-y-3">
              <div>
                <label className="block font-medium text-emerald-100/85 mb-1">
                  Nama / Jabatan Pimpinan yang Menyetujui
                </label>
                <input
                  type="text"
                  required
                  value={approverLabel}
                  onChange={(e) => setApproverLabel(e.target.value)}
                  className="glass-input w-full h-9 px-3 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-emerald-100/85 mb-1">
                  {decisionModal.decision === 'APPROVED'
                    ? 'Catatan Disposisi ACC (Opsional)'
                    : 'Alasan Penolakan / Revisi (Wajib)'}
                </label>
                <textarea
                  rows={3}
                  required={decisionModal.decision === 'REJECTED'}
                  value={decisionNotes}
                  onChange={(e) => setDecisionNotes(e.target.value)}
                  placeholder="Contoh: ACC tahap termin 1 sesuai tanda tangan berkas tanggal ..."
                  className="glass-input w-full p-2.5 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setDecisionModal(null)}
                  className="btn-glass px-4 py-2 rounded-lg disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className={`px-4 py-2 text-white font-medium rounded-lg disabled:opacity-50 ${
                    decisionModal.decision === 'APPROVED'
                      ? 'bg-emerald-600/85 border border-emerald-400/40 hover:bg-emerald-600'
                      : 'bg-rose-600/85 border border-rose-400/40 hover:bg-rose-600'
                  }`}
                >
                  {busy ? 'Menyimpan...' : decisionModal.decision === 'APPROVED' ? 'Simpan ACC Pimpinan' : 'Simpan Penolakan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Procurement Modal */}
      {editTarget && onUpdateProcurement && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <div className="glass-modal rounded-xl max-w-4xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-emerald-500/15 pb-3">
              <div>
                <h3 className="text-base font-display font-bold text-white">
                  Edit Usulan Pengadaan {editTarget.procurementNo}
                </h3>
                <p className="text-xs text-slate-300/75">
                  Perbarui rincian barang atau anggaran sebelum disahkan pimpinan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="p-1.5 text-slate-400 hover:text-white rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setModalError(null);
                try {
                  const res = await onUpdateProcurement(editTarget.id, {
                    requesterUnit: eUnit,
                    fiscalYear: eFiscalYear,
                    fundingSource: eFundingSource,
                    urgency: eUrgency,
                    justification: eJustification,
                    items: eItems,
                  });
                  if (res.ok) {
                    setFeedback({ type: 'ok', text: res.message });
                    setEditTarget(null);
                  } else {
                    setModalError(res.message);
                  }
                } finally {
                  setBusy(false);
                }
              }}
              className="space-y-4 text-xs"
            >
              {modalError && (
                <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-100 flex items-start justify-between gap-2">
                  <span>{modalError}</span>
                  <button type="button" onClick={() => setModalError(null)} className="text-rose-300 hover:text-white">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-emerald-100/85 mb-1">Unit / Prodi Pengusul</label>
                  <input
                    type="text"
                    required
                    value={eUnit}
                    onChange={(e) => setEUnit(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-emerald-100/85 mb-1">Tahun Anggaran</label>
                  <input
                    type="number"
                    required
                    min={2020}
                    max={2040}
                    value={eFiscalYear}
                    onChange={(e) => setEFiscalYear(Number(e.target.value))}
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-emerald-100/85 mb-1">Tingkat Urgensi</label>
                  <select
                    value={eUrgency}
                    onChange={(e) => setEUrgency(e.target.value as ProcurementUrgency)}
                    className="glass-input w-full h-9 px-3 rounded-lg"
                  >
                    <option value="RENDAH">Rendah</option>
                    <option value="SEDANG">Sedang</option>
                    <option value="TINGGI">Tinggi</option>
                    <option value="PRIORITAS">Prioritas</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-emerald-100/85 mb-1">Sumber Dana</label>
                  <input
                    type="text"
                    required
                    value={eFundingSource}
                    onChange={(e) => setEFundingSource(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-emerald-100/85 mb-1">Justifikasi Kebutuhan</label>
                  <input
                    type="text"
                    required
                    value={eJustification}
                    onChange={(e) => setEJustification(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg"
                  />
                </div>
              </div>

              <div className="space-y-2.5 pt-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">Daftar Barang</span>
                  <button
                    type="button"
                    onClick={() => setEItems((prev) => [...prev, { ...EMPTY_ITEM_ROW }])}
                    className="btn-glass-gold inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Tambah Baris
                  </button>
                </div>

                <div className="space-y-3">
                  {eItems.map((row, idx) => (
                    <div
                      key={idx}
                      className="p-3 glass-card rounded-lg grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
                    >
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] text-slate-300/80 mb-1">Nama Barang</label>
                        <input
                          type="text"
                          required
                          value={row.itemName}
                          onChange={(e) =>
                            setEItems((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, itemName: e.target.value } : r))
                            )
                          }
                          className="glass-input w-full h-8 px-2.5 rounded"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] text-slate-300/80 mb-1">Merk / Spek</label>
                        <input
                          type="text"
                          value={row.brandSpec}
                          onChange={(e) =>
                            setEItems((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, brandSpec: e.target.value } : r))
                            )
                          }
                          className="glass-input w-full h-8 px-2.5 rounded"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] text-slate-300/80 mb-1">Kategori</label>
                        <select
                          value={row.category}
                          onChange={(e) =>
                            setEItems((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, category: e.target.value } : r))
                            )
                          }
                          className="glass-input w-full h-8 px-2 rounded"
                        >
                          <option value="Elektronik">Elektronik</option>
                          <option value="Furniture">Furniture</option>
                          <option value="Alat Kebersihan">Alat Kebersihan</option>
                          <option value="Multimedia">Multimedia</option>
                          <option value="Laboratorium">Laboratorium</option>
                        </select>
                      </div>
                      <div className="sm:col-span-1">
                        <label className="block text-[11px] text-slate-300/80 mb-1">Qty</label>
                        <input
                          type="number"
                          required
                          min={1}
                          max={1000}
                          value={row.qty}
                          onChange={(e) =>
                            setEItems((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, qty: Number(e.target.value) } : r))
                            )
                          }
                          className="glass-input w-full h-8 px-2 rounded font-mono"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] text-slate-300/80 mb-1">Harga Satuan (Rp)</label>
                        <input
                          type="number"
                          required
                          min={0}
                          value={row.estimatedUnitPrice}
                          onChange={(e) =>
                            setEItems((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, estimatedUnitPrice: Number(e.target.value) } : r
                              )
                            )
                          }
                          className="glass-input w-full h-8 px-2 rounded font-mono"
                        />
                      </div>
                      <div className="sm:col-span-2 flex items-center gap-1.5">
                        <div className="flex-1">
                          <label className="block text-[11px] text-slate-300/80 mb-1">Ruang Tujuan</label>
                          <input
                            type="text"
                            required
                            value={row.targetLocation}
                            onChange={(e) =>
                              setEItems((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, targetLocation: e.target.value } : r
                                )
                              )
                            }
                            className="glass-input w-full h-8 px-2 rounded"
                          />
                        </div>
                        {eItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setEItems((prev) => prev.filter((_, i) => i !== idx))}
                            className="h-8 px-2 text-rose-300 hover:bg-rose-500/15 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-emerald-500/15">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setEditTarget(null)}
                  className="btn-glass px-4 py-2 rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="btn-gold px-4 py-2 font-semibold rounded-lg disabled:opacity-50"
                >
                  {busy ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Procurement Confirmation Modal */}
      {deleteTarget && onDeleteProcurement && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <div className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-base font-display font-bold text-white">
                  Hapus Usulan {deleteTarget.procurementNo}?
                </h3>
                <p className="text-xs text-slate-300/80">
                  Usulan pengadaan dari <strong className="text-white">{deleteTarget.requesterUnit}</strong> akan dihapus permanen.
                </p>
              </div>
            </div>
            {modalError && (
              <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-100 flex items-start justify-between gap-2">
                <span>{modalError}</span>
                <button type="button" onClick={() => setModalError(null)} className="text-rose-300 hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleteTarget(null)}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setModalError(null);
                  try {
                    const res = await onDeleteProcurement(deleteTarget.id);
                    if (res.ok) {
                      setFeedback({ type: 'ok', text: res.message });
                      setDeleteTarget(null);
                    } else {
                      setModalError(res.message);
                    }
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-4 py-2 text-xs font-medium bg-rose-600/85 border border-rose-400/40 text-white rounded-lg hover:bg-rose-600 disabled:opacity-50"
              >
                {busy ? 'Menghapus...' : 'Ya, Hapus Usulan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
