import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type Dispatch,
  type FormEvent,
  type SetStateAction,
} from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  BadgeCheck,
  Bell,
  Building2,
  CalendarPlus,
  Check,
  CheckCircle2,
  Coins,
  Cpu,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileCheck2,
  Globe,
  Headphones,
  Image as ImageIcon,
  KeyRound,
  Megaphone,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  advanceAllRentalsCycle,
  createAdminRobot,
  createAdminUser,
  deleteAdminDispatch,
  deleteAdminRental,
  deleteAdminRobot,
  deleteAdminSupportTicket,
  deleteAdminTransaction,
  deleteAdminUser,
  dismissPasswordResetRequest,
  exportAdminDatabase,
  formatUsd,
  importAdminDatabase,
  publishFleetDispatch,
  replyAdminSupportTicket,
  resetUserPasswordByTech,
  reviewAdminTransaction,
  reviewUserKyc,
  sendAdminNotification,
  truncateAddress,
  updateAdminDispatch,
  updateAdminRental,
  updateAdminRobot,
  updateAdminSupportTicketStatus,
  updateAdminUser,
  updateCryptoNetwork,
  updateSiteConfig,
  updateUserRole,
} from '../lib/api.ts';
import {
  formatInternationalPhone,
  parseInternationalPhone,
  type CountryOption,
} from '../lib/countries.ts';
import { useI18n } from '../lib/i18n.tsx';
import { compressImageToDataUrl } from '../lib/imageUpload.ts';
import type {
  AccountStatus,
  AdminOverviewData,
  BinanceCoinSymbol,
  BinanceNetworkCode,
  CorporateDepartment,
  FleetDispatch,
  InvestorProfile,
  KycStatus,
  RobotCategory,
  RobotMachine,
  SiteConfig,
  SupportTicketStatus,
  UserRole,
  WalletTransaction,
} from '../types.ts';
import { CountrySelectField, PhoneDialInputField } from './CountryPhonePicker.tsx';
import { LanguageSelector } from './LanguageSelector.tsx';

interface AdminViewProps {
  currentUser: InvestorProfile;
  data: AdminOverviewData | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onSystemRefresh?: () => Promise<void>;
  onUpdateAdminData?: Dispatch<SetStateAction<AdminOverviewData | null>>;
  onSyncInvestor?: (user: InvestorProfile) => void;
}

function recomputeAdminSummary(next: AdminOverviewData): AdminOverviewData {
  const pendingDeposits = next.pendingTransactions.filter((tx) => tx.type === 'deposit');
  const pendingWithdrawals = next.pendingTransactions.filter((tx) => tx.type === 'withdraw');
  const pendingKycCount = next.users.filter((u) => u.kycStatus === 'pending').length;
  const pendingPasswordResetsCount = next.passwordResetRequests.filter(
    (r) => r.status === 'pending'
  ).length;
  const openSupportTicketsCount = next.supportTickets.filter(
    (t) => t.status === 'open' || t.status === 'in_progress'
  ).length;
  const activeRentalsCount = next.rentals.filter((r) => r.status === 'active').length;

  return {
    ...next,
    summary: {
      ...next.summary,
      pendingDepositsCount: pendingDeposits.length,
      pendingDepositVolume: pendingDeposits.reduce((s, t) => s + t.amount, 0),
      pendingWithdrawalsCount: pendingWithdrawals.length,
      pendingWithdrawalVolume: pendingWithdrawals.reduce((s, t) => s + t.amount, 0),
      pendingKycCount,
      pendingPasswordResetsCount,
      openSupportTicketsCount,
      activeRentalsCount,
    },
  };
}

type AdminTab = 'transfers' | 'kyc' | 'support' | 'users' | 'fleet' | 'cms';

const ADMIN_TAB_STORAGE_KEY = 'nexora_admin_tab';
const VALID_ADMIN_TABS: AdminTab[] = ['transfers', 'kyc', 'support', 'users', 'fleet', 'cms'];

function getInitialAdminTab(): AdminTab {
  if (typeof window === 'undefined') return 'transfers';
  try {
    const saved = window.sessionStorage.getItem(ADMIN_TAB_STORAGE_KEY);
    if (saved && VALID_ADMIN_TABS.includes(saved as AdminTab)) {
      return saved as AdminTab;
    }
  } catch {
    // Ignore storage read errors
  }
  return 'transfers';
}

const DEPARTMENTS: CorporateDepartment[] = [
  'Executive Operations',
  'Finance Department',
  'Technical Department',
  'Compliance Department',
  'Support Department',
  'Fleet Operations',
];

const ROBOT_CATEGORIES: RobotCategory[] = [
  'Warehouse & Logistics',
  'Humanoid AI',
  'Precision Assembly',
  'Autonomous Inspection',
  'Service & Agri',
];

export function AdminView({
  currentUser,
  data,
  loading,
  onRefresh,
  onSystemRefresh,
  onUpdateAdminData,
  onSyncInvestor,
}: AdminViewProps) {
  const { t, fmt, formatDateTime, translateServerMessage } = useI18n();
  const [tab, setTab] = useState<AdminTab>(getInitialAdminTab);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [noteById, setNoteById] = useState<Record<string, string>>({});
  const [kycFilter, setKycFilter] = useState<'all' | 'pending' | 'verified' | 'rejected'>('all');
  const [reReviewKycIds, setReReviewKycIds] = useState<Record<string, boolean>>({});
  const [sessionReviewedTxs, setSessionReviewedTxs] = useState<Record<string, WalletTransaction>>({});
  const [txLedgerFilter, setTxLedgerFilter] = useState<'all' | 'pending' | 'completed' | 'rejected'>('all');
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [fleetSearch, setFleetSearch] = useState('');
  const [fleetVisible, setFleetVisible] = useState(24);
  const [previewImg, setPreviewImg] = useState<{ title: string; url: string } | null>(
    null
  );
  const siteDirtyRef = useRef(false);
  const supportScrollRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // User search & CRUD modals
  const [userSearch, setUserSearch] = useState('');
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [editingUser, setEditingUser] = useState<InvestorProfile | null>(null);
  const [pwResetModal, setPwResetModal] = useState<{
    user: InvestorProfile;
    requestId?: string;
  } | null>(null);
  const [techNewPw, setTechNewPw] = useState('');
  const [showTechNewPw, setShowTechNewPw] = useState(false);
  const [techResetNote, setTechResetNote] = useState('');

  // Create user state
  const [newUserFullName, setNewUserFullName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [showNewUserPassword, setShowNewUserPassword] = useState(false);
  const [newUserPhone, setNewUserPhone] = useState('');
  const [newUserCountry, setNewUserCountry] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('investor');
  const [newUserDepartment, setNewUserDepartment] =
    useState<CorporateDepartment>('Finance Department');
  const [newUserBalance, setNewUserBalance] = useState('0');
  const [newUserKyc, setNewUserKyc] = useState<KycStatus>('verified');

  // Edit user state
  const [editFullName, setEditFullName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editCompany, setEditCompany] = useState('');
  const [editCountry, setEditCountry] = useState('');
  const [editCity, setEditCity] = useState('');
  const [editBalance, setEditBalance] = useState('0');
  const [editHeld, setEditHeld] = useState('0');
  const [editKyc, setEditKyc] = useState<KycStatus>('unverified');
  const [editRole, setEditRole] = useState<UserRole>('investor');
  const [editDepartment, setEditDepartment] =
    useState<CorporateDepartment>('Finance Department');
  const [editStatus, setEditStatus] = useState<AccountStatus>('active');
  const [editBoostDays, setEditBoostDays] = useState('0');

  // Robot CRUD modal state
  const [robotModalOpen, setRobotModalOpen] = useState(false);
  const [editingRobot, setEditingRobot] = useState<RobotMachine | null>(null);
  const [rName, setRName] = useState('');
  const [rModel, setRModel] = useState('');
  const [rCategory, setRCategory] = useState<RobotCategory>('Warehouse & Logistics');
  const [rHub, setRHub] = useState('Munich Hub #1');
  const [rTagline, setRTagline] = useState('');
  const [rDesc, setRDesc] = useState('');
  const [rPrice, setRPrice] = useState('1500');
  const [rRate, setRRate] = useState('1.10');
  const [rCycle, setRCycle] = useState('40');
  const [rTotalUnits, setRTotalUnits] = useState('10');
  const [rAvailUnits, setRAvailUnits] = useState('10');
  const [rRefBonus, setRRefBonus] = useState('82.5');
  const [rImageUrl, setRImageUrl] = useState('');

  // Dispatch form & editing
  const [editingDispatch, setEditingDispatch] = useState<FleetDispatch | null>(null);
  const [dispCategory, setDispCategory] = useState('Deployment');
  const [dispTitle, setDispTitle] = useState('');
  const [dispSummary, setDispSummary] = useState('');
  const [dispImageUrl, setDispImageUrl] = useState('');

  // Notification broadcast form
  const [notifTarget, setNotifTarget] = useState('all');
  const [notifTitle, setNotifTitle] = useState('');
  const [notifMsg, setNotifMsg] = useState('');

  // SiteConfig editor form (initialized lazily from data.siteConfig when opened)
  const [siteDraft, setSiteDraft] = useState<SiteConfig | null>(null);

  // Support Department state (pictures & text messages only)
  const [supportStatusFilter, setSupportStatusFilter] = useState<'all' | SupportTicketStatus>('all');
  const [supportSearch, setSupportSearch] = useState('');
  const [supportReplyByTicket, setSupportReplyByTicket] = useState<Record<string, string>>({});
  const [supportImgByTicket, setSupportImgByTicket] = useState<Record<string, string>>({});

  // Crypto Wallet editor
  const [coinSymbol, setCoinSymbol] = useState<BinanceCoinSymbol>('USDT');
  const [networkCode, setNetworkCode] = useState<BinanceNetworkCode>('TRC20');
  const [coinAddress, setCoinAddress] = useState('');
  const [coinMemo, setCoinMemo] = useState('');
  const [coinMinDep, setCoinMinDep] = useState('50');
  const [coinMinWith, setCoinMinWith] = useState('20');
  const [coinFee, setCoinFee] = useState('1');

  const isMaster = currentUser.role === 'master_admin';
  const canManageDownwardUsers = isMaster || currentUser.role === 'admin';
  const canApproveFinance =
    isMaster ||
    currentUser.role === 'admin' ||
    currentUser.department === 'Finance Department';
  const assignableRoles: UserRole[] = isMaster
    ? ['investor', 'moderator', 'admin']
    : ['investor', 'moderator'];
  const selectableDepartments = isMaster
    ? DEPARTMENTS
    : DEPARTMENTS.filter((d) => d !== 'Executive Operations');

  useEffect(() => {
    try {
      window.sessionStorage.setItem(ADMIN_TAB_STORAGE_KEY, tab);
    } catch {
      // Ignore storage write errors
    }
  }, [tab]);

  useEffect(() => {
    if (!canManageDownwardUsers && tab === 'cms') {
      setTab('transfers');
    }
  }, [canManageDownwardUsers, tab]);

  const patchAdminData = useCallback(
    (updater: (prev: AdminOverviewData) => AdminOverviewData) => {
      onUpdateAdminData?.((prev) => (prev ? recomputeAdminSummary(updater(prev)) : prev));
    },
    [onUpdateAdminData]
  );

  const syncAll = useCallback(async () => {
    if (onSystemRefresh) {
      await onSystemRefresh();
    } else {
      await onRefresh();
    }
  }, [onRefresh, onSystemRefresh]);

  const clearStatus = () => {
    setError(null);
    setModalError(null);
    setFeedback(null);
  };

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => {
      setFeedback((cur) => (cur === feedback ? null : cur));
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  useEffect(() => {
    if (!confirmDeleteKey) return;
    const timer = window.setTimeout(() => {
      setConfirmDeleteKey((cur) => (cur === confirmDeleteKey ? null : cur));
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteKey]);

  const runWithDeleteConfirm = async (key: string, fn: () => Promise<void>) => {
    if (confirmDeleteKey !== key) {
      setConfirmDeleteKey(key);
      return;
    }
    setConfirmDeleteKey(null);
    await fn();
  };

  const getErr = (err: unknown, fallback: string) =>
    err instanceof Error ? translateServerMessage(err.message) : fallback;

  const syncCryptoFields = useCallback(
    (symbol: BinanceCoinSymbol, net: BinanceNetworkCode) => {
      const coins = data?.cryptoCoins ?? [];
      const c = coins.find((x) => x.symbol === symbol) ?? coins[0];
      if (!c) return;
      const n = c.networks.find((x) => x.networkCode === net) ?? c.networks[0];
      if (!n) return;
      setCoinSymbol(c.symbol);
      setNetworkCode(n.networkCode);
      setCoinAddress(n.depositAddress);
      setCoinMemo(n.memo || '');
      setCoinMinDep(String(n.minDepositUsd));
      setCoinMinWith(String(n.minWithdrawUsd));
      setCoinFee(String(n.withdrawFeeUsd));
    },
    [data?.cryptoCoins]
  );

  useEffect(() => {
    if (data?.siteConfig && !siteDirtyRef.current) {
      setSiteDraft(data.siteConfig);
    }
  }, [data?.siteConfig]);

  useEffect(() => {
    if (data?.cryptoCoins && data.cryptoCoins.length > 0 && !coinAddress) {
      syncCryptoFields(coinSymbol, networkCode);
    }
  }, [data?.cryptoCoins, coinAddress, coinSymbol, networkCode, syncCryptoFields]);

  useEffect(() => {
    if (!previewImg && !robotModalOpen && !editingUser && !pwResetModal && !showCreateUser) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (previewImg) setPreviewImg(null);
      else if (robotModalOpen) {
        setModalError(null);
        setRobotModalOpen(false);
      } else if (editingUser) {
        setModalError(null);
        setEditingUser(null);
      } else if (pwResetModal) {
        setModalError(null);
        setPwResetModal(null);
      } else if (showCreateUser) {
        setModalError(null);
        setShowCreateUser(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewImg, robotModalOpen, editingUser, pwResetModal, showCreateUser]);

  const openEditUser = (u: InvestorProfile) => {
    clearStatus();
    setEditingUser(u);
    setEditFullName(u.fullName);
    setEditPhone(u.phone);
    setEditCompany(u.companyName);
    setEditCountry(u.country);
    setEditCity(u.city || '');
    setEditBalance(String(u.walletBalance));
    setEditHeld(String(u.heldBalance));
    setEditKyc(u.kycStatus);
    setEditRole(u.role);
    setEditDepartment(u.department || 'Finance Department');
    setEditStatus(u.accountStatus);
    setEditBoostDays('0');
  };

  const openRobotModal = (robot?: RobotMachine) => {
    clearStatus();
    if (robot) {
      setEditingRobot(robot);
      setRName(robot.name);
      setRModel(robot.modelCode);
      setRCategory(robot.category);
      setRHub(robot.facilityHub);
      setRTagline(robot.tagline);
      setRDesc(robot.description);
      setRPrice(String(robot.rentalPrice));
      setRRate(String(robot.dailyReturnRate));
      setRCycle(String(robot.cycleDays));
      setRTotalUnits(String(robot.totalUnits));
      setRAvailUnits(String(robot.availableUnits));
      setRRefBonus(
        String(
          robot.referralBonusUsd ??
            Number(
              (
                (robot.rentalPrice * (data?.siteConfig.referralRewardRatePct ?? 5.5)) /
                100
              ).toFixed(2)
            )
        )
      );
      setRImageUrl(robot.imageUrl);
    } else {
      setEditingRobot(null);
      setRName('');
      setRModel('');
      setRCategory('Warehouse & Logistics');
      setRHub('Munich Hub #1');
      setRTagline('');
      setRDesc('');
      setRPrice('2600');
      setRRate('1.78');
      setRCycle('45');
      setRTotalUnits('12');
      setRAvailUnits('12');
      setRRefBonus('143');
      setRImageUrl('/src/assets/images/robot_logistics_amr_1795701350768.jpg');
    }
    setRobotModalOpen(true);
  };

  const handleImageUpload = async (
    e: ChangeEvent<HTMLInputElement>,
    setter: (val: string) => void
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageToDataUrl(file, 960, 0.82);
      setter(compressed);
    } catch (err) {
      setError(getErr(err, t.common.retry));
    }
  };

  const handleExportBackup = async () => {
    setBusyId('export-db');
    clearStatus();
    try {
      const res = await exportAdminDatabase();
      const blob = new Blob([JSON.stringify(res, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().slice(0, 10);
      const a = document.createElement('a');
      a.href = url;
      a.download = `nexora-db-backup-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setFeedback(fmt(t.admin.fbBackupExported, { count: allUsers.length }));
    } catch (err) {
      setError(getErr(err, t.admin.errBackupFailed));
    } finally {
      setBusyId(null);
    }
  };

  const handleImportBackup = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusyId('import-db');
    clearStatus();
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as { snapshot?: unknown };
      const snapshot = parsed && typeof parsed === 'object' && 'snapshot' in parsed
        ? parsed.snapshot
        : parsed;
      const res = await importAdminDatabase(snapshot);
      await syncAll();
      setFeedback(fmt(t.admin.fbBackupRestored, { count: res.usersCount }));
    } catch (err) {
      setError(getErr(err, t.admin.errBackupFailed));
    } finally {
      setBusyId(null);
    }
  };

  const handleTxReview = async (txId: string, action: 'approve' | 'reject') => {
    setBusyId(txId);
    setBusyAction(action);
    clearStatus();
    try {
      const res = await reviewAdminTransaction(txId, {
        action,
        adminNote: noteById[txId]?.trim() || undefined,
      });
      setSessionReviewedTxs((prev) => ({ ...prev, [txId]: res.transaction }));
      setNoteById((prev) => {
        const next = { ...prev };
        delete next[txId];
        return next;
      });
      patchAdminData((prev) => ({
        ...prev,
        pendingTransactions: prev.pendingTransactions.filter((t) => t.id !== txId),
        allTransactions: prev.allTransactions.map((t) =>
          t.id === txId ? res.transaction : t
        ),
        users: prev.users.map((u) => (u.id === res.investor.id ? res.investor : u)),
      }));
      onSyncInvestor?.(res.investor);
      setFeedback(action === 'approve' ? t.admin.fbTxApproved : t.admin.fbTxRejected);
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
      setBusyAction(null);
    }
  };

  const handleDeleteTx = async (txId: string) => {
    setBusyId(txId);
    clearStatus();
    try {
      await deleteAdminTransaction(txId);
      setSessionReviewedTxs((prev) => {
        const next = { ...prev };
        delete next[txId];
        return next;
      });
      patchAdminData((prev) => ({
        ...prev,
        pendingTransactions: prev.pendingTransactions.filter((t) => t.id !== txId),
        allTransactions: prev.allTransactions.filter((t) => t.id !== txId),
      }));
      setFeedback(t.admin.fbTxDeleted);
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleKycReview = async (userId: string, action: 'approve' | 'reject') => {
    setBusyId(userId);
    setBusyAction(action);
    clearStatus();
    try {
      const res = await reviewUserKyc(userId, {
        action,
        reviewNote: noteById[userId]?.trim() || undefined,
      });
      setNoteById((prev) => {
        const next = { ...prev };
        delete next[userId];
        return next;
      });
      setReReviewKycIds((prev) => {
        const next = { ...prev };
        delete next[userId];
        return next;
      });
      patchAdminData((prev) => ({
        ...prev,
        users: prev.users.map((u) => (u.id === userId ? res.user : u)),
      }));
      onSyncInvestor?.(res.user);
      setFeedback(action === 'approve' ? t.admin.fbKycApproved : t.admin.fbKycDeclined);
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
      setBusyAction(null);
    }
  };

  const handleRoleUpdate = async (userId: string, role: UserRole) => {
    setBusyId(userId);
    clearStatus();
    try {
      const res = await updateUserRole(userId, { role });
      patchAdminData((prev) => ({
        ...prev,
        users: prev.users.map((u) => (u.id === userId ? res.user : u)),
      }));
      onSyncInvestor?.(res.user);
      setFeedback(fmt(t.admin.fbRoleUpdated, { role: t.enums.roles[role] }));
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleStatusToggle = async (
    userId: string,
    nextStatus: 'active' | 'suspended'
  ) => {
    setBusyId(userId);
    clearStatus();
    try {
      const res = await updateUserRole(userId, { accountStatus: nextStatus });
      patchAdminData((prev) => ({
        ...prev,
        users: prev.users.map((u) => (u.id === userId ? res.user : u)),
      }));
      onSyncInvestor?.(res.user);
      setFeedback(
        fmt(t.admin.fbStatusUpdated, { status: t.enums.accountStatuses[nextStatus] })
      );
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setBusyId('create-user');
    setModalError(null);
    setFeedback(null);
    try {
      const res = await createAdminUser({
        fullName: newUserFullName.trim(),
        email: newUserEmail.trim(),
        password: newUserPassword,
        phone: newUserPhone.trim() || undefined,
        country: newUserCountry.trim() || undefined,
        role: newUserRole,
        department: newUserRole === 'investor' ? undefined : newUserDepartment,
        walletBalance: Number(newUserBalance) || 0,
        kycStatus: newUserKyc,
      });
      setShowCreateUser(false);
      setNewUserFullName('');
      setNewUserEmail('');
      setNewUserPassword('');
      setNewUserPhone('');
      setNewUserCountry('');
      setNewUserRole('investor');
      setNewUserDepartment('Finance Department');
      setNewUserKyc('verified');
      setNewUserBalance('0');
      patchAdminData((prev) => ({
        ...prev,
        users: [res.user, ...prev.users.filter((u) => u.id !== res.user.id)],
      }));
      setFeedback(t.admin.fbUserCreated);
      void syncAll();
    } catch (err) {
      setModalError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveUserEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setBusyId(editingUser.id);
    setModalError(null);
    setFeedback(null);
    try {
      const res = await updateAdminUser(editingUser.id, {
        fullName: editFullName.trim(),
        phone: editPhone.trim(),
        companyName: editCompany.trim(),
        country: editCountry.trim(),
        city: editCity.trim(),
        walletBalance: Number(editBalance),
        heldBalance: Number(editHeld),
        kycStatus: editKyc,
        role: editingUser.role === 'master_admin' ? undefined : editRole,
        department:
          editingUser.role === 'master_admin' || editRole !== 'investor'
            ? editDepartment
            : undefined,
        accountStatus: editingUser.role === 'master_admin' ? undefined : editStatus,
        doubleYieldDays: Number(editBoostDays) > 0 ? Number(editBoostDays) : undefined,
      });
      setEditingUser(null);
      patchAdminData((prev) => ({
        ...prev,
        users: prev.users.map((u) => (u.id === res.user.id ? res.user : u)),
      }));
      onSyncInvestor?.(res.user);
      setFeedback(t.admin.fbUserUpdated);
      void syncAll();
    } catch (err) {
      setModalError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleTechPasswordReset = async (e: FormEvent) => {
    e.preventDefault();
    if (!pwResetModal) return;
    setBusyId('tech-pw-reset');
    setModalError(null);
    setFeedback(null);
    try {
      const res = await resetUserPasswordByTech(pwResetModal.user.id, {
        newPassword: techNewPw,
        resolutionNote: techResetNote.trim() || undefined,
      });
      const reqId = pwResetModal.requestId;
      setPwResetModal(null);
      setTechNewPw('');
      setTechResetNote('');
      patchAdminData((prev) => ({
        ...prev,
        users: prev.users.map((u) => (u.id === res.user.id ? res.user : u)),
        passwordResetRequests: prev.passwordResetRequests.map((r) =>
          r.id === reqId || r.investorId === res.user.id ? { ...r, status: 'resolved' } : r
        ),
      }));
      setFeedback(fmt(t.admin.fbPwResetApplied, { name: res.user.fullName }));
      void syncAll();
    } catch (err) {
      setModalError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleDismissPwRequest = async (reqId: string) => {
    setBusyId(reqId);
    clearStatus();
    try {
      await dismissPasswordResetRequest(reqId);
      patchAdminData((prev) => ({
        ...prev,
        passwordResetRequests: prev.passwordResetRequests.filter((r) => r.id !== reqId),
      }));
      setFeedback(t.admin.fbPwTicketClosed);
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteUser = async (u: InvestorProfile) => {
    setBusyId(u.id);
    clearStatus();
    try {
      await deleteAdminUser(u.id);
      patchAdminData((prev) => ({
        ...prev,
        users: prev.users.filter((item) => item.id !== u.id),
      }));
      setFeedback(fmt(t.admin.fbUserDeleted, { name: u.fullName }));
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveRobot = async (e: FormEvent) => {
    e.preventDefault();
    setBusyId('robot-save');
    setModalError(null);
    setFeedback(null);
    try {
      const payload = {
        name: rName.trim(),
        modelCode: rModel.trim(),
        category: rCategory,
        facilityHub: rHub.trim(),
        tagline: rTagline.trim() || rName.trim(),
        description: rDesc.trim() || rTagline.trim() || rName.trim(),
        rentalPrice: Number(rPrice),
        dailyReturnRate: Number(rRate),
        cycleDays: Number(rCycle),
        totalUnits: Number(rTotalUnits),
        availableUnits: Number(rAvailUnits),
        referralBonusUsd: Number(rRefBonus),
        imageUrl: rImageUrl.trim(),
      };
      if (editingRobot) {
        const res = await updateAdminRobot(editingRobot.id, payload);
        patchAdminData((prev) => ({
          ...prev,
          robots: prev.robots.map((r) => (r.id === res.robot.id ? res.robot : r)),
        }));
        setFeedback(fmt(t.admin.fbRobotUpdated, { name: payload.name }));
      } else {
        const res = await createAdminRobot(payload);
        patchAdminData((prev) => ({
          ...prev,
          robots: [res.robot, ...prev.robots],
        }));
        setFeedback(fmt(t.admin.fbRobotAdded, { name: payload.name }));
      }
      setRobotModalOpen(false);
      void syncAll();
    } catch (err) {
      setModalError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteRobot = async (id: string) => {
    setBusyId(id);
    clearStatus();
    try {
      await deleteAdminRobot(id);
      patchAdminData((prev) => ({
        ...prev,
        robots: prev.robots.filter((r) => r.id !== id),
      }));
      setFeedback(t.admin.fbRobotDeleted);
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleRentalUpdate = async (
    rentalId: string,
    payload: { yieldMultiplier?: number; status?: 'active' | 'completed'; simulatedDaysAdd?: number }
  ) => {
    setBusyId(rentalId);
    clearStatus();
    try {
      const res = await updateAdminRental(rentalId, payload);
      patchAdminData((prev) => ({
        ...prev,
        rentals: prev.rentals.map((r) => (r.id === res.rental.id ? res.rental : r)),
      }));
      setFeedback(t.admin.fbRentalUpdated);
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteRental = async (rentalId: string) => {
    setBusyId(rentalId);
    clearStatus();
    try {
      await deleteAdminRental(rentalId);
      patchAdminData((prev) => ({
        ...prev,
        rentals: prev.rentals.filter((r) => r.id !== rentalId),
      }));
      setFeedback(t.admin.fbRentalDeleted);
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleAdvanceCycles = async () => {
    setBusyId('advance');
    clearStatus();
    try {
      const res = await advanceAllRentalsCycle();
      await syncAll();
      setFeedback(fmt(t.admin.fbCycleAdvanced, { count: res.updated }));
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handlePublishOrUpdateDispatch = async (e: FormEvent) => {
    e.preventDefault();
    setBusyId('dispatch');
    clearStatus();
    try {
      if (editingDispatch) {
        const res = await updateAdminDispatch(editingDispatch.id, {
          category: dispCategory,
          title: dispTitle.trim(),
          summary: dispSummary.trim(),
          imageUrl: dispImageUrl.trim() || undefined,
        });
        setEditingDispatch(null);
        patchAdminData((prev) => ({
          ...prev,
          dispatches: prev.dispatches.map((d) =>
            d.id === res.dispatch.id ? res.dispatch : d
          ),
        }));
        setFeedback(t.admin.fbDispatchUpdated);
      } else {
        const res = await publishFleetDispatch({
          category: dispCategory,
          title: dispTitle.trim(),
          summary: dispSummary.trim(),
          imageUrl: dispImageUrl.trim() || undefined,
        });
        patchAdminData((prev) => ({
          ...prev,
          dispatches: [res.dispatch, ...prev.dispatches],
        }));
        setFeedback(t.admin.fbDispatchPublished);
      }
      setDispTitle('');
      setDispSummary('');
      setDispImageUrl('');
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteDispatch = async (id: string) => {
    setBusyId(id);
    clearStatus();
    try {
      await deleteAdminDispatch(id);
      patchAdminData((prev) => ({
        ...prev,
        dispatches: prev.dispatches.filter((d) => d.id !== id),
      }));
      setFeedback(t.admin.fbDispatchDeleted);
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const updateSiteDraft = (next: SiteConfig) => {
    siteDirtyRef.current = true;
    setSiteDraft(next);
  };

  const handleSaveSiteConfig = async (e: FormEvent) => {
    e.preventDefault();
    const target = siteDraft ?? data?.siteConfig;
    if (!target) return;
    setBusyId('site-cfg');
    clearStatus();
    try {
      const res = await updateSiteConfig(target);
      siteDirtyRef.current = false;
      setSiteDraft(res.siteConfig);
      patchAdminData((prev) => ({ ...prev, siteConfig: res.siteConfig }));
      setFeedback(t.admin.fbSiteSaved);
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveCryptoNetwork = async (e: FormEvent) => {
    e.preventDefault();
    setBusyId('crypto-net');
    clearStatus();
    try {
      const res = await updateCryptoNetwork({
        symbol: coinSymbol,
        networkCode,
        depositAddress: coinAddress.trim(),
        memo: coinMemo.trim() || undefined,
        minDepositUsd: Number(coinMinDep),
        minWithdrawUsd: Number(coinMinWith),
        withdrawFeeUsd: Number(coinFee),
      });
      patchAdminData((prev) => ({ ...prev, cryptoCoins: res.cryptoCoins }));
      setFeedback(
        fmt(t.admin.fbCryptoSaved, { symbol: coinSymbol, networkCode })
      );
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleSendNotification = async (e: FormEvent) => {
    e.preventDefault();
    setBusyId('send-notif');
    clearStatus();
    try {
      const res = await sendAdminNotification({
        userId: notifTarget,
        title: notifTitle.trim(),
        message: notifMsg.trim(),
      });
      setNotifTitle('');
      setNotifMsg('');
      setFeedback(fmt(t.admin.fbNotifSent, { count: res.sentCount }));
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleSupportReply = async (e: FormEvent, ticketId: string) => {
    e.preventDefault();
    const message = (supportReplyByTicket[ticketId] ?? '').trim();
    const imageUrl = supportImgByTicket[ticketId];
    if (!message && !imageUrl) {
      setError(t.admin.errReplyRequired);
      return;
    }
    setBusyId(`support-reply-${ticketId}`);
    clearStatus();
    try {
      const res = await replyAdminSupportTicket(ticketId, {
        message,
        imageUrl,
      });
      setSupportReplyByTicket((prev) => ({ ...prev, [ticketId]: '' }));
      setSupportImgByTicket((prev) => {
        const next = { ...prev };
        delete next[ticketId];
        return next;
      });
      patchAdminData((prev) => ({
        ...prev,
        supportTickets: prev.supportTickets.map((item) =>
          item.id === ticketId ? res.ticket : item
        ),
      }));
      window.setTimeout(() => {
        const el = supportScrollRefs.current[ticketId];
        if (el) el.scrollTop = el.scrollHeight;
      }, 60);
      setFeedback(t.admin.fbSupportReplySent);
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleSupportStatusChange = async (
    ticketId: string,
    status: SupportTicketStatus
  ) => {
    setBusyId(`support-status-${ticketId}`);
    clearStatus();
    try {
      const res = await updateAdminSupportTicketStatus(ticketId, { status });
      patchAdminData((prev) => ({
        ...prev,
        supportTickets: prev.supportTickets.map((item) =>
          item.id === ticketId ? res.ticket : item
        ),
      }));
      setFeedback(
        fmt(t.admin.fbSupportStatusUpdated, {
          status: t.enums.supportStatuses[status],
        })
      );
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteSupportTicket = async (ticketId: string) => {
    setBusyId(`support-del-${ticketId}`);
    clearStatus();
    try {
      await deleteAdminSupportTicket(ticketId);
      patchAdminData((prev) => ({
        ...prev,
        supportTickets: prev.supportTickets.filter((item) => item.id !== ticketId),
      }));
      setFeedback(t.admin.fbSupportDeleted);
      void syncAll();
    } catch (err) {
      setError(getErr(err, t.common.retry));
    } finally {
      setBusyId(null);
    }
  };

  const summary = data?.summary;
  const pendingTx = data?.pendingTransactions ?? [];
  const visibleFinanceQueue = useMemo(() => {
    const byId = new Map<string, WalletTransaction>();
    for (const tx of pendingTx) {
      byId.set(tx.id, tx);
    }
    for (const tx of Object.values(sessionReviewedTxs)) {
      byId.set(tx.id, tx);
    }
    return Array.from(byId.values()).sort((a, b) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (a.status !== 'pending' && b.status === 'pending') return 1;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [pendingTx, sessionReviewedTxs]);

  const allTx = data?.allTransactions ?? [];
  const filteredLedgerTxs = useMemo(() => {
    if (txLedgerFilter === 'all') return allTx;
    return allTx.filter((tx) => tx.status === txLedgerFilter);
  }, [allTx, txLedgerFilter]);

  const kycUsers = useMemo(
    () =>
      (data?.users ?? [])
        .filter((u) => u.kycStatus === 'pending' || u.verification)
        .sort((a, b) => {
          const order = { pending: 0, rejected: 1, verified: 2, unverified: 3 };
          const diff = order[a.kycStatus] - order[b.kycStatus];
          if (diff !== 0) return diff;
          return (b.verification?.submittedAt ?? b.createdAt).localeCompare(
            a.verification?.submittedAt ?? a.createdAt
          );
        }),
    [data?.users]
  );

  const kycCounts = useMemo(
    () => ({
      all: kycUsers.length,
      pending: kycUsers.filter((u) => u.kycStatus === 'pending').length,
      verified: kycUsers.filter((u) => u.kycStatus === 'verified').length,
      rejected: kycUsers.filter((u) => u.kycStatus === 'rejected').length,
    }),
    [kycUsers]
  );

  const filteredKycUsers = useMemo(() => {
    if (kycFilter === 'all') return kycUsers;
    return kycUsers.filter((u) => u.kycStatus === kycFilter);
  }, [kycUsers, kycFilter]);

  const allUsers = data?.users ?? [];
  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return allUsers;
    return allUsers.filter(
      (u) =>
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.referralCode.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
    );
  }, [allUsers, userSearch]);

  const filteredSupportTickets = useMemo(() => {
    const list = data?.supportTickets ?? [];
    const q = supportSearch.trim().toLowerCase();
    return list.filter((tkt) => {
      if (supportStatusFilter !== 'all' && tkt.status !== supportStatusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        tkt.subject.toLowerCase().includes(q) ||
        tkt.investorName.toLowerCase().includes(q) ||
        tkt.investorEmail.toLowerCase().includes(q) ||
        tkt.category.toLowerCase().includes(q)
      );
    });
  }, [data?.supportTickets, supportSearch, supportStatusFilter]);

  const filteredRobots = useMemo(() => {
    const robots = data?.robots ?? [];
    const q = fleetSearch.trim().toLowerCase();
    if (!q) return robots;
    return robots.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.modelCode.toLowerCase().includes(q) ||
        r.facilityHub.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q)
    );
  }, [data?.robots, fleetSearch]);

  const minActiveFleetUsd = useMemo(() => {
    const open = (data?.robots ?? []).filter((r) => r.availableUnits > 0);
    if (open.length === 0) return 650;
    return Math.min(...open.map((r) => r.rentalPrice));
  }, [data?.robots]);

  const activeSite = siteDraft ?? data?.siteConfig;
  const coins = data?.cryptoCoins ?? [];
  const pendingPwRequests = (data?.passwordResetRequests ?? []).filter(
    (r) => r.status === 'pending'
  );

  return (
    <div className="pb-6 space-y-4">
      <header className="sticky top-0 z-30 h-14 px-4 bg-white/95 dark:bg-[#0F172A]/95 backdrop-blur-md border-b border-[#E5E7EB] dark:border-[#1E293B] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#1E1B4B] text-white flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4 text-[#93C5FD]" />
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-sm font-bold text-[#111827] dark:text-[#F8FAFC] truncate">
              {t.admin.headerTitle}
            </h1>
            <p className="text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] truncate">
              {t.admin.headerSub}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <LanguageSelector variant="compact" />
          <button
            type="button"
            disabled={loading}
            onClick={() => void onRefresh()}
            className="h-8 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#1E293B] text-[11px] font-semibold text-[#111827] dark:text-[#F8FAFC] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? t.common.syncing : t.common.refresh}</span>
          </button>
        </div>
      </header>

      <div className="px-4 space-y-4">
        {/* Live Queue Summary Strip */}
        <div className="grid grid-cols-3 bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1E293B] rounded-2xl divide-x divide-[#E5E7EB] dark:divide-[#1E293B]">
          <div className="p-3">
            <p className="text-[10px] font-medium text-[#6B7280] dark:text-[#94A3B8]">
              {t.admin.financeQueue}
            </p>
            <p className="mt-1 font-mono tabular-nums text-base font-bold text-[#D97706] dark:text-[#FBBF24]">
              {(summary?.pendingDepositsCount ?? 0) + (summary?.pendingWithdrawalsCount ?? 0)}
            </p>
            <p className="text-[10px] font-mono tabular-nums text-[#6B7280] dark:text-[#94A3B8]">
              {formatUsd((summary?.pendingDepositVolume ?? 0) + (summary?.pendingWithdrawalVolume ?? 0))}
            </p>
          </div>
          <div className="p-3">
            <p className="text-[10px] font-medium text-[#6B7280] dark:text-[#94A3B8]">
              {t.admin.supportDeskMetric}
            </p>
            <p className="mt-1 font-mono tabular-nums text-base font-bold text-[#2563EB] dark:text-[#60A5FA]">
              {(summary?.openSupportTicketsCount ?? 0) +
                (summary?.pendingKycCount ?? 0) +
                (summary?.pendingPasswordResetsCount ?? 0)}
            </p>
            <p className="text-[10px] text-[#6B7280] dark:text-[#94A3B8]">
              {fmt(t.admin.supportDeskMetricSub, {
                tickets: summary?.openSupportTicketsCount ?? 0,
                kyc: summary?.pendingKycCount ?? 0,
                pw: summary?.pendingPasswordResetsCount ?? 0,
              })}
            </p>
          </div>
          <div className="p-3">
            <p className="text-[10px] font-medium text-[#6B7280] dark:text-[#94A3B8]">
              {t.admin.activeUnitsMetric}
            </p>
            <p className="mt-1 font-mono tabular-nums text-base font-bold text-[#059669] dark:text-[#34D399]">
              {summary?.activeRentalsCount ?? 0}
            </p>
            <p className="text-[10px] font-mono tabular-nums text-[#6B7280] dark:text-[#94A3B8]">
              {t.admin.refShort} {formatUsd(summary?.totalReferralPayouts ?? 0)}
            </p>
          </div>
        </div>

        {/* Scrollable Corporate Department Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-4 px-4">
          {(
            [
              ['transfers', fmt(t.admin.tabFinance, { count: pendingTx.length })],
              ['kyc', fmt(t.admin.tabCompliance, { count: summary?.pendingKycCount ?? 0 })],
              ['support', fmt(t.admin.tabSupport, { count: summary?.openSupportTicketsCount ?? 0 })],
              [
                'users',
                fmt(t.admin.tabTechUsers, {
                  count: `${allUsers.length}${
                    pendingPwRequests.length > 0
                      ? fmt(t.admin.techPwBadge, { count: pendingPwRequests.length })
                      : ''
                  }`,
                }),
              ],
              ['fleet', t.admin.tabFleetOps],
              ...(canManageDownwardUsers ? ([['cms', t.admin.tabCommsSite]] as const) : []),
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                if (key === 'cms') {
                  if (data?.siteConfig && !siteDraft) setSiteDraft(data.siteConfig);
                  if (data?.cryptoCoins && !coinAddress) {
                    syncCryptoFields('USDT', 'TRC20');
                  }
                }
              }}
              className={`px-3 py-2 rounded-xl text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                tab === key
                  ? 'bg-[#111827] dark:bg-[#2563EB] text-white'
                  : 'bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1E293B] text-[#4B5563] dark:text-[#94A3B8]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {(error || feedback) && (
          <div className="fixed top-16 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-32px)] max-w-[398px] space-y-2 pointer-events-auto">
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50/95 dark:bg-red-950/95 backdrop-blur-md px-3.5 py-2.5 text-xs font-medium text-red-800 dark:text-red-200 shadow-lg flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-600 dark:text-red-400" />
                  <span>{error}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  aria-label={t.common.close}
                  className="text-red-700 dark:text-red-300 shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {feedback && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/95 dark:bg-emerald-950/95 backdrop-blur-md px-3.5 py-2.5 text-xs font-medium text-emerald-900 dark:text-emerald-100 shadow-lg flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-[#059669] dark:text-[#34D399]" />
                  <span>{feedback}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setFeedback(null)}
                  aria-label={t.common.close}
                  className="text-emerald-700 dark:text-emerald-300 shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {loading && !data ? (
          <div className="h-32 rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] animate-pulse" />
        ) : tab === 'transfers' ? (
          <div className="space-y-4">
            {!canApproveFinance && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/50 p-3 text-[11px] text-amber-900 dark:text-amber-200">
                {t.admin.financeReadonlyNotice}
              </div>
            )}
            {visibleFinanceQueue.length === 0 ? (
              <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] px-4 py-8 text-center">
                <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]">
                  {t.admin.allTransfersReviewedTitle}
                </p>
                <p className="mt-1 text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                  {t.admin.allTransfersReviewedSub}
                </p>
              </div>
            ) : (
              visibleFinanceQueue.map((tx) => {
                const isDeposit = tx.type === 'deposit';
                const busy = busyId === tx.id;
                const isPending = tx.status === 'pending';
                const isApproved = tx.status === 'completed';
                return (
                  <div
                    key={tx.id}
                    className={`rounded-2xl border bg-white dark:bg-[#111827] p-4 space-y-3 ${
                      isApproved
                        ? 'border-emerald-200 dark:border-emerald-900'
                        : tx.status === 'rejected'
                          ? 'border-red-200 dark:border-red-900'
                          : 'border-[#E5E7EB] dark:border-[#1E293B]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                            isDeposit
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-[#059669] dark:text-[#34D399]'
                              : 'bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-[#60A5FA]'
                          }`}
                        >
                          {isDeposit ? (
                            <ArrowDownLeft className="w-4 h-4" />
                          ) : (
                            <ArrowUpRight className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#111827] dark:text-[#F8FAFC] truncate">
                            {isDeposit ? t.admin.depositRequest : t.admin.withdrawRequest} ·{' '}
                            {tx.coinSymbol} ({tx.networkCode})
                          </p>
                          <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] truncate">
                            {tx.investorName} · {tx.investorEmail}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono tabular-nums text-sm font-bold text-[#111827] dark:text-[#F8FAFC] shrink-0">
                        {formatUsd(tx.amount)}
                      </span>
                    </div>

                    <div className="rounded-xl bg-[#F9FAFB] dark:bg-[#0F172A] border border-[#E5E7EB] dark:border-[#1E293B] p-2.5 space-y-1 text-[10.5px]">
                      <p className="text-[#6B7280] dark:text-[#94A3B8]">
                        {t.admin.submittedLabel}{' '}
                        <span className="text-[#111827] dark:text-[#F8FAFC]">
                          {formatDateTime(tx.createdAt)}
                        </span>
                      </p>
                      {tx.walletAddress && (
                        <p className="font-mono text-[#111827] dark:text-[#F8FAFC] break-all">
                          {isDeposit ? t.admin.treasuryLabel : t.admin.recipientLabel}{' '}
                          <span dir="ltr">{tx.walletAddress}</span>
                        </p>
                      )}
                      {tx.memo && (
                        <p className="font-mono text-[#111827] dark:text-[#F8FAFC]">
                          {t.admin.memoTagLabel} <span dir="ltr">{tx.memo}</span>
                        </p>
                      )}
                      {tx.txHash && (
                        <p className="font-mono text-[#374151] dark:text-[#CBD5E1] break-all">
                          TXID: <span dir="ltr">{tx.txHash}</span>
                        </p>
                      )}
                      {tx.receiptImageUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewImg({
                              title: fmt(t.admin.receiptTitle, {
                                coin: tx.coinSymbol || 'Crypto',
                              }),
                              url: tx.receiptImageUrl!,
                            })
                          }
                          className="text-[#2563EB] dark:text-[#60A5FA] font-semibold underline cursor-pointer"
                        >
                          {t.admin.inspectScreenshot}
                        </button>
                      )}
                    </div>

                    {!isPending ? (
                      <div
                        className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold ${
                          isApproved
                            ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/80 dark:bg-emerald-950/50 text-[#059669] dark:text-[#34D399]'
                            : 'border-red-200 dark:border-red-900 bg-red-50/80 dark:bg-red-950/50 text-red-700 dark:text-red-300'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {isApproved ? (
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                          ) : (
                            <XCircle className="w-4 h-4 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p className="truncate">
                              {isApproved
                                ? t.admin.txApprovedStateTitle
                                : t.admin.txRejectedStateTitle}
                            </p>
                            {tx.adminNote && (
                              <p className="text-[10.5px] font-normal opacity-90 truncate">
                                “{tx.adminNote}”
                              </p>
                            )}
                          </div>
                        </div>
                        <span className="font-mono text-[10px] uppercase shrink-0">
                          {t.enums.txStatuses[tx.status]}
                        </span>
                      </div>
                    ) : (
                      canApproveFinance && (
                        <>
                          <input
                            type="text"
                            value={noteById[tx.id] ?? ''}
                            onChange={(e) =>
                              setNoteById((prev) => ({ ...prev, [tx.id]: e.target.value }))
                            }
                            placeholder={t.admin.optionalNotePlaceholder}
                            className="w-full h-9 px-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                          />

                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleTxReview(tx.id, 'reject')}
                              className="h-10 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300 text-xs font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-50 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>
                                {busy && busyAction === 'reject'
                                  ? t.admin.rejecting
                                  : t.admin.reject}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleTxReview(tx.id, 'approve')}
                              className="h-10 rounded-xl bg-[#059669] hover:bg-[#047857] text-white text-xs font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-50 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>
                                {busy && busyAction === 'approve'
                                  ? t.admin.approving
                                  : t.admin.approve}
                              </span>
                            </button>
                          </div>
                        </>
                      )
                    )}
                  </div>
                );
              })
            )}

            {/* Full System Transaction Ledger */}
            {allTx.length > 0 && (
              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold text-[#6B7280] dark:text-[#94A3B8] uppercase tracking-wider">
                    {fmt(t.admin.systemLedger, { count: filteredLedgerTxs.length })}
                  </h2>
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {(
                    [
                      ['all', fmt(t.admin.filterAll, { count: allTx.length })],
                      [
                        'pending',
                        fmt(t.admin.filterPending, {
                          count: allTx.filter((tItem) => tItem.status === 'pending').length,
                        }),
                      ],
                      [
                        'completed',
                        fmt(t.admin.filterApproved, {
                          count: allTx.filter((tItem) => tItem.status === 'completed').length,
                        }),
                      ],
                      [
                        'rejected',
                        fmt(t.admin.filterRejected, {
                          count: allTx.filter((tItem) => tItem.status === 'rejected').length,
                        }),
                      ],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTxLedgerFilter(key)}
                      className={`px-2.5 py-1.5 rounded-lg text-[10.5px] font-semibold whitespace-nowrap cursor-pointer ${
                        txLedgerFilter === key
                          ? 'bg-[#111827] dark:bg-[#2563EB] text-white'
                          : 'bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1E293B] text-[#4B5563] dark:text-[#94A3B8]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] divide-y divide-[#F3F4F6] dark:divide-[#1E293B]">
                  {filteredLedgerTxs.slice(0, 25).map((tx) => {
                    const delKey = `tx-${tx.id}`;
                    const confirming = confirmDeleteKey === delKey;
                    return (
                      <div
                        key={tx.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-[#111827] dark:text-[#F8FAFC] truncate">
                            {tx.investorName || truncateAddress(tx.investorId)} · {tx.reference}
                          </p>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-[#6B7280] dark:text-[#94A3B8]">
                            <span>{t.enums.txTypes[tx.type]}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase ${
                                tx.status === 'completed'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-[#059669] dark:text-[#34D399]'
                                  : tx.status === 'pending'
                                    ? 'bg-amber-50 dark:bg-amber-950/60 text-[#D97706] dark:text-[#FBBF24]'
                                    : 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                              }`}
                            >
                              {t.enums.txStatuses[tx.status]}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono tabular-nums font-semibold text-[#111827] dark:text-[#F8FAFC]">
                            {formatUsd(tx.amount)}
                          </span>
                          {isMaster && (
                            <button
                              type="button"
                              disabled={busyId === tx.id}
                              onClick={() =>
                                void runWithDeleteConfirm(delKey, () => handleDeleteTx(tx.id))
                              }
                              aria-label={t.common.delete}
                              className={`h-8 rounded-lg border flex items-center justify-center gap-1 text-[10px] font-semibold cursor-pointer transition-colors ${
                                confirming
                                  ? 'px-2 border-red-600 bg-red-600 text-white'
                                  : 'w-8 border-[#E5E7EB] dark:border-[#334155] text-red-600 dark:text-red-400'
                              }`}
                            >
                              <Trash2 className="w-3.5 h-3.5 shrink-0" />
                              {confirming && <span>{t.admin.confirmDeleteTap}</span>}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ) : tab === 'kyc' ? (
          <div className="space-y-3">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {(
                [
                  ['all', fmt(t.admin.filterAll, { count: kycCounts.all })],
                  ['pending', fmt(t.admin.filterPending, { count: kycCounts.pending })],
                  ['verified', fmt(t.admin.filterApproved, { count: kycCounts.verified })],
                  ['rejected', fmt(t.admin.filterDeclined, { count: kycCounts.rejected })],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setKycFilter(key)}
                  className={`px-2.5 py-1.5 rounded-lg text-[10.5px] font-semibold whitespace-nowrap cursor-pointer ${
                    kycFilter === key
                      ? 'bg-[#111827] dark:bg-[#2563EB] text-white'
                      : 'bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1E293B] text-[#4B5563] dark:text-[#94A3B8]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {filteredKycUsers.length === 0 ? (
              <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] px-4 py-8 text-center">
                <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]">
                  {t.admin.noKycRecords}
                </p>
              </div>
            ) : (
              filteredKycUsers.map((u) => {
                const v = u.verification;
                const busy = busyId === u.id;
                const isVerified = u.kycStatus === 'verified';
                const isRejected = u.kycStatus === 'rejected';
                const isReReviewing = Boolean(reReviewKycIds[u.id]);
                const showConfirmedState = (isVerified || isRejected) && !isReReviewing;

                return (
                  <div
                    key={u.id}
                    className={`rounded-2xl border bg-white dark:bg-[#111827] p-4 space-y-3 ${
                      isVerified
                        ? 'border-emerald-200 dark:border-emerald-900'
                        : isRejected
                          ? 'border-red-200 dark:border-red-900'
                          : 'border-[#E5E7EB] dark:border-[#1E293B]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-10 h-10 rounded-full bg-[#E5E7EB] dark:bg-[#1E293B] overflow-hidden flex items-center justify-center shrink-0">
                          {u.avatarUrl ? (
                            <img
                              src={u.avatarUrl}
                              alt={u.fullName}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span className="text-xs font-bold text-[#374151] dark:text-[#CBD5E1]">
                              {u.fullName.charAt(0).toUpperCase()}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#111827] dark:text-[#F8FAFC] truncate">
                            {u.fullName}
                          </p>
                          <p className="text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] truncate">
                            {u.email} · {u.country}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase inline-flex items-center gap-1 shrink-0 ${
                          isVerified
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-[#059669] dark:text-[#34D399]'
                            : u.kycStatus === 'pending'
                              ? 'bg-amber-50 dark:bg-amber-950/60 text-[#D97706] dark:text-[#FBBF24]'
                              : 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                        }`}
                      >
                        {isVerified && <BadgeCheck className="w-3 h-3" />}
                        <span>{t.enums.kycStatuses[u.kycStatus]}</span>
                      </span>
                    </div>

                    {v && (
                      <div className="rounded-xl bg-[#F9FAFB] dark:bg-[#0F172A] border border-[#E5E7EB] dark:border-[#1E293B] p-3 space-y-2 text-[11px]">
                        <p className="font-semibold text-[#111827] dark:text-[#F8FAFC]">
                          {t.enums.docTypes[v.documentType] ?? v.documentType} ·{' '}
                          <span className="font-mono" dir="ltr">
                            {v.documentNumber}
                          </span>
                        </p>
                        {(v.sourceOfFunds || v.annualCapacity) && (
                          <p className="text-[#4B5563] dark:text-[#CBD5E1]">
                            {t.admin.financialAbilityLabel}{' '}
                            {(v.sourceOfFunds && t.enums.fundSources[v.sourceOfFunds]) ||
                              v.sourceOfFunds ||
                              '—'}{' '}
                            · {v.annualCapacity || '—'}
                          </p>
                        )}
                        {v.financialProofNote && (
                          <p className="text-[#6B7280] dark:text-[#94A3B8] italic">
                            “{v.financialProofNote}”
                          </p>
                        )}

                        <div className="grid grid-cols-3 gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewImg({
                                title: fmt(t.admin.idFrontTitle, { name: u.fullName }),
                                url: v.frontImageUrl,
                              })
                            }
                            className="rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] p-1.5 text-[10px] font-semibold text-[#2563EB] dark:text-[#60A5FA] cursor-pointer"
                          >
                            {t.admin.viewIdFront}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewImg({
                                title: fmt(t.admin.backSelfieTitle, { name: u.fullName }),
                                url: v.backOrSelfieUrl,
                              })
                            }
                            className="rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] p-1.5 text-[10px] font-semibold text-[#2563EB] dark:text-[#60A5FA] cursor-pointer"
                          >
                            {t.admin.viewSelfieBack}
                          </button>
                          {v.financialProofUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewImg({
                                  title: fmt(t.admin.finProofTitle, { name: u.fullName }),
                                  url: v.financialProofUrl!,
                                })
                              }
                              className="rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] p-1.5 text-[10px] font-semibold text-[#059669] dark:text-[#34D399] cursor-pointer"
                            >
                              {t.admin.financialProofBtn}
                            </button>
                          ) : (
                            <span className="rounded-lg border border-[#F3F4F6] dark:border-[#1E293B] bg-[#F9FAFB] dark:bg-[#0F172A] p-1.5 text-[10px] text-[#9CA3AF] text-center">
                              {t.admin.noFinDoc}
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {showConfirmedState ? (
                      <div
                        className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 text-xs ${
                          isVerified
                            ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/80 dark:bg-emerald-950/50 text-[#059669] dark:text-[#34D399]'
                            : 'border-red-200 dark:border-red-900 bg-red-50/80 dark:bg-red-950/50 text-red-700 dark:text-red-300'
                        }`}
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          {isVerified ? (
                            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                          ) : (
                            <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <p className="font-bold truncate">
                              {isVerified
                                ? t.admin.kycApprovedStateTitle
                                : t.admin.kycRejectedStateTitle}
                            </p>
                            {(v?.reviewedBy || v?.reviewedAt) && (
                              <p className="text-[10.5px] opacity-90 truncate">
                                {v?.reviewedBy
                                  ? fmt(t.verification.reviewedByLabel, {
                                      reviewer: v.reviewedBy,
                                    })
                                  : ''}
                                {v?.reviewedBy && v?.reviewedAt ? ' · ' : ''}
                                {v?.reviewedAt ? formatDateTime(v.reviewedAt) : ''}
                              </p>
                            )}
                            {v?.reviewNote && (
                              <p className="text-[10.5px] italic opacity-90 truncate">
                                “{v.reviewNote}”
                              </p>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setReReviewKycIds((prev) => ({ ...prev, [u.id]: true }))
                          }
                          className="px-2.5 py-1 rounded-lg border border-current/30 bg-white/80 dark:bg-[#0F172A]/80 text-[10.5px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {t.admin.kycChangeDecisionBtn}
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={noteById[u.id] ?? ''}
                          onChange={(e) =>
                            setNoteById((prev) => ({ ...prev, [u.id]: e.target.value }))
                          }
                          placeholder={t.admin.reviewerNotePlaceholder}
                          className="w-full h-9 px-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                        />

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleKycReview(u.id, 'reject')}
                            className="h-9 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300 text-xs font-semibold disabled:opacity-60 cursor-pointer"
                          >
                            {busy && busyAction === 'reject'
                              ? t.admin.declining
                              : t.admin.declineKyc}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleKycReview(u.id, 'approve')}
                            className="h-9 rounded-xl bg-[#059669] hover:bg-[#047857] text-white text-xs font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-60 cursor-pointer"
                          >
                            <BadgeCheck className="w-3.5 h-3.5" />
                            <span>
                              {busy && busyAction === 'approve'
                                ? t.admin.approving
                                : t.admin.verifyInvestor}
                            </span>
                          </button>
                        </div>

                        {isReReviewing && (
                          <button
                            type="button"
                            onClick={() =>
                              setReReviewKycIds((prev) => {
                                const next = { ...prev };
                                delete next[u.id];
                                return next;
                              })
                            }
                            className="w-full h-8 rounded-lg border border-[#E5E7EB] dark:border-[#334155] text-[11px] font-semibold text-[#6B7280] dark:text-[#94A3B8] cursor-pointer"
                          >
                            {t.admin.kycCancelReReviewBtn}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        ) : tab === 'support' ? (
          <div className="space-y-3">
            <div className="rounded-2xl border border-[#BFDBFE] dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 p-3 flex items-center gap-2.5">
              <Headphones className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
              <p className="text-[11px] text-[#1E3A8A] dark:text-blue-200 leading-snug">
                {t.admin.supportDeskBanner}
              </p>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#94A3B8] absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={supportSearch}
                onChange={(e) => setSupportSearch(e.target.value)}
                placeholder={t.admin.searchTicketsPlaceholder}
                className="w-full h-9 ps-8 pe-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#111827] text-xs text-[#111827] dark:text-[#F8FAFC]"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {(['all', 'open', 'in_progress', 'resolved', 'closed'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setSupportStatusFilter(st)}
                  className={`px-2.5 py-1.5 rounded-lg text-[10.5px] font-semibold whitespace-nowrap cursor-pointer ${
                    supportStatusFilter === st
                      ? 'bg-[#111827] dark:bg-[#2563EB] text-white'
                      : 'bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1E293B] text-[#4B5563] dark:text-[#94A3B8]'
                  }`}
                >
                  {st === 'all' ? t.admin.allTicketsFilter : t.enums.supportStatuses[st]}
                </button>
              ))}
            </div>

            {filteredSupportTickets.length === 0 ? (
              <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] px-4 py-8 text-center">
                <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]">
                  {t.admin.noMatchingTickets}
                </p>
              </div>
            ) : (
              filteredSupportTickets.map((tkt) => {
                const draftText = supportReplyByTicket[tkt.id] ?? '';
                const draftImg = supportImgByTicket[tkt.id];
                const replying = busyId === `support-reply-${tkt.id}`;
                return (
                  <div
                    key={tkt.id}
                    className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-full bg-[#111827] dark:bg-[#1E293B] text-white overflow-hidden flex items-center justify-center shrink-0">
                          {tkt.investorAvatarUrl ? (
                            <img
                              src={tkt.investorAvatarUrl}
                              alt={tkt.investorName}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span className="text-xs font-bold">
                              {tkt.investorName.charAt(0).toUpperCase()}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#111827] dark:text-[#F8FAFC] truncate">
                            {tkt.subject}
                          </p>
                          <p className="text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] truncate">
                            {tkt.investorName} ({tkt.investorEmail}) ·{' '}
                            {t.enums.supportCategories[tkt.category] ?? tkt.category}
                          </p>
                        </div>
                      </div>
                      <select
                        aria-label={tkt.subject}
                        disabled={busyId === `support-status-${tkt.id}`}
                        value={tkt.status}
                        onChange={(e) =>
                          handleSupportStatusChange(
                            tkt.id,
                            e.target.value as SupportTicketStatus
                          )
                        }
                        className="h-8 px-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] text-[10.5px] font-semibold text-[#111827] dark:text-[#F8FAFC] shrink-0"
                      >
                        <option value="open">{t.enums.supportStatuses.open}</option>
                        <option value="in_progress">{t.enums.supportStatuses.in_progress}</option>
                        <option value="resolved">{t.enums.supportStatuses.resolved}</option>
                        <option value="closed">{t.enums.supportStatuses.closed}</option>
                      </select>
                    </div>

                    <div
                      ref={(el) => {
                        supportScrollRefs.current[tkt.id] = el;
                      }}
                      className="rounded-xl bg-[#F9FAFB] dark:bg-[#0B1120] border border-[#E5E7EB] dark:border-[#1E293B] p-2.5 space-y-2 max-h-60 overflow-y-auto"
                    >
                      {tkt.messages.map((m) => (
                        <div
                          key={m.id}
                          className={`rounded-xl px-3 py-2 text-[11px] space-y-1.5 ${
                            m.isStaff
                              ? 'bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900/60 ms-4'
                              : 'bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#334155] me-4'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[9.5px] text-[#6B7280] dark:text-[#94A3B8]">
                            <span className="font-bold text-[#111827] dark:text-[#F8FAFC]">
                              {m.isStaff
                                ? t.enums.departments['Support Department']
                                : m.senderName}
                            </span>
                            <span>{formatDateTime(m.createdAt)}</span>
                          </div>
                          {m.body && (
                            <p className="text-[#111827] dark:text-[#F8FAFC] whitespace-pre-wrap break-words leading-relaxed">
                              {m.body}
                            </p>
                          )}
                          {m.imageUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewImg({
                                  title: fmt(t.admin.attachmentTitle, { subject: tkt.subject }),
                                  url: m.imageUrl!,
                                })
                              }
                              className="block rounded-lg overflow-hidden border border-[#D1D5DB] dark:border-[#334155] cursor-pointer"
                            >
                              <img
                                src={m.imageUrl}
                                alt={tkt.subject}
                                className="max-h-36 w-auto object-cover"
                              />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    <form
                      onSubmit={(e) => handleSupportReply(e, tkt.id)}
                      className="space-y-2"
                    >
                      {draftImg && (
                        <div className="relative inline-block">
                          <img
                            src={draftImg}
                            alt=""
                            className="h-16 rounded-lg border border-[#D1D5DB] dark:border-[#334155] object-cover"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setSupportImgByTicket((prev) => {
                                const next = { ...prev };
                                delete next[tkt.id];
                                return next;
                              })
                            }
                            className="absolute -top-1.5 -end-1.5 w-5 h-5 rounded-full bg-red-600 text-white flex items-center justify-center cursor-pointer"
                            aria-label={t.common.close}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      )}

                      <textarea
                        rows={2}
                        value={draftText}
                        onChange={(e) =>
                          setSupportReplyByTicket((prev) => ({
                            ...prev,
                            [tkt.id]: e.target.value,
                          }))
                        }
                        placeholder={t.admin.replyPlaceholder}
                        className="w-full p-2.5 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                      />

                      <div className="flex items-center gap-2">
                        <label className="h-9 px-2.5 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#1E293B] text-[11px] font-semibold text-[#111827] dark:text-[#F8FAFC] inline-flex items-center gap-1 cursor-pointer shrink-0">
                          <ImageIcon className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                          <span>{t.admin.pictureBtn}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={(e) =>
                              handleImageUpload(e, (url) =>
                                setSupportImgByTicket((prev) => ({
                                  ...prev,
                                  [tkt.id]: url,
                                }))
                              )
                            }
                            className="sr-only"
                          />
                        </label>
                        <button
                          type="submit"
                          disabled={replying}
                          className="flex-1 h-9 rounded-xl bg-[#2563EB] text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-50 cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>{replying ? t.common.sending : t.admin.sendReplyBtn}</span>
                        </button>
                        {canManageDownwardUsers && (() => {
                          const delKey = `support-${tkt.id}`;
                          const confirming = confirmDeleteKey === delKey;
                          return (
                            <button
                              type="button"
                              disabled={busyId === `support-del-${tkt.id}`}
                              onClick={() =>
                                void runWithDeleteConfirm(delKey, () =>
                                  handleDeleteSupportTicket(tkt.id)
                                )
                              }
                              aria-label={t.common.delete}
                              className={`h-9 px-2.5 rounded-xl border inline-flex items-center justify-center gap-1 text-[10.5px] font-semibold cursor-pointer ${
                                confirming
                                  ? 'border-red-600 bg-red-600 text-white'
                                  : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                              }`}
                            >
                              <Trash2 className="w-3.5 h-3.5 shrink-0" />
                              {confirming && <span>{t.admin.confirmDeleteTap}</span>}
                            </button>
                          );
                        })()}
                      </div>
                    </form>
                  </div>
                );
              })
            )}
          </div>
        ) : tab === 'users' ? (
          <div className="space-y-3">
            {!canManageDownwardUsers && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/50 p-3 text-[11px] text-amber-900 dark:text-amber-200">
                {t.admin.usersReadonlyNotice}
              </div>
            )}

            {/* JSON Backup (Master Admin) */}
            {isMaster && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busyId === 'export-db'}
                  onClick={() => void handleExportBackup()}
                  className="h-9 px-2.5 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[11px] font-semibold text-[#111827] dark:text-[#F8FAFC] inline-flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                  <span className="truncate">
                    {busyId === 'export-db'
                      ? t.admin.exportingBackup
                      : t.admin.exportBackupBtn}
                  </span>
                </button>
                <label className="h-9 px-2.5 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[11px] font-semibold text-[#111827] dark:text-[#F8FAFC] inline-flex items-center justify-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-[#059669] dark:text-[#34D399]" />
                  <span className="truncate">
                    {busyId === 'import-db'
                      ? t.admin.importingBackup
                      : t.admin.importBackupBtn}
                  </span>
                  <input
                    type="file"
                    accept="application/json,.json"
                    disabled={busyId === 'import-db'}
                    onChange={handleImportBackup}
                    className="sr-only"
                  />
                </label>
              </div>
            )}


            {/* Technical Department — Password Reset Requests Queue */}
            {pendingPwRequests.length > 0 && (
              <section className="rounded-2xl border border-[#C7D2FE] dark:border-indigo-900 bg-[#EEF2FF]/70 dark:bg-indigo-950/40 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-[#1E1B4B] dark:text-indigo-200 inline-flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-[#4338CA] dark:text-indigo-400" />
                    <span>
                      {fmt(t.admin.pwResetRequestsHeading, {
                        count: pendingPwRequests.length,
                      })}
                    </span>
                  </p>
                </div>

                <div className="space-y-2">
                  {pendingPwRequests.map((req) => {
                    const matchedUser = allUsers.find(
                      (u) =>
                        u.id === req.investorId ||
                        u.email.toLowerCase() === req.email.toLowerCase()
                    );
                    return (
                      <div
                        key={req.id}
                        className="rounded-xl border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#111827] p-3 space-y-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-bold text-[#111827] dark:text-[#F8FAFC] truncate">
                              {req.investorName || req.email}
                            </p>
                            <p className="text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] truncate">
                              {req.email} · {formatDateTime(req.createdAt)}
                            </p>
                            {req.note && (
                              <p className="mt-1 text-[11px] text-[#374151] dark:text-[#CBD5E1] italic">
                                “{req.note}”
                              </p>
                            )}
                          </div>
                        </div>

                        {canManageDownwardUsers && (
                          <div className="flex items-center gap-2">
                            {matchedUser && (
                              <button
                                type="button"
                                onClick={() => {
                                  clearStatus();
                                  setPwResetModal({ user: matchedUser, requestId: req.id });
                                  setTechNewPw('');
                                  setTechResetNote('');
                                }}
                                className="flex-1 h-8 rounded-lg bg-[#2563EB] text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                              >
                                <KeyRound className="w-3 h-3" />
                                <span>{t.admin.setNewPwBtn}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busyId === req.id}
                              onClick={() => handleDismissPwRequest(req.id)}
                              className="h-8 px-3 rounded-lg border border-[#D1D5DB] dark:border-[#334155] text-[11px] font-semibold text-[#4B5563] dark:text-[#CBD5E1] disabled:opacity-60 cursor-pointer"
                            >
                              {busyId === req.id ? t.common.pleaseWait : t.admin.dismissBtn}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#94A3B8] absolute start-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder={t.admin.searchUsersPlaceholder}
                  className="w-full h-10 ps-8 pe-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#111827] text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
              </div>
              {canManageDownwardUsers && (
                <button
                  type="button"
                  onClick={() => {
                    clearStatus();
                    setShowCreateUser(true);
                  }}
                  className="h-10 px-3 rounded-xl bg-[#2563EB] text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>{t.admin.addUserBtn}</span>
                </button>
              )}
            </div>

            {filteredUsers.map((u) => {
              const busy = busyId === u.id;
              const isTargetMaster = u.role === 'master_admin';
              return (
                <div
                  key={u.id}
                  className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-10 h-10 rounded-full bg-[#111827] dark:bg-[#1E293B] text-white overflow-hidden flex items-center justify-center shrink-0">
                        {u.avatarUrl ? (
                          <img
                            src={u.avatarUrl}
                            alt={u.fullName}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-xs font-bold">
                            {u.fullName.charAt(0).toUpperCase()}
                          </span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#111827] dark:text-[#F8FAFC] truncate">
                          {u.fullName}
                        </p>
                        <p className="text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] truncate">
                          {u.email}
                          {u.department
                            ? ` · ${t.enums.departments[u.department] ?? u.department}`
                            : ''}
                        </p>
                        <p className="text-[10.5px] font-mono tabular-nums text-[#374151] dark:text-[#CBD5E1] mt-0.5">
                          {t.admin.balLabel} {formatUsd(u.walletBalance)} · {t.admin.kycLabel}{' '}
                          {t.enums.kycStatuses[u.kycStatus]} · {t.admin.refLabel}{' '}
                          <span dir="ltr">{u.referralCode}</span>
                        </p>
                      </div>
                    </div>

                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
                        isTargetMaster
                          ? 'bg-[#1E1B4B] text-white'
                          : u.role === 'admin'
                            ? 'bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-[#60A5FA]'
                            : u.role === 'moderator'
                              ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                              : 'bg-[#F3F4F6] dark:bg-[#1E293B] text-[#374151] dark:text-[#CBD5E1]'
                      }`}
                    >
                      {t.enums.roles[u.role]}
                    </span>
                  </div>

                  {canManageDownwardUsers && (
                    <div className="pt-2 border-t border-[#F3F4F6] dark:border-[#1E293B] flex flex-wrap items-center gap-2">
                      {!isTargetMaster && (
                        <div className="flex items-center gap-1 flex-1 min-w-[140px]">
                          <Users className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#94A3B8]" />
                          <select
                            aria-label={u.fullName}
                            disabled={busy}
                            value={u.role}
                            onChange={(e) =>
                              handleRoleUpdate(u.id, e.target.value as UserRole)
                            }
                            className="flex-1 h-9 px-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]"
                          >
                            {assignableRoles.map((roleOpt) => (
                              <option key={roleOpt} value={roleOpt}>
                                {t.enums.roles[roleOpt]}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => openEditUser(u)}
                        className="h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] text-[11px] font-semibold text-[#111827] dark:text-[#F8FAFC] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>{t.admin.editBtn}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          clearStatus();
                          setPwResetModal({ user: u });
                          setTechNewPw('');
                          setTechResetNote('');
                        }}
                        className="h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] text-[11px] font-semibold text-[#4338CA] dark:text-indigo-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <KeyRound className="w-3 h-3" />
                        <span>{t.admin.passwordBtn}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setNotifTarget(u.id);
                          setTab('cms');
                          if (data?.siteConfig && !siteDraft) setSiteDraft(data.siteConfig);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] text-[11px] font-semibold text-[#2563EB] dark:text-[#60A5FA] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Bell className="w-3 h-3" />
                        <span>{t.admin.notifyBtn}</span>
                      </button>

                      {!isTargetMaster && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleStatusToggle(
                                u.id,
                                u.accountStatus === 'active' ? 'suspended' : 'active'
                              )
                            }
                            className={`h-9 px-2.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                              u.accountStatus === 'active'
                                ? 'border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60'
                                : 'bg-[#059669] text-white'
                            }`}
                          >
                            {u.accountStatus === 'active'
                              ? t.admin.suspendBtn
                              : t.admin.restoreBtn}
                          </button>

                          {(() => {
                            const delKey = `user-${u.id}`;
                            const confirming = confirmDeleteKey === delKey;
                            return (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void runWithDeleteConfirm(delKey, () =>
                                    handleDeleteUser(u)
                                  )
                                }
                                aria-label={`${t.common.delete} ${u.fullName}`}
                                className={`h-9 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                                  confirming
                                    ? 'border-red-600 bg-red-600 text-white'
                                    : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                                }`}
                              >
                                <Trash2 className="w-3 h-3 shrink-0" />
                                {confirming && <span>{t.admin.confirmDeleteTap}</span>}
                              </button>
                            );
                          })()}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : tab === 'fleet' ? (
          <div className="space-y-4">
            {isMaster && (
              <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] p-4 space-y-2.5">
                <p className="text-xs font-bold text-[#111827] dark:text-[#F8FAFC]">
                  {t.admin.fleetSettlementTitle}
                </p>
                <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] leading-relaxed">
                  {t.admin.fleetSettlementDesc}
                </p>
                <button
                  type="button"
                  disabled={busyId === 'advance'}
                  onClick={handleAdvanceCycles}
                  className="w-full h-10 rounded-xl bg-[#111827] dark:bg-[#2563EB] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
                >
                  <CalendarPlus className="w-3.5 h-3.5" />
                  <span>
                    {busyId === 'advance' ? t.common.syncing : t.admin.advanceCycleBtn}
                  </span>
                </button>
              </div>
            )}

            {/* Robotic Machines CRUD */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-bold text-[#111827] dark:text-[#F8FAFC]">
                  {fmt(t.admin.fleetCatalogHeading, { count: data?.robots.length ?? 0 })}
                </h2>
                {isMaster && (
                  <button
                    type="button"
                    onClick={() => openRobotModal()}
                    className="px-2.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t.admin.addRobotBtn}</span>
                  </button>
                )}
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#94A3B8] absolute start-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={fleetSearch}
                  onChange={(e) => {
                    setFleetSearch(e.target.value);
                    setFleetVisible(24);
                  }}
                  placeholder={fmt(t.admin.filterFleetPlaceholder, {
                    count: data?.robots.length ?? 114,
                  })}
                  className="w-full h-9 ps-8 pe-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#111827] text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
              </div>

              <div className="space-y-2.5">
                {filteredRobots.slice(0, fleetVisible).map((robot) => (
                  <div
                    key={robot.id}
                    className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-[10.5px] font-mono text-[#6B7280] dark:text-[#94A3B8]">
                        {robot.modelCode} ·{' '}
                        {fmt(t.admin.openOutOfTotal, {
                          avail: robot.availableUnits,
                          total: robot.totalUnits,
                        })}
                      </p>
                      <p className="text-xs font-bold text-[#111827] dark:text-[#F8FAFC] truncate">
                        {robot.name}
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-[#059669] dark:text-[#34D399]">
                        {fmt(t.admin.fleetRowSummary, {
                          price: formatUsd(robot.rentalPrice),
                          rate: robot.dailyReturnRate,
                          bonus: formatUsd(
                            robot.referralBonusUsd ??
                              (robot.rentalPrice *
                                (data?.siteConfig.referralRewardRatePct ?? 5.5)) /
                                100
                          ),
                        })}
                      </p>
                    </div>
                    {isMaster && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openRobotModal(robot)}
                          className="w-8 h-8 rounded-lg border border-[#D1D5DB] dark:border-[#334155] flex items-center justify-center text-[#111827] dark:text-[#F8FAFC] cursor-pointer"
                          aria-label={`${t.common.edit} ${robot.name}`}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {(() => {
                          const delKey = `robot-${robot.id}`;
                          const confirming = confirmDeleteKey === delKey;
                          return (
                            <button
                              type="button"
                              disabled={busyId === robot.id}
                              onClick={() =>
                                void runWithDeleteConfirm(delKey, () =>
                                  handleDeleteRobot(robot.id)
                                )
                              }
                              className={`h-8 rounded-lg border flex items-center justify-center gap-1 text-[10px] font-semibold cursor-pointer ${
                                confirming
                                  ? 'px-2 border-red-600 bg-red-600 text-white'
                                  : 'w-8 border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                              }`}
                              aria-label={`${t.common.delete} ${robot.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5 shrink-0" />
                              {confirming && <span>{t.admin.confirmDeleteTap}</span>}
                            </button>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {fleetVisible < filteredRobots.length && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setFleetVisible((v) => v + 24)}
                    className="h-9 rounded-xl bg-[#111827] dark:bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
                  >
                    {fmt(t.admin.loadMoreFleet, {
                      count: Math.min(24, filteredRobots.length - fleetVisible),
                    })}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFleetVisible(filteredRobots.length)}
                    className="h-9 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#111827] text-xs font-semibold text-[#111827] dark:text-[#F8FAFC] cursor-pointer"
                  >
                    {fmt(t.admin.showAllFleet, { count: filteredRobots.length })}
                  </button>
                </div>
              )}
            </section>

            {/* Active Investor Rentals Management */}
            <section className="space-y-2.5">
              <h2 className="font-display text-sm font-bold text-[#111827] dark:text-[#F8FAFC]">
                {fmt(t.admin.investorRentalsHeading, { count: data?.rentals.length ?? 0 })}
              </h2>
              {(data?.rentals ?? []).length === 0 ? (
                <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] p-5 text-center text-xs text-[#6B7280] dark:text-[#94A3B8]">
                  {t.admin.noRentalsYet}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {(data?.rentals ?? []).map((r) => {
                    const owner = allUsers.find((u) => u.id === r.investorId);
                    return (
                      <div
                        key={r.id}
                        className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] p-3.5 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#111827] dark:text-[#F8FAFC] truncate">
                              {r.quantity}x {r.robotName}
                            </p>
                            <p className="text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] truncate">
                              {fmt(t.admin.rentalRowSummary, {
                                owner: owner ? owner.fullName : r.investorId,
                                payout: formatUsd(r.effectiveDailyPayout),
                                multiplier: r.yieldMultiplier,
                              })}
                            </p>
                          </div>
                          <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-[#F3F4F6] dark:bg-[#1E293B] text-[#111827] dark:text-[#F8FAFC]">
                            {t.enums.rentalStatuses[r.status]}
                          </span>
                        </div>
                        {isMaster && (
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              disabled={busyId === r.id}
                              onClick={() =>
                                handleRentalUpdate(r.id, {
                                  yieldMultiplier: r.yieldMultiplier === 2 ? 1 : 2,
                                })
                              }
                              className="px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] text-[10.5px] font-semibold text-[#111827] dark:text-[#F8FAFC] cursor-pointer"
                            >
                              {r.yieldMultiplier === 2
                                ? t.admin.set1xYield
                                : t.admin.boost2xYield}
                            </button>
                            <button
                              type="button"
                              disabled={busyId === r.id}
                              onClick={() =>
                                handleRentalUpdate(r.id, { simulatedDaysAdd: 1 })
                              }
                              className="px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] text-[10.5px] font-semibold text-[#2563EB] dark:text-[#60A5FA] cursor-pointer"
                            >
                              {t.admin.plusOneDay}
                            </button>
                            <button
                              type="button"
                              disabled={busyId === r.id}
                              onClick={() =>
                                handleRentalUpdate(r.id, {
                                  status: r.status === 'active' ? 'completed' : 'active',
                                })
                              }
                              className="px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] text-[10.5px] font-semibold text-[#111827] dark:text-[#F8FAFC] cursor-pointer"
                            >
                              {r.status === 'active'
                                ? t.admin.completeBtn
                                : t.admin.reactivateBtn}
                            </button>
                            {(() => {
                              const delKey = `rental-${r.id}`;
                              const confirming = confirmDeleteKey === delKey;
                              return (
                                <button
                                  type="button"
                                  disabled={busyId === r.id}
                                  onClick={() =>
                                    void runWithDeleteConfirm(delKey, () =>
                                      handleDeleteRental(r.id)
                                    )
                                  }
                                  className={`px-2.5 py-1.5 rounded-lg border text-[10.5px] font-semibold cursor-pointer ${
                                    confirming
                                      ? 'border-red-600 bg-red-600 text-white'
                                      : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                                  }`}
                                >
                                  {confirming ? t.admin.confirmDeleteTap : t.common.delete}
                                </button>
                              );
                            })()}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        ) : (
          /* App CMS, SiteConfig, Crypto Wallets, Notifications & Dispatches */
          <div className="space-y-4">
            {/* 1. Broadcast / Direct Notification */}
            {canManageDownwardUsers && (
              <form
                onSubmit={handleSendNotification}
                className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] p-4 space-y-3"
              >
                <p className="text-xs font-bold text-[#111827] dark:text-[#F8FAFC] inline-flex items-center gap-1.5">
                  <Bell className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
                  <span>{t.admin.sendNotifTitle}</span>
                </p>

                <select
                  value={notifTarget}
                  onChange={(e) => setNotifTarget(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                >
                  <option value="all">{t.admin.allUsersBroadcast}</option>
                  {allUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.fullName} ({u.email})
                    </option>
                  ))}
                </select>

                <input
                  type="text"
                  required
                  value={notifTitle}
                  onChange={(e) => setNotifTitle(e.target.value)}
                  placeholder={t.admin.notifTitlePlaceholder}
                  className="w-full h-10 px-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
                <textarea
                  rows={2}
                  required
                  value={notifMsg}
                  onChange={(e) => setNotifMsg(e.target.value)}
                  placeholder={t.admin.notifMsgPlaceholder}
                  className="w-full p-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
                <button
                  type="submit"
                  disabled={busyId === 'send-notif'}
                  className="w-full h-10 rounded-xl bg-[#2563EB] text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {busyId === 'send-notif' ? t.common.sending : t.admin.pushNotifBtn}
                </button>
              </form>
            )}

            {/* 2. Site Display & Referral Settings (System-Wide CMS) */}
            {isMaster && activeSite && (
              <form
                onSubmit={handleSaveSiteConfig}
                className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] p-4 space-y-3"
              >
                <p className="text-xs font-bold text-[#111827] dark:text-[#F8FAFC] inline-flex items-center gap-1.5">
                  <Globe className="w-4 h-4 text-[#059669] dark:text-[#34D399]" />
                  <span>{t.admin.siteDisplayTitle}</span>
                </p>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                      {t.admin.brandNameLabel}
                    </label>
                    <input
                      type="text"
                      value={activeSite.brandName}
                      onChange={(e) =>
                        updateSiteDraft({ ...activeSite, brandName: e.target.value })
                      }
                      className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                      {t.admin.subtitleLabel}
                    </label>
                    <input
                      type="text"
                      value={activeSite.brandSubtitle}
                      onChange={(e) =>
                        updateSiteDraft({ ...activeSite, brandSubtitle: e.target.value })
                      }
                      className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    {t.admin.hqAddressLabel}
                  </label>
                  <input
                    type="text"
                    value={activeSite.headquartersAddress}
                    onChange={(e) =>
                      updateSiteDraft({ ...activeSite, headquartersAddress: e.target.value })
                    }
                    placeholder="Technoparkstrasse 1, Tower A, 8005 Zurich, Switzerland"
                    className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                  />
                </div>

                <div>
                  <label className="block text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    {t.admin.announcementBannerLabel}
                  </label>
                  <input
                    type="text"
                    value={activeSite.announcementBanner}
                    onChange={(e) =>
                      updateSiteDraft({ ...activeSite, announcementBanner: e.target.value })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                  />
                </div>

                <div>
                  <label className="block text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    {t.admin.heroKickerLabel}
                  </label>
                  <input
                    type="text"
                    value={activeSite.heroKicker}
                    onChange={(e) =>
                      updateSiteDraft({ ...activeSite, heroKicker: e.target.value })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                  />
                </div>

                <div>
                  <label className="block text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    {t.admin.heroHeadlineLabel}
                  </label>
                  <input
                    type="text"
                    value={activeSite.heroTitle}
                    onChange={(e) =>
                      updateSiteDraft({ ...activeSite, heroTitle: e.target.value })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                  />
                </div>

                <div>
                  <label className="block text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    {t.admin.heroDescLabel}
                  </label>
                  <textarea
                    rows={2}
                    value={activeSite.heroDescription}
                    onChange={(e) =>
                      updateSiteDraft({ ...activeSite, heroDescription: e.target.value })
                    }
                    className="w-full p-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={activeSite.heroImageUrl}
                    onChange={(e) =>
                      updateSiteDraft({ ...activeSite, heroImageUrl: e.target.value })
                    }
                    placeholder={t.admin.heroImagePlaceholder}
                    className="flex-1 h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                  />
                  <label className="h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#1E293B] text-[11px] font-semibold text-[#111827] dark:text-[#F8FAFC] inline-flex items-center gap-1 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{t.common.photo}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) =>
                        handleImageUpload(e, (url) =>
                          updateSiteDraft({ ...activeSite, heroImageUrl: url })
                        )
                      }
                      className="sr-only"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                      {t.admin.inviteRewardPctLabel}
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      value={activeSite.referralRewardRatePct}
                      onChange={(e) =>
                        updateSiteDraft({
                          ...activeSite,
                          referralRewardRatePct: Number(e.target.value),
                        })
                      }
                      className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                      {t.admin.doubleYieldDaysLabel}
                    </label>
                    <input
                      type="number"
                      value={activeSite.referralDoubleYieldDays}
                      onChange={(e) =>
                        updateSiteDraft({
                          ...activeSite,
                          referralDoubleYieldDays: Number(e.target.value),
                        })
                      }
                      className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[#F3F4F6] dark:border-[#1E293B]">
                  <div>
                    <label className="block text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                      {t.admin.withdrawRuleFeeLabel}
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="90"
                      step="0.1"
                      value={activeSite.withdrawFeePct ?? 27}
                      onChange={(e) =>
                        updateSiteDraft({
                          ...activeSite,
                          withdrawFeePct: Number(e.target.value),
                        })
                      }
                      className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                      {t.admin.dailyWithdrawLimitLabel}
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="50"
                      value={activeSite.dailyWithdrawLimit ?? 3}
                      onChange={(e) =>
                        updateSiteDraft({
                          ...activeSite,
                          dailyWithdrawLimit: Number(e.target.value),
                        })
                      }
                      className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                      {t.admin.processingWindowDaysLabel}
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="30"
                      value={activeSite.withdrawProcessingDays ?? 2}
                      onChange={(e) =>
                        updateSiteDraft({
                          ...activeSite,
                          withdrawProcessingDays: Number(e.target.value),
                        })
                      }
                      className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                      {t.admin.minWithdrawLabel}
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={activeSite.minWithdrawUsd ?? 50}
                      onChange={(e) =>
                        updateSiteDraft({
                          ...activeSite,
                          minWithdrawUsd: Number(e.target.value),
                        })
                      }
                      className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                    />
                  </div>
                </div>

                <p className="text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] rounded-lg bg-[#F9FAFB] dark:bg-[#0F172A] border border-[#E5E7EB] dark:border-[#1E293B] px-2.5 py-2">
                  {fmt(t.admin.autoDepositFloorNote, {
                    amount: formatUsd(minActiveFleetUsd),
                  })}
                </p>

                <div className="space-y-2 pt-1 border-t border-[#F3F4F6] dark:border-[#1E293B]">
                  <p className="text-[10.5px] font-semibold text-[#111827] dark:text-[#F8FAFC]">
                    {fmt(t.admin.howItWorksGuideLabel, {
                      brandName: activeSite.brandName,
                    })}
                  </p>
                  {(activeSite.howItWorksSteps ?? []).map((step, sIdx) => (
                    <div
                      key={sIdx}
                      className="rounded-xl border border-[#E5E7EB] dark:border-[#1E293B] bg-[#F9FAFB] dark:bg-[#0F172A] p-2.5 space-y-1.5"
                    >
                      <input
                        type="text"
                        value={step.title}
                        onChange={(e) => {
                          const next = [...(activeSite.howItWorksSteps ?? [])];
                          next[sIdx] = { ...next[sIdx], title: e.target.value };
                          updateSiteDraft({ ...activeSite, howItWorksSteps: next });
                        }}
                        className="w-full h-8 px-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#111827] text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]"
                      />
                      <textarea
                        rows={2}
                        value={step.body}
                        onChange={(e) => {
                          const next = [...(activeSite.howItWorksSteps ?? [])];
                          next[sIdx] = { ...next[sIdx], body: e.target.value };
                          updateSiteDraft({ ...activeSite, howItWorksSteps: next });
                        }}
                        className="w-full p-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#111827] text-[11px] text-[#111827] dark:text-[#F8FAFC]"
                      />
                    </div>
                  ))}
                </div>

                <div>
                  <label className="block text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    {t.admin.footerNoticeLabel}
                  </label>
                  <input
                    type="text"
                    value={activeSite.footerNotice}
                    onChange={(e) =>
                      updateSiteDraft({ ...activeSite, footerNotice: e.target.value })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busyId === 'site-cfg'}
                  className="w-full h-10 rounded-xl bg-[#059669] text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {busyId === 'site-cfg' ? t.admin.savingChanges : t.admin.publishSiteBtn}
                </button>
              </form>
            )}

            {/* 3. Binance Crypto Wallets Config */}
            {isMaster && coins.length > 0 && (
              <form
                onSubmit={handleSaveCryptoNetwork}
                className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] p-4 space-y-3"
              >
                <p className="text-xs font-bold text-[#111827] dark:text-[#F8FAFC] inline-flex items-center gap-1.5">
                  <Coins className="w-4 h-4 text-[#D97706]" />
                  <span>{t.admin.cryptoTreasuryTitle}</span>
                </p>

                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={coinSymbol}
                    onChange={(e) => {
                      const sym = e.target.value as BinanceCoinSymbol;
                      const found = coins.find((c) => c.symbol === sym);
                      syncCryptoFields(sym, found?.networks[0].networkCode ?? 'BEP20');
                    }}
                    className="h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                  >
                    {coins.map((c) => (
                      <option key={c.symbol} value={c.symbol}>
                        {c.symbol} — {c.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={networkCode}
                    onChange={(e) =>
                      syncCryptoFields(coinSymbol, e.target.value as BinanceNetworkCode)
                    }
                    className="h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                  >
                    {(coins.find((c) => c.symbol === coinSymbol)?.networks ?? []).map(
                      (n) => (
                        <option key={n.networkCode} value={n.networkCode}>
                          {n.networkCode} ({n.networkName})
                        </option>
                      )
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    {t.admin.depositWalletAddrLabel}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    required
                    value={coinAddress}
                    onChange={(e) => setCoinAddress(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-[11px] text-[#111827] dark:text-[#F8FAFC]"
                  />
                </div>

                <div>
                  <label className="block text-[10.5px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                    {t.admin.destTagMemoLabel}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={coinMemo}
                    onChange={(e) => setCoinMemo(e.target.value)}
                    placeholder={t.common.optional}
                    className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-[11px] text-[#111827] dark:text-[#F8FAFC]"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                      {t.admin.minDepLabel}
                    </label>
                    <input
                      type="number"
                      value={coinMinDep}
                      onChange={(e) => setCoinMinDep(e.target.value)}
                      className="w-full h-9 px-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                      {t.admin.minWithLabel}
                    </label>
                    <input
                      type="number"
                      value={coinMinWith}
                      onChange={(e) => setCoinMinWith(e.target.value)}
                      className="w-full h-9 px-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                      {t.admin.feeLabel}
                    </label>
                    <input
                      type="number"
                      step="0.05"
                      value={coinFee}
                      onChange={(e) => setCoinFee(e.target.value)}
                      className="w-full h-9 px-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busyId === 'crypto-net'}
                  className="w-full h-10 rounded-xl bg-[#111827] dark:bg-[#2563EB] text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {busyId === 'crypto-net'
                    ? t.admin.savingChanges
                    : fmt(t.admin.saveWalletBtn, { symbol: coinSymbol, networkCode })}
                </button>
              </form>
            )}

            {/* 4. Fleet Dispatches / News CRUD */}
            <form
              onSubmit={handlePublishOrUpdateDispatch}
              className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-[#111827] dark:text-[#F8FAFC] inline-flex items-center gap-1.5">
                  <Megaphone className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
                  <span>
                    {editingDispatch
                      ? t.admin.editDispatchTitle
                      : t.admin.publishDispatchTitle}
                  </span>
                </p>
                {editingDispatch && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingDispatch(null);
                      setDispTitle('');
                      setDispSummary('');
                      setDispImageUrl('');
                    }}
                    className="text-[11px] font-semibold text-red-600 cursor-pointer"
                  >
                    {t.admin.cancelEdit}
                  </button>
                )}
              </div>

              <select
                value={dispCategory}
                onChange={(e) => setDispCategory(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
              >
                <option value="Deployment">
                  {t.enums.dispatchCategories.Deployment ?? 'Deployment'}
                </option>
                <option value="Hardware">
                  {t.enums.dispatchCategories.Hardware ?? 'Hardware'}
                </option>
                <option value="Settlement">
                  {t.enums.dispatchCategories.Settlement ?? 'Settlement'}
                </option>
              </select>

              <input
                type="text"
                required
                value={dispTitle}
                onChange={(e) => setDispTitle(e.target.value)}
                placeholder={t.admin.dispatchHeadlinePlaceholder}
                className="w-full h-10 px-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
              />

              <textarea
                rows={3}
                required
                value={dispSummary}
                onChange={(e) => setDispSummary(e.target.value)}
                placeholder={t.admin.dispatchSummaryPlaceholder}
                className="w-full p-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
              />

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={dispImageUrl}
                  onChange={(e) => setDispImageUrl(e.target.value)}
                  placeholder={t.admin.dispatchImgPlaceholder}
                  className="flex-1 h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
                <label className="h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#1E293B] text-[11px] font-semibold text-[#111827] dark:text-[#F8FAFC] inline-flex items-center gap-1 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{t.common.photo}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => handleImageUpload(e, setDispImageUrl)}
                    className="sr-only"
                  />
                </label>
              </div>

              <button
                type="submit"
                disabled={busyId === 'dispatch'}
                className="w-full h-10 rounded-xl bg-[#2563EB] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                <span>
                  {busyId === 'dispatch'
                    ? t.common.sending
                    : editingDispatch
                      ? t.admin.updateDispatchBtn
                      : t.admin.broadcastUpdateBtn}
                </span>
              </button>
            </form>

            {/* Existing Dispatches list with Edit/Delete */}
            <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] divide-y divide-[#F3F4F6] dark:divide-[#1E293B]">
              {(data?.dispatches ?? []).map((d) => (
                <div key={d.id} className="p-3.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#111827] dark:text-[#F8FAFC] truncate">
                      {d.title}
                    </p>
                    <p className="text-[10.5px] text-[#6B7280] dark:text-[#94A3B8]">
                      {t.enums.dispatchCategories[d.category] ?? d.category} · {d.publishedAt}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingDispatch(d);
                        setDispCategory(d.category);
                        setDispTitle(d.title);
                        setDispSummary(d.summary);
                        setDispImageUrl(d.imageUrl || '');
                      }}
                      className="w-8 h-8 rounded-lg border border-[#D1D5DB] dark:border-[#334155] flex items-center justify-center text-[#111827] dark:text-[#F8FAFC] cursor-pointer"
                      aria-label={`${t.common.edit} ${d.title}`}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    {isMaster && (() => {
                      const delKey = `dispatch-${d.id}`;
                      const confirming = confirmDeleteKey === delKey;
                      return (
                        <button
                          type="button"
                          disabled={busyId === d.id}
                          onClick={() =>
                            void runWithDeleteConfirm(delKey, () =>
                              handleDeleteDispatch(d.id)
                            )
                          }
                          className={`h-8 rounded-lg border flex items-center justify-center gap-1 text-[10px] font-semibold cursor-pointer ${
                            confirming
                              ? 'px-2 border-red-600 bg-red-600 text-white'
                              : 'w-8 border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                          }`}
                          aria-label={`${t.common.delete} ${d.title}`}
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          {confirming && <span>{t.admin.confirmDeleteTap}</span>}
                        </button>
                      );
                    })()}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Create User Modal */}
      {showCreateUser && (
        <div
          onClick={() => setShowCreateUser(false)}
          className="fixed inset-0 z-50 bg-black/70 flex items-end justify-center"
          role="dialog"
          aria-modal="true"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateUser}
            className="w-full max-w-[430px] max-h-[88dvh] overflow-y-auto bg-white dark:bg-[#111827] border-t border-[#E5E7EB] dark:border-[#1E293B] rounded-t-3xl p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#111827] dark:text-[#F8FAFC]">
                {t.admin.createUserTitle}
              </h3>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setShowCreateUser(false)}
                className="w-8 h-8 rounded-lg border border-[#E5E7EB] dark:border-[#334155] flex items-center justify-center text-[#6B7280] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              type="text"
              required
              value={newUserFullName}
              onChange={(e) => setNewUserFullName(e.target.value)}
              placeholder={t.admin.fullNamePlaceholder}
              className="w-full h-10 px-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
            />
            <input
              type="email"
              dir="ltr"
              required
              value={newUserEmail}
              onChange={(e) => setNewUserEmail(e.target.value)}
              placeholder={t.admin.emailPlaceholder}
              className="w-full h-10 px-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
            />
            <div className="relative">
              <input
                type={showNewUserPassword ? 'text' : 'password'}
                dir="ltr"
                required
                minLength={6}
                value={newUserPassword}
                onChange={(e) => setNewUserPassword(e.target.value)}
                placeholder={t.admin.tempPasswordPlaceholder}
                className="w-full h-10 ps-3 pe-10 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
              />
              <button
                type="button"
                onClick={() => setShowNewUserPassword((p) => !p)}
                aria-label={
                  showNewUserPassword ? t.auth.hidePassword : t.auth.showPassword
                }
                className="absolute end-2 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center text-[#6B7280] dark:text-[#94A3B8] cursor-pointer"
              >
                {showNewUserPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <div className="space-y-2">
              <CountrySelectField
                value={newUserCountry}
                compact
                placeholder={t.admin.countryPlaceholder}
                onChange={(picked: CountryOption) => {
                  setNewUserCountry(picked.name);
                  const parsed = parseInternationalPhone(newUserPhone, picked.name);
                  if (parsed.nationalNumber) {
                    setNewUserPhone(
                      formatInternationalPhone(picked.dialCode, parsed.nationalNumber)
                    );
                  }
                }}
              />
              <PhoneDialInputField
                value={newUserPhone}
                countryName={newUserCountry}
                compact
                onChange={(nextPhone, dialCountry) => {
                  setNewUserPhone(nextPhone);
                  if (!newUserCountry && dialCountry) {
                    setNewUserCountry(dialCountry.name);
                  }
                }}
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select
                value={newUserRole}
                onChange={(e) => {
                  const nextRole = e.target.value as UserRole;
                  setNewUserRole(nextRole);
                  if (nextRole === 'moderator') setNewUserDepartment('Compliance Department');
                  else if (nextRole === 'admin') setNewUserDepartment('Finance Department');
                }}
                className="h-10 px-2 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
              >
                {assignableRoles.map((roleOpt) => (
                  <option key={roleOpt} value={roleOpt}>
                    {t.enums.roles[roleOpt]}
                  </option>
                ))}
              </select>
              <select
                value={newUserKyc}
                onChange={(e) => setNewUserKyc(e.target.value as KycStatus)}
                className="h-10 px-2 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
              >
                <option value="verified">{t.enums.kycStatuses.verified}</option>
                <option value="pending">{t.enums.kycStatuses.pending}</option>
                <option value="unverified">{t.enums.kycStatuses.unverified}</option>
              </select>
              <input
                type="number"
                value={newUserBalance}
                onChange={(e) => setNewUserBalance(e.target.value)}
                placeholder={t.admin.usdBalPlaceholder}
                className="h-10 px-2.5 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
              />
            </div>
            {newUserRole !== 'investor' && (
              <select
                value={newUserDepartment}
                onChange={(e) => setNewUserDepartment(e.target.value as CorporateDepartment)}
                className="w-full h-10 px-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
              >
                {selectableDepartments.map((dept) => (
                  <option key={dept} value={dept}>
                    {t.enums.departments[dept] ?? dept}
                  </option>
                ))}
              </select>
            )}
            {modalError && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 px-3 py-2 text-xs font-medium text-red-800 dark:text-red-200"
              >
                {modalError}
              </div>
            )}
            <button
              type="submit"
              disabled={busyId === 'create-user'}
              className="w-full h-11 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {busyId === 'create-user'
                ? t.admin.creatingAccount
                : t.admin.createAccountBtn}
            </button>
          </form>
        </div>
      )}

      {/* Technical Department Password Reset Modal */}
      {pwResetModal && (
        <div
          onClick={() => setPwResetModal(null)}
          className="fixed inset-0 z-50 bg-black/70 flex items-end justify-center"
          role="dialog"
          aria-modal="true"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleTechPasswordReset}
            className="w-full max-w-[430px] bg-white dark:bg-[#111827] border-t border-[#E5E7EB] dark:border-[#1E293B] rounded-t-3xl p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <h3 className="font-display text-base font-bold text-[#111827] dark:text-[#F8FAFC] inline-flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4 text-[#2563EB]" />
                  <span>{t.admin.pwResetModalTitle}</span>
                </h3>
                <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] truncate">
                  {pwResetModal.user.fullName} ({pwResetModal.user.email})
                </p>
              </div>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setPwResetModal(null)}
                className="w-8 h-8 rounded-lg border border-[#E5E7EB] dark:border-[#334155] flex items-center justify-center text-[#6B7280] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-[10.5px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1">
                {t.admin.newAccountPwLabel}
              </label>
              <div className="relative">
                <input
                  type={showTechNewPw ? 'text' : 'password'}
                  dir="ltr"
                  required
                  minLength={6}
                  value={techNewPw}
                  onChange={(e) => setTechNewPw(e.target.value)}
                  placeholder={t.admin.newAccountPwPlaceholder}
                  className="w-full h-10 ps-3 pe-10 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
                <button
                  type="button"
                  onClick={() => setShowTechNewPw((p) => !p)}
                  aria-label={showTechNewPw ? t.auth.hidePassword : t.auth.showPassword}
                  className="absolute end-2 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center text-[#6B7280] dark:text-[#94A3B8] cursor-pointer"
                >
                  {showTechNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[10.5px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1">
                {t.admin.techNoteLabel}
              </label>
              <input
                type="text"
                value={techResetNote}
                onChange={(e) => setTechResetNote(e.target.value)}
                placeholder={t.admin.techNotePlaceholder}
                className="w-full h-10 px-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
              />
            </div>

            {modalError && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 px-3 py-2 text-xs font-medium text-red-800 dark:text-red-200"
              >
                {modalError}
              </div>
            )}

            <button
              type="submit"
              disabled={busyId === 'tech-pw-reset'}
              className="w-full h-11 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {busyId === 'tech-pw-reset'
                ? t.admin.applyingReset
                : t.admin.applyResetBtn}
            </button>
          </form>
        </div>
      )}

      {/* Edit User Modal */}
      {editingUser && (
        <div
          onClick={() => setEditingUser(null)}
          className="fixed inset-0 z-50 bg-black/70 flex items-end justify-center"
          role="dialog"
          aria-modal="true"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveUserEdit}
            className="w-full max-w-[430px] max-h-[90dvh] overflow-y-auto bg-white dark:bg-[#111827] border-t border-[#E5E7EB] dark:border-[#1E293B] rounded-t-3xl p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#111827] dark:text-[#F8FAFC]">
                {fmt(t.admin.editUserTitle, { name: editingUser.fullName })}
              </h3>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setEditingUser(null)}
                className="w-8 h-8 rounded-lg border border-[#E5E7EB] dark:border-[#334155] flex items-center justify-center text-[#6B7280] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                  {t.admin.fullNameLabel}
                </label>
                <input
                  type="text"
                  required
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                  {t.admin.countryLabel}
                </label>
                <CountrySelectField
                  value={editCountry}
                  compact
                  onChange={(picked: CountryOption) => {
                    setEditCountry(picked.name);
                    const parsed = parseInternationalPhone(editPhone, picked.name);
                    if (parsed.nationalNumber) {
                      setEditPhone(
                        formatInternationalPhone(picked.dialCode, parsed.nationalNumber)
                      );
                    }
                  }}
                />
              </div>
            </div>

            <div>
              <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                {t.admin.phoneLabel}
              </label>
              <PhoneDialInputField
                value={editPhone}
                countryName={editCountry}
                compact
                onChange={(nextPhone, dialCountry) => {
                  setEditPhone(nextPhone);
                  if (!editCountry && dialCountry) {
                    setEditCountry(dialCountry.name);
                  }
                }}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                  {t.admin.companyLabel}
                </label>
                <input
                  type="text"
                  value={editCompany}
                  onChange={(e) => setEditCompany(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                  {t.admin.cityLabel}
                </label>
                <input
                  type="text"
                  value={editCity}
                  onChange={(e) => setEditCity(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                  {t.admin.walletBalanceLabel}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={editBalance}
                  onChange={(e) => setEditBalance(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                  {t.admin.heldEscrowLabel}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={editHeld}
                  onChange={(e) => setEditHeld(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                  {t.admin.grant2xDaysLabel}
                </label>
                <input
                  type="number"
                  min="0"
                  value={editBoostDays}
                  onChange={(e) => setEditBoostDays(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                  {t.admin.kycStatusLabel}
                </label>
                <select
                  value={editKyc}
                  onChange={(e) => setEditKyc(e.target.value as KycStatus)}
                  className="w-full h-9 px-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                >
                  <option value="unverified">{t.enums.kycStatuses.unverified}</option>
                  <option value="pending">{t.enums.kycStatuses.pending}</option>
                  <option value="verified">{t.enums.kycStatuses.verified}</option>
                  <option value="rejected">{t.enums.kycStatuses.rejected}</option>
                </select>
              </div>
              {editingUser.role !== 'master_admin' && (
                <>
                  <div>
                    <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                      {t.admin.roleLabel}
                    </label>
                    <select
                      value={editRole}
                      onChange={(e) => setEditRole(e.target.value as UserRole)}
                      className="w-full h-9 px-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                    >
                      {assignableRoles.map((roleOpt) => (
                        <option key={roleOpt} value={roleOpt}>
                          {t.enums.roles[roleOpt]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                      {t.admin.statusLabel}
                    </label>
                    <select
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as AccountStatus)}
                      className="w-full h-9 px-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                    >
                      <option value="active">{t.enums.accountStatuses.active}</option>
                      <option value="suspended">{t.enums.accountStatuses.suspended}</option>
                    </select>
                  </div>
                </>
              )}
            </div>

            {editingUser.role !== 'master_admin' && editRole !== 'investor' && (
              <div>
                <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-1">
                  {t.admin.corpDeptLabel}
                </label>
                <select
                  value={editDepartment}
                  onChange={(e) => setEditDepartment(e.target.value as CorporateDepartment)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
                >
                  {selectableDepartments.map((dept) => (
                    <option key={dept} value={dept}>
                      {t.enums.departments[dept] ?? dept}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {modalError && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 px-3 py-2 text-xs font-medium text-red-800 dark:text-red-200"
              >
                {modalError}
              </div>
            )}

            <button
              type="submit"
              disabled={busyId === editingUser.id}
              className="w-full h-11 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {busyId === editingUser.id
                ? t.admin.savingChanges
                : t.admin.saveUserChangesBtn}
            </button>
          </form>
        </div>
      )}

      {/* Create / Edit Robot Modal */}
      {robotModalOpen && (
        <div
          onClick={() => setRobotModalOpen(false)}
          className="fixed inset-0 z-50 bg-black/70 flex items-end justify-center"
          role="dialog"
          aria-modal="true"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveRobot}
            className="w-full max-w-[430px] max-h-[90dvh] overflow-y-auto bg-white dark:bg-[#111827] border-t border-[#E5E7EB] dark:border-[#1E293B] rounded-t-3xl p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#111827] dark:text-[#F8FAFC] inline-flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-[#2563EB]" />
                <span>
                  {editingRobot
                    ? fmt(t.admin.editRobotTitle, { name: editingRobot.name })
                    : t.admin.addRobotTitle}
                </span>
              </h3>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setRobotModalOpen(false)}
                className="w-8 h-8 rounded-lg border border-[#E5E7EB] dark:border-[#334155] flex items-center justify-center text-[#6B7280] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                required
                value={rName}
                onChange={(e) => setRName(e.target.value)}
                placeholder={t.admin.machineNamePlaceholder}
                className="h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
              />
              <input
                type="text"
                dir="ltr"
                required
                value={rModel}
                onChange={(e) => setRModel(e.target.value)}
                placeholder={t.admin.modelCodePlaceholder}
                className="h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <select
                value={rCategory}
                onChange={(e) => setRCategory(e.target.value as RobotCategory)}
                className="h-9 px-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
              >
                {ROBOT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {t.enums.robotCategories[c]}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                value={rHub}
                onChange={(e) => setRHub(e.target.value)}
                placeholder={t.admin.facilityHubPlaceholder}
                className="h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
              />
            </div>

            <input
              type="text"
              required
              value={rTagline}
              onChange={(e) => setRTagline(e.target.value)}
              placeholder={t.admin.taglinePlaceholder}
              className="w-full h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
            />

            <textarea
              rows={2}
              value={rDesc}
              onChange={(e) => setRDesc(e.target.value)}
              placeholder={t.admin.robotDescPlaceholder}
              className="w-full p-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
            />

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-0.5">
                  {t.admin.priceLabel}
                </label>
                <input
                  type="number"
                  required
                  value={rPrice}
                  onChange={(e) => setRPrice(e.target.value)}
                  className="w-full h-9 px-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-0.5">
                  {t.admin.dailyRateLabel}
                </label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={rRate}
                  onChange={(e) => setRRate(e.target.value)}
                  className="w-full h-9 px-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-0.5">
                  {t.admin.cycleDaysLabel}
                </label>
                <input
                  type="number"
                  required
                  value={rCycle}
                  onChange={(e) => setRCycle(e.target.value)}
                  className="w-full h-9 px-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-0.5">
                  {t.admin.totalUnitsLabel}
                </label>
                <input
                  type="number"
                  required
                  value={rTotalUnits}
                  onChange={(e) => setRTotalUnits(e.target.value)}
                  className="w-full h-9 px-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-0.5">
                  {t.admin.openUnitsLabel}
                </label>
                <input
                  type="number"
                  required
                  value={rAvailUnits}
                  onChange={(e) => setRAvailUnits(e.target.value)}
                  className="w-full h-9 px-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#6B7280] dark:text-[#94A3B8] mb-0.5">
                  {t.admin.refBonusLabel}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={rRefBonus}
                  onChange={(e) => setRRefBonus(e.target.value)}
                  className="w-full h-9 px-2 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC]"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={rImageUrl}
                onChange={(e) => setRImageUrl(e.target.value)}
                placeholder={t.admin.robotImgPlaceholder}
                className="flex-1 h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC]"
              />
              <label className="h-9 px-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#1E293B] text-[11px] font-semibold text-[#111827] dark:text-[#F8FAFC] inline-flex items-center gap-1 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>{t.common.photo}</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => handleImageUpload(e, setRImageUrl)}
                  className="sr-only"
                />
              </label>
            </div>

            {modalError && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 px-3 py-2 text-xs font-medium text-red-800 dark:text-red-200"
              >
                {modalError}
              </div>
            )}

            <button
              type="submit"
              disabled={busyId === 'robot-save'}
              className="w-full h-11 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {busyId === 'robot-save'
                ? t.admin.savingChanges
                : editingRobot
                  ? t.admin.saveRobotBtn
                  : t.admin.publishRobotBtn}
            </button>
          </form>
        </div>
      )}

      {/* Document / Screenshot Lightbox */}
      {previewImg && (
        <div
          onClick={() => setPreviewImg(null)}
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[400px] bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1E293B] rounded-2xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-[#E5E7EB] dark:border-[#1E293B] flex items-center justify-between">
              <p className="text-xs font-bold text-[#111827] dark:text-[#F8FAFC] truncate">
                {previewImg.title}
              </p>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setPreviewImg(null)}
                className="w-8 h-8 rounded-lg border border-[#E5E7EB] dark:border-[#334155] flex items-center justify-center text-[#374151] dark:text-[#CBD5E1] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-[#F3F4F6] dark:bg-[#0B1120]">
              <img
                src={previewImg.url}
                alt={previewImg.title}
                className="w-full max-h-[65dvh] object-contain rounded-xl bg-white"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
