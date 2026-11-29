import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  Building2,
  Cpu,
  Gift,
  Home,
  Newspaper,
  Plus,
  TrendingUp,
  User,
  X,
} from 'lucide-react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import { AccountView } from './components/AccountView.tsx';
import { ActivityView } from './components/ActivityView.tsx';
import { AdminView } from './components/AdminView.tsx';
import { AuthView } from './components/AuthView.tsx';
import { BrandLogo } from './components/BrandLogo.tsx';
import { CryptoWalletView } from './components/CryptoWalletView.tsx';
import { MachinesView } from './components/MachinesView.tsx';
import { NewsView } from './components/NewsView.tsx';
import { NotificationsView } from './components/NotificationsView.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import { PortfolioView } from './components/PortfolioView.tsx';
import { OfflineIndicator } from './components/PWAInstallButton.tsx';
import { ReferralsView } from './components/ReferralsView.tsx';
import { SupportView } from './components/SupportView.tsx';
import { VerificationView } from './components/VerificationView.tsx';
import {
  ApiError,
  fetchAdminOverview,
  fetchCurrentInvestor,
  fetchNotifications,
  fetchOverview,
  fetchReferrals,
  fetchRentals,
  fetchRobots,
  fetchSupportTickets,
  fetchTransactions,
  getAuthToken,
  linkFirebaseAccount,
  logoutInvestor,
  markAllNotificationsRead,
  markNotificationRead,
  setAuthSessionContext,
  setAuthToken,
  setSessionRecoveredHandler,
  setUnauthorizedHandler,
  type OverviewResponse,
} from './lib/api.ts';
import { auth, googleAuthProvider, OWNER_ADMIN_EMAIL } from './lib/firebase.ts';
import { isFirebaseAdminUser, reconcileAndSyncAdminDatabase } from './lib/firebaseSync.ts';
import { useI18n } from './lib/i18n.tsx';
import { useTheme } from './lib/useTheme.ts';
import type {
  AdminOverviewData,
  AppNotification,
  BinanceCoinConfig,
  EnrichedMachineRental,
  FleetDispatch,
  InvestorProfile,
  ReferralSummary,
  RobotMachine,
  SiteConfig,
  SupportTicket,
  WalletTransaction,
} from './types.ts';

type AppScreen =
  | 'home'
  | 'rent'
  | 'news'
  | 'mine'
  | 'wallet'
  | 'activity'
  | 'account'
  | 'verification'
  | 'notifications'
  | 'referrals'
  | 'support'
  | 'admin'
  | 'auth';

const VALID_RESTORABLE_SCREENS: AppScreen[] = [
  'home',
  'rent',
  'news',
  'mine',
  'wallet',
  'activity',
  'account',
  'verification',
  'notifications',
  'referrals',
  'support',
  'admin',
];

function readSavedScreen(): AppScreen {
  if (typeof window === 'undefined') return 'home';
  try {
    const saved = window.sessionStorage.getItem('nexora_active_screen') as AppScreen | null;
    if (saved && VALID_RESTORABLE_SCREENS.includes(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return 'home';
}

function readInitialReferralCode(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    const paramCode = (params.get('ref') || params.get('referral') || '').trim().toUpperCase();
    if (paramCode) return paramCode;
    const pathMatch = /^\/ref\/([A-Za-z0-9_-]+)/i.exec(window.location.pathname);
    if (pathMatch?.[1]) return pathMatch[1].trim().toUpperCase();
  } catch {
    // Ignore URL parse errors
  }
  return '';
}

function clearReferralFromUrl(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    let changed = false;
    if (url.searchParams.has('ref')) {
      url.searchParams.delete('ref');
      changed = true;
    }
    if (url.searchParams.has('referral')) {
      url.searchParams.delete('referral');
      changed = true;
    }
    if (/^\/ref\//i.test(url.pathname)) {
      url.pathname = '/';
      changed = true;
    }
    if (changed) {
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  } catch {
    // Ignore history API errors
  }
}

export default function App() {
  const { preference: themePreference, setPreference: setThemePreference } = useTheme();
  const { t, fmt, localizeSiteConfig, translateServerMessage } = useI18n();

  const [initialRefCode, setInitialRefCode] = useState<string>(() => readInitialReferralCode());

  const [screen, setScreen] = useState<AppScreen>(() =>
    readInitialReferralCode() ? 'auth' : readSavedScreen()
  );
  const [pendingScreen, setPendingScreen] = useState<AppScreen | null>(null);
  const [authInitialMode, setAuthInitialMode] = useState<
    'signin' | 'register' | 'claim_admin'
  >(() => (readInitialReferralCode() ? 'register' : 'signin'));
  const [walletTab, setWalletTab] = useState<'deposit' | 'withdraw'>('deposit');
  const [suggestedDepositUsd, setSuggestedDepositUsd] = useState<number | undefined>(
    undefined
  );
  const [preselectedRobot, setPreselectedRobot] = useState<RobotMachine | null>(null);
  const [initialNewsId, setInitialNewsId] = useState<string | null>(null);
  const [showQuickSheet, setShowQuickSheet] = useState(false);

  const [investor, setInvestor] = useState<InvestorProfile | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [robots, setRobots] = useState<RobotMachine[]>([]);
  const [rentals, setRentals] = useState<EnrichedMachineRental[]>([]);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [referralSummary, setReferralSummary] = useState<ReferralSummary | null>(null);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [adminData, setAdminData] = useState<AdminOverviewData | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [adminLoading, setAdminLoading] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [liveToast, setLiveToast] = useState<string | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [firebaseAdminEmail, setFirebaseAdminEmail] = useState<string | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudSyncRevision, setCloudSyncRevision] = useState<number>(() => {
    if (typeof window === 'undefined') return 0;
    try {
      return Number(window.localStorage.getItem('nexora_fs_revision') || '0') || 0;
    } catch {
      return 0;
    }
  });

  const wsRef = useRef<WebSocket | null>(null);
  const wsReconnectTimerRef = useRef<number | null>(null);
  const wsFailCountRef = useRef(0);
  const wsOpenedRef = useRef(false);
  const pollingModeRef = useRef(false);
  const pollTimerRef = useRef<number | null>(null);
  const unmountedRef = useRef(false);
  const investorRef = useRef<InvestorProfile | null>(null);
  investorRef.current = investor;
  const firebaseUserRef = useRef<FirebaseUser | null>(null);
  firebaseUserRef.current = firebaseUser;
  const syncInFlightRef = useRef(false);
  const syncQueuedRef = useRef(false);
  const initialCloudRestoreDoneRef = useRef(false);
  const skipNextAdminAutoSyncRef = useRef(false);
  const sessionExpiredRef = useRef(t.nav.sessionExpired);
  sessionExpiredRef.current = t.nav.sessionExpired;
  const translateServerMessageRef = useRef(translateServerMessage);
  translateServerMessageRef.current = translateServerMessage;
  const fmtRef = useRef(fmt);
  fmtRef.current = fmt;
  const cloudRestoredMsgRef = useRef(t.admin.fbCloudRestored);
  cloudRestoredMsgRef.current = t.admin.fbCloudRestored;

  const showToast = useCallback((msg: string) => {
    setLiveToast(msg);
    window.setTimeout(() => {
      setLiveToast((current) => (current === msg ? null : current));
    }, 5500);
  }, []);

  const refreshAdminData = useCallback(async (silent = false) => {
    const u = investorRef.current;
    if (!u || (u.role !== 'master_admin' && u.role !== 'admin' && u.role !== 'moderator')) {
      return;
    }
    if (!silent) {
      setAdminLoading(true);
    }
    try {
      const data = await fetchAdminOverview();
      setAdminData(data);
    } catch {
      // Ignore transient errors
    } finally {
      if (!silent) {
        setAdminLoading(false);
      }
    }
  }, []);

  const loadWorkspaceData = useCallback(async (silent = false) => {
    if (!silent) {
      setWorkspaceLoading(true);
      setGlobalError(null);
    }
    try {
      const [robotsRes, rentalsRes, txRes, notifRes, refRes, supportRes] = await Promise.all([
        fetchRobots(),
        fetchRentals(),
        fetchTransactions(),
        fetchNotifications(),
        fetchReferrals(),
        fetchSupportTickets().catch(() => ({ tickets: [] as SupportTicket[] })),
      ]);
      setRobots(robotsRes.robots);
      setRentals(rentalsRes.rentals);
      setTransactions(txRes.transactions);
      setNotifications(notifRes.notifications);
      setUnreadNotifications(notifRes.unreadCount);
      setReferralSummary(refRes);
      setSupportTickets(supportRes.tickets);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        if (!getAuthToken() && !investorRef.current) {
          setGlobalError(null);
        }
        return;
      }
      if (!silent) {
        setGlobalError(
          err instanceof Error ? err.message : 'Unable to refresh app data.'
        );
      }
    } finally {
      if (!silent) {
        setWorkspaceLoading(false);
      }
    }
  }, []);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const refreshSystemData = useCallback(
    async (silent = false) => {
      await Promise.all([
        refreshAdminData(silent),
        fetchOverview()
          .then((data) => {
            setOverview(data);
          })
          .catch(() => {}),
        fetchRobots()
          .then((res) => setRobots(res.robots))
          .catch(() => {}),
        investorRef.current
          ? Promise.all([
              fetchCurrentInvestor()
                .then((res) => setInvestor(res.investor))
                .catch(() => {}),
              loadWorkspaceData(silent).catch(() => {}),
            ])
          : Promise.resolve(),
      ]);
    },
    [loadWorkspaceData, refreshAdminData]
  );

  const runCloudSync = useCallback(
    async (allowRestore: boolean) => {
      const fbUser = firebaseUserRef.current;
      const currentInv = investorRef.current;
      if (!fbUser || currentInv?.role !== 'master_admin') {
        return null;
      }
      if (syncInFlightRef.current) {
        syncQueuedRef.current = true;
        return null;
      }
      syncInFlightRef.current = true;
      setCloudSyncing(true);
      try {
        const res = await reconcileAndSyncAdminDatabase(fbUser, {
          allowCloudRestore: allowRestore,
        });
        if (res.revision > 0) {
          setCloudSyncRevision(res.revision);
        }
        if (res.restoredFromCloud) {
          skipNextAdminAutoSyncRef.current = true;
          await refreshSystemData(true);
          showToast(
            fmtRef.current(cloudRestoredMsgRef.current, { count: res.usersCount })
          );
        }
        return res;
      } catch (err) {
        console.error('Firestore cloud sync failed:', err);
        return null;
      } finally {
        syncInFlightRef.current = false;
        setCloudSyncing(false);
        if (syncQueuedRef.current) {
          syncQueuedRef.current = false;
          window.setTimeout(() => {
            void runCloudSync(false);
          }, 150);
        }
      }
    },
    [refreshSystemData, showToast]
  );

  const connectGoogleCloudSync = useCallback(async () => {
    const cred = await signInWithPopup(auth, googleAuthProvider);
    const idToken = await cred.user.getIdToken();
    const linked = await linkFirebaseAccount(idToken);
    setInvestor(linked.investor);
    setFirebaseUser(cred.user);
    const isAdmin = await isFirebaseAdminUser(cred.user);
    setFirebaseAdminEmail(isAdmin ? cred.user.email || OWNER_ADMIN_EMAIL : null);
    if (isAdmin) {
      initialCloudRestoreDoneRef.current = true;
      await runCloudSync(true);
    }
    await refreshSystemData(true);
  }, [refreshSystemData, runCloudSync]);

  const syncCloudNow = useCallback(async () => {
    const res = await runCloudSync(true);
    if (!res) {
      throw new Error('Connect Google Cloud Sync first to synchronize.');
    }
    return res;
  }, [runCloudSync]);

  const startPolling = useCallback(() => {
    pollingModeRef.current = true;
    if (wsReconnectTimerRef.current !== null) {
      window.clearTimeout(wsReconnectTimerRef.current);
      wsReconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    if (pollTimerRef.current !== null) {
      return;
    }
    pollTimerRef.current = window.setInterval(() => {
      if (!unmountedRef.current && document.visibilityState === 'visible') {
        void refreshSystemData(true);
      }
    }, 10000);
  }, [refreshSystemData]);

  const connectWebSocket = useCallback(() => {
    if (pollingModeRef.current) {
      return;
    }
    if (wsReconnectTimerRef.current !== null) {
      window.clearTimeout(wsReconnectTimerRef.current);
      wsReconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = getAuthToken();
    const qs = token ? `?token=${encodeURIComponent(token)}` : '';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws${qs}`);
    wsRef.current = ws;

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string) as {
          type?: string;
          investor?: InvestorProfile;
          transaction?: WalletTransaction;
          rentals?: EnrichedMachineRental[];
          robots?: RobotMachine[];
          minDepositUsd?: number;
          dispatches?: FleetDispatch[];
          siteConfig?: SiteConfig;
          cryptoCoins?: BinanceCoinConfig[];
          appNotification?: AppNotification;
          supportTicket?: SupportTicket;
          notification?: string;
        };

        if (msg.type === 'rentals:tick' && Array.isArray(msg.rentals)) {
          setRentals(msg.rentals);
        } else if (msg.type === 'rentals:refresh') {
          fetchRentals()
            .then((r) => setRentals(r.rentals))
            .catch(() => {});
        } else if (msg.type === 'fleet:updated' && Array.isArray(msg.robots)) {
          setRobots(msg.robots);
          const openRobots = msg.robots.filter((r) => r.availableUnits > 0);
          setOverview((prev) =>
            prev
              ? {
                  ...prev,
                  featuredRobots: (openRobots.length > 0 ? openRobots : msg.robots!).slice(0, 12),
                  stats: {
                    ...prev.stats,
                    totalFleetUnits: msg.robots!.reduce((s, r) => s + r.totalUnits, 0),
                    availableFleetUnits: msg.robots!.reduce(
                      (s, r) => s + r.availableUnits,
                      0
                    ),
                    minDepositUsd:
                      typeof msg.minDepositUsd === 'number'
                        ? msg.minDepositUsd
                        : prev.stats.minDepositUsd,
                  },
                }
              : prev
          );
        } else if (msg.type === 'dispatches:updated' && Array.isArray(msg.dispatches)) {
          setOverview((prev) =>
            prev ? { ...prev, dispatches: msg.dispatches! } : prev
          );
        } else if (msg.type === 'site:updated' && msg.siteConfig) {
          setOverview((prev) =>
            prev ? { ...prev, siteConfig: msg.siteConfig! } : prev
          );
        } else if (msg.type === 'coins:updated' && Array.isArray(msg.cryptoCoins)) {
          setOverview((prev) =>
            prev ? { ...prev, cryptoCoins: msg.cryptoCoins! } : prev
          );
        } else if (msg.type === 'notification:new' && msg.appNotification) {
          setNotifications((prev) => {
            if (prev.some((n) => n.id === msg.appNotification!.id)) return prev;
            return [msg.appNotification!, ...prev];
          });
          setUnreadNotifications((c) => c + 1);
          showToast(msg.appNotification.title);
        } else if (msg.type === 'investor:updated' && msg.investor) {
          setInvestor(msg.investor);
          if (msg.transaction) {
            setTransactions((prev) => {
              const exists = prev.some((t) => t.id === msg.transaction!.id);
              if (exists) {
                return prev.map((t) =>
                  t.id === msg.transaction!.id ? msg.transaction! : t
                );
              }
              return [msg.transaction!, ...prev];
            });
          }
          if (msg.notification) {
            showToast(msg.notification);
          }
          fetchReferrals()
            .then((r) => setReferralSummary(r))
            .catch(() => {});
          if (
            msg.investor.role === 'master_admin' ||
            msg.investor.role === 'admin' ||
            msg.investor.role === 'moderator'
          ) {
            void refreshAdminData();
          }
        } else if (msg.type === 'transaction:created' && msg.transaction) {
          setTransactions((prev) => {
            if (prev.some((t) => t.id === msg.transaction!.id)) return prev;
            return [msg.transaction!, ...prev];
          });
        } else if (msg.type === 'support:updated' && msg.supportTicket) {
          setSupportTickets((prev) => {
            const exists = prev.some((t) => t.id === msg.supportTicket!.id);
            const next = exists
              ? prev.map((t) => (t.id === msg.supportTicket!.id ? msg.supportTicket! : t))
              : [msg.supportTicket!, ...prev];
            return [...next].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          });
          if (msg.notification) {
            showToast(msg.notification);
          }
          void refreshAdminData();
        } else if (msg.type === 'admin:queue_updated') {
          if (msg.notification) {
            showToast(msg.notification);
          }
          void refreshAdminData();
        }
      } catch {
        // Ignore malformed payloads
      }
    };

    wsOpenedRef.current = false;

    ws.onopen = () => {
      wsOpenedRef.current = true;
      wsFailCountRef.current = 0;
    };

    ws.onclose = () => {
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
      if (!wsOpenedRef.current) {
        wsFailCountRef.current += 1;
        if (wsFailCountRef.current >= 2) {
          startPolling();
          return;
        }
      }
      if (!unmountedRef.current && !pollingModeRef.current) {
        wsReconnectTimerRef.current = window.setTimeout(() => {
          if (!unmountedRef.current && !pollingModeRef.current) {
            connectWebSocket();
          }
        }, 2500);
      }
    };
  }, [refreshAdminData, showToast, startPolling]);

  useEffect(() => {
    unmountedRef.current = false;

    setSessionRecoveredHandler((recoveredInv) => {
      if (unmountedRef.current) return;
      investorRef.current = recoveredInv;
      setInvestor(recoveredInv);
    });

    setUnauthorizedHandler((msg) => {
      if (unmountedRef.current || !investorRef.current) return;
      investorRef.current = null;
      setAuthToken(null);
      setInvestor(null);
      setRentals([]);
      setTransactions([]);
      setNotifications([]);
      setUnreadNotifications(0);
      setReferralSummary(null);
      setSupportTickets([]);
      setAdminData(null);
      setAuthInitialMode('signin');
      setScreen((curr) => {
        if (curr !== 'auth' && curr !== 'home' && curr !== 'rent' && curr !== 'news') {
          setPendingScreen(curr);
        }
        return 'auth';
      });
      showToast(
        msg
          ? translateServerMessageRef.current(msg)
          : sessionExpiredRef.current
      );
    });

    const handleVisibility = () => {
      if (
        pollingModeRef.current &&
        !unmountedRef.current &&
        document.visibilityState === 'visible'
      ) {
        void refreshSystemData(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    fetchOverview()
      .then((data) => {
        setOverview(data);
        if (data.realtimeMode === 'polling') {
          startPolling();
        } else {
          connectWebSocket();
        }
      })
      .catch(() => {
        connectWebSocket();
      });

    fetchRobots()
      .then((res) => setRobots(res.robots))
      .catch(() => {});

    fetchCurrentInvestor()
      .then((res) => {
        if (unmountedRef.current) return;
        investorRef.current = res.investor;
        setInvestor(res.investor);
        setAuthChecking(false);
        clearReferralFromUrl();
        const isStaffUser =
          res.investor.role === 'master_admin' ||
          res.investor.role === 'admin' ||
          res.investor.role === 'moderator';
        setScreen((curr) => (curr === 'auth' ? (isStaffUser ? 'admin' : 'mine') : curr));
        void loadWorkspaceData();
        if (isStaffUser) {
          fetchAdminOverview()
            .then((d) => setAdminData(d))
            .catch(() => {});
        }
      })
      .catch(() => {
        if (unmountedRef.current) return;
        if (!investorRef.current) {
          setInvestor(null);
          setScreen((curr) =>
            curr === 'home' || curr === 'rent' || curr === 'news' || curr === 'auth'
              ? curr
              : 'home'
          );
        }
        setAuthChecking(false);
      });

    return () => {
      unmountedRef.current = true;
      setSessionRecoveredHandler(null);
      setUnauthorizedHandler(null);
      document.removeEventListener('visibilitychange', handleVisibility);
      stopPolling();
      if (wsReconnectTimerRef.current !== null) {
        window.clearTimeout(wsReconnectTimerRef.current);
        wsReconnectTimerRef.current = null;
      }
      wsRef.current?.close();
    };
  }, [connectWebSocket, loadWorkspaceData, refreshSystemData, showToast, startPolling, stopPolling]);

  useEffect(() => {
    if (typeof window === 'undefined' || screen === 'auth') return;
    try {
      window.sessionStorage.setItem('nexora_active_screen', screen);
    } catch {
      // Ignore storage errors
    }
  }, [screen]);

  useEffect(() => {
    if (!showQuickSheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowQuickSheet(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showQuickSheet]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseUser(fbUser);
      if (!fbUser) {
        setFirebaseAdminEmail(null);
        initialCloudRestoreDoneRef.current = false;
        return;
      }
      void isFirebaseAdminUser(fbUser).then((isAdmin) => {
        if (unmountedRef.current) return;
        setFirebaseAdminEmail(isAdmin ? fbUser.email || OWNER_ADMIN_EMAIL : null);
      });
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (investor?.role !== 'master_admin' || !firebaseUser || !firebaseAdminEmail) {
      return;
    }
    if (!initialCloudRestoreDoneRef.current) {
      initialCloudRestoreDoneRef.current = true;
      void runCloudSync(true);
      return;
    }
    if (!adminData) return;
    if (skipNextAdminAutoSyncRef.current) {
      skipNextAdminAutoSyncRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void runCloudSync(false);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [investor?.role, firebaseUser, firebaseAdminEmail, adminData, runCloudSync]);

  useEffect(() => {
    const brand = overview?.siteConfig?.brandName || 'Nexora AI';
    const localizedSite = localizeSiteConfig(
      overview?.siteConfig,
      overview?.stats?.minDepositUsd ?? 650
    );
    const sub = localizedSite?.brandSubtitle || t.overview.defaultBrandSubtitle;
    document.title = `${brand} — ${sub}`;
  }, [
    overview?.siteConfig,
    overview?.stats?.minDepositUsd,
    localizeSiteConfig,
    t.overview.defaultBrandSubtitle,
  ]);

  const navigateTo = (
    next: AppScreen,
    opts?: {
      authMode?: 'signin' | 'register' | 'claim_admin';
      walletMode?: 'deposit' | 'withdraw';
      suggestedDeposit?: number;
      robot?: RobotMachine;
      newsId?: string;
    }
  ) => {
    setGlobalError(null);
    setShowQuickSheet(false);
    if (opts?.authMode) setAuthInitialMode(opts.authMode);
    if (opts?.walletMode) setWalletTab(opts.walletMode);
    setSuggestedDepositUsd(opts?.suggestedDeposit);
    if (opts?.robot) setPreselectedRobot(opts.robot);
    setInitialNewsId(opts?.newsId ?? null);

    const requiresAuth =
      next === 'mine' ||
      next === 'wallet' ||
      next === 'activity' ||
      next === 'account' ||
      next === 'verification' ||
      next === 'notifications' ||
      next === 'referrals' ||
      next === 'support' ||
      next === 'admin';

    if (requiresAuth && !investor) {
      setPendingScreen(next);
      setScreen('auth');
      return;
    }

    if (next === 'admin') {
      void refreshAdminData();
    } else if (next === 'notifications' && investor) {
      fetchNotifications()
        .then((res) => {
          setNotifications(res.notifications);
          setUnreadNotifications(res.unreadCount);
        })
        .catch(() => {});
    } else if (next === 'referrals' && investor) {
      fetchReferrals()
        .then((res) => setReferralSummary(res))
        .catch(() => {});
    } else if (next === 'support' && investor) {
      fetchSupportTickets()
        .then((res) => setSupportTickets(res.tickets))
        .catch(() => {});
    }

    setPendingScreen(null);
    setScreen(next);
    window.scrollTo(0, 0);
  };

  const handleAuthenticated = async (loggedInInvestor: InvestorProfile) => {
    investorRef.current = loggedInInvestor;
    setInvestor(loggedInInvestor);
    setAuthSessionContext(loggedInInvestor);
    connectWebSocket();

    if (
      loggedInInvestor.role === 'master_admin' &&
      firebaseUserRef.current &&
      (await isFirebaseAdminUser(firebaseUserRef.current))
    ) {
      initialCloudRestoreDoneRef.current = true;
      await runCloudSync(true);
    }

    await loadWorkspaceData();
    fetchOverview()
      .then((data) => setOverview(data))
      .catch(() => {});

    const activeUser = investorRef.current || loggedInInvestor;
    const isStaff =
      activeUser.role === 'master_admin' ||
      activeUser.role === 'admin' ||
      activeUser.role === 'moderator';

    if (isStaff) {
      await fetchAdminOverview()
        .then((d) => setAdminData(d))
        .catch(() => {});
    }

    const target = pendingScreen ?? (isStaff ? 'admin' : 'mine');
    setPendingScreen(null);
    setInitialRefCode('');
    clearReferralFromUrl();
    setScreen(target);
    window.scrollTo(0, 0);
  };

  const handleSignOut = async () => {
    await Promise.allSettled([logoutInvestor(), signOut(auth)]);
    setFirebaseAdminEmail(null);
    initialCloudRestoreDoneRef.current = false;
    setInvestor(null);
    setRentals([]);
    setTransactions([]);
    setNotifications([]);
    setUnreadNotifications(0);
    setReferralSummary(null);
    setSupportTickets([]);
    setAdminData(null);
    connectWebSocket();
    setScreen('home');
  };

  const handleInvestorUpdate = (
    updatedInvestor: InvestorProfile,
    newTx?: WalletTransaction
  ) => {
    setInvestor(updatedInvestor);
    if (newTx) {
      setTransactions((prev) => {
        if (prev.some((t) => t.id === newTx.id)) return prev;
        return [newTx, ...prev];
      });
    }
  };

  const handleRentalComplete = (payload: {
    investor: InvestorProfile;
    rental: EnrichedMachineRental;
    robot: RobotMachine;
    transaction: WalletTransaction;
  }) => {
    setInvestor(payload.investor);
    setRentals((prev) => [payload.rental, ...prev]);
    setRobots((prev) =>
      prev.map((r) => (r.id === payload.robot.id ? payload.robot : r))
    );
    setTransactions((prev) => [payload.transaction, ...prev]);
    fetchOverview()
      .then((data) => setOverview(data))
      .catch(() => {});
  };

  const handleRentalUpdated = (
    updatedRental: EnrichedMachineRental,
    updatedInvestor?: InvestorProfile,
    newTx?: WalletTransaction
  ) => {
    setRentals((prev) =>
      prev.map((r) => (r.id === updatedRental.id ? updatedRental : r))
    );
    if (updatedInvestor) {
      setInvestor(updatedInvestor);
    }
    if (newTx) {
      setTransactions((prev) => [newTx, ...prev]);
    }
  };

  const handleMarkNotificationRead = async (id: string) => {
    await markNotificationRead(id);
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
    setUnreadNotifications((c) => Math.max(0, c - 1));
  };

  const handleMarkAllRead = async () => {
    await markAllNotificationsRead();
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setUnreadNotifications(0);
  };

  const isStaff =
    investor?.role === 'master_admin' ||
    investor?.role === 'admin' ||
    investor?.role === 'moderator';

  const brandName = overview?.siteConfig?.brandName || 'Nexora AI';
  const showBottomBar = screen !== 'auth';

  return (
    <div className="min-h-[100dvh] w-full bg-[#E5E7EB] dark:bg-[#030712]">
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[430px] flex-col bg-[#F4F6F9] dark:bg-[#0B1120] sm:border-x sm:border-[#D1D5DB] dark:sm:border-[#1E293B] relative shadow-sm">
        {liveToast && (
          <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-32px)] max-w-[398px]">
            <div className="rounded-xl bg-[#111827] dark:bg-[#1E293B] text-white px-3.5 py-2.5 shadow-lg border border-[#374151] dark:border-[#334155] flex items-center justify-between gap-2.5 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Bell className="w-4 h-4 text-[#60A5FA] shrink-0" />
                <span className="font-medium leading-snug">{liveToast}</span>
              </div>
              <button
                type="button"
                onClick={() => setLiveToast(null)}
                className="text-[#9CA3AF] hover:text-white cursor-pointer"
                aria-label={t.common.dismissNotification}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        <OfflineIndicator />

        <main className={`flex-1 ${showBottomBar ? 'pb-24' : ''}`}>
          {globalError && (
            <div className="mx-4 mt-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 px-3.5 py-2.5 text-xs font-medium text-red-800 dark:text-red-200 flex items-center justify-between gap-2">
              <span>{globalError}</span>
              <button
                type="button"
                onClick={() => void loadWorkspaceData()}
                className="px-2.5 py-1 rounded-lg bg-red-700 text-white text-[11px] font-semibold shrink-0 cursor-pointer"
              >
                {t.common.retry}
              </button>
            </div>
          )}

          {authChecking &&
          screen !== 'home' &&
          screen !== 'rent' &&
          screen !== 'news' &&
          screen !== 'auth' ? (
            <div className="min-h-[100dvh] flex flex-col items-center justify-center gap-3">
              <BrandLogo size="lg" brandName={brandName} />
              <p className="text-xs font-medium text-[#6B7280] dark:text-[#94A3B8]">
                {t.common.loadingPortfolio}
              </p>
            </div>
          ) : screen === 'auth' ? (
            <AuthView
              initialMode={authInitialMode}
              initialReferralCode={initialRefCode}
              masterAdminClaimed={
                overview?.corporateInitialized ?? overview?.masterAdminClaimed ?? true
              }
              brandName={brandName}
              redirectLabel={
                pendingScreen === 'wallet'
                  ? t.auth.redirectWallet
                  : pendingScreen === 'verification'
                    ? t.auth.redirectVerification
                    : pendingScreen === 'referrals'
                      ? t.auth.redirectReferrals
                      : pendingScreen === 'notifications'
                        ? t.auth.redirectNotifications
                        : pendingScreen === 'mine'
                          ? t.auth.redirectPortfolio
                          : undefined
              }
              onBack={() => {
                setPendingScreen(null);
                setInitialRefCode('');
                clearReferralFromUrl();
                setScreen('home');
              }}
              onAuthenticated={handleAuthenticated}
            />
          ) : screen === 'home' ? (
            <OverviewView
              overview={overview}
              investor={investor}
              unreadNotifications={unreadNotifications}
              onExploreFleet={() => navigateTo('rent')}
              onSelectMachine={(robot) => navigateTo('rent', { robot })}
              onOpenAuth={(mode) => navigateTo('auth', { authMode: mode })}
              onOpenDeposit={() => navigateTo('wallet', { walletMode: 'deposit' })}
              onOpenNews={(articleId) => navigateTo('news', { newsId: articleId })}
              onOpenVerification={() => navigateTo('verification')}
              onOpenNotifications={() => navigateTo('notifications')}
              onOpenReferrals={() => navigateTo('referrals')}
              onOpenPortfolio={() => navigateTo('mine')}
            />
          ) : screen === 'rent' ? (
            <MachinesView
              robots={robots}
              investor={investor}
              siteConfig={overview?.siteConfig}
              loading={workspaceLoading}
              preselectedRobot={preselectedRobot}
              onClearPreselected={() => setPreselectedRobot(null)}
              onRentalComplete={handleRentalComplete}
              onOpenDeposit={(suggested) =>
                navigateTo('wallet', {
                  walletMode: 'deposit',
                  suggestedDeposit: suggested,
                })
              }
              onRequireAuth={() => navigateTo('auth', { authMode: 'register' })}
              onViewPortfolio={() => navigateTo('mine')}
            />
          ) : screen === 'news' ? (
            <NewsView
              dispatches={overview?.dispatches ?? []}
              initialArticleId={initialNewsId}
            />
          ) : screen === 'wallet' && investor ? (
            <CryptoWalletView
              key={`${walletTab}-${suggestedDepositUsd ?? 'none'}`}
              investor={investor}
              cryptoCoins={overview?.cryptoCoins}
              siteConfig={overview?.siteConfig}
              minFleetDepositUsd={overview?.stats?.minDepositUsd}
              transactions={transactions}
              initialTab={walletTab}
              suggestedDepositUsd={suggestedDepositUsd}
              onBack={() => navigateTo('mine')}
              onInvestorUpdate={handleInvestorUpdate}
              onOpenVerification={() => navigateTo('verification')}
            />
          ) : screen === 'verification' && investor ? (
            <VerificationView
              investor={investor}
              onBack={() => navigateTo('mine')}
              onUpdated={(updated) => setInvestor(updated)}
            />
          ) : screen === 'notifications' && investor ? (
            <NotificationsView
              notifications={notifications}
              loading={workspaceLoading}
              onBack={() => navigateTo('mine')}
              onMarkRead={handleMarkNotificationRead}
              onMarkAllRead={handleMarkAllRead}
              onNavigateAction={(target) => {
                if (target) navigateTo(target);
              }}
            />
          ) : screen === 'referrals' && investor ? (
            <ReferralsView
              investor={investor}
              summary={referralSummary}
              robots={robots}
              siteConfig={overview?.siteConfig}
              loading={workspaceLoading}
              onBack={() => navigateTo('mine')}
              onBrowseRobots={() => navigateTo('rent')}
            />
          ) : screen === 'support' && investor ? (
            <SupportView
              investor={investor}
              tickets={supportTickets}
              loading={workspaceLoading}
              onBack={() => navigateTo('mine')}
              onTicketUpdated={(updatedTicket) =>
                setSupportTickets((prev) => {
                  const exists = prev.some((t) => t.id === updatedTicket.id);
                  const next = exists
                    ? prev.map((t) => (t.id === updatedTicket.id ? updatedTicket : t))
                    : [updatedTicket, ...prev];
                  return [...next].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
                })
              }
            />
          ) : screen === 'admin' && investor && isStaff ? (
            <AdminView
              currentUser={investor}
              data={adminData}
              loading={adminLoading}
              onRefresh={refreshAdminData}
              onSystemRefresh={refreshSystemData}
              firebaseAdminEmail={firebaseAdminEmail}
              cloudSyncRevision={cloudSyncRevision}
              cloudSyncing={cloudSyncing}
              onConnectCloudSync={connectGoogleCloudSync}
              onSyncCloudNow={syncCloudNow}
            />
          ) : screen === 'activity' && investor ? (
            <ActivityView
              transactions={transactions}
              loading={workspaceLoading}
              onBack={() => navigateTo('mine')}
            />
          ) : screen === 'account' && investor ? (
            <AccountView
              investor={investor}
              themePreference={themePreference}
              onChangeTheme={setThemePreference}
              onBack={() => navigateTo('mine')}
              onUpdated={(updated) => setInvestor(updated)}
              onOpenVerification={() => navigateTo('verification')}
              onOpenReferrals={() => navigateTo('referrals')}
              onSignOut={handleSignOut}
            />
          ) : investor ? (
            <PortfolioView
              investor={investor}
              rentals={rentals}
              transactions={transactions}
              unreadNotifications={unreadNotifications}
              openSupportTicketsCount={
                supportTickets.filter((t) => t.status === 'open' || t.status === 'in_progress')
                  .length
              }
              loading={workspaceLoading}
              onRentalUpdated={handleRentalUpdated}
              onBrowseMachines={() => navigateTo('rent')}
              onOpenWallet={(mode) => navigateTo('wallet', { walletMode: mode })}
              onOpenActivity={() => navigateTo('activity')}
              onOpenAccount={() => navigateTo('account')}
              onOpenVerification={() => navigateTo('verification')}
              onOpenNotifications={() => navigateTo('notifications')}
              onOpenReferrals={() => navigateTo('referrals')}
              onOpenSupport={() => navigateTo('support')}
              onOpenAdmin={isStaff ? () => navigateTo('admin') : undefined}
              onSignOut={handleSignOut}
            />
          ) : (
            <AuthView
              initialMode={authInitialMode}
              initialReferralCode={initialRefCode}
              masterAdminClaimed={
                overview?.corporateInitialized ?? overview?.masterAdminClaimed ?? true
              }
              brandName={brandName}
              onBack={() => {
                setInitialRefCode('');
                clearReferralFromUrl();
                setScreen('home');
              }}
              onAuthenticated={handleAuthenticated}
            />
          )}
        </main>

        {/* Floating App Bottom Navigation */}
        {showBottomBar && (
          <nav
            aria-label="App navigation"
            className="fixed bottom-3 left-1/2 -translate-x-1/2 w-[calc(100%-24px)] max-w-[406px] z-40"
          >
            <div className="rounded-2xl bg-white/95 dark:bg-[#0F172A]/95 backdrop-blur-md border border-[#E5E7EB] dark:border-[#1E293B] px-2 py-1.5 shadow-md grid grid-cols-5 items-center">
              <button
                type="button"
                onClick={() => navigateTo('home')}
                className="flex flex-col items-center justify-center py-1 gap-0.5 cursor-pointer"
              >
                <span
                  className={`px-3 py-1 rounded-lg transition-colors ${
                    screen === 'home'
                      ? 'bg-[#EFF6FF] dark:bg-[#1E3A8A]/50 text-[#2563EB] dark:text-[#60A5FA]'
                      : 'text-[#6B7280] dark:text-[#94A3B8]'
                  }`}
                >
                  <Home className="w-4 h-4" />
                </span>
                <span
                  className={`text-[10px] font-semibold ${
                    screen === 'home'
                      ? 'text-[#2563EB] dark:text-[#60A5FA]'
                      : 'text-[#6B7280] dark:text-[#94A3B8]'
                  }`}
                >
                  {t.nav.home}
                </span>
              </button>

              <button
                type="button"
                onClick={() => navigateTo('rent')}
                className="flex flex-col items-center justify-center py-1 gap-0.5 cursor-pointer"
              >
                <span
                  className={`px-3 py-1 rounded-lg transition-colors ${
                    screen === 'rent'
                      ? 'bg-[#EFF6FF] dark:bg-[#1E3A8A]/50 text-[#2563EB] dark:text-[#60A5FA]'
                      : 'text-[#6B7280] dark:text-[#94A3B8]'
                  }`}
                >
                  <TrendingUp className="w-4 h-4" />
                </span>
                <span
                  className={`text-[10px] font-semibold ${
                    screen === 'rent'
                      ? 'text-[#2563EB] dark:text-[#60A5FA]'
                      : 'text-[#6B7280] dark:text-[#94A3B8]'
                  }`}
                >
                  {t.nav.machines}
                </span>
              </button>

              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => setShowQuickSheet(true)}
                  aria-label={t.nav.quickActions}
                  className="w-12 h-12 -mt-5 rounded-2xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white shadow-md flex items-center justify-center border-4 border-[#F4F6F9] dark:border-[#0B1120] transition-colors cursor-pointer"
                >
                  <Plus className="w-5 h-5" />
                </button>
              </div>

              {isStaff ? (
                <button
                  type="button"
                  onClick={() => navigateTo('admin')}
                  className="flex flex-col items-center justify-center py-1 gap-0.5 cursor-pointer"
                >
                  <span
                    className={`px-3 py-1 rounded-lg transition-colors relative ${
                      screen === 'admin'
                        ? 'bg-[#EEF2FF] dark:bg-indigo-950/70 text-[#4338CA] dark:text-indigo-300'
                        : 'text-[#6B7280] dark:text-[#94A3B8]'
                    }`}
                  >
                    <Building2 className="w-4 h-4" />
                    {(adminData?.summary.pendingDepositsCount ?? 0) +
                      (adminData?.summary.pendingWithdrawalsCount ?? 0) +
                      (adminData?.summary.pendingKycCount ?? 0) +
                      (adminData?.summary.pendingPasswordResetsCount ?? 0) +
                      (adminData?.summary.openSupportTicketsCount ?? 0) >
                      0 && (
                      <span className="absolute top-0.5 right-1.5 w-2 h-2 rounded-full bg-[#D97706]" />
                    )}
                  </span>
                  <span
                    className={`text-[10px] font-semibold ${
                      screen === 'admin'
                        ? 'text-[#4338CA] dark:text-indigo-300'
                        : 'text-[#6B7280] dark:text-[#94A3B8]'
                    }`}
                  >
                    {t.nav.departments}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => navigateTo('news')}
                  className="flex flex-col items-center justify-center py-1 gap-0.5 cursor-pointer"
                >
                  <span
                    className={`px-3 py-1 rounded-lg transition-colors ${
                      screen === 'news'
                        ? 'bg-[#EFF6FF] dark:bg-[#1E3A8A]/50 text-[#2563EB] dark:text-[#60A5FA]'
                        : 'text-[#6B7280] dark:text-[#94A3B8]'
                    }`}
                  >
                    <Newspaper className="w-4 h-4" />
                  </span>
                  <span
                    className={`text-[10px] font-semibold ${
                      screen === 'news'
                        ? 'text-[#2563EB] dark:text-[#60A5FA]'
                        : 'text-[#6B7280] dark:text-[#94A3B8]'
                    }`}
                  >
                    {t.nav.updates}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => navigateTo('mine')}
                className="flex flex-col items-center justify-center py-1 gap-0.5 cursor-pointer"
              >
                <span
                  className={`px-3 py-1 rounded-lg transition-colors relative ${
                    screen === 'mine' ||
                    screen === 'wallet' ||
                    screen === 'activity' ||
                    screen === 'account' ||
                    screen === 'verification' ||
                    screen === 'notifications' ||
                    screen === 'referrals' ||
                    screen === 'support'
                      ? 'bg-[#EFF6FF] dark:bg-[#1E3A8A]/50 text-[#2563EB] dark:text-[#60A5FA]'
                      : 'text-[#6B7280] dark:text-[#94A3B8]'
                  }`}
                >
                  <User className="w-4 h-4" />
                  {unreadNotifications > 0 && (
                    <span className="absolute top-0.5 right-1.5 w-2 h-2 rounded-full bg-[#2563EB]" />
                  )}
                </span>
                <span
                  className={`text-[10px] font-semibold ${
                    screen === 'mine' ||
                    screen === 'wallet' ||
                    screen === 'activity' ||
                    screen === 'account' ||
                    screen === 'verification' ||
                    screen === 'notifications' ||
                    screen === 'referrals' ||
                    screen === 'support'
                      ? 'text-[#2563EB] dark:text-[#60A5FA]'
                      : 'text-[#6B7280] dark:text-[#94A3B8]'
                  }`}
                >
                  {t.nav.portfolio}
                </span>
              </button>
            </div>
          </nav>
        )}

        {/* Center "+" Quick Action Sheet */}
        {showQuickSheet && (
          <div
            onClick={() => setShowQuickSheet(false)}
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end justify-center"
            role="dialog"
            aria-modal="true"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[430px] bg-white dark:bg-[#111827] rounded-t-2xl border-t border-[#E5E7EB] dark:border-[#1E293B] p-5 space-y-3"
            >
              <div className="w-10 h-1 rounded-full bg-[#D1D5DB] dark:bg-[#334155] mx-auto" />
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-[#111827] dark:text-[#F8FAFC]">
                  {t.nav.quickActions}
                </h2>
                <button
                  type="button"
                  onClick={() => setShowQuickSheet(false)}
                  aria-label={t.common.close}
                  className="w-9 h-9 rounded-lg border border-[#E5E7EB] dark:border-[#334155] flex items-center justify-center text-[#4B5563] dark:text-[#CBD5E1] hover:text-[#111827] dark:hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => navigateTo('rent')}
                  className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#1E293B] hover:border-[#9CA3AF] p-3.5 flex items-center gap-3 text-start transition-colors cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-lg bg-[#111827] dark:bg-[#2563EB] text-white flex items-center justify-center shrink-0">
                    <Cpu className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]">
                      {t.nav.rentMachine}
                    </p>
                    <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                      {t.nav.rentMachineSub}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigateTo('wallet', { walletMode: 'deposit' })}
                  className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#1E293B] hover:border-[#9CA3AF] p-3.5 flex items-center gap-3 text-start transition-colors cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-lg bg-[#EFF6FF] dark:bg-[#1E3A8A]/40 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
                    <ArrowDownLeft className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]">
                      {t.nav.submitDeposit}
                    </p>
                    <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                      {t.nav.submitDepositSub}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigateTo('referrals')}
                  className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#1E293B] hover:border-[#9CA3AF] p-3.5 flex items-center gap-3 text-start transition-colors cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-[#059669] dark:text-[#34D399] flex items-center justify-center shrink-0">
                    <Gift className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]">
                      {t.nav.inviteEarn}
                    </p>
                    <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                      {t.nav.inviteEarnSub}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigateTo('wallet', { walletMode: 'withdraw' })}
                  className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#1E293B] hover:border-[#9CA3AF] p-3.5 flex items-center gap-3 text-start transition-colors cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-lg bg-[#F3F4F6] dark:bg-[#1E293B] text-[#111827] dark:text-[#F8FAFC] flex items-center justify-center shrink-0">
                    <ArrowUpRight className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]">
                      {t.nav.requestWithdraw}
                    </p>
                    <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                      {t.nav.requestWithdrawSub}
                    </p>
                  </div>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
