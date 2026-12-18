import type { Asset, AssetCondition } from '../types/sarpras.ts';
import {
  buildAssetQrLabel,
  isPromptInjectionAttempt,
  normalizeAssetCondition,
  normalizeImportedUserRoleAndDefaults,
  parseRupiahNumber,
  validateAssetPayload,
  validateDemoUserPayload,
  validateRoomPayload,
} from './validators.ts';

export type ImportType = 'PENGGUNA' | 'ASET' | 'RUANGAN';

export interface ImportFieldSpec {
  key: string;
  label: string;
  required: boolean;
  aliases: string[];
}

export interface ImportPreviewRow {
  rowNum: number;
  mappedValues: Record<string, string>;
  normalizedRow: string[];
  status: 'VALID' | 'DUPLIKAT' | 'ERROR';
  reason: string;
}

export interface ImportValidationSummary {
  rows: ImportPreviewRow[];
  validRows: string[][];
  validCount: number;
  duplicateCount: number;
  errorCount: number;
  ignoredSensitiveColumns: string[];
}

export const MAX_IMPORT_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
export const ALLOWED_IMPORT_EXTENSIONS = ['.xlsx', '.csv', '.txt'] as const;

export const IMPORT_FIELDS_BY_TYPE: Record<ImportType, ImportFieldSpec[]> = {
  PENGGUNA: [
    {
      key: 'campusId',
      label: 'NIM / NIDN / NIY',
      required: true,
      aliases: ['nim_nidn_niy', 'campusid', 'id_kampus', 'nim', 'nidn', 'niy', 'id'],
    },
    {
      key: 'name',
      label: 'Nama',
      required: true,
      aliases: ['nama', 'name', 'nama_lengkap', 'full_name'],
    },
    {
      key: 'role',
      label: 'Dosen / Mahasiswa / Pengelolah',
      required: true,
      aliases: [
        'dosen_mahasiswa_pengelolah',
        'dosen_mahasiswa_pengelola',
        'role',
        'peran',
        'jabatan',
        'hak_akses',
        'status_pengguna',
      ],
    },
    {
      key: 'campusIdType',
      label: 'Tipe ID (Opsional)',
      required: false,
      aliases: ['campusidtype', 'tipe_id', 'jenis_id', 'idtype'],
    },
    {
      key: 'email',
      label: 'Email Kampus (Opsional)',
      required: false,
      aliases: ['email', 'surel', 'mail'],
    },
    {
      key: 'unit',
      label: 'Unit / Prodi (Opsional)',
      required: false,
      aliases: ['unit', 'prodi', 'prodi_unit', 'fakultas', 'ormawa', 'bagian'],
    },
  ],
  ASET: [
    { key: 'inventoryNo', label: 'ID Inventaris', required: false, aliases: ['id', 'id_inventaris', 'no_id', 'inventoryno'] },
    { key: 'assetCode', label: 'Kode Barang', required: true, aliases: ['kode_barang', 'assetcode', 'kode_aset', 'kode'] },
    { key: 'nupReg', label: 'NUP / Reg', required: false, aliases: ['nup_reg', 'nup', 'reg', 'no_reg', 'nupreg'] },
    { key: 'name', label: 'Nama Barang', required: true, aliases: ['nama_barang', 'name', 'nama', 'nama_aset'] },
    { key: 'brandSpec', label: 'Merk / Spesifikasi', required: false, aliases: ['merk_spesifikasi', 'merk', 'merek', 'spesifikasi', 'brandspec'] },
    { key: 'category', label: 'Kategori', required: true, aliases: ['kategori', 'category', 'jenis'] },
    { key: 'location', label: 'Ruangan', required: false, aliases: ['ruangan', 'location', 'lokasi', 'gudang', 'letak'] },
    { key: 'pic', label: 'PIC', required: false, aliases: ['pic', 'penanggung_jawab', 'pj'] },
    { key: 'totalQty', label: 'Qty', required: true, aliases: ['qty', 'totalqty', 'jumlah', 'stok', 'total'] },
    { key: 'unit', label: 'Satuan', required: false, aliases: ['satuan', 'unit'] },
    { key: 'unitPrice', label: 'Harga Satuan (Rp)', required: false, aliases: ['harga_satuan_rp', 'harga_satuan', 'harga', 'unitprice'] },
    { key: 'totalPrice', label: 'Total (Rp)', required: false, aliases: ['total_rp', 'total_harga', 'totalprice', 'nilai_total'] },
    { key: 'condition', label: 'Kondisi', required: false, aliases: ['kondisi', 'condition'] },
    { key: 'acquisitionYear', label: 'Tahun', required: false, aliases: ['tahun', 'tahun_perolehan', 'acquisitionyear', 'thn'] },
    { key: 'fundingSource', label: 'Sumber Dana', required: false, aliases: ['sumber_dana', 'sumber', 'fundingsource'] },
    { key: 'qrLabelContent', label: 'Isi QR Code (hasil scan)', required: false, aliases: ['isi_qr_code_hasil_scan', 'isi_qr_code', 'isi_qr', 'qrlabelcontent'] },
    { key: 'description', label: 'Keterangan (Opsional)', required: false, aliases: ['keterangan', 'description', 'deskripsi', 'catatan'] },
  ],
  RUANGAN: [
    { key: 'roomCode', label: 'Kode Ruangan', required: true, aliases: ['kode_ruangan', 'kode_ruang', 'roomcode', 'kode'] },
    { key: 'name', label: 'Nama Ruangan', required: true, aliases: ['nama_ruangan', 'nama_ruang', 'name', 'nama'] },
    { key: 'building', label: 'Gedung', required: true, aliases: ['gedung', 'building', 'lokasi'] },
    { key: 'floor', label: 'Lantai (Opsional)', required: false, aliases: ['lantai', 'floor', 'lt'] },
    { key: 'capacity', label: 'Kapasitas', required: true, aliases: ['kapasitas', 'capacity', 'daya_tampung'] },
    { key: 'facilities', label: 'Fasilitas', required: false, aliases: ['fasilitas', 'facilities', 'perlengkapan'] },
    { key: 'operatingHours', label: 'Jam Operasional (Opsional)', required: false, aliases: ['jam_operasional', 'operatinghours', 'jam', 'jam_layanan'] },
  ],
};

const SENSITIVE_HEADER_KEYWORDS = ['password', 'pass', 'sandi', 'kata_sandi', 'pin', 'secret', 'token'];

export function validateImportFileMeta(
  fileName: string,
  fileSizeBytes: number
): { ok: boolean; ext?: '.xlsx' | '.csv' | '.txt'; error?: string } {
  const lower = fileName.trim().toLowerCase();
  const matchedExt = ALLOWED_IMPORT_EXTENSIONS.find((ext) => lower.endsWith(ext));
  if (!matchedExt) {
    return {
      ok: false,
      error: 'Format file tidak sah. Hanya file Excel (.xlsx) atau CSV (.csv/.txt) yang diizinkan.',
    };
  }
  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
    return { ok: false, error: 'File kosong atau tidak dapat dibaca.' };
  }
  if (fileSizeBytes > MAX_IMPORT_FILE_BYTES) {
    return {
      ok: false,
      error: 'Ukuran file melebihi batas maksimal 2 MB. Pecah file menjadi batch lebih kecil.',
    };
  }
  return { ok: true, ext: matchedExt };
}

export function sanitizeCellValue(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (raw instanceof Date) return raw.toISOString().slice(0, 10);
  return String(raw).replace(/\r?\n/g, ' ').trim();
}

export function hasSpreadsheetFormulaInjection(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  // Block formula prefixes (=, @, +) or leading '-' unless negative numeric check needs to catch negative stock/capacity
  if (/^[=@+]/.test(trimmed)) return true;
  if (/^-[A-Za-z(]/.test(trimmed)) return true;
  return isPromptInjectionAttempt(trimmed);
}

function detectCsvDelimiter(text: string): ',' | ';' {
  let inQuotes = false;
  let commaCount = 0;
  let semiCount = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      commaCount++;
    } else if (ch === ';') {
      semiCount++;
    } else if (ch === '\n') {
      if (commaCount > 0 || semiCount > 0) break;
    }
  }
  if (semiCount >= 2 && (commaCount === 0 || semiCount > commaCount * 2)) {
    return ';';
  }
  return ',';
}

export function parseCsvMatrix(rawText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  const text = rawText.replace(/^\uFEFF/, ''); // Strip UTF-8 BOM if present
  const delimiter = detectCsvDelimiter(text);
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (ch === '\n') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((cell) => cell !== '')) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = '';
    } else if (ch !== '\r') {
      currentCell += ch;
    }
  }

  currentRow.push(currentCell.trim());
  if (currentRow.some((cell) => cell !== '')) {
    rows.push(currentRow);
  }

  return rows;
}

function normalizeHeader(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function detectSensitiveIgnoredColumns(headers: string[]): string[] {
  return headers.filter((h) => {
    const norm = normalizeHeader(h);
    return SENSITIVE_HEADER_KEYWORDS.some((kw) => norm === kw || norm.includes(kw));
  });
}

export function autoDetectColumnMapping(
  type: ImportType,
  headers: string[]
): Record<string, number> {
  const specs = IMPORT_FIELDS_BY_TYPE[type];
  const mapping: Record<string, number> = {};
  const normalizedHeaders = headers.map(normalizeHeader);
  const usedIndices = new Set<number>();

  // Pass 1: exact alias match (preserving alias priority order)
  specs.forEach((spec) => {
    let matchedIdx = -1;
    for (const alias of spec.aliases) {
      const compactAlias = alias.replace(/_/g, '');
      const idx = normalizedHeaders.findIndex(
        (norm, i) => !usedIndices.has(i) && (norm === alias || norm === compactAlias)
      );
      if (idx >= 0) {
        matchedIdx = idx;
        break;
      }
    }
    if (matchedIdx >= 0) {
      mapping[spec.key] = matchedIdx;
      usedIndices.add(matchedIdx);
    } else {
      mapping[spec.key] = -1;
    }
  });

  // Pass 2: positional fallback only if zero columns matched aliases
  const matchedAny = Object.values(mapping).some((idx) => idx >= 0);
  if (!matchedAny) {
    specs.forEach((spec, fallbackIdx) => {
      if (
        fallbackIdx < headers.length &&
        !detectSensitiveIgnoredColumns([headers[fallbackIdx]]).length
      ) {
        mapping[spec.key] = fallbackIdx;
      }
    });
  }

  return mapping;
}

export function detectImportTypeFromHeaders(headers: string[]): ImportType | null {
  if (!headers.length) return null;
  const normalizedHeaders = headers.map(normalizeHeader);
  const scores: Record<ImportType, number> = {
    PENGGUNA: 0,
    ASET: 0,
    RUANGAN: 0,
  };

  (['PENGGUNA', 'ASET', 'RUANGAN'] as ImportType[]).forEach((t) => {
    for (const spec of IMPORT_FIELDS_BY_TYPE[t]) {
      const matched = spec.aliases.some((alias) => {
        const compactAlias = alias.replace(/_/g, '');
        return normalizedHeaders.some((norm) => norm === alias || norm === compactAlias);
      });
      if (matched) scores[t] += spec.required ? 2 : 1;
    }
  });

  // Only suggest switch when a type has clear signal (>= 3 weighted points)
  const ranked = (Object.entries(scores) as [ImportType, number][]).sort((a, b) => b[1] - a[1]);
  const [topType, topScore] = ranked[0];
  const [, secondScore] = ranked[1];
  if (topScore >= 3 && topScore > secondScore) {
    return topType;
  }
  return null;
}

export function validateAndMapImportRows(
  type: ImportType,
  headers: string[],
  dataRows: string[][],
  mapping: Record<string, number>,
  existingContext: {
    existingCampusIds?: string[];
    existingEmails?: string[];
    existingAssetCodes?: string[];
    existingRoomCodes?: string[];
  }
): ImportValidationSummary {
  const ignoredSensitiveColumns = detectSensitiveIgnoredColumns(headers);
  const specs = IMPORT_FIELDS_BY_TYPE[type];

  const existingCampusIdSet = new Set(
    (existingContext.existingCampusIds ?? []).map((x) => x.trim().toLowerCase())
  );
  const existingEmailSet = new Set(
    (existingContext.existingEmails ?? []).map((x) => x.trim().toLowerCase())
  );
  const existingAssetCodeSet = new Set(
    (existingContext.existingAssetCodes ?? []).map((x) => x.trim().toUpperCase())
  );
  const existingRoomCodeSet = new Set(
    (existingContext.existingRoomCodes ?? []).map((x) => x.trim().toUpperCase())
  );

  const fileSeenKeys = new Set<string>();
  const fileSeenEmails = new Set<string>();
  const rows: ImportPreviewRow[] = [];
  const validRows: string[][] = [];

  dataRows.forEach((rawRow, idx) => {
    const rowNum = idx + 2;
    const mappedValues: Record<string, string> = {};
    specs.forEach((spec) => {
      const colIdx = mapping[spec.key];
      mappedValues[spec.key] =
        typeof colIdx === 'number' && colIdx >= 0 && colIdx < rawRow.length
          ? sanitizeCellValue(rawRow[colIdx])
          : '';
    });

    const dangerousField = Object.values(mappedValues).find((v) => hasSpreadsheetFormulaInjection(v));
    if (dangerousField) {
      rows.push({
        rowNum,
        mappedValues,
        normalizedRow: [],
        status: 'ERROR',
        reason: 'Terdeteksi karakter formula/instruksi terlarang pada sel.',
      });
      return;
    }

    if (type === 'PENGGUNA') {
      const campusId = mappedValues.campusId || '';
      const rawRole = mappedValues.role || '';
      const normalizedUser = normalizeImportedUserRoleAndDefaults(rawRole, campusId);
      const idType = (mappedValues.campusIdType || normalizedUser.defaultIdType).toUpperCase();
      const name = mappedValues.name || '';
      const hasEmailCol = typeof mapping.email === 'number' && mapping.email >= 0;
      const idSlug =
        campusId
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'akun';
      const email = hasEmailCol
        ? (mappedValues.email || '').toLowerCase()
        : `pending-${idSlug}@unikhams.ac.id`;
      const unit = mappedValues.unit || normalizedUser.defaultUnit;
      const role = normalizedUser.role;

      const check = validateDemoUserPayload({
        campusId,
        campusIdType: idType,
        name,
        email,
        unit,
        role,
      });

      if (!check.ok) {
        rows.push({
          rowNum,
          mappedValues,
          normalizedRow: [],
          status: 'ERROR',
          reason: check.error || 'Format data pengguna tidak valid.',
        });
        return;
      }

      const idKey = campusId.toLowerCase();
      if (
        existingCampusIdSet.has(idKey) ||
        fileSeenKeys.has(idKey) ||
        existingEmailSet.has(email) ||
        fileSeenEmails.has(email)
      ) {
        rows.push({
          rowNum,
          mappedValues,
          normalizedRow: [],
          status: 'DUPLIKAT',
          reason: `ID kampus (${campusId}) atau email (${email}) sudah terdaftar / duplikat di file.`,
        });
        return;
      }

      fileSeenKeys.add(idKey);
      fileSeenEmails.add(email);
      const normalized = [campusId, idType, name, email, unit, role];
      validRows.push(normalized);
      rows.push({
        rowNum,
        mappedValues,
        normalizedRow: normalized,
        status: 'VALID',
        reason: 'Siap diimpor berstatus Menunggu Aktivasi (tanpa password).',
      });
      return;
    }

    if (type === 'ASET') {
      const inventoryNo = (mappedValues.inventoryNo || '').slice(0, 40);
      const assetCode = (mappedValues.assetCode || '')
        .trim()
        .toUpperCase()
        .replace(/\s*\/\s*/g, '/')
        .replace(/\s+/g, '-')
        .slice(0, 60);
      const nupReg = (mappedValues.nupReg || '').slice(0, 60);
      const name = (mappedValues.name || '').slice(0, 150);
      const brandSpec = (mappedValues.brandSpec || '').slice(0, 150);
      const category = (mappedValues.category || 'Inventaris Umum').slice(0, 80);
      const location = (mappedValues.location || 'Belum Ditempatkan').slice(0, 150);
      const pic = (mappedValues.pic || '').slice(0, 120);
      const hasQtyCol = typeof mapping.totalQty === 'number' && mapping.totalQty >= 0;
      const totalQty = hasQtyCol ? Number(mappedValues.totalQty) : 1;
      const unit = (mappedValues.unit || 'Unit').slice(0, 30);
      const parsedUnitPrice = mappedValues.unitPrice ? parseRupiahNumber(mappedValues.unitPrice) : 0;
      const parsedTotalPrice = mappedValues.totalPrice
        ? parseRupiahNumber(mappedValues.totalPrice)
        : Number.isFinite(parsedUnitPrice) && Number.isInteger(totalQty)
          ? parsedUnitPrice * totalQty
          : 0;
      const condition = normalizeAssetCondition(mappedValues.condition);
      const acquisitionYear = mappedValues.acquisitionYear ? Number(mappedValues.acquisitionYear) : undefined;
      const fundingSource = (mappedValues.fundingSource || '').slice(0, 80);
      const qrLabelContent = (
        mappedValues.qrLabelContent || (assetCode && name ? buildAssetQrLabel(assetCode, name) : '')
      ).slice(0, 300);
      const description = (
        mappedValues.description ||
        (brandSpec ? `${name} (${brandSpec})` : 'Ditambahkan melalui impor master inventaris.')
      ).slice(0, 500);

      const check = validateAssetPayload({
        inventoryNo,
        assetCode,
        nupReg,
        name,
        brandSpec,
        category,
        location,
        pic,
        totalQty,
        unit,
        unitPrice: Number.isNaN(parsedUnitPrice) ? -1 : parsedUnitPrice,
        totalPrice: Number.isNaN(parsedTotalPrice) ? -1 : parsedTotalPrice,
        condition,
        acquisitionYear,
        fundingSource,
        description,
      });

      if (!check.ok) {
        rows.push({
          rowNum,
          mappedValues,
          normalizedRow: [],
          status: 'ERROR',
          reason: check.error || 'Format data aset tidak valid.',
        });
        return;
      }

      if (existingAssetCodeSet.has(assetCode) || fileSeenKeys.has(assetCode)) {
        rows.push({
          rowNum,
          mappedValues,
          normalizedRow: [],
          status: 'DUPLIKAT',
          reason: `Kode barang ${assetCode} sudah ada di master aset atau duplikat di file.`,
        });
        return;
      }

      fileSeenKeys.add(assetCode);
      const normalized = [
        assetCode,
        name,
        category,
        location,
        String(totalQty),
        condition,
        description,
        inventoryNo,
        nupReg,
        brandSpec,
        pic,
        unit,
        String(parsedUnitPrice),
        String(parsedTotalPrice),
        acquisitionYear ? String(acquisitionYear) : '',
        fundingSource,
        qrLabelContent,
      ];
      validRows.push(normalized);
      rows.push({
        rowNum,
        mappedValues,
        normalizedRow: normalized,
        status: 'VALID',
        reason: 'Data inventaris barang valid.',
      });
      return;
    }

    // RUANGAN
    const roomCode = (mappedValues.roomCode || '').toUpperCase();
    const name = mappedValues.name || '';
    const rawBuilding = (mappedValues.building || '').trim();
    const rawFloor = (mappedValues.floor || '').trim();
    let building = rawBuilding;
    if (rawFloor) {
      const floorLabel = /^(lt\.?|lantai)\s*/i.test(rawFloor) ? rawFloor : `Lt. ${rawFloor}`;
      building = rawBuilding ? `${rawBuilding} · ${floorLabel}` : floorLabel;
    }
    const capacity = Number(mappedValues.capacity);
    const operatingHours = mappedValues.operatingHours || '07:00 - 17:00';
    const facilitiesRaw = mappedValues.facilities || 'Proyektor; AC';

    const check = validateRoomPayload({
      roomCode,
      name,
      building,
      capacity,
      operatingHours,
    });

    if (!check.ok) {
      rows.push({
        rowNum,
        mappedValues,
        normalizedRow: [],
        status: 'ERROR',
        reason: check.error || 'Format data ruangan tidak valid.',
      });
      return;
    }

    if (existingRoomCodeSet.has(roomCode) || fileSeenKeys.has(roomCode)) {
      rows.push({
        rowNum,
        mappedValues,
        normalizedRow: [],
        status: 'DUPLIKAT',
        reason: `Kode ruang ${roomCode} sudah terdaftar atau duplikat di file.`,
      });
      return;
    }

    fileSeenKeys.add(roomCode);
    const normalized = [roomCode, name, building, String(capacity), operatingHours, facilitiesRaw];
    validRows.push(normalized);
    rows.push({
      rowNum,
      mappedValues,
      normalizedRow: normalized,
      status: 'VALID',
      reason: 'Data master ruangan valid.',
    });
  });

  const validCount = validRows.length;
  const duplicateCount = rows.filter((r) => r.status === 'DUPLIKAT').length;
  const errorCount = rows.filter((r) => r.status === 'ERROR').length;

  return {
    rows,
    validRows,
    validCount,
    duplicateCount,
    errorCount,
    ignoredSensitiveColumns,
  };
}

function escapeCsvCell(val: string): string {
  // Neutralize formula prefixes in exported CSV reports
  const safe = /^[=+\-@]/.test(val) ? `'${val}` : val;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildImportErrorReportCsv(rows: ImportPreviewRow[]): string {
  const failed = rows.filter((r) => r.status !== 'VALID');
  const header = ['Baris', 'Status', 'Alasan', 'Ringkasan Data'].join(',');
  const lines = failed.map((r) => {
    const summary = Object.values(r.mappedValues).filter(Boolean).join(' | ');
    return [
      String(r.rowNum),
      escapeCsvCell(r.status),
      escapeCsvCell(r.reason),
      escapeCsvCell(summary),
    ].join(',');
  });
  return [header, ...lines].join('\n');
}

export function buildImportedAssetsFromRows(validRows: string[][], stamp = Date.now()): Asset[] {
  return validRows.map((cols, idx) => {
    const qty = Math.max(1, Math.round(Number(cols[4]) || 1));
    const unitPrice = cols[12] ? Math.round(Number(cols[12])) : undefined;
    const totalPrice = cols[13] ? Math.round(Number(cols[13])) : undefined;
    const acquisitionYear = cols[14] ? Math.round(Number(cols[14])) : undefined;
    const cond = (['BAIK', 'RUSAK_RINGAN', 'PERLU_PERBAIKAN', 'RUSAK_BERAT'].includes(cols[5])
      ? cols[5]
      : 'BAIK') as AssetCondition;

    return {
      id: `ast_imp_${stamp}_${idx}`,
      inventoryNo: cols[7] ? cols[7].slice(0, 40) : undefined,
      assetCode: (cols[0] || '').slice(0, 60),
      nupReg: cols[8] ? cols[8].slice(0, 60) : undefined,
      name: (cols[1] || '').slice(0, 150),
      brandSpec: cols[9] ? cols[9].slice(0, 150) : undefined,
      category: (cols[2] || 'Inventaris Umum').slice(0, 80),
      location: (cols[3] || 'Belum Ditempatkan').slice(0, 150),
      pic: cols[10] ? cols[10].slice(0, 120) : undefined,
      totalQty: qty,
      availableQty: qty,
      unit: (cols[11] || 'Unit').slice(0, 30),
      unitPrice: typeof unitPrice === 'number' && Number.isFinite(unitPrice) ? unitPrice : undefined,
      totalPrice: typeof totalPrice === 'number' && Number.isFinite(totalPrice) ? totalPrice : undefined,
      condition: cond,
      acquisitionYear:
        typeof acquisitionYear === 'number' && Number.isFinite(acquisitionYear) ? acquisitionYear : undefined,
      fundingSource: cols[15] ? cols[15].slice(0, 80) : undefined,
      status: 'TERSEDIA',
      qrLabelContent: cols[16] ? cols[16].slice(0, 300) : undefined,
      description: (cols[6] || 'Ditambahkan melalui impor master inventaris.').slice(0, 500),
      history: [],
    };
  });
}

