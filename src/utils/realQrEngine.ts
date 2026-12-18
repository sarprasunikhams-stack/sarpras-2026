import QRCode from 'qrcode';
import jsQR from 'jsqr';

export async function generateRealQrDataUrl(text: string): Promise<string> {
  try {
    return await QRCode.toDataURL(text, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 320,
      color: {
        dark: '#0F172A',
        light: '#FFFFFF',
      },
    });
  } catch {
    return '';
  }
}

export interface QrScanResult {
  ok: boolean;
  data?: string;
  error?: string;
}

export function decodeQrImageData(
  imageData: ImageData
): QrScanResult {
  try {
    const code = jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: 'dontInvert',
    });
    if (code) {
      return { ok: true, data: code.data };
    }
    return { ok: false, error: 'Tidak ditemukan QR code yang valid pada gambar atau kamera.' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Gagal memproses gambar QR code.',
    };
  }
}

export function parseScannedQrPayload(scannedText: string): {
  type: 'BORROW_TICKET' | 'ASSET_LABEL' | 'UNKNOWN';
  raw: string;
  ticketToken?: string;
  assetCode?: string;
  assetName?: string;
} {
  const text = scannedText.trim();
  if (text.startsWith('SARPRAS-TK-')) {
    return {
      type: 'BORROW_TICKET',
      raw: text,
      ticketToken: text,
    };
  }
  if (text.includes('INVENTARIS SARPRAS') || text.includes('Kode:')) {
    const lines = text.split('\n');
    let assetCode = '';
    let assetName = '';
    for (const line of lines) {
      if (line.startsWith('Kode:')) {
        assetCode = line.replace('Kode:', '').trim();
      }
      if (line.startsWith('Nama:')) {
        assetName = line.replace('Nama:', '').trim();
      }
    }
    return {
      type: 'ASSET_LABEL',
      raw: text,
      assetCode,
      assetName,
    };
  }
  return {
    type: 'UNKNOWN',
    raw: text,
  };
}
