import { useCallback, useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import {
  INITIAL_ASSETS,
  INITIAL_ASSET_ITEMS,
  INITIAL_AUDIT_LOGS,
  INITIAL_BOOKINGS,
  INITIAL_BORROW_REQUESTS,
  INITIAL_DAMAGE_REPORTS,
  INITIAL_PROCUREMENT_REQUESTS,
  INITIAL_ROOMS,
  INITIAL_SLOT_LOCKS,
  INITIAL_USERS,
} from './data/mockData';
import { CAMPUS_IDENTITY } from './config/campusIdentity';
import { getSupabaseStatus, hydrateSupabaseConfigFromServer } from './supabase';
import {
  OperationalSnapshotPayload,
  SupabaseAuthSession,
  addAssetItemOnServer,
  addAssetOnServer,
  addRoomOnServer,
  appendAuditLogOnServer,
  approveBookingOnServer,
  approveBorrowOnServer,
  assignDamageStaffOnServer,
  bindCampusPassword,
  bootstrapSupabaseUserProfile,
  cancelBookingOnServer,
  changeCampusPassword,
  checkInBookingOnServer,
  claimCampusBootstrapPassword,
  commitImportBatchOnServer,
  completeBookingOnServer,
  createBookingOnServer,
  createBorrowOnServer,
  createDamageOnServer,
  createDemoUserOnServer,
  createProcurementOnServer,
  decideProcurementOnServer,
  deleteAssetItemOnServer,
  deleteAssetOnServer,
  deleteBookingOnServer,
  deleteBorrowOnServer,
  deleteCampusUserOnServer,
  deleteDamageOnServer,
  deleteProcurementOnServer,
  deleteRoomOnServer,
  dispatchChannelNotification,
  exportBackupWithServer,
  fetchCampusBootstrapStatus,
  fetchOperationalSnapshot,
  fetchQrTicketById,
  handoverBorrowOnServer,
  loginWithCampusId,
  mutateAssetOnServer,
  realizeProcurementOnServer,
  registerWithCampusId,
  rejectBookingOnServer,
  rejectBorrowOnServer,
  renewBorrowQrTicketOnServer,
  requestAdminResetCode,
  requestChannelOtpChallenge,
  rescheduleBookingOnServer,
  resetPasswordWithCode,
  restoreMasterBackupOnServer,
  returnBorrowOnServer,
  revokeQrTicketOnServer,
  saveAssetMasterRefsOnServer,
  signInWithSupabaseGoogle,
  signOutSupabaseSession,
  subscribeSupabaseAuthSession,
  subscribeSupabaseOpsRealtime,
  toggleUserChannelOnServer,
  updateAssetItemOnServer,
  updateAssetOnServer,
  updateBookingOnServer,
  updateBorrowOnServer,
  updateCampusAccountStatusOnServer,
  updateCampusUserProfileOnServer,
  updateDamageProgressOnServer,
  updateDamageOnServer,
  updateProcurementOnServer,
  updateRoomOnServer,
  updateRoomStatusOnServer,
  verifyImportWithServer,
  verifyRestoreBackupWithServer,
  verifySessionWithServer,
} from './services/sarprasBackendService';
import {
  AccountStatus,
  Asset,
  AssetCondition,
  AssetItem,
  AssetMasterRefKind,
  AssetMasterRefs,
  AssetMovement,
  AssetStatus,
  AuditLogEntry,
  BorrowRequest,
  BorrowTransaction,
  CampusIdType,
  CampusUser,
  DamageReport,
  DamageStatus,
  DamageUrgency,
  DashboardRole,
  NavSection,
  ProcurementRequest,
  QrTicket,
  Room,
  RoomBooking,
  RoomSlotLock,
  RoomStatus,
  UserRole,
} from './types/sarpras';
import { Layout } from './components/Layout';
import { LoginView, PendingActivationView } from './components/LoginView';
import { OverviewDashboard } from './components/OverviewDashboard';
import { BorrowingsView } from './components/BorrowingsView';
import { RoomsView } from './components/RoomsView';
import { AssetsView } from './components/AssetsView';
import { ProcurementView } from './components/ProcurementView';
import { DamageReportsView } from './components/DamageReportsView';
import { ImportDataView, ImportServerVerificationPayload } from './components/ImportDataView';
import { UsersView } from './components/UsersView';
import { ReportsAuditView } from './components/ReportsAuditView';
import { roleLabel } from './components/StatusText';
import type { SarprasBackupBundle } from './utils/backupReportEngine';
import {
  seedAssetMasterRefs,
  validateAndBuildAssetMutation,
} from './utils/assetMasterEngine';
import {
  buildOfficialBorrowLetterNo,
  generateRandomQrToken,
  sha256Hex,
} from './utils/borrowTransactionEngine';
import {
  ProcurementDraftInput,
  buildProcurementNo,
  buildProcurementProposalLetterNo,
  canRealizeProcurementRole,
  canRecordProcurementDecisionRole,
  validateProcurementPayload,
} from './utils/procurementEngine';
import {
  buildSlotLockDocId,
  executeCheckInBookingTx,
  executeCompleteBookingTx,
  expandTimeRangeToSlotKeys,
} from './utils/roomBookingEngine';
import {
  ImportType,
  buildImportedAssetsFromRows,
} from './utils/importEngine';
import {
  normalizeRoomPhotoUrl,
  validateAssetItemPayload,
  validateAssetPayload,
  validateBookingPayload,
  validateBorrowPayload,
  validateDamageReportPayload,
  validateDemoUserPayload,
  validateRoomPayload,
  verifyQrTicketToken,
} from './utils/validators';

const IS_PROD_BUILD = Boolean((import.meta as { env?: { PROD?: boolean } }).env?.PROD);
const CAMPUS_SESSION_STORAGE_KEY = 'sarpras_campus_session_token';

function nowTimestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function mapRoleToDashboard(role: UserRole): DashboardRole {
  if (
    role === 'MAHASISWA' ||
    role === 'DOSEN' ||
    role === 'STAF' ||
    role === 'ADMIN_SARPRAS' ||
    role === 'PETUGAS_SARPRAS' ||
    role === 'PIMPINAN' ||
    role === 'SUPER_ADMIN'
  ) {
    return role;
  }
  return 'MAHASISWA';
}

export default function App() {
  // Auth & Mode State
  const [authReady, setAuthReady] = useState(false);
  const [supabaseClientConfigured, setSupabaseClientConfigured] = useState(() =>
    getSupabaseStatus().configured
  );
  const [supabaseAuthSession, setSupabaseAuthSession] = useState<SupabaseAuthSession | null>(null);
  const [campusSession, setCampusSession] = useState<{
    token: string;
    expiresAtIso: string;
    profile: CampusUser;
  } | null>(null);
  const [currentUserProfile, setCurrentUserProfile] = useState<CampusUser | null>(null);
  const [localPreviewMode, setLocalPreviewMode] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Standar Login ID Kampus UI State
  const [loginTab, setLoginTab] = useState<'LOGIN' | 'REGISTER' | 'RESET' | 'BOOTSTRAP'>('LOGIN');
  const [bootstrapStatus, setBootstrapStatus] = useState<{
    bootstrapPasswordConfigured: boolean;
    requiresEnvPasscode: boolean;
  }>({ bootstrapPasswordConfigured: true, requiresEnvPasscode: false });
  const [campusAuthBusy, setCampusAuthBusy] = useState(false);
  const [campusAuthNotice, setCampusAuthNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [loginCampusId, setLoginCampusId] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [regCategory, setRegCategory] = useState<'MAHASISWA' | 'DOSEN' | 'STAF'>('MAHASISWA');
  const [regCampusId, setRegCampusId] = useState('');
  const [regName, setRegName] = useState('');
  const [regUnit, setRegUnit] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [resetCampusId, setResetCampusId] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [bootCampusId, setBootCampusId] = useState('NIY-2017008');
  const [bootPassword, setBootPassword] = useState('');
  const [bootPasscode, setBootPasscode] = useState('');

  // Password Bind / Change Modal State
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [pwModalCurrent, setPwModalCurrent] = useState('');
  const [pwModalNew, setPwModalNew] = useState('');
  const [pwModalConfirm, setPwModalConfirm] = useState('');
  const [pwModalCampusId, setPwModalCampusId] = useState('');
  const [pwModalCampusIdType, setPwModalCampusIdType] = useState<CampusIdType>('NIY');
  const [pwModalBusy, setPwModalBusy] = useState(false);
  const [pwModalStatus, setPwModalStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Navigation & Role View
  const [activeSection, setActiveSection] = useState<NavSection>('overview');
  const [importDrawerType, setImportDrawerType] = useState<ImportType | null>(null);
  const [activeRole, setActiveRole] = useState<DashboardRole>('ADMIN_SARPRAS');
  const [selectedBorrowId, setSelectedBorrowId] = useState<string | null>('req_1001');
  const [selectedProcurementId, setSelectedProcurementId] = useState<string | null>('pgd_401');

  const navigateToSection = useCallback((section: NavSection) => {
    setImportDrawerType(null);
    setActiveSection(section);
  }, []);
  const [users, setUsers] = useState<CampusUser[]>(() => (IS_PROD_BUILD ? [] : INITIAL_USERS));
  const [assets, setAssets] = useState<Asset[]>(() => (IS_PROD_BUILD ? [] : INITIAL_ASSETS));
  const [assetItems, setAssetItems] = useState<AssetItem[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_ASSET_ITEMS
  );
  const [borrowRequests, setBorrowRequests] = useState<BorrowRequest[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_BORROW_REQUESTS
  );
  const [borrowTransactionsByReq, setBorrowTransactionsByReq] = useState<Record<string, BorrowTransaction>>({});
  const [qrTicketsById, setQrTicketsById] = useState<Record<string, QrTicket>>({});
  const [rooms, setRooms] = useState<Room[]>(() => (IS_PROD_BUILD ? [] : INITIAL_ROOMS));
  const [bookings, setBookings] = useState<RoomBooking[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_BOOKINGS
  );
  const [slotLocks, setSlotLocks] = useState<RoomSlotLock[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_SLOT_LOCKS
  );
  const [damageReports, setDamageReports] = useState<DamageReport[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_DAMAGE_REPORTS
  );
  const [procurements, setProcurements] = useState<ProcurementRequest[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_PROCUREMENT_REQUESTS
  );
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(() =>
    IS_PROD_BUILD ? [] : INITIAL_AUDIT_LOGS
  );
  const [assetMovements, setAssetMovements] = useState<AssetMovement[]>([]);
  const [storedAssetMasterRefs, setStoredAssetMasterRefs] = useState<AssetMasterRefs | null>(() => {
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem('sarpras_asset_master_refs_v1');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<AssetMasterRefs>;
      return {
        categories: Array.isArray(parsed.categories) ? parsed.categories : [],
        pics: Array.isArray(parsed.pics) ? parsed.pics : [],
        rooms: Array.isArray(parsed.rooms) ? parsed.rooms : [],
      };
    } catch {
      return null;
    }
  });

  const effectiveAssetMasterRefs = useMemo(
    () =>
      seedAssetMasterRefs({
        assets,
        rooms,
        users,
        stored: storedAssetMasterRefs,
      }),
    [assets, rooms, users, storedAssetMasterRefs]
  );

  const isSupabaseGoogleActive = Boolean(
    supabaseAuthSession && currentUserProfile?.accountStatus === 'ACTIVE' && !localPreviewMode
  );
  const isCampusAuthActive = Boolean(
    !supabaseAuthSession && campusSession && currentUserProfile?.accountStatus === 'ACTIVE' && !localPreviewMode
  );
  const isBackendAuthenticated = isSupabaseGoogleActive || isCampusAuthActive;
  const activeCredential: string | null = supabaseAuthSession
    ? supabaseAuthSession.accessToken
    : campusSession
      ? campusSession.token
      : null;

  const applyOperationalSnapshot = useCallback((snapshot: OperationalSnapshotPayload) => {
    setUsers(snapshot.users);
    setAssets(snapshot.assets);
    setAssetItems(snapshot.assetItems);
    setAssetMovements(snapshot.assetMovements ?? []);
    if (snapshot.assetMasterRefs) {
      setStoredAssetMasterRefs(snapshot.assetMasterRefs);
    }
    setRooms(snapshot.rooms);
    setSlotLocks(snapshot.slotLocks);
    setBorrowRequests(snapshot.borrowRequests);
    setBorrowTransactionsByReq(snapshot.borrowTransactionsByReq ?? {});
    setQrTicketsById(snapshot.qrTicketsById ?? {});
    setBookings(snapshot.bookings);
    setDamageReports(snapshot.damageReports);
    setProcurements(snapshot.procurements);
    setAuditLogs(snapshot.auditLogs);
  }, []);

  const refreshOperationalSnapshot = useCallback(
    async (tokenOverride?: string) => {
      const token = tokenOverride ?? activeCredential;
      if (!token) return false;
      const res = await fetchOperationalSnapshot(token);
      if (res.ok && res.snapshot) {
        applyOperationalSnapshot(res.snapshot);
        return true;
      }
      return false;
    },
    [activeCredential, applyOperationalSnapshot]
  );

  const enterLocalPreview = useCallback(() => {
    if (!IS_PROD_BUILD) {
      setUsers(INITIAL_USERS);
      setAssets(INITIAL_ASSETS);
      setAssetItems(INITIAL_ASSET_ITEMS);
      setAssetMovements([]);
      setBorrowRequests(INITIAL_BORROW_REQUESTS);
      setBorrowTransactionsByReq({});
      setQrTicketsById({});
      setRooms(INITIAL_ROOMS);
      setBookings(INITIAL_BOOKINGS);
      setSlotLocks(INITIAL_SLOT_LOCKS);
      setDamageReports(INITIAL_DAMAGE_REPORTS);
      setProcurements(INITIAL_PROCUREMENT_REQUESTS);
      setAuditLogs(INITIAL_AUDIT_LOGS);
    }
    setLocalPreviewMode(true);
  }, []);

  // 1. Auth Readiness Gate, Campus Identity Title & Bootstrap Status
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = `${CAMPUS_IDENTITY.shortBrand} — ${CAMPUS_IDENTITY.name}`;
    }
    void fetchCampusBootstrapStatus().then((status) => {
      if (status.ok) {
        setBootstrapStatus({
          bootstrapPasswordConfigured: status.bootstrapPasswordConfigured,
          requiresEnvPasscode: status.requiresEnvPasscode,
        });
      }
    });
  }, []);

  useEffect(() => {
    let active = true;
    void hydrateSupabaseConfigFromServer().then((ok) => {
      if (active) setSupabaseClientConfigured(ok || getSupabaseStatus().configured);
    });

    const restoreCampusSession = async () => {
      try {
        const storedToken =
          typeof sessionStorage !== 'undefined'
            ? sessionStorage.getItem(CAMPUS_SESSION_STORAGE_KEY)
            : null;
        if (!storedToken) return false;
        const verify = await verifySessionWithServer(storedToken);
        if (!active) return false;
        if (verify.verified && verify.profile) {
          setCampusSession({
            token: storedToken,
            expiresAtIso: '',
            profile: verify.profile,
          });
          setCurrentUserProfile(verify.profile);
          setActiveRole(mapRoleToDashboard(verify.profile.role));
          setLocalPreviewMode(false);
          if (verify.profile.accountStatus === 'ACTIVE') {
            await refreshOperationalSnapshot(storedToken);
          }
          return true;
        }
        sessionStorage.removeItem(CAMPUS_SESSION_STORAGE_KEY);
      } catch {
        try {
          sessionStorage.removeItem(CAMPUS_SESSION_STORAGE_KEY);
        } catch {
          // ignore storage errors
        }
      }
      return false;
    };

    const unsubscribe = subscribeSupabaseAuthSession(async (session) => {
      if (!active) return;
      setSupabaseAuthSession(session);
      setAuthError(null);

      if (!session) {
        const restored = await restoreCampusSession();
        if (!restored && active) {
          setCampusSession((prev) => {
            if (!prev) {
              setCurrentUserProfile(null);
            }
            return prev;
          });
        }
        if (active) setAuthReady(true);
        return;
      }

      try {
        setCampusSession(null);
        try {
          sessionStorage.removeItem(CAMPUS_SESSION_STORAGE_KEY);
        } catch {
          // ignore
        }
        const bootRes = await bootstrapSupabaseUserProfile(session.accessToken);
        const verifyRes = await verifySessionWithServer(session.accessToken);
        const resolvedProfile = verifyRes.profile ?? bootRes.profile;
        if (!resolvedProfile) {
          throw new Error(
            bootRes.error || verifyRes.error || 'Gagal memuat profil pengguna dari Supabase.'
          );
        }
        if (!active) return;
        setCurrentUserProfile(resolvedProfile);
        setActiveRole(mapRoleToDashboard(resolvedProfile.role));
        setLocalPreviewMode(false);
        if (resolvedProfile.accountStatus === 'ACTIVE') {
          await refreshOperationalSnapshot(session.accessToken);
        }
      } catch (err) {
        if (active) {
          setAuthError(err instanceof Error ? err.message : 'Gagal memuat profil Supabase.');
        }
      } finally {
        if (active) setAuthReady(true);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [refreshOperationalSnapshot]);

  // 2. Backend Snapshot Sync & Supabase Realtime Subscription (when ACTIVE & non-preview)
  useEffect(() => {
    if (!authReady || !isBackendAuthenticated || !activeCredential) {
      return;
    }

    let disposed = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    void refreshOperationalSnapshot(activeCredential);

    const unsubscribeRealtime = subscribeSupabaseOpsRealtime(() => {
      if (disposed) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        if (!disposed) {
          void refreshOperationalSnapshot(activeCredential);
        }
      }, 350);
    });

    return () => {
      disposed = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      unsubscribeRealtime();
    };
  }, [authReady, isBackendAuthenticated, activeCredential, refreshOperationalSnapshot]);

  // Hydrate single QR ticket via backend endpoint when selecting a borrow request
  useEffect(() => {
    if (!isBackendAuthenticated || !activeCredential || !selectedBorrowId) return;
    const req = borrowRequests.find((r) => r.id === selectedBorrowId);
    if (!req || !req.qrTicketId || qrTicketsById[req.qrTicketId]) return;

    const ticketId = req.qrTicketId;
    void fetchQrTicketById(activeCredential, ticketId).then((ticket) => {
      if (ticket) {
        setQrTicketsById((prev) => ({ ...prev, [ticketId]: ticket }));
      }
    });
  }, [isBackendAuthenticated, activeCredential, selectedBorrowId, borrowRequests, qrTicketsById]);

  const hydratedBorrowRequests = useMemo(() => {
    if (!isBackendAuthenticated) return borrowRequests;
    return borrowRequests.map((req) => ({
      ...req,
      qrTicket: req.qrTicketId ? qrTicketsById[req.qrTicketId] ?? req.qrTicket : req.qrTicket,
      transaction: borrowTransactionsByReq[req.id] ?? req.transaction,
    }));
  }, [isBackendAuthenticated, borrowRequests, qrTicketsById, borrowTransactionsByReq]);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setCampusAuthNotice(null);
    try {
      await signInWithSupabaseGoogle();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Login Google melalui Supabase Auth dibatalkan atau gagal.'
      );
    }
  };

  const handleCampusLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setCampusAuthNotice(null);
    setCampusAuthBusy(true);
    try {
      const res = await loginWithCampusId({
        campusId: loginCampusId,
        password: loginPassword,
      });
      if (!res.ok || !res.token || !res.profile) {
        setAuthError(res.error || 'Login identitas kampus gagal.');
        return;
      }
      const verify = await verifySessionWithServer(res.token);
      const profile = verify.profile ?? res.profile;
      try {
        sessionStorage.setItem(CAMPUS_SESSION_STORAGE_KEY, res.token);
      } catch {
        // ignore storage errors
      }
      setCampusSession({
        token: res.token,
        expiresAtIso: res.expiresAtIso || '',
        profile,
      });
      setCurrentUserProfile(profile);
      setActiveRole(mapRoleToDashboard(profile.role));
      setLocalPreviewMode(false);
      setLoginPassword('');
    } finally {
      setCampusAuthBusy(false);
    }
  };

  const handleCampusRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setCampusAuthNotice(null);
    setCampusAuthBusy(true);
    const campusIdType: CampusIdType =
      regCategory === 'MAHASISWA' ? 'NIM' : regCategory === 'DOSEN' ? 'NIDN' : 'NIY';
    try {
      const res = await registerWithCampusId({
        campusId: regCampusId,
        campusIdType,
        category: regCategory,
        name: regName,
        unit: regUnit,
        email: regEmail.trim() || undefined,
        password: regPassword,
      });
      if (!res.ok) {
        setAuthError(res.error || 'Pendaftaran gagal.');
        return;
      }
      setCampusAuthNotice({
        type: 'ok',
        text:
          res.message ||
          'Pendaftaran berhasil dan berstatus Menunggu Aktivasi Admin SARPRAS.',
      });
      setRegCampusId('');
      setRegName('');
      setRegUnit('');
      setRegEmail('');
      setRegPassword('');
      setLoginTab('LOGIN');
    } finally {
      setCampusAuthBusy(false);
    }
  };

  const handleCampusResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setCampusAuthNotice(null);
    setCampusAuthBusy(true);
    try {
      const res = await resetPasswordWithCode({
        campusId: resetCampusId,
        resetCode,
        newPassword: resetNewPassword,
      });
      if (!res.ok) {
        setAuthError(res.error || 'Reset password gagal.');
        return;
      }
      setCampusAuthNotice({
        type: 'ok',
        text: res.message || 'Password berhasil diperbarui. Silakan login kembali.',
      });
      setLoginCampusId(resetCampusId);
      setResetCode('');
      setResetNewPassword('');
      setLoginTab('LOGIN');
    } finally {
      setCampusAuthBusy(false);
    }
  };

  const handleBootstrapSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setCampusAuthNotice(null);
    setCampusAuthBusy(true);
    try {
      const res = await claimCampusBootstrapPassword({
        campusId: bootCampusId,
        password: bootPassword,
        passcode: bootPasscode.trim() || undefined,
      });
      if (!res.ok) {
        setAuthError(res.error || 'Setup awal Super Admin gagal.');
        return;
      }
      setBootstrapStatus((prev) => ({ ...prev, bootstrapPasswordConfigured: true }));
      setCampusAuthNotice({
        type: 'ok',
        text: res.message || 'Password awal Super Admin berhasil ditetapkan. Silakan login.',
      });
      setLoginCampusId(bootCampusId);
      setBootPassword('');
      setBootPasscode('');
      setLoginTab('LOGIN');
    } finally {
      setCampusAuthBusy(false);
    }
  };

  const handleSignOutAll = async () => {
    try {
      sessionStorage.removeItem(CAMPUS_SESSION_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    setCampusSession(null);
    setLocalPreviewMode(false);
    setImportDrawerType(null);
    setActiveSection('overview');
    setShowPasswordModal(false);
    setAuthError(null);
    if (supabaseAuthSession) {
      await signOutSupabaseSession();
      setSupabaseAuthSession(null);
    }
    setCurrentUserProfile(null);
  };

  const handleOpenPasswordModal = () => {
    if (!currentUserProfile) return;
    setPwModalCurrent('');
    setPwModalNew('');
    setPwModalConfirm('');
    setPwModalCampusId(
      currentUserProfile.campusId.startsWith('UID-') ? '' : currentUserProfile.campusId
    );
    setPwModalCampusIdType(currentUserProfile.campusIdType);
    setPwModalStatus(null);
    setShowPasswordModal(true);
  };

  const handleSubmitPasswordModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCredential || !currentUserProfile) return;
    if (pwModalNew !== pwModalConfirm) {
      setPwModalStatus({ type: 'err', text: 'Konfirmasi password baru tidak sama.' });
      return;
    }

    setPwModalBusy(true);
    setPwModalStatus(null);
    try {
      const hasExistingPassword =
        currentUserProfile.authMethod === 'CAMPUS_PASSWORD' ||
        currentUserProfile.authMethod === 'HYBRID';

      if (hasExistingPassword && !isSupabaseGoogleActive) {
        const res = await changeCampusPassword(activeCredential, {
          currentPassword: pwModalCurrent,
          newPassword: pwModalNew,
        });
        if (!res.ok) {
          setPwModalStatus({ type: 'err', text: res.error || 'Gagal memperbarui password.' });
          return;
        }
        if (res.token && res.profile) {
          try {
            sessionStorage.setItem(CAMPUS_SESSION_STORAGE_KEY, res.token);
          } catch {
            // ignore storage errors
          }
          setCampusSession({
            token: res.token,
            expiresAtIso: res.expiresAtIso || '',
            profile: res.profile,
          });
          setCurrentUserProfile(res.profile);
        }
        setPwModalStatus({
          type: 'ok',
          text: res.message || 'Password berhasil diperbarui.',
        });
        setPwModalCurrent('');
        setPwModalNew('');
        setPwModalConfirm('');
        return;
      }

      if (hasExistingPassword && isSupabaseGoogleActive) {
        const res = await changeCampusPassword(activeCredential, {
          currentPassword: pwModalCurrent,
          newPassword: pwModalNew,
        });
        if (!res.ok) {
          setPwModalStatus({ type: 'err', text: res.error || 'Gagal memperbarui password.' });
          return;
        }
        if (res.profile) setCurrentUserProfile(res.profile);
        setPwModalStatus({
          type: 'ok',
          text: res.message || 'Password kampus berhasil diperbarui.',
        });
        setPwModalCurrent('');
        setPwModalNew('');
        setPwModalConfirm('');
        return;
      }

      const bindRes = await bindCampusPassword(activeCredential, {
        newPassword: pwModalNew,
        campusId: pwModalCampusId.trim() || undefined,
        campusIdType: pwModalCampusIdType,
      });
      if (!bindRes.ok || !bindRes.profile) {
        setPwModalStatus({
          type: 'err',
          text: bindRes.error || 'Gagal menautkan password ID kampus.',
        });
        return;
      }
      setCurrentUserProfile(bindRes.profile);
      setUsers((prev) => prev.map((u) => (u.uid === bindRes.profile!.uid ? bindRes.profile! : u)));
      setPwModalStatus({
        type: 'ok',
        text:
          bindRes.message ||
          'Password login ID kampus berhasil ditautkan ke akun Anda tanpa menghapus data lama.',
      });
      setPwModalNew('');
      setPwModalConfirm('');
    } finally {
      setPwModalBusy(false);
    }
  };

  const actorName = isBackendAuthenticated && currentUserProfile
    ? currentUserProfile.name
    : `${roleLabel(activeRole)} (Pratinjau)`;

  const appendLocalAudit = (
    action: string,
    entityType: AuditLogEntry['entityType'],
    entityId: string,
    summary: string
  ) => {
    const entry: AuditLogEntry = {
      id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorName,
      actorRole: activeRole,
      action,
      entityType,
      entityId,
      timestamp: nowTimestamp(),
      summary,
    };
    setAuditLogs((prev) => [entry, ...prev]);
  };

  // --- Borrowing Handlers ---
  const handleApproveBorrow = async (
    id: string,
    note: string
  ): Promise<{ ok: boolean; message: string }> => {
    const req = hydratedBorrowRequests.find((r) => r.id === id);
    if (!req) return { ok: false, message: 'Permohonan tidak ditemukan.' };
    if (req.status !== 'PENDING_REVIEW') {
      return { ok: false, message: 'Permohonan ini sudah diproses sebelumnya.' };
    }

    if (isBackendAuthenticated && activeCredential) {
      const res = await approveBorrowOnServer(activeCredential, id, note);
      if (res.ok && res.ticket) {
        const ticket = res.ticket;
        setQrTicketsById((prev) => ({ ...prev, [ticket.ticketId]: ticket }));
      }
      if (res.ok && (req.channelSource === 'WHATSAPP' || req.channelSource === 'TELEGRAM')) {
        void dispatchChannelNotification(activeCredential, {
          actorRole: activeRole,
          channel: req.channelSource,
          recipientUid: req.requesterUid,
          eventType: res.ticket ? 'QR_ISSUED' : 'BORROW_DECISION',
          summary: res.ticket
            ? `Permohonan ${req.requestNo} disetujui. Tiket QR ${res.ticket.ticketId} (${res.ticket.tokenPreview}, berlaku s.d. ${res.ticket.expiresAt}) siap ditunjukkan ke petugas SARPRAS.`
            : `Permohonan ${req.requestNo} disetujui. Tiket QR siap ditunjukkan ke petugas SARPRAS.`,
          idempotencyKey: `borrow_approve_${req.id}`,
          qrTicketId: res.ticket?.ticketId,
          qrToken: res.ticket?.tokenPreview,
          qrExpiresAt: res.ticket?.expiresAt,
          requestNo: req.requestNo,
          letterNo: res.letterNo,
        });
      }
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return { ok: res.ok, message: res.message };
    }

    for (const line of req.items) {
      const asset = assets.find((a) => a.id === line.assetId);
      if (!asset || asset.availableQty < line.qty) {
        return {
          ok: false,
          message: `Stok "${line.assetName}" tidak mencukupi (tersedia ${asset?.availableQty ?? 0}, diminta ${line.qty}).`,
        };
      }
    }

    setAssets((prev) =>
      prev.map((a) => {
        const requestedLine = req.items.find((i) => i.assetId === a.id);
        if (!requestedLine) return a;
        const nextQty = a.availableQty - requestedLine.qty;
        return {
          ...a,
          availableQty: nextQty,
          status: nextQty === 0 ? 'TIDAK_TERSEDIA' : 'DIPINJAM_SEBAGIAN',
        };
      })
    );

    const token = generateRandomQrToken();
    const tokenHash = await sha256Hex(token);
    const letterNo = buildOfficialBorrowLetterNo(50 + borrowRequests.length);
    const minValidExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 16)
      .replace('T', ' ');
    const safeExpiresAt = req.dueAt > minValidExpiry ? req.dueAt : minValidExpiry;

    setBorrowRequests((prev) =>
      prev.map((r) =>
        r.id === id
          ? {
              ...r,
              status: 'APPROVED',
              letterNo,
              decisionBy: actorName,
              decisionAt: nowTimestamp(),
              decisionReason: note,
              qrTicket: {
                ticketId: `TKT-${Math.floor(100000 + Math.random() * 900000)}`,
                tokenPreview: token,
                tokenHash,
                requestId: r.id,
                expiresAt: safeExpiresAt,
              },
            }
          : r
      )
    );

    appendLocalAudit(
      'SETUJUI_PEMINJAMAN',
      'PEMINJAMAN',
      req.requestNo,
      `Menyetujui ${req.requestNo}, mereservasi stok, menerbitkan surat ${letterNo} dan tiket QR Digital.`
    );

    return {
      ok: true,
      message: `Permohonan ${req.requestNo} disetujui. Surat resmi (${letterNo}) dan tiket QR telah diterbitkan.`,
    };
  };

  const handleRejectBorrow = async (id: string, reason: string) => {
    const req = hydratedBorrowRequests.find((r) => r.id === id);
    if (!req) return;
    if (isBackendAuthenticated && activeCredential) {
      const res = await rejectBorrowOnServer(activeCredential, id, reason);
      if (res.ok && (req.channelSource === 'WHATSAPP' || req.channelSource === 'TELEGRAM')) {
        void dispatchChannelNotification(activeCredential, {
          actorRole: activeRole,
          channel: req.channelSource,
          recipientUid: req.requesterUid,
          eventType: 'BORROW_DECISION',
          summary: `Permohonan ${req.requestNo} ditolak: ${reason}`,
          idempotencyKey: `borrow_reject_${req.id}`,
        });
      }
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return;
    }
    setBorrowRequests((prev) =>
      prev.map((r) =>
        r.id === id
          ? {
              ...r,
              status: 'REJECTED',
              decisionBy: actorName,
              decisionAt: nowTimestamp(),
              decisionReason: reason,
            }
          : r
      )
    );
    appendLocalAudit('TOLAK_PEMINJAMAN', 'PEMINJAMAN', req.requestNo, `Menolak ${req.requestNo}: ${reason}`);
  };

  const handleRevokeQrTicket = async (
    id: string,
    reason: string
  ): Promise<{ ok: boolean; message: string }> => {
    const req = hydratedBorrowRequests.find((r) => r.id === id);
    if (!req || !req.qrTicket) {
      return { ok: false, message: 'Tiket QR tidak ditemukan.' };
    }
    if (isBackendAuthenticated && activeCredential) {
      const res = await revokeQrTicketOnServer(activeCredential, id, reason);
      if (res.ok && res.revokedAt && req.qrTicketId) {
        const ticketId = req.qrTicketId;
        setQrTicketsById((prev) => ({
          ...prev,
          [ticketId]: { ...prev[ticketId], revokedAt: res.revokedAt },
        }));
      }
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return { ok: res.ok, message: res.message };
    }
    if (req.qrTicket.usedAt) {
      return { ok: false, message: 'Tiket QR sudah dipakai saat serah terima dan tidak dapat dicabut.' };
    }
    if (req.qrTicket.revokedAt) {
      return { ok: false, message: 'Tiket QR sudah dicabut sebelumnya.' };
    }
    const revokedAt = nowTimestamp();
    setBorrowRequests((prev) =>
      prev.map((r) =>
        r.id === id && r.qrTicket
          ? { ...r, qrTicket: { ...r.qrTicket, revokedAt } }
          : r
      )
    );
    appendLocalAudit(
      'CABUT_TIKET_QR',
      'PEMINJAMAN',
      req.requestNo,
      `Mencabut tiket QR ${req.qrTicket.ticketId}: ${reason}`
    );
    return {
      ok: true,
      message: `Tiket QR ${req.qrTicket.ticketId} dicabut dan akan ditolak saat pemindaian.`,
    };
  };

  const handleHandoverBorrow = async (
    id: string,
    qrCodeInput: string,
    conditionBefore: string
  ): Promise<{ ok: boolean; message: string }> => {
    const req = hydratedBorrowRequests.find((r) => r.id === id);
    if (!req) return { ok: false, message: 'Permohonan tidak ditemukan.' };

    if (isBackendAuthenticated && activeCredential) {
      const res = await handoverBorrowOnServer(activeCredential, id, qrCodeInput, conditionBefore);
      if (res.ok && res.usedAt && req.qrTicketId) {
        const ticketId = req.qrTicketId;
        setQrTicketsById((prev) => ({
          ...prev,
          [ticketId]: { ...prev[ticketId], usedAt: res.usedAt },
        }));
      }
      if (res.ok && res.transaction) {
        setBorrowTransactionsByReq((prev) => ({ ...prev, [req.id]: res.transaction! }));
      }
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return { ok: res.ok, message: res.message };
    }

    if (req.status !== 'APPROVED') {
      return { ok: false, message: `Serah terima ditolak karena status saat ini ${req.status}.` };
    }
    const now = nowTimestamp();
    const qrCheck = verifyQrTicketToken(req.qrTicket, qrCodeInput, now);
    if (!qrCheck.ok) {
      return { ok: false, message: qrCheck.error || 'Tiket QR tidak valid.' };
    }

    setBorrowRequests((prev) =>
      prev.map((r) =>
        r.id === id
          ? {
              ...r,
              status: 'HANDED_OVER',
              qrTicket: r.qrTicket ? { ...r.qrTicket, usedAt: now } : undefined,
              transaction: {
                id: `trx_${Date.now()}`,
                requestId: r.id,
                handoverAt: now,
                handoverBy: actorName,
                conditionBefore,
              },
            }
          : r
      )
    );

    appendLocalAudit(
      'SERAH_TERIMA_ASET',
      'PEMINJAMAN',
      req.requestNo,
      `Verifikasi QR ${req.qrTicket?.ticketId ?? ''} & mencatat serah terima. Kondisi awal: ${conditionBefore}`
    );

    return { ok: true, message: `Serah terima untuk ${req.requestNo} berhasil dicatat.` };
  };

  const handleReturnBorrow = async (
    id: string,
    conditionAfter: string,
    notes: string,
    qrCodeInput?: string
  ): Promise<{ ok: boolean; message: string }> => {
    const req = hydratedBorrowRequests.find((r) => r.id === id);
    if (!req) return { ok: false, message: 'Transaksi tidak ditemukan.' };

    if (isBackendAuthenticated && activeCredential) {
      const res = await returnBorrowOnServer(activeCredential, id, conditionAfter, notes, qrCodeInput);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    setAssets((prev) =>
      prev.map((a) => {
        const line = req.items.find((i) => i.assetId === a.id);
        if (!line) return a;
        const restored = Math.min(a.totalQty, a.availableQty + line.qty);
        return {
          ...a,
          availableQty: restored,
          status: restored === a.totalQty ? 'TERSEDIA' : 'DIPINJAM_SEBAGIAN',
          history: [
            {
              id: `his_${Date.now()}`,
              date: nowTimestamp(),
              type: 'PENGEMBALIAN',
              summary: `Dikembalikan ${line.qty} unit (${req.requestNo}). ${conditionAfter}`,
              actorName,
            },
            ...a.history,
          ],
        };
      })
    );

    setBorrowRequests((prev) =>
      prev.map((r) =>
        r.id === id
          ? {
              ...r,
              status: 'RETURNED',
              transaction: {
                ...(r.transaction ?? { id: `trx_${Date.now()}`, requestId: r.id }),
                returnAt: nowTimestamp(),
                returnBy: actorName,
                conditionAfter,
                missingOrDamageNotes: notes || undefined,
              },
            }
          : r
      )
    );

    appendLocalAudit(
      'PENGEMBALIAN_ASET',
      'PEMINJAMAN',
      req.requestNo,
      `Mencatat pengembalian ${req.requestNo} (${conditionAfter}) dan memulihkan stok tersedia.`
    );

    return { ok: true, message: `Pengembalian ${req.requestNo} selesai dicatat dan stok dipulihkan.` };
  };

  const handleCreateManualBorrow = async (payload: {
    requesterName: string;
    requesterCampusId: string;
    requesterIdType: 'NIM' | 'NIDN' | 'NIY';
    requesterUnit: string;
    assetId: string;
    qty: number;
    startAt: string;
    dueAt: string;
    purpose: string;
    usageLocation: string;
  }): Promise<{ ok: boolean; message: string }> => {
    const asset = assets.find((a) => a.id === payload.assetId);
    if (!asset) return { ok: false, message: 'Aset tidak valid.' };

    const check = validateBorrowPayload({
      requesterName: payload.requesterName,
      requesterCampusId: payload.requesterCampusId,
      requesterUnit: payload.requesterUnit,
      purpose: payload.purpose,
      usageLocation: payload.usageLocation,
      qty: payload.qty,
      availableQty: asset.availableQty,
    });
    if (!check.ok) {
      return { ok: false, message: check.error || 'Input tidak valid.' };
    }

    const reqNo = `PJM-2026-0${143 + borrowRequests.length}`;

    if (isBackendAuthenticated && activeCredential) {
      const res = await createBorrowOnServer(activeCredential, {
        requesterUid: currentUserProfile?.uid,
        requesterName: payload.requesterName,
        requesterCampusId: payload.requesterCampusId,
        requesterIdType: payload.requesterIdType,
        requesterUnit: payload.requesterUnit,
        channelSource: 'DASHBOARD_FALLBACK',
        assetId: payload.assetId,
        qty: payload.qty,
        startAt: payload.startAt,
        dueAt: payload.dueAt,
        purpose: payload.purpose,
        usageLocation: payload.usageLocation,
      });
      if (res.ok && res.request) {
        setSelectedBorrowId(res.request.id);
      }
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return { ok: res.ok, message: res.message };
    }

    const newReq: BorrowRequest = {
      id: `req_${Date.now()}`,
      requestNo: reqNo,
      requesterUid: `usr_manual_${Date.now()}`,
      requesterName: payload.requesterName,
      requesterCampusId: payload.requesterCampusId,
      requesterIdType: payload.requesterIdType,
      requesterUnit: payload.requesterUnit,
      channelSource: 'DASHBOARD_FALLBACK',
      items: [
        {
          assetId: asset.id,
          assetCode: asset.assetCode,
          assetName: asset.name,
          qty: payload.qty,
        },
      ],
      startAt: payload.startAt,
      dueAt: payload.dueAt,
      purpose: payload.purpose,
      usageLocation: payload.usageLocation,
      status: 'PENDING_REVIEW',
      createdAt: nowTimestamp(),
    };

    setBorrowRequests((prev) => [newReq, ...prev]);
    setSelectedBorrowId(newReq.id);
    appendLocalAudit('BUAT_PERMOHONAN_MANUAL', 'PEMINJAMAN', reqNo, `Menambahkan permohonan peminjaman untuk ${payload.requesterName}.`);
    return { ok: true, message: `Permohonan ${reqNo} masuk ke antrean menunggu persetujuan.` };
  };

  const handleHydrateQrTicket = async (ticketId: string): Promise<QrTicket | null> => {
    if (!ticketId) return null;
    if (qrTicketsById[ticketId]) return qrTicketsById[ticketId];
    if (!isBackendAuthenticated || !activeCredential) return null;
    const ticket = await fetchQrTicketById(activeCredential, ticketId);
    if (ticket) {
      setQrTicketsById((prev) => ({ ...prev, [ticketId]: ticket }));
    }
    return ticket;
  };

  const handleExtendQrTicket = async (
    borrowId: string
  ): Promise<{ ok: boolean; message: string; expiresAt?: string }> => {
    const req = hydratedBorrowRequests.find((r) => r.id === borrowId);
    if (!req) return { ok: false, message: 'Permohonan tidak ditemukan.' };
    const nextExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 16)
      .replace('T', ' ');

    if (isBackendAuthenticated && activeCredential) {
      const res = await renewBorrowQrTicketOnServer(activeCredential, borrowId);
      if (res.ok && res.expiresAt) {
        const tid = req.qrTicket?.ticketId ?? req.qrTicketId;
        if (tid) {
          setQrTicketsById((prev) =>
            prev[tid] ? { ...prev, [tid]: { ...prev[tid], expiresAt: res.expiresAt! } } : prev
          );
        }
        await refreshOperationalSnapshot(activeCredential);
      }
      return res;
    }

    if (!req.qrTicket) return { ok: false, message: 'Tiket QR belum diterbitkan.' };
    if (req.qrTicket.usedAt) return { ok: false, message: 'Tiket QR sudah dipakai.' };
    if (req.qrTicket.revokedAt) return { ok: false, message: 'Tiket QR sudah dicabut.' };

    setBorrowRequests((prev) =>
      prev.map((r) =>
        r.id === borrowId && r.qrTicket
          ? { ...r, qrTicket: { ...r.qrTicket, expiresAt: nextExpiresAt } }
          : r
      )
    );
    appendLocalAudit(
      'PERPANJANG_TIKET_QR',
      'PEMINJAMAN',
      req.requestNo,
      `Memperpanjang masa berlaku tiket QR ${req.qrTicket.ticketId} hingga ${nextExpiresAt}.`
    );
    return {
      ok: true,
      expiresAt: nextExpiresAt,
      message: `Masa berlaku tiket QR ${req.qrTicket.ticketId} diperpanjang hingga ${nextExpiresAt}.`,
    };
  };

  const handleUpdateBorrow = async (
    id: string,
    updates: {
      requesterName: string;
      requesterCampusId: string;
      requesterIdType: CampusIdType;
      requesterUnit: string;
      assetId: string;
      qty: number;
      startAt: string;
      dueAt: string;
      purpose: string;
      usageLocation: string;
      notes?: string;
    }
  ): Promise<{ ok: boolean; message: string }> => {
    const req = hydratedBorrowRequests.find((r) => r.id === id);
    if (!req) return { ok: false, message: 'Permohonan peminjaman tidak ditemukan.' };
    if (req.status === 'RETURNED' || req.status === 'REJECTED') {
      return { ok: false, message: 'Permohonan yang sudah selesai atau ditolak tidak dapat diedit.' };
    }
    const asset = assets.find((a) => a.id === updates.assetId) ?? assets[0];
    if (!asset) return { ok: false, message: 'Master aset tidak ditemukan.' };

    const check = validateBorrowPayload({
      requesterName: updates.requesterName,
      requesterCampusId: updates.requesterCampusId,
      requesterUnit: updates.requesterUnit,
      purpose: updates.purpose,
      usageLocation: updates.usageLocation,
      qty: updates.qty,
      availableQty: req.status === 'PENDING_REVIEW' ? asset.availableQty : undefined,
    });
    if (!check.ok) return { ok: false, message: check.error || 'Data perubahan tidak valid.' };

    const nextItems =
      req.status === 'PENDING_REVIEW'
        ? [{ assetId: asset.id, assetCode: asset.assetCode, assetName: asset.name, qty: updates.qty }]
        : req.items;

    if (isBackendAuthenticated && activeCredential) {
      const res = await updateBorrowOnServer(activeCredential, id, updates);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    setBorrowRequests((prev) =>
      prev.map((r) =>
        r.id === id
          ? r.status === 'PENDING_REVIEW'
            ? {
                ...r,
                requesterName: updates.requesterName.trim(),
                requesterCampusId: updates.requesterCampusId.trim(),
                requesterIdType: updates.requesterIdType,
                requesterUnit: updates.requesterUnit.trim(),
                items: nextItems,
                startAt: updates.startAt.trim(),
                dueAt: updates.dueAt.trim(),
                purpose: updates.purpose.trim(),
                usageLocation: updates.usageLocation.trim(),
                notes: updates.notes?.trim() || undefined,
              }
            : {
                ...r,
                startAt: updates.startAt.trim(),
                dueAt: updates.dueAt.trim(),
                purpose: updates.purpose.trim(),
                usageLocation: updates.usageLocation.trim(),
                notes: updates.notes?.trim() || undefined,
              }
          : r
      )
    );
    appendLocalAudit(
      'UBAH_PEMINJAMAN',
      'PEMINJAMAN',
      req.requestNo,
      `Memperbarui data peminjaman ${req.requestNo} (${updates.purpose.trim()}).`
    );
    return { ok: true, message: `Data peminjaman ${req.requestNo} berhasil diperbarui.` };
  };

  const handleDeleteBorrow = async (id: string): Promise<{ ok: boolean; message: string }> => {
    const req = hydratedBorrowRequests.find((r) => r.id === id);
    if (!req) return { ok: false, message: 'Permohonan peminjaman tidak ditemukan.' };
    if (req.status === 'RETURNED' || req.status === 'REJECTED') {
      return { ok: false, message: `Peminjaman berstatus ${req.status} menjadi riwayat permanen dan tidak dapat dihapus.` };
    }

    if (isBackendAuthenticated && activeCredential) {
      const res = await deleteBorrowOnServer(activeCredential, id);
      if (res.ok) {
        if (selectedBorrowId === id) setSelectedBorrowId(null);
        await refreshOperationalSnapshot(activeCredential);
      }
      return res;
    }

    if (req.status === 'APPROVED' || req.status === 'HANDED_OVER' || req.status === 'OVERDUE') {
      setAssets((prev) =>
        prev.map((a) => {
          const matchedQty = req.items
            .filter((i) => i.assetId === a.id)
            .reduce((sum, i) => sum + i.qty, 0);
          if (matchedQty <= 0) return a;
          const restored = Math.min(a.totalQty, a.availableQty + matchedQty);
          return {
            ...a,
            availableQty: restored,
            status: restored === a.totalQty ? 'TERSEDIA' : 'DIPINJAM_SEBAGIAN',
          };
        })
      );
    }

    setBorrowRequests((prev) => prev.filter((r) => r.id !== id));
    if (selectedBorrowId === id) setSelectedBorrowId(null);
    appendLocalAudit(
      'HAPUS_PEMINJAMAN',
      'PEMINJAMAN',
      req.requestNo,
      `Menghapus data peminjaman ${req.requestNo} (${req.requesterName}).`
    );
    return { ok: true, message: `Peminjaman ${req.requestNo} berhasil dihapus.` };
  };

  // --- Room Booking & Slot Lock Handlers ---
  const handleCreateBooking = async (payload: {
    roomId: string;
    requesterName: string;
    requesterUnit: string;
    date: string;
    startTime: string;
    endTime: string;
    purpose: string;
    attendeeCount: number;
    requestedFacilities?: string[];
  }): Promise<{ ok: boolean; message: string }> => {
    const room = rooms.find((r) => r.id === payload.roomId);
    if (!room) return { ok: false, message: 'Ruangan tidak ditemukan.' };

    const check = validateBookingPayload({
      roomId: room.id,
      roomStatus: room.status,
      roomCapacity: room.capacity,
      operatingHours: room.operatingHours,
      date: payload.date,
      startTime: payload.startTime,
      endTime: payload.endTime,
      purpose: payload.purpose,
      attendeeCount: payload.attendeeCount,
      slotLocks,
    });
    if (!check.ok) {
      return { ok: false, message: check.error || 'Booking ditolak.' };
    }

    const bookingNo = `BKG-2026-00${87 + bookings.length}`;
    const chosenFacilities =
      payload.requestedFacilities && payload.requestedFacilities.length > 0
        ? payload.requestedFacilities
        : room.facilities.slice(0, 2);

    if (isBackendAuthenticated && activeCredential) {
      const res = await createBookingOnServer(activeCredential, {
        roomId: room.id,
        requesterName: payload.requesterName,
        requesterUnit: payload.requesterUnit,
        channelSource: 'DASHBOARD_FALLBACK',
        date: payload.date,
        startTime: payload.startTime,
        endTime: payload.endTime,
        purpose: payload.purpose,
        attendeeCount: payload.attendeeCount,
        requestedFacilities: chosenFacilities,
      });
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return { ok: res.ok, message: res.message };
    }

    const newBooking: RoomBooking = {
      id: `bkg_${Date.now()}`,
      bookingNo,
      roomId: room.id,
      roomName: room.name,
      requesterUid: `usr_bk_${Date.now()}`,
      requesterName: payload.requesterName,
      requesterUnit: payload.requesterUnit,
      channelSource: 'DASHBOARD_FALLBACK',
      date: payload.date,
      startTime: payload.startTime,
      endTime: payload.endTime,
      purpose: payload.purpose,
      attendeeCount: payload.attendeeCount,
      requestedFacilities: chosenFacilities,
      status: 'PENDING_REVIEW',
      createdAt: nowTimestamp(),
    };
    setBookings((prev) => [newBooking, ...prev]);
    appendLocalAudit(
      'AJUKAN_BOOKING_RUANG',
      'BOOKING_RUANG',
      bookingNo,
      `Mengajukan ${room.name} (${payload.date} ${payload.startTime}-${payload.endTime}).`
    );
    return { ok: true, message: `Permohonan booking ${bookingNo} berhasil masuk antrean persetujuan.` };
  };

  const handleApproveBooking = async (
    bookingId: string,
    note: string
  ): Promise<{ ok: boolean; message: string }> => {
    const b = bookings.find((x) => x.id === bookingId);
    if (!b) return { ok: false, message: 'Booking tidak ditemukan.' };
    if (b.status !== 'PENDING_REVIEW') {
      return { ok: false, message: `Booking sudah berstatus ${b.status}.` };
    }

    if (isBackendAuthenticated && activeCredential) {
      const res = await approveBookingOnServer(activeCredential, bookingId, note);
      if (
        res.ok &&
        (b.channelSource === 'WHATSAPP' || b.channelSource === 'TELEGRAM')
      ) {
        void dispatchChannelNotification(activeCredential, {
          actorRole: activeRole,
          channel: b.channelSource,
          recipientUid: b.requesterUid,
          eventType: 'BOOKING_DECISION',
          summary: `Booking ${b.bookingNo} (${b.roomName}, ${b.date} ${b.startTime}-${b.endTime}) disetujui.`,
          idempotencyKey: `booking_approve_${b.id}`,
        });
      }
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    const room = rooms.find((r) => r.id === b.roomId);
    if (!room) return { ok: false, message: 'Master ruangan tidak ditemukan.' };

    const check = validateBookingPayload({
      roomId: room.id,
      roomStatus: room.status,
      roomCapacity: room.capacity,
      operatingHours: room.operatingHours,
      date: b.date,
      startTime: b.startTime,
      endTime: b.endTime,
      purpose: b.purpose,
      attendeeCount: b.attendeeCount,
      slotLocks,
    });
    if (!check.ok) {
      return { ok: false, message: check.error || 'Slot bentrok.' };
    }

    const buckets = expandTimeRangeToSlotKeys(b.startTime, b.endTime);
    const newLocks: RoomSlotLock[] = buckets.map((bucket) => ({
      id: buildSlotLockDocId(b.roomId, b.date, bucket.slotCode),
      roomId: b.roomId,
      date: b.date,
      startTime: b.startTime,
      endTime: b.endTime,
      bookingId: b.id,
      lockStatus: 'LOCKED',
    }));

    setSlotLocks((prev) => {
      const nextIds = new Set(newLocks.map((l) => l.id));
      return [...prev.filter((l) => !nextIds.has(l.id)), ...newLocks];
    });
    setBookings((prev) =>
      prev.map((x) =>
        x.id === bookingId ? { ...x, status: 'APPROVED', decisionBy: actorName, decisionReason: note } : x
      )
    );
    appendLocalAudit(
      'SETUJUI_BOOKING_RUANG',
      'BOOKING_RUANG',
      b.bookingNo,
      `Menyetujui & mengunci ${buckets.length} bucket slot ${b.roomName} (${b.date} ${b.startTime}-${b.endTime}).`
    );
    return { ok: true, message: `Booking ${b.bookingNo} disetujui dan slot waktu telah dikunci.` };
  };

  const handleRejectBooking = async (bookingId: string, reason: string) => {
    const b = bookings.find((x) => x.id === bookingId);
    if (!b) return;
    if (isBackendAuthenticated && activeCredential) {
      const res = await rejectBookingOnServer(activeCredential, bookingId, reason);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return;
    }
    setBookings((prev) =>
      prev.map((x) =>
        x.id === bookingId ? { ...x, status: 'REJECTED', decisionBy: actorName, decisionReason: reason } : x
      )
    );
    appendLocalAudit('TOLAK_BOOKING_RUANG', 'BOOKING_RUANG', b.bookingNo, `Menolak ${b.bookingNo}: ${reason}`);
  };

  const handleRescheduleBooking = async (
    bookingId: string,
    payload: { roomId: string; date: string; startTime: string; endTime: string; reason: string }
  ): Promise<{ ok: boolean; message: string }> => {
    const b = bookings.find((x) => x.id === bookingId);
    if (!b) return { ok: false, message: 'Booking tidak ditemukan.' };
    if (b.status !== 'PENDING_REVIEW' && b.status !== 'APPROVED') {
      return { ok: false, message: `Booking berstatus ${b.status} tidak dapat diubah jadwalnya.` };
    }
    const targetRoom = rooms.find((r) => r.id === payload.roomId);
    if (!targetRoom) return { ok: false, message: 'Ruangan tujuan tidak ditemukan.' };
    if (!payload.reason.trim() || payload.reason.trim().length < 5) {
      return { ok: false, message: 'Alasan perubahan jadwal wajib diisi minimal 5 karakter.' };
    }

    if (isBackendAuthenticated && activeCredential) {
      const res = await rescheduleBookingOnServer(activeCredential, bookingId, {
        roomId: targetRoom.id,
        date: payload.date,
        startTime: payload.startTime,
        endTime: payload.endTime,
        reason: payload.reason.trim(),
      });
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    const check = validateBookingPayload({
      roomId: targetRoom.id,
      roomStatus: targetRoom.status,
      roomCapacity: targetRoom.capacity,
      operatingHours: targetRoom.operatingHours,
      date: payload.date,
      startTime: payload.startTime,
      endTime: payload.endTime,
      purpose: b.purpose,
      attendeeCount: b.attendeeCount,
      excludeBookingId: b.id,
      slotLocks,
    });
    if (!check.ok) {
      return { ok: false, message: check.error || 'Jadwal baru tidak valid atau bentrok.' };
    }

    if (b.status === 'APPROVED') {
      const buckets = expandTimeRangeToSlotKeys(payload.startTime, payload.endTime);
      const acquiredLocks: RoomSlotLock[] = buckets.map((bucket) => ({
        id: buildSlotLockDocId(targetRoom.id, payload.date, bucket.slotCode),
        roomId: targetRoom.id,
        date: payload.date,
        startTime: payload.startTime,
        endTime: payload.endTime,
        bookingId: b.id,
        lockStatus: 'LOCKED',
      }));
      const acquiredIds = new Set(acquiredLocks.map((l) => l.id));
      setSlotLocks((prev) => [
        ...prev
          .filter((l) => !acquiredIds.has(l.id))
          .map((l) =>
            l.bookingId === b.id && l.lockStatus === 'LOCKED'
              ? { ...l, lockStatus: 'RELEASED' as const }
              : l
          ),
        ...acquiredLocks,
      ]);
    }

    setBookings((prev) =>
      prev.map((x) =>
        x.id === bookingId
          ? {
              ...x,
              roomId: targetRoom.id,
              roomName: targetRoom.name,
              date: payload.date,
              startTime: payload.startTime,
              endTime: payload.endTime,
              decisionBy: actorName,
              decisionReason: `Jadwal diubah: ${payload.reason.trim()}`,
            }
          : x
      )
    );
    appendLocalAudit(
      'UBAH_JADWAL_BOOKING',
      'BOOKING_RUANG',
      b.bookingNo,
      `Mengubah jadwal ${b.bookingNo} ke ${targetRoom.name} (${payload.date} ${payload.startTime}-${payload.endTime}). Alasan: ${payload.reason.trim()}`
    );
    return {
      ok: true,
      message: `Jadwal ${b.bookingNo} berhasil diubah ke ${targetRoom.name} (${payload.date} ${payload.startTime}–${payload.endTime}).`,
    };
  };

  const handleCancelBooking = async (
    bookingId: string,
    reason: string
  ): Promise<{ ok: boolean; message: string }> => {
    const b = bookings.find((x) => x.id === bookingId);
    if (!b) return { ok: false, message: 'Booking tidak ditemukan.' };
    if (b.status !== 'PENDING_REVIEW' && b.status !== 'APPROVED') {
      return { ok: false, message: `Booking berstatus ${b.status} tidak dapat dibatalkan.` };
    }
    if (!reason.trim() || reason.trim().length < 5) {
      return { ok: false, message: 'Alasan pembatalan wajib diisi minimal 5 karakter.' };
    }

    if (isBackendAuthenticated && activeCredential) {
      const res = await cancelBookingOnServer(activeCredential, bookingId, reason.trim());
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    setSlotLocks((prev) =>
      prev.map((l) =>
        l.bookingId === b.id && l.lockStatus === 'LOCKED'
          ? { ...l, lockStatus: 'RELEASED' as const }
          : l
      )
    );
    setBookings((prev) =>
      prev.map((x) =>
        x.id === bookingId
          ? {
              ...x,
              status: 'CANCELLED',
              decisionBy: actorName,
              decisionReason: `Dibatalkan: ${reason.trim()}`,
            }
          : x
      )
    );
    appendLocalAudit(
      'BATALKAN_BOOKING_RUANG',
      'BOOKING_RUANG',
      b.bookingNo,
      `Membatalkan ${b.bookingNo} & melepas kunci slot. Alasan: ${reason.trim()}`
    );
    return {
      ok: true,
      message: `Booking ${b.bookingNo} dibatalkan dan slot waktu telah dibuka kembali.`,
    };
  };

  const handleCheckInBooking = async (
    bookingId: string,
    qrCodeInput: string,
    conditionBefore?: string
  ): Promise<{ ok: boolean; message: string }> => {
    const b = bookings.find((x) => x.id === bookingId);
    if (!b) return { ok: false, message: 'Booking tidak ditemukan.' };

    if (isBackendAuthenticated && activeCredential) {
      const res = await checkInBookingOnServer(activeCredential, bookingId, qrCodeInput, conditionBefore);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    if (b.status !== 'APPROVED') {
      return { ok: false, message: `Check-in ditolak karena status booking saat ini ${b.status}.` };
    }
    const now = nowTimestamp();
    const qrCheck = verifyQrTicketToken(b.qrTicket, qrCodeInput, now);
    if (!qrCheck.ok) {
      return { ok: false, message: qrCheck.error || 'Tiket QR tidak valid.' };
    }

    setBookings((prev) =>
      prev.map((x) =>
        x.id === bookingId
          ? {
              ...x,
              status: 'CHECKED_IN',
              qrTicket: x.qrTicket ? { ...x.qrTicket, usedAt: now } : undefined,
              transaction: {
                id: `trx_bkg_${Date.now()}`,
                requestId: x.id,
                handoverAt: now,
                handoverBy: actorName,
                conditionBefore: conditionBefore || 'Ruangan bersih, fasilitas lengkap, siap digunakan',
              },
            }
          : x
      )
    );

    appendLocalAudit(
      'CHECK_IN_BOOKING_RUANG',
      'BOOKING_RUANG',
      b.bookingNo,
      `Check-in / serah kunci ${b.bookingNo} (${b.roomName}). QR terverifikasi. Kondisi: ${conditionBefore || '-'}`
    );
    return { ok: true, message: `Check-in ${b.bookingNo} berhasil dicatat.` };
  };

  const handleCompleteBooking = async (
    bookingId: string,
    qrCodeInput?: string,
    conditionAfter?: string,
    notes?: string
  ): Promise<{ ok: boolean; message: string }> => {
    const b = bookings.find((x) => x.id === bookingId);
    if (!b) return { ok: false, message: 'Booking tidak ditemukan.' };

    if (isBackendAuthenticated && activeCredential) {
      const res = await completeBookingOnServer(activeCredential, bookingId, qrCodeInput, conditionAfter, notes);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    if (b.status !== 'CHECKED_IN') {
      return { ok: false, message: `Penyelesaian ditolak karena status booking saat ini ${b.status}.` };
    }
    const now = nowTimestamp();
    if (qrCodeInput && qrCodeInput.trim()) {
      const qrCheck = verifyQrTicketToken(b.qrTicket, qrCodeInput, now);
      if (!qrCheck.ok) {
        return { ok: false, message: qrCheck.error || 'Tiket QR pengembalian tidak valid.' };
      }
    }

    setSlotLocks((prev) =>
      prev.map((l) =>
        l.bookingId === b.id && l.lockStatus === 'LOCKED'
          ? { ...l, lockStatus: 'RELEASED' as const }
          : l
      )
    );

    setBookings((prev) =>
      prev.map((x) =>
        x.id === bookingId
          ? {
              ...x,
              status: 'COMPLETED',
              transaction: {
                ...(x.transaction ?? { id: `trx_bkg_${Date.now()}`, requestId: x.id }),
                returnAt: now,
                returnBy: actorName,
                conditionAfter: conditionAfter || 'Ruangan bersih, fasilitas aman, kunci dikembalikan',
                missingOrDamageNotes: notes || undefined,
              },
            }
          : x
      )
    );

    appendLocalAudit(
      'SELESAI_BOOKING_RUANG',
      'BOOKING_RUANG',
      b.bookingNo,
      `Penggunaan ${b.bookingNo} (${b.roomName}) selesai dicatat. Kunci slot waktu dilepas.`
    );
    return { ok: true, message: `Booking ${b.bookingNo} selesai digunakan dan slot waktu telah dibuka kembali.` };
  };

  // --- Master Room Handlers ---
  const handleAddRoom = async (payload: Omit<Room, 'id'>): Promise<{ ok: boolean; message: string }> => {
    const normalizedPayload: Omit<Room, 'id'> = {
      ...payload,
      photoUrl: normalizeRoomPhotoUrl(payload.photoUrl),
    };
    const check = validateRoomPayload({
      roomCode: normalizedPayload.roomCode,
      name: normalizedPayload.name,
      building: normalizedPayload.building,
      capacity: normalizedPayload.capacity,
      operatingHours: normalizedPayload.operatingHours,
      status: normalizedPayload.status,
      facilities: normalizedPayload.facilities,
      photoUrl: normalizedPayload.photoUrl,
      existingRoomCodes: rooms.map((r) => r.roomCode),
    });
    if (!check.ok) {
      return { ok: false, message: check.error || 'Data ruangan tidak valid.' };
    }

    if (isBackendAuthenticated && activeCredential) {
      const res = await addRoomOnServer(activeCredential, normalizedPayload);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return { ok: res.ok, message: res.message };
    }

    const newRoom: Room = {
      ...normalizedPayload,
      id: `rm_${Date.now()}`,
    };
    setRooms((prev) => [newRoom, ...prev]);
    appendLocalAudit('TAMBAH_RUANGAN', 'BOOKING_RUANG', normalizedPayload.roomCode, `Menambahkan ruangan ${normalizedPayload.name}.`);
    return { ok: true, message: `Master ruangan ${normalizedPayload.roomCode} berhasil ditambahkan.` };
  };

  const handleUpdateRoomStatus = async (roomId: string, nextStatus: RoomStatus) => {
    const room = rooms.find((r) => r.id === roomId);
    if (!room) return;
    if (isBackendAuthenticated && activeCredential) {
      const res = await updateRoomStatusOnServer(activeCredential, roomId, nextStatus);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return;
    }
    setRooms((prev) => prev.map((r) => (r.id === roomId ? { ...r, status: nextStatus } : r)));
    appendLocalAudit('UBAH_STATUS_RUANGAN', 'BOOKING_RUANG', room.roomCode, `Mengubah status ${room.name} menjadi ${nextStatus}.`);
  };

  const handleUpdateRoom = async (
    roomId: string,
    updates: Omit<Room, 'id'>
  ): Promise<{ ok: boolean; message: string }> => {
    const room = rooms.find((r) => r.id === roomId);
    if (!room) return { ok: false, message: 'Ruangan tidak ditemukan.' };
    const normalizedUpdates: Omit<Room, 'id'> = {
      ...updates,
      photoUrl: normalizeRoomPhotoUrl(updates.photoUrl),
    };
    const check = validateRoomPayload({
      roomCode: normalizedUpdates.roomCode,
      name: normalizedUpdates.name,
      building: normalizedUpdates.building,
      capacity: normalizedUpdates.capacity,
      operatingHours: normalizedUpdates.operatingHours,
      status: normalizedUpdates.status,
      facilities: normalizedUpdates.facilities,
      photoUrl: normalizedUpdates.photoUrl,
      existingRoomCodes: rooms.filter((r) => r.id !== roomId).map((r) => r.roomCode),
    });
    if (!check.ok) {
      return { ok: false, message: check.error || 'Data ruangan tidak valid.' };
    }

    if (isBackendAuthenticated && activeCredential) {
      const res = await updateRoomOnServer(activeCredential, roomId, normalizedUpdates);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    setRooms((prev) => prev.map((r) => (r.id === roomId ? { ...r, ...normalizedUpdates } : r)));
    setBookings((prev) =>
      prev.map((b) => (b.roomId === roomId ? { ...b, roomName: normalizedUpdates.name } : b))
    );
    appendLocalAudit('UBAH_RUANGAN', 'BOOKING_RUANG', normalizedUpdates.roomCode, `Memperbarui data ruangan ${normalizedUpdates.name}.`);
    return { ok: true, message: `Data ruangan ${normalizedUpdates.name} berhasil diperbarui.` };
  };

  const handleDeleteRoom = async (roomId: string): Promise<{ ok: boolean; message: string }> => {
    const room = rooms.find((r) => r.id === roomId);
    if (!room) return { ok: false, message: 'Ruangan tidak ditemukan.' };
    if (bookings.some((b) => b.roomId === roomId && ['PENDING_REVIEW', 'APPROVED', 'CHECKED_IN'].includes(b.status))) {
      return { ok: false, message: 'Ruangan masih memiliki booking aktif dan tidak dapat dihapus.' };
    }

    if (isBackendAuthenticated && activeCredential) {
      const res = await deleteRoomOnServer(activeCredential, roomId);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    setRooms((prev) => prev.filter((r) => r.id !== roomId));
    setBookings((prev) => prev.filter((b) => b.roomId !== roomId));
    setSlotLocks((prev) => prev.filter((l) => l.roomId !== roomId));
    appendLocalAudit('HAPUS_RUANGAN', 'BOOKING_RUANG', room.roomCode, `Menghapus master ruangan ${room.name}.`);
    return { ok: true, message: `Ruangan ${room.name} beserta jadwal terkait berhasil dihapus.` };
  };

  const handleUpdateBooking = async (
    bookingId: string,
    updates: {
      roomId: string;
      requesterName: string;
      requesterUnit: string;
      date: string;
      startTime: string;
      endTime: string;
      purpose: string;
      attendeeCount: number;
      requestedFacilities: string[];
    }
  ): Promise<{ ok: boolean; message: string }> => {
    const b = bookings.find((x) => x.id === bookingId);
    if (!b) return { ok: false, message: 'Booking tidak ditemukan.' };
    if (b.status !== 'PENDING_REVIEW' && b.status !== 'APPROVED') {
      return { ok: false, message: `Booking berstatus ${b.status} tidak dapat diedit.` };
    }
    const targetRoom = rooms.find((r) => r.id === updates.roomId);
    if (!targetRoom) return { ok: false, message: 'Ruangan tidak ditemukan.' };

    if (isBackendAuthenticated && activeCredential) {
      const res = await updateBookingOnServer(activeCredential, bookingId, updates);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    const check = validateBookingPayload({
      roomId: targetRoom.id,
      roomStatus: targetRoom.status,
      roomCapacity: targetRoom.capacity,
      operatingHours: targetRoom.operatingHours,
      date: updates.date,
      startTime: updates.startTime,
      endTime: updates.endTime,
      purpose: updates.purpose,
      attendeeCount: updates.attendeeCount,
      excludeBookingId: b.id,
      slotLocks,
    });
    if (!check.ok) return { ok: false, message: check.error || 'Jadwal atau data booking tidak valid.' };

    if (b.status === 'APPROVED') {
      const buckets = expandTimeRangeToSlotKeys(updates.startTime, updates.endTime);
      const acquiredLocks: RoomSlotLock[] = buckets.map((bucket) => ({
        id: buildSlotLockDocId(targetRoom.id, updates.date, bucket.slotCode),
        roomId: targetRoom.id,
        date: updates.date,
        startTime: updates.startTime,
        endTime: updates.endTime,
        bookingId: b.id,
        lockStatus: 'LOCKED',
      }));
      const acquiredIds = new Set(acquiredLocks.map((l) => l.id));
      setSlotLocks((prev) => [
        ...prev
          .filter((l) => !acquiredIds.has(l.id))
          .map((l) =>
            l.bookingId === b.id && l.lockStatus === 'LOCKED'
              ? { ...l, lockStatus: 'RELEASED' as const }
              : l
          ),
        ...acquiredLocks,
      ]);
    }

    setBookings((prev) =>
      prev.map((x) =>
        x.id === bookingId
          ? {
              ...x,
              roomId: targetRoom.id,
              roomName: targetRoom.name,
              requesterName: updates.requesterName.trim(),
              requesterUnit: updates.requesterUnit.trim(),
              date: updates.date,
              startTime: updates.startTime,
              endTime: updates.endTime,
              purpose: updates.purpose.trim(),
              attendeeCount: updates.attendeeCount,
              requestedFacilities: updates.requestedFacilities,
            }
          : x
      )
    );
    appendLocalAudit(
      'UBAH_BOOKING_RUANG',
      'BOOKING_RUANG',
      b.bookingNo,
      `Memperbarui booking ${b.bookingNo} (${targetRoom.name}, ${updates.date} ${updates.startTime}-${updates.endTime}).`
    );
    return { ok: true, message: `Booking ${b.bookingNo} berhasil diperbarui.` };
  };

  const handleDeleteBooking = async (bookingId: string): Promise<{ ok: boolean; message: string }> => {
    const b = bookings.find((x) => x.id === bookingId);
    if (!b) return { ok: false, message: 'Booking tidak ditemukan.' };
    if (['APPROVED', 'CHECKED_IN', 'COMPLETED'].includes(b.status)) {
      return { ok: false, message: `Booking berstatus ${b.status} tidak dapat dihapus.` };
    }

    if (isBackendAuthenticated && activeCredential) {
      const res = await deleteBookingOnServer(activeCredential, bookingId);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    setSlotLocks((prev) => prev.filter((l) => l.bookingId !== b.id));
    setBookings((prev) => prev.filter((x) => x.id !== bookingId));
    appendLocalAudit('HAPUS_BOOKING_RUANG', 'BOOKING_RUANG', b.bookingNo, `Menghapus booking ruangan ${b.bookingNo}.`);
    return { ok: true, message: `Booking ${b.bookingNo} berhasil dihapus.` };
  };

  // --- Assets Handlers ---
  const handleAddAsset = async (
    payload: Omit<Asset, 'id' | 'history'>
  ): Promise<{ ok: boolean; message: string }> => {
    const check = validateAssetPayload({
      inventoryNo: payload.inventoryNo,
      assetCode: payload.assetCode,
      nupReg: payload.nupReg,
      name: payload.name,
      brandSpec: payload.brandSpec,
      category: payload.category,
      location: payload.location,
      pic: payload.pic,
      totalQty: payload.totalQty,
      availableQty: payload.availableQty,
      unit: payload.unit,
      unitPrice: payload.unitPrice,
      totalPrice: payload.totalPrice,
      condition: payload.condition,
      acquisitionYear: payload.acquisitionYear,
      fundingSource: payload.fundingSource,
      status: payload.status,
      description: payload.description,
      existingAssetCodes: assets.map((a) => a.assetCode),
    });
    if (!check.ok) {
      return { ok: false, message: check.error || 'Data aset tidak valid.' };
    }

    if (isBackendAuthenticated && activeCredential) {
      const res = await addAssetOnServer(activeCredential, payload);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return { ok: res.ok, message: res.message };
    }
    const newAsset: Asset = {
      ...payload,
      id: `ast_${Date.now()}`,
      history: [
        {
          id: `his_${Date.now()}`,
          date: nowTimestamp(),
          type: 'INSPEKSI',
          summary: 'Aset didaftarkan ke Master Aset SARPRAS.',
          actorName,
        },
      ],
    };
    setAssets((prev) => [newAsset, ...prev]);
    appendLocalAudit('TAMBAH_ASET', 'ASET', payload.assetCode, `Menambahkan aset baru ${payload.name} (${payload.totalQty} ${payload.unit || 'unit'}).`);
    return { ok: true, message: `Master aset ${payload.assetCode} berhasil ditambahkan.` };
  };

  const handleUpdateAsset = async (
    assetId: string,
    updates: {
      inventoryNo?: string;
      nupReg?: string;
      brandSpec?: string;
      category?: string;
      location: string;
      pic?: string;
      totalQty: number;
      unit?: string;
      unitPrice?: number;
      totalPrice?: number;
      acquisitionYear?: number;
      fundingSource?: string;
      condition: AssetCondition;
      status: AssetStatus;
      description: string;
    }
  ): Promise<{ ok: boolean; message: string }> => {
    const target = assets.find((a) => a.id === assetId);
    if (!target) return { ok: false, message: 'Aset tidak ditemukan.' };

    if (isBackendAuthenticated && activeCredential) {
      const res = await updateAssetOnServer(activeCredential, assetId, updates);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    const borrowedCount = Math.max(0, target.totalQty - target.availableQty);
    if (updates.totalQty < borrowedCount) {
      return {
        ok: false,
        message: `Jumlah total tidak boleh kurang dari unit yang sedang dipinjam (${borrowedCount} unit).`,
      };
    }
    const nextAvailable = Math.max(0, updates.totalQty - borrowedCount);
    setAssets((prev) =>
      prev.map((a) =>
        a.id === assetId
          ? {
              ...a,
              ...updates,
              availableQty: nextAvailable,
              history: [
                {
                  id: `his_${Date.now()}`,
                  date: nowTimestamp(),
                  type: updates.status === 'PERAWATAN' ? 'PERAWATAN' : 'INSPEKSI',
                  summary: `Pembaruan master: ruangan ${updates.location}, qty ${updates.totalQty}, kondisi ${updates.condition}.`,
                  actorName,
                },
                ...a.history,
              ],
            }
          : a
      )
    );
    appendLocalAudit('UBAH_MASTER_ASET', 'ASET', target.assetCode, `Memperbarui ${target.name} (${updates.totalQty} ${updates.unit || 'unit'}).`);
    return { ok: true, message: `Master aset ${target.assetCode} berhasil diperbarui.` };
  };

  const handleAddAssetItem = async (
    assetId: string,
    item: Omit<AssetItem, 'id' | 'assetId'>
  ): Promise<{ ok: boolean; message: string }> => {
    const asset = assets.find((a) => a.id === assetId);
    if (!asset) return { ok: false, message: 'Master aset tidak ditemukan.' };

    const check = validateAssetItemPayload({
      itemCode: item.itemCode,
      assetId,
      serialNumber: item.serialNumber,
      location: item.location,
      condition: item.condition,
      existingItemCodes: assetItems.map((i) => i.itemCode),
      existingSerials: assetItems.map((i) => i.serialNumber),
    });
    if (!check.ok) return { ok: false, message: check.error || 'Unit satuan tidak valid.' };

    if (isBackendAuthenticated && activeCredential) {
      const res = await addAssetItemOnServer(activeCredential, assetId, item);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return { ok: res.ok, message: res.message };
    }

    const newItem: AssetItem = {
      id: `itm_${Date.now()}`,
      assetId,
      ...item,
    };
    setAssetItems((prev) => [newItem, ...prev]);
    appendLocalAudit('TAMBAH_UNIT_SATUAN', 'ASET', item.itemCode, `Menambahkan unit ${item.itemCode} (SN: ${item.serialNumber}).`);
    return { ok: true, message: `Unit satuan ${item.itemCode} berhasil ditambahkan.` };
  };

  const handleDeleteAsset = async (assetId: string): Promise<{ ok: boolean; message: string }> => {
    const target = assets.find((a) => a.id === assetId);
    if (!target) return { ok: false, message: 'Master aset tidak ditemukan.' };
    if (target.availableQty < target.totalQty || assetItems.some((item) => item.assetId === assetId && item.currentStatus === 'DIPINJAM')) {
      return { ok: false, message: 'Aset masih memiliki unit yang sedang dipinjam dan tidak dapat dihapus.' };
    }

    if (isBackendAuthenticated && activeCredential) {
      const res = await deleteAssetOnServer(activeCredential, assetId);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    setAssets((prev) => prev.filter((a) => a.id !== assetId));
    setAssetItems((prev) => prev.filter((i) => i.assetId !== assetId));
    appendLocalAudit('HAPUS_MASTER_ASET', 'ASET', target.assetCode, `Menghapus master aset ${target.name} (${target.assetCode}).`);
    return { ok: true, message: `Master aset ${target.assetCode} berhasil dihapus.` };
  };

  const handleUpdateAssetItem = async (
    itemId: string,
    updates: Omit<AssetItem, 'id' | 'assetId'>
  ): Promise<{ ok: boolean; message: string }> => {
    const target = assetItems.find((i) => i.id === itemId);
    if (!target) return { ok: false, message: 'Unit satuan tidak ditemukan.' };
    const others = assetItems.filter((i) => i.id !== itemId);
    const check = validateAssetItemPayload({
      itemCode: updates.itemCode,
      assetId: target.assetId,
      serialNumber: updates.serialNumber,
      location: updates.location,
      condition: updates.condition,
      existingItemCodes: others.map((i) => i.itemCode),
      existingSerials: others.map((i) => i.serialNumber),
    });
    if (!check.ok) return { ok: false, message: check.error || 'Data unit satuan tidak valid.' };

    if (isBackendAuthenticated && activeCredential) {
      const res = await updateAssetItemOnServer(activeCredential, itemId, updates);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    setAssetItems((prev) => prev.map((i) => (i.id === itemId ? { ...i, ...updates } : i)));
    appendLocalAudit('UBAH_UNIT_SATUAN', 'ASET', updates.itemCode, `Memperbarui unit ${updates.itemCode} (SN: ${updates.serialNumber}).`);
    return { ok: true, message: `Unit satuan ${updates.itemCode} berhasil diperbarui.` };
  };

  const handleDeleteAssetItem = async (itemId: string): Promise<{ ok: boolean; message: string }> => {
    const target = assetItems.find((i) => i.id === itemId);
    if (!target) return { ok: false, message: 'Unit satuan tidak ditemukan.' };

    if (isBackendAuthenticated && activeCredential) {
      const res = await deleteAssetItemOnServer(activeCredential, itemId);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    setAssetItems((prev) => prev.filter((i) => i.id !== itemId));
    appendLocalAudit('HAPUS_UNIT_SATUAN', 'ASET', target.itemCode, `Menghapus unit ${target.itemCode} (SN: ${target.serialNumber}).`);
    return { ok: true, message: `Unit satuan ${target.itemCode} berhasil dihapus.` };
  };

  const handleSaveAssetMasterRefs = async (
    nextRefs: AssetMasterRefs,
    renameSync?: { kind: AssetMasterRefKind; oldName: string; newName: string }
  ): Promise<{ ok: boolean; message: string }> => {
    if (isBackendAuthenticated && activeCredential) {
      const res = await saveAssetMasterRefsOnServer(activeCredential, nextRefs, renameSync);
      if (res.ok) {
        setStoredAssetMasterRefs(res.refs ?? nextRefs);
        await refreshOperationalSnapshot(activeCredential);
      }
      return { ok: res.ok, message: res.message };
    }

    setStoredAssetMasterRefs(nextRefs);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('sarpras_asset_master_refs_v1', JSON.stringify(nextRefs));
      }
    } catch {
      // ignore storage quota
    }
    let updatedCount = 0;
    if (renameSync && renameSync.oldName.trim() && renameSync.newName.trim()) {
      const oldLower = renameSync.oldName.trim().toLowerCase();
      const newClean = renameSync.newName.trim();
      setAssets((prev) =>
        prev.map((a) => {
          const val =
            renameSync.kind === 'categories'
              ? a.category
              : renameSync.kind === 'pics'
                ? a.pic ?? ''
                : a.location;
          if (val.trim().toLowerCase() !== oldLower) return a;
          updatedCount += 1;
          if (renameSync.kind === 'categories') return { ...a, category: newClean };
          if (renameSync.kind === 'pics') return { ...a, pic: newClean };
          return { ...a, location: newClean };
        })
      );
      appendLocalAudit(
        'UBAH_REFERENSI_ASET',
        'ASET',
        renameSync.kind.toUpperCase(),
        `Mengubah ${renameSync.kind} "${renameSync.oldName}" -> "${newClean}" (${updatedCount} aset diperbarui).`
      );
    }
    return {
      ok: true,
      message: renameSync
        ? `Referensi ${renameSync.newName} berhasil diperbarui.`
        : 'Master Kategori, PIC, dan Ruangan berhasil diperbarui.',
    };
  };

  const handleMutateAsset = async (
    assetId: string,
    payload: {
      toLocation: string;
      nextPic?: string;
      nextCondition: AssetCondition;
      nextQty?: number;
      reason: string;
    }
  ): Promise<{ ok: boolean; message: string }> => {
    const target = assets.find((a) => a.id === assetId);
    if (!target) return { ok: false, message: 'Master aset tidak ditemukan.' };

    if (isBackendAuthenticated && activeCredential) {
      const res = await mutateAssetOnServer(activeCredential, assetId, payload);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return { ok: res.ok, message: res.message };
    }

    const built = validateAndBuildAssetMutation({
      asset: target,
      toLocation: payload.toLocation,
      nextPic: payload.nextPic,
      nextCondition: payload.nextCondition,
      nextQty: payload.nextQty,
      reason: payload.reason,
      actorUid: currentUserProfile?.uid,
      actorName,
      timestamp: nowTimestamp(),
    });
    if (!built.ok || !built.updatedAsset || !built.movement) {
      return { ok: false, message: built.error || 'Data mutasi barang tidak valid.' };
    }

    setAssets((prev) => prev.map((a) => (a.id === assetId ? built.updatedAsset! : a)));
    setAssetMovements((prev) => [built.movement!, ...prev]);
    appendLocalAudit('MUTASI_ASET', 'ASET', target.assetCode, built.movement.reason);
    return {
      ok: true,
      message: `Mutasi barang ${target.assetCode} (${target.name}) berhasil dicatat.`,
    };
  };

  // --- Damage Report Handlers ---
  const handleAssignStaff = async (reportId: string, staffUid: string) => {
    const staff = users.find((u) => u.uid === staffUid);
    const rep = damageReports.find((d) => d.id === reportId);
    if (!staff || !rep) return;

    if (isBackendAuthenticated && activeCredential) {
      const res = await assignDamageStaffOnServer(activeCredential, reportId, staffUid);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return;
    }

    setDamageReports((prev) =>
      prev.map((d) =>
        d.id === reportId
          ? {
              ...d,
              assignedToUid: staff.uid,
              assignedToName: staff.name,
              status: d.status === 'OPEN' ? 'ASSIGNED' : d.status,
              progressNotes: [
                ...d.progressNotes,
                `${nowTimestamp()} — Ditugaskan kepada ${staff.name}.`,
              ],
            }
          : d
      )
    );
    appendLocalAudit('TUGASKAN_PETUGAS_KERUSAKAN', 'KERUSAKAN', rep.reportNo, `Menugaskan ${staff.name} untuk tiket ${rep.reportNo}.`);
  };

  const handleUpdateDamageProgress = async (
    reportId: string,
    note: string,
    nextStatus: DamageStatus,
    repairProofName?: string
  ) => {
    const rep = damageReports.find((d) => d.id === reportId);
    if (!rep || rep.status === 'CLOSED') return;
    if (isBackendAuthenticated && activeCredential) {
      const res = await updateDamageProgressOnServer(
        activeCredential,
        reportId,
        note,
        nextStatus,
        repairProofName
      );
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return;
    }
    const proofSuffix = repairProofName ? ` [Bukti: ${repairProofName}]` : '';
    const auditAction =
      nextStatus === 'CLOSED'
        ? 'TUTUP_TIKET_KERUSAKAN'
        : nextStatus === 'IN_PROGRESS' && rep.status === 'VERIFICATION'
        ? 'REVISI_PERBAIKAN_KERUSAKAN'
        : 'PROGRES_KERUSAKAN';
    setDamageReports((prev) =>
      prev.map((d) =>
        d.id === reportId
          ? {
              ...d,
              status: nextStatus,
              repairProofName: repairProofName ?? d.repairProofName,
              closedAt: nextStatus === 'CLOSED' ? nowTimestamp() : d.closedAt,
              progressNotes: [...d.progressNotes, `${nowTimestamp()} — ${actorName}: ${note}${proofSuffix}`],
            }
          : d
      )
    );
    appendLocalAudit(auditAction, 'KERUSAKAN', rep.reportNo, `Status ${nextStatus}: ${note}${proofSuffix}`);
  };

  const handleCreateDamageReport = async (payload: {
    assetCode?: string;
    assetOrLocation: string;
    reporterName: string;
    description: string;
    urgency: DamageUrgency;
    photoName?: string;
    photoSizeBytes?: number;
  }): Promise<{ ok: boolean; message: string }> => {
    const check = validateDamageReportPayload({
      assetOrLocation: payload.assetOrLocation,
      description: payload.description,
      urgency: payload.urgency,
      photoName: payload.photoName,
      photoSizeBytes: payload.photoSizeBytes,
    });
    if (!check.ok) {
      return { ok: false, message: check.error || 'Data laporan kerusakan tidak valid.' };
    }

    const reportNo = `KRS-2026-00${53 + damageReports.length}`;
    if (isBackendAuthenticated && activeCredential) {
      const res = await createDamageOnServer(activeCredential, {
        ...payload,
        channelSource: 'DASHBOARD_FALLBACK',
      });
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return { ok: res.ok, message: res.message };
    }
    const rep: DamageReport = {
      id: `dmg_${Date.now()}`,
      reportNo,
      ...(payload.assetCode ? { assetCode: payload.assetCode } : {}),
      assetOrLocation: payload.assetOrLocation,
      reporterUid: 'usr_manual',
      reporterName: payload.reporterName,
      channelSource: 'DASHBOARD_FALLBACK',
      description: payload.description,
      urgency: payload.urgency,
      hasPhoto: Boolean(payload.photoName),
      ...(payload.photoName ? { photoName: payload.photoName } : {}),
      progressNotes: [],
      status: 'OPEN',
      createdAt: nowTimestamp(),
    };
    setDamageReports((prev) => [rep, ...prev]);
    appendLocalAudit('BUAT_TIKET_KERUSAKAN', 'KERUSAKAN', reportNo, `Tiket kerusakan baru: ${payload.assetOrLocation}`);
    return { ok: true, message: `Tiket kerusakan ${reportNo} berhasil diterbitkan.` };
  };

  const handleUpdateDamageReport = async (
    reportId: string,
    updates: {
      assetCode?: string;
      assetOrLocation: string;
      reporterName: string;
      description: string;
      urgency: DamageUrgency;
    }
  ): Promise<{ ok: boolean; message: string }> => {
    const rep = damageReports.find((d) => d.id === reportId);
    if (!rep) return { ok: false, message: 'Tiket kerusakan tidak ditemukan.' };
    if (rep.status === 'CLOSED') {
      return { ok: false, message: 'Tiket kerusakan yang sudah ditutup tidak dapat diedit.' };
    }
    const check = validateDamageReportPayload({
      assetOrLocation: updates.assetOrLocation,
      description: updates.description,
      urgency: updates.urgency,
    });
    if (!check.ok) return { ok: false, message: check.error || 'Data perubahan kerusakan tidak valid.' };

    if (isBackendAuthenticated && activeCredential) {
      const res = await updateDamageOnServer(activeCredential, reportId, updates);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    setDamageReports((prev) =>
      prev.map((d) =>
        d.id === reportId
          ? {
              ...d,
              assetCode: updates.assetCode || undefined,
              assetOrLocation: updates.assetOrLocation.trim(),
              reporterName: updates.reporterName.trim() || d.reporterName,
              description: updates.description.trim(),
              urgency: updates.urgency,
            }
          : d
      )
    );
    appendLocalAudit('UBAH_TIKET_KERUSAKAN', 'KERUSAKAN', rep.reportNo, `Memperbarui tiket ${rep.reportNo}.`);
    return { ok: true, message: `Tiket ${rep.reportNo} berhasil diperbarui.` };
  };

  const handleDeleteDamageReport = async (reportId: string): Promise<{ ok: boolean; message: string }> => {
    const rep = damageReports.find((d) => d.id === reportId);
    if (!rep) return { ok: false, message: 'Tiket kerusakan tidak ditemukan.' };
    if (rep.status !== 'OPEN') {
      return { ok: false, message: `Tiket berstatus ${rep.status} sudah diproses dan tidak dapat dihapus.` };
    }

    if (isBackendAuthenticated && activeCredential) {
      const res = await deleteDamageOnServer(activeCredential, reportId);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    setDamageReports((prev) => prev.filter((d) => d.id !== reportId));
    appendLocalAudit('HAPUS_TIKET_KERUSAKAN', 'KERUSAKAN', rep.reportNo, `Menghapus tiket ${rep.reportNo}.`);
    return { ok: true, message: `Tiket kerusakan ${rep.reportNo} berhasil dihapus.` };
  };

  // --- Import Commit Handler ---
  const handleCommitImport = async (
    type: 'PENGGUNA' | 'ASET' | 'RUANGAN',
    validRows: string[][],
    verificationPayload?: ImportServerVerificationPayload
  ): Promise<string> => {
    if (isBackendAuthenticated && activeCredential) {
      if (verificationPayload) {
        const serverRes = await verifyImportWithServer(activeCredential, {
          ...verificationPayload,
          existingContext: {
            existingCampusIds: users.map((u) => u.campusId),
            existingEmails: users.map((u) => u.email),
            existingAssetCodes: assets.map((a) => a.assetCode),
            existingRoomCodes: rooms.map((r) => r.roomCode),
          },
        });
        if (!serverRes.ok) {
          throw new Error(serverRes.error || 'Validasi impor backend ditolak.');
        }
      }

      const commitRes = await commitImportBatchOnServer(activeCredential, type, validRows);
      if (!commitRes.ok) {
        throw new Error(commitRes.message || 'Gagal menyimpan batch impor ke Supabase.');
      }
      await refreshOperationalSnapshot(activeCredential);
      return commitRes.message;
    }

    const stamp = Date.now();

    if (type === 'ASET') {
      const addedAssets = buildImportedAssetsFromRows(validRows, stamp);
      appendLocalAudit(
        'IMPOR_ASET',
        'IMPOR',
        `IMP-${addedAssets.length}`,
        `Mengimpor ${addedAssets.length} data master aset.`
      );
      setAssets((prev) => {
        const existingCodes = new Set(prev.map((a) => a.assetCode));
        const uniqueAdded = addedAssets.filter((a) => !existingCodes.has(a.assetCode));
        return [...uniqueAdded, ...prev];
      });
      return `${addedAssets.length} master aset berhasil diimpor pada mode pratinjau lokal.`;
    }

    if (type === 'PENGGUNA') {
      const added: CampusUser[] = validRows.map((cols, idx) => ({
        uid: `usr_imp_${stamp}_${idx}`,
        campusId: cols[0],
        campusIdType: cols[1] as 'NIM' | 'NIDN' | 'NIY',
        name: cols[2],
        email: cols[3],
        unit: cols[4],
        role: (['MAHASISWA', 'DOSEN', 'STAF', 'PETUGAS_SARPRAS'].includes(cols[5]) ? cols[5] : 'MAHASISWA') as UserRole,
        accountStatus: 'PENDING_ACTIVATION',
        whatsappLinked: false,
        telegramLinked: false,
      }));
      setUsers((prev) => [...added, ...prev]);
      appendLocalAudit('IMPOR_PENGGUNA', 'IMPOR', `IMP-${added.length}`, `Mengimpor ${added.length} akun baru (status Menunggu Aktivasi).`);
      return `${added.length} akun pengguna berhasil diimpor dengan status Menunggu Aktivasi.`;
    }

    const addedRooms: Room[] = validRows.map((cols, idx) => ({
      id: `rm_imp_${stamp}_${idx}`,
      roomCode: cols[0],
      name: cols[1],
      building: cols[2],
      capacity: Math.round(Number(cols[3])),
      facilities: cols[5]
        ? cols[5]
            .split(/[;,]/)
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 25)
        : ['Proyektor', 'AC'],
      status: 'TERSEDIA',
      operatingHours: cols[4] || '07:00 - 17:00',
    }));
    setRooms((prev) => [...addedRooms, ...prev]);
    appendLocalAudit('IMPOR_RUANGAN', 'IMPOR', `IMP-${addedRooms.length}`, `Mengimpor ${addedRooms.length} master ruangan.`);
    return `${addedRooms.length} master ruangan berhasil diimpor.`;
  };

  // --- Users Handlers ---
  const handleActivateUser = async (uid: string) => {
    const target = users.find((u) => u.uid === uid);
    if (!target) return;
    if (isBackendAuthenticated && activeCredential) {
      const serverRes = await updateCampusAccountStatusOnServer(activeCredential, {
        targetUid: uid,
        accountStatus: 'ACTIVE',
      });
      if (serverRes.ok) {
        await refreshOperationalSnapshot(activeCredential);
      }
      return;
    }
    setUsers((prev) =>
      prev.map((u) =>
        u.uid === uid ? { ...u, accountStatus: 'ACTIVE', verifiedAt: nowTimestamp() } : u
      )
    );
    appendLocalAudit('AKTIVASI_AKUN', 'PENGGUNA', target.campusId, `Mengaktifkan akun ${target.name}.`);
  };

  const handleSetAccountStatus = async (uid: string, nextStatus: AccountStatus) => {
    const target = users.find((u) => u.uid === uid);
    if (!target) return;
    if (isBackendAuthenticated && activeCredential) {
      const serverRes = await updateCampusAccountStatusOnServer(activeCredential, {
        targetUid: uid,
        accountStatus: nextStatus,
      });
      if (serverRes.ok) {
        await refreshOperationalSnapshot(activeCredential);
      }
      return;
    }
    setUsers((prev) =>
      prev.map((u) =>
        u.uid === uid
          ? {
              ...u,
              accountStatus: nextStatus,
              verifiedAt: nextStatus === 'ACTIVE' ? nowTimestamp() : u.verifiedAt,
            }
          : u
      )
    );
    appendLocalAudit(
      nextStatus === 'ACTIVE' ? 'AKTIVASI_AKUN' : 'NONAKTIFKAN_AKUN',
      'PENGGUNA',
      target.campusId,
      `Mengubah status akun ${target.name} menjadi ${nextStatus}.`
    );
  };

  const handleCreateDemoUser = async (payload: {
    campusId: string;
    campusIdType: CampusIdType;
    name: string;
    email: string;
    unit: string;
    role: 'MAHASISWA' | 'DOSEN' | 'STAF' | 'PETUGAS_SARPRAS';
  }): Promise<{ ok: boolean; message: string }> => {
    const check = validateDemoUserPayload({
      ...payload,
      existingCampusIds: users.map((u) => u.campusId),
      existingEmails: users.map((u) => u.email),
    });
    if (!check.ok) return { ok: false, message: check.error || 'Data akun tidak valid.' };

    if (isBackendAuthenticated && activeCredential) {
      const res = await createDemoUserOnServer(activeCredential, payload);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return { ok: res.ok, message: res.message };
    }

    const created: CampusUser = {
      uid: `usr_demo_${Date.now().toString(36)}`,
      campusId: payload.campusId,
      campusIdType: payload.campusIdType,
      name: payload.name,
      email: payload.email,
      unit: payload.unit,
      role: payload.role,
      accountStatus: 'PENDING_ACTIVATION',
      whatsappLinked: false,
      telegramLinked: false,
    };
    setUsers((prev) => [created, ...prev]);
    appendLocalAudit('TAMBAH_PENGGUNA', 'PENGGUNA', payload.campusId, `Menambahkan pengguna ${payload.name}.`);
    return {
      ok: true,
      message: `Akun ${payload.name} berhasil ditambahkan dengan status Menunggu Aktivasi.`,
    };
  };

  const handleChangeUserRole = async (uid: string, role: UserRole) => {
    const target = users.find((u) => u.uid === uid);
    if (!target) return;
    if (isBackendAuthenticated && activeCredential) {
      const serverRes = await updateCampusAccountStatusOnServer(activeCredential, {
        targetUid: uid,
        role,
      });
      if (serverRes.ok) {
        await refreshOperationalSnapshot(activeCredential);
      }
      return;
    }
    const prevRole = target.role;
    setUsers((prev) => prev.map((u) => (u.uid === uid ? { ...u, role } : u)));
    appendLocalAudit('UBAH_ROLE_PENGGUNA', 'PENGGUNA', target.campusId, `Mengubah role ${target.name} dari ${prevRole} ke ${role}.`);
  };

  const handleToggleChannelLink = async (uid: string, channel: 'whatsapp' | 'telegram') => {
    const target = users.find((u) => u.uid === uid);
    if (!target) return;
    if (isBackendAuthenticated && activeCredential) {
      const res = await toggleUserChannelOnServer(activeCredential, uid, channel);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return;
    }
    setUsers((prev) =>
      prev.map((u) =>
        u.uid === uid
          ? {
              ...u,
              whatsappLinked: channel === 'whatsapp' ? !u.whatsappLinked : u.whatsappLinked,
              telegramLinked: channel === 'telegram' ? !u.telegramLinked : u.telegramLinked,
            }
          : u
      )
    );
    appendLocalAudit('UBAH_TAUTAN_KANAL', 'PENGGUNA', target.campusId, `Mengubah status simulasi tautan ${channel} untuk ${target.name}.`);
  };

  const handleUpdateUserProfile = async (
    uid: string,
    updates: {
      campusId: string;
      campusIdType: CampusIdType;
      name: string;
      email: string;
      unit: string;
      role?: UserRole;
    }
  ): Promise<{ ok: boolean; message: string }> => {
    const target = users.find((u) => u.uid === uid);
    if (!target) return { ok: false, message: 'Pengguna tidak ditemukan.' };
    const cleanName = updates.name.trim();
    const cleanCampusId = updates.campusId.trim();
    const cleanEmail = updates.email.trim().toLowerCase();
    const cleanUnit = updates.unit.trim();
    if (cleanName.length < 2 || cleanCampusId.length < 3 || cleanUnit.length < 2 || !cleanEmail.includes('@')) {
      return { ok: false, message: 'Pastikan nama, nomor ID, email, dan unit terisi dengan benar.' };
    }

    const canChangeTargetRole = activeRole === 'SUPER_ADMIN' && updates.role && updates.role !== target.role;
    if (isBackendAuthenticated && activeCredential) {
      const serverRes = await updateCampusUserProfileOnServer(activeCredential, {
        targetUid: uid,
        campusId: cleanCampusId,
        campusIdType: updates.campusIdType,
        name: cleanName,
        email: cleanEmail,
        unit: cleanUnit,
        ...(canChangeTargetRole ? { role: updates.role } : {}),
      });
      if (!serverRes.ok) {
        return { ok: false, message: serverRes.error || 'Gagal memperbarui data profil di server.' };
      }
      await refreshOperationalSnapshot(activeCredential);
      return { ok: true, message: serverRes.message || `Profil ${cleanName} berhasil diperbarui.` };
    }

    setUsers((prev) =>
      prev.map((u) =>
        u.uid === uid
          ? {
              ...u,
              campusId: cleanCampusId,
              campusIdType: updates.campusIdType,
              name: cleanName,
              email: cleanEmail,
              unit: cleanUnit,
              ...(canChangeTargetRole ? { role: updates.role! } : {}),
            }
          : u
      )
    );
    appendLocalAudit('UBAH_PROFIL_PENGGUNA', 'PENGGUNA', cleanCampusId, `Memperbarui profil ${cleanName}.`);
    return { ok: true, message: `Profil ${cleanName} berhasil diperbarui.` };
  };

  const handleDeleteUser = async (uid: string): Promise<{ ok: boolean; message: string }> => {
    const target = users.find((u) => u.uid === uid);
    if (!target) return { ok: false, message: 'Pengguna tidak ditemukan.' };
    if (currentUserProfile && target.uid === currentUserProfile.uid) {
      return { ok: false, message: 'Akun yang sedang digunakan login tidak dapat dihapus.' };
    }
    if (target.email.toLowerCase() === 'sarprasunikhams@gmail.com') {
      return { ok: false, message: 'Akun Super Admin bootstrap tidak dapat dihapus.' };
    }

    if (isBackendAuthenticated && activeCredential) {
      const serverRes = await deleteCampusUserOnServer(activeCredential, uid);
      if (!serverRes.ok) {
        return { ok: false, message: serverRes.error || 'Gagal menghapus akun di server.' };
      }
      await refreshOperationalSnapshot(activeCredential);
      return { ok: true, message: serverRes.message || `Akun ${target.name} berhasil dihapus.` };
    }

    setUsers((prev) => prev.filter((u) => u.uid !== uid));
    appendLocalAudit('HAPUS_PENGGUNA', 'PENGGUNA', target.campusId, `Menghapus pengguna ${target.name}.`);
    return { ok: true, message: `Akun ${target.name} berhasil dihapus.` };
  };

  // --- Procurement Handlers (Pengadaan Barang Baru & ACC Pimpinan) ---
  const handleCreateProcurement = async (
    draft: ProcurementDraftInput
  ): Promise<{ ok: boolean; message: string; createdId?: string }> => {
    if (activeRole === 'MAHASISWA' || currentUserProfile?.role === 'MAHASISWA') {
      return {
        ok: false,
        message: 'Akses ditolak: mahasiswa tidak memiliki izin untuk mengajukan pengadaan barang.',
      };
    }

    const check = validateProcurementPayload(draft);
    if (!check.ok || !check.normalizedItems) {
      return { ok: false, message: check.error || 'Data usulan pengadaan tidak valid.' };
    }

    const seqNumber = 12 + procurements.length;
    if (isBackendAuthenticated && activeCredential) {
      const res = await createProcurementOnServer(activeCredential, draft);
      if (res.ok) {
        if (res.createdId) setSelectedProcurementId(res.createdId);
        await refreshOperationalSnapshot(activeCredential);
      }
      return res;
    }

    const createdId = `pgd_${Date.now().toString(36)}`;
    const procurementNo = buildProcurementNo(seqNumber);
    const proposalLetterNo = buildProcurementProposalLetterNo(seqNumber);
    const created: ProcurementRequest = {
      id: createdId,
      procurementNo,
      proposalLetterNo,
      requesterUid: 'usr_local_admin',
      requesterName: actorName,
      requesterUnit: draft.requesterUnit.trim(),
      fiscalYear: Number(draft.fiscalYear),
      fundingSource: draft.fundingSource.trim(),
      urgency: draft.urgency,
      justification: draft.justification.trim(),
      items: check.normalizedItems,
      totalEstimatedCost: check.totalEstimatedCost ?? 0,
      status: 'PENDING_REVIEW',
      createdAt: nowTimestamp(),
    };

    setProcurements((prev) => [created, ...prev]);
    setSelectedProcurementId(createdId);
    appendLocalAudit(
      'AJUKAN_PENGADAAN_BARANG',
      'PENGADAAN',
      procurementNo,
      `Mengajukan usulan pengadaan ${procurementNo} (${created.items.length} jenis barang).`
    );

    return {
      ok: true,
      createdId,
      message: `Usulan ${procurementNo} berhasil disimpan. Silakan unduh PDF atau cetak berkas untuk dimintakan ACC Pimpinan.`,
    };
  };

  const handleDecideProcurement = async (
    id: string,
    decision: 'APPROVED' | 'REJECTED',
    approverLabel: string,
    notes: string
  ): Promise<{ ok: boolean; message: string }> => {
    const req = procurements.find((p) => p.id === id);
    if (!req) return { ok: false, message: 'Usulan pengadaan tidak ditemukan.' };
    if (!canRecordProcurementDecisionRole(activeRole)) {
      return {
        ok: false,
        message: 'Hanya Pimpinan, Admin SARPRAS, atau Super Admin yang berwenang mencatat ACC pimpinan.',
      };
    }
    if (req.status !== 'PENDING_REVIEW') {
      return { ok: false, message: `Usulan ${req.procurementNo} sudah diproses sebelumnya.` };
    }

    if (isBackendAuthenticated && activeCredential) {
      const res = await decideProcurementOnServer(
        activeCredential,
        id,
        decision,
        approverLabel,
        notes
      );
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    const cleanNotes = notes.trim();
    if (decision === 'REJECTED' && cleanNotes.length < 3) {
      return { ok: false, message: 'Alasan penolakan atau catatan revisi wajib diisi.' };
    }

    const finalApprover = (approverLabel.trim() || actorName).slice(0, 120);
    const finalNotes =
      cleanNotes || (decision === 'APPROVED' ? 'Disetujui (ACC Pimpinan) untuk direalisasikan.' : '');

    setProcurements((prev) =>
      prev.map((p) =>
        p.id === id
          ? {
              ...p,
              status: decision,
              decisionBy: finalApprover,
              decisionAt: nowTimestamp(),
              decisionNotes: finalNotes,
            }
          : p
      )
    );
    appendLocalAudit(
      decision === 'APPROVED' ? 'ACC_PENGADAAN_PIMPINAN' : 'TOLAK_PENGADAAN_PIMPINAN',
      'PENGADAAN',
      req.procurementNo,
      decision === 'APPROVED'
        ? `Mencatat ACC Pimpinan (${finalApprover}) untuk usulan ${req.procurementNo}.`
        : `Menolak/revisi usulan ${req.procurementNo}: ${finalNotes}`
    );

    return {
      ok: true,
      message:
        decision === 'APPROVED'
          ? `ACC Pimpinan untuk ${req.procurementNo} berhasil dicatat.`
          : `Usulan ${req.procurementNo} ditandai ditolak/perlu revisi.`,
    };
  };

  const handleRealizeProcurement = async (
    id: string
  ): Promise<{ ok: boolean; message: string }> => {
    const req = procurements.find((p) => p.id === id);
    if (!req) return { ok: false, message: 'Usulan pengadaan tidak ditemukan.' };
    if (!canRealizeProcurementRole(activeRole)) {
      return {
        ok: false,
        message: 'Hanya Admin SARPRAS atau Super Admin yang berwenang merealisasikan barang ke Master Aset.',
      };
    }
    if (req.status !== 'APPROVED') {
      return {
        ok: false,
        message: 'Realisasi ke inventaris hanya dapat dicatat setelah usulan berstatus Disetujui (ACC Pimpinan).',
      };
    }

    if (isBackendAuthenticated && activeCredential) {
      const res = await realizeProcurementOnServer(activeCredential, id);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return { ok: res.ok, message: res.message };
    }

    const nowStr = nowTimestamp();
    const yearShort = String(req.fiscalYear).slice(-2);
    const createdAssets: Asset[] = req.items.map((item, idx) => {
      const seq = assets.length + idx + 1;
      const catCode = item.category.slice(0, 2).toUpperCase().replace(/[^A-Z]/g, 'AS');
      const assetCode = `G.A/PGD/${catCode}/${yearShort}/${String(seq).padStart(3, '0')}`;
      return {
        id: `ast_pgd_${Date.now()}_${idx}`,
        assetCode,
        name: item.itemName,
        brandSpec: item.brandSpec || '-',
        category: item.category,
        location: item.targetLocation,
        pic: req.requesterName,
        totalQty: item.qty,
        availableQty: item.qty,
        unit: item.unit,
        unitPrice: item.estimatedUnitPrice,
        totalPrice: item.subtotal,
        condition: 'BAIK',
        acquisitionYear: req.fiscalYear,
        fundingSource: req.fundingSource,
        status: 'TERSEDIA',
        description: `Pengadaan baru dari usulan ${req.procurementNo} (${req.requesterUnit}).`,
        history: [
          {
            id: `his_pgd_${Date.now()}_${idx}`,
            date: nowStr,
            type: 'INSPEKSI',
            summary: `Diterima dari realisasi pengadaan ${req.procurementNo} (${item.qty} ${item.unit}).`,
            actorName,
          },
        ],
      };
    });

    const createdAssetCodes = createdAssets.map((a) => a.assetCode);
    setAssets((prev) => [...createdAssets, ...prev]);
    setProcurements((prev) =>
      prev.map((p) =>
        p.id === id
          ? {
              ...p,
              status: 'COMPLETED',
              realizedAt: nowStr,
              realizedBy: actorName,
              realizedAssetCodes: createdAssetCodes,
            }
          : p
      )
    );
    appendLocalAudit(
      'REALISASI_PENGADAAN_ASET',
      'PENGADAAN',
      req.procurementNo,
      `Merealisasikan ${req.procurementNo} dan menambahkan ${createdAssetCodes.length} item ke Master Aset (${createdAssetCodes.join(', ')}).`
    );

    return {
      ok: true,
      message: `Realisasi ${req.procurementNo} selesai dan ${createdAssetCodes.length} barang baru otomatis masuk ke Master Aset.`,
    };
  };

  const handleUpdateProcurement = async (
    id: string,
    draft: ProcurementDraftInput
  ): Promise<{ ok: boolean; message: string }> => {
    if (activeRole === 'MAHASISWA' || currentUserProfile?.role === 'MAHASISWA') {
      return {
        ok: false,
        message: 'Akses ditolak: mahasiswa tidak memiliki izin untuk mengubah pengadaan barang.',
      };
    }
    const req = procurements.find((p) => p.id === id);
    if (!req) return { ok: false, message: 'Usulan pengadaan tidak ditemukan.' };
    if (req.status !== 'PENDING_REVIEW') {
      return { ok: false, message: 'Hanya usulan berstatus Menunggu ACC yang dapat diubah.' };
    }
    const check = validateProcurementPayload(draft);
    if (!check.ok || !check.normalizedItems) {
      return { ok: false, message: check.error || 'Data perubahan usulan pengadaan tidak valid.' };
    }

    if (isBackendAuthenticated && activeCredential) {
      const res = await updateProcurementOnServer(activeCredential, id, draft);
      if (res.ok) await refreshOperationalSnapshot(activeCredential);
      return res;
    }

    setProcurements((prev) =>
      prev.map((p) =>
        p.id === id
          ? {
              ...p,
              requesterUnit: draft.requesterUnit.trim(),
              fiscalYear: Number(draft.fiscalYear),
              fundingSource: draft.fundingSource.trim(),
              urgency: draft.urgency,
              justification: draft.justification.trim(),
              items: check.normalizedItems!,
              totalEstimatedCost: check.totalEstimatedCost ?? 0,
            }
          : p
      )
    );
    appendLocalAudit(
      'UBAH_PENGADAAN_BARANG',
      'PENGADAAN',
      req.procurementNo,
      `Memperbarui usulan pengadaan ${req.procurementNo}.`
    );
    return { ok: true, message: `Usulan ${req.procurementNo} berhasil diperbarui.` };
  };

  const handleDeleteProcurement = async (id: string): Promise<{ ok: boolean; message: string }> => {
    if (activeRole === 'MAHASISWA' || currentUserProfile?.role === 'MAHASISWA') {
      return {
        ok: false,
        message: 'Akses ditolak: mahasiswa tidak memiliki izin untuk menghapus pengadaan barang.',
      };
    }
    const req = procurements.find((p) => p.id === id);
    if (!req) return { ok: false, message: 'Usulan pengadaan tidak ditemukan.' };
    if (req.status !== 'PENDING_REVIEW') {
      return { ok: false, message: `Usulan berstatus ${req.status} tidak dapat dihapus.` };
    }

    if (isBackendAuthenticated && activeCredential) {
      const res = await deleteProcurementOnServer(activeCredential, id);
      if (res.ok) {
        if (selectedProcurementId === id) {
          setSelectedProcurementId(null);
        }
        await refreshOperationalSnapshot(activeCredential);
      }
      return res;
    }

    setProcurements((prev) => {
      const next = prev.filter((p) => p.id !== id);
      if (selectedProcurementId === id) {
        setSelectedProcurementId(next[0]?.id ?? null);
      }
      return next;
    });
    appendLocalAudit('HAPUS_PENGADAAN_BARANG', 'PENGADAAN', req.procurementNo, `Menghapus usulan pengadaan ${req.procurementNo}.`);
    return { ok: true, message: `Usulan pengadaan ${req.procurementNo} berhasil dihapus.` };
  };

  // --- Gate Screens ---
  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="text-sm text-amber-200">Memuat sistem SARPRAS...</div>
      </div>
    );
  }

  if (!supabaseAuthSession && !campusSession && !localPreviewMode) {
    return (
      <LoginView
        loginTab={loginTab}
        onChangeTab={(tab) => {
          setLoginTab(tab);
          setAuthError(null);
        }}
        authError={authError}
        notice={campusAuthNotice}
        busy={campusAuthBusy}
        supabaseConfigured={supabaseClientConfigured}
        isProdBuild={IS_PROD_BUILD}
        bootstrapStatus={bootstrapStatus}
        loginCampusId={loginCampusId}
        onChangeLoginCampusId={setLoginCampusId}
        loginPassword={loginPassword}
        onChangeLoginPassword={setLoginPassword}
        onSubmitLogin={handleCampusLogin}
        regCategory={regCategory}
        onChangeRegCategory={setRegCategory}
        regCampusId={regCampusId}
        onChangeRegCampusId={setRegCampusId}
        regName={regName}
        onChangeRegName={setRegName}
        regUnit={regUnit}
        onChangeRegUnit={setRegUnit}
        regEmail={regEmail}
        onChangeRegEmail={setRegEmail}
        regPassword={regPassword}
        onChangeRegPassword={setRegPassword}
        onSubmitRegister={handleCampusRegister}
        resetCampusId={resetCampusId}
        onChangeResetCampusId={setResetCampusId}
        resetCode={resetCode}
        onChangeResetCode={setResetCode}
        resetNewPassword={resetNewPassword}
        onChangeResetNewPassword={setResetNewPassword}
        onSubmitReset={handleCampusResetPassword}
        bootCampusId={bootCampusId}
        onChangeBootCampusId={setBootCampusId}
        bootPasscode={bootPasscode}
        onChangeBootPasscode={setBootPasscode}
        bootPassword={bootPassword}
        onChangeBootPassword={setBootPassword}
        onSubmitBootstrap={handleBootstrapSetup}
        onGoogleSignIn={() => void handleGoogleSignIn()}
        onEnterLocalPreview={enterLocalPreview}
      />
    );
  }

  if (
    (supabaseAuthSession || campusSession) &&
    currentUserProfile &&
    currentUserProfile.accountStatus !== 'ACTIVE' &&
    !localPreviewMode
  ) {
    return (
      <PendingActivationView
        profile={currentUserProfile}
        isProdBuild={IS_PROD_BUILD}
        onSignOut={() => void handleSignOutAll()}
        onEnterLocalPreview={enterLocalPreview}
      />
    );
  }

  const staffList = users.filter((u) => u.role === 'PETUGAS_SARPRAS' || u.role === 'ADMIN_SARPRAS');
  const pendingBorrowCount = borrowRequests.filter((r) => r.status === 'PENDING_REVIEW').length;
  const pendingBookingCount = bookings.filter((b) => b.status === 'PENDING_REVIEW').length;
  const openDamageCount = damageReports.filter((d) => d.status !== 'CLOSED').length;
  const pendingProcurementCount = procurements.filter((p) => p.status === 'PENDING_REVIEW').length;

  return (
    <>
    <Layout
      activeSection={activeSection}
      onSelectSection={navigateToSection}
      activeRole={activeRole}
      onChangeRole={setActiveRole}
      pendingBorrowCount={pendingBorrowCount}
      pendingBookingCount={pendingBookingCount}
      openDamageCount={openDamageCount}
      pendingProcurementCount={pendingProcurementCount}
      authMode={isSupabaseGoogleActive ? 'SUPABASE' : isCampusAuthActive ? 'CAMPUS_ID' : 'LOCAL_PREVIEW'}
      currentUserProfile={currentUserProfile}
      onSignOut={() => void handleSignOutAll()}
      onSwitchToAuth={() => setLocalPreviewMode(false)}
      onOpenPasswordModal={isBackendAuthenticated ? handleOpenPasswordModal : undefined}
    >
      {activeSection === 'overview' && (
        <OverviewDashboard
          activeRole={activeRole}
          borrowRequests={hydratedBorrowRequests}
          bookings={bookings}
          assets={assets}
          rooms={rooms}
          damageReports={damageReports}
          procurements={procurements}
          onNavigate={navigateToSection}
          onInspectBorrow={(id) => {
            setSelectedBorrowId(id);
            navigateToSection('borrowings');
          }}
        />
      )}

      {activeSection === 'borrowings' && (
        <BorrowingsView
          requests={hydratedBorrowRequests}
          assets={assets}
          activeRole={activeRole}
          selectedRequestId={selectedBorrowId}
          onSelectRequest={setSelectedBorrowId}
          onApprove={handleApproveBorrow}
          onReject={handleRejectBorrow}
          onRevokeQr={handleRevokeQrTicket}
          onHandover={handleHandoverBorrow}
          onReturn={handleReturnBorrow}
          onCreateManual={handleCreateManualBorrow}
          onUpdateBorrow={handleUpdateBorrow}
          onDeleteBorrow={handleDeleteBorrow}
          onHydrateQrTicket={handleHydrateQrTicket}
          onExtendQrTicket={handleExtendQrTicket}
        />
      )}

      {activeSection === 'rooms' && (
        <RoomsView
          rooms={rooms}
          bookings={bookings}
          slotLocks={slotLocks}
          activeRole={activeRole}
          defaultRequesterName={currentUserProfile?.name || ''}
          defaultRequesterUnit={currentUserProfile?.unit || ''}
          onApproveBooking={handleApproveBooking}
          onRejectBooking={handleRejectBooking}
          onRescheduleBooking={handleRescheduleBooking}
          onCancelBooking={handleCancelBooking}
          onCheckInBooking={handleCheckInBooking}
          onCompleteBooking={handleCompleteBooking}
          onCreateBooking={handleCreateBooking}
          onUpdateBooking={handleUpdateBooking}
          onDeleteBooking={handleDeleteBooking}
          onAddRoom={handleAddRoom}
          onUpdateRoom={handleUpdateRoom}
          onDeleteRoom={handleDeleteRoom}
          onUpdateRoomStatus={handleUpdateRoomStatus}
        />
      )}

      {activeSection === 'assets' &&
        (importDrawerType === 'ASET' ? (
          <ImportDataView
            existingUsers={users}
            existingAssets={assets}
            existingRooms={rooms}
            activeRole={activeRole}
            initialImportType="ASET"
            onNavigateToAssets={() => setImportDrawerType(null)}
            onClose={() => setImportDrawerType(null)}
            onCommitImport={handleCommitImport}
          />
        ) : (
          <AssetsView
            assets={assets}
            assetItems={assetItems}
            assetMovements={assetMovements}
            masterRefs={effectiveAssetMasterRefs}
            activeRole={activeRole}
            onAddAsset={handleAddAsset}
            onUpdateAsset={handleUpdateAsset}
            onDeleteAsset={handleDeleteAsset}
            onAddAssetItem={handleAddAssetItem}
            onUpdateAssetItem={handleUpdateAssetItem}
            onDeleteAssetItem={handleDeleteAssetItem}
            onSaveMasterRefs={handleSaveAssetMasterRefs}
            onMutateAsset={handleMutateAsset}
            onNavigateToImportAssets={() => setImportDrawerType('ASET')}
          />
        ))}

      {activeSection === 'procurement' && (
        <ProcurementView
          procurements={procurements}
          activeRole={activeRole}
          actorName={actorName}
          selectedId={selectedProcurementId}
          onSelect={setSelectedProcurementId}
          onCreateProcurement={handleCreateProcurement}
          onUpdateProcurement={handleUpdateProcurement}
          onDeleteProcurement={handleDeleteProcurement}
          onDecideProcurement={handleDecideProcurement}
          onRealizeProcurement={handleRealizeProcurement}
        />
      )}

      {activeSection === 'damage' && (
        <DamageReportsView
          reports={damageReports}
          assets={assets}
          staffList={staffList}
          activeRole={activeRole}
          onAssignStaff={handleAssignStaff}
          onUpdateProgress={handleUpdateDamageProgress}
          onCreateReport={handleCreateDamageReport}
          onUpdateReport={handleUpdateDamageReport}
          onDeleteReport={handleDeleteDamageReport}
        />
      )}

      {activeSection === 'users' &&
        (importDrawerType === 'PENGGUNA' ? (
          <ImportDataView
            existingUsers={users}
            existingAssets={assets}
            existingRooms={rooms}
            activeRole={activeRole}
            initialImportType="PENGGUNA"
            onClose={() => setImportDrawerType(null)}
            onCommitImport={handleCommitImport}
          />
        ) : (
          <UsersView
            users={users}
            currentUserUid={currentUserProfile?.uid}
            activeRole={activeRole}
            onActivateUser={handleActivateUser}
            onSetAccountStatus={handleSetAccountStatus}
            onChangeUserRole={handleChangeUserRole}
            onUpdateUserProfile={handleUpdateUserProfile}
            onDeleteUser={handleDeleteUser}
            onGenerateChannelOtp={async (user, channel) => {
              if (!isBackendAuthenticated || !activeCredential) {
                return {
                  ok: false,
                  error:
                    'Masuk dengan ID Kampus atau Google untuk membuat kode OTP tautan kanal di server.',
                };
              }
              return requestChannelOtpChallenge(activeCredential, {
                channel,
                actorRole: activeRole,
                targetUser: user,
              });
            }}
            onGeneratePasswordResetCode={async (user) => {
              if (!isBackendAuthenticated || !activeCredential) {
                return {
                  ok: false,
                  error:
                    'Masuk dengan akun Admin terlebih dahulu untuk menerbitkan kode reset password.',
                };
              }
              return requestAdminResetCode(activeCredential, user.uid);
            }}
            onNavigateToImportUsers={() => setImportDrawerType('PENGGUNA')}
            onCreateDemoUser={handleCreateDemoUser}
          />
        ))}

      {activeSection === 'reports' && (
        <ReportsAuditView
          activeRole={activeRole}
          actorName={actorName}
          actorUid={currentUserProfile?.uid}
          supabaseConfigured={supabaseClientConfigured}
          users={users}
          borrowRequests={hydratedBorrowRequests}
          bookings={bookings}
          assets={assets}
          assetItems={assetItems}
          rooms={rooms}
          damageReports={damageReports}
          procurements={procurements}
          auditLogs={auditLogs}
          onRecordExport={async (reportType) => {
            if (isBackendAuthenticated && activeCredential) {
              await appendAuditLogOnServer(
                activeCredential,
                'EKSPOR_LAPORAN',
                'LAPORAN',
                'REKAP-2026',
                reportType
              );
              await refreshOperationalSnapshot(activeCredential);
            } else {
              appendLocalAudit('EKSPOR_LAPORAN', 'LAPORAN', 'REKAP-2026', reportType);
            }
          }}
          onServerExportBackup={
            isBackendAuthenticated && activeCredential
              ? async () => {
                  const res = await exportBackupWithServer(activeCredential, {
                    actorRole: activeRole,
                    actorName,
                    data: {
                      users,
                      assets,
                      assetItems,
                      rooms,
                      bookings,
                      borrowRequests: hydratedBorrowRequests,
                      damageReports,
                      procurements,
                    },
                  });
                  return {
                    ok: res.ok,
                    bundle: res.bundle as SarprasBackupBundle | undefined,
                    error: res.error,
                  };
                }
              : undefined
          }
          onServerVerifyRestore={
            isBackendAuthenticated && activeCredential
              ? async (rawJsonText) => {
                  const res = await verifyRestoreBackupWithServer(activeCredential, {
                    actorRole: activeRole,
                    rawJsonText,
                  });
                  return {
                    ok: res.ok,
                    bundle: res.bundle as SarprasBackupBundle | undefined,
                    error: res.error,
                  };
                }
              : undefined
          }
          onRestoreBackup={async (bundle) => {
            if (isBackendAuthenticated && activeCredential) {
              const res = await restoreMasterBackupOnServer(activeCredential, bundle);
              if (!res.ok) {
                throw new Error(res.message);
              }
              await refreshOperationalSnapshot(activeCredential);
              return res.message;
            }

            setUsers(bundle.data.users);
            setAssets(bundle.data.assets);
            setAssetItems(bundle.data.assetItems);
            setRooms(bundle.data.rooms);
            setBookings(bundle.data.bookings);
            setBorrowRequests(bundle.data.borrowRequests);
            setDamageReports(bundle.data.damageReports);
            if (bundle.data.procurements) {
              setProcurements(bundle.data.procurements);
            }
            appendLocalAudit(
              'PULIHKAN_BACKUP_JSON',
              'LAPORAN',
              bundle.checksumSha256.slice(0, 24),
              `Memulihkan snapshot lengkap (${bundle.counts.assets} aset, ${bundle.counts.rooms} ruangan, ${bundle.counts.borrowRequests} peminjaman).`
            );
            return `Snapshot cadangan (${bundle.exportedAt}) berhasil dipulihkan pada mode pratinjau lokal.`;
          }}
        />
      )}
    </Layout>

    {showPasswordModal && currentUserProfile && (
      <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 no-print">
        <div className="max-w-md w-full glass-modal rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-display font-bold text-amber-300">
                {currentUserProfile.authMethod === 'CAMPUS_PASSWORD' ||
                currentUserProfile.authMethod === 'HYBRID'
                  ? 'Ubah Password Login Kampus'
                  : 'Set Password Login ID Kampus'}
              </h2>
              <p className="text-xs text-slate-300/80 mt-1">
                {currentUserProfile.authMethod === 'CAMPUS_PASSWORD' ||
                currentUserProfile.authMethod === 'HYBRID'
                  ? 'Memperbarui password akan mencabut sesi perangkat lain secara otomatis.'
                  : 'Tautkan password agar akun Google Anda juga dapat login menggunakan NIM / NIDN / NIY tanpa kehilangan data.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowPasswordModal(false)}
              className="p-1 text-slate-400 hover:text-amber-200 rounded"
              aria-label="Tutup modal password"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {pwModalStatus && (
            <div
              className={`p-3 rounded-lg border text-xs ${
                pwModalStatus.type === 'ok'
                  ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
                  : 'bg-rose-500/15 border-rose-400/35 text-rose-200'
              }`}
            >
              {pwModalStatus.text}
            </div>
          )}

          <form onSubmit={handleSubmitPasswordModal} className="space-y-3">
            {currentUserProfile.authMethod === 'CAMPUS_PASSWORD' ||
            currentUserProfile.authMethod === 'HYBRID' ? (
              <div>
                <label className="block text-xs font-medium text-slate-200 mb-1">
                  Password Saat Ini
                </label>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={pwModalCurrent}
                  onChange={(e) => setPwModalCurrent(e.target.value)}
                  className="w-full px-3 py-2 text-sm glass-input rounded-lg"
                />
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-200 mb-1">
                    Jenis ID
                  </label>
                  <select
                    value={pwModalCampusIdType}
                    onChange={(e) => setPwModalCampusIdType(e.target.value as CampusIdType)}
                    disabled={
                      !currentUserProfile.campusId.startsWith('UID-') &&
                      currentUserProfile.role !== 'SUPER_ADMIN'
                    }
                    className="w-full px-2.5 py-2 text-sm glass-input rounded-lg disabled:opacity-60"
                  >
                    <option value="NIM">NIM</option>
                    <option value="NIDN">NIDN</option>
                    <option value="NIY">NIY</option>
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-200 mb-1">
                    Nomor Identitas Kampus
                  </label>
                  <input
                    type="text"
                    required
                    value={pwModalCampusId}
                    onChange={(e) => setPwModalCampusId(e.target.value)}
                    disabled={
                      !currentUserProfile.campusId.startsWith('UID-') &&
                      currentUserProfile.role !== 'SUPER_ADMIN'
                    }
                    placeholder="Masukkan NIM / NIDN / NIY"
                    className="w-full px-3 py-2 text-sm glass-input rounded-lg disabled:opacity-60"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-200 mb-1">
                Password Baru
              </label>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={pwModalNew}
                onChange={(e) => setPwModalNew(e.target.value)}
                placeholder="Min. 8 karakter kombinasi huruf + angka"
                className="w-full px-3 py-2 text-sm glass-input rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-200 mb-1">
                Konfirmasi Password Baru
              </label>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={pwModalConfirm}
                onChange={(e) => setPwModalConfirm(e.target.value)}
                placeholder="Ulangi password baru"
                className="w-full px-3 py-2 text-sm glass-input rounded-lg"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowPasswordModal(false)}
                className="px-4 py-2 text-xs font-medium btn-glass rounded-lg"
              >
                Tutup
              </button>
              <button
                type="submit"
                disabled={pwModalBusy}
                className="px-4 py-2 text-xs font-semibold btn-gold rounded-lg disabled:opacity-60"
              >
                {pwModalBusy ? 'Menyimpan...' : 'Simpan Password'}
              </button>
            </div>
          </form>
        </div>
      </div>
    )}
    </>
  );
}
