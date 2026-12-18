import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, QrCode, Upload, X } from 'lucide-react';
import { decodeQrImageData, generateRealQrDataUrl, parseScannedQrPayload } from '../utils/realQrEngine';

interface RealQrImageCodeProps {
  value: string;
  className?: string;
  alt?: string;
}

export function RealQrImageCode({ value, className = 'w-32 h-32', alt = 'QR Code' }: RealQrImageCodeProps) {
  const [dataUrl, setDataUrl] = useState('');

  useEffect(() => {
    let active = true;
    void generateRealQrDataUrl(value).then((url) => {
      if (active && url) {
        setDataUrl(url);
      }
    });
    return () => {
      active = false;
    };
  }, [value]);

  if (!dataUrl) {
    return (
      <div className={`${className} bg-emerald-950/60 flex items-center justify-center rounded-lg border border-emerald-500/20 text-xs text-slate-400`}>
        QR...
      </div>
    );
  }

  return (
    <img
      src={dataUrl}
      alt={alt}
      className={`${className} bg-white border border-amber-400/35 rounded-lg p-1.5 object-contain shadow-sm`}
    />
  );
}

interface RealQrScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onScanSuccess: (scannedText: string) => void;
}

export function RealQrScannerModal({ isOpen, onClose, onScanSuccess }: RealQrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [lastScanned, setLastScanned] = useState<string | null>(null);
  const [scanMode, setScanMode] = useState<'camera' | 'file'>('camera');

  useEffect(() => {
    let stream: MediaStream | null = null;
    let animId = 0;

    async function startCamera() {
      if (!isOpen || scanMode !== 'camera') return;
      setScanError(null);
      setScanning(true);
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const tick = () => {
          if (!videoRef.current || !canvasRef.current || !scanning) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (video.readyState === video.HAVE_ENOUGH_DATA) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const result = decodeQrImageData(imgData);
              if (result.ok && result.data) {
                setLastScanned(result.data);
                onScanSuccess(result.data);
                stopCamera();
                return;
              }
            }
          }
          animId = requestAnimationFrame(tick);
        };
        animId = requestAnimationFrame(tick);
      } catch (err) {
        setScanError(
          err instanceof Error
            ? `Kamera tidak dapat diakses: ${err.message}`
            : 'Kamera tidak tersedia. Silakan gunakan opsi Unggah Gambar File QR.'
        );
        setScanMode('file');
      } finally {
        setScanning(false);
      }
    }

    const stopCamera = () => {
      if (animId) cancelAnimationFrame(animId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
        stream = null;
      }
    };

    if (isOpen && scanMode === 'camera') {
      void startCamera();
    } else {
      stopCamera();
    }

    return () => {
      stopCamera();
    };
  }, [isOpen, scanMode, onScanSuccess]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScanError(null);

    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        setScanError('Gagal memproses konteks gambar.');
        return;
      }
      ctx.drawImage(bitmap, 0, 0);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const res = decodeQrImageData(imgData);
      if (res.ok && res.data) {
        setLastScanned(res.data);
        onScanSuccess(res.data);
      } else {
        setScanError(res.error || 'QR code tidak terdeteksi pada gambar yang diunggah.');
      }
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Gagal membaca file gambar QR.');
    }
  };

  if (!isOpen) return null;

  const parsed = lastScanned ? parseScannedQrPayload(lastScanned) : null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5 text-amber-300" />
            <h3 className="text-base font-display font-bold text-amber-300">
              Pemindai QR Code Asli (Live Scan)
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-amber-200 rounded-md"
            aria-label="Tutup pemindai"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex bg-black/30 border border-emerald-500/15 p-1 rounded-lg text-xs">
          <button
            type="button"
            onClick={() => {
              setScanMode('camera');
              setScanError(null);
            }}
            className={`flex-1 py-1.5 font-medium rounded-md flex items-center justify-center gap-1.5 transition-all ${
              scanMode === 'camera' ? 'glass-nav-active text-amber-200' : 'text-slate-300 hover:text-emerald-100'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            Kamera Perangkat
          </button>
          <button
            type="button"
            onClick={() => {
              setScanMode('file');
              setScanError(null);
            }}
            className={`flex-1 py-1.5 font-medium rounded-md flex items-center justify-center gap-1.5 transition-all ${
              scanMode === 'file' ? 'glass-nav-active text-amber-200' : 'text-slate-300 hover:text-emerald-100'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            Unggah Gambar QR
          </button>
        </div>

        {scanError && (
          <div className="p-3 bg-rose-500/15 border border-rose-400/35 rounded-lg text-xs text-rose-200">
            {scanError}
          </div>
        )}

        {scanMode === 'camera' ? (
          <div className="relative aspect-square w-full bg-black/60 rounded-lg overflow-hidden border border-emerald-500/25 flex items-center justify-center">
            <video ref={videoRef} playsInline className="w-full h-full object-cover" />
            <canvas ref={canvasRef} className="hidden" />
            <div className="absolute inset-0 border-2 border-dashed border-amber-300/50 m-8 rounded-lg pointer-events-none flex items-center justify-center">
              <span className="bg-black/75 border border-amber-400/35 text-amber-200 text-[11px] px-3 py-1 rounded-full font-mono">
                Arahkan QR ke dalam kotak
              </span>
            </div>
          </div>
        ) : (
          <label className="border-2 border-dashed border-emerald-500/30 bg-black/25 rounded-lg p-8 flex flex-col items-center justify-center text-center cursor-pointer hover:bg-emerald-500/10 hover:border-amber-400/45 transition-colors">
            <Upload className="w-8 h-8 text-amber-300/80 mb-2" />
            <span className="text-xs font-semibold text-white">Klik untuk mengunggah gambar QR Code</span>
            <span className="text-[11px] text-slate-400 mt-0.5">Mendukung format PNG, JPG, atau WEBP</span>
            <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
          </label>
        )}

        {lastScanned && parsed && (
          <div className="p-3.5 bg-emerald-500/15 border border-emerald-400/35 rounded-lg space-y-2 text-xs text-emerald-100">
            <div className="font-semibold flex items-center gap-1.5 text-emerald-300">
              <CheckCircle2 className="w-4 h-4" />
              QR Berhasil Dipindai &amp; Didekode!
            </div>
            <div className="font-mono bg-black/35 p-2 rounded border border-emerald-500/25 text-amber-200 break-all">
              {parsed.raw}
            </div>
            <div className="text-[11px] text-emerald-200/80">
              Tipe Data: <strong className="font-mono text-amber-200">{parsed.type}</strong>
              {parsed.assetCode ? ` · Aset: ${parsed.assetCode} (${parsed.assetName})` : ''}
            </div>
          </div>
        )}

        <div className="flex justify-end pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold btn-gold rounded-lg"
          >
            Selesai / Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
