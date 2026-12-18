import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Building2,
  Check,
  Pencil,
  Plus,
  Search,
  Tag,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  Asset,
  AssetCondition,
  AssetMasterRefKind,
  AssetMasterRefs,
  AssetMovement,
  AssetMovementType,
} from '../types/sarpras';
import {
  addMasterRefItem,
  countAssetsUsingMasterRef,
  deleteMasterRefItem,
  renameMasterRefItem,
} from '../utils/assetMasterEngine';

function movementTypeLabel(type: AssetMovementType): string {
  switch (type) {
    case 'REGISTRASI':
      return 'Registrasi';
    case 'MUTASI_LOKASI':
      return 'Mutasi Ruangan / PIC';
    case 'PERUBAHAN_KONDISI':
      return 'Perubahan Kondisi';
    case 'SERAH_TERIMA_PINJAM':
      return 'Serah Terima Pinjam';
    case 'PENGEMBALIAN_PINJAM':
      return 'Pengembalian Pinjam';
    case 'STOCK_OPNAME':
      return 'Stock Opname';
    case 'PERBAIKAN':
      return 'Perbaikan';
    case 'PENGHAPUSAN':
      return 'Penghapusan';
    case 'PENYESUAIAN':
      return 'Penyesuaian';
  }
}

function movementTypeClass(type: AssetMovementType): string {
  switch (type) {
    case 'MUTASI_LOKASI':
      return 'bg-amber-500/15 text-amber-200 border-amber-400/35';
    case 'PERUBAHAN_KONDISI':
    case 'PERBAIKAN':
      return 'bg-sky-500/15 text-sky-200 border-sky-400/35';
    case 'SERAH_TERIMA_PINJAM':
    case 'PENGEMBALIAN_PINJAM':
      return 'bg-emerald-500/15 text-emerald-200 border-emerald-400/35';
    case 'PENGHAPUSAN':
      return 'bg-rose-500/15 text-rose-200 border-rose-400/35';
    default:
      return 'bg-slate-500/15 text-slate-200 border-slate-400/30';
  }
}

function conditionLabel(cond?: string): string {
  switch (cond) {
    case 'BAIK':
      return 'Baik';
    case 'RUSAK_RINGAN':
      return 'Rusak Ringan';
    case 'PERLU_PERBAIKAN':
      return 'Perlu Perbaikan';
    case 'RUSAK_BERAT':
      return 'Rusak Berat';
    default:
      return cond || '—';
  }
}

interface MasterRefManagerPanelProps {
  kind: AssetMasterRefKind;
  masterRefs: AssetMasterRefs;
  assets: Asset[];
  canEdit: boolean;
  onSaveMasterRefs: (
    nextRefs: AssetMasterRefs,
    renameSync?: { kind: AssetMasterRefKind; oldName: string; newName: string }
  ) => Promise<{ ok: boolean; message: string }>;
  onFeedback: (fb: { type: 'ok' | 'err'; text: string }) => void;
}

const KIND_META: Record<
  AssetMasterRefKind,
  {
    title: string;
    subtitle: string;
    singular: string;
    placeholder: string;
    Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  categories: {
    title: 'Master Kategori Aset',
    subtitle:
      'Daftar kategori yang dapat dipilih langsung saat menambah atau memperbarui Master Aset.',
    singular: 'Kategori',
    placeholder: 'Contoh: Peralatan Laboratorium',
    Icon: Tag,
  },
  pics: {
    title: 'Master PIC (Penanggung Jawab Aset)',
    subtitle:
      'Daftar penanggung jawab yang muncul pada pilihan PIC saat menambah, mengedit, atau memutasi aset.',
    singular: 'PIC',
    placeholder: 'Contoh: Ahmad Fauzi, S.Kom',
    Icon: UserCheck,
  },
  rooms: {
    title: 'Master Ruangan / Lokasi Aset',
    subtitle:
      'Daftar ruangan penempatan aset yang dapat dipilih pada formulir tambah aset maupun mutasi barang.',
    singular: 'Ruangan',
    placeholder: 'Contoh: Lab Komputer Lt. 2',
    Icon: Building2,
  },
};

export function MasterRefManagerPanel({
  kind,
  masterRefs,
  assets,
  canEdit,
  onSaveMasterRefs,
  onFeedback,
}: MasterRefManagerPanelProps) {
  const meta = KIND_META[kind];
  const Icon = meta.Icon;
  const [searchTerm, setSearchTerm] = useState('');
  const [newName, setNewName] = useState('');
  const [editingOriginal, setEditingOriginal] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [busy, setBusy] = useState(false);

  const items = masterRefs[kind];
  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.toLowerCase().includes(q));
  }, [items, searchTerm]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !canEdit) return;
    const outcome = addMasterRefItem(masterRefs, kind, newName);
    if (!outcome.ok) {
      onFeedback({ type: 'err', text: outcome.error || `Gagal menambah ${meta.singular}.` });
      return;
    }
    setBusy(true);
    try {
      const res = await onSaveMasterRefs(outcome.refs);
      if (res.ok) {
        setNewName('');
        onFeedback({
          type: 'ok',
          text: `${meta.singular} "${outcome.addedValue}" berhasil ditambahkan ke daftar pilihan.`,
        });
      } else {
        onFeedback({ type: 'err', text: res.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRename = async (oldName: string) => {
    if (busy || !canEdit) return;
    const outcome = renameMasterRefItem(masterRefs, kind, oldName, editingValue, assets);
    if (!outcome.ok) {
      onFeedback({ type: 'err', text: outcome.error || `Gagal memperbarui ${meta.singular}.` });
      return;
    }
    setBusy(true);
    try {
      const res = await onSaveMasterRefs(outcome.refs, {
        kind,
        oldName,
        newName: outcome.newValue || editingValue.trim(),
      });
      if (res.ok) {
        setEditingOriginal(null);
        setEditingValue('');
        onFeedback({
          type: 'ok',
          text: `${meta.singular} "${oldName}" diperbarui menjadi "${outcome.newValue}" (${outcome.affectedCount} aset disinkronkan).`,
        });
      } else {
        onFeedback({ type: 'err', text: res.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (targetName: string) => {
    if (busy || !canEdit) return;
    const outcome = deleteMasterRefItem(masterRefs, kind, targetName, assets);
    if (!outcome.ok) {
      onFeedback({ type: 'err', text: outcome.error || `Gagal menghapus ${meta.singular}.` });
      return;
    }
    setBusy(true);
    try {
      const res = await onSaveMasterRefs(outcome.refs);
      if (res.ok) {
        onFeedback({
          type: 'ok',
          text: `${meta.singular} "${targetName}" dihapus dari daftar pilihan.`,
        });
      } else {
        onFeedback({ type: 'err', text: res.message });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="glass-panel rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-lg bg-amber-500/15 border border-amber-400/30 text-amber-300 shrink-0">
              <Icon className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-display font-bold text-white">{meta.title}</h3>
              <p className="text-xs text-slate-300/75">{meta.subtitle}</p>
            </div>
          </div>
          <div className="text-xs font-mono text-amber-200/90 whitespace-nowrap">
            Total {items.length} {meta.singular}
          </div>
        </div>

        <div className="flex flex-col lg:flex-row gap-3 justify-between">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-emerald-300/60 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={`Cari ${meta.singular.toLowerCase()}...`}
              className="glass-input w-full h-9 pl-9 pr-3 text-xs rounded-lg"
            />
          </div>

          {canEdit && (
            <form onSubmit={handleAdd} className="flex flex-1 max-w-lg gap-2">
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={meta.placeholder}
                aria-label={`Tambah ${meta.singular} baru`}
                className="glass-input flex-1 h-9 px-3 text-xs rounded-lg"
              />
              <button
                type="submit"
                disabled={busy}
                className="btn-gold inline-flex items-center gap-1.5 px-4 h-9 text-xs font-semibold rounded-lg whitespace-nowrap disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah {meta.singular}
              </button>
            </form>
          )}
        </div>
      </div>

      <div className="glass-panel rounded-xl overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="bg-emerald-950/50 border-b border-emerald-500/15 font-medium text-emerald-200/80">
            <tr>
              <th className="px-4 py-2.5 w-12">No</th>
              <th className="px-4 py-2.5">Nama {meta.singular}</th>
              <th className="px-4 py-2.5 text-right">Aset Terkait</th>
              {canEdit && <th className="px-4 py-2.5 text-right">Aksi</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-emerald-500/12">
            {filteredItems.length === 0 ? (
              <tr>
                <td colSpan={canEdit ? 4 : 3} className="px-5 py-10 text-center text-sm text-slate-400">
                  Belum ada data {meta.singular.toLowerCase()} yang sesuai.
                </td>
              </tr>
            ) : (
              filteredItems.map((item, idx) => {
                const usedCount = countAssetsUsingMasterRef(assets, kind, item);
                const isEditing = editingOriginal === item;
                return (
                  <tr key={item} className="hover:bg-emerald-500/10 transition-colors">
                    <td className="px-4 py-2.5 font-mono text-slate-400">{idx + 1}</td>
                    <td className="px-4 py-2.5">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editingValue}
                          onChange={(e) => setEditingValue(e.target.value)}
                          aria-label={`Ubah nama ${meta.singular} ${item}`}
                          className="glass-input w-full max-w-md h-8 px-2.5 rounded-md text-xs"
                          autoFocus
                        />
                      ) : (
                        <span className="font-medium text-white">{item}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-300">
                      {usedCount} aset
                    </td>
                    {canEdit && (
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleSaveRename(item)}
                              className="btn-gold inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md disabled:opacity-50"
                            >
                              <Check className="w-3 h-3" />
                              Simpan
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setEditingOriginal(null);
                                setEditingValue('');
                              }}
                              className="btn-glass px-2.5 py-1 text-[11px] rounded-md"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setEditingOriginal(item);
                                setEditingValue(item);
                              }}
                              className="btn-glass inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md"
                              aria-label={`Edit ${meta.singular} ${item}`}
                            >
                              <Pencil className="w-3 h-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleDelete(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-rose-400/35 bg-rose-500/15 text-rose-200 rounded-md hover:bg-rose-500/25 disabled:opacity-50"
                              aria-label={`Hapus ${meta.singular} ${item}`}
                            >
                              <Trash2 className="w-3 h-3" />
                              Hapus
                            </button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface AssetMutationPanelProps {
  assets: Asset[];
  movements: AssetMovement[];
  canMutate: boolean;
  onOpenMutationModal: (asset?: Asset) => void;
}

export function AssetMutationPanel({
  assets,
  movements,
  canMutate,
  onOpenMutationModal,
}: AssetMutationPanelProps) {
  const [search, setSearch] = useState('');

  const assetByCode = useMemo(() => {
    const map = new Map<string, Asset>();
    for (const a of assets) map.set(a.assetCode, a);
    return map;
  }, [assets]);

  const filteredMovements = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return movements;
    return movements.filter((m) => {
      const a = assetByCode.get(m.assetCode);
      return (
        m.assetCode.toLowerCase().includes(q) ||
        (a?.name || '').toLowerCase().includes(q) ||
        (m.fromLocation || '').toLowerCase().includes(q) ||
        (m.toLocation || '').toLowerCase().includes(q) ||
        (m.previousPic || '').toLowerCase().includes(q) ||
        (m.nextPic || '').toLowerCase().includes(q) ||
        m.reason.toLowerCase().includes(q) ||
        m.actorName.toLowerCase().includes(q)
      );
    });
  }, [movements, search, assetByCode]);

  return (
    <div className="space-y-4">
      <div className="glass-panel rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-lg bg-amber-500/15 border border-amber-400/30 text-amber-300 shrink-0">
            <ArrowLeftRight className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-base font-display font-bold text-white">Mutasi Barang &amp; Riwayat Perpindahan</h3>
            <p className="text-xs text-slate-300/75">
              Catat perpindahan ruangan, serah terima PIC penanggung jawab, maupun perubahan kondisi atau jumlah unit aset.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-64">
            <Search className="w-4 h-4 text-emerald-300/60 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari kode barang, ruangan, PIC..."
              className="glass-input w-full h-9 pl-9 pr-3 text-xs rounded-lg"
            />
          </div>
          {canMutate && (
            <button
              type="button"
              onClick={() => onOpenMutationModal()}
              className="btn-gold inline-flex items-center gap-1.5 px-4 h-9 text-xs font-semibold rounded-lg whitespace-nowrap"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              Catat Mutasi Barang
            </button>
          )}
        </div>
      </div>

      <div className="glass-panel rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-emerald-950/50 border-b border-emerald-500/15 font-medium text-emerald-200/80">
              <tr>
                <th className="px-3 py-2.5">Waktu</th>
                <th className="px-3 py-2.5">Barang</th>
                <th className="px-3 py-2.5">Jenis Mutasi</th>
                <th className="px-3 py-2.5">Ruangan (Asal → Tujuan)</th>
                <th className="px-3 py-2.5">PIC (Lama → Baru)</th>
                <th className="px-3 py-2.5">Qty / Kondisi</th>
                <th className="px-3 py-2.5">Petugas &amp; Keterangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-emerald-500/12">
              {filteredMovements.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-sm text-slate-400">
                    Belum ada catatan mutasi barang. Klik &ldquo;Catat Mutasi Barang&rdquo; untuk mencatat perpindahan ruangan atau PIC aset.
                  </td>
                </tr>
              ) : (
                filteredMovements.map((mov) => {
                  const asset = assetByCode.get(mov.assetCode);
                  return (
                    <tr key={mov.id} className="hover:bg-emerald-500/10 transition-colors">
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                        {mov.createdAt}
                      </td>
                      <td className="px-3 py-2.5 max-w-[170px]">
                        <div className="font-mono font-semibold text-amber-200 text-[11px]">
                          {mov.assetCode}
                        </div>
                        <div className="text-white truncate">{asset?.name || 'Aset Inventaris'}</div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium ${movementTypeClass(
                            mov.movementType
                          )}`}
                        >
                          {movementTypeLabel(mov.movementType)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 max-w-[180px] text-slate-200">
                        {mov.fromLocation || mov.toLocation ? (
                          <div className="leading-snug">
                            <span className="text-slate-400">{mov.fromLocation || '—'}</span>
                            <span className="mx-1 text-amber-300">→</span>
                            <span className="text-white font-medium">{mov.toLocation || '—'}</span>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 max-w-[160px] text-slate-200">
                        {mov.previousPic || mov.nextPic ? (
                          <div className="leading-snug">
                            <span className="text-slate-400">{mov.previousPic || '—'}</span>
                            <span className="mx-1 text-amber-300">→</span>
                            <span className="text-white font-medium">{mov.nextPic || '—'}</span>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-mono tabular-nums text-white">
                          {typeof mov.previousQty === 'number' && typeof mov.nextQty === 'number'
                            ? `${mov.previousQty} → ${mov.nextQty}`
                            : `${mov.qtyDelta >= 0 ? '+' : ''}${mov.qtyDelta}`}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {mov.nextCondition ? conditionLabel(mov.nextCondition) : '—'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 max-w-[230px]">
                        <div className="text-slate-200 leading-snug">{mov.reason}</div>
                        <div className="text-[11px] text-emerald-300/80 mt-0.5">
                          Oleh: {mov.actorName}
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
    </div>
  );
}

interface AssetMutationModalProps {
  isOpen: boolean;
  assets: Asset[];
  masterRefs: AssetMasterRefs;
  initialAssetId?: string | null;
  onClose: () => void;
  onSubmit: (
    assetId: string,
    payload: {
      toLocation: string;
      nextPic?: string;
      nextCondition: AssetCondition;
      nextQty?: number;
      reason: string;
    }
  ) => Promise<{ ok: boolean; message: string }>;
}

export function AssetMutationModal({
  isOpen,
  assets,
  masterRefs,
  initialAssetId,
  onClose,
  onSubmit,
}: AssetMutationModalProps) {
  const firstAsset = useMemo(
    () => (initialAssetId ? assets.find((a) => a.id === initialAssetId) : undefined) ?? assets[0],
    [assets, initialAssetId]
  );

  const [assetId, setAssetId] = useState(firstAsset?.id || '');
  const selectedAsset = assets.find((a) => a.id === assetId) ?? firstAsset;

  const [toLocation, setToLocation] = useState(selectedAsset?.location || '');
  const [nextPic, setNextPic] = useState(selectedAsset?.pic || '');
  const [nextCondition, setNextCondition] = useState<AssetCondition>(selectedAsset?.condition || 'BAIK');
  const [nextQty, setNextQty] = useState<number>(selectedAsset?.totalQty ?? 1);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  React.useEffect(() => {
    if (!isOpen) return;
    const target = (initialAssetId ? assets.find((a) => a.id === initialAssetId) : undefined) ?? assets[0];
    if (target) {
      setAssetId(target.id);
      setToLocation(target.location);
      setNextPic(target.pic || '');
      setNextCondition(target.condition);
      setNextQty(target.totalQty);
    }
    setReason('');
    setError(null);
  }, [isOpen, initialAssetId, assets]);

  if (!isOpen) return null;

  const handleAssetChange = (nextId: string) => {
    setAssetId(nextId);
    const next = assets.find((a) => a.id === nextId);
    if (next) {
      setToLocation(next.location);
      setNextPic(next.pic || '');
      setNextCondition(next.condition);
      setNextQty(next.totalQty);
    }
  };

  const roomOptions = masterRefs.rooms.includes(toLocation) || !toLocation
    ? masterRefs.rooms
    : [toLocation, ...masterRefs.rooms];

  const picOptions = masterRefs.pics.includes(nextPic) || !nextPic
    ? masterRefs.pics
    : [nextPic, ...masterRefs.pics];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAsset || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await onSubmit(selectedAsset.id, {
        toLocation,
        nextPic: nextPic || undefined,
        nextCondition,
        nextQty,
        reason,
      });
      if (res.ok) {
        onClose();
      } else {
        setError(res.message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="glass-modal rounded-xl max-w-xl w-full overflow-hidden max-h-[92vh] flex flex-col"
      >
        <div className="px-6 py-4 border-b border-emerald-500/15 flex items-center justify-between">
          <div>
            <h3 className="text-base font-display font-bold text-white">Catat Mutasi Barang</h3>
            <p className="text-xs text-slate-300/75">
              Pindahkan ruangan penempatan, alihkan PIC, atau perbarui kondisi aset secara tercatat.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-white"
            aria-label="Tutup form mutasi barang"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4 text-xs overflow-y-auto">
          {error && (
            <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-rose-100 flex items-start justify-between gap-2">
              <span>{error}</span>
              <button type="button" onClick={() => setError(null)} className="text-rose-300 hover:text-white">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div>
            <label className="block font-medium text-emerald-100/85 mb-1">Pilih Aset *</label>
            <select
              required
              value={selectedAsset?.id || ''}
              onChange={(e) => handleAssetChange(e.target.value)}
              className="glass-input w-full h-9 px-3 rounded-lg"
            >
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.assetCode} — {a.name}
                </option>
              ))}
            </select>
          </div>

          {selectedAsset && (
            <div className="p-3 glass-card rounded-lg grid grid-cols-2 gap-2.5 text-[11px]">
              <div>
                <div className="text-slate-400">Ruangan Saat Ini</div>
                <div className="font-medium text-white">{selectedAsset.location}</div>
              </div>
              <div>
                <div className="text-slate-400">PIC Saat Ini</div>
                <div className="font-medium text-white">{selectedAsset.pic || '—'}</div>
              </div>
              <div>
                <div className="text-slate-400">Kondisi Saat Ini</div>
                <div className="font-medium text-white">{conditionLabel(selectedAsset.condition)}</div>
              </div>
              <div>
                <div className="text-slate-400">Stok Tersedia / Total</div>
                <div className="font-mono font-semibold text-emerald-200">
                  {selectedAsset.availableQty} / {selectedAsset.totalQty} {selectedAsset.unit || 'Unit'}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-emerald-100/85 mb-1">Ruangan Tujuan *</label>
              <select
                required
                value={toLocation}
                onChange={(e) => setToLocation(e.target.value)}
                className="glass-input w-full h-9 px-3 rounded-lg"
              >
                <option value="">— Pilih Ruangan Tujuan —</option>
                {roomOptions.map((room) => (
                  <option key={room} value={room}>
                    {room}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-emerald-100/85 mb-1">PIC Baru</label>
              <select
                value={nextPic}
                onChange={(e) => setNextPic(e.target.value)}
                className="glass-input w-full h-9 px-3 rounded-lg"
              >
                <option value="">— Pilih PIC —</option>
                {picOptions.map((pic) => (
                  <option key={pic} value={pic}>
                    {pic}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-emerald-100/85 mb-1">Kondisi Setelah Mutasi *</label>
              <select
                value={nextCondition}
                onChange={(e) => setNextCondition(e.target.value as AssetCondition)}
                className="glass-input w-full h-9 px-3 rounded-lg"
              >
                <option value="BAIK">Baik</option>
                <option value="RUSAK_RINGAN">Rusak Ringan</option>
                <option value="PERLU_PERBAIKAN">Perlu Perbaikan</option>
                <option value="RUSAK_BERAT">Rusak Berat</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-emerald-100/85 mb-1">Jumlah Total Unit</label>
              <input
                type="number"
                min={0}
                max={10000}
                value={nextQty}
                onChange={(e) => setNextQty(Number(e.target.value))}
                className="glass-input w-full h-9 px-3 rounded-lg font-mono tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-emerald-100/85 mb-1">
              Alasan / Keterangan Mutasi *
            </label>
            <textarea
              rows={2}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Contoh: Pemindahan perangkat ke Lab Jaringan untuk praktikum semester genap."
              className="glass-input w-full p-2.5 rounded-lg"
            />
          </div>
        </div>

        <div className="px-6 py-3 bg-emerald-950/40 border-t border-emerald-500/15 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="btn-glass px-4 py-2 text-xs font-medium rounded-lg disabled:opacity-50"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={busy || !selectedAsset}
            className="btn-gold px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50"
          >
            {busy ? 'Menyimpan...' : 'Simpan Mutasi Barang'}
          </button>
        </div>
      </form>
    </div>
  );
}
