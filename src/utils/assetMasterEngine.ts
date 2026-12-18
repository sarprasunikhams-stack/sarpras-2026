import type {
  Asset,
  AssetCondition,
  AssetHistoryEntry,
  AssetMasterRefKind,
  AssetMasterRefs,
  AssetMovement,
  AssetMovementType,
  AssetStatus,
  CampusUser,
  Room,
} from '../types/sarpras.ts';
import { formatJakartaTimestamp, isPromptInjectionAttempt } from './validators.ts';

export const DEFAULT_ASSET_CATEGORIES: readonly string[] = [
  'Furniture',
  'Elektronik',
  'Alat Kebersihan',
  'Audiovisual',
  'Dokumentasi',
  'Kelistrikan',
];

export const DEFAULT_ASSET_PICS: readonly string[] = [
  'Staf SARPRAS',
  'Admin SARPRAS',
];

export const DEFAULT_ASSET_ROOMS: readonly string[] = [
  'Gudang SARPRAS Lt. 1',
  'Ruang Aula Rektorat',
];

const REF_LABEL: Record<AssetMasterRefKind, string> = {
  categories: 'Kategori',
  pics: 'PIC',
  rooms: 'Ruangan',
};

export function normalizeMasterRefList(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function seedAssetMasterRefs(input: {
  assets: readonly Asset[];
  rooms?: readonly Room[];
  users?: readonly CampusUser[];
  stored?: Partial<AssetMasterRefs> | null;
}): AssetMasterRefs {
  const hasStored =
    Boolean(input.stored) &&
    (Array.isArray(input.stored?.categories) ||
      Array.isArray(input.stored?.pics) ||
      Array.isArray(input.stored?.rooms));

  const assetCategories = input.assets.map((a) => a.category);
  const assetPics = input.assets.map((a) => a.pic || '');
  const assetRooms = input.assets.map((a) => a.location);
  const bookingRooms = (input.rooms ?? []).map((r) => r.name);
  const staffUserPics = (input.users ?? [])
    .filter((u) =>
      ['PETUGAS_SARPRAS', 'ADMIN_SARPRAS', 'SUPER_ADMIN', 'STAF', 'DOSEN'].includes(u.role)
    )
    .map((u) => u.name);

  if (hasStored && input.stored) {
    return {
      categories: normalizeMasterRefList([
        ...(input.stored.categories ?? []),
        ...assetCategories,
      ]),
      pics: normalizeMasterRefList([...(input.stored.pics ?? []), ...assetPics]),
      rooms: normalizeMasterRefList([...(input.stored.rooms ?? []), ...assetRooms]),
    };
  }

  return {
    categories: normalizeMasterRefList([...DEFAULT_ASSET_CATEGORIES, ...assetCategories]),
    pics: normalizeMasterRefList([...assetPics, ...staffUserPics, ...DEFAULT_ASSET_PICS]),
    rooms: normalizeMasterRefList([...assetRooms, ...bookingRooms, ...DEFAULT_ASSET_ROOMS]),
  };
}

export function countAssetsUsingMasterRef(
  assets: readonly Asset[],
  kind: AssetMasterRefKind,
  value: string
): number {
  const target = value.trim().toLowerCase();
  if (!target) return 0;
  return assets.filter((a) => {
    const field =
      kind === 'categories' ? a.category : kind === 'pics' ? a.pic ?? '' : a.location;
    return field.trim().toLowerCase() === target;
  }).length;
}

export function validateMasterRefName(
  kind: AssetMasterRefKind,
  rawName: string
): { ok: true; value: string } | { ok: false; error: string } {
  const label = REF_LABEL[kind];
  const clean = typeof rawName === 'string' ? rawName.trim().replace(/\s+/g, ' ') : '';
  if (clean.length < 2 || clean.length > 100) {
    return { ok: false, error: `Nama ${label} wajib 2–100 karakter.` };
  }
  if (isPromptInjectionAttempt(clean)) {
    return { ok: false, error: `Nama ${label} mengandung karakter atau instruksi terlarang.` };
  }
  return { ok: true, value: clean };
}

export function addMasterRefItem(
  refs: AssetMasterRefs,
  kind: AssetMasterRefKind,
  rawName: string
): { ok: boolean; error?: string; refs: AssetMasterRefs; addedValue?: string } {
  const check = validateMasterRefName(kind, rawName);
  if (!check.ok) {
    return { ok: false, error: check.error, refs };
  }
  const existing = refs[kind];
  if (existing.some((item) => item.toLowerCase() === check.value.toLowerCase())) {
    return {
      ok: false,
      error: `${REF_LABEL[kind]} "${check.value}" sudah terdaftar.`,
      refs,
    };
  }
  return {
    ok: true,
    addedValue: check.value,
    refs: {
      ...refs,
      [kind]: [...existing, check.value],
    },
  };
}

export function renameMasterRefItem(
  refs: AssetMasterRefs,
  kind: AssetMasterRefKind,
  oldName: string,
  rawNewName: string,
  assets: readonly Asset[]
): {
  ok: boolean;
  error?: string;
  refs: AssetMasterRefs;
  updatedAssets: Asset[];
  affectedCount: number;
  newValue?: string;
} {
  const check = validateMasterRefName(kind, rawNewName);
  if (!check.ok) {
    return { ok: false, error: check.error, refs, updatedAssets: [...assets], affectedCount: 0 };
  }
  const oldClean = oldName.trim();
  const list = refs[kind];
  const idx = list.findIndex((item) => item.toLowerCase() === oldClean.toLowerCase());
  if (idx === -1) {
    return {
      ok: false,
      error: `${REF_LABEL[kind]} "${oldClean}" tidak ditemukan.`,
      refs,
      updatedAssets: [...assets],
      affectedCount: 0,
    };
  }
  const duplicateOther = list.some(
    (item, i) => i !== idx && item.toLowerCase() === check.value.toLowerCase()
  );
  if (duplicateOther) {
    return {
      ok: false,
      error: `${REF_LABEL[kind]} "${check.value}" sudah digunakan pada entri lain.`,
      refs,
      updatedAssets: [...assets],
      affectedCount: 0,
    };
  }

  const nextList = list.map((item, i) => (i === idx ? check.value : item));
  let affectedCount = 0;
  const updatedAssets = assets.map((asset) => {
    const currentVal =
      kind === 'categories'
        ? asset.category
        : kind === 'pics'
          ? asset.pic ?? ''
          : asset.location;
    if (currentVal.trim().toLowerCase() !== oldClean.toLowerCase()) {
      return asset;
    }
    affectedCount += 1;
    if (kind === 'categories') return { ...asset, category: check.value };
    if (kind === 'pics') return { ...asset, pic: check.value };
    return { ...asset, location: check.value };
  });

  return {
    ok: true,
    newValue: check.value,
    refs: {
      ...refs,
      [kind]: nextList,
    },
    updatedAssets,
    affectedCount,
  };
}

export function deleteMasterRefItem(
  refs: AssetMasterRefs,
  kind: AssetMasterRefKind,
  targetName: string,
  assets: readonly Asset[]
): { ok: boolean; error?: string; refs: AssetMasterRefs } {
  const clean = targetName.trim();
  const usedCount = countAssetsUsingMasterRef(assets, kind, clean);
  if (usedCount > 0) {
    return {
      ok: false,
      error: `${REF_LABEL[kind]} "${clean}" masih digunakan oleh ${usedCount} aset. Ubah atau mutasikan aset tersebut terlebih dahulu.`,
      refs,
    };
  }
  const nextList = refs[kind].filter((item) => item.toLowerCase() !== clean.toLowerCase());
  if (nextList.length === refs[kind].length) {
    return {
      ok: false,
      error: `${REF_LABEL[kind]} "${clean}" tidak ditemukan.`,
      refs,
    };
  }
  return {
    ok: true,
    refs: {
      ...refs,
      [kind]: nextList,
    },
  };
}

export interface AssetMutationInput {
  asset: Asset;
  toLocation: string;
  nextPic?: string;
  nextCondition: AssetCondition;
  nextQty?: number;
  reason: string;
  actorUid?: string;
  actorName: string;
  movementId?: string;
  timestamp?: string;
}

export interface AssetMutationResult {
  ok: boolean;
  error?: string;
  updatedAsset?: Asset;
  movement?: AssetMovement;
  historyEntry?: AssetHistoryEntry;
}

const VALID_ASSET_CONDITIONS: readonly AssetCondition[] = [
  'BAIK',
  'RUSAK_RINGAN',
  'PERLU_PERBAIKAN',
  'RUSAK_BERAT',
];

export function validateAndBuildAssetMutation(input: AssetMutationInput): AssetMutationResult {
  const asset = input.asset;
  const toLocation = (input.toLocation ?? '').trim().replace(/\s+/g, ' ');
  const nextPic = (input.nextPic ?? '').trim().replace(/\s+/g, ' ');
  const reason = (input.reason ?? '').trim();
  const nextCondition = input.nextCondition;

  if (toLocation.length < 2 || toLocation.length > 160) {
    return { ok: false, error: 'Ruangan tujuan mutasi wajib dipilih atau diisi (2–160 karakter).' };
  }
  if (isPromptInjectionAttempt(toLocation) || isPromptInjectionAttempt(nextPic) || isPromptInjectionAttempt(reason)) {
    return { ok: false, error: 'Input mutasi mengandung karakter atau instruksi terlarang.' };
  }
  if (!VALID_ASSET_CONDITIONS.includes(nextCondition)) {
    return { ok: false, error: 'Kondisi aset hasil mutasi tidak valid.' };
  }
  if (reason.length < 5 || reason.length > 300) {
    return { ok: false, error: 'Alasan / keterangan mutasi wajib diisi minimal 5–300 karakter.' };
  }

  const nextTotalQty = typeof input.nextQty === 'number' ? input.nextQty : asset.totalQty;
  if (!Number.isInteger(nextTotalQty) || nextTotalQty < 0 || nextTotalQty > 10000) {
    return { ok: false, error: 'Jumlah unit total harus bilangan bulat 0–10.000.' };
  }

  const borrowedCount = Math.max(0, asset.totalQty - asset.availableQty);
  if (nextTotalQty < borrowedCount) {
    return {
      ok: false,
      error: `Jumlah unit (${nextTotalQty}) tidak boleh kurang dari unit yang sedang dipinjam (${borrowedCount} unit).`,
    };
  }

  const prevPic = (asset.pic ?? '').trim();
  const locationChanged = toLocation !== asset.location.trim();
  const picChanged = nextPic !== prevPic;
  const conditionChanged = nextCondition !== asset.condition;
  const qtyChanged = nextTotalQty !== asset.totalQty;

  if (!locationChanged && !picChanged && !conditionChanged && !qtyChanged) {
    return {
      ok: false,
      error: 'Belum ada perubahan pada Ruangan Tujuan, PIC Baru, Kondisi, atau Jumlah Unit untuk dimutasikan.',
    };
  }

  const movementType: AssetMovementType =
    locationChanged || picChanged
      ? 'MUTASI_LOKASI'
      : conditionChanged
        ? 'PERUBAHAN_KONDISI'
        : 'MUTASI_LOKASI';

  const nextAvailableQty = Math.max(0, nextTotalQty - borrowedCount);
  const nextStatus: AssetStatus =
    nextCondition === 'RUSAK_BERAT'
      ? 'PERAWATAN'
      : nextAvailableQty === 0
        ? 'TIDAK_TERSEDIA'
        : nextAvailableQty < nextTotalQty
          ? 'DIPINJAM_SEBAGIAN'
          : 'TERSEDIA';

  const timestamp = input.timestamp || formatJakartaTimestamp();
  const parts: string[] = [];
  if (locationChanged) parts.push(`Ruangan: ${asset.location} -> ${toLocation}`);
  if (picChanged) parts.push(`PIC: ${prevPic || '—'} -> ${nextPic || '—'}`);
  if (conditionChanged) parts.push(`Kondisi: ${asset.condition} -> ${nextCondition}`);
  if (qtyChanged) parts.push(`Qty: ${asset.totalQty} -> ${nextTotalQty}`);

  const summary = `Mutasi barang (${parts.join('; ')}). Catatan: ${reason}`;
  const historyEntry: AssetHistoryEntry = {
    id: `his_mut_${Date.now().toString(36)}`,
    date: timestamp,
    type: nextCondition === 'RUSAK_BERAT' ? 'PERAWATAN' : 'INSPEKSI',
    summary,
    actorName: input.actorName,
  };

  const updatedAsset: Asset = {
    ...asset,
    location: toLocation,
    pic: nextPic || undefined,
    condition: nextCondition,
    totalQty: nextTotalQty,
    availableQty: nextAvailableQty,
    totalPrice:
      typeof asset.unitPrice === 'number'
        ? asset.unitPrice * nextTotalQty
        : asset.totalPrice,
    status: nextStatus,
    history: [historyEntry, ...asset.history],
  };

  const movement: AssetMovement = {
    id: input.movementId || `mov_${Date.now().toString(36)}`,
    assetId: asset.id,
    assetCode: asset.assetCode,
    movementType,
    qtyDelta: nextTotalQty - asset.totalQty,
    previousQty: asset.totalQty,
    nextQty: nextTotalQty,
    fromLocation: asset.location,
    toLocation,
    previousCondition: asset.condition,
    nextCondition,
    previousPic: prevPic || undefined,
    nextPic: nextPic || undefined,
    actorUid: input.actorUid,
    actorName: input.actorName,
    reason: `${parts.join(' · ')} — ${reason}`,
    createdAt: timestamp,
  };

  return {
    ok: true,
    updatedAsset,
    movement,
    historyEntry,
  };
}
