import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  Download,
  FileText,
  Image as ImageIcon,
  PackageCheck,
  Pencil,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  Asset,
  BorrowRequest,
  BorrowStatus,
  CampusIdType,
  DashboardRole,
  QrTicket,
} from '../types/sarpras';
import { downloadOfficialBorrowPdf, downloadQrTicketCardImage } from '../utils/borrowPdfGenerator';
import { CAMPUS_IDENTITY } from '../config/campusIdentity';
import { BorrowStatusText, channelLabel } from './StatusText';

interface BorrowingsViewProps {
  requests: BorrowRequest[];
  assets: Asset[];
  activeRole: DashboardRole;
  selectedRequestId: string | null;
  onSelectRequest: (id: string | null) => void;
  onApprove: (id: string, note: string) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onReject: (id: string, reason: string) => Promise<void> | void;
  onRevokeQr: (id: string, reason: string) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onHandover: (id: string, qrCodeInput: string, conditionBefore: string) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onReturn: (id: string, conditionAfter: string, notes: string, qrCodeInput?: string) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onCreateManual: (payload: {
    requesterName: string;
    requesterCampusId: string;
    requesterIdType: CampusIdType;
    requesterUnit: string;
    assetId: string;
    qty: number;
    startAt: string;
    dueAt: string;
    purpose: string;
    usageLocation: string;
  }) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onUpdateBorrow?: (
    id: string,
    updates: {
      requesterName: string;
      requesterCampusId: string;
      requesterIdType: CampusIdType;
      requesterUnit: string;
      assetId: string;
      qty: number;
      startAt: string;
      dueAt: string;
      purpose: string;
      usageLocation: string;
      notes?: string;
    }
  ) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onDeleteBorrow?: (id: string) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onHydrateQrTicket?: (ticketId: string) => Promise<QrTicket | null>;
  onExtendQrTicket?: (borrowId: string) => Promise<{ ok: boolean; message: string; expiresAt?: string }>;
}

function getDefaultBorrowWindow(): { startAt: string; dueAt: string } {
  const pad = (n: number) => String(n).padStart(2, '0');
  const start = new Date();
  const due = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const fmtDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return {
    startAt: `${fmtDate(start)} 08:00`,
    dueAt: `${fmtDate(due)} 16:00`,
  };
}

function currentTimestampMinute(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

import { RealQrImageCode, RealQrScannerModal } from './RealQrScanner';

function DeterministicQrSvg({ token }: { token: string }) {
  return <RealQrImageCode value={token} className="w-32 h-32" alt={`QR Tiket ${token}`} />;
}

export function BorrowingsView({
  requests,
  assets,
  activeRole,
  selectedRequestId,
  onSelectRequest,
  onApprove,
  onReject,
  onRevokeQr,
  onHandover,
  onReturn,
  onCreateManual,
  onUpdateBorrow,
  onDeleteBorrow,
  onHydrateQrTicket,
  onExtendQrTicket,
}: BorrowingsViewProps) {
  const defaultWindow = useMemo(() => getDefaultBorrowWindow(), []);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'SEMUA' | BorrowStatus>('SEMUA');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [rejectModalId, setRejectModalId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const [revokeModalReq, setRevokeModalReq] = useState<BorrowRequest | null>(null);
  const [revokeReason, setRevokeReason] = useState('');

  const [handoverModalReq, setHandoverModalReq] = useState<BorrowRequest | null>(null);
  const [handoverTicketLoading, setHandoverTicketLoading] = useState(false);
  const [qrInput, setQrInput] = useState('');
  const [conditionBefore, setConditionBefore] = useState('');
  const [showScannerModal, setShowScannerModal] = useState(false);

  const [returnModalReq, setReturnModalReq] = useState<BorrowRequest | null>(null);
  const [conditionAfter, setConditionAfter] = useState('');
  const [returnNotes, setReturnNotes] = useState('');
  const [returnQrInput, setReturnQrInput] = useState('');
  const [showReturnScannerModal, setShowReturnScannerModal] = useState(false);

  const [letterModalReq, setLetterModalReq] = useState<BorrowRequest | null>(null);
  const [showManualForm, setShowManualForm] = useState(false);

  // Edit & Delete modals state
  const [editTarget, setEditTarget] = useState<BorrowRequest | null>(null);
  const [eName, setEName] = useState('');
  const [eId, setEId] = useState('');
  const [eIdType, setEIdType] = useState<CampusIdType>('NIM');
  const [eUnit, setEUnit] = useState('');
  const [eAssetId, setEAssetId] = useState('');
  const [eQty, setEQty] = useState(1);
  const [eStart, setEStart] = useState('');
  const [eDue, setEDue] = useState('');
  const [ePurpose, setEPurpose] = useState('');
  const [eLocation, setELocation] = useState('');
  const [eNotes, setENotes] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<BorrowRequest | null>(null);

  // Manual form state
  const [mName, setMName] = useState('');
  const [mId, setMId] = useState('');
  const [mIdType, setMIdType] = useState<CampusIdType>('NIM');
  const [mUnit, setMUnit] = useState('');
  const [mAssetId, setMAssetId] = useState(assets[0]?.id ?? '');
  const [mQty, setMQty] = useState(1);
  const [mStart, setMStart] = useState(defaultWindow.startAt);
  const [mDue, setMDue] = useState(defaultWindow.dueAt);
  const [mPurpose, setMPurpose] = useState('');
  const [mLocation, setMLocation] = useState('');

  const canApprove = activeRole === 'ADMIN_SARPRAS' || activeRole === 'SUPER_ADMIN';
  const canHandoverReturn =
    activeRole === 'PETUGAS_SARPRAS' || activeRole === 'ADMIN_SARPRAS' || activeRole === 'SUPER_ADMIN';

  const selectedReq = requests.find((r) => r.id === selectedRequestId) ?? null;

  const filtered = requests.filter((r) => {
    const matchStatus = statusFilter === 'SEMUA' || r.status === statusFilter;
    const q = search.toLowerCase().trim();
    const matchSearch =
      !q ||
      r.requestNo.toLowerCase().includes(q) ||
      r.requesterName.toLowerCase().includes(q) ||
      r.requesterCampusId.toLowerCase().includes(q) ||
      r.purpose.toLowerCase().includes(q);
    return matchStatus && matchSearch;
  });

  const openHandoverModal = async (req: BorrowRequest) => {
    setModalError(null);
    setHandoverModalReq(req);
    setQrInput(req.qrTicket?.tokenPreview ?? '');
    setConditionBefore('Barang lengkap, fisik baik, siap digunakan.');

    if (!req.qrTicket && req.qrTicketId && onHydrateQrTicket) {
      setHandoverTicketLoading(true);
      try {
        const fetched = await onHydrateQrTicket(req.qrTicketId);
        if (fetched) {
          setHandoverModalReq((prev) =>
            prev && prev.id === req.id ? { ...prev, qrTicket: fetched } : prev
          );
          setQrInput((prev) => prev || fetched.tokenPreview || '');
        }
      } catch {
        // Keep manual input available
      } finally {
        setHandoverTicketLoading(false);
      }
    }
  };

  const openEditModal = (req: BorrowRequest) => {
    setModalError(null);
    setEditTarget(req);
    setEName(req.requesterName);
    setEId(req.requesterCampusId);
    setEIdType(req.requesterIdType);
    setEUnit(req.requesterUnit);
    setEAssetId(req.items[0]?.assetId ?? assets[0]?.id ?? '');
    setEQty(req.items[0]?.qty ?? 1);
    setEStart(req.startAt);
    setEDue(req.dueAt);
    setEPurpose(req.purpose);
    setELocation(req.usageLocation);
    setENotes(req.notes ?? '');
  };

  const handleApproveClick = async (id: string) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setFeedback(null);
    try {
      const res = await onApprove(id, 'Disetujui sesuai ketersediaan stok dan jadwal kegiatan.');
      setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyetujui permohonan.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectModalId || !rejectReason.trim()) return;
    setIsSubmitting(true);
    setModalError(null);
    try {
      await onReject(rejectModalId, rejectReason.trim());
      setFeedback({ type: 'ok', text: 'Permohonan ditolak dan alasan telah dicatat ke log audit.' });
      setRejectModalId(null);
      setRejectReason('');
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Gagal menolak permohonan.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRevokeQrSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revokeModalReq || !revokeReason.trim()) return;
    setIsSubmitting(true);
    setModalError(null);
    try {
      const res = await onRevokeQr(revokeModalReq.id, revokeReason.trim());
      if (!res.ok) {
        setModalError(res.message);
        return;
      }
      setFeedback({ type: 'ok', text: res.message });
      setRevokeModalReq(null);
      setRevokeReason('');
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Gagal mencabut tiket QR.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleHandoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!handoverModalReq) return;
    setIsSubmitting(true);
    setModalError(null);
    try {
      const res = await onHandover(handoverModalReq.id, qrInput.trim(), conditionBefore.trim());
      if (!res.ok) {
        setModalError(res.message);
        setFeedback({ type: 'err', text: res.message });
        return;
      }
      setFeedback({ type: 'ok', text: res.message });
      setHandoverModalReq(null);
      setQrInput('');
      setConditionBefore('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mencatat serah terima barang.';
      setModalError(msg);
      setFeedback({ type: 'err', text: msg });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleExtendQrInsideModal = async () => {
    if (!handoverModalReq || !onExtendQrTicket) return;
    setIsSubmitting(true);
    setModalError(null);
    try {
      const res = await onExtendQrTicket(handoverModalReq.id);
      if (!res.ok) {
        setModalError(res.message);
        return;
      }
      if (res.expiresAt) {
        setHandoverModalReq((prev) =>
          prev && prev.qrTicket
            ? { ...prev, qrTicket: { ...prev.qrTicket, expiresAt: res.expiresAt! } }
            : prev
        );
      }
      setFeedback({ type: 'ok', text: res.message });
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Gagal memperpanjang masa QR.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReturnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnModalReq) return;
    setIsSubmitting(true);
    setModalError(null);
    try {
      const res = await onReturn(
        returnModalReq.id,
        conditionAfter.trim(),
        returnNotes.trim(),
        returnQrInput.trim()
      );
      if (!res.ok) {
        setModalError(res.message);
        return;
      }
      setFeedback({ type: 'ok', text: res.message });
      setReturnModalReq(null);
      setConditionAfter('');
      setReturnNotes('');
      setReturnQrInput('');
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Gagal mencatat pengembalian barang.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setModalError(null);
    try {
      const res = await onCreateManual({
        requesterName: mName.trim(),
        requesterCampusId: mId.trim(),
        requesterIdType: mIdType,
        requesterUnit: mUnit.trim(),
        assetId: mAssetId,
        qty: mQty,
        startAt: mStart.trim(),
        dueAt: mDue.trim(),
        purpose: mPurpose.trim(),
        usageLocation: mLocation.trim(),
      });
      if (!res.ok) {
        setModalError(res.message);
        return;
      }
      setFeedback({ type: 'ok', text: res.message });
      setShowManualForm(false);
      setMName('');
      setMId('');
      setMUnit('');
      setMPurpose('');
      setMLocation('');
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Gagal menyimpan permohonan.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || !onUpdateBorrow) return;
    setIsSubmitting(true);
    setModalError(null);
    try {
      const res = await onUpdateBorrow(editTarget.id, {
        requesterName: eName.trim(),
        requesterCampusId: eId.trim(),
        requesterIdType: eIdType,
        requesterUnit: eUnit.trim(),
        assetId: eAssetId,
        qty: eQty,
        startAt: eStart.trim(),
        dueAt: eDue.trim(),
        purpose: ePurpose.trim(),
        usageLocation: eLocation.trim(),
        notes: eNotes.trim() || undefined,
      });
      if (!res.ok) {
        setModalError(res.message);
        return;
      }
      setFeedback({ type: 'ok', text: res.message });
      setEditTarget(null);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Gagal memperbarui peminjaman.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !onDeleteBorrow) return;
    setIsSubmitting(true);
    setModalError(null);
    try {
      const res = await onDeleteBorrow(deleteTarget.id);
      if (!res.ok) {
        setModalError(res.message);
        return;
      }
      setFeedback({ type: 'ok', text: res.message });
      if (deleteTarget.id === selectedRequestId) {
        onSelectRequest(null);
      }
      setDeleteTarget(null);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Gagal menghapus peminjaman.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const filterOptions: { key: 'SEMUA' | BorrowStatus; label: string }[] = [
    { key: 'SEMUA', label: 'Semua' },
    { key: 'PENDING_REVIEW', label: 'Menunggu' },
    { key: 'APPROVED', label: 'Siap Serah Terima' },
    { key: 'HANDED_OVER', label: 'Dipinjam' },
    { key: 'OVERDUE', label: 'Terlambat' },
    { key: 'RETURNED', label: 'Selesai' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-display font-bold text-white">
            Manajemen Peminjaman Barang
          </h2>
          <p className="text-xs text-slate-300/75">
            Persetujuan admin menerbitkan Surat Pengantar PDF resmi dan Tiket QR Digital Terverifikasi; serah terima wajib dicatat petugas.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            const win = getDefaultBorrowWindow();
            setMStart(win.startAt);
            setMDue(win.dueAt);
            setModalError(null);
            setShowManualForm(true);
          }}
          className="btn-gold inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          Tambah Peminjaman
        </button>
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
          <button type="button" onClick={() => setFeedback(null)} className="text-xs font-medium underline">
            Tutup
          </button>
        </div>
      )}

      {/* Search & Filter */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-emerald-300/60 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nomor pinjam, nama pemohon, NIM/NIDN..."
            className="glass-input w-full h-9 pl-9 pr-3 text-sm rounded-lg"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-emerald-950/60 border border-emerald-500/15 rounded-lg self-start">
          {filterOptions.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setStatusFilter(opt.key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === opt.key
                  ? 'glass-nav-active text-amber-200 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Split layout: Table + Detail Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8 glass-panel rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-emerald-950/50 border-b border-emerald-500/15 text-xs font-medium text-emerald-200/80">
                <tr>
                  <th className="px-2 py-2.5">No. Permohonan</th>
                  <th className="px-2 py-2.5">Pemohon</th>
                  <th className="px-2 py-2.5">Barang</th>
                  <th className="px-2 py-2.5">Jadwal</th>
                  <th className="px-2 py-2.5">Status</th>
                  <th className="px-2 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-500/12">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-sm text-slate-400">
                      Tidak ada permohonan peminjaman pada filter ini.
                    </td>
                  </tr>
                ) : (
                  filtered.map((req) => {
                    const isSelected = selectedReq?.id === req.id;
                    const isEditable = req.status !== 'RETURNED' && req.status !== 'REJECTED';
                    return (
                      <tr
                        key={req.id}
                        onClick={() => onSelectRequest(req.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-emerald-500/15 border-l-2 border-l-amber-400'
                            : 'hover:bg-emerald-500/10'
                        }`}
                      >
                        <td className="px-2 py-2.5 align-top whitespace-nowrap">
                          <div className="font-mono text-[11px] font-semibold text-amber-200">
                            {req.requestNo}
                          </div>
                          <div className="text-[10.5px] text-slate-400">
                            {channelLabel(req.channelSource)}
                          </div>
                        </td>
                        <td className="px-2 py-2.5 align-top max-w-[115px]">
                          <div className="font-medium text-white leading-snug">{req.requesterName}</div>
                          <div className="text-[10.5px] text-slate-400 leading-snug">
                            {req.requesterIdType} {req.requesterCampusId} · {req.requesterUnit}
                          </div>
                        </td>
                        <td className="px-2 py-2.5 align-top text-xs text-slate-200 max-w-[125px]">
                          {req.items.map((i) => (
                            <div key={i.assetId} className="leading-snug">
                              <span className="font-mono font-semibold text-amber-200">{i.qty}x</span> {i.assetName}
                            </div>
                          ))}
                        </td>
                        <td className="px-2 py-2.5 align-top font-mono text-[10.5px] text-slate-300 tabular-nums max-w-[100px] leading-snug">
                          <div>{req.startAt}</div>
                          <div className="text-slate-400">s.d. {req.dueAt}</div>
                        </td>
                        <td className="px-2 py-2.5 align-top">
                          <BorrowStatusText status={req.status} compact />
                        </td>
                        <td className="px-2 py-2.5 align-top text-right whitespace-nowrap">
                          <div
                            className="inline-flex items-center justify-end gap-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {req.status === 'APPROVED' && canHandoverReturn && (
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectRequest(req.id);
                                  void openHandoverModal(req);
                                }}
                                className="btn-gold inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded"
                                title="Catat Serah Terima Barang"
                              >
                                <PackageCheck className="w-3 h-3" />
                                Serah Terima
                              </button>
                            )}
                            {canApprove && onUpdateBorrow && isEditable && (
                              <button
                                type="button"
                                onClick={() => openEditModal(req)}
                                className="p-1 text-slate-300 hover:text-white hover:bg-emerald-500/15 rounded"
                                aria-label={`Edit ${req.requestNo}`}
                                title="Edit permohonan"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canApprove && onDeleteBorrow && req.status !== 'RETURNED' && req.status !== 'REJECTED' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setModalError(null);
                                  setDeleteTarget(req);
                                }}
                                className="p-1 text-rose-300 hover:text-rose-200 hover:bg-rose-500/15 rounded"
                                aria-label={`Hapus ${req.requestNo}`}
                                title="Hapus permohonan"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Detail Panel */}
        <div className="xl:col-span-4 glass-panel-gold rounded-xl p-5 space-y-5">
          {!selectedReq ? (
            <div className="py-10 text-center space-y-2">
              <FileText className="w-8 h-8 text-emerald-300/40 mx-auto" />
              <div className="text-sm font-medium text-white">Pilih Permohonan</div>
              <p className="text-xs text-slate-400">
                Klik salah satu baris di tabel untuk meninjau rincian, menyetujui, melihat surat PDF/QR, atau mencatat serah terima.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-3 border-b border-emerald-500/15 pb-4">
                <div>
                  <div className="text-xs font-mono text-amber-300/90">{selectedReq.requestNo}</div>
                  <h3 className="font-display font-bold text-base text-white">
                    {selectedReq.requesterName}
                  </h3>
                  <div className="text-xs text-slate-400">
                    {selectedReq.requesterIdType} {selectedReq.requesterCampusId} · {selectedReq.requesterUnit}
                  </div>
                </div>
                <BorrowStatusText status={selectedReq.status} />
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <div className="text-slate-400">Tujuan &amp; Lokasi Penggunaan</div>
                  <div className="font-medium text-white mt-0.5">{selectedReq.purpose}</div>
                  <div className="text-slate-300">Lokasi: {selectedReq.usageLocation}</div>
                  {selectedReq.notes && (
                    <div className="text-slate-400 mt-1">Catatan pemohon: {selectedReq.notes}</div>
                  )}
                </div>

                <div>
                  <div className="text-slate-400 mb-1">Barang Diminta &amp; Cek Stok Terkini</div>
                  <div className="divide-y divide-emerald-500/12 border border-emerald-500/15 rounded-lg bg-emerald-950/35">
                    {selectedReq.items.map((item) => {
                      const asset = assets.find((a) => a.id === item.assetId);
                      const enough = (asset?.availableQty ?? 0) >= item.qty;
                      return (
                        <div key={item.assetId} className="px-3 py-2 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-medium text-white">{item.assetName}</div>
                            <div className="font-mono text-[11px] text-slate-400">{item.assetCode}</div>
                          </div>
                          <div className="text-right font-mono tabular-nums">
                            <div className="font-semibold text-amber-200">Diminta: {item.qty}</div>
                            <div className={enough ? 'text-emerald-300' : 'text-rose-300'}>
                              Tersedia: {asset?.availableQty ?? 0}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {selectedReq.decisionReason && (
                  <div className="p-3 glass-card rounded-lg">
                    <div className="font-medium text-white">
                      Keputusan ({selectedReq.decisionBy})
                    </div>
                    <div className="text-slate-300 mt-0.5">{selectedReq.decisionReason}</div>
                  </div>
                )}

                {selectedReq.qrTicket && (
                  <div className="p-3 glass-card rounded-lg space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-amber-200">Tiket QR Aman</span>
                      <span className="font-mono text-[11px] text-slate-300">
                        {selectedReq.qrTicket.ticketId}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-emerald-200">
                      Token: {selectedReq.qrTicket.tokenPreview}
                    </div>
                    <div className="text-[11px] text-slate-300">
                      Berlaku s.d. {selectedReq.qrTicket.expiresAt} ·{' '}
                      {selectedReq.qrTicket.revokedAt ? (
                        <span className="font-semibold text-rose-300">
                          Dicabut ({selectedReq.qrTicket.revokedAt})
                        </span>
                      ) : selectedReq.qrTicket.usedAt ? (
                        <span className="font-semibold text-emerald-300">
                          Sudah dipakai ({selectedReq.qrTicket.usedAt})
                        </span>
                      ) : (
                        'Belum digunakan'
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400">
                      QR Code menggunakan token digital terenkripsi (tanpa data pribadi) sebagai Tiket Resmi Verifikasi Serah Terima.
                    </p>
                  </div>
                )}

                {selectedReq.transaction && (
                  <div className="p-3 glass-card rounded-lg space-y-1.5">
                    <div className="font-semibold text-white">Catatan Serah Terima &amp; Kembali</div>
                    {selectedReq.transaction.handoverAt && (
                      <div className="text-slate-200">
                        Serah terima: <span className="font-mono text-amber-200">{selectedReq.transaction.handoverAt}</span> oleh{' '}
                        {selectedReq.transaction.handoverBy} — Kondisi awal: {selectedReq.transaction.conditionBefore}
                      </div>
                    )}
                    {selectedReq.transaction.returnAt && (
                      <div className="text-slate-200">
                        Pengembalian: <span className="font-mono text-emerald-200">{selectedReq.transaction.returnAt}</span> oleh{' '}
                        {selectedReq.transaction.returnBy} — Kondisi akhir: {selectedReq.transaction.conditionAfter}
                        {selectedReq.transaction.missingOrDamageNotes
                          ? ` (${selectedReq.transaction.missingOrDamageNotes})`
                          : ''}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="pt-2 border-t border-emerald-500/15 flex flex-wrap gap-2">
                {selectedReq.status === 'PENDING_REVIEW' && canApprove && (
                  <>
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => handleApproveClick(selectedReq.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-emerald-600/85 border border-emerald-400/40 text-white rounded-lg hover:bg-emerald-600 disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {isSubmitting ? 'Memproses...' : 'Setujui & Terbitkan QR'}
                    </button>
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => {
                        setModalError(null);
                        setRejectReason('');
                        setRejectModalId(selectedReq.id);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-rose-400/35 text-rose-200 bg-rose-500/15 rounded-lg hover:bg-rose-500/25 disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      Tolak
                    </button>
                  </>
                )}

                {selectedReq.qrTicket && (
                  <>
                    <button
                      type="button"
                      onClick={() => setLetterModalReq(selectedReq)}
                      className="btn-glass-gold inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      Pratinjau Surat &amp; QR
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadOfficialBorrowPdf(selectedReq)}
                      className="btn-glass inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Unduh PDF Surat
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void downloadQrTicketCardImage({
                          title: 'TIKET RESMI PEMINJAMAN ASET',
                          refNo: selectedReq.letterNo || selectedReq.requestNo,
                          requesterName: selectedReq.requesterName,
                          unit: selectedReq.requesterUnit,
                          details: selectedReq.items.map((i) => `${i.qty}x ${i.assetName}`).join(', '),
                          token: selectedReq.qrTicket!.tokenPreview,
                          expiresAt: selectedReq.qrTicket!.expiresAt,
                          filename: `Tiket_QR_${(selectedReq.letterNo || selectedReq.requestNo).replace(/[^a-zA-Z0-9_-]+/g, '_')}.png`,
                        });
                      }}
                      className="btn-glass inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      Unduh Gambar QR (PNG)
                    </button>
                  </>
                )}

                {selectedReq.status === 'APPROVED' && canHandoverReturn && (
                  <button
                    type="button"
                    onClick={() => void openHandoverModal(selectedReq)}
                    className="btn-gold inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg"
                  >
                    <PackageCheck className="w-3.5 h-3.5" />
                    Catat Serah Terima
                  </button>
                )}

                {selectedReq.qrTicket &&
                  !selectedReq.qrTicket.usedAt &&
                  !selectedReq.qrTicket.revokedAt &&
                  canApprove && (
                    <button
                      type="button"
                      onClick={() => {
                        setModalError(null);
                        setRevokeModalReq(selectedReq);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-rose-400/35 text-rose-200 bg-rose-500/15 rounded-lg hover:bg-rose-500/25"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      Cabut Tiket QR
                    </button>
                  )}

                {(selectedReq.status === 'HANDED_OVER' || selectedReq.status === 'OVERDUE') &&
                  canHandoverReturn && (
                    <button
                      type="button"
                      onClick={() => {
                        setModalError(null);
                        setReturnModalReq(selectedReq);
                        setReturnQrInput(selectedReq.qrTicket?.tokenPreview ?? '');
                        setConditionAfter('Lengkap dan berfungsi normal.');
                        setReturnNotes('');
                      }}
                      className="btn-gold inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Catat Pengembalian
                    </button>
                  )}

                {canApprove &&
                  onUpdateBorrow &&
                  selectedReq.status !== 'RETURNED' &&
                  selectedReq.status !== 'REJECTED' && (
                    <button
                      type="button"
                      onClick={() => openEditModal(selectedReq)}
                      className="btn-glass inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit
                    </button>
                  )}

                {canApprove && onDeleteBorrow && (
                  <button
                    type="button"
                    onClick={() => {
                      setModalError(null);
                      setDeleteTarget(selectedReq);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-rose-400/35 bg-rose-500/15 text-rose-200 rounded-lg hover:bg-rose-500/25"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Hapus
                  </button>
                )}

              </div>
            </>
          )}
        </div>
      </div>

      {/* Official PDF Letter & QR Ticket Preview Modal */}
      {letterModalReq && letterModalReq.qrTicket && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-modal rounded-xl max-w-2xl w-full max-h-[92vh] overflow-y-auto">
            <div className="px-6 py-3 border-b border-emerald-500/15 flex items-center justify-between no-print">
              <span className="text-sm font-display font-semibold text-white">
                Surat Peminjaman Resmi &amp; Tiket QR
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void downloadQrTicketCardImage({
                      title: 'TIKET RESMI PEMINJAMAN ASET',
                      refNo: letterModalReq.letterNo || letterModalReq.requestNo,
                      requesterName: letterModalReq.requesterName,
                      unit: letterModalReq.requesterUnit,
                      details: letterModalReq.items.map((i) => `${i.qty}x ${i.assetName}`).join(', '),
                      token: letterModalReq.qrTicket!.tokenPreview,
                      expiresAt: letterModalReq.qrTicket!.expiresAt,
                      filename: `Tiket_QR_${(letterModalReq.letterNo || letterModalReq.requestNo).replace(/[^a-zA-Z0-9_-]+/g, '_')}.png`,
                    });
                  }}
                  className="btn-glass inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  Unduh Gambar QR
                </button>
                <button
                  type="button"
                  onClick={() => downloadOfficialBorrowPdf(letterModalReq)}
                  className="btn-gold inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md"
                >
                  <Download className="w-3.5 h-3.5" />
                  Unduh PDF Resmi
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="btn-glass inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Cetak
                </button>
                <button
                  type="button"
                  onClick={() => setLetterModalReq(null)}
                  className="p-1.5 text-slate-400 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="m-6 bg-white rounded-lg p-8 space-y-6 text-slate-900">
              <div className="border-b-2 border-slate-900 pb-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-semibold tracking-wide text-slate-600">
                    {CAMPUS_IDENTITY.upperName}
                  </div>
                  <div className="text-lg font-display font-bold">
                    {CAMPUS_IDENTITY.unitUpperName}
                  </div>
                  <div className="text-xs text-slate-500">
                    {CAMPUS_IDENTITY.address} · Dokumen Persetujuan Peminjaman Aset
                  </div>
                </div>
                <div className="text-right text-xs font-mono">
                  <div>No: {letterModalReq.letterNo}</div>
                  <div>Ref: {letterModalReq.requestNo}</div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 text-xs">
                <div>
                  <div className="text-slate-500">Peminjam</div>
                  <div className="font-semibold">{letterModalReq.requesterName}</div>
                  <div>
                    {letterModalReq.requesterIdType}: {letterModalReq.requesterCampusId}
                  </div>
                  <div>Unit: {letterModalReq.requesterUnit}</div>
                </div>
                <div>
                  <div className="text-slate-500">Waktu &amp; Lokasi Penggunaan</div>
                  <div className="font-mono">Mulai: {letterModalReq.startAt}</div>
                  <div className="font-mono">Kembali: {letterModalReq.dueAt}</div>
                  <div>Lokasi: {letterModalReq.usageLocation}</div>
                </div>
              </div>

              <table className="w-full text-left text-xs border border-slate-300">
                <thead className="bg-slate-100 border-b border-slate-300">
                  <tr>
                    <th className="px-3 py-2">Kode Aset</th>
                    <th className="px-3 py-2">Nama Barang</th>
                    <th className="px-3 py-2 text-right">Jumlah</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {letterModalReq.items.map((item) => (
                    <tr key={item.assetId}>
                      <td className="px-3 py-2 font-mono">{item.assetCode}</td>
                      <td className="px-3 py-2">{item.assetName}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{item.qty} unit</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 pt-4 border-t border-slate-200">
                <div className="flex items-center gap-4">
                  <DeterministicQrSvg token={letterModalReq.qrTicket.tokenPreview} />
                  <div className="text-xs space-y-1">
                    <div className="font-semibold">Tiket Verifikasi Petugas</div>
                    <div className="font-mono text-slate-700">{letterModalReq.qrTicket.tokenPreview}</div>
                    <div className="text-slate-500">
                      Berlaku hingga: {letterModalReq.qrTicket.expiresAt}
                    </div>
                    <div className="text-[11px] text-slate-500 max-w-xs">
                      QR Code Tiket Digital Resmi. Penyerahan barang disahkan setelah Petugas SARPRAS melakukan verifikasi dan pencatatan serah terima.
                    </div>
                  </div>
                </div>

                <div className="text-xs text-right">
                  <div className="text-slate-500">
                    {CAMPUS_IDENTITY.city},{' '}
                    {letterModalReq.decisionAt ? letterModalReq.decisionAt.slice(0, 10) : '-'}
                  </div>
                  <div className="text-slate-500">Disetujui oleh,</div>
                  <div className="font-semibold mt-8 underline underline-offset-4 decoration-slate-400">
                    {letterModalReq.decisionBy || CAMPUS_IDENTITY.sarprasHeadName}
                  </div>
                  <div className="text-slate-600 font-medium mt-0.5">
                    {CAMPUS_IDENTITY.sarprasHeadTitle}: {CAMPUS_IDENTITY.sarprasHeadName}
                  </div>
                  <div className="text-[11px] text-slate-500">{CAMPUS_IDENTITY.name}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Handover Modal */}
      {handoverModalReq && (() => {
        const ticket = handoverModalReq.qrTicket;
        const nowCheck = currentTimestampMinute();
        const isExpired = Boolean(ticket && !ticket.usedAt && !ticket.revokedAt && ticket.expiresAt < nowCheck);
        return (
          <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <form
              onSubmit={handleHandoverSubmit}
              className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4 text-slate-200"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-display font-bold text-white">
                    Catat Serah Terima Barang (Petugas)
                  </h3>
                  <p className="text-xs text-slate-400 font-mono mt-0.5">
                    {handoverModalReq.requestNo} · {handoverModalReq.requesterName}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setHandoverModalReq(null);
                    setModalError(null);
                  }}
                  className="p-1 text-slate-400 hover:text-white rounded-lg"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {modalError && (
                <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-200">
                  {modalError}
                </div>
              )}

              {handoverTicketLoading ? (
                <div className="p-3 rounded-lg border border-emerald-500/20 bg-emerald-950/50 text-xs text-slate-300">
                  Memuat detail tiket QR dari server...
                </div>
              ) : ticket ? (
                <div
                  className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                    isExpired
                      ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                      : 'bg-emerald-950/50 border-emerald-500/20 text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-white">Tiket {ticket.ticketId}</span>
                    <span className="font-mono text-amber-300">{ticket.expiresAt}</span>
                  </div>
                  {isExpired && (
                    <div className="flex flex-col gap-2 pt-1">
                      <span>Tiket QR sudah melewati batas waktu ({ticket.expiresAt}). Perpanjang dulu agar serah terima dapat diverifikasi.</span>
                      {canApprove && onExtendQrTicket && (
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={handleExtendQrInsideModal}
                          className="btn-glass-gold inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md disabled:opacity-50"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Perpanjang Masa QR (+24 Jam)
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : null}

              <p className="text-xs text-slate-300">
                Pindai atau masukkan token tiket QR peminjam untuk verifikasi sebelum menyerahkan barang.
              </p>
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-emerald-100/85">Token Tiket QR</label>
                <button
                  type="button"
                  onClick={() => setShowScannerModal(true)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-amber-300 hover:text-amber-200 underline"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  Buka Kamera / Scan QR
                </button>
              </div>
              <input
                required
                value={qrInput}
                onChange={(e) => setQrInput(e.target.value)}
                placeholder="SARPRAS-TK-..."
                className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
              />

              <RealQrScannerModal
                isOpen={showScannerModal}
                onClose={() => setShowScannerModal(false)}
                onScanSuccess={(scanned) => {
                  setQrInput(scanned.trim());
                  setShowScannerModal(false);
                  setFeedback({ type: 'ok', text: `Berhasil memindai QR: ${scanned.trim()}` });
                }}
              />
              <div>
                <label className="block text-xs font-medium text-emerald-100/85 mb-1">
                  Kondisi Awal Barang &amp; Kelengkapan
                </label>
                <textarea
                  required
                  rows={3}
                  value={conditionBefore}
                  onChange={(e) => setConditionBefore(e.target.value)}
                  className="glass-input w-full p-3 rounded-lg text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => {
                    setHandoverModalReq(null);
                    setModalError(null);
                  }}
                  className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="btn-gold px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50"
                >
                  {isSubmitting ? 'Memproses...' : 'Verifikasi QR & Serahkan'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Return Modal */}
      {returnModalReq && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleReturnSubmit}
            className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4 text-slate-200"
          >
            <h3 className="text-base font-display font-bold text-white">
              Catat Pengembalian Barang (Petugas)
            </h3>
            <p className="text-xs text-slate-300">
              Pindai atau masukkan tiket QR peminjam dan periksa kondisi akhir barang untuk menyelesaikan peminjaman dan memulihkan stok.
            </p>

            {modalError && (
              <div className="p-3 text-xs bg-rose-500/15 border border-rose-400/35 text-rose-200 rounded-lg flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-300" />
                <span>{modalError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-emerald-100/85">Token Tiket QR Pengembalian</label>
                <button
                  type="button"
                  onClick={() => setShowReturnScannerModal(true)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-amber-300 hover:text-amber-200 underline"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  Buka Kamera / Scan QR
                </button>
              </div>
              <input
                value={returnQrInput}
                onChange={(e) => setReturnQrInput(e.target.value)}
                placeholder="SARPRAS-TK-... (opsional jika input manual)"
                className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
              />
            </div>

            <RealQrScannerModal
              isOpen={showReturnScannerModal}
              onClose={() => setShowReturnScannerModal(false)}
              onScanSuccess={(scanned) => {
                setReturnQrInput(scanned.trim());
                setShowReturnScannerModal(false);
                setFeedback({ type: 'ok', text: `Berhasil memindai QR pengembalian: ${scanned.trim()}` });
              }}
            />

            <div>
              <label className="block text-xs font-medium text-emerald-100/85 mb-1">Kondisi Akhir</label>
              <input
                required
                value={conditionAfter}
                onChange={(e) => setConditionAfter(e.target.value)}
                className="glass-input w-full h-9 px-3 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-emerald-100/85 mb-1">
                Catatan Kekurangan / Kerusakan (Opsional)
              </label>
              <textarea
                rows={2}
                value={returnNotes}
                onChange={(e) => setReturnNotes(e.target.value)}
                placeholder="Kosongkan jika lengkap dan aman..."
                className="glass-input w-full p-3 rounded-lg text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  setReturnModalReq(null);
                  setModalError(null);
                }}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="btn-gold px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50"
              >
                {isSubmitting ? 'Menyimpan...' : 'Tutup Transaksi & Pulihkan Stok'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Revoke QR Ticket Modal */}
      {revokeModalReq && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleRevokeQrSubmit}
            className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4 text-slate-200"
          >
            <div className="flex items-start justify-between">
              <h3 className="text-base font-display font-bold text-white">
                Cabut Tiket QR ({revokeModalReq.qrTicket?.ticketId})
              </h3>
              <button
                type="button"
                onClick={() => {
                  setRevokeModalReq(null);
                  setRevokeReason('');
                  setModalError(null);
                }}
                className="text-slate-400 hover:text-white rounded-lg p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-300">
              Setelah dicabut, tiket QR ini langsung ditolak apabila dipindai oleh petugas di gudang.
            </p>
            {modalError && (
              <div className="p-3 text-xs bg-rose-500/15 border border-rose-400/35 text-rose-200 rounded-lg">
                {modalError}
              </div>
            )}
            <textarea
              required
              rows={3}
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              placeholder="Contoh: Peminjam membatalkan jadwal atau tiket QR perlu diterbitkan ulang."
              className="glass-input w-full p-3 rounded-lg text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  setRevokeModalReq(null);
                  setRevokeReason('');
                  setModalError(null);
                }}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-4 py-2 text-xs font-medium bg-rose-600/85 border border-rose-400/40 text-white rounded-lg hover:bg-rose-600 disabled:opacity-50"
              >
                {isSubmitting ? 'Mencabut...' : 'Cabut Tiket QR'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reject Reason Modal */}
      {rejectModalId && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleRejectSubmit}
            className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4 text-slate-200"
          >
            <div className="flex items-start justify-between">
              <h3 className="text-base font-display font-bold text-white">
                Tolak Permohonan Peminjaman
              </h3>
              <button
                type="button"
                onClick={() => {
                  setRejectModalId(null);
                  setRejectReason('');
                  setModalError(null);
                }}
                className="text-slate-400 hover:text-white rounded-lg p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {modalError && (
              <div className="p-3 text-xs bg-rose-500/15 border border-rose-400/35 text-rose-200 rounded-lg">
                {modalError}
              </div>
            )}
            <textarea
              required
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Tuliskan alasan penolakan yang jelas untuk pemohon..."
              className="glass-input w-full p-3 rounded-lg text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  setRejectModalId(null);
                  setRejectReason('');
                  setModalError(null);
                }}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-4 py-2 text-xs font-medium bg-rose-600/85 border border-rose-400/40 text-white rounded-lg hover:bg-rose-600 disabled:opacity-50"
              >
                {isSubmitting ? 'Memproses...' : 'Konfirmasi Tolak'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manual Fallback Modal */}
      {showManualForm && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleManualSubmit}
            className="glass-modal rounded-xl max-w-lg w-full overflow-hidden text-slate-200"
          >
            <div className="px-6 py-4 border-b border-emerald-500/15 flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-white">
                Form Tambah Peminjaman
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowManualForm(false);
                  setModalError(null);
                }}
                className="p-1 text-slate-400 hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-3 text-sm max-h-[75vh] overflow-y-auto">
              {modalError && (
                <div className="p-3 text-xs bg-rose-500/15 border border-rose-400/35 text-rose-200 rounded-lg">
                  {modalError}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Nama Pemohon</label>
                  <input
                    required
                    value={mName}
                    onChange={(e) => setMName(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-emerald-100/85 mb-1">Tipe</label>
                    <select
                      value={mIdType}
                      onChange={(e) => setMIdType(e.target.value as 'NIM' | 'NIDN' | 'NIY')}
                      className="glass-input w-full h-9 px-2 rounded-lg text-xs"
                    >
                      <option value="NIM">NIM</option>
                      <option value="NIDN">NIDN</option>
                      <option value="NIY">NIY</option>
                    </select>
                  </div>
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-emerald-100/85 mb-1">Nomor ID</label>
                    <input
                      required
                      value={mId}
                      onChange={(e) => setMId(e.target.value)}
                      className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
                    />
                  </div>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-emerald-100/85 mb-1">Unit / Prodi / Ormawa</label>
                <input
                  required
                  value={mUnit}
                  onChange={(e) => setMUnit(e.target.value)}
                  className="glass-input w-full h-9 px-3 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Barang</label>
                  <select
                    value={mAssetId}
                    onChange={(e) => setMAssetId(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                  >
                    {assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} (Tersedia: {a.availableQty})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Jumlah</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={mQty}
                    onChange={(e) => setMQty(Number(e.target.value))}
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Waktu Mulai</label>
                  <input
                    required
                    value={mStart}
                    onChange={(e) => setMStart(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Batas Kembali</label>
                  <input
                    required
                    value={mDue}
                    onChange={(e) => setMDue(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-emerald-100/85 mb-1">Tujuan Kegiatan</label>
                <input
                  required
                  value={mPurpose}
                  onChange={(e) => setMPurpose(e.target.value)}
                  className="glass-input w-full h-9 px-3 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-emerald-100/85 mb-1">Lokasi Penggunaan</label>
                <input
                  required
                  value={mLocation}
                  onChange={(e) => setMLocation(e.target.value)}
                  className="glass-input w-full h-9 px-3 rounded-lg"
                />
              </div>
            </div>
            <div className="px-6 py-3 bg-emerald-950/50 border-t border-emerald-500/15 flex justify-end gap-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setShowManualForm(false)}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="btn-gold px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50"
              >
                {isSubmitting ? 'Menyimpan...' : 'Simpan ke Antrean'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Borrow Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleEditSubmit}
            className="glass-modal rounded-xl max-w-lg w-full overflow-hidden text-slate-200"
          >
            <div className="px-6 py-4 border-b border-emerald-500/15 flex items-center justify-between">
              <div>
                <h3 className="text-base font-display font-bold text-white">
                  Edit Peminjaman {editTarget.requestNo}
                </h3>
                {editTarget.status !== 'PENDING_REVIEW' && (
                  <p className="text-[11px] text-amber-300 mt-0.5">
                    Permohonan sudah disetujui/dipinjam: identitas &amp; kuantitas dikunci agar stok tetap konsisten.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-3 text-sm max-h-[75vh] overflow-y-auto">
              {modalError && (
                <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-200">
                  {modalError}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Nama Pemohon</label>
                  <input
                    required
                    disabled={editTarget.status !== 'PENDING_REVIEW'}
                    value={eName}
                    onChange={(e) => setEName(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-emerald-100/85 mb-1">Tipe</label>
                    <select
                      disabled={editTarget.status !== 'PENDING_REVIEW'}
                      value={eIdType}
                      onChange={(e) => setEIdType(e.target.value as CampusIdType)}
                      className="glass-input w-full h-9 px-2 rounded-lg text-xs disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <option value="NIM">NIM</option>
                      <option value="NIDN">NIDN</option>
                      <option value="NIY">NIY</option>
                    </select>
                  </div>
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-emerald-100/85 mb-1">Nomor ID</label>
                    <input
                      required
                      disabled={editTarget.status !== 'PENDING_REVIEW'}
                      value={eId}
                      onChange={(e) => setEId(e.target.value)}
                      className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs disabled:opacity-50 disabled:cursor-not-allowed"
                    />
                  </div>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-emerald-100/85 mb-1">Unit / Prodi / Ormawa</label>
                <input
                  required
                  disabled={editTarget.status !== 'PENDING_REVIEW'}
                  value={eUnit}
                  onChange={(e) => setEUnit(e.target.value)}
                  className="glass-input w-full h-9 px-3 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Barang</label>
                  <select
                    disabled={editTarget.status !== 'PENDING_REVIEW'}
                    value={eAssetId}
                    onChange={(e) => setEAssetId(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg text-xs disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} (Tersedia: {a.availableQty})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Jumlah</label>
                  <input
                    type="number"
                    min={1}
                    required
                    disabled={editTarget.status !== 'PENDING_REVIEW'}
                    value={eQty}
                    onChange={(e) => setEQty(Number(e.target.value))}
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Waktu Mulai</label>
                  <input
                    required
                    value={eStart}
                    onChange={(e) => setEStart(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Batas Kembali</label>
                  <input
                    required
                    value={eDue}
                    onChange={(e) => setEDue(e.target.value)}
                    className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-emerald-100/85 mb-1">Tujuan Kegiatan</label>
                <input
                  required
                  value={ePurpose}
                  onChange={(e) => setEPurpose(e.target.value)}
                  className="glass-input w-full h-9 px-3 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-emerald-100/85 mb-1">Lokasi Penggunaan</label>
                <input
                  required
                  value={eLocation}
                  onChange={(e) => setELocation(e.target.value)}
                  className="glass-input w-full h-9 px-3 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-emerald-100/85 mb-1">Catatan (Opsional)</label>
                <textarea
                  rows={2}
                  value={eNotes}
                  onChange={(e) => setENotes(e.target.value)}
                  className="glass-input w-full p-2.5 rounded-lg text-xs"
                />
              </div>
            </div>
            <div className="px-6 py-3 bg-emerald-950/50 border-t border-emerald-500/15 flex justify-end gap-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setEditTarget(null)}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="btn-gold px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50"
              >
                {isSubmitting ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4 text-slate-200">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-base font-display font-bold text-white">
                  Hapus Permohonan {deleteTarget.requestNo}?
                </h3>
                <p className="text-xs text-slate-300">
                  Permohonan atas nama <strong className="text-white">{deleteTarget.requesterName}</strong> beserta tiket QR dan transaksi terkait akan dihapus permanen.
                  {(deleteTarget.status === 'APPROVED' ||
                    deleteTarget.status === 'HANDED_OVER' ||
                    deleteTarget.status === 'OVERDUE') &&
                    ' Stok barang yang sedang direservasi/dipinjam akan otomatis dipulihkan.'}
                </p>
              </div>
            </div>
            {modalError && (
              <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-200">
                {modalError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setDeleteTarget(null)}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 text-xs font-medium bg-rose-600/85 border border-rose-400/40 text-white rounded-lg hover:bg-rose-600 disabled:opacity-50"
              >
                {isSubmitting ? 'Menghapus...' : 'Ya, Hapus Data'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
