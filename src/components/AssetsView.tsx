import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Building2,
  Download,
  Package,
  Pencil,
  Plus,
  QrCode,
  Search,
  Tag,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import {
  Asset,
  AssetCondition,
  AssetItem,
  AssetMasterRefKind,
  AssetMasterRefs,
  AssetMovement,
  AssetStatus,
  DashboardRole,
} from '../types/sarpras';
import { seedAssetMasterRefs } from '../utils/assetMasterEngine';
import {
  buildAssetQrLabel,
  formatRupiah,
  parseRupiahNumber,
  validateAssetItemPayload,
  validateAssetPayload,
} from '../utils/validators';
import {
  AssetMutationModal,
  AssetMutationPanel,
  MasterRefManagerPanel,
} from './AssetMasterSubViews';
import { AssetStatusText } from './StatusText';

type MasterAssetTab = 'assets' | 'categories' | 'pics' | 'rooms' | 'mutations';

interface AssetsViewProps {
  assets: Asset[];
  assetItems: AssetItem[];
  assetMovements?: AssetMovement[];
  masterRefs?: AssetMasterRefs;
  activeRole: DashboardRole;
  onAddAsset: (asset: Omit<Asset, 'id' | 'history'>) => Promise<{ ok: boolean; message: string }> | void;
  onUpdateAsset: (
    assetId: string,
    updates: {
      inventoryNo?: string;
      nupReg?: string;
      brandSpec?: string;
      category?: string;
      location: string;
      pic?: string;
      totalQty: number;
      unit?: string;
      unitPrice?: number;
      totalPrice?: number;
      acquisitionYear?: number;
      fundingSource?: string;
      condition: AssetCondition;
      status: AssetStatus;
      description: string;
    }
  ) => Promise<{ ok: boolean; message: string }>;
  onDeleteAsset?: (assetId: string) => Promise<{ ok: boolean; message: string }>;
  onAddAssetItem: (
    assetId: string,
    item: Omit<AssetItem, 'id' | 'assetId'>
  ) => Promise<{ ok: boolean; message: string }>;
  onUpdateAssetItem?: (
    itemId: string,
    updates: Omit<AssetItem, 'id' | 'assetId'>
  ) => Promise<{ ok: boolean; message: string }>;
  onDeleteAssetItem?: (itemId: string) => Promise<{ ok: boolean; message: string }>;
  onSaveMasterRefs?: (
    nextRefs: AssetMasterRefs,
    renameSync?: { kind: AssetMasterRefKind; oldName: string; newName: string }
  ) => Promise<{ ok: boolean; message: string }>;
  onMutateAsset?: (
    assetId: string,
    payload: {
      toLocation: string;
      nextPic?: string;
      nextCondition: AssetCondition;
      nextQty?: number;
      reason: string;
    }
  ) => Promise<{ ok: boolean; message: string }>;
  onNavigateToImportAssets?: () => void;
}

import { RealQrImageCode } from './RealQrScanner';

function AssetLabelQrSvg({ payload }: { payload: string }) {
  return <RealQrImageCode value={payload} className="w-28 h-28" alt="QR Label Inventaris" />;
}

function conditionLabel(cond: AssetCondition): string {
  switch (cond) {
    case 'BAIK':
      return 'Baik';
    case 'RUSAK_RINGAN':
      return 'Rusak Ringan';
    case 'PERLU_PERBAIKAN':
      return 'Perlu Perbaikan';
    case 'RUSAK_BERAT':
      return 'Rusak Berat';
  }
}

export function AssetsView({
  assets,
  assetItems,
  assetMovements = [],
  masterRefs,
  activeRole,
  onAddAsset,
  onUpdateAsset,
  onDeleteAsset,
  onAddAssetItem,
  onUpdateAssetItem,
  onDeleteAssetItem,
  onSaveMasterRefs,
  onMutateAsset,
  onNavigateToImportAssets,
}: AssetsViewProps) {
  const [activeTab, setActiveTab] = useState<MasterAssetTab>('assets');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('SEMUA');
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [mutationModalAssetId, setMutationModalAssetId] = useState<string | null | undefined>(undefined);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const effectiveMasterRefs = useMemo(
    () => masterRefs ?? seedAssetMasterRefs({ assets }),
    [masterRefs, assets]
  );

  // Add Master Asset state (Data Inventaris UNIKHAMS format tanpa ID Aset)
  const [newCode, setNewCode] = useState('');
  const [newNupReg, setNewNupReg] = useState('');
  const [newName, setNewName] = useState('');
  const [newBrandSpec, setNewBrandSpec] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newPic, setNewPic] = useState('');
  const [newQty, setNewQty] = useState(1);
  const [newUnit, setNewUnit] = useState('Unit');
  const [newUnitPrice, setNewUnitPrice] = useState('350000');
  const [newCondition, setNewCondition] = useState<AssetCondition>('BAIK');
  const [newYear, setNewYear] = useState(2026);
  const [newFundingSource, setNewFundingSource] = useState('Dana Kampus');
  const [newDesc, setNewDesc] = useState('');

  // Edit Master Asset state
  const [isEditingAsset, setIsEditingAsset] = useState(false);
  const [editNupReg, setEditNupReg] = useState('');
  const [editBrandSpec, setEditBrandSpec] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editPic, setEditPic] = useState('');
  const [editQty, setEditQty] = useState(1);
  const [editUnit, setEditUnit] = useState('Unit');
  const [editUnitPrice, setEditUnitPrice] = useState('0');
  const [editYear, setEditYear] = useState(2026);
  const [editFundingSource, setEditFundingSource] = useState('');
  const [editCondition, setEditCondition] = useState<AssetCondition>('BAIK');
  const [editStatus, setEditStatus] = useState<AssetStatus>('TERSEDIA');
  const [editDesc, setEditDesc] = useState('');
  const [deleteAssetTarget, setDeleteAssetTarget] = useState<Asset | null>(null);

  // Add / Edit / Delete Unit Item state
  const [showAddItemForm, setShowAddItemForm] = useState(false);
  const [itemCode, setItemCode] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [itemLocation, setItemLocation] = useState('');
  const [itemCondition, setItemCondition] = useState<AssetCondition>('BAIK');

  const [editItemTarget, setEditItemTarget] = useState<AssetItem | null>(null);
  const [eiCode, setEiCode] = useState('');
  const [eiSerial, setEiSerial] = useState('');
  const [eiLocation, setEiLocation] = useState('');
  const [eiCondition, setEiCondition] = useState<AssetCondition>('BAIK');
  const [eiStatus, setEiStatus] = useState<AssetItem['currentStatus']>('TERSEDIA');
  const [deleteItemTarget, setDeleteItemTarget] = useState<AssetItem | null>(null);

  const canManageAssets = activeRole === 'ADMIN_SARPRAS' || activeRole === 'SUPER_ADMIN';
  const canMutateAssets = activeRole === 'PETUGAS_SARPRAS' || canManageAssets;
  const categories = ['SEMUA', ...Array.from(new Set([...effectiveMasterRefs.categories, ...assets.map((a) => a.category)]))];

  const selectedAsset = selectedAssetId ? assets.find((a) => a.id === selectedAssetId) ?? null : null;

  const filteredAssets = assets.filter((a) => {
    const matchCategory = categoryFilter === 'SEMUA' || a.category === categoryFilter;
    const q = search.toLowerCase().trim();
    const matchSearch =
      !q ||
      a.name.toLowerCase().includes(q) ||
      a.assetCode.toLowerCase().includes(q) ||
      (a.nupReg || '').toLowerCase().includes(q) ||
      (a.brandSpec || '').toLowerCase().includes(q) ||
      (a.pic || '').toLowerCase().includes(q) ||
      a.location.toLowerCase().includes(q);
    return matchCategory && matchSearch;
  });

  const openDetailModal = (asset: Asset) => {
    setSelectedAssetId(asset.id);
    setIsEditingAsset(false);
    setShowAddItemForm(false);
    setEditNupReg(asset.nupReg ?? '');
    setEditBrandSpec(asset.brandSpec ?? '');
    setEditCategory(asset.category);
    setEditLocation(asset.location);
    setEditPic(asset.pic ?? '');
    setEditQty(asset.totalQty);
    setEditUnit(asset.unit ?? 'Unit');
    setEditUnitPrice(typeof asset.unitPrice === 'number' ? String(asset.unitPrice) : '0');
    setEditYear(asset.acquisitionYear ?? 2026);
    setEditFundingSource(asset.fundingSource ?? 'Dana Kampus');
    setEditCondition(asset.condition);
    setEditStatus(asset.status);
    setEditDesc(asset.description);
    setItemLocation(asset.location);
    setFeedback(null);
    setModalError(null);
  };

  const handleExportInventoryCsv = () => {
    const headers = [
      'No',
      'Kode Barang',
      'NUP / Reg',
      'Nama Barang',
      'Merk / Spesifikasi',
      'Kategori',
      'Ruangan',
      'PIC',
      'Qty',
      'Satuan',
      'Harga Satuan (Rp)',
      'Total (Rp)',
      'Kondisi',
      'Tahun',
      'Sumber Dana',
      'Isi QR Code (hasil scan)',
      'Gambar QR',
    ];
    const rows = filteredAssets.map((a, index) => [
      String(index + 1),
      a.assetCode,
      a.nupReg ?? '',
      a.name,
      a.brandSpec ?? '',
      a.category,
      a.location,
      a.pic ?? '',
      String(a.totalQty),
      a.unit ?? 'Unit',
      formatRupiah(a.unitPrice),
      formatRupiah(a.totalPrice ?? (a.unitPrice ? a.unitPrice * a.totalQty : undefined)),
      conditionLabel(a.condition),
      a.acquisitionYear ? String(a.acquisitionYear) : '',
      a.fundingSource ?? '',
      a.qrLabelContent ?? buildAssetQrLabel(a.assetCode, a.name),
      'Buka QR',
    ]);
    const csv = [headers, ...rows]
      .map((row) =>
        row
          .map((cell) => {
            const safe = /^[=+\-@]/.test(cell) ? `'${cell}` : cell;
            return `"${String(safe).replace(/"/g, '""')}"`;
          })
          .join(',')
      )
      .join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `data-inventaris-sarpras-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction) return;
    const code = newCode.trim().toUpperCase();
    const parsedPrice = parseRupiahNumber(newUnitPrice);
    const totalVal = Number.isFinite(parsedPrice) ? parsedPrice * newQty : NaN;
    const validation = validateAssetPayload({
      assetCode: code,
      nupReg: newNupReg,
      name: newName,
      brandSpec: newBrandSpec,
      category: newCategory,
      location: newLocation,
      pic: newPic,
      totalQty: newQty,
      unit: newUnit,
      unitPrice: parsedPrice,
      totalPrice: totalVal,
      condition: newCondition,
      acquisitionYear: newYear,
      fundingSource: newFundingSource,
      description: newDesc,
      existingAssetCodes: assets.map((a) => a.assetCode),
    });

    if (!validation.ok) {
      setModalError(validation.error || 'Data aset tidak valid.');
      return;
    }

    setBusyAction(true);
    setModalError(null);
    try {
      const res = await onAddAsset({
        assetCode: code,
        nupReg: newNupReg.trim() || undefined,
        name: newName.trim(),
        brandSpec: newBrandSpec.trim() || undefined,
        category: newCategory.trim(),
        location: newLocation.trim(),
        pic: newPic.trim() || undefined,
        totalQty: newQty,
        availableQty: newQty,
        unit: newUnit.trim() || 'Unit',
        unitPrice: parsedPrice,
        totalPrice: totalVal,
        condition: newCondition,
        acquisitionYear: newYear,
        fundingSource: newFundingSource.trim() || undefined,
        status: 'TERSEDIA',
        qrLabelContent: buildAssetQrLabel(code, newName.trim()),
        description: newDesc.trim() || `${newName.trim()} (${newBrandSpec.trim() || 'Standar'})`,
      });

      if (res && !res.ok) {
        setModalError(res.message);
        return;
      }

      setFeedback({ type: 'ok', text: res?.message || `Master aset ${code} berhasil disimpan.` });
      setNewCode('');
      setNewNupReg('');
      setNewName('');
      setNewBrandSpec('');
      setNewCategory('');
      setNewLocation('');
      setNewPic('');
      setNewQty(1);
      setNewUnit('Unit');
      setNewUnitPrice('350000');
      setNewDesc('');
      setShowAddModal(false);
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveAssetEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAsset || busyAction) return;
    const parsedPrice = parseRupiahNumber(editUnitPrice);
    const totalVal = Number.isFinite(parsedPrice) ? parsedPrice * editQty : NaN;
    const validation = validateAssetPayload({
      assetCode: selectedAsset.assetCode,
      nupReg: editNupReg,
      name: selectedAsset.name,
      brandSpec: editBrandSpec,
      category: editCategory,
      location: editLocation,
      pic: editPic,
      totalQty: editQty,
      unit: editUnit,
      unitPrice: parsedPrice,
      totalPrice: totalVal,
      condition: editCondition,
      acquisitionYear: editYear,
      fundingSource: editFundingSource,
      status: editStatus,
      description: editDesc,
    });
    if (!validation.ok) {
      setModalError(validation.error || 'Perubahan aset tidak valid.');
      return;
    }
    setBusyAction(true);
    setModalError(null);
    try {
      const res = await onUpdateAsset(selectedAsset.id, {
        inventoryNo: selectedAsset.inventoryNo,
        nupReg: editNupReg.trim() || undefined,
        brandSpec: editBrandSpec.trim() || undefined,
        category: editCategory.trim(),
        location: editLocation.trim(),
        pic: editPic.trim() || undefined,
        totalQty: editQty,
        unit: editUnit.trim() || 'Unit',
        unitPrice: parsedPrice,
        totalPrice: totalVal,
        acquisitionYear: editYear,
        fundingSource: editFundingSource.trim() || undefined,
        condition: editCondition,
        status: editStatus,
        description: editDesc.trim(),
      });
      if (res.ok) {
        setFeedback({ type: 'ok', text: res.message });
        setIsEditingAsset(false);
      } else {
        setModalError(res.message);
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateUnitItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAsset || busyAction) return;
    const validation = validateAssetItemPayload({
      itemCode,
      assetId: selectedAsset.id,
      serialNumber,
      location: itemLocation,
      condition: itemCondition,
      existingItemCodes: assetItems.map((i) => i.itemCode),
      existingSerials: assetItems.map((i) => i.serialNumber),
    });
    if (!validation.ok) {
      setModalError(validation.error || 'Data unit satuan tidak valid.');
      return;
    }
    setBusyAction(true);
    setModalError(null);
    try {
      const res = await onAddAssetItem(selectedAsset.id, {
        itemCode: itemCode.trim().toUpperCase(),
        serialNumber: serialNumber.trim(),
        condition: itemCondition,
        location: itemLocation.trim(),
        currentStatus: 'TERSEDIA',
      });
      if (res.ok) {
        setFeedback({ type: 'ok', text: res.message });
        setItemCode('');
        setSerialNumber('');
        setShowAddItemForm(false);
      } else {
        setModalError(res.message);
      }
    } finally {
      setBusyAction(false);
    }
  };

  const selectedItems = selectedAsset
    ? assetItems.filter((item) => item.assetId === selectedAsset.id)
    : [];

  const totalInventoryValue = filteredAssets.reduce((sum, a) => {
    const val = a.totalPrice ?? (a.unitPrice ? a.unitPrice * a.totalQty : 0);
    return sum + val;
  }, 0);

  const defaultSaveMasterRefs = async () => ({
    ok: false,
    message: 'Penyimpanan referensi aset belum terhubung.',
  });

  const editCategoryOptions =
    editCategory && !effectiveMasterRefs.categories.includes(editCategory)
      ? [editCategory, ...effectiveMasterRefs.categories]
      : effectiveMasterRefs.categories;
  const editLocationOptions =
    editLocation && !effectiveMasterRefs.rooms.includes(editLocation)
      ? [editLocation, ...effectiveMasterRefs.rooms]
      : effectiveMasterRefs.rooms;
  const editPicOptions =
    editPic && !effectiveMasterRefs.pics.includes(editPic)
      ? [editPic, ...effectiveMasterRefs.pics]
      : effectiveMasterRefs.pics;

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-xl font-display font-bold text-white">
            Master Aset Kampus (Data Inventaris)
          </h2>
          <p className="text-xs text-slate-300/75">
            Kelola inventaris UNIKHAMS, referensi Kategori, PIC, Ruangan, serta pencatatan Mutasi Barang secara terpusat.
          </p>
        </div>
        <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 self-start lg:self-auto shrink-0">
          <button
            type="button"
            onClick={handleExportInventoryCsv}
            className="btn-glass inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Ekspor CSV Inventaris
          </button>
          {canManageAssets && onNavigateToImportAssets && (
            <button
              type="button"
              onClick={onNavigateToImportAssets}
              className="btn-glass-gold inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              Impor CSV / Excel
            </button>
          )}
          {canManageAssets && (
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setModalError(null);
                setNewCategory(effectiveMasterRefs.categories[0] || '');
                setNewLocation(effectiveMasterRefs.rooms[0] || '');
                setNewPic(effectiveMasterRefs.pics[0] || '');
                setShowAddModal(true);
              }}
              className="btn-gold inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Tambah Aset Baru
            </button>
          )}
        </div>
      </div>

      {/* Sub-navigation Menu Master Aset */}
      <div
        role="tablist"
        aria-label="Submenu Master Aset"
        className="flex flex-wrap items-center gap-1.5 p-1.5 bg-emerald-950/60 border border-emerald-500/15 rounded-xl"
      >
        {(
          [
            { id: 'assets' as const, label: 'Data Inventaris', count: assets.length, Icon: Package },
            { id: 'categories' as const, label: 'Kategori', count: effectiveMasterRefs.categories.length, Icon: Tag },
            { id: 'pics' as const, label: 'PIC', count: effectiveMasterRefs.pics.length, Icon: UserCheck },
            { id: 'rooms' as const, label: 'Ruangan', count: effectiveMasterRefs.rooms.length, Icon: Building2 },
            { id: 'mutations' as const, label: 'Mutasi Barang', count: assetMovements.length, Icon: ArrowLeftRight },
          ] as const
        ).map(({ id, label, count, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                isActive
                  ? 'glass-nav-active text-amber-200 font-semibold'
                  : 'text-slate-300 hover:text-white hover:bg-emerald-500/10'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
              <span className="font-mono text-[11px] opacity-80">({count})</span>
            </button>
          );
        })}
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

      {activeTab === 'categories' && (
        <MasterRefManagerPanel
          kind="categories"
          masterRefs={effectiveMasterRefs}
          assets={assets}
          canEdit={canMutateAssets}
          onSaveMasterRefs={onSaveMasterRefs ?? defaultSaveMasterRefs}
          onFeedback={setFeedback}
        />
      )}

      {activeTab === 'pics' && (
        <MasterRefManagerPanel
          kind="pics"
          masterRefs={effectiveMasterRefs}
          assets={assets}
          canEdit={canMutateAssets}
          onSaveMasterRefs={onSaveMasterRefs ?? defaultSaveMasterRefs}
          onFeedback={setFeedback}
        />
      )}

      {activeTab === 'rooms' && (
        <MasterRefManagerPanel
          kind="rooms"
          masterRefs={effectiveMasterRefs}
          assets={assets}
          canEdit={canMutateAssets}
          onSaveMasterRefs={onSaveMasterRefs ?? defaultSaveMasterRefs}
          onFeedback={setFeedback}
        />
      )}

      {activeTab === 'mutations' && (
        <AssetMutationPanel
          assets={assets}
          movements={assetMovements}
          canMutate={canMutateAssets}
          onOpenMutationModal={(asset) => setMutationModalAssetId(asset ? asset.id : null)}
        />
      )}

      {activeTab === 'assets' && (
        <>
          {/* Filters & Summary line */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-emerald-300/60 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari Kode Barang, NUP/Reg, Nama, Ruangan, atau PIC..."
                className="glass-input w-full h-9 pl-9 pr-3 text-sm rounded-lg"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-emerald-950/60 border border-emerald-500/15 rounded-lg">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      categoryFilter === cat
                        ? 'glass-nav-active text-amber-200 font-semibold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {cat === 'SEMUA' ? 'Semua Kategori' : cat}
                  </button>
                ))}
              </div>
              <div className="text-xs text-amber-200/90 font-mono tabular-nums whitespace-nowrap">
                Nilai tercatat: Rp {formatRupiah(totalInventoryValue)}
              </div>
            </div>
          </div>

          {/* Data Inventaris Table (tanpa kolom ID Aset) */}
          <div className="glass-panel rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-emerald-950/50 border-b border-emerald-500/15 font-medium text-emerald-200/80">
                  <tr>
                    <th className="px-2.5 py-2.5">Kode &amp; NUP/Reg</th>
                    <th className="px-2.5 py-2.5">Nama Barang &amp; Merk</th>
                    <th className="px-2.5 py-2.5">Kategori</th>
                    <th className="px-2.5 py-2.5">Ruangan &amp; PIC</th>
                    <th className="px-2.5 py-2.5 text-right">Qty</th>
                    <th className="px-2.5 py-2.5 text-right">Harga &amp; Total</th>
                    <th className="px-2.5 py-2.5">Kondisi</th>
                    <th className="px-2.5 py-2.5">Status</th>
                    <th className="px-2.5 py-2.5 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-500/12">
                  {filteredAssets.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-5 py-10 text-center text-sm text-slate-400">
                        Tidak ada aset yang cocok dengan pencarian Anda.
                      </td>
                    </tr>
                  ) : (
                    filteredAssets.map((asset) => {
                      const totalVal =
                        asset.totalPrice ??
                        (typeof asset.unitPrice === 'number' ? asset.unitPrice * asset.totalQty : undefined);
                      return (
                        <tr key={asset.id} className="hover:bg-emerald-500/10 transition-colors">
                          <td className="px-2.5 py-2.5 max-w-[120px]">
                            <div className="font-mono font-medium text-amber-200 text-[11px] leading-snug break-all">
                              {asset.assetCode}
                            </div>
                            <div className="font-mono text-[10.5px] text-slate-400 leading-snug break-all">
                              {asset.nupReg || '—'}
                            </div>
                          </td>
                          <td className="px-2.5 py-2.5 max-w-[165px]">
                            <div className="font-medium text-white text-xs leading-snug">{asset.name}</div>
                            <div className="text-[11px] text-slate-400 truncate">{asset.brandSpec || '—'}</div>
                          </td>
                          <td className="px-2.5 py-2.5 text-slate-200 max-w-[96px] leading-snug">
                            {asset.category}
                          </td>
                          <td className="px-2.5 py-2.5 max-w-[145px]">
                            <div className="text-slate-100 leading-snug">{asset.location}</div>
                            <div className="text-[11px] text-slate-400 truncate">PIC: {asset.pic || '—'}</div>
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                            <div className="font-semibold text-white">
                              {asset.availableQty}/{asset.totalQty}
                            </div>
                            <div className="text-[10.5px] text-slate-400">{asset.unit || 'Unit'}</div>
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                            <div className="text-slate-200 text-[11px]">{formatRupiah(asset.unitPrice)}</div>
                            <div className="text-[10.5px] font-semibold text-amber-200">
                              {formatRupiah(totalVal)}
                            </div>
                          </td>
                          <td className="px-2.5 py-2.5 max-w-[110px]">
                            <div className="text-slate-100 leading-snug">{conditionLabel(asset.condition)}</div>
                            <div className="text-[10.5px] text-slate-400 font-mono tabular-nums leading-snug">
                              {asset.acquisitionYear || '—'} · {asset.fundingSource || '—'}
                            </div>
                          </td>
                          <td className="px-2.5 py-2.5 whitespace-nowrap">
                            <AssetStatusText status={asset.status} />
                          </td>
                          <td className="px-2.5 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => openDetailModal(asset)}
                                className="btn-glass-gold inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md whitespace-nowrap"
                              >
                                <QrCode className="w-3.5 h-3.5" />
                                Detail
                              </button>
                              {canMutateAssets && onMutateAsset && (
                                <button
                                  type="button"
                                  onClick={() => setMutationModalAssetId(asset.id)}
                                  className="btn-glass p-1.5 rounded-md"
                                  aria-label={`Mutasi ${asset.assetCode}`}
                                  title="Mutasi barang"
                                >
                                  <ArrowLeftRight className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {canManageAssets && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      openDetailModal(asset);
                                      setIsEditingAsset(true);
                                    }}
                                    className="btn-glass p-1.5 rounded-md"
                                    aria-label={`Edit ${asset.assetCode}`}
                                    title="Edit master aset"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  {onDeleteAsset && (
                                    <button
                                      type="button"
                                      onClick={() => setDeleteAssetTarget(asset)}
                                      className="p-1.5 border border-rose-400/35 bg-rose-500/15 text-rose-200 rounded-md hover:bg-rose-500/25"
                                      aria-label={`Hapus ${asset.assetCode}`}
                                      title="Hapus master aset"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </>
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
        </>
      )}

      {/* Detail Modal */}
      {selectedAsset && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-modal rounded-xl max-w-3xl w-full max-h-[92vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-emerald-500/15 flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-mono text-amber-300/90">
                  {selectedAsset.assetCode}
                  {selectedAsset.nupReg ? ` · ${selectedAsset.nupReg}` : ''}
                </div>
                <h3 className="text-lg font-display font-bold text-white">{selectedAsset.name}</h3>
              </div>
              <div className="flex items-center gap-2">
                {canMutateAssets && onMutateAsset && !isEditingAsset && (
                  <button
                    type="button"
                    onClick={() => setMutationModalAssetId(selectedAsset.id)}
                    className="btn-glass-gold inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    Mutasi Barang
                  </button>
                )}
                {canManageAssets && !isEditingAsset && (
                  <button
                    type="button"
                    onClick={() => setIsEditingAsset(true)}
                    className="btn-glass inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Ubah Master
                  </button>
                )}
                {canManageAssets && onDeleteAsset && (
                  <button
                    type="button"
                    onClick={() => setDeleteAssetTarget(selectedAsset)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-rose-400/35 bg-rose-500/15 text-rose-200 rounded-md hover:bg-rose-500/25"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Hapus
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedAssetId(null)}
                  className="p-1.5 text-slate-400 hover:text-white rounded-md"
                  aria-label="Tutup detail aset"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-6">
              {modalError && (
                <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-100 flex items-start justify-between gap-2">
                  <span>{modalError}</span>
                  <button type="button" onClick={() => setModalError(null)} className="text-rose-300 hover:text-white">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              {isEditingAsset ? (
                <form onSubmit={handleSaveAssetEdit} className="p-4 glass-card rounded-lg space-y-4 text-sm">
                  <div className="font-display font-semibold text-white">
                    Perbarui Data Inventaris Master Aset
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-emerald-100/85 mb-1">NUP / Reg</label>
                      <input
                        value={editNupReg}
                        onChange={(e) => setEditNupReg(e.target.value)}
                        className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-emerald-100/85 mb-1">Kategori *</label>
                      <select
                        required
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value)}
                        className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                      >
                        <option value="">— Pilih Kategori —</option>
                        {editCategoryOptions.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-emerald-100/85 mb-1">PIC</label>
                      <select
                        value={editPic}
                        onChange={(e) => setEditPic(e.target.value)}
                        className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                      >
                        <option value="">— Pilih PIC —</option>
                        {editPicOptions.map((pic) => (
                          <option key={pic} value={pic}>
                            {pic}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-emerald-100/85 mb-1">Merk / Spesifikasi</label>
                      <input
                        value={editBrandSpec}
                        onChange={(e) => setEditBrandSpec(e.target.value)}
                        className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-emerald-100/85 mb-1">Ruangan *</label>
                      <select
                        required
                        value={editLocation}
                        onChange={(e) => setEditLocation(e.target.value)}
                        className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                      >
                        <option value="">— Pilih Ruangan —</option>
                        {editLocationOptions.map((room) => (
                          <option key={room} value={room}>
                            {room}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-emerald-100/85 mb-1">Qty Total</label>
                      <input
                        type="number"
                        min={1}
                        required
                        value={editQty}
                        onChange={(e) => setEditQty(Number(e.target.value))}
                        className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-emerald-100/85 mb-1">Satuan</label>
                      <input
                        value={editUnit}
                        onChange={(e) => setEditUnit(e.target.value)}
                        className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-emerald-100/85 mb-1">Harga Satuan (Rp)</label>
                      <input
                        value={editUnitPrice}
                        onChange={(e) => setEditUnitPrice(e.target.value)}
                        className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-emerald-100/85 mb-1">Tahun</label>
                      <input
                        type="number"
                        min={1980}
                        max={2100}
                        value={editYear}
                        onChange={(e) => setEditYear(Number(e.target.value))}
                        className="glass-input w-full h-9 px-3 rounded-lg font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-emerald-100/85 mb-1">Sumber Dana</label>
                      <input
                        value={editFundingSource}
                        onChange={(e) => setEditFundingSource(e.target.value)}
                        className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-emerald-100/85 mb-1">Kondisi</label>
                      <select
                        value={editCondition}
                        onChange={(e) => setEditCondition(e.target.value as AssetCondition)}
                        className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                      >
                        <option value="BAIK">Baik</option>
                        <option value="RUSAK_RINGAN">Rusak Ringan</option>
                        <option value="PERLU_PERBAIKAN">Perlu Perbaikan</option>
                        <option value="RUSAK_BERAT">Rusak Berat</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-emerald-100/85 mb-1">Status Operasional</label>
                      <select
                        value={editStatus}
                        onChange={(e) => setEditStatus(e.target.value as AssetStatus)}
                        className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                      >
                        <option value="TERSEDIA">Tersedia</option>
                        <option value="DIPINJAM_SEBAGIAN">Dipinjam Sebagian</option>
                        <option value="TIDAK_TERSEDIA">Tidak Tersedia</option>
                        <option value="PERAWATAN">Perawatan</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-emerald-100/85 mb-1">Keterangan / Kelengkapan</label>
                    <textarea
                      rows={2}
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      className="glass-input w-full p-2.5 rounded-lg text-xs"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => setIsEditingAsset(false)}
                      className="btn-glass px-3 py-1.5 text-xs font-medium rounded-md disabled:opacity-50"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={busyAction}
                      className="btn-gold px-4 py-1.5 text-xs font-semibold rounded-md disabled:opacity-50"
                    >
                      {busyAction ? 'Menyimpan...' : 'Simpan Perubahan'}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
                  <div className="space-y-4">
                    {/* Label QR Inventaris (tanpa PII) */}
                    <div className="p-4 glass-card rounded-lg flex flex-col sm:flex-row items-center gap-4">
                      <div className="bg-white p-2 rounded-lg shrink-0">
                        <AssetLabelQrSvg
                          payload={
                            selectedAsset.qrLabelContent ??
                            buildAssetQrLabel(selectedAsset.assetCode, selectedAsset.name)
                          }
                        />
                      </div>
                      <div className="min-w-0 space-y-1 text-center sm:text-left">
                        <div className="text-xs font-semibold text-amber-200">
                          Isi QR Code (Label Inventaris)
                        </div>
                        <pre className="text-[11px] font-mono text-slate-200 whitespace-pre-wrap leading-snug">
                          {selectedAsset.qrLabelContent ??
                            buildAssetQrLabel(selectedAsset.assetCode, selectedAsset.name)}
                        </pre>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3 text-xs">
                    <div className="grid grid-cols-2 gap-3 pb-3 border-b border-emerald-500/15">
                      <div>
                        <div className="text-slate-400">Kode Barang</div>
                        <div className="font-mono font-medium text-amber-200">
                          {selectedAsset.assetCode}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">NUP / Reg</div>
                        <div className="font-mono font-medium text-white">
                          {selectedAsset.nupReg || '—'}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Merk / Spesifikasi</div>
                        <div className="font-medium text-white">{selectedAsset.brandSpec || '—'}</div>
                      </div>
                      <div>
                        <div className="text-slate-400">Kategori</div>
                        <div className="font-medium text-white">{selectedAsset.category}</div>
                      </div>
                      <div>
                        <div className="text-slate-400">Ruangan</div>
                        <div className="font-medium text-white">{selectedAsset.location}</div>
                      </div>
                      <div>
                        <div className="text-slate-400">PIC</div>
                        <div className="font-medium text-white">{selectedAsset.pic || '—'}</div>
                      </div>
                      <div>
                        <div className="text-slate-400">Qty &amp; Satuan</div>
                        <div className="font-mono tabular-nums font-semibold text-emerald-200">
                          {selectedAsset.availableQty} tersedia / {selectedAsset.totalQty} {selectedAsset.unit || 'Unit'}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Kondisi</div>
                        <div className="font-medium text-white">{conditionLabel(selectedAsset.condition)}</div>
                      </div>
                      <div>
                        <div className="text-slate-400">Harga Satuan (Rp)</div>
                        <div className="font-mono tabular-nums font-medium text-white">
                          Rp {formatRupiah(selectedAsset.unitPrice)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Total (Rp)</div>
                        <div className="font-mono tabular-nums font-semibold text-amber-200">
                          Rp{' '}
                          {formatRupiah(
                            selectedAsset.totalPrice ??
                              (selectedAsset.unitPrice
                                ? selectedAsset.unitPrice * selectedAsset.totalQty
                                : undefined)
                          )}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Tahun &amp; Sumber Dana</div>
                        <div className="font-medium text-white">
                          {selectedAsset.acquisitionYear || '—'} · {selectedAsset.fundingSource || '—'}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Status Operasional</div>
                        <div className="mt-0.5">
                          <AssetStatusText status={selectedAsset.status} />
                        </div>
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Keterangan</div>
                      <p className="text-slate-200 leading-relaxed mt-0.5">{selectedAsset.description}</p>
                    </div>
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between gap-3 mb-2">
                  <h4 className="text-sm font-display font-semibold text-white">
                    Daftar Unit Bernomor Seri ({selectedItems.length})
                  </h4>
                  {canManageAssets && (
                    <button
                      type="button"
                      onClick={() => setShowAddItemForm((v) => !v)}
                      className="text-xs font-medium text-amber-300 hover:text-amber-200 underline"
                    >
                      {showAddItemForm ? 'Tutup Form Unit' : '+ Tambah Unit Satuan'}
                    </button>
                  )}
                </div>

                {showAddItemForm && canManageAssets && (
                  <form onSubmit={handleCreateUnitItem} className="mb-3 p-3.5 glass-card rounded-lg grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
                    <input
                      required
                      value={itemCode}
                      onChange={(e) => setItemCode(e.target.value)}
                      placeholder="Kode Unit (PRJ-07)"
                      className="glass-input h-8 px-2.5 rounded-md font-mono"
                    />
                    <input
                      required
                      value={serialNumber}
                      onChange={(e) => setSerialNumber(e.target.value)}
                      placeholder="Nomor Seri"
                      className="glass-input h-8 px-2.5 rounded-md font-mono"
                    />
                    <input
                      required
                      value={itemLocation}
                      onChange={(e) => setItemLocation(e.target.value)}
                      placeholder="Ruangan Unit"
                      className="glass-input h-8 px-2.5 rounded-md"
                    />
                    <div className="flex gap-1.5">
                      <select
                        value={itemCondition}
                        onChange={(e) => setItemCondition(e.target.value as AssetCondition)}
                        className="glass-input flex-1 h-8 px-2 rounded-md"
                      >
                        <option value="BAIK">Baik</option>
                        <option value="RUSAK_RINGAN">Rusak Ringan</option>
                      </select>
                      <button
                        type="submit"
                        className="btn-gold px-3 h-8 rounded-md font-semibold whitespace-nowrap"
                      >
                        Simpan
                      </button>
                    </div>
                  </form>
                )}

                {selectedItems.length === 0 ? (
                  <p className="text-xs text-slate-400">Belum ada unit bernomor seri yang dicatat untuk aset ini.</p>
                ) : (
                  <div className="border border-emerald-500/15 rounded-lg overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-emerald-950/50 border-b border-emerald-500/15 text-emerald-200/80">
                        <tr>
                          <th className="px-3 py-2">Kode Unit</th>
                          <th className="px-3 py-2">Nomor Seri</th>
                          <th className="px-3 py-2">Lokasi Saat Ini</th>
                          <th className="px-3 py-2">Kondisi</th>
                          <th className="px-3 py-2">Status</th>
                          {canManageAssets && (onUpdateAssetItem || onDeleteAssetItem) && (
                            <th className="px-3 py-2 text-right">Aksi</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-emerald-500/12">
                        {selectedItems.map((itm) => (
                          <tr key={itm.id} className="hover:bg-emerald-500/10">
                            <td className="px-3 py-2 font-mono font-medium text-amber-200">{itm.itemCode}</td>
                            <td className="px-3 py-2 font-mono text-slate-300">{itm.serialNumber}</td>
                            <td className="px-3 py-2 text-slate-200">{itm.location}</td>
                            <td className="px-3 py-2 text-slate-300">{itm.condition}</td>
                            <td className="px-3 py-2 font-medium text-white">{itm.currentStatus}</td>
                            {canManageAssets && (onUpdateAssetItem || onDeleteAssetItem) && (
                              <td className="px-3 py-2 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  {onUpdateAssetItem && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditItemTarget(itm);
                                        setEiCode(itm.itemCode);
                                        setEiSerial(itm.serialNumber);
                                        setEiLocation(itm.location);
                                        setEiCondition(itm.condition);
                                        setEiStatus(itm.currentStatus);
                                      }}
                                      className="p-1 text-slate-300 hover:text-white rounded"
                                      aria-label={`Edit unit ${itm.itemCode}`}
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  {onDeleteAssetItem && (
                                    <button
                                      type="button"
                                      onClick={() => setDeleteItemTarget(itm)}
                                      className="p-1 text-rose-300 hover:text-rose-200 rounded"
                                      aria-label={`Hapus unit ${itm.itemCode}`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div>
                <h4 className="text-sm font-display font-semibold text-white mb-2">
                  Histori Aset
                </h4>
                {selectedAsset.history.length === 0 ? (
                  <p className="text-xs text-slate-400">Belum ada catatan histori untuk aset ini.</p>
                ) : (
                  <div className="divide-y divide-emerald-500/12 border border-emerald-500/15 rounded-lg">
                    {selectedAsset.history.map((h) => (
                      <div key={h.id} className="px-4 py-3 text-xs space-y-1">
                        <div className="flex items-center justify-between text-slate-400">
                          <span className="font-semibold text-amber-200">{h.type}</span>
                          <span className="font-mono tabular-nums">{h.date}</span>
                        </div>
                        <p className="text-slate-200">{h.summary}</p>
                        <div className="text-slate-400">Dicatat oleh: {h.actorName}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add Asset Modal (UNIKHAMS Data Inventaris format) */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateAsset}
            className="glass-modal rounded-xl max-w-2xl w-full overflow-hidden max-h-[92vh] flex flex-col"
          >
            <div className="px-6 py-4 border-b border-emerald-500/15 flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-white">
                Tambah Master Aset (Format Inventaris)
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-sm overflow-y-auto">
              {modalError && (
                <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-100 flex items-start justify-between gap-2">
                  <span>{modalError}</span>
                  <button type="button" onClick={() => setModalError(null)} className="text-rose-300 hover:text-white">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Kode Barang *</label>
                  <input
                    required
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value)}
                    placeholder="G.A/R.Aula/FR/26/006"
                    className="glass-input w-full h-9 px-3 rounded-lg text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">NUP / Reg</label>
                  <input
                    value={newNupReg}
                    onChange={(e) => setNewNupReg(e.target.value)}
                    placeholder="REG-1753/2026"
                    className="glass-input w-full h-9 px-3 rounded-lg text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Nama Barang *</label>
                  <input
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Contoh: Kipas Angin Advan"
                    className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Merk / Spesifikasi</label>
                  <input
                    value={newBrandSpec}
                    onChange={(e) => setNewBrandSpec(e.target.value)}
                    placeholder="Contoh: Advan / Kayu / Fortuner"
                    className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Kategori *</label>
                  <select
                    required
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                    aria-label="Pilih Kategori Aset"
                    className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                  >
                    <option value="">— Pilih Kategori —</option>
                    {effectiveMasterRefs.categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Ruangan *</label>
                  <select
                    required
                    value={newLocation}
                    onChange={(e) => setNewLocation(e.target.value)}
                    aria-label="Pilih Ruangan Aset"
                    className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                  >
                    <option value="">— Pilih Ruangan —</option>
                    {effectiveMasterRefs.rooms.map((room) => (
                      <option key={room} value={room}>
                        {room}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">PIC</label>
                  <select
                    value={newPic}
                    onChange={(e) => setNewPic(e.target.value)}
                    aria-label="Pilih PIC Aset"
                    className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                  >
                    <option value="">— Pilih PIC —</option>
                    {effectiveMasterRefs.pics.map((pic) => (
                      <option key={pic} value={pic}>
                        {pic}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Qty *</label>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    required
                    value={newQty}
                    onChange={(e) => setNewQty(Number(e.target.value))}
                    className="glass-input w-full h-9 px-3 rounded-lg text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Satuan</label>
                  <input
                    value={newUnit}
                    onChange={(e) => setNewUnit(e.target.value)}
                    placeholder="Unit"
                    className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Harga Satuan (Rp)</label>
                  <input
                    value={newUnitPrice}
                    onChange={(e) => setNewUnitPrice(e.target.value)}
                    placeholder="450.000"
                    className="glass-input w-full h-9 px-3 rounded-lg text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Total (Rp)</label>
                  <div className="h-9 px-3 flex items-center glass-card rounded-lg text-xs font-mono tabular-nums text-amber-200">
                    {formatRupiah(
                      Number.isFinite(parseRupiahNumber(newUnitPrice))
                        ? parseRupiahNumber(newUnitPrice) * newQty
                        : undefined
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Kondisi</label>
                  <select
                    value={newCondition}
                    onChange={(e) => setNewCondition(e.target.value as AssetCondition)}
                    className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                  >
                    <option value="BAIK">Baik</option>
                    <option value="RUSAK_RINGAN">Rusak Ringan</option>
                    <option value="PERLU_PERBAIKAN">Perlu Perbaikan</option>
                    <option value="RUSAK_BERAT">Rusak Berat</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Tahun</label>
                  <input
                    type="number"
                    min={1980}
                    max={2100}
                    value={newYear}
                    onChange={(e) => setNewYear(Number(e.target.value))}
                    className="glass-input w-full h-9 px-3 rounded-lg text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-100/85 mb-1">Sumber Dana</label>
                  <input
                    value={newFundingSource}
                    onChange={(e) => setNewFundingSource(e.target.value)}
                    placeholder="Dana Kampus"
                    className="glass-input w-full h-9 px-3 rounded-lg text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-emerald-100/85 mb-1">Keterangan / Kelengkapan</label>
                <textarea
                  rows={2}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Catatan kelengkapan unit..."
                  className="glass-input w-full p-2.5 rounded-lg text-xs"
                />
              </div>
            </div>
            <div className="px-6 py-3 bg-emerald-950/40 border-t border-emerald-500/15 flex justify-end gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setShowAddModal(false)}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyAction}
                className="btn-gold px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50"
              >
                {busyAction ? 'Menyimpan...' : 'Simpan Aset'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Unit Item Modal */}
      {editItemTarget && onUpdateAssetItem && (
        <div className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusyAction(true);
              setModalError(null);
              try {
                const res = await onUpdateAssetItem(editItemTarget.id, {
                  itemCode: eiCode.trim().toUpperCase(),
                  serialNumber: eiSerial.trim(),
                  location: eiLocation.trim(),
                  condition: eiCondition,
                  currentStatus: eiStatus,
                });
                if (res.ok) {
                  setFeedback({ type: 'ok', text: res.message });
                  setEditItemTarget(null);
                } else {
                  setModalError(res.message);
                }
              } finally {
                setBusyAction(false);
              }
            }}
            className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-white">
                Edit Unit Satuan ({editItemTarget.itemCode})
              </h3>
              <button type="button" onClick={() => setEditItemTarget(null)} className="p-1 text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            {modalError && (
              <div className="p-2.5 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-100 flex items-start justify-between gap-2">
                <span>{modalError}</span>
                <button type="button" onClick={() => setModalError(null)} className="text-rose-300 hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <div className="space-y-3">
              <div>
                <label className="block font-medium text-emerald-100/85 mb-1">Kode Unit</label>
                <input
                  required
                  value={eiCode}
                  onChange={(e) => setEiCode(e.target.value)}
                  className="glass-input w-full h-9 px-3 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-emerald-100/85 mb-1">Nomor Seri</label>
                <input
                  required
                  value={eiSerial}
                  onChange={(e) => setEiSerial(e.target.value)}
                  className="glass-input w-full h-9 px-3 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-emerald-100/85 mb-1">Lokasi Saat Ini</label>
                <input
                  required
                  value={eiLocation}
                  onChange={(e) => setEiLocation(e.target.value)}
                  className="glass-input w-full h-9 px-3 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-emerald-100/85 mb-1">Kondisi</label>
                  <select
                    value={eiCondition}
                    onChange={(e) => setEiCondition(e.target.value as AssetCondition)}
                    className="glass-input w-full h-9 px-2 rounded-lg"
                  >
                    <option value="BAIK">Baik</option>
                    <option value="RUSAK_RINGAN">Rusak Ringan</option>
                    <option value="PERLU_PERBAIKAN">Perlu Perbaikan</option>
                    <option value="RUSAK_BERAT">Rusak Berat</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-emerald-100/85 mb-1">Status Unit</label>
                  <select
                    value={eiStatus}
                    onChange={(e) => setEiStatus(e.target.value as AssetItem['currentStatus'])}
                    className="glass-input w-full h-9 px-2 rounded-lg"
                  >
                    <option value="TERSEDIA">TERSEDIA</option>
                    <option value="DIPINJAM">DIPINJAM</option>
                    <option value="PERAWATAN">PERAWATAN</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setEditItemTarget(null)}
                className="btn-glass px-4 py-2 rounded-lg disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyAction}
                className="btn-gold px-4 py-2 font-semibold rounded-lg disabled:opacity-50"
              >
                {busyAction ? 'Menyimpan...' : 'Simpan Unit'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Unit Item Confirmation Modal */}
      {deleteItemTarget && onDeleteAssetItem && (
        <div className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-base font-display font-bold text-white">
                  Hapus Unit {deleteItemTarget.itemCode}?
                </h3>
                <p className="text-xs text-slate-300/80">
                  Data unit bernomor seri <strong className="text-white">{deleteItemTarget.serialNumber}</strong> akan dihapus permanen.
                </p>
              </div>
            </div>
            {modalError && (
              <div className="p-2.5 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-100 flex items-start justify-between gap-2">
                <span>{modalError}</span>
                <button type="button" onClick={() => setModalError(null)} className="text-rose-300 hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setDeleteItemTarget(null)}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={async () => {
                  setBusyAction(true);
                  setModalError(null);
                  try {
                    const res = await onDeleteAssetItem(deleteItemTarget.id);
                    if (res.ok) {
                      setFeedback({ type: 'ok', text: res.message });
                      setDeleteItemTarget(null);
                    } else {
                      setModalError(res.message);
                    }
                  } finally {
                    setBusyAction(false);
                  }
                }}
                className="px-4 py-2 text-xs font-medium bg-rose-600/85 border border-rose-400/40 text-white rounded-lg hover:bg-rose-600 disabled:opacity-50"
              >
                {busyAction ? 'Menghapus...' : 'Ya, Hapus Unit'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Master Asset Confirmation Modal */}
      {deleteAssetTarget && onDeleteAsset && (
        <div className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-base font-display font-bold text-white">
                  Hapus Master Aset {deleteAssetTarget.assetCode}?
                </h3>
                <p className="text-xs text-slate-300/80">
                  Master aset <strong className="text-white">{deleteAssetTarget.name}</strong> beserta seluruh daftar unit bernomor serinya akan dihapus permanen.
                </p>
              </div>
            </div>
            {modalError && (
              <div className="p-2.5 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-100 flex items-start justify-between gap-2">
                <span>{modalError}</span>
                <button type="button" onClick={() => setModalError(null)} className="text-rose-300 hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setDeleteAssetTarget(null)}
                className="btn-glass px-4 py-2 text-xs font-medium rounded-lg disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={async () => {
                  setBusyAction(true);
                  setModalError(null);
                  try {
                    const res = await onDeleteAsset(deleteAssetTarget.id);
                    if (res.ok) {
                      setFeedback({ type: 'ok', text: res.message });
                      if (selectedAssetId === deleteAssetTarget.id) setSelectedAssetId(null);
                      setDeleteAssetTarget(null);
                    } else {
                      setModalError(res.message);
                    }
                  } finally {
                    setBusyAction(false);
                  }
                }}
                className="px-4 py-2 text-xs font-medium bg-rose-600/85 border border-rose-400/40 text-white rounded-lg hover:bg-rose-600 disabled:opacity-50"
              >
                {busyAction ? 'Menghapus...' : 'Ya, Hapus Aset'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mutasi Barang Modal */}
      {onMutateAsset && (
        <AssetMutationModal
          isOpen={mutationModalAssetId !== undefined}
          assets={assets}
          masterRefs={effectiveMasterRefs}
          initialAssetId={mutationModalAssetId ?? null}
          onClose={() => setMutationModalAssetId(undefined)}
          onSubmit={async (assetId, payload) => {
            const res = await onMutateAsset(assetId, payload);
            if (res.ok) {
              setFeedback({ type: 'ok', text: res.message });
            }
            return res;
          }}
        />
      )}
    </div>
  );
}
