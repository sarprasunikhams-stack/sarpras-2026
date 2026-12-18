import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Link2,
  Pencil,
  Search,
  Shield,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import {
  AccountStatus,
  CampusIdType,
  CampusUser,
  DashboardRole,
  UserRole,
} from '../types/sarpras';
import { validateDemoUserPayload } from '../utils/validators';
import { AccountStatusText, roleLabel } from './StatusText';

interface UsersViewProps {
  users: CampusUser[];
  currentUserUid?: string;
  activeRole: DashboardRole;
  onActivateUser: (uid: string) => Promise<void> | void;
  onSetAccountStatus: (uid: string, status: AccountStatus) => Promise<void> | void;
  onChangeUserRole: (uid: string, role: UserRole) => Promise<void> | void;
  onUpdateUserProfile?: (
    uid: string,
    updates: {
      campusId: string;
      campusIdType: CampusIdType;
      name: string;
      email: string;
      unit: string;
      role?: UserRole;
    }
  ) => Promise<{ ok: boolean; message: string }>;
  onDeleteUser?: (uid: string) => Promise<{ ok: boolean; message: string }>;
  onGenerateChannelOtp?: (
    user: CampusUser,
    channel: 'WHATSAPP' | 'TELEGRAM'
  ) => Promise<{ ok: boolean; otpCode?: string; instruction?: string; error?: string }>;
  onGeneratePasswordResetCode?: (
    user: CampusUser
  ) => Promise<{ ok: boolean; resetCode?: string; instruction?: string; error?: string }>;
  onNavigateToImportUsers?: () => void;
  onCreateDemoUser: (payload: {
    campusId: string;
    campusIdType: CampusIdType;
    name: string;
    email: string;
    unit: string;
    role: 'MAHASISWA' | 'DOSEN' | 'STAF' | 'PETUGAS_SARPRAS';
  }) => Promise<{ ok: boolean; message: string }>;
}

export function UsersView({
  users,
  currentUserUid,
  activeRole,
  onActivateUser,
  onSetAccountStatus,
  onChangeUserRole,
  onUpdateUserProfile,
  onDeleteUser,
  onGenerateChannelOtp,
  onGeneratePasswordResetCode,
  onNavigateToImportUsers,
  onCreateDemoUser,
}: UsersViewProps) {
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'SEMUA' | UserRole>('SEMUA');
  const [statusFilter, setStatusFilter] = useState<'SEMUA' | AccountStatus>('SEMUA');
  const [showAddModal, setShowAddModal] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [userBusy, setUserBusy] = useState(false);

  // Edit & Delete user modal state
  const [editUserTarget, setEditUserTarget] = useState<CampusUser | null>(null);
  const [euCampusId, setEuCampusId] = useState('');
  const [euCampusIdType, setEuCampusIdType] = useState<CampusIdType>('NIM');
  const [euName, setEuName] = useState('');
  const [euEmail, setEuEmail] = useState('');
  const [euUnit, setEuUnit] = useState('');
  const [euRole, setEuRole] = useState<UserRole>('MAHASISWA');
  const [deleteUserTarget, setDeleteUserTarget] = useState<CampusUser | null>(null);

  const [latestOtp, setLatestOtp] = useState<{
    channel: 'WHATSAPP' | 'TELEGRAM';
    userName: string;
    otpCode: string;
    copied: boolean;
  } | null>(null);
  const [latestReset, setLatestReset] = useState<{
    userName: string;
    campusId: string;
    resetCode: string;
    copied: boolean;
  } | null>(null);

  // Add Demo User State
  const [campusId, setCampusId] = useState('');
  const [campusIdType, setCampusIdType] = useState<CampusIdType>('NIM');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [unit, setUnit] = useState('');
  const [demoRole, setDemoRole] = useState<'MAHASISWA' | 'DOSEN' | 'STAF' | 'PETUGAS_SARPRAS'>('MAHASISWA');

  const canManageActivation = activeRole === 'ADMIN_SARPRAS' || activeRole === 'SUPER_ADMIN';
  const canChangeRole = activeRole === 'SUPER_ADMIN';

  const filtered = users.filter((u) => {
    const matchRole = roleFilter === 'SEMUA' || u.role === roleFilter;
    const matchStatus = statusFilter === 'SEMUA' || u.accountStatus === statusFilter;
    const q = search.toLowerCase().trim();
    const matchSearch =
      !q ||
      u.name.toLowerCase().includes(q) ||
      u.campusId.toLowerCase().includes(q) ||
      u.unit.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q);
    return matchRole && matchStatus && matchSearch;
  });

  const handleCreateDemo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (userBusy) return;
    setModalError(null);
    const validation = validateDemoUserPayload({
      campusId,
      campusIdType,
      name,
      email,
      unit,
      role: demoRole,
      existingCampusIds: users.map((u) => u.campusId),
      existingEmails: users.map((u) => u.email),
    });

    if (!validation.ok) {
      setModalError(validation.error || 'Data akun tidak valid.');
      return;
    }

    setUserBusy(true);
    try {
      const res = await onCreateDemoUser({
        campusId: campusId.trim(),
        campusIdType,
        name: name.trim(),
        email: email.trim().toLowerCase(),
        unit: unit.trim(),
        role: demoRole,
      });

      if (!res.ok) {
        setModalError(res.message);
        return;
      }

      setFeedback({ type: 'ok', text: res.message });
      setCampusId('');
      setName('');
      setEmail('');
      setUnit('');
      setShowAddModal(false);
    } finally {
      setUserBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-display font-bold text-white">
            Manajemen Pengguna &amp; Hak Akses
          </h2>
          <p className="text-xs text-slate-300/75">
            Kelola akun civitas kampus (NIM, NIDN, NIY), aktivasi pendaftar baru, dan penautan kanal WhatsApp/Telegram.
          </p>
        </div>

        {canManageActivation && (
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            {onNavigateToImportUsers && (
              <button
                type="button"
                onClick={onNavigateToImportUsers}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium btn-glass rounded-lg whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                Impor CSV / Excel
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setModalError(null);
                setShowAddModal(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold btn-gold rounded-lg whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-4 h-4" />
              Tambah Pengguna
            </button>
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-xl border text-sm flex items-center justify-between gap-4 ${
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

      {latestOtp && (
        <div className="p-4 rounded-xl border border-sky-400/35 bg-sky-500/10 text-sky-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-sky-200">
              Kode OTP {latestOtp.channel === 'TELEGRAM' ? 'Telegram' : 'WhatsApp'} Siap Dikirim — {latestOtp.userName}
            </div>
            <p className="text-xs text-sky-100/80">
              Minta pengguna mengirim perintah berikut persis seperti ini ke bot (berlaku 10 menit, tanpa tanda{' '}
              <span className="font-mono">&lt; &gt;</span>):
            </p>
            <div className="inline-block px-3 py-1.5 rounded bg-black/40 border border-sky-400/30 font-mono text-sm font-bold text-sky-200">
              /verifikasi {latestOtp.otpCode}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(`/verifikasi ${latestOtp.otpCode}`);
                  setLatestOtp((prev) => (prev ? { ...prev, copied: true } : null));
                } catch {
                  setFeedback({
                    type: 'ok',
                    text: `Salin manual perintah: /verifikasi ${latestOtp.otpCode}`,
                  });
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-500"
            >
              {latestOtp.copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {latestOtp.copied ? 'Perintah Tersalin' : `Salin /verifikasi ${latestOtp.otpCode}`}
            </button>
            <button
              type="button"
              onClick={() => setLatestOtp(null)}
              className="px-2.5 py-2 text-xs text-sky-200 hover:underline"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {latestReset && (
        <div className="p-4 rounded-xl glass-panel-gold text-amber-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5" />
              Kode Reset Password Sekali Pakai — {latestReset.userName} ({latestReset.campusId})
            </div>
            <p className="text-xs text-amber-100/80">
              Berikan kode ini secara langsung kepada pemilik akun untuk mengatur password baru tanpa email institusi (berlaku 15 menit):
            </p>
            <div className="inline-block px-3 py-1.5 rounded bg-black/40 border border-amber-400/35 font-mono text-sm font-bold text-amber-200">
              {latestReset.resetCode}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(latestReset.resetCode);
                  setLatestReset((prev) => (prev ? { ...prev, copied: true } : null));
                } catch {
                  setFeedback({
                    type: 'ok',
                    text: `Salin manual kode reset: ${latestReset.resetCode}`,
                  });
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold btn-gold rounded-lg"
            >
              {latestReset.copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {latestReset.copied ? 'Kode Tersalin' : 'Salin Kode Reset'}
            </button>
            <button
              type="button"
              onClick={() => setLatestReset(null)}
              className="px-2.5 py-2 text-xs text-amber-200 hover:underline"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {!canChangeRole && (
        <div className="p-3.5 glass-panel rounded-xl text-xs text-slate-300 flex items-center gap-2">
          <Shield className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            Perubahan peran (role) pengguna hanya dapat dilakukan oleh <strong className="text-white">Super Admin</strong>.
          </span>
        </div>
      )}

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari NIM, NIDN, NIY, nama, email, atau unit..."
            className="w-full h-9 pl-9 pr-3 text-sm glass-input rounded-lg"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'SEMUA' | AccountStatus)}
            className="h-9 px-3 text-xs font-medium glass-input rounded-lg"
          >
            <option value="SEMUA">Semua Status</option>
            <option value="ACTIVE">Aktif</option>
            <option value="PENDING_ACTIVATION">Menunggu Aktivasi</option>
            <option value="SUSPENDED">Ditangguhkan</option>
          </select>

          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as 'SEMUA' | UserRole)}
            className="h-9 px-3 text-xs font-medium glass-input rounded-lg"
          >
            <option value="SEMUA">Semua Peran</option>
            <option value="MAHASISWA">Mahasiswa</option>
            <option value="DOSEN">Dosen</option>
            <option value="STAF">Pegawai / Staf</option>
            <option value="PETUGAS_SARPRAS">Petugas SARPRAS</option>
            <option value="ADMIN_SARPRAS">Admin SARPRAS</option>
            <option value="PIMPINAN">Pimpinan</option>
            <option value="SUPER_ADMIN">Super Admin</option>
          </select>
        </div>
      </div>

      <div className="glass-panel rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-emerald-950/50 border-b border-emerald-500/15 text-xs font-medium text-emerald-200/80">
              <tr>
                <th className="px-5 py-3">Identitas Kampus</th>
                <th className="px-5 py-3">Nama &amp; Unit</th>
                <th className="px-5 py-3">Peran</th>
                <th className="px-5 py-3">Status Akun</th>
                <th className="px-5 py-3">Tautan Kanal</th>
                <th className="px-5 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-emerald-500/12">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-sm text-slate-400">
                    Tidak ada pengguna yang cocok dengan filter pencarian Anda.
                  </td>
                </tr>
              ) : (
                filtered.map((user) => (
                  <tr key={user.uid} className="hover:bg-emerald-500/10 transition-colors">
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      <div className="font-mono text-xs font-semibold text-amber-200">
                        {user.campusIdType} {user.campusId}
                      </div>
                      <div className="font-mono text-[11px] text-slate-400">{user.uid}</div>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-white">{user.name}</div>
                      <div className="text-xs text-slate-300/75">
                        {user.unit} · {user.email}
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      {canChangeRole ? (
                        <select
                          value={user.role}
                          onChange={(e) => onChangeUserRole(user.uid, e.target.value as UserRole)}
                          className="h-8 px-2 text-xs glass-input rounded-md"
                        >
                          <option value="MAHASISWA">Mahasiswa</option>
                          <option value="DOSEN">Dosen</option>
                          <option value="STAF">Pegawai / Staf</option>
                          <option value="PETUGAS_SARPRAS">Petugas SARPRAS</option>
                          <option value="ADMIN_SARPRAS">Admin SARPRAS</option>
                          <option value="PIMPINAN">Pimpinan</option>
                          <option value="SUPER_ADMIN">Super Admin</option>
                        </select>
                      ) : (
                        <span className="text-xs font-medium text-slate-200">{roleLabel(user.role)}</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5">
                      <AccountStatusText status={user.accountStatus} />
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {user.authMethod === 'HYBRID'
                          ? 'Google + Password ID'
                          : user.authMethod === 'CAMPUS_PASSWORD'
                            ? 'Password ID Kampus'
                            : 'Google / Belum Set Password'}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-xs">
                      <div className="flex flex-wrap items-center gap-3">
                        <span
                          className={`inline-flex items-center gap-1 ${
                            user.whatsappLinked ? 'text-emerald-300 font-medium' : 'text-slate-500'
                          }`}
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          WA: {user.whatsappLinked ? 'Tertaut' : 'Belum'}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 ${
                            user.telegramLinked ? 'text-sky-300 font-medium' : 'text-slate-500'
                          }`}
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          TG: {user.telegramLinked ? 'Tertaut' : 'Belum'}
                        </span>
                      </div>
                      {canManageActivation && onGenerateChannelOtp && user.accountStatus === 'ACTIVE' && (
                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await onGenerateChannelOtp(user, 'WHATSAPP');
                              if (res.ok && res.otpCode) {
                                setLatestOtp({
                                  channel: 'WHATSAPP',
                                  userName: user.name,
                                  otpCode: res.otpCode,
                                  copied: false,
                                });
                              }
                              setFeedback({
                                type: res.ok ? 'ok' : 'err',
                                text:
                                  res.ok && res.otpCode
                                    ? `OTP WhatsApp untuk ${user.name}: ${res.otpCode} — ${res.instruction}`
                                    : res.error || 'Gagal membuat OTP WhatsApp.',
                              });
                            }}
                            className="px-2 py-0.5 text-[11px] font-medium btn-glass rounded"
                          >
                            OTP WA
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await onGenerateChannelOtp(user, 'TELEGRAM');
                              if (res.ok && res.otpCode) {
                                setLatestOtp({
                                  channel: 'TELEGRAM',
                                  userName: user.name,
                                  otpCode: res.otpCode,
                                  copied: false,
                                });
                              }
                              setFeedback({
                                type: res.ok ? 'ok' : 'err',
                                text:
                                  res.ok && res.otpCode
                                    ? `OTP Telegram untuk ${user.name}: ${res.otpCode} — ${res.instruction}`
                                    : res.error || 'Gagal membuat OTP Telegram.',
                              });
                            }}
                            className="px-2 py-0.5 text-[11px] font-medium btn-glass rounded"
                          >
                            OTP TG
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      {canManageActivation ? (
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {onGeneratePasswordResetCode && (
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await onGeneratePasswordResetCode(user);
                                if (res.ok && res.resetCode) {
                                  setLatestReset({
                                    userName: user.name,
                                    campusId: user.campusId,
                                    resetCode: res.resetCode,
                                    copied: false,
                                  });
                                }
                                setFeedback({
                                  type: res.ok ? 'ok' : 'err',
                                  text:
                                    res.ok && res.instruction
                                      ? res.instruction
                                      : res.error || 'Gagal membuat kode reset password.',
                                });
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium btn-glass-gold rounded-md whitespace-nowrap"
                              title="Buat kode sekali pakai untuk atur/reset password ID kampus"
                            >
                              <KeyRound className="w-3 h-3" />
                              Kode Reset
                            </button>
                          )}
                          {user.accountStatus === 'PENDING_ACTIVATION' ? (
                            <button
                              type="button"
                              onClick={() => onActivateUser(user.uid)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-emerald-600 text-white rounded-md hover:bg-emerald-500 whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Aktivasi Akun
                            </button>
                          ) : user.accountStatus === 'ACTIVE' && user.role !== 'SUPER_ADMIN' ? (
                            <button
                              type="button"
                              onClick={() => onSetAccountStatus(user.uid, 'SUSPENDED')}
                              className="px-2.5 py-1.5 text-xs font-medium btn-glass rounded-md whitespace-nowrap"
                            >
                              Tangguhkan
                            </button>
                          ) : user.accountStatus === 'SUSPENDED' ? (
                            <button
                              type="button"
                              onClick={() => onSetAccountStatus(user.uid, 'ACTIVE')}
                              className="px-2.5 py-1.5 text-xs font-medium border border-emerald-400/35 text-emerald-200 bg-emerald-500/15 rounded-md hover:bg-emerald-500/25 whitespace-nowrap"
                            >
                              Aktifkan Kembali
                            </button>
                          ) : (
                            <span className="text-xs text-slate-500">—</span>
                          )}
                          {onUpdateUserProfile && (
                            <button
                              type="button"
                              onClick={() => {
                                setModalError(null);
                                setEditUserTarget(user);
                                setEuCampusId(user.campusId);
                                setEuCampusIdType(user.campusIdType);
                                setEuName(user.name);
                                setEuEmail(user.email);
                                setEuUnit(user.unit);
                                setEuRole(user.role);
                              }}
                              className="p-1.5 btn-glass rounded-md"
                              aria-label={`Edit ${user.name}`}
                              title="Edit profil pengguna"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {onDeleteUser &&
                            user.uid !== currentUserUid &&
                            user.email.toLowerCase() !== 'sarprasunikhams@gmail.com' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setModalError(null);
                                  setDeleteUserTarget(user);
                                }}
                                className="p-1.5 border border-rose-400/35 bg-rose-500/10 text-rose-300 rounded-md hover:bg-rose-500/20"
                                aria-label={`Hapus ${user.name}`}
                                title="Hapus pengguna"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-500">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Demo User Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateDemo}
            className="glass-modal rounded-xl max-w-lg w-full overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-emerald-500/15 flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-white">
                Tambah Pengguna Kampus
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-sm">
              {modalError && (
                <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-200">
                  {modalError}
                </div>
              )}
              <p className="text-xs text-slate-300/80">
                Pengguna baru didaftarkan menggunakan identitas kampus (NIM/NIDN/NIY) dengan status awal <strong className="text-amber-200">Menunggu Aktivasi</strong>.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Jenis ID</label>
                  <select
                    value={campusIdType}
                    onChange={(e) => setCampusIdType(e.target.value as CampusIdType)}
                    className="w-full h-9 px-3 glass-input rounded-lg text-sm"
                  >
                    <option value="NIM">NIM</option>
                    <option value="NIDN">NIDN</option>
                    <option value="NIY">NIY</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-300 mb-1">Nomor ID Kampus</label>
                  <input
                    required
                    value={campusId}
                    onChange={(e) => setCampusId(e.target.value)}
                    placeholder="Contoh: 2025104088"
                    className="w-full h-9 px-3 glass-input rounded-lg font-mono text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Nama Lengkap</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Rizky Pratama"
                  className="w-full h-9 px-3 glass-input rounded-lg text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Email Kampus</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nama@mhs.unikhams.ac.id"
                    className="w-full h-9 px-3 glass-input rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Peran Awal</label>
                  <select
                    value={demoRole}
                    onChange={(e) =>
                      setDemoRole(
                        e.target.value as 'MAHASISWA' | 'DOSEN' | 'STAF' | 'PETUGAS_SARPRAS'
                      )
                    }
                    className="w-full h-9 px-3 glass-input rounded-lg text-sm"
                  >
                    <option value="MAHASISWA">Mahasiswa</option>
                    <option value="DOSEN">Dosen</option>
                    <option value="STAF">Pegawai / Staf</option>
                    <option value="PETUGAS_SARPRAS">Petugas SARPRAS</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Unit / Prodi / Ormawa</label>
                <input
                  required
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder="Contoh: Prodi Informatika"
                  className="w-full h-9 px-3 glass-input rounded-lg text-sm"
                />
              </div>
            </div>
            <div className="px-6 py-3 bg-emerald-950/40 border-t border-emerald-500/15 flex justify-end gap-2">
              <button
                type="button"
                disabled={userBusy}
                onClick={() => setShowAddModal(false)}
                className="px-4 py-2 text-xs font-medium btn-glass rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={userBusy}
                className="px-4 py-2 text-xs font-semibold btn-gold rounded-lg disabled:opacity-50"
              >
                {userBusy ? 'Menyimpan...' : 'Simpan Pengguna'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit User Profile Modal */}
      {editUserTarget && onUpdateUserProfile && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (userBusy) return;
              setUserBusy(true);
              setModalError(null);
              try {
                const res = await onUpdateUserProfile(editUserTarget.uid, {
                  campusId: euCampusId.trim(),
                  campusIdType: euCampusIdType,
                  name: euName.trim(),
                  email: euEmail.trim().toLowerCase(),
                  unit: euUnit.trim(),
                  ...(canChangeRole ? { role: euRole } : {}),
                });
                if (!res.ok) {
                  setModalError(res.message);
                  return;
                }
                setFeedback({ type: 'ok', text: res.message });
                setEditUserTarget(null);
              } finally {
                setUserBusy(false);
              }
            }}
            className="glass-modal rounded-xl max-w-lg w-full overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-emerald-500/15 flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-white">
                Edit Profil Pengguna ({editUserTarget.name})
              </h3>
              <button
                type="button"
                onClick={() => setEditUserTarget(null)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-sm">
              {modalError && (
                <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-200">
                  {modalError}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Jenis ID</label>
                  <select
                    value={euCampusIdType}
                    onChange={(e) => setEuCampusIdType(e.target.value as CampusIdType)}
                    className="w-full h-9 px-3 glass-input rounded-lg text-sm"
                  >
                    <option value="NIM">NIM</option>
                    <option value="NIDN">NIDN</option>
                    <option value="NIY">NIY</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-300 mb-1">Nomor ID Kampus</label>
                  <input
                    required
                    value={euCampusId}
                    onChange={(e) => setEuCampusId(e.target.value)}
                    className="w-full h-9 px-3 glass-input rounded-lg font-mono text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Nama Lengkap</label>
                <input
                  required
                  value={euName}
                  onChange={(e) => setEuName(e.target.value)}
                  className="w-full h-9 px-3 glass-input rounded-lg text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Email Kampus</label>
                  <input
                    type="email"
                    required
                    value={euEmail}
                    onChange={(e) => setEuEmail(e.target.value)}
                    className="w-full h-9 px-3 glass-input rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Unit / Prodi</label>
                  <input
                    required
                    value={euUnit}
                    onChange={(e) => setEuUnit(e.target.value)}
                    className="w-full h-9 px-3 glass-input rounded-lg text-sm"
                  />
                </div>
              </div>
              {canChangeRole && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Peran Akun</label>
                  <select
                    value={euRole}
                    onChange={(e) => setEuRole(e.target.value as UserRole)}
                    className="w-full h-9 px-3 glass-input rounded-lg text-sm"
                  >
                    <option value="MAHASISWA">Mahasiswa</option>
                    <option value="DOSEN">Dosen</option>
                    <option value="STAF">Staf</option>
                    <option value="PETUGAS_SARPRAS">Petugas SARPRAS</option>
                    <option value="ADMIN_SARPRAS">Admin SARPRAS</option>
                    <option value="PIMPINAN">Pimpinan</option>
                    <option value="SUPER_ADMIN">Super Admin</option>
                  </select>
                </div>
              )}
            </div>
            <div className="px-6 py-3 bg-emerald-950/40 border-t border-emerald-500/15 flex justify-end gap-2">
              <button
                type="button"
                disabled={userBusy}
                onClick={() => setEditUserTarget(null)}
                className="px-4 py-2 text-xs font-medium btn-glass rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={userBusy}
                className="px-4 py-2 text-xs font-semibold btn-gold rounded-lg disabled:opacity-50"
              >
                {userBusy ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete User Confirmation Modal */}
      {deleteUserTarget && onDeleteUser && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-modal rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-base font-display font-bold text-white">
                  Hapus Akun {deleteUserTarget.name}?
                </h3>
                <p className="text-xs text-slate-300/80">
                  Akun <strong className="text-white">{deleteUserTarget.campusIdType} {deleteUserTarget.campusId}</strong> ({deleteUserTarget.email}) akan dihapus dari direktori dan akses login kampus.
                </p>
              </div>
            </div>
            {modalError && (
              <div className="p-3 rounded-lg border border-rose-400/35 bg-rose-500/15 text-xs text-rose-200">
                {modalError}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={userBusy}
                onClick={() => setDeleteUserTarget(null)}
                className="px-4 py-2 text-xs font-medium btn-glass rounded-lg"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={userBusy}
                onClick={async () => {
                  if (userBusy) return;
                  setUserBusy(true);
                  setModalError(null);
                  try {
                    const res = await onDeleteUser(deleteUserTarget.uid);
                    if (!res.ok) {
                      setModalError(res.message);
                      return;
                    }
                    setFeedback({ type: 'ok', text: res.message });
                    setDeleteUserTarget(null);
                  } finally {
                    setUserBusy(false);
                  }
                }}
                className="px-4 py-2 text-xs font-medium bg-rose-700 text-white rounded-lg hover:bg-rose-600 disabled:opacity-50"
              >
                {userBusy ? 'Menghapus...' : 'Ya, Hapus Akun'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
