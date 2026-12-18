import React, { useEffect, useMemo, useState } from 'react';
import readXlsxFile, { type Sheet } from 'read-excel-file/browser';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { Asset, CampusUser, DashboardRole, Room } from '../types/sarpras';
import {
  IMPORT_FIELDS_BY_TYPE,
  ImportType,
  autoDetectColumnMapping,
  buildImportErrorReportCsv,
  detectImportTypeFromHeaders,
  parseCsvMatrix,
  sanitizeCellValue,
  validateAndMapImportRows,
  validateImportFileMeta,
} from '../utils/importEngine';

export interface ImportServerVerificationPayload {
  type: ImportType;
  headers: string[];
  dataRows: string[][];
  mapping: Record<string, number>;
}

interface ImportDataViewProps {
  existingUsers: CampusUser[];
  existingAssets: Asset[];
  existingRooms: Room[];
  activeRole: DashboardRole;
  initialImportType?: ImportType;
  onNavigateToAssets?: () => void;
  onNavigateToRooms?: () => void;
  onNavigateToUsers?: () => void;
  onClose?: () => void;
  onCommitImport: (
    type: ImportType,
    validRows: string[][],
    verificationPayload?: ImportServerVerificationPayload
  ) => Promise<string> | string;
}

const SAMPLE_VALID_CSV: Record<ImportType, string> = {
  PENGGUNA: `NIM/NIDN/NIY,Nama,Dosen/mahasiswa/Pengelolah
2025103011,Bagus Setiawan,Mahasiswa
0615048802,Dr. Hendra Wijaya,Dosen
NIY-2024009,Siti Aminah,Pengelolah`,
  ASET: `No,ID,Kode Barang,NUP / Reg,Nama Barang,Merk / Spesifikasi,Kategori,Ruangan,PIC,Qty,Satuan,Harga Satuan (Rp),Total (Rp),Kondisi,Tahun,Sumber Dana,Isi QR Code (hasil scan),Gambar QR
1,1675,G.A/R.Aula/EL/26/002,REG-1738/2026,Kipas Angin Advan,Advan,Elektronik,Ruang Aula Rektorat,M. Fadil Fairudin,1,Unit,450.000,450.000,Baik,2026,Dana Kampus,"INVENTARIS SARPRAS
-----------------
Kode: G.A/R.Aula/EL/26/002
Nama: Kipas Angin Advan",Buka QR
2,1674,G.A/R.Aula/EL/26/001,REG-1737/2026,Air Cooler,Midea,Elektronik,Ruang Aula Rektorat,M. Fadil Fairudin,1,Unit,300.000,300.000,Baik,2026,Dana Kampus,"INVENTARIS SARPRAS
-----------------
Kode: G.A/R.Aula/EL/26/001
Nama: Air Cooler",Buka QR`,
  RUANGAN: `No.,Kode Ruangan,Nama Ruangan,Gedung,Lantai,Kapasitas,Fasilitas
1,RG-KUL-101,Ruang Kuliah Umum A101,Gedung Kuliah A,1,60,Proyektor; AC; Papan Tulis
2,RG-LAB-202,Laboratorium Bahasa Terpadu,Gedung Kuliah B,2,40,AC; Headset; Komputer`,
};

function downloadTextFile(filename: string, content: string, mime = 'text/csv;charset=utf-8;') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ImportDataView({
  existingUsers,
  existingAssets,
  existingRooms,
  activeRole,
  initialImportType,
  onNavigateToAssets,
  onNavigateToRooms,
  onNavigateToUsers,
  onClose,
  onCommitImport,
}: ImportDataViewProps) {
  const [importType, setImportType] = useState<ImportType>(initialImportType ?? 'PENGGUNA');
  const [rawText, setRawText] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [dataRows, setDataRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [workbookSheets, setWorkbookSheets] = useState<{ name: string; matrix: string[][] }[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [fileInfo, setFileInfo] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState<string | null>(null);
  const [lastCommittedType, setLastCommittedType] = useState<ImportType | null>(null);
  const [autoSwitchNotice, setAutoSwitchNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (initialImportType) {
      setImportType(initialImportType);
    }
  }, [initialImportType]);

  const canImport = activeRole === 'ADMIN_SARPRAS' || activeRole === 'SUPER_ADMIN';

  const loadMatrix = (type: ImportType, matrix: string[][], sourceLabel?: string) => {
    setCommitMessage(null);
    setLastCommittedType(null);
    setFileError(null);
    setAutoSwitchNotice(null);
    if (matrix.length <= 1) {
      setHeaders(matrix[0] ?? []);
      setDataRows([]);
      setMapping({});
      setFileInfo(sourceLabel ?? null);
      return;
    }
    const nextHeaders = matrix[0].map(sanitizeCellValue);
    const nextRows = matrix.slice(1).map((r) => r.map(sanitizeCellValue));

    let effectiveType = type;
    const detectedType = detectImportTypeFromHeaders(nextHeaders);
    if (detectedType && detectedType !== type) {
      const label =
        detectedType === 'ASET'
          ? 'Master Aset'
          : detectedType === 'RUANGAN'
            ? 'Booking Ruangan'
            : 'Pengguna';
      if (initialImportType) {
        setFileError(`Struktur kolom file ini terdeteksi sebagai data ${label}. Gunakan menu ${label} untuk mengimpornya.`);
        setHeaders([]);
        setDataRows([]);
        setMapping({});
        setFileInfo(sourceLabel ?? null);
        return;
      }
      effectiveType = detectedType;
      setImportType(detectedType);
      setAutoSwitchNotice(`Jenis impor otomatis disesuaikan ke "${label}" berdasarkan struktur kolom CSV/Excel Anda.`);
    }

    setHeaders(nextHeaders);
    setDataRows(nextRows);
    setMapping(autoDetectColumnMapping(effectiveType, nextHeaders));
    if (sourceLabel) setFileInfo(sourceLabel);
  };

  const handleLoadText = (type: ImportType, text: string, label?: string) => {
    setRawText(text);
    setWorkbookSheets([]);
    const matrix = parseCsvMatrix(text);
    loadMatrix(type, matrix, label);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setCommitMessage(null);
    setFileError(null);

    const metaCheck = validateImportFileMeta(file.name, file.size);
    if (!metaCheck.ok) {
      setFileError(metaCheck.error || 'File ditolak.');
      setHeaders([]);
      setDataRows([]);
      setWorkbookSheets([]);
      setFileInfo(null);
      return;
    }

    try {
      if (metaCheck.ext === '.xlsx') {
        const sheets: Sheet[] = await readXlsxFile(file);
        if (!sheets.length) {
          setFileError('Workbook Excel tidak memiliki sheet yang dapat dibaca.');
          return;
        }
        const normalizedSheets = sheets.map((s) => ({
          name: s.sheet || 'Sheet1',
          matrix: s.data
            .map((row) => row.map((cell) => sanitizeCellValue(cell)))
            .filter((row) => row.some((c) => c !== '')),
        }));
        const preferredIdx = Math.max(
          0,
          normalizedSheets.findIndex((s) => {
            const lower = s.name.toLowerCase();
            if (importType === 'ASET') return lower.includes('inventaris') || lower.includes('aset');
            if (importType === 'RUANGAN') return lower.includes('ruang');
            return lower.includes('pengguna') || lower.includes('user') || lower.includes('rekan');
          })
        );
        setWorkbookSheets(normalizedSheets);
        setActiveSheetIdx(preferredIdx);
        setRawText('');
        loadMatrix(
          importType,
          normalizedSheets[preferredIdx].matrix,
          `${file.name} (${(file.size / 1024).toFixed(1)} KB)`
        );
      } else {
        const text = await file.text();
        handleLoadText(
          importType,
          text,
          `${file.name} (${(file.size / 1024).toFixed(1)} KB)`
        );
      }
    } catch {
      setFileError('Gagal membaca file. Pastikan file Excel (.xlsx) atau CSV tidak rusak atau terenkripsi.');
    }
  };

  const validation = useMemo(() => {
    if (headers.length === 0 || dataRows.length === 0) {
      return null;
    }
    return validateAndMapImportRows(importType, headers, dataRows, mapping, {
      existingCampusIds: existingUsers.map((u) => u.campusId),
      existingEmails: existingUsers.map((u) => u.email),
      existingAssetCodes: existingAssets.map((a) => a.assetCode),
      existingRoomCodes: existingRooms.map((r) => r.roomCode),
    });
  }, [importType, headers, dataRows, mapping, existingUsers, existingAssets, existingRooms]);

  const handleCommit = async () => {
    if (!validation || validation.validCount === 0 || isSubmitting) return;
    setIsSubmitting(true);
    setFileError(null);
    try {
      const msg = await onCommitImport(importType, validation.validRows, {
        type: importType,
        headers,
        dataRows,
        mapping,
      });
      setLastCommittedType(importType);
      setCommitMessage(msg);
      setAutoSwitchNotice(null);
      setHeaders([]);
      setDataRows([]);
      setRawText('');
      setWorkbookSheets([]);
      setFileInfo(null);
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Gagal menyimpan hasil impor.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const fieldSpecs = IMPORT_FIELDS_BY_TYPE[importType];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-display font-bold text-amber-300">
            Impor Data Excel / CSV
          </h2>
          <p className="text-xs text-slate-300/75">
            Mendukung file Excel (.xlsx) dan CSV maksimal 2 MB dengan pemetaan kolom dan validasi otomatis sebelum disimpan.
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium btn-glass rounded-lg whitespace-nowrap self-start sm:self-auto"
          >
            Kembali
          </button>
        )}
      </div>

      {!canImport && (
        <div className="p-4 glass-panel rounded-lg text-sm text-slate-200">
          Hak impor data hanya tersedia untuk peran <strong className="text-amber-300">Admin SARPRAS</strong> dan <strong className="text-amber-300">Super Admin</strong>.
        </div>
      )}

      {fileError && (
        <div className="p-4 bg-rose-500/15 border border-rose-400/35 rounded-lg text-sm text-rose-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{fileError}</span>
          </div>
          <button type="button" onClick={() => setFileError(null)} className="text-xs underline">
            Tutup
          </button>
        </div>
      )}

      {autoSwitchNotice && (
        <div className="p-3.5 bg-amber-500/12 border border-amber-400/35 rounded-lg text-xs text-amber-200 flex items-center justify-between gap-3">
          <span>{autoSwitchNotice}</span>
          <button type="button" onClick={() => setAutoSwitchNotice(null)} className="underline">
            Tutup
          </button>
        </div>
      )}

      {commitMessage && (
        <div className="p-4 bg-emerald-500/15 border border-emerald-400/35 rounded-lg text-sm text-emerald-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{commitMessage}</span>
          </div>
          {lastCommittedType === 'ASET' && onNavigateToAssets && (
            <button
              type="button"
              onClick={onNavigateToAssets}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold btn-gold rounded-md whitespace-nowrap"
            >
              Lihat di Master Aset
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          {lastCommittedType === 'RUANGAN' && onNavigateToRooms && (
            <button
              type="button"
              onClick={onNavigateToRooms}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold btn-gold rounded-md whitespace-nowrap"
            >
              Lihat di Booking Ruangan
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          {lastCommittedType === 'PENGGUNA' && onNavigateToUsers && (
            <button
              type="button"
              onClick={onNavigateToUsers}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold btn-gold rounded-md whitespace-nowrap"
            >
              Lihat di Pengguna
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      <div className="glass-panel-gold rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          {initialImportType ? (
            <div className="text-xs font-semibold text-amber-300">
              {initialImportType === 'ASET'
                ? 'Impor Master Aset Kampus'
                : initialImportType === 'RUANGAN'
                  ? 'Impor Master Ruangan Kampus'
                  : 'Impor Akun Pengguna Kampus'}
            </div>
          ) : (
            <div className="flex items-center gap-1 p-1 bg-black/30 border border-emerald-500/15 rounded-lg">
              {(
                [
                  { key: 'PENGGUNA', label: 'Impor Pengguna' },
                  { key: 'ASET', label: 'Impor Aset' },
                  { key: 'RUANGAN', label: 'Impor Ruangan' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setImportType(tab.key);
                    setHeaders([]);
                    setDataRows([]);
                    setRawText('');
                    setWorkbookSheets([]);
                    setFileInfo(null);
                    setFileError(null);
                    setCommitMessage(null);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap ${
                    importType === tab.key
                      ? 'glass-nav-active text-amber-200'
                      : 'text-slate-300/80 hover:text-emerald-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  `template_impor_${importType.toLowerCase()}.csv`,
                  SAMPLE_VALID_CSV[importType]
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium btn-glass rounded-md"
            >
              <Download className="w-3.5 h-3.5" />
              Unduh Template CSV
            </button>
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold btn-gold rounded-md cursor-pointer whitespace-nowrap">
              <Upload className="w-3.5 h-3.5" />
              Pilih File Excel / CSV
              <input
                type="file"
                accept=".xlsx,.csv,.txt"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {fileInfo && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 glass-row rounded-lg text-xs">
            <span className="font-medium text-slate-200">
              Sumber aktif: <span className="font-mono text-amber-300">{fileInfo}</span> ·{' '}
              <span className="tabular-nums text-emerald-300">{dataRows.length}</span> baris data terbaca
            </span>
            {workbookSheets.length > 1 && (
              <div className="flex items-center gap-2">
                <label htmlFor="sheet-select" className="text-slate-300">
                  Pilih Sheet:
                </label>
                <select
                  id="sheet-select"
                  value={activeSheetIdx}
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    setActiveSheetIdx(idx);
                    loadMatrix(importType, workbookSheets[idx].matrix);
                  }}
                  className="h-7 px-2 glass-input rounded-md text-xs"
                >
                  {workbookSheets.map((s, idx) => (
                    <option key={s.name} value={idx}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-200 mb-1.5">
            Pratinjau / Edit Teks CSV (opsional — atau unggah langsung file .xlsx / .csv di atas)
          </label>
          <textarea
            rows={4}
            value={rawText}
            onChange={(e) => handleLoadText(importType, e.target.value, 'Input Teks CSV')}
            placeholder="Tempel isi CSV di sini atau unggah file Excel (.xlsx) / CSV..."
            className="w-full p-3 glass-input rounded-lg font-mono text-xs"
          />
        </div>

        {/* Column Mapping Panel */}
        {headers.length > 0 && (
          <div className="pt-4 border-t border-emerald-500/15 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-display font-semibold text-amber-300">
                Pemetaan Kolom Sumber ke Skema SARPRAS
              </h3>
              <span className="text-xs text-slate-400">
                Terdeteksi {headers.length} kolom dari baris header
              </span>
            </div>

            {validation && validation.ignoredSensitiveColumns.length > 0 && (
              <div className="p-3 bg-amber-500/12 border border-amber-400/35 rounded-lg text-xs text-amber-200 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>
                  Kolom sensitif ({validation.ignoredSensitiveColumns.join(', ')}) terdeteksi dan{' '}
                  <strong>diabaikan otomatis</strong>. Sistem tidak pernah membuat atau menyimpan password dari Excel.
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {fieldSpecs.map((spec) => (
                <div key={spec.key} className="p-3 glass-row rounded-lg">
                  <label className="block text-xs font-medium text-slate-200 mb-1">
                    {spec.label}{' '}
                    <span className="text-slate-400">
                      ({spec.required ? 'Wajib' : 'Opsional'})
                    </span>
                  </label>
                  <select
                    value={mapping[spec.key] ?? -1}
                    onChange={(e) =>
                      setMapping((prev) => ({
                        ...prev,
                        [spec.key]: Number(e.target.value),
                      }))
                    }
                    className="w-full h-8 px-2.5 text-xs glass-input rounded-md"
                  >
                    <option value={-1}>— Tidak Dipetakan —</option>
                    {headers.map((h, idx) => (
                      <option key={`${h}-${idx}`} value={idx}>
                        Kolom #{idx + 1}: {h || '(Kosong)'}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Validation Preview & Actions */}
        {validation && (
          <div className="space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-4 border-t border-emerald-500/15">
              <div className="text-xs text-slate-200 flex flex-wrap items-center gap-3">
                <span className="font-semibold">Hasil Validasi Preview:</span>
                <span className="text-emerald-300 font-medium tabular-nums">
                  {validation.validCount} baris valid
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-amber-300 font-medium tabular-nums">
                  {validation.duplicateCount} duplikat
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-rose-300 font-medium tabular-nums">
                  {validation.errorCount} error format
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {validation.duplicateCount + validation.errorCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      downloadTextFile(
                        `laporan_baris_gagal_${importType.toLowerCase()}.csv`,
                        buildImportErrorReportCsv(validation.rows)
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-rose-400/35 text-rose-200 bg-rose-500/12 rounded-lg hover:bg-rose-500/20 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Unduh Laporan Baris Gagal ({validation.duplicateCount + validation.errorCount})
                  </button>
                )}

                {canImport && validation.validCount > 0 && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={handleCommit}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold btn-gold rounded-lg disabled:opacity-60 whitespace-nowrap"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    {isSubmitting
                      ? 'Memvalidasi & Menyimpan...'
                      : `Simpan ${validation.validCount} Baris Valid Saja`}
                  </button>
                )}
              </div>
            </div>

            <div className="border border-emerald-500/15 rounded-lg overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-emerald-950/60 border-b border-emerald-500/15 text-emerald-200/80">
                  <tr>
                    <th className="px-4 py-2.5">Baris</th>
                    <th className="px-4 py-2.5">Ringkasan Data Terpetakan</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Keterangan Validasi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-500/12">
                  {(() => {
                    const failedFirst = [
                      ...validation.rows.filter((r) => r.status !== 'VALID'),
                      ...validation.rows.filter((r) => r.status === 'VALID'),
                    ];
                    const visibleRows = failedFirst.slice(0, 200);
                    return visibleRows.map((row) => {
                      const summaryText = Object.values(row.mappedValues).filter(Boolean).join(' · ');
                      return (
                        <tr key={row.rowNum} className={row.status === 'VALID' ? '' : 'bg-rose-500/10'}>
                          <td className="px-4 py-2.5 font-mono tabular-nums text-slate-400">
                            #{row.rowNum}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-200">
                            {summaryText || '—'}
                          </td>
                          <td className="px-4 py-2.5 font-medium whitespace-nowrap">
                            {row.status === 'VALID' ? (
                              <span className="text-emerald-300">Valid</span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-rose-300">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                {row.status}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-slate-300">{row.reason}</td>
                        </tr>
                      );
                    });
                  })()}
                </tbody>
              </table>
              {validation.rows.length > 200 && (
                <div className="px-4 py-2.5 bg-emerald-950/50 border-t border-emerald-500/15 text-xs text-slate-400">
                  Menampilkan 200 baris teratas (baris bermasalah diprioritaskan) dari total{' '}
                  <span className="font-mono tabular-nums font-medium text-amber-300">
                    {validation.rows.length}
                  </span>{' '}
                  baris. Seluruh baris valid tetap akan disimpan secara bertahap saat dikonfirmasi.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
