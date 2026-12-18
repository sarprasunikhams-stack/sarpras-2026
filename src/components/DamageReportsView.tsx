import React, { useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  FileCheck2,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import {
  Asset,
  CampusUser,
  DamageReport,
  DamageStatus,
  DamageUrgency,
  DashboardRole,
} from '../types/sarpras';
import { validateAttachmentMeta } from '../utils/validators';
import { DamageStatusText, UrgencyText, channelLabel } from './StatusText';

interface DamageReportsViewProps {
  reports: DamageReport[];
  assets: Asset[];
  staffList: CampusUser[];
  activeRole: DashboardRole;
  onAssignStaff: (reportId: string, staffUid: string) => Promise<void> | void;
  onUpdateProgress: (
    reportId: string,
    note: string,
    nextStatus: DamageStatus,
    repairProofName?: string
  ) => Promise<void> | void;
  onCreateReport: (payload: {
    assetCode?: string;
    assetOrLocation: string;
    reporterName: string;
    description: string;
    urgency: DamageUrgency;
    photoName?: string;
    photoSizeBytes?: number;
  }) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onUpdateReport?: (
    reportId: string,
    updates: {
      assetCode?: string;
      assetOrLocation: string;
      reporterName: string;
      description: string;
      urgency: DamageUrgency;
    }
  ) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
  onDeleteReport?: (reportId: string) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };
}

export function DamageReportsView({
  reports,
  assets,
  staffList,
  activeRole,
  onAssignStaff,
  onUpdateProgress,
  onCreateReport,
  onUpdateReport,
  onDeleteReport,
}: DamageReportsViewProps) {
  const [statusFilter, setStatusFilter] = useState<'SEMUA' | 'AKTIF' | 'CLOSED'>('SEMUA');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [assignModalId, setAssignModalId] = useState<string | null>(null);
  const [selectedStaffUid, setSelectedStaffUid] = useState(staffList[0]?.uid ?? '');

  const [progressModalReport, setProgressModalReport] = useState<DamageReport | null>(null);
  const [progressNote, setProgressNote] = useState('');
  const [nextStatus, setNextStatus] = useState<DamageStatus>('IN_PROGRESS');
  const [repairProofFile, setRepairProofFile] = useState<{ name: string; size: number } | null>(null);

  const [reworkTarget, setReworkTarget] = useState<DamageReport | null>(null);
  const [reworkNote, setReworkNote] = useState('');

  const [editTarget, setEditTarget] = useState<DamageReport | null>(null);
  const [eAssetCode, setEAssetCode] = useState('');
  const [eLocation, setELocation] = useState('');
  const [eReporter, setEReporter] = useState('');
  const [eUrgency, setEUrgency] = useState<DamageUrgency>('SEDANG');
  const [eDesc, setEDesc] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<DamageReport | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [selectedAssetCode, setSelectedAssetCode] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newReporter, setNewReporter] = useState('');
  const [newUrgency, setNewUrgency] = useState<DamageUrgency>('SEDANG');
  const [newDesc, setNewDesc] = useState('');
  const [photoFile, setPhotoFile] = useState<{ name: string; size: number } | null>(null);

  const canAssignOrClose = activeRole === 'ADMIN_SARPRAS' || activeRole === 'SUPER_ADMIN';
  const canUpdateWork =
    activeRole === 'PETUGAS_SARPRAS' || activeRole === 'ADMIN_SARPRAS' || activeRole === 'SUPER_ADMIN';

  const filtered = reports.filter((r) => {
    if (statusFilter === 'AKTIF') return r.status !== 'CLOSED';
    if (statusFilter === 'CLOSED') return r.status === 'CLOSED';
    return true;
  });

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignModalId || !selectedStaffUid) return;
    await onAssignStaff(assignModalId, selectedStaffUid);
    setFeedback({ type: 'ok', text: 'Petugas SARPRAS berhasil ditugaskan untuk penanganan tiket.' });
    setAssignModalId(null);
  };

  const handleProgressSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!progressModalReport || !progressNote.trim()) return;
    if (repairProofFile) {
      const check = validateAttachmentMeta(repairProofFile.name, repairProofFile.size);
      if (!check.ok) {
        setFeedback({ type: 'err', text: check.error || 'File bukti perbaikan tidak valid.' });
        return;
      }
    }
    await onUpdateProgress(
      progressModalReport.id,
      progressNote.trim(),
      nextStatus,
      repairProofFile?.name
    );
    setFeedback({
      type: 'ok',
      text:
        nextStatus === 'VERIFICATION'
          ? `Progres ${progressModalReport.reportNo} dikirim untuk verifikasi Admin SARPRAS.`
          : `Progres perbaikan ${progressModalReport.reportNo} diperbarui.`,
    });
    setProgressModalReport(null);
    setProgressNote('');
    setRepairProofFile(null);
  };

  const handleReworkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reworkTarget || !reworkNote.trim()) return;
    await onUpdateProgress(
      reworkTarget.id,
      `Perbaikan belum lolos verifikasi: ${reworkNote.trim()}`,
      'IN_PROGRESS'
    );
    setFeedback({
      type: 'ok',
      text: `Tiket ${reworkTarget.reportNo} dikembalikan ke petugas untuk perbaikan ulang.`,
    });
    setReworkTarget(null);
    setReworkNote('');
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (photoFile) {
      const check = validateAttachmentMeta(photoFile.name, photoFile.size);
      if (!check.ok) {
        setFeedback({ type: 'err', text: check.error || 'File foto kondisi tidak valid.' });
        return;
      }
    }
    const res = await onCreateReport({
      assetCode: selectedAssetCode || undefined,
      assetOrLocation: newLocation.trim(),
      reporterName: newReporter.trim() || 'Admin SARPRAS',
      description: newDesc.trim(),
      urgency: newUrgency,
      photoName: photoFile?.name,
      photoSizeBytes: photoFile?.size,
    });
    setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
    if (res.ok) {
      setSelectedAssetCode('');
      setNewLocation('');
      setNewReporter('');
      setNewDesc('');
      setPhotoFile(null);
      setShowCreateModal(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-display font-bold text-white">
            Tiket Laporan Kerusakan
          </h2>
          <p className="text-xs text-slate-300/75">
            Penerbitan tiket kerusakan dengan foto kondisi opsional, penugasan petugas, bukti perbaikan, dan verifikasi penutupan.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setFeedback(null);
            setShowCreateModal(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold btn-gold rounded-lg whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          Buat Tiket Kerusakan
        </button>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-xl border text-sm flex items-center justify-between gap-4 ${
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

      <div className="flex items-center gap-1 p-1 bg-emerald-950/60 border border-emerald-500/15 rounded-lg self-start w-fit">
        {[
          { key: 'SEMUA', label: 'Semua Tiket' },
          { key: 'AKTIF', label: 'Masih Aktif' },
          { key: 'CLOSED', label: 'Sudah Ditutup' },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setStatusFilter(tab.key as 'SEMUA' | 'AKTIF' | 'CLOSED')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              statusFilter === tab.key
                ? 'glass-nav-active text-amber-200 font-semibold'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="space-y-4">
        {filtered.length === 0 ? (
          <div className="glass-panel rounded-xl p-10 text-center text-sm text-slate-400">
            Tidak ada tiket laporan kerusakan pada filter ini.
          </div>
        ) : (
          filtered.map((rep) => (
          <div
            key={rep.id}
            className="glass-panel-gold rounded-xl p-5 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300/80">
                  <span className="font-mono font-semibold text-amber-200">{rep.reportNo}</span>
                  {rep.assetCode && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-emerald-300/85">{rep.assetCode}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <UrgencyText urgency={rep.urgency} />
                  <span aria-hidden="true">·</span>
                  <span>{channelLabel(rep.channelSource)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{rep.createdAt}</span>
                </div>
                <h3 className="font-display font-semibold text-base text-white">
                  {rep.assetOrLocation}
                </h3>
                <p className="text-sm text-slate-200/90">{rep.description}</p>
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 pt-0.5">
                  <span>Pelapor: {rep.reporterName}</span>
                  {rep.hasPhoto && (
                    <span className="inline-flex items-center gap-1 text-slate-200">
                      <Camera className="w-3.5 h-3.5 text-amber-300" />
                      {rep.photoName ? `Foto kondisi: ${rep.photoName}` : 'Melampirkan foto kondisi'}
                    </span>
                  )}
                  {rep.repairProofName && (
                    <span className="inline-flex items-center gap-1 text-emerald-300">
                      <FileCheck2 className="w-3.5 h-3.5" />
                      Bukti perbaikan: {rep.repairProofName}
                    </span>
                  )}
                  {rep.closedAt && (
                    <span className="font-mono text-slate-300">Ditutup: {rep.closedAt}</span>
                  )}
                </div>
              </div>

              <div className="flex flex-col sm:items-end gap-2 shrink-0">
                <DamageStatusText status={rep.status} />
                <div className="text-xs text-slate-300">
                  {rep.assignedToName ? `Petugas: ${rep.assignedToName}` : 'Belum ada petugas'}
                </div>
              </div>
            </div>

            {rep.progressNotes.length > 0 && (
              <div className="pt-3 border-t border-emerald-500/15 space-y-1.5">
                <div className="text-xs font-medium text-amber-200/90">Histori Penanganan &amp; Progres:</div>
                {rep.progressNotes.map((note, idx) => (
                  <div key={idx} className="text-xs text-slate-200/90 pl-2 flex items-start gap-2">
                    <span className="text-emerald-400 select-none">•</span>
                    <span>{note}</span>
                  </div>
                ))}
              </div>
            )}

            {(rep.status !== 'CLOSED' || canAssignOrClose) && (
              <div className="pt-3 border-t border-emerald-500/15 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  {rep.status !== 'CLOSED' && canAssignOrClose && (
                    <button
                      type="button"
                      onClick={() => {
                        setAssignModalId(rep.id);
                        setSelectedStaffUid(rep.assignedToUid ?? staffList[0]?.uid ?? '');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium btn-glass rounded-md"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      {rep.assignedToName ? 'Ganti Petugas' : 'Tugaskan Petugas'}
                    </button>
                  )}

                  {rep.status !== 'CLOSED' && canUpdateWork && (
                    <button
                      type="button"
                      onClick={() => {
                        setProgressModalReport(rep);
                        setNextStatus(rep.status === 'VERIFICATION' ? 'VERIFICATION' : 'IN_PROGRESS');
                        setProgressNote('');
                        setRepairProofFile(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium btn-glass-gold rounded-md"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      Perbarui Progres &amp; Bukti
                    </button>
                  )}

                  {canAssignOrClose && rep.status === 'VERIFICATION' && (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          await onUpdateProgress(
                            rep.id,
                            'Perbaikan diverifikasi selesai dan tiket ditutup.',
                            'CLOSED'
                          );
                          setFeedback({
                            type: 'ok',
                            text: `Tiket ${rep.reportNo} diverifikasi selesai dan ditutup permanen.`,
                          });
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-600 text-white rounded-md hover:bg-emerald-500"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Verifikasi &amp; Tutup Tiket
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setReworkTarget(rep);
                          setReworkNote('');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium btn-glass-gold rounded-md"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Minta Perbaikan Ulang
                      </button>
                    </>
                  )}
                </div>

                {canAssignOrClose && (onUpdateReport || onDeleteReport) && (
                  <div className="flex items-center gap-1.5 ml-auto">
                    {onUpdateReport && rep.status !== 'CLOSED' && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditTarget(rep);
                          setEAssetCode(rep.assetCode ?? '');
                          setELocation(rep.assetOrLocation);
                          setEReporter(rep.reporterName);
                          setEUrgency(rep.urgency);
                          setEDesc(rep.description);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium btn-glass rounded-md"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        Edit
                      </button>
                    )}
                    {onDeleteReport && rep.status === 'OPEN' && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(rep)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-rose-400/35 bg-rose-500/10 text-rose-300 rounded-md hover:bg-rose-500/20"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Hapus
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        ))
        )}
      </div>

      {/* Assign Staff Modal */}
      {assignModalId && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleAssignSubmit}
            className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-base font-display font-bold text-white">
              Tugaskan Petugas SARPRAS
            </h3>
            <select
              value={selectedStaffUid}
              onChange={(e) => setSelectedStaffUid(e.target.value)}
              className="w-full h-9 px-3 glass-input rounded-lg text-sm"
            >
              {staffList.map((s) => (
                <option key={s.uid} value={s.uid}>
                  {s.name} ({s.campusId})
                </option>
              ))}
            </select>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAssignModalId(null)}
                className="px-4 py-2 text-xs font-medium btn-glass rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold btn-gold rounded-lg"
              >
                Simpan Penugasan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Progress & Repair Proof Modal */}
      {progressModalReport && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleProgressSubmit}
            className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-base font-display font-bold text-white">
              Pembaruan Progres &amp; Bukti Perbaikan
            </h3>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Status Berikutnya</label>
              <select
                value={nextStatus}
                onChange={(e) => setNextStatus(e.target.value as DamageStatus)}
                className="w-full h-9 px-3 glass-input rounded-lg text-sm"
              >
                <option value="IN_PROGRESS">Dalam Perbaikan</option>
                <option value="VERIFICATION">Selesai Diperbaiki (Minta Verifikasi Admin)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Catatan Teknisi / Petugas (Minimal 5 Karakter)
              </label>
              <textarea
                required
                minLength={5}
                rows={3}
                value={progressNote}
                onChange={(e) => setProgressNote(e.target.value)}
                placeholder="Jelaskan tindakan perbaikan yang sudah dilakukan..."
                className="w-full p-3 glass-input rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Lampiran Bukti Perbaikan (Opsional · JPG/PNG/WEBP/PDF maks 2 MB)
              </label>
              <input
                type="file"
                accept=".jpg,.jpeg,.png,.webp,.pdf"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  setRepairProofFile(f ? { name: f.name, size: f.size } : null);
                }}
                className="block w-full text-xs text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-emerald-500/30 file:text-xs file:font-medium file:bg-emerald-950/80 file:text-emerald-200 hover:file:bg-emerald-900/80"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setProgressModalReport(null)}
                className="px-4 py-2 text-xs font-medium btn-glass rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold btn-gold rounded-lg"
              >
                Simpan Progres
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rework Request Modal */}
      {reworkTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleReworkSubmit}
            className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-base font-display font-bold text-white">
              Kembalikan Tiket {reworkTarget.reportNo}
            </h3>
            <p className="text-xs text-slate-300/80">
              Tuliskan alasan mengapa perbaikan perlu ditinjau ulang sebelum tiket ditutup.
            </p>
            <textarea
              required
              minLength={5}
              rows={3}
              value={reworkNote}
              onChange={(e) => setReworkNote(e.target.value)}
              placeholder="Contoh: Proyektor masih berkedip setelah 15 menit uji nyala."
              className="w-full p-3 glass-input rounded-lg text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReworkTarget(null)}
                className="px-4 py-2 text-xs font-medium btn-glass rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold btn-gold rounded-lg"
              >
                Kembalikan ke Petugas
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Report Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateSubmit}
            className="glass-modal rounded-xl max-w-lg w-full overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-emerald-500/15 flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-white">Buat Laporan Kerusakan</h3>
              <button type="button" onClick={() => setShowCreateModal(false)} className="p-1 text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Tautkan ke Master Aset (Opsional)
                </label>
                <select
                  value={selectedAssetCode}
                  onChange={(e) => {
                    const code = e.target.value;
                    setSelectedAssetCode(code);
                    const matched = assets.find((a) => a.assetCode === code);
                    if (matched && !newLocation.trim()) {
                      setNewLocation(`${matched.name} (${matched.location})`);
                    }
                  }}
                  className="w-full h-9 px-3 glass-input rounded-lg text-sm"
                >
                  <option value="">— Lokasi umum / belum tertaut aset —</option>
                  {assets.map((a) => (
                    <option key={a.id} value={a.assetCode}>
                      {a.assetCode} — {a.name} ({a.location})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Aset atau Lokasi</label>
                <input
                  required
                  value={newLocation}
                  onChange={(e) => setNewLocation(e.target.value)}
                  placeholder="Contoh: Proyektor Ruang A102 / Kursi Auditorium"
                  className="w-full h-9 px-3 glass-input rounded-lg"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Nama Pelapor</label>
                  <input
                    value={newReporter}
                    onChange={(e) => setNewReporter(e.target.value)}
                    placeholder="Opsional (default Admin)"
                    className="w-full h-9 px-3 glass-input rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Tingkat Urgensi</label>
                  <select
                    value={newUrgency}
                    onChange={(e) => setNewUrgency(e.target.value as DamageUrgency)}
                    className="w-full h-9 px-3 glass-input rounded-lg"
                  >
                    <option value="RENDAH">Rendah</option>
                    <option value="SEDANG">Sedang</option>
                    <option value="TINGGI">Tinggi</option>
                    <option value="KRITIS">Kritis</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Deskripsi Kerusakan</label>
                <textarea
                  required
                  minLength={5}
                  rows={3}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Jelaskan gejala atau bagian yang rusak..."
                  className="w-full p-3 glass-input rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Foto Kondisi (Opsional · JPG/PNG/WEBP maks 2 MB)
                </label>
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    setPhotoFile(f ? { name: f.name, size: f.size } : null);
                  }}
                  className="block w-full text-xs text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-emerald-500/30 file:text-xs file:font-medium file:bg-emerald-950/80 file:text-emerald-200 hover:file:bg-emerald-900/80"
                />
              </div>
            </div>
            <div className="px-6 py-3 bg-emerald-950/40 border-t border-emerald-500/15 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-4 py-2 text-xs font-medium btn-glass rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold btn-gold rounded-lg"
              >
                Terbitkan Tiket
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Damage Report Modal */}
      {editTarget && onUpdateReport && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                const res = await onUpdateReport(editTarget.id, {
                  assetCode: eAssetCode || undefined,
                  assetOrLocation: eLocation.trim(),
                  reporterName: eReporter.trim() || editTarget.reporterName,
                  description: eDesc.trim(),
                  urgency: eUrgency,
                });
                setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
                if (res.ok) setEditTarget(null);
              } finally {
                setBusy(false);
              }
            }}
            className="glass-modal rounded-xl max-w-lg w-full overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-emerald-500/15 flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-white">
                Edit Tiket {editTarget.reportNo}
              </h3>
              <button type="button" onClick={() => setEditTarget(null)} className="p-1 text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Tautkan ke Master Aset (Opsional)
                </label>
                <select
                  value={eAssetCode}
                  onChange={(e) => setEAssetCode(e.target.value)}
                  className="w-full h-9 px-3 glass-input rounded-lg text-sm"
                >
                  <option value="">— Lokasi umum / belum tertaut aset —</option>
                  {assets.map((a) => (
                    <option key={a.id} value={a.assetCode}>
                      {a.assetCode} — {a.name} ({a.location})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Aset atau Lokasi</label>
                <input
                  required
                  value={eLocation}
                  onChange={(e) => setELocation(e.target.value)}
                  className="w-full h-9 px-3 glass-input rounded-lg"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Nama Pelapor</label>
                  <input
                    required
                    value={eReporter}
                    onChange={(e) => setEReporter(e.target.value)}
                    className="w-full h-9 px-3 glass-input rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Tingkat Urgensi</label>
                  <select
                    value={eUrgency}
                    onChange={(e) => setEUrgency(e.target.value as DamageUrgency)}
                    className="w-full h-9 px-3 glass-input rounded-lg"
                  >
                    <option value="RENDAH">Rendah</option>
                    <option value="SEDANG">Sedang</option>
                    <option value="TINGGI">Tinggi</option>
                    <option value="KRITIS">Kritis</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Deskripsi Kerusakan</label>
                <textarea
                  required
                  minLength={5}
                  rows={3}
                  value={eDesc}
                  onChange={(e) => setEDesc(e.target.value)}
                  className="w-full p-3 glass-input rounded-lg"
                />
              </div>
            </div>
            <div className="px-6 py-3 bg-emerald-950/40 border-t border-emerald-500/15 flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditTarget(null)}
                className="px-4 py-2 text-xs font-medium btn-glass rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold btn-gold rounded-lg disabled:opacity-50"
              >
                {busy ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Damage Report Confirmation Modal */}
      {deleteTarget && onDeleteReport && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-base font-display font-bold text-white">
                  Hapus Tiket {deleteTarget.reportNo}?
                </h3>
                <p className="text-xs text-slate-300/80">
                  Laporan kerusakan untuk <strong className="text-white">{deleteTarget.assetOrLocation}</strong> akan dihapus permanen.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-medium btn-glass rounded-lg"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await onDeleteReport(deleteTarget.id);
                    setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
                    if (res.ok) setDeleteTarget(null);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-4 py-2 text-xs font-medium bg-rose-700 text-white rounded-lg hover:bg-rose-600 disabled:opacity-50"
              >
                {busy ? 'Menghapus...' : 'Ya, Hapus Tiket'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
