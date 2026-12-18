import { jsPDF } from 'jspdf';
import { BorrowRequest, ProcurementRequest, RoomBooking } from '../types/sarpras';
import { computeQrMatrix } from './borrowTransactionEngine';
import { formatRupiah } from './procurementEngine';
import { CAMPUS_IDENTITY } from '../config/campusIdentity';
import { generateRealQrDataUrl } from './realQrEngine';

export function downloadOfficialBorrowPdf(req: BorrowRequest): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 18;
  const contentWidth = pageWidth - margin * 2;
  let y = 18;

  // Kop Surat Resmi
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(CAMPUS_IDENTITY.upperName, pageWidth / 2, y, { align: 'center' });
  y += 5.5;
  doc.setFontSize(13);
  doc.text(CAMPUS_IDENTITY.unitUpperName, pageWidth / 2, y, { align: 'center' });
  y += 5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `${CAMPUS_IDENTITY.address} · Layanan Terpadu AI Assistant SARPRAS`,
    pageWidth / 2,
    y,
    { align: 'center' }
  );
  y += 4;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.7);
  doc.line(margin, y, pageWidth - margin, y);
  doc.setLineWidth(0.25);
  doc.line(margin, y + 1.1, pageWidth - margin, y + 1.1);
  y += 10;

  // Judul Surat
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('SURAT PERSETUJUAN PEMINJAMAN ASET KAMPUS', pageWidth / 2, y, { align: 'center' });
  y += 5.5;
  doc.setFont('courier', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Nomor Surat: ${req.letterNo || '-'}   |   Ref: ${req.requestNo}`, pageWidth / 2, y, {
    align: 'center',
  });
  y += 10;

  // Identitas Pemohon & Jadwal
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59);
  doc.text(
    `Dengan ini Bagian Sarana dan Prasarana ${CAMPUS_IDENTITY.name} memberikan persetujuan peminjaman barang kepada:`,
    margin,
    y
  );
  y += 7;

  const infoRows: [string, string][] = [
    ['Nama Pemohon', req.requesterName],
    [`Nomor Identitas (${req.requesterIdType})`, req.requesterCampusId],
    ['Unit / Prodi / Ormawa', req.requesterUnit],
    ['Keperluan / Kegiatan', req.purpose],
    ['Lokasi Penggunaan', req.usageLocation],
    ['Waktu Mulai Pinjam', req.startAt],
    ['Batas Waktu Kembali', req.dueAt],
  ];

  infoRows.forEach(([label, val]) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(label, margin, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const wrapped = doc.splitTextToSize(`: ${val}`, contentWidth - 48);
    doc.text(wrapped, margin + 48, y);
    y += Math.max(5.5, wrapped.length * 4.5 + 1);
  });
  y += 4;

  // Tabel Barang
  doc.setFillColor(241, 245, 249);
  doc.rect(margin, y, contentWidth, 8, 'F');
  doc.setDrawColor(203, 213, 225);
  doc.rect(margin, y, contentWidth, 8);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('No', margin + 3, y + 5.5);
  doc.text('Kode Barang', margin + 15, y + 5.5);
  doc.text('Nama Barang', margin + 62, y + 5.5);
  doc.text('Jumlah', pageWidth - margin - 4, y + 5.5, { align: 'right' });
  y += 8;

  req.items.forEach((item, idx) => {
    doc.setDrawColor(226, 232, 240);
    doc.rect(margin, y, contentWidth, 8);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(String(idx + 1), margin + 3, y + 5.5);
    doc.setFont('courier', 'normal');
    doc.text(item.assetCode.slice(0, 24), margin + 15, y + 5.5);
    doc.setFont('helvetica', 'normal');
    doc.text(item.assetName.slice(0, 48), margin + 62, y + 5.5);
    doc.setFont('courier', 'bold');
    doc.text(`${item.qty} unit`, pageWidth - margin - 4, y + 5.5, { align: 'right' });
    y += 8;
  });
  y += 8;

  // Kotak Tiket QR Resmi (Non-PII Token)
  if (req.qrTicket) {
    const boxY = y;
    const boxHeight = 46;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(margin, boxY, contentWidth, boxHeight, 2, 2, 'FD');

    const matrix = computeQrMatrix(req.qrTicket.tokenPreview);
    const qrSizeMm = 34;
    const cellSize = qrSizeMm / matrix.length;
    const qrX = margin + 5;
    const qrY = boxY + 6;
    doc.setFillColor(255, 255, 255);
    doc.rect(qrX - 1.5, qrY - 1.5, qrSizeMm + 3, qrSizeMm + 3, 'F');
    doc.setFillColor(15, 23, 42);
    matrix.forEach((row, r) => {
      row.forEach((filled, c) => {
        if (filled) {
          doc.rect(qrX + c * cellSize, qrY + r * cellSize, cellSize, cellSize, 'F');
        }
      });
    });

    const textX = qrX + qrSizeMm + 8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text('TIKET VERIFIKASI SERAH TERIMA PETUGAS', textX, boxY + 10);

    doc.setFont('courier', 'bold');
    doc.setFontSize(9.5);
    doc.text(`ID Tiket : ${req.qrTicket.ticketId}`, textX, boxY + 16.5);
    doc.text(`Token QR : ${req.qrTicket.tokenPreview}`, textX, boxY + 22);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    const statusStr = req.qrTicket.revokedAt
      ? `DICABUT (${req.qrTicket.revokedAt})`
      : req.qrTicket.usedAt
        ? `SUDAH DIPAKAI (${req.qrTicket.usedAt})`
        : `Berlaku s.d. ${req.qrTicket.expiresAt}`;
    doc.text(`Status Tiket: ${statusStr}`, textX, boxY + 28);

    const securityNote = doc.splitTextToSize(
      'Catatan: QR Code menggunakan token digital terenkripsi (tanpa data pribadi) sebagai Tiket Resmi Verifikasi Serah Terima SARPRAS Universitas Islam KH Achmad Muzakki Syah.',
      contentWidth - qrSizeMm - 18
    );
    doc.text(securityNote, textX, boxY + 34);
    y = boxY + boxHeight + 10;
  }

  // Catatan Keputusan & Tanda Tangan
  if (req.decisionReason) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Catatan Persetujuan Admin:', margin, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const noteLines = doc.splitTextToSize(req.decisionReason, contentWidth);
    doc.text(noteLines, margin, y);
    y += noteLines.length * 4.5 + 8;
  }

  if (req.transaction) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Rekam Serah Terima & Pengembalian:', margin, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    if (req.transaction.handoverAt) {
      doc.text(
        `- Serah terima: ${req.transaction.handoverAt} oleh ${req.transaction.handoverBy} (${req.transaction.conditionBefore})`,
        margin,
        y
      );
      y += 5;
    }
    if (req.transaction.returnAt) {
      doc.text(
        `- Pengembalian: ${req.transaction.returnAt} oleh ${req.transaction.returnBy} (${req.transaction.conditionAfter})`,
        margin,
        y
      );
      y += 5;
    }
    y += 5;
  }

  const signX = pageWidth - margin - 68;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `${CAMPUS_IDENTITY.city}, ${req.decisionAt ? req.decisionAt.slice(0, 10) : new Date().toISOString().slice(0, 10)}`,
    signX,
    y
  );
  doc.text('Disetujui oleh,', signX, y + 5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(req.decisionBy || CAMPUS_IDENTITY.sarprasHeadName, signX, y + 22);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`${CAMPUS_IDENTITY.sarprasHeadTitle}: ${CAMPUS_IDENTITY.sarprasHeadName}`, signX, y + 27);
  doc.text(CAMPUS_IDENTITY.name, signX, y + 31.5);

  const safeFilename = (req.letterNo || req.requestNo).replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`Surat_Peminjaman_${safeFilename}.pdf`);
}

export function downloadOperationalReportPdf(params: {
  title: string;
  periodLabel: string;
  unitLabel: string;
  generatedBy: string;
  metrics: { label: string; value: string | number }[];
  columns: string[];
  rows: (string | number)[][];
}): void {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 15;
  const contentWidth = pageWidth - margin * 2;
  let y = 16;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(CAMPUS_IDENTITY.upperName, margin, y);
  y += 5;
  doc.setFontSize(10);
  doc.text(`LAPORAN OPERASIONAL SARPRAS — ${params.title.toUpperCase()}`, margin, y);
  y += 4.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `${CAMPUS_IDENTITY.address}   |   ${CAMPUS_IDENTITY.sarprasHeadTitle}: ${CAMPUS_IDENTITY.sarprasHeadName}   |   Periode: ${params.periodLabel}   |   Unit: ${params.unitLabel}   |   Dicetak: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} oleh ${params.generatedBy}`,
    margin,
    y
  );
  y += 3.5;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(margin, y, pageWidth - margin, y);
  y += 6;

  // Metrics summary strip
  const boxCount = Math.max(1, params.metrics.length);
  const boxW = contentWidth / boxCount;
  params.metrics.forEach((m, idx) => {
    const x = margin + idx * boxW;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.rect(x, y, boxW - 2, 13, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(m.label.slice(0, 32), x + 3, y + 4.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(String(m.value), x + 3, y + 10.5);
  });
  y += 18;

  // Table header
  const colW = contentWidth / Math.max(1, params.columns.length);
  const drawTableHeader = () => {
    doc.setFillColor(15, 23, 42);
    doc.rect(margin, y, contentWidth, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    params.columns.forEach((col, cIdx) => {
      doc.text(String(col).slice(0, 22), margin + cIdx * colW + 2, y + 5);
    });
    y += 7.5;
  };

  drawTableHeader();

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);

  params.rows.slice(0, 120).forEach((row, rIdx) => {
    if (y > pageHeight - 16) {
      doc.addPage();
      y = 16;
      drawTableHeader();
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
    }
    if (rIdx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, contentWidth, 6.8, 'F');
    }
    doc.setDrawColor(226, 232, 240);
    doc.rect(margin, y, contentWidth, 6.8);
    doc.setTextColor(15, 23, 42);
    row.forEach((cell, cIdx) => {
      doc.text(String(cell ?? '-').slice(0, 26), margin + cIdx * colW + 2, y + 4.6);
    });
    y += 6.8;
  });

  const safeSlug = params.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  doc.save(`Laporan_SARPRAS_${safeSlug}_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function downloadProcurementApprovalPdf(req: ProcurementRequest): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 16;
  const contentWidth = pageWidth - margin * 2;
  let y = 16;

  // Kop Surat Resmi
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(CAMPUS_IDENTITY.upperName, pageWidth / 2, y, { align: 'center' });
  y += 5;
  doc.setFontSize(13);
  doc.text(CAMPUS_IDENTITY.unitUpperName, pageWidth / 2, y, { align: 'center' });
  y += 4.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `${CAMPUS_IDENTITY.address} · Pengajuan Pengadaan Sarana & Prasarana`,
    pageWidth / 2,
    y,
    { align: 'center' }
  );
  y += 3.5;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.7);
  doc.line(margin, y, pageWidth - margin, y);
  doc.setLineWidth(0.25);
  doc.line(margin, y + 1.1, pageWidth - margin, y + 1.1);
  y += 9;

  // Judul Dokumen
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text('LEMBAR USULAN & PERSETUJUAN PENGADAAN BARANG BARU', pageWidth / 2, y, {
    align: 'center',
  });
  y += 5;
  doc.setFont('courier', 'normal');
  doc.setFontSize(9);
  doc.text(
    `No. Surat: ${req.proposalLetterNo || '-'}   |   Ref: ${req.procurementNo}`,
    pageWidth / 2,
    y,
    { align: 'center' }
  );
  y += 8;

  // Informasi Pengajuan
  const statusTextMap: Record<ProcurementRequest['status'], string> = {
    PENDING_REVIEW: 'Menunggu ACC Pimpinan',
    APPROVED: 'Disetujui (ACC Pimpinan)',
    REJECTED: 'Ditolak / Perlu Revisi',
    COMPLETED: 'Terealisasi & Masuk Inventaris',
  };

  const infoRows: [string, string][] = [
    ['Unit / Prodi Pengusul', req.requesterUnit],
    ['Penanggung Jawab Usulan', req.requesterName],
    ['Tanggal Pengajuan', req.createdAt],
    ['Tahun Anggaran & Sumber', `TA ${req.fiscalYear} · ${req.fundingSource}`],
    ['Tingkat Urgensi', req.urgency],
    ['Status Dokumen', statusTextMap[req.status]],
  ];

  infoRows.forEach(([label, val]) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(71, 85, 105);
    doc.text(label, margin, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const wrapped = doc.splitTextToSize(`: ${val}`, contentWidth - 46);
    doc.text(wrapped, margin + 46, y);
    y += Math.max(5, wrapped.length * 4.3 + 0.8);
  });

  y += 2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(71, 85, 105);
  doc.text('Justifikasi / Latar Belakang Kebutuhan:', margin, y);
  y += 4.5;
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(15, 23, 42);
  const justLines = doc.splitTextToSize(req.justification, contentWidth);
  doc.text(justLines, margin, y);
  y += justLines.length * 4.3 + 5;

  // Tabel Rincian Barang & RAB
  const drawTableHeader = () => {
    doc.setFillColor(15, 23, 42);
    doc.rect(margin, y, contentWidth, 8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    doc.text('No', margin + 2.5, y + 5.3);
    doc.text('Nama Barang & Spesifikasi', margin + 10, y + 5.3);
    doc.text('Qty', margin + 96, y + 5.3, { align: 'right' });
    doc.text('Harga Satuan', margin + 127, y + 5.3, { align: 'right' });
    doc.text('Subtotal (Rp)', margin + 157, y + 5.3, { align: 'right' });
    doc.text('Lokasi', margin + 160, y + 5.3);
    y += 8;
  };

  drawTableHeader();

  req.items.forEach((item, idx) => {
    const titleStr = `${item.itemName} (${item.brandSpec || '-'})`;
    const nameLines = doc.splitTextToSize(titleStr, 72).slice(0, 2);
    const rowH = Math.max(8, nameLines.length * 4 + 3.5);

    if (y + rowH > pageHeight - 68) {
      doc.addPage();
      y = 18;
      drawTableHeader();
    }

    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, contentWidth, rowH, 'F');
    }
    doc.setDrawColor(203, 213, 225);
    doc.rect(margin, y, contentWidth, rowH);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(String(idx + 1), margin + 2.5, y + 5);
    doc.text(nameLines, margin + 10, y + 4.8);
    doc.setFont('courier', 'normal');
    doc.text(`${item.qty} ${item.unit}`, margin + 96, y + 5, { align: 'right' });
    doc.text(formatRupiah(item.estimatedUnitPrice), margin + 127, y + 5, { align: 'right' });
    doc.setFont('courier', 'bold');
    doc.text(formatRupiah(item.subtotal), margin + 157, y + 5, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.text(item.targetLocation.slice(0, 14), margin + 160, y + 5);
    y += rowH;
  });

  // Grand Total Bar
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(148, 163, 184);
  doc.rect(margin, y, contentWidth, 9, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('TOTAL ESTIMASI ANGGARAN PENGADAAN', margin + 4, y + 6);
  doc.setFont('courier', 'bold');
  doc.text(formatRupiah(req.totalEstimatedCost), margin + 157, y + 6, { align: 'right' });
  y += 14;

  // Pastikan blok tanda tangan ACC Pimpinan muat di halaman ini
  if (y > pageHeight - 65) {
    doc.addPage();
    y = 20;
  }

  // Kotak Disposisi / ACC Pimpinan
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(148, 163, 184);
  doc.roundedRect(margin, y, contentWidth, 24, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('LEMBAR DISPOSISI / PERSETUJUAN PIMPINAN:', margin + 4, y + 5.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const checkApproved = req.status === 'APPROVED' || req.status === 'COMPLETED' ? '[X]' : '[  ]';
  const checkRejected = req.status === 'REJECTED' ? '[X]' : '[  ]';
  doc.text(
    `${checkApproved} DISETUJUI (ACC)      [  ] DISETUJUI DENGAN REVISI      ${checkRejected} DITUNDA / DITOLAK`,
    margin + 4,
    y + 11.5
  );

  const dispNote = req.decisionNotes
    ? `Catatan Pimpinan (${req.decisionBy || 'Pimpinan'}): ${req.decisionNotes}`
    : 'Catatan Disposisi: ..........................................................................................................................';
  const dispLines = doc.splitTextToSize(dispNote, contentWidth - 8).slice(0, 2);
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text(dispLines, margin + 4, y + 17);
  y += 31;

  // Kolom Tanda Tangan Kiri (Kepala SARPRAS) & Kanan (Pimpinan Kampus)
  const colRightX = pageWidth / 2 + 12;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(71, 85, 105);
  doc.text(`Diajukan / Diketahui (${CAMPUS_IDENTITY.sarprasHeadTitle}),`, margin, y);
  doc.text(
    `${CAMPUS_IDENTITY.city}, ${req.decisionAt ? req.decisionAt.slice(0, 10) : '.................... 2026'}`,
    colRightX,
    y
  );
  doc.text('Menyetujui (ACC Pimpinan),', colRightX, y + 4.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(CAMPUS_IDENTITY.sarprasHeadName, margin, y + 23);
  doc.text(req.decisionBy || 'Rektor / Wakil Rektor II', colRightX, y + 23);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(`Pengusul: ${req.requesterName} (${req.requesterUnit})`, margin, y + 27.5);
  doc.text(CAMPUS_IDENTITY.name, colRightX, y + 27.5);

  const safeFilename = (req.proposalLetterNo || req.procurementNo).replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`Usulan_Pengadaan_${safeFilename}.pdf`);
}



export function downloadAllBorrowLettersAndQrsPdf(requests: BorrowRequest[]): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 18;
  const contentWidth = pageWidth - margin * 2;

  const validRequests = requests.filter((r) => r.qrTicket);
  const targetRequests = validRequests.length > 0 ? validRequests : requests;
  if (targetRequests.length === 0) return;

  targetRequests.forEach((req, reqIndex) => {
    if (reqIndex > 0) {
      doc.addPage();
    }
    let y = 18;

    // Kop Surat Resmi
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(CAMPUS_IDENTITY.upperName, pageWidth / 2, y, { align: 'center' });
    y += 5.5;
    doc.setFontSize(13);
    doc.text(CAMPUS_IDENTITY.unitUpperName, pageWidth / 2, y, { align: 'center' });
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `${CAMPUS_IDENTITY.address} · Layanan Terpadu AI Assistant SARPRAS`,
      pageWidth / 2,
      y,
      { align: 'center' }
    );
    y += 4;
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.7);
    doc.line(margin, y, pageWidth - margin, y);
    doc.setLineWidth(0.25);
    doc.line(margin, y + 1.1, pageWidth - margin, y + 1.1);
    y += 10;

    // Judul Surat
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text('SURAT PERSETUJUAN PEMINJAMAN ASET KAMPUS', pageWidth / 2, y, { align: 'center' });
    y += 5.5;
    doc.setFont('courier', 'normal');
    doc.setFontSize(9.5);
    doc.text(`Nomor Surat: ${req.letterNo || '-'}   |   Ref: ${req.requestNo}`, pageWidth / 2, y, {
      align: 'center',
    });
    y += 10;

    // Identitas Pemohon & Jadwal
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(30, 41, 59);
    doc.text(
      `Dengan ini Bagian Sarana dan Prasarana ${CAMPUS_IDENTITY.name} memberikan persetujuan peminjaman barang kepada:`,
      margin,
      y
    );
    y += 7;

    const infoRows: [string, string][] = [
      ['Nama Pemohon', req.requesterName],
      [`Nomor Identitas (${req.requesterIdType})`, req.requesterCampusId],
      ['Unit / Prodi / Ormawa', req.requesterUnit],
      ['Keperluan / Kegiatan', req.purpose],
      ['Lokasi Penggunaan', req.usageLocation],
      ['Waktu Mulai Pinjam', req.startAt],
      ['Batas Waktu Kembali', req.dueAt],
    ];

    infoRows.forEach(([label, val]) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(71, 85, 105);
      doc.text(label, margin, y);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(15, 23, 42);
      const wrapped = doc.splitTextToSize(`: ${val}`, contentWidth - 48);
      doc.text(wrapped, margin + 48, y);
      y += Math.max(5.5, wrapped.length * 4.5 + 1);
    });
    y += 4;

    // Tabel Barang
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y, contentWidth, 8, 'F');
    doc.setDrawColor(203, 213, 225);
    doc.rect(margin, y, contentWidth, 8);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text('No', margin + 3, y + 5.5);
    doc.text('Kode Barang', margin + 15, y + 5.5);
    doc.text('Nama Barang', margin + 62, y + 5.5);
    doc.text('Jumlah', pageWidth - margin - 4, y + 5.5, { align: 'right' });
    y += 8;

    req.items.forEach((item, idx) => {
      doc.setDrawColor(226, 232, 240);
      doc.rect(margin, y, contentWidth, 8);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.text(String(idx + 1), margin + 3, y + 5.5);
      doc.setFont('courier', 'normal');
      doc.text(item.assetCode.slice(0, 24), margin + 15, y + 5.5);
      doc.setFont('helvetica', 'normal');
      doc.text(item.assetName.slice(0, 48), margin + 62, y + 5.5);
      doc.setFont('courier', 'bold');
      doc.text(`${item.qty} unit`, pageWidth - margin - 4, y + 5.5, { align: 'right' });
      y += 8;
    });
    y += 8;

    // Kotak Tiket QR Resmi (Non-PII Token)
    if (req.qrTicket) {
      const boxY = y;
      const boxHeight = 46;
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.roundedRect(margin, boxY, contentWidth, boxHeight, 2, 2, 'FD');

      const matrix = computeQrMatrix(req.qrTicket.tokenPreview);
      const qrSizeMm = 34;
      const cellSize = qrSizeMm / matrix.length;
      const qrX = margin + 5;
      const qrY = boxY + 6;
      doc.setFillColor(255, 255, 255);
      doc.rect(qrX - 1.5, qrY - 1.5, qrSizeMm + 3, qrSizeMm + 3, 'F');
      doc.setFillColor(15, 23, 42);
      matrix.forEach((row, r) => {
        row.forEach((filled, c) => {
          if (filled) {
            doc.rect(qrX + c * cellSize, qrY + r * cellSize, cellSize, cellSize, 'F');
          }
        });
      });

      const textX = qrX + qrSizeMm + 8;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text('TIKET VERIFIKASI SERAH TERIMA PETUGAS', textX, boxY + 10);

      doc.setFont('courier', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(30, 41, 59);
      doc.text(req.qrTicket.tokenPreview, textX, boxY + 17);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(71, 85, 105);
      doc.text(`Masa Berlaku: ${req.qrTicket.expiresAt}`, textX, boxY + 23);

      const statusStr = req.qrTicket.revokedAt
        ? `DICABUT (${req.qrTicket.revokedAt})`
        : req.qrTicket.usedAt
          ? `SUDAH DIPAKAI (${req.qrTicket.usedAt})`
          : `Berlaku s.d. ${req.qrTicket.expiresAt}`;
      doc.text(`Status Tiket: ${statusStr}`, textX, boxY + 28);

      const securityNote = doc.splitTextToSize(
        'Catatan: QR Code menggunakan token digital terenkripsi (tanpa data pribadi) sebagai Tiket Resmi Verifikasi Serah Terima SARPRAS Universitas Islam KH Achmad Muzakki Syah.',
        contentWidth - qrSizeMm - 18
      );
      doc.text(securityNote, textX, boxY + 34);
    }
  });

  doc.save(`Semua_Surat_Peminjaman_dan_Tiket_QR_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function downloadOfficialRoomBookingPdf(booking: RoomBooking): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 18;
  const contentWidth = pageWidth - margin * 2;
  let y = 18;

  // Kop Surat Resmi
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(CAMPUS_IDENTITY.upperName, pageWidth / 2, y, { align: 'center' });
  y += 5.5;
  doc.setFontSize(13);
  doc.text(CAMPUS_IDENTITY.unitUpperName, pageWidth / 2, y, { align: 'center' });
  y += 5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `${CAMPUS_IDENTITY.address} · Layanan Terpadu AI Assistant SARPRAS`,
    pageWidth / 2,
    y,
    { align: 'center' }
  );
  y += 4;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.7);
  doc.line(margin, y, pageWidth - margin, y);
  doc.setLineWidth(0.25);
  doc.line(margin, y + 1.1, pageWidth - margin, y + 1.1);
  y += 10;

  // Judul Surat
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('SURAT PERSETUJUAN PEMAKAIAN / BOOKING RUANGAN KAMPUS', pageWidth / 2, y, { align: 'center' });
  y += 5.5;
  doc.setFont('courier', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Nomor Booking: ${booking.bookingNo}   |   Ref: ${booking.id}`, pageWidth / 2, y, {
    align: 'center',
  });
  y += 10;

  // Identitas Pemohon & Jadwal
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59);
  doc.text(
    `Dengan ini Bagian Sarana dan Prasarana ${CAMPUS_IDENTITY.name} memberikan persetujuan izin penggunaan ruangan kepada:`,
    margin,
    y
  );
  y += 7;

  const infoRows: [string, string][] = [
    ['Nama Penanggung Jawab', booking.requesterName],
    ['Unit / Ormawa / Prodi', booking.requesterUnit],
    ['Ruangan Yang Disetujui', booking.roomName],
    ['Tanggal Pelaksanaan', booking.date],
    ['Waktu Pemakaian', `${booking.startTime} s.d. ${booking.endTime} WIB`],
    ['Keperluan / Kegiatan', booking.purpose],
    ['Estimasi Peserta', `${booking.attendeeCount} orang`],
    ['Fasilitas Yang Diminta', booking.requestedFacilities.join(', ') || 'Standar Ruangan'],
  ];

  infoRows.forEach(([label, val]) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(label, margin, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const wrapped = doc.splitTextToSize(`: ${val}`, contentWidth - 48);
    doc.text(wrapped, margin + 48, y);
    y += Math.max(5.5, wrapped.length * 4.5 + 1);
  });
  y += 4;

  // Kotak Tiket QR Resmi (Non-PII Token)
  if (booking.qrTicket) {
    const boxY = y;
    const boxHeight = 46;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(margin, boxY, contentWidth, boxHeight, 2, 2, 'FD');

    const matrix = computeQrMatrix(booking.qrTicket.tokenPreview);
    const qrSizeMm = 34;
    const cellSize = qrSizeMm / matrix.length;
    const qrX = margin + 5;
    const qrY = boxY + 6;
    doc.setFillColor(255, 255, 255);
    doc.rect(qrX - 1.5, qrY - 1.5, qrSizeMm + 3, qrSizeMm + 3, 'F');
    doc.setFillColor(15, 23, 42);
    matrix.forEach((row, r) => {
      row.forEach((filled, c) => {
        if (filled) {
          doc.rect(qrX + c * cellSize, qrY + r * cellSize, cellSize, cellSize, 'F');
        }
      });
    });

    const textX = qrX + qrSizeMm + 8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text('TIKET VERIFIKASI PEMAKAIAN RUANGAN', textX, boxY + 10);

    doc.setFont('courier', 'bold');
    doc.setFontSize(9.5);
    doc.text(`ID Tiket : ${booking.qrTicket.ticketId}`, textX, boxY + 16.5);
    doc.text(`Token QR : ${booking.qrTicket.tokenPreview}`, textX, boxY + 22);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    const statusStr = booking.status === 'COMPLETED'
      ? `SELESAI (Selesai Pemakaian & Kunci Dikembalikan)`
      : booking.status === 'CHECKED_IN'
        ? `CHECK-IN AKTIF (${booking.transaction?.handoverAt || 'Sedang Dipakai'})`
        : `Berlaku s.d. ${booking.qrTicket.expiresAt}`;
    doc.text(`Status: ${statusStr}`, textX, boxY + 28);

    const securityNote = doc.splitTextToSize(
      'Catatan: Tunjukkan QR Code ini kepada Petugas SARPRAS saat serah terima kunci/ruangan (Check-in) dan saat selesai penggunaan untuk dipindai kembali.',
      contentWidth - qrSizeMm - 18
    );
    doc.text(securityNote, textX, boxY + 34);
    y = boxY + boxHeight + 10;
  }

  // Catatan Keputusan & Rekam Transaksi
  if (booking.decisionReason) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Catatan Persetujuan Admin:', margin, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const noteLines = doc.splitTextToSize(booking.decisionReason, contentWidth);
    doc.text(noteLines, margin, y);
    y += noteLines.length * 4.5 + 8;
  }

  if (booking.transaction) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Rekam Check-in & Selesai Penggunaan:', margin, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    if (booking.transaction.handoverAt) {
      doc.text(
        `- Check-in / Serah Terima Kunci: ${booking.transaction.handoverAt} oleh ${booking.transaction.handoverBy}`,
        margin,
        y
      );
      y += 5;
    }
    if (booking.transaction.returnAt) {
      doc.text(
        `- Selesai / Pengembalian Kunci: ${booking.transaction.returnAt} oleh ${booking.transaction.returnBy}`,
        margin,
        y
      );
      y += 5;
    }
    y += 5;
  }

  const signX = pageWidth - margin - 68;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `${CAMPUS_IDENTITY.city}, ${booking.date}`,
    signX,
    y
  );
  doc.text('Disetujui oleh,', signX, y + 5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(booking.decisionBy || CAMPUS_IDENTITY.sarprasHeadName, signX, y + 22);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`${CAMPUS_IDENTITY.sarprasHeadTitle}: ${CAMPUS_IDENTITY.sarprasHeadName}`, signX, y + 27);
  doc.text(CAMPUS_IDENTITY.name, signX, y + 31.5);

  const safeFilename = booking.bookingNo.replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`Surat_Booking_Ruangan_${safeFilename}.pdf`);
}

export async function downloadQrTicketCardImage(params: {
  title: string;
  refNo: string;
  requesterName: string;
  unit: string;
  details: string;
  token: string;
  expiresAt: string;
  filename: string;
}): Promise<void> {
  const qrDataUrl = await generateRealQrDataUrl(params.token);
  if (!qrDataUrl) return;

  const canvas = document.createElement('canvas');
  canvas.width = 700;
  canvas.height = 920;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 700, 920);

  // Border & Header Card
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, 660, 880);

  // Top header bar
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(20, 20, 660, 110);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 18px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(CAMPUS_IDENTITY.upperName, 350, 56);

  ctx.font = 'bold 14px Helvetica, Arial, sans-serif';
  ctx.fillStyle = '#38BDF8';
  ctx.fillText(CAMPUS_IDENTITY.unitUpperName, 350, 82);

  ctx.font = '11px Helvetica, Arial, sans-serif';
  ctx.fillStyle = '#94A3B8';
  ctx.fillText('LAYANAN TERPADU AI ASSISTANT SARPRAS', 350, 106);

  // Document Badge
  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(50, 150, 600, 48);
  ctx.strokeStyle = '#CBD5E1';
  ctx.strokeRect(50, 150, 600, 48);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 16px Helvetica, Arial, sans-serif';
  ctx.fillText(params.title, 350, 180);

  // Information Block
  ctx.textAlign = 'left';
  ctx.font = 'bold 13px Helvetica, Arial, sans-serif';
  ctx.fillStyle = '#475569';
  ctx.fillText('Nomor Referensi :', 60, 230);
  ctx.font = 'bold 14px Courier, monospace';
  ctx.fillStyle = '#0F172A';
  ctx.fillText(params.refNo, 210, 230);

  ctx.font = 'bold 13px Helvetica, Arial, sans-serif';
  ctx.fillStyle = '#475569';
  ctx.fillText('Nama Pemohon :', 60, 260);
  ctx.font = 'bold 14px Helvetica, Arial, sans-serif';
  ctx.fillStyle = '#0F172A';
  ctx.fillText(`${params.requesterName} (${params.unit})`, 210, 260);

  ctx.font = 'bold 13px Helvetica, Arial, sans-serif';
  ctx.fillStyle = '#475569';
  ctx.fillText('Rincian Layanan :', 60, 290);
  ctx.font = '13px Helvetica, Arial, sans-serif';
  ctx.fillStyle = '#0F172A';
  ctx.fillText(params.details.slice(0, 55), 210, 290);

  // QR Code Image
  const img = new Image();
  await new Promise<void>((resolve) => {
    img.onload = () => resolve();
    img.src = qrDataUrl;
  });

  // White Box for QR Code
  ctx.fillStyle = '#F8FAFC';
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.5;
  ctx.fillRect(175, 320, 350, 350);
  ctx.strokeRect(175, 320, 350, 350);
  ctx.drawImage(img, 190, 335, 320, 320);

  // Token String Below QR
  ctx.textAlign = 'center';
  ctx.font = 'bold 18px Courier, monospace';
  ctx.fillStyle = '#0F172A';
  ctx.fillText(params.token, 350, 710);

  ctx.font = 'bold 13px Helvetica, Arial, sans-serif';
  ctx.fillStyle = '#047857';
  ctx.fillText(`Masa Berlaku: s.d. ${params.expiresAt}`, 350, 740);

  // Security Note
  ctx.fillStyle = '#64748B';
  ctx.font = '12px Helvetica, Arial, sans-serif';
  ctx.fillText('Tunjukkan gambar QR ini kepada Petugas SARPRAS untuk dipindai saat', 350, 790);
  ctx.fillText('pengambilan / serah terima dan saat pengembalian barang atau ruangan.', 350, 810);

  ctx.font = 'italic 11px Helvetica, Arial, sans-serif';
  ctx.fillStyle = '#94A3B8';
  ctx.fillText('Token Digital Terenkripsi Resmi · Non-PII Security Standard UNIKHAMS', 350, 860);

  const a = document.createElement('a');
  a.download = params.filename;
  a.href = canvas.toDataURL('image/png');
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

