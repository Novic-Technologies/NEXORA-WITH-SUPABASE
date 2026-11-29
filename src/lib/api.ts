import type {
  AccountStatus,
  AdminOverviewData,
  AppNotification,
  BinanceCoinConfig,
  BinanceCoinSymbol,
  BinanceNetworkCode,
  CorporateDepartment,
  EnrichedMachineRental,
  FleetDispatch,
  IdentityDocType,
  InvestorClassification,
  InvestorProfile,
  KycStatus,
  ReferralSummary,
  RobotCategory,
  RobotMachine,
  SiteConfig,
  SupportTicket,
  SupportTicketCategory,
  SupportTicketStatus,
  UserRole,
  WalletTransaction,
} from '../types.ts';
import { auth } from './firebase.ts';

const AUTH_TOKEN_STORAGE_KEY = 'nexora_session_token';

function readStoredAuthToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return (
      window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY) ||
      window.sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY)
    );
  } catch {
    return null;
  }
}

let inMemoryAuthToken: string | null = readStoredAuthToken();
let unauthorizedHandler: ((message: string) => void) | null = null;
let sessionRecoveredHandler: ((investor: InvestorProfile) => void) | null = null;
let inFlightRecovery: Promise<boolean> | null = null;

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
      window.sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
      window.sessionStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

export function setUnauthorizedHandler(
  handler: ((message: string) => void) | null
): void {
  unauthorizedHandler = handler;
}

export function setSessionRecoveredHandler(
  handler: ((investor: InvestorProfile) => void) | null
): void {
  sessionRecoveredHandler = handler;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

const SKIP_RECOVERY_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/corporate-setup',
  '/api/auth/claim-master-admin',
  '/api/auth/google',
  '/api/auth/link-firebase',
  '/api/auth/logout',
]);

async function recoverFirebaseSession(): Promise<boolean> {
  if (inFlightRecovery) {
    return inFlightRecovery;
  }
  inFlightRecovery = (async () => {
    try {
      await auth.authStateReady().catch(() => {});
      const fbUser = auth.currentUser;
      if (!fbUser) return false;
      const idToken = await fbUser.getIdToken(true);
      if (!idToken) return false;
      const response = await fetch('/api/auth/google', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        credentials: 'include',
        body: JSON.stringify({ idToken }),
      });
      if (!response.ok) {
        return false;
      }
      const data = (await response.json().catch(() => null)) as
        | { token?: string; investor?: InvestorProfile }
        | null;
      if (!data?.token || !data?.investor) {
        return false;
      }
      setAuthToken(data.token);
      sessionRecoveredHandler?.(data.investor);
      return true;
    } catch {
      return false;
    } finally {
      inFlightRecovery = null;
    }
  })();
  return inFlightRecovery;
}

async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  retried = false
): Promise<T> {
  const hadToken = Boolean(inMemoryAuthToken);
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryAuthToken) {
    headers.set('Authorization', `Bearer ${inMemoryAuthToken}`);
  }

  const response = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });

  const refreshedToken = response.headers.get('X-Refreshed-Token');
  if (refreshedToken) {
    setAuthToken(refreshedToken);
  }

  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    const errMsg = data.error || `Request failed (${response.status})`;
    if (response.status === 401 && !SKIP_RECOVERY_PATHS.has(path)) {
      if (!retried) {
        const recovered = await recoverFirebaseSession();
        if (recovered) {
          return apiRequest<T>(path, init, true);
        }
      }
      setAuthToken(null);
      if (path !== '/api/auth/me' && hadToken) {
        unauthorizedHandler?.(errMsg);
      }
    }
    throw new ApiError(errMsg, response.status);
  }
  return data;
}

export interface OverviewResponse {
  corporateInitialized?: boolean;
  masterAdminClaimed: boolean;
  realtimeMode?: 'ws' | 'polling';
  storageMode?: string;
  siteConfig: SiteConfig;
  stats: {
    totalFleetUnits: number;
    availableFleetUnits: number;
    minDepositUsd: number;
    activeHubs: number;
    dailyRateRange: string;
    supportedCoins: number;
    verifiedInvestors: number;
  };
  featuredRobots: RobotMachine[];
  dispatches: FleetDispatch[];
  cryptoCoins: BinanceCoinConfig[];
}

export function fetchOverview(): Promise<OverviewResponse> {
  return apiRequest<OverviewResponse>('/api/overview');
}

export async function setupCorporatePortal(payload: {
  fullName: string;
  email: string;
  password: string;
  phone?: string;
  country?: string;
  avatarUrl?: string;
}): Promise<{ token: string; investor: InvestorProfile }> {
  const res = await apiRequest<{ token: string; investor: InvestorProfile }>(
    '/api/auth/corporate-setup',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  setAuthToken(res.token);
  return res;
}

export async function registerInvestor(payload: {
  fullName: string;
  email: string;
  password: string;
  phone: string;
  companyName: string;
  country: string;
  city?: string;
  avatarUrl?: string;
  referralCode?: string;
  investorType: InvestorClassification;
}): Promise<{ token: string; investor: InvestorProfile }> {
  const res = await apiRequest<{ token: string; investor: InvestorProfile }>(
    '/api/auth/register',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  setAuthToken(res.token);
  return res;
}

export async function loginInvestor(payload: {
  email: string;
  password: string;
}): Promise<{ token: string; investor: InvestorProfile }> {
  const res = await apiRequest<{ token: string; investor: InvestorProfile }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  setAuthToken(res.token);
  return res;
}

export async function loginWithGoogleToken(payload: {
  idToken: string;
  referralCode?: string;
}): Promise<{ token: string; investor: InvestorProfile }> {
  const res = await apiRequest<{ token: string; investor: InvestorProfile }>(
    '/api/auth/google',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  setAuthToken(res.token);
  return res;
}

export async function linkFirebaseAccount(
  idToken: string
): Promise<{ investor: InvestorProfile }> {
  return apiRequest<{ investor: InvestorProfile }>('/api/auth/link-firebase', {
    method: 'POST',
    body: JSON.stringify({ idToken }),
  });
}

export function requestPasswordReset(payload: {
  email: string;
  note?: string;
}): Promise<{ ok: boolean; message: string }> {
  return apiRequest<{ ok: boolean; message: string }>(
    '/api/auth/password-reset-request',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export function changePassword(payload: {
  currentPassword: string;
  newPassword: string;
}): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function logoutInvestor(): Promise<void> {
  try {
    await apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  } finally {
    setAuthToken(null);
  }
}

export function fetchCurrentInvestor(): Promise<{ investor: InvestorProfile }> {
  return apiRequest<{ investor: InvestorProfile }>('/api/auth/me');
}

export function updateInvestorProfile(payload: {
  fullName: string;
  phone: string;
  companyName: string;
  country: string;
  city?: string;
  avatarUrl?: string;
  investorType: InvestorClassification;
}): Promise<{ investor: InvestorProfile }> {
  return apiRequest<{ investor: InvestorProfile }>('/api/auth/profile', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function submitVerificationRecords(payload: {
  avatarUrl?: string;
  documentType: IdentityDocType;
  documentNumber: string;
  frontImageUrl: string;
  backOrSelfieUrl: string;
  sourceOfFunds?: string;
  annualCapacity?: string;
  financialProofUrl?: string;
  financialProofNote?: string;
}): Promise<{ investor: InvestorProfile }> {
  return apiRequest<{ investor: InvestorProfile }>('/api/auth/verification', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchRobots(): Promise<{ robots: RobotMachine[] }> {
  return apiRequest<{ robots: RobotMachine[] }>('/api/robots');
}

export function fetchReferrals(): Promise<ReferralSummary> {
  return apiRequest<ReferralSummary>('/api/referrals');
}

export function fetchNotifications(): Promise<{
  notifications: AppNotification[];
  unreadCount: number;
}> {
  return apiRequest('/api/notifications');
}

export function markNotificationRead(id: string): Promise<{ ok: boolean }> {
  return apiRequest(`/api/notifications/${encodeURIComponent(id)}/read`, {
    method: 'POST',
  });
}

export function markAllNotificationsRead(): Promise<{ ok: boolean }> {
  return apiRequest('/api/notifications/read-all', { method: 'POST' });
}

export function submitCryptoDeposit(payload: {
  coinSymbol: BinanceCoinSymbol;
  networkCode: BinanceNetworkCode;
  amountUsd: number;
  txHash?: string;
  receiptImageUrl?: string;
}): Promise<{ investor: InvestorProfile; transaction: WalletTransaction }> {
  return apiRequest<{ investor: InvestorProfile; transaction: WalletTransaction }>(
    '/api/wallet/deposit',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export function submitCryptoWithdrawal(payload: {
  coinSymbol: BinanceCoinSymbol;
  networkCode: BinanceNetworkCode;
  amountUsd: number;
  walletAddress: string;
  memo?: string;
}): Promise<{ investor: InvestorProfile; transaction: WalletTransaction }> {
  return apiRequest<{ investor: InvestorProfile; transaction: WalletTransaction }>(
    '/api/wallet/withdraw',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export function rentRobotMachine(payload: {
  robotId: string;
  quantity: number;
}): Promise<{
  investor: InvestorProfile;
  rental: EnrichedMachineRental;
  robot: RobotMachine;
  transaction: WalletTransaction;
}> {
  return apiRequest('/api/rentals', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchRentals(): Promise<{ rentals: EnrichedMachineRental[] }> {
  return apiRequest<{ rentals: EnrichedMachineRental[] }>('/api/rentals');
}

export function claimRentalYield(rentalId: string): Promise<{
  investor: InvestorProfile;
  rental: EnrichedMachineRental;
  transaction: WalletTransaction;
}> {
  return apiRequest(`/api/rentals/${encodeURIComponent(rentalId)}/claim`, {
    method: 'POST',
  });
}

export function fetchTransactions(): Promise<{ transactions: WalletTransaction[] }> {
  return apiRequest<{ transactions: WalletTransaction[] }>('/api/transactions');
}

// Corporate Departments Full Operations Endpoints
export function fetchAdminOverview(): Promise<AdminOverviewData> {
  return apiRequest<AdminOverviewData>('/api/admin/overview');
}

export function exportAdminDatabase(): Promise<{
  exportedAt: string;
  storageMode: string;
  snapshot: unknown;
}> {
  return apiRequest('/api/admin/export-db');
}

export async function importAdminDatabase(
  snapshot: unknown
): Promise<{
  ok: boolean;
  usersCount: number;
  storageMode: string;
  token?: string;
  investor?: InvestorProfile;
}> {
  const res = await apiRequest<{
    ok: boolean;
    usersCount: number;
    storageMode: string;
    token?: string;
    investor?: InvestorProfile;
  }>('/api/admin/import-db', {
    method: 'POST',
    body: JSON.stringify({ snapshot }),
  });
  if (res.token) {
    setAuthToken(res.token);
  }
  if (res.investor) {
    sessionRecoveredHandler?.(res.investor);
  }
  return res;
}

export function reviewAdminTransaction(
  txId: string,
  payload: { action: 'approve' | 'reject'; adminNote?: string; txHash?: string }
): Promise<{ transaction: WalletTransaction; investor: InvestorProfile }> {
  return apiRequest(`/api/admin/transactions/${encodeURIComponent(txId)}/review`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function reviewUserKyc(
  userId: string,
  payload: { action: 'approve' | 'reject'; reviewNote?: string }
): Promise<{ user: InvestorProfile }> {
  return apiRequest(`/api/admin/users/${encodeURIComponent(userId)}/kyc`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function createAdminUser(payload: {
  fullName: string;
  email: string;
  password: string;
  phone?: string;
  country?: string;
  companyName?: string;
  role: UserRole;
  department?: CorporateDepartment;
  walletBalance?: number;
  kycStatus?: KycStatus;
}): Promise<{ user: InvestorProfile }> {
  return apiRequest('/api/admin/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateAdminUser(
  userId: string,
  payload: Partial<{
    fullName: string;
    phone: string;
    companyName: string;
    country: string;
    city: string;
    investorType: InvestorClassification;
    walletBalance: number;
    heldBalance: number;
    kycStatus: KycStatus;
    role: UserRole;
    department: CorporateDepartment;
    accountStatus: AccountStatus;
    doubleYieldDays: number;
  }>
): Promise<{ user: InvestorProfile }> {
  return apiRequest(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function resetUserPasswordByTech(
  userId: string,
  payload: { newPassword: string; resolutionNote?: string }
): Promise<{ ok: boolean; user: InvestorProfile }> {
  return apiRequest(`/api/admin/users/${encodeURIComponent(userId)}/password`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function dismissPasswordResetRequest(
  requestId: string
): Promise<{ ok: boolean }> {
  return apiRequest(
    `/api/admin/password-requests/${encodeURIComponent(requestId)}/dismiss`,
    { method: 'POST' }
  );
}

export function deleteAdminUser(userId: string): Promise<{ ok: boolean }> {
  return apiRequest(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  });
}

export function updateUserRole(
  userId: string,
  payload: {
    role?: UserRole;
    department?: CorporateDepartment;
    accountStatus?: AccountStatus;
  }
): Promise<{ user: InvestorProfile }> {
  return apiRequest(`/api/admin/users/${encodeURIComponent(userId)}/role`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function updateSiteConfig(
  payload: Partial<SiteConfig>
): Promise<{ siteConfig: SiteConfig }> {
  return apiRequest('/api/admin/site-config', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function updateCryptoNetwork(payload: {
  symbol: BinanceCoinSymbol;
  networkCode: BinanceNetworkCode;
  depositAddress?: string;
  memo?: string;
  minDepositUsd?: number;
  minWithdrawUsd?: number;
  withdrawFeeUsd?: number;
}): Promise<{ cryptoCoins: BinanceCoinConfig[] }> {
  return apiRequest('/api/admin/crypto-coins', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function createAdminRobot(payload: {
  name: string;
  modelCode: string;
  category: RobotCategory;
  tagline: string;
  description: string;
  facilityHub: string;
  rentalPrice: number;
  dailyReturnRate: number;
  cycleDays: number;
  totalUnits: number;
  availableUnits: number;
  referralBonusUsd?: number;
  imageUrl?: string;
}): Promise<{ robot: RobotMachine }> {
  return apiRequest('/api/admin/robots', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateAdminRobot(
  robotId: string,
  payload: Partial<RobotMachine>
): Promise<{ robot: RobotMachine }> {
  return apiRequest(`/api/admin/robots/${encodeURIComponent(robotId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function deleteAdminRobot(robotId: string): Promise<{ ok: boolean }> {
  return apiRequest(`/api/admin/robots/${encodeURIComponent(robotId)}`, {
    method: 'DELETE',
  });
}

export function publishFleetDispatch(payload: {
  category: string;
  title: string;
  summary: string;
  imageUrl?: string;
}): Promise<{ dispatch: FleetDispatch }> {
  return apiRequest('/api/admin/dispatches', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateAdminDispatch(
  id: string,
  payload: Partial<FleetDispatch>
): Promise<{ dispatch: FleetDispatch }> {
  return apiRequest(`/api/admin/dispatches/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function deleteAdminDispatch(id: string): Promise<{ ok: boolean }> {
  return apiRequest(`/api/admin/dispatches/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function updateAdminRental(
  rentalId: string,
  payload: { yieldMultiplier?: number; status?: 'active' | 'completed'; simulatedDaysAdd?: number }
): Promise<{ rental: EnrichedMachineRental }> {
  return apiRequest(`/api/admin/rentals/${encodeURIComponent(rentalId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function deleteAdminRental(rentalId: string): Promise<{ ok: boolean }> {
  return apiRequest(`/api/admin/rentals/${encodeURIComponent(rentalId)}`, {
    method: 'DELETE',
  });
}

export function deleteAdminTransaction(txId: string): Promise<{ ok: boolean }> {
  return apiRequest(`/api/admin/transactions/${encodeURIComponent(txId)}`, {
    method: 'DELETE',
  });
}

export function sendAdminNotification(payload: {
  userId: string;
  title: string;
  message: string;
}): Promise<{ sentCount: number }> {
  return apiRequest('/api/admin/notifications', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function advanceAllRentalsCycle(): Promise<{ ok: boolean; updated: number }> {
  return apiRequest('/api/admin/rentals/advance-all', {
    method: 'POST',
  });
}

// Investor & Department Support Desk (Pictures & Text Messages Only)
export function fetchSupportTickets(): Promise<{ tickets: SupportTicket[] }> {
  return apiRequest<{ tickets: SupportTicket[] }>('/api/support/tickets');
}

export function createSupportTicket(payload: {
  subject: string;
  category: SupportTicketCategory;
  message: string;
  imageUrl?: string;
}): Promise<{ ticket: SupportTicket }> {
  return apiRequest<{ ticket: SupportTicket }>('/api/support/tickets', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function sendSupportMessage(
  ticketId: string,
  payload: { message: string; imageUrl?: string }
): Promise<{ ticket: SupportTicket }> {
  return apiRequest<{ ticket: SupportTicket }>(
    `/api/support/tickets/${encodeURIComponent(ticketId)}/messages`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export function replyAdminSupportTicket(
  ticketId: string,
  payload: { message: string; imageUrl?: string; status?: SupportTicketStatus }
): Promise<{ ticket: SupportTicket }> {
  return apiRequest<{ ticket: SupportTicket }>(
    `/api/admin/support/tickets/${encodeURIComponent(ticketId)}/reply`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export function updateAdminSupportTicketStatus(
  ticketId: string,
  payload: { status: SupportTicketStatus }
): Promise<{ ticket: SupportTicket }> {
  return apiRequest<{ ticket: SupportTicket }>(
    `/api/admin/support/tickets/${encodeURIComponent(ticketId)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

export function deleteAdminSupportTicket(ticketId: string): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>(
    `/api/admin/support/tickets/${encodeURIComponent(ticketId)}`,
    {
      method: 'DELETE',
    }
  );
}

export function formatUsd(amount: number, decimals = 2): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(amount);
}

export function formatDateTime(iso: string, locale = 'en-US'): string {
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

export function truncateAddress(address: string): string {
  if (address.length <= 16) return address;
  return `${address.slice(0, 8)}...${address.slice(-6)}`;
}
