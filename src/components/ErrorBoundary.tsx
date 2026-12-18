import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'Terjadi kesalahan tak terduga pada aplikasi.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6">
          <div className="max-w-lg w-full glass-panel-gold rounded-xl p-6 space-y-4">
            <h1 className="text-lg font-display font-bold text-amber-300">
              Terjadi Gangguan Koneksi atau Hak Akses
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Sistem menghentikan operasi untuk menjaga integritas data. Anda dapat memuat ulang halaman atau memeriksa kembali peran akun Anda.
            </p>
            <div className="p-3 bg-black/35 border border-emerald-500/20 rounded-md text-xs font-mono text-rose-300 break-words max-h-40 overflow-y-auto">
              {this.state.message}
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-xs font-semibold btn-gold rounded-lg"
            >
              Muat Ulang Halaman
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
