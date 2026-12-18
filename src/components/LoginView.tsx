import React, { useState } from 'react';
import { ArrowLeft, Eye, EyeOff, KeyRound, LogIn, ShieldCheck, UserPlus } from 'lucide-react';
import { CAMPUS_IDENTITY } from '../config/campusIdentity';
import { CampusUser } from '../types/sarpras';

export type LoginTab = 'LOGIN' | 'REGISTER' | 'RESET' | 'BOOTSTRAP';

interface LoginViewProps {
  loginTab: LoginTab;
  onChangeTab: (tab: LoginTab) => void;
  authError: string | null;
  notice: { type: 'ok' | 'err'; text: string } | null;
  busy: boolean;
  supabaseConfigured: boolean;
  isProdBuild: boolean;
  bootstrapStatus: {
    bootstrapPasswordConfigured: boolean;
    requiresEnvPasscode: boolean;
  };
  loginCampusId: string;
  onChangeLoginCampusId: (val: string) => void;
  loginPassword: string;
  onChangeLoginPassword: (val: string) => void;
  onSubmitLogin: (e: React.FormEvent) => void;
  regCategory: 'MAHASISWA' | 'DOSEN' | 'STAF';
  onChangeRegCategory: (val: 'MAHASISWA' | 'DOSEN' | 'STAF') => void;
  regCampusId: string;
  onChangeRegCampusId: (val: string) => void;
  regName: string;
  onChangeRegName: (val: string) => void;
  regUnit: string;
  onChangeRegUnit: (val: string) => void;
  regEmail: string;
  onChangeRegEmail: (val: string) => void;
  regPassword: string;
  onChangeRegPassword: (val: string) => void;
  onSubmitRegister: (e: React.FormEvent) => void;
  resetCampusId: string;
  onChangeResetCampusId: (val: string) => void;
  resetCode: string;
  onChangeResetCode: (val: string) => void;
  resetNewPassword: string;
  onChangeResetNewPassword: (val: string) => void;
  onSubmitReset: (e: React.FormEvent) => void;
  bootCampusId: string;
  onChangeBootCampusId: (val: string) => void;
  bootPasscode: string;
  onChangeBootPasscode: (val: string) => void;
  bootPassword: string;
  onChangeBootPassword: (val: string) => void;
  onSubmitBootstrap: (e: React.FormEvent) => void;
  onGoogleSignIn: () => void;
  onEnterLocalPreview: () => void;
}

export function LoginView({
  loginTab,
  onChangeTab,
  authError,
  notice,
  busy,
  supabaseConfigured,
  isProdBuild,
  bootstrapStatus,
  loginCampusId,
  onChangeLoginCampusId,
  loginPassword,
  onChangeLoginPassword,
  onSubmitLogin,
  regCategory,
  onChangeRegCategory,
  regCampusId,
  onChangeRegCampusId,
  regName,
  onChangeRegName,
  regUnit,
  onChangeRegUnit,
  regEmail,
  onChangeRegEmail,
  regPassword,
  onChangeRegPassword,
  onSubmitRegister,
  resetCampusId,
  onChangeResetCampusId,
  resetCode,
  onChangeResetCode,
  resetNewPassword,
  onChangeResetNewPassword,
  onSubmitReset,
  bootCampusId,
  onChangeBootCampusId,
  bootPasscode,
  onChangeBootPasscode,
  bootPassword,
  onChangeBootPassword,
  onSubmitBootstrap,
  onGoogleSignIn,
  onEnterLocalPreview,
}: LoginViewProps) {
  const [showPassword, setShowPassword] = useState(false);

  const primaryTabs: { id: 'LOGIN' | 'REGISTER' | 'RESET'; label: string }[] = [
    { id: 'LOGIN', label: 'Masuk' },
    { id: 'REGISTER', label: 'Daftar Akun' },
    { id: 'RESET', label: 'Reset Password' },
  ];

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-6">
      <div className="max-w-md w-full glass-panel-gold rounded-2xl p-6 sm:p-7 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-emerald-950/90 border border-amber-400/35 p-1.5 flex items-center justify-center shrink-0 shadow-[0_0_14px_rgba(245,158,11,0.18)]">
            <img
              src="/assets/aistudio/Potrait_Logo_alt_3_76dc6474.png"
              alt="Logo UNIKHAMS"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </div>
          <div className="space-y-1 min-w-0">
            <div className="text-xs font-medium text-amber-300/90 truncate">{CAMPUS_IDENTITY.name}</div>
            <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-white">
              Sistem SARPRAS UNIKHAMS
            </h1>
            <p className="text-xs text-slate-300/75">
              {CAMPUS_IDENTITY.address} · {CAMPUS_IDENTITY.sarprasHeadTitle}:{' '}
              {CAMPUS_IDENTITY.sarprasHeadName}
            </p>
          </div>
        </div>

        {loginTab !== 'BOOTSTRAP' ? (
          <div
            role="tablist"
            aria-label="Opsi autentikasi akun kampus"
            className="grid grid-cols-3 gap-1 p-1 bg-black/30 border border-emerald-500/15 rounded-lg"
          >
            {primaryTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={loginTab === tab.id}
                onClick={() => onChangeTab(tab.id)}
                className={`px-2 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap ${
                  loginTab === tab.id
                    ? 'glass-nav-active text-amber-200'
                    : 'text-slate-300/80 hover:text-emerald-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex items-center justify-between border-b border-emerald-500/15 pb-2.5">
            <span className="text-xs font-semibold text-amber-300">
              Aktivasi Perdana Super Admin
            </span>
            <button
              type="button"
              onClick={() => onChangeTab('LOGIN')}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-300 hover:text-amber-200"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Kembali ke Masuk
            </button>
          </div>
        )}

        {authError && (
          <div className="p-3 bg-rose-500/15 border border-rose-400/35 rounded-lg text-xs text-rose-200">
            {authError}
          </div>
        )}

        {notice && (
          <div
            className={`p-3 border rounded-lg text-xs ${
              notice.type === 'ok'
                ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
                : 'bg-rose-500/15 border-rose-400/35 text-rose-200'
            }`}
          >
            {notice.text}
          </div>
        )}

        {loginTab === 'LOGIN' && (
          <form onSubmit={onSubmitLogin} className="space-y-3.5">
            <div>
              <label
                htmlFor="login-campus-id"
                className="block text-xs font-medium text-slate-200 mb-1"
              >
                NIM / NIDN / NIY
              </label>
              <input
                id="login-campus-id"
                type="text"
                required
                autoComplete="username"
                value={loginCampusId}
                onChange={(e) => onChangeLoginCampusId(e.target.value)}
                placeholder="Contoh: NIY-2017008 atau 2023104012"
                className="w-full h-10 px-3 text-sm glass-input rounded-lg"
              />
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-xs font-medium text-slate-200 mb-1"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={loginPassword}
                  onChange={(e) => onChangeLoginPassword(e.target.value)}
                  placeholder="Masukkan password akun kampus"
                  className="w-full h-10 pl-3 pr-10 text-sm glass-input rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-amber-200"
                  aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold btn-gold rounded-lg disabled:opacity-60"
            >
              <KeyRound className="w-4 h-4" />
              {busy ? 'Memverifikasi...' : 'Masuk'}
            </button>

            {!bootstrapStatus.bootstrapPasswordConfigured && (
              <div className="p-3 bg-amber-500/12 border border-amber-400/35 rounded-lg text-xs text-amber-200 flex items-center justify-between gap-3">
                <span>Super Admin perdana belum memiliki password.</span>
                <button
                  type="button"
                  onClick={() => onChangeTab('BOOTSTRAP')}
                  className="font-semibold underline whitespace-nowrap shrink-0 text-amber-300 hover:text-amber-100"
                >
                  Atur Password
                </button>
              </div>
            )}
          </form>
        )}

        {loginTab === 'REGISTER' && (
          <form onSubmit={onSubmitRegister} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-200 mb-1">
                  Kategori
                </label>
                <select
                  value={regCategory}
                  onChange={(e) =>
                    onChangeRegCategory(e.target.value as 'MAHASISWA' | 'DOSEN' | 'STAF')
                  }
                  className="w-full h-9 px-3 text-xs glass-input rounded-lg"
                >
                  <option value="MAHASISWA">Mahasiswa (NIM)</option>
                  <option value="DOSEN">Dosen (NIDN)</option>
                  <option value="STAF">Pegawai / Staf (NIY)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-200 mb-1">
                  Nomor {regCategory === 'MAHASISWA' ? 'NIM' : regCategory === 'DOSEN' ? 'NIDN' : 'NIY'}
                </label>
                <input
                  type="text"
                  required
                  value={regCampusId}
                  onChange={(e) => onChangeRegCampusId(e.target.value)}
                  placeholder={
                    regCategory === 'MAHASISWA'
                      ? '2025104088'
                      : regCategory === 'DOSEN'
                        ? '0615048802'
                        : 'NIY-2024015'
                  }
                  className="w-full h-9 px-3 text-xs font-mono glass-input rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-200 mb-1">
                  Nama Lengkap
                </label>
                <input
                  type="text"
                  required
                  value={regName}
                  onChange={(e) => onChangeRegName(e.target.value)}
                  placeholder="Nama sesuai identitas"
                  className="w-full h-9 px-3 text-xs glass-input rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-200 mb-1">
                  Prodi / Fakultas / Unit
                </label>
                <input
                  type="text"
                  required
                  value={regUnit}
                  onChange={(e) => onChangeRegUnit(e.target.value)}
                  placeholder="Prodi Informatika"
                  className="w-full h-9 px-3 text-xs glass-input rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-200 mb-1">
                  Email (Opsional)
                </label>
                <input
                  type="email"
                  value={regEmail}
                  onChange={(e) => onChangeRegEmail(e.target.value)}
                  placeholder="nama@unikhams.ac.id"
                  className="w-full h-9 px-3 text-xs glass-input rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-200 mb-1">
                  Password Baru
                </label>
                <input
                  type="password"
                  required
                  autoComplete="new-password"
                  value={regPassword}
                  onChange={(e) => onChangeRegPassword(e.target.value)}
                  placeholder="Min. 8 karakter (huruf+angka)"
                  className="w-full h-9 px-3 text-xs glass-input rounded-lg"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold btn-gold rounded-lg disabled:opacity-60"
            >
              <UserPlus className="w-4 h-4" />
              {busy ? 'Mendaftarkan...' : 'Daftar Akun Kampus'}
            </button>
          </form>
        )}

        {loginTab === 'RESET' && (
          <form onSubmit={onSubmitReset} className="space-y-3">
            <p className="text-xs text-slate-300/80">
              Masukkan NIM/NIDN/NIY beserta kode reset satu kali dari Admin SARPRAS (berlaku 15 menit).
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-200 mb-1">
                  NIM / NIDN / NIY
                </label>
                <input
                  type="text"
                  required
                  value={resetCampusId}
                  onChange={(e) => onChangeResetCampusId(e.target.value)}
                  placeholder="2023104012"
                  className="w-full h-9 px-3 text-xs glass-input rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-200 mb-1">
                  Kode Reset Admin
                </label>
                <input
                  type="text"
                  required
                  value={resetCode}
                  onChange={(e) => onChangeResetCode(e.target.value)}
                  placeholder="ABCD-2345"
                  className="w-full h-9 px-3 text-xs font-mono glass-input rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-200 mb-1">
                Password Baru
              </label>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={resetNewPassword}
                onChange={(e) => onChangeResetNewPassword(e.target.value)}
                placeholder="Min. 8 karakter kombinasi huruf dan angka"
                className="w-full h-9 px-3 text-xs glass-input rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full h-10 px-4 text-sm font-semibold btn-gold rounded-lg disabled:opacity-60"
            >
              {busy ? 'Menyimpan...' : 'Simpan Password Baru'}
            </button>
          </form>
        )}

        {loginTab === 'BOOTSTRAP' && !bootstrapStatus.bootstrapPasswordConfigured && (
          <form onSubmit={onSubmitBootstrap} className="space-y-3">
            <p className="text-xs text-slate-300/80">
              Tetapkan password awal akun Super Admin (
              <span className="font-mono font-semibold text-amber-300">NIY-2017008</span>). Pengaturan ini hanya dapat dilakukan satu kali.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-200 mb-1">
                NIY Super Admin
              </label>
              <input
                type="text"
                required
                value={bootCampusId}
                onChange={(e) => onChangeBootCampusId(e.target.value)}
                className="w-full h-9 px-3 text-xs font-mono glass-input rounded-lg"
              />
            </div>
            {bootstrapStatus.requiresEnvPasscode && (
              <div>
                <label className="block text-xs font-medium text-slate-200 mb-1">
                  Passcode Otorisasi Server
                </label>
                <input
                  type="password"
                  required
                  value={bootPasscode}
                  onChange={(e) => onChangeBootPasscode(e.target.value)}
                  placeholder="Sesuai SUPER_ADMIN_BOOTSTRAP_PASSCODE"
                  className="w-full h-9 px-3 text-xs glass-input rounded-lg"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-200 mb-1">
                Password Super Admin Baru
              </label>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={bootPassword}
                onChange={(e) => onChangeBootPassword(e.target.value)}
                placeholder="Min. 8 karakter (huruf dan angka)"
                className="w-full h-9 px-3 text-xs glass-input rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full h-10 px-4 text-sm font-semibold btn-gold rounded-lg disabled:opacity-60"
            >
              {busy ? 'Mengatur...' : 'Aktifkan Password Super Admin'}
            </button>
          </form>
        )}

        {(supabaseConfigured || !isProdBuild) && (
          <div className="pt-3 border-t border-emerald-500/15 space-y-2">
            {supabaseConfigured && (
              <button
                type="button"
                onClick={onGoogleSignIn}
                className="w-full h-9 inline-flex items-center justify-center gap-2 px-4 text-xs font-medium btn-glass-gold rounded-lg"
              >
                <LogIn className="w-4 h-4" />
                Masuk dengan Google
              </button>
            )}

            {!isProdBuild && (
              <button
                type="button"
                onClick={onEnterLocalPreview}
                className="w-full h-9 px-4 text-xs font-medium btn-glass rounded-lg"
              >
                Masuk Mode Pratinjau (Tanpa Akun)
              </button>
            )}
          </div>
        )}

        <div className="pt-2 border-t border-emerald-500/15 text-[11px] text-slate-400 flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>
            Akun pendaftar baru berstatus Menunggu Aktivasi sampai disetujui Admin SARPRAS atau Super Admin.
          </span>
        </div>
      </div>
    </div>
  );
}

interface PendingActivationViewProps {
  profile: CampusUser;
  isProdBuild: boolean;
  onSignOut: () => void;
  onEnterLocalPreview: () => void;
}

export function PendingActivationView({
  profile,
  isProdBuild,
  onSignOut,
  onEnterLocalPreview,
}: PendingActivationViewProps) {
  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-6">
      <div className="max-w-md w-full glass-panel-gold rounded-2xl p-7 space-y-5">
        <div className="space-y-1.5">
          <h1 className="text-xl font-display font-bold text-amber-300">
            Akun Menunggu Aktivasi Admin
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Identitas Anda telah terverifikasi, namun akses operasional dashboard perlu diaktifkan oleh Admin SARPRAS terlebih dahulu.
          </p>
        </div>

        <div className="p-4 glass-row rounded-lg text-xs space-y-1.5">
          <div>
            <span className="text-slate-400">Nama:</span>{' '}
            <span className="font-medium text-white">{profile.name}</span>
          </div>
          <div>
            <span className="text-slate-400">ID Kampus:</span>{' '}
            <span className="font-mono text-emerald-300">
              {profile.campusIdType} {profile.campusId}
            </span>
          </div>
          <div>
            <span className="text-slate-400">Unit / Prodi:</span>{' '}
            <span className="text-slate-200">{profile.unit}</span>
          </div>
          <div>
            <span className="text-slate-400">Status:</span>{' '}
            <span className="font-semibold text-amber-300">{profile.accountStatus}</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onSignOut}
            className="flex-1 h-9 px-4 text-xs font-semibold btn-gold rounded-lg"
          >
            Keluar
          </button>
          {!isProdBuild && (
            <button
              type="button"
              onClick={onEnterLocalPreview}
              className="flex-1 h-9 px-4 text-xs font-medium btn-glass rounded-lg"
            >
              Mode Pratinjau
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
