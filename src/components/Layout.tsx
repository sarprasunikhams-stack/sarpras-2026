import React, { useState } from 'react';
import {
  BarChart3,
  CalendarClock,
  ClipboardList,
  KeyRound,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Package,
  PackagePlus,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { CampusUser, DashboardRole, NavSection } from '../types/sarpras';
import { CAMPUS_IDENTITY } from '../config/campusIdentity';
import { canAccessSection } from '../utils/navigationAccess';
import { roleLabel } from './StatusText';

interface LayoutProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  activeRole: DashboardRole;
  onChangeRole: (role: DashboardRole) => void;
  pendingBorrowCount: number;
  pendingBookingCount: number;
  pendingProcurementCount: number;
  openDamageCount: number;
  authMode: 'SUPABASE' | 'CAMPUS_ID' | 'LOCAL_PREVIEW';
  currentUserProfile: CampusUser | null;
  onSignOut?: () => void;
  onSwitchToAuth?: () => void;
  onOpenPasswordModal?: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS: { id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', label: 'Ringkasan', icon: LayoutDashboard },
  { id: 'borrowings', label: 'Peminjaman', icon: ClipboardList },
  { id: 'rooms', label: 'Booking Ruangan', icon: CalendarClock },
  { id: 'assets', label: 'Master Aset', icon: Package },
  { id: 'procurement', label: 'Pengadaan Barang', icon: PackagePlus },
  { id: 'damage', label: 'Laporan Kerusakan', icon: Wrench },
  { id: 'users', label: 'Pengguna', icon: Users },
  { id: 'reports', label: 'Laporan & Audit', icon: BarChart3 },
];

const SECTION_TITLES: Record<NavSection, string> = {
  overview: 'Ringkasan Operasional',
  borrowings: 'Peminjaman Barang',
  rooms: 'Booking Ruangan',
  assets: 'Master Aset & Inventaris',
  procurement: 'Pengadaan Barang Baru',
  damage: 'Laporan Kerusakan',
  users: 'Manajemen Pengguna',
  reports: 'Laporan & Log Audit',
};

export function Layout({
  activeSection,
  onSelectSection,
  activeRole,
  onChangeRole,
  pendingBorrowCount,
  pendingBookingCount,
  pendingProcurementCount,
  openDamageCount,
  authMode,
  currentUserProfile,
  onSignOut,
  onSwitchToAuth,
  onOpenPasswordModal,
  children,
}: LayoutProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const visibleNavItems = NAV_ITEMS.filter((item) => canAccessSection(activeRole, item.id));

  const getCountForSection = (id: NavSection): number | null => {
    if (id === 'borrowings' && pendingBorrowCount > 0) return pendingBorrowCount;
    if (id === 'rooms' && pendingBookingCount > 0) return pendingBookingCount;
    if (id === 'procurement' && pendingProcurementCount > 0) return pendingProcurementCount;
    if (id === 'damage' && openDamageCount > 0) return openDamageCount;
    return null;
  };

  const canSwitchSimRole =
    authMode === 'LOCAL_PREVIEW' || currentUserProfile?.role === 'SUPER_ADMIN';

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full glass-sidebar">
      <div className="min-h-14 py-3 flex items-center justify-between gap-2.5 px-4 border-b border-emerald-500/15 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-emerald-950/90 border border-amber-400/35 p-1 flex items-center justify-center shrink-0 shadow-[0_0_12px_rgba(245,158,11,0.16)]">
            <img
              src="/assets/aistudio/Potrait_Logo_alt_3_76dc6474.png"
              alt="Logo UNIKHAMS"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </div>
          <div className="min-w-0">
            <div className="font-display font-bold text-sm tracking-tight text-amber-200 whitespace-nowrap">
              {CAMPUS_IDENTITY.shortBrand}
            </div>
            <div className="text-[11px] font-medium text-emerald-200/70 leading-tight truncate">
              {CAMPUS_IDENTITY.name}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 text-emerald-200/70 hover:text-amber-200 rounded-md shrink-0"
          aria-label="Tutup menu navigasi"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1.5" aria-label="Menu Utama">
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          const count = getCountForSection(item.id);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-all whitespace-nowrap ${
                isActive
                  ? 'glass-nav-active'
                  : 'text-slate-300/85 hover:text-emerald-100 hover:bg-emerald-500/10 border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-amber-300' : 'text-emerald-300/75'}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {count !== null && (
                <span
                  title={
                    item.id === 'borrowings'
                      ? 'Jumlah permohonan peminjaman menunggu persetujuan'
                      : item.id === 'rooms'
                        ? 'Jumlah booking ruangan menunggu persetujuan'
                        : item.id === 'procurement'
                          ? 'Jumlah usulan pengadaan menunggu ACC'
                          : 'Jumlah laporan kerusakan yang belum ditutup'
                  }
                  className={`px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums ${
                    isActive
                      ? 'bg-amber-400/20 text-amber-200 border border-amber-300/40'
                      : 'bg-amber-500/12 text-amber-300 border border-amber-400/30 font-semibold'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-emerald-500/15 text-xs text-slate-300/80 space-y-2.5 shrink-0">
        {authMode !== 'LOCAL_PREVIEW' && currentUserProfile ? (
          <>
            <div className="space-y-0.5">
              <div className="font-semibold text-slate-100 truncate">{currentUserProfile.name}</div>
              <div className="text-[11px] font-mono text-emerald-300/80 truncate">
                {currentUserProfile.campusIdType} {currentUserProfile.campusId}
              </div>
              <div className="text-[11px] text-slate-400 truncate">{currentUserProfile.unit}</div>
            </div>
            <div className="space-y-1.5 pt-1">
              {onOpenPasswordModal && (
                <button
                  type="button"
                  onClick={onOpenPasswordModal}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium btn-glass-gold rounded-lg"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  {currentUserProfile.authMethod === 'CAMPUS_PASSWORD' ||
                  currentUserProfile.authMethod === 'HYBRID'
                    ? 'Ubah Password'
                    : 'Set Password Kampus'}
                </button>
              )}
              {onSignOut && (
                <button
                  type="button"
                  onClick={onSignOut}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium btn-glass rounded-lg"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Keluar
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="space-y-0.5">
              <div className="font-semibold text-slate-100">Mode Pratinjau</div>
              <div className="text-[11px] text-emerald-300/80">{roleLabel(activeRole)}</div>
            </div>
            {onSwitchToAuth && (
              <button
                type="button"
                onClick={onSwitchToAuth}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium btn-gold rounded-lg"
              >
                <LogIn className="w-3.5 h-3.5" />
                Masuk Akun Kampus
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex text-slate-100">
      <a className="skip-link" href="#main-content">
        Lewati ke konten utama
      </a>
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen no-print">
        {renderSidebarContent()}
      </aside>

      {/* Mobile / Tablet Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10">{renderSidebarContent()}</div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-14 glass-topbar px-4 sm:px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-emerald-200 hover:text-amber-200 rounded-md"
              aria-label="Buka menu navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden md:inline text-amber-300/80 truncate max-w-[260px]">
                {CAMPUS_IDENTITY.name}
              </span>
              <span className="hidden md:inline text-emerald-500/50" aria-hidden="true">
                /
              </span>
              <h1 className="font-display font-semibold text-amber-300 truncate">
                {SECTION_TITLES[activeSection]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {canSwitchSimRole ? (
              <select
                id="role-switcher"
                aria-label="Peran tampilan aktif"
                value={activeRole}
                onChange={(e) => onChangeRole(e.target.value as DashboardRole)}
                className="h-8 px-3 text-xs font-medium bg-amber-500/12 border border-amber-400/35 rounded-lg text-amber-200 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
              >
                <option value="ADMIN_SARPRAS">{roleLabel('ADMIN_SARPRAS')}</option>
                <option value="PETUGAS_SARPRAS">{roleLabel('PETUGAS_SARPRAS')}</option>
                <option value="PIMPINAN">{roleLabel('PIMPINAN')}</option>
                <option value="SUPER_ADMIN">{roleLabel('SUPER_ADMIN')}</option>
                <option value="DOSEN">{roleLabel('DOSEN')}</option>
                <option value="MAHASISWA">{roleLabel('MAHASISWA')}</option>
                <option value="STAF">{roleLabel('STAF')}</option>
              </select>
            ) : (
              <span
                aria-label="Status peran akun"
                className="px-3 py-1 rounded-lg bg-amber-500/12 border border-amber-400/35 text-xs font-medium text-amber-200 whitespace-nowrap"
              >
                {roleLabel(currentUserProfile?.role ?? activeRole)}
              </span>
            )}
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1320px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
