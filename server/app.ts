import crypto from 'node:crypto';
import dotenv from 'dotenv';
import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import { validateNetworkAddress } from '../src/lib/cryptoCoins.ts';
import type {
  AccountStatus,
  AppNotification,
  BinanceCoinConfig,
  BinanceCoinSymbol,
  BinanceNetworkCode,
  CorporateDepartment,
  FleetDispatch,
  IdentityDocType,
  InvestorClassification,
  KycStatus,
  MachineRental,
  PasswordResetRequest,
  RobotCategory,
  RobotMachine,
  SupportMessage,
  SupportTicket,
  SupportTicketCategory,
  SupportTicketStatus,
  TeamMemberSummary,
  UserRole,
  WalletTransaction,
} from '../src/types.ts';
import {
  isAllowedRemoteImageUrl,
  isCloudMediaStorageEnabled,
  persistMediaReference,
} from './mediaStorage.ts';
import {
  createNotificationRecord,
  enrichRental,
  ensureDatabaseLoaded,
  flushDatabaseWrites,
  generateReferralCode,
  getFirebaseAppletConfig,
  getMinActiveFleetPrice,
  getOrCreateRuntimeSessionSecret,
  getSessionSecretSync,
  getStorageMode,
  hasMasterAdmin,
  hashPassword,
  isDoubleYieldActive,
  loadDatabase,
  normalizeLoadedState,
  refreshLocalDatabaseFromDisk,
  sanitizeInvestor,
  saveDatabase,
  syncRentalMultiplier,
  verifyPassword,
} from './store.ts';
import type { DatabaseState, StoredInvestor } from './store.ts';
import {
  deleteSupabaseSessionsByHashes,
  findSupabaseInvestorById,
  findSupabaseSessionByTokenHash,
  isSupabaseConfigured,
} from './supabaseStore.ts';

dotenv.config();
dotenv.config({ path: '.env.local', override: false });

const SESSION_COOKIE = 'nexora_session';

function getSessionSecret(): string {
  return getSessionSecretSync();
}

export function isServerlessRuntime(): boolean {
  return process.env.VERCEL === '1' || Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);
}

interface AuthenticatedRequest extends Request {
  investor?: StoredInvestor;
  authViaCookie?: boolean;
}

export interface RealtimeHooks {
  sendToUser?: (userId: string, event: Record<string, unknown>) => void;
  broadcastToStaff?: (event: Record<string, unknown>) => void;
  sendToVisibleStaff?: (
    db: DatabaseState,
    subjectUser: StoredInvestor | null,
    event: Record<string, unknown>,
    ownerOnly?: boolean
  ) => void;
  broadcastAll?: (event: Record<string, unknown>) => void;
  onUserAccessChanged?: (userId: string, role: UserRole, suspended: boolean) => void;
}

const VALID_CLASSIFICATIONS: InvestorClassification[] = [
  'Individual Investor',
  'Corporate Partner',
  'Institutional Fund',
];

const VALID_DOC_TYPES: IdentityDocType[] = [
  'National ID',
  'Passport',
  'Driver License',
];

const VALID_ROBOT_CATEGORIES: RobotCategory[] = [
  'Warehouse & Logistics',
  'Humanoid AI',
  'Precision Assembly',
  'Autonomous Inspection',
  'Service & Agri',
];

const ASSIGNABLE_ROLES: UserRole[] = ['investor', 'moderator', 'admin'];
const VALID_KYC_STATUSES: KycStatus[] = ['unverified', 'pending', 'verified', 'rejected'];
const VALID_DEPARTMENTS: CorporateDepartment[] = [
  'Executive Operations',
  'Finance Department',
  'Technical Department',
  'Compliance Department',
  'Support Department',
  'Fleet Operations',
];
const VALID_SUPPORT_CATEGORIES: SupportTicketCategory[] = [
  'Account & KYC',
  'Deposits & Withdrawals',
  'Fleet & Yield',
  'Technical Issue',
  'Referral & Team',
  'General Inquiry',
];
const VALID_SUPPORT_STATUSES: SupportTicketStatus[] = [
  'open',
  'in_progress',
  'resolved',
  'closed',
];

const OWNER_GOOGLE_EMAIL = 'rastun98@gmail.com';

const MASTER_CONTROLLER_EMAIL = (
  process.env.CORPORATE_OPS_EMAIL ||
  process.env.MASTER_ADMIN_EMAIL ||
  'novictechnologies@gmail.com'
)
  .trim()
  .toLowerCase();

function isSystemOwnerEmail(email?: string, db?: DatabaseState): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (
    (MASTER_CONTROLLER_EMAIL && normalized === MASTER_CONTROLLER_EMAIL) ||
    normalized === OWNER_GOOGLE_EMAIL
  ) {
    return true;
  }
  if (db) {
    return db.investors.some(
      (u) => u.role === 'master_admin' && u.email.trim().toLowerCase() === normalized
    );
  }
  return false;
}

interface VerifiedFirebaseToken {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  picture?: string;
}

let firebaseCertsCache: { certs: Record<string, string>; expiresAt: number } | null = null;

async function fetchFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  if (!forceRefresh && firebaseCertsCache && Date.now() < firebaseCertsCache.expiresAt) {
    return firebaseCertsCache.certs;
  }
  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!res.ok) {
    throw new Error('Unable to fetch Firebase verification certificates.');
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheHeader = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheHeader);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3_600_000;
  firebaseCertsCache = {
    certs,
    expiresAt: Date.now() + ttlMs,
  };
  return certs;
}

async function verifyFirebaseGoogleIdToken(idToken: string): Promise<VerifiedFirebaseToken> {
  const firebaseConfig = getFirebaseAppletConfig();
  const projectId =
    typeof firebaseConfig?.projectId === 'string' ? firebaseConfig.projectId.trim() : '';
  if (!projectId) {
    throw new Error('Firebase project configuration is missing.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid Firebase authentication token.');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  let header: { alg?: string; kid?: string };
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf-8')) as {
      alg?: string;
      kid?: string;
    };
  } catch {
    throw new Error('Invalid Firebase authentication token.');
  }
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token signing algorithm.');
  }

  let certs = await fetchFirebasePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await fetchFirebasePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error('Unrecognized Firebase signing key.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const sigValid = verifier.verify(certPem, Buffer.from(signatureB64, 'base64url'));
  if (!sigValid) {
    throw new Error('Invalid Firebase token signature.');
  }

  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8'));
  } catch {
    throw new Error('Invalid Firebase authentication token.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.aud !== projectId ||
    payload.iss !== `https://securetoken.google.com/${projectId}` ||
    !payload.sub ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec - 30 ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300 ||
    !payload.email ||
    payload.email_verified !== true
  ) {
    throw new Error('Firebase token claims validation failed.');
  }

  return {
    uid: payload.sub,
    email: payload.email.trim().toLowerCase(),
    emailVerified: true,
    name: typeof payload.name === 'string' ? payload.name.trim() : undefined,
    picture: typeof payload.picture === 'string' ? payload.picture.trim() : undefined,
  };
}

function isSystemOwner(investor?: Pick<StoredInvestor, 'role' | 'email'> | null): boolean {
  if (!investor) return false;
  return investor.role === 'master_admin' || isSystemOwnerEmail(investor.email);
}

function roleRank(role?: UserRole): number {
  if (role === 'master_admin') return 4;
  if (role === 'admin') return 3;
  if (role === 'moderator') return 2;
  return 1;
}

function canViewerSeeUser(
  viewer?: StoredInvestor | null,
  target?: StoredInvestor | null
): boolean {
  if (!viewer || !target) return false;
  if (isSystemOwner(viewer)) return true;
  if (isSystemOwner(target)) return false;
  return roleRank(viewer.role) > roleRank(target.role);
}

function visibleUsersForViewer(
  db: DatabaseState,
  viewer: StoredInvestor
): StoredInvestor[] {
  return db.investors.filter((u) => canViewerSeeUser(viewer, u));
}

function departmentForRole(role: UserRole): CorporateDepartment | undefined {
  if (role === 'master_admin') return 'Executive Operations';
  if (role === 'admin') return 'Finance Department';
  if (role === 'moderator') return 'Compliance Department';
  return undefined;
}

function validateSupportPicture(value: unknown): {
  valid: boolean;
  imageUrl?: string;
  error?: string;
} {
  if (value === undefined || value === null || value === '') {
    return { valid: true, imageUrl: undefined };
  }
  if (typeof value !== 'string') {
    return {
      valid: false,
      error: 'Support attachments only accept PNG, JPG, or WebP pictures.',
    };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { valid: true, imageUrl: undefined };
  }
  if (/^data:(audio|video)\//i.test(trimmed)) {
    return {
      valid: false,
      error:
        'Audio and video attachments are disabled in Support Desk. Send text messages and PNG/JPG/WebP pictures only.',
    };
  }
  if (
    /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed) &&
    trimmed.length <= 3_500_000
  ) {
    return { valid: true, imageUrl: trimmed };
  }
  if (isAllowedRemoteImageUrl(trimmed)) {
    return { valid: true, imageUrl: trimmed };
  }
  return {
    valid: false,
    error: 'Only PNG, JPG, or WebP picture attachments under 2.5 MB (compressed) are accepted.',
  };
}

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_RENEW_THRESHOLD_MS = 25 * 24 * 60 * 60 * 1000;

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function signSessionToken(investorId: string, issuedAtMs?: number): string {
  const now = issuedAtMs ?? Date.now();
  const payload = Buffer.from(
    JSON.stringify({
      sub: investorId,
      jti: crypto.randomBytes(12).toString('hex'),
      iat: now,
      exp: now + SESSION_TTL_MS,
    })
  ).toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${signature}`;
}

function issueSessionToken(db: DatabaseState, investorId: string): string {
  const minIat = (db.userSessionInvalidBefore?.[investorId] ?? 0) + 1;
  const now = Math.max(Date.now(), minIat);
  const token = signSessionToken(investorId, now);
  const expiresAt = now + SESSION_TTL_MS;
  const activeSessions = (db.sessions ?? []).filter((s) => s.expiresAt > now);
  const userSessions = activeSessions.filter((s) => s.investorId === investorId);
  const otherSessions = activeSessions.filter((s) => s.investorId !== investorId);
  const trimmedUserSessions = userSessions.slice(-19);
  trimmedUserSessions.push({
    id: `ses_${crypto.randomUUID().slice(0, 10)}`,
    tokenHash: hashSessionToken(token),
    investorId,
    createdAt: new Date(now).toISOString(),
    expiresAt,
  });
  db.sessions = [...otherSessions, ...trimmedUserSessions];
  saveDatabase(db);
  return token;
}

function isTokenHashRevoked(db: DatabaseState, tokenHash: string, now = Date.now()): boolean {
  return Boolean(db.revokedTokens?.some((r) => r.hash === tokenHash && r.exp > now));
}

function revokeSessionByToken(db: DatabaseState, token: string): boolean {
  if (!token) return false;
  const now = Date.now();
  const targetHash = hashSessionToken(token);
  const meta = verifySessionTokenWithMeta(token);
  const exp = meta?.exp ?? now + SESSION_TTL_MS;

  const nextRevoked = (db.revokedTokens ?? []).filter(
    (r) => r.exp > now && r.hash !== targetHash
  );
  nextRevoked.push({ hash: targetHash, exp });
  db.revokedTokens = nextRevoked;

  if (isSupabaseConfigured()) {
    void deleteSupabaseSessionsByHashes([targetHash]);
  }
  const prevLen = db.sessions?.length ?? 0;
  if (db.sessions?.length) {
    db.sessions = db.sessions.filter((s) => s.tokenHash !== targetHash);
  }
  saveDatabase(db);
  return (db.sessions?.length ?? 0) !== prevLen || true;
}

function revokeUserSessions(db: DatabaseState, investorId: string, keepToken?: string): void {
  const now = Date.now();
  db.userSessionInvalidBefore = db.userSessionInvalidBefore ?? {};
  const keepHash = keepToken ? hashSessionToken(keepToken) : null;
  if (keepToken) {
    const keepMeta = verifySessionTokenWithMeta(keepToken);
    db.userSessionInvalidBefore[investorId] = Math.max(
      db.userSessionInvalidBefore[investorId] ?? 0,
      (keepMeta?.iat ?? now) - 1
    );
  } else {
    db.userSessionInvalidBefore[investorId] = now;
  }

  if (!db.sessions?.length) return;
  const removedHashes = db.sessions
    .filter((s) => s.investorId === investorId && (keepHash === null || s.tokenHash !== keepHash))
    .map((s) => s.tokenHash);
  if (removedHashes.length > 0 && isSupabaseConfigured()) {
    void deleteSupabaseSessionsByHashes(removedHashes);
  }
  db.sessions = db.sessions.filter(
    (s) => s.investorId !== investorId || (keepHash !== null && s.tokenHash === keepHash)
  );
}

export function verifySessionTokenWithMeta(
  token: string
): { investorId: string; iat: number; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  const expected = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      sub?: string;
      iat?: number;
      exp?: number;
    };
    if (!parsed.sub || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
      return null;
    }
    const iat = typeof parsed.iat === 'number' && Number.isFinite(parsed.iat) ? parsed.iat : 0;
    return { investorId: parsed.sub, iat, exp: parsed.exp };
  } catch {
    return null;
  }
}

function verifySessionAgainstDb(
  db: DatabaseState,
  token: string
): { investorId: string; exp: number } | null {
  if (!token) return null;
  const now = Date.now();
  const tokenHash = hashSessionToken(token);
  if (isTokenHashRevoked(db, tokenHash, now)) {
    return null;
  }

  const meta = verifySessionTokenWithMeta(token);
  const stored = db.sessions?.find((s) => s.tokenHash === tokenHash);
  if (stored) {
    if (stored.expiresAt <= now) {
      return null;
    }
    const invalidBefore = db.userSessionInvalidBefore?.[stored.investorId] ?? 0;
    if (meta && meta.iat <= invalidBefore) {
      return null;
    }
    return { investorId: stored.investorId, exp: stored.expiresAt };
  }

  // Stateless HMAC fallback for multi-instance / restart / parallel-write resilience
  if (!meta) {
    return null;
  }
  const invalidBefore = db.userSessionInvalidBefore?.[meta.investorId] ?? 0;
  if (meta.iat <= invalidBefore) {
    return null;
  }
  const investorExists = db.investors.some((inv) => inv.id === meta.investorId);
  if (!investorExists) {
    return null;
  }
  return { investorId: meta.investorId, exp: meta.exp };
}

export function verifySessionToken(token: string): string | null {
  const db = isSupabaseConfigured() ? loadDatabase() : refreshLocalDatabaseFromDisk();
  return verifySessionAgainstDb(db, token)?.investorId ?? null;
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k) {
      out[k] = decodeURIComponent(rest.join('='));
    }
  }
  return out;
}

function extractToken(req: Request): { token: string | null; viaCookie: boolean } {
  const customToken = req.headers['x-nexora-token'];
  if (typeof customToken === 'string' && customToken.trim()) {
    return { token: customToken.trim(), viaCookie: false };
  }
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) {
      return { token: bearer, viaCookie: false };
    }
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE]) {
    return { token: cookies[SESSION_COOKIE], viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const isHttps = req.secure || proto === 'https';
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  if (isHttps) {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`
    );
  } else {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax`
    );
  }
}

function clearSessionCookie(req: Request, res: Response): void {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const isHttps = req.secure || proto === 'https';
  if (isHttps) {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
    );
  } else {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`
    );
  }
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function validateSafeImageRef(value: unknown, maxBytes = 3_500_000): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (/^\/(src\/assets\/images|assets\/aistudio|fleet-units)\/[a-zA-Z0-9_.-]+\.(jpg|jpeg|png|webp)$/i.test(trimmed)) {
    return trimmed;
  }
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    if (trimmed.length <= maxBytes) {
      return trimmed;
    }
  }
  if (isAllowedRemoteImageUrl(trimmed)) {
    return trimmed;
  }
  return undefined;
}

function getCoinNetworkFromDb(
  db: DatabaseState,
  coinSymbol: BinanceCoinSymbol,
  networkCode: BinanceNetworkCode
) {
  const coin = db.cryptoCoins.find((c) => c.symbol === coinSymbol);
  return coin?.networks.find((n) => n.networkCode === networkCode);
}

function syncEnvMasterAdmin(): void {
  const envEmail = (process.env.CORPORATE_OPS_EMAIL || process.env.MASTER_ADMIN_EMAIL)
    ?.trim()
    .toLowerCase();
  const envPassword =
    process.env.CORPORATE_OPS_PASSWORD || process.env.MASTER_ADMIN_PASSWORD;
  if (!envEmail || !envPassword) return;

  const db = loadDatabase();
  const existing = db.investors.find((inv) => inv.email === envEmail);
  if (existing) {
    const alreadySynced =
      existing.role === 'master_admin' &&
      existing.accountStatus === 'active' &&
      existing.kycStatus === 'verified' &&
      verifyPassword(envPassword, existing.passwordHash, existing.passwordSalt);
    if (alreadySynced) return;

    const { hash, salt } = hashPassword(envPassword);
    existing.role = 'master_admin';
    existing.department = existing.department || 'Executive Operations';
    existing.accountStatus = 'active';
    existing.kycStatus = 'verified';
    existing.passwordHash = hash;
    existing.passwordSalt = salt;
    saveDatabase(db);
  } else {
    const { hash, salt } = hashPassword(envPassword);
    const usedCodes = new Set(db.investors.map((i) => i.referralCode));
    db.investors.unshift({
      id: `inv_ops_${crypto.randomUUID().slice(0, 8)}`,
      role: 'master_admin',
      department: 'Executive Operations',
      accountStatus: 'active',
      fullName: 'Corporate Operations Director',
      email: envEmail,
      phone: '',
      companyName: 'Nexora AI Corporate Operations',
      country: 'Global',
      investorType: 'Institutional Fund',
      kycStatus: 'verified',
      walletBalance: 0,
      heldBalance: 0,
      totalDeposited: 0,
      totalWithdrawn: 0,
      totalYieldCollected: 0,
      referralCode: generateReferralCode('Nexora Ops', usedCodes),
      referralBonusEarned: 0,
      hasApprovedDeposit: false,
      createdAt: new Date().toISOString(),
      passwordHash: hash,
      passwordSalt: salt,
    });
    saveDatabase(db);
  }
}

async function resolveAuthenticatedSession(token: string): Promise<{
  db: DatabaseState;
  verifiedToken: { investorId: string; exp: number } | null;
  found?: StoredInvestor;
}> {
  let db = loadDatabase();
  let verifiedToken = verifySessionAgainstDb(db, token);
  let found = verifiedToken
    ? db.investors.find((inv) => inv.id === verifiedToken!.investorId)
    : undefined;

  if (verifiedToken && found) {
    return { db, verifiedToken, found };
  }

  // Cache miss: refresh from Supabase or local disk in case another instance/worker wrote the session or investor
  if (isSupabaseConfigured()) {
    const tokenHash = hashSessionToken(token);
    const meta = verifySessionTokenWithMeta(token);
    const remoteSession = await findSupabaseSessionByTokenHash(tokenHash);
    if ((remoteSession && remoteSession.expiresAt > Date.now()) || meta) {
      db = await ensureDatabaseLoaded({ forceRefresh: true });
      verifiedToken = verifySessionAgainstDb(db, token);
      if (
        !verifiedToken &&
        remoteSession &&
        remoteSession.expiresAt > Date.now() &&
        !isTokenHashRevoked(db, tokenHash)
      ) {
        db.sessions = [...(db.sessions ?? []), remoteSession];
        verifiedToken = { investorId: remoteSession.investorId, exp: remoteSession.expiresAt };
      }
      found = verifiedToken
        ? db.investors.find((inv) => inv.id === verifiedToken!.investorId)
        : undefined;
      if (!found && verifiedToken) {
        const remoteInvestor = await findSupabaseInvestorById(verifiedToken.investorId);
        if (remoteInvestor) {
          db.investors.push(remoteInvestor);
          found = remoteInvestor;
        }
      }
      return { db, verifiedToken, found };
    }
    // Fallback if Supabase tables aren't initialized yet and session was written to local disk
    db = refreshLocalDatabaseFromDisk(true);
    verifiedToken = verifySessionAgainstDb(db, token);
    found = verifiedToken
      ? db.investors.find((inv) => inv.id === verifiedToken!.investorId)
      : undefined;
    return { db, verifiedToken, found };
  }

  db = refreshLocalDatabaseFromDisk(true);
  verifiedToken = verifySessionAgainstDb(db, token);
  found = verifiedToken
    ? db.investors.find((inv) => inv.id === verifiedToken!.investorId)
    : undefined;
  return { db, verifiedToken, found };
}

async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { token, viaCookie } = extractToken(req);

    if (
      viaCookie &&
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      req.method !== 'OPTIONS'
    ) {
      const hasCustomHeader = req.headers['x-requested-with'] === 'XMLHttpRequest';
      const origin = req.headers.origin;
      const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
      const originMatches =
        typeof origin === 'string' &&
        host &&
        (origin.endsWith(`://${host}`) || origin.includes(host.split(':')[0]));
      if (!hasCustomHeader && !originMatches) {
        res.status(403).json({ error: 'Request verification header missing.' });
        return;
      }
    }

    if (!token) {
      if (viaCookie) {
        clearSessionCookie(req, res);
      }
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }

    const { db, verifiedToken, found } = await resolveAuthenticatedSession(token);

    if (!found) {
      if (viaCookie) {
        clearSessionCookie(req, res);
      }
      const errMsg = !verifiedToken
        ? 'Session expired. Please sign in again.'
        : 'Account not found.';
      res.status(401).json({ error: errMsg });
      return;
    }

    if (found.accountStatus === 'suspended') {
      revokeUserSessions(db, found.id);
      saveDatabase(db);
      if (viaCookie) {
        clearSessionCookie(req, res);
      }
      res.status(403).json({
        error: 'This account has been suspended by Nexora Compliance & Technical Support.',
      });
      return;
    }

    if (verifiedToken && verifiedToken.exp - Date.now() < SESSION_RENEW_THRESHOLD_MS) {
      const renewedToken = issueSessionToken(db, found.id);
      setSessionCookie(req, res, renewedToken);
      res.setHeader('X-Refreshed-Token', renewedToken);
    }

    req.investor = found;
    req.authViaCookie = viaCookie;
    next();
  } catch (err) {
    next(err);
  }
}

function requireStaff(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const role = req.investor?.role;
  if (role !== 'master_admin' && role !== 'admin' && role !== 'moderator') {
    res.status(403).json({ error: 'Corporate department authorization required.' });
    return;
  }
  next();
}

function requireMasterAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (req.investor?.role !== 'master_admin') {
    res.status(403).json({
      error: 'Requires Executive or Technical Department authorization.',
    });
    return;
  }
  next();
}

function buildReferralSummary(db: DatabaseState, investor: StoredInvestor) {
  const team = db.investors.filter(
    (u) => u.referredByUserId === investor.id && !isSystemOwner(u)
  );
  const teamMembers: TeamMemberSummary[] = team.map((member) => {
    const memberRentals = db.rentals.filter((r) => r.investorId === member.id);
    const activeCount = memberRentals
      .filter((r) => r.status === 'active')
      .reduce((s, r) => s + r.quantity, 0);
    const rentedValueUsd = Number(
      memberRentals.reduce((s, r) => s + r.totalCost, 0).toFixed(2)
    );
    const rewardGeneratedUsd = Number(
      ((member.totalDeposited * db.siteConfig.referralRewardRatePct) / 100).toFixed(2)
    );
    return {
      id: member.id,
      fullName: member.fullName,
      email: member.email,
      avatarUrl: member.avatarUrl,
      joinedAt: member.createdAt,
      kycStatus: member.kycStatus,
      hasDeposited: Boolean(member.hasApprovedDeposit || member.totalDeposited > 0),
      totalDeposited: Number(member.totalDeposited.toFixed(2)),
      activeRentalsCount: activeCount,
      rentedValueUsd,
      rewardGeneratedUsd,
    };
  });

  return {
    referralCode: investor.referralCode,
    rewardRatePct: db.siteConfig.referralRewardRatePct,
    doubleYieldDaysPerInvite: db.siteConfig.referralDoubleYieldDays,
    doubleYieldActive: isDoubleYieldActive(investor),
    doubleYieldActiveUntil: investor.doubleYieldActiveUntil,
    totalTeamMembers: teamMembers.length,
    qualifyingDepositors: teamMembers.filter((m) => m.hasDeposited).length,
    totalReferralEarned: Number((investor.referralBonusEarned ?? 0).toFixed(2)),
    teamMembers,
  };
}

let runtimeInitPromise: Promise<void> | null = null;
let runtimeSecretLoaded = false;

export async function initializeAppRuntime(): Promise<void> {
  if (runtimeInitPromise) {
    return runtimeInitPromise;
  }
  runtimeInitPromise = (async () => {
    await ensureDatabaseLoaded();
    if (!runtimeSecretLoaded) {
      const secret = await getOrCreateRuntimeSessionSecret();
      if (
        !isSupabaseConfigured() ||
        Boolean((process.env.SESSION_SECRET || '').trim()) ||
        Boolean(secret)
      ) {
        runtimeSecretLoaded = true;
      }
    }
    syncEnvMasterAdmin();
    await flushDatabaseWrites().catch((err) => {
      console.error('Initial database flush warning:', err);
    });
  })().finally(() => {
    runtimeInitPromise = null;
  });
  return runtimeInitPromise;
}

export function createNexoraApp(realtime?: RealtimeHooks): Express {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '4500kb' }));

  const wrapAsyncHandler = (fn: unknown): unknown => {
    if (typeof fn !== 'function' || fn.length >= 4) return fn;
    return (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = (fn as (r: Request, s: Response, n: NextFunction) => unknown)(req, res, next);
        if (result && typeof (result as Promise<unknown>).catch === 'function') {
          (result as Promise<unknown>).catch(next);
        }
      } catch (err) {
        next(err);
      }
    };
  };

  for (const method of ['get', 'post', 'patch', 'delete'] as const) {
    const orig = app[method].bind(app) as (...args: unknown[]) => Express;
    (app as unknown as Record<string, (...args: unknown[]) => Express>)[method] = (
      pathOrSetting: unknown,
      ...handlers: unknown[]
    ) => {
      if (handlers.length === 0) {
        return orig(pathOrSetting);
      }
      return orig(pathOrSetting, ...handlers.map(wrapAsyncHandler));
    };
  }

  app.use('/api', async (req: Request, res: Response, next: NextFunction) => {
    try {
      await initializeAppRuntime();
      if (isSupabaseConfigured() && req.path !== '/health') {
        await ensureDatabaseLoaded({ maxAgeMs: 2500 });
      }
      next();
    } catch (err) {
      console.error('Database initialization failed:', err);
      res.status(500).json({ error: 'Database connection is unavailable.' });
    }
  });

  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      flushDatabaseWrites()
        .then(() => {
          if (!res.headersSent) {
            origJson(body);
          }
        })
        .catch((err) => {
          console.error('Database flush error:', err);
          if (!res.headersSent) {
            res.status(500);
            origJson({ error: 'Failed to persist changes.' });
          }
        });
      return res;
    }) as typeof res.json;
    next();
  });

  function sendToUser(userId: string, event: Record<string, unknown>): void {
    realtime?.sendToUser?.(userId, event);
  }

  function notifyUser(
    db: DatabaseState,
    params: {
      userId: string;
      title: string;
      message: string;
      category: AppNotification['category'];
      actionScreen?: AppNotification['actionScreen'];
    }
  ): AppNotification {
    const notif = createNotificationRecord(db, params);
    sendToUser(params.userId, {
      type: 'notification:new',
      appNotification: notif,
      notification: params.title,
    });
    return notif;
  }

  function broadcastToStaff(event: Record<string, unknown>): void {
    realtime?.broadcastToStaff?.(event);
  }

  function sendToVisibleStaff(
    db: DatabaseState,
    subjectUser: StoredInvestor | null,
    event: Record<string, unknown>,
    ownerOnly = false
  ): void {
    realtime?.sendToVisibleStaff?.(db, subjectUser, event, ownerOnly);
  }

  function broadcastAll(event: Record<string, unknown>): void {
    realtime?.broadcastAll?.(event);
  }

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      storageMode: getStorageMode(),
      realtimeMode: isServerlessRuntime() ? 'polling' : 'ws',
      cloudMedia: isCloudMediaStorageEnabled(),
    });
  });

  app.post('/api/uploads/image', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const folder = typeof body.folder === 'string' ? body.folder : 'uploads';
    const raw = validateSafeImageRef(body.imageDataUrl);
    if (!raw) {
      res.status(400).json({ error: 'Provide a valid PNG, JPG, or WebP image.' });
      return;
    }
    const imageUrl = await persistMediaReference(raw, folder);
    res.status(201).json({ imageUrl });
  });

  async function getReadDatabase(): Promise<DatabaseState> {
    if (isSupabaseConfigured()) {
      return ensureDatabaseLoaded({ maxAgeMs: 2500 });
    }
    return refreshLocalDatabaseFromDisk();
  }

  app.get('/api/overview', async (_req: Request, res: Response) => {
    const db = await getReadDatabase();
    const totalUnits = db.robots.reduce((sum, r) => sum + r.totalUnits, 0);
    const availableUnits = db.robots.reduce((sum, r) => sum + r.availableUnits, 0);
    const minRate = db.robots.length ? Math.min(...db.robots.map((r) => r.dailyReturnRate)) : 0;
    const maxRate = db.robots.length ? Math.max(...db.robots.map((r) => r.dailyReturnRate)) : 0;
    const minDepositUsd = getMinActiveFleetPrice(db);
    const openRobots = db.robots.filter((r) => r.availableUnits > 0);
    const featuredRobots = (openRobots.length > 0 ? openRobots : db.robots).slice(0, 12);

    res.json({
      corporateInitialized: hasMasterAdmin(db),
      masterAdminClaimed: hasMasterAdmin(db),
      realtimeMode: isServerlessRuntime() ? 'polling' : 'ws',
      storageMode: getStorageMode(),
      siteConfig: db.siteConfig,
      stats: {
        totalFleetUnits: totalUnits,
        availableFleetUnits: availableUnits,
        minDepositUsd,
        activeHubs: db.siteConfig.activeHubsCount,
        dailyRateRange: `${minRate.toFixed(2)}%–${maxRate.toFixed(2)}%`,
        supportedCoins: db.cryptoCoins.length,
        verifiedInvestors: db.investors.filter(
          (i) => !isSystemOwner(i) && i.kycStatus === 'verified'
        ).length,
      },
      featuredRobots,
      dispatches: db.dispatches,
      cryptoCoins: db.cryptoCoins,
    });
  });

  // First-run Corporate Operations portal setup (locks once initialized or set via env)
  const handleCorporateSetup = async (req: Request, res: Response) => {
    const db = loadDatabase();
    if (hasMasterAdmin(db)) {
      res.status(403).json({ error: 'Corporate Operations portal is already initialized.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const country = typeof body.country === 'string' ? body.country.trim() : '';
    const avatarUrl = await persistMediaReference(validateSafeImageRef(body.avatarUrl), 'avatars');

    if (fullName.length < 2 || fullName.length > 100) {
      res.status(400).json({ error: 'Enter a valid full name for Operations Director.' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Enter a valid corporate email address.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Corporate access password must be at least 8 characters.' });
      return;
    }
    if (db.investors.some((inv) => inv.email === email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const usedCodes = new Set(db.investors.map((i) => i.referralCode));
    const { hash, salt } = hashPassword(password);
    const opsDirector: StoredInvestor = {
      id: `inv_ops_${crypto.randomUUID().slice(0, 8)}`,
      role: 'master_admin',
      department: 'Executive Operations',
      accountStatus: 'active',
      fullName,
      email,
      phone: phone || '',
      companyName: 'Nexora AI Corporate Operations',
      country: country || 'Global',
      avatarUrl,
      investorType: 'Institutional Fund',
      kycStatus: 'verified',
      walletBalance: 0,
      heldBalance: 0,
      totalDeposited: 0,
      totalWithdrawn: 0,
      totalYieldCollected: 0,
      referralCode: generateReferralCode(fullName, usedCodes),
      referralBonusEarned: 0,
      hasApprovedDeposit: false,
      createdAt: new Date().toISOString(),
      passwordHash: hash,
      passwordSalt: salt,
    };

    db.investors.unshift(opsDirector);
    createNotificationRecord(db, {
      userId: opsDirector.id,
      title: 'Corporate Operations Portal Activated',
      message:
        'Finance, Compliance, Technical, and Fleet Operations modules are active across the platform.',
      category: 'admin',
      actionScreen: 'admin',
    });
    const token = issueSessionToken(db, opsDirector.id);
    setSessionCookie(req, res, token);
    res.status(201).json({
      token,
      investor: sanitizeInvestor(opsDirector),
    });
  };

  app.post('/api/auth/corporate-setup', handleCorporateSetup);
  app.post('/api/auth/claim-master-admin', handleCorporateSetup);

  app.get('/api/referrals/validate', async (req: Request, res: Response) => {
    const rawCode = typeof req.query.code === 'string' ? req.query.code.trim().toUpperCase() : '';
    if (!rawCode) {
      res.json({ valid: false, code: '' });
      return;
    }
    let db = loadDatabase();
    let referrer = db.investors.find(
      (inv) =>
        inv.referralCode.toUpperCase() === rawCode &&
        inv.accountStatus !== 'suspended'
    );
    if (!referrer && isSupabaseConfigured()) {
      db = await ensureDatabaseLoaded({ forceRefresh: true });
      referrer = db.investors.find(
        (inv) =>
          inv.referralCode.toUpperCase() === rawCode &&
          inv.accountStatus !== 'suspended'
      );
    }
    if (!referrer) {
      res.json({ valid: false, code: rawCode });
      return;
    }
    res.json({
      valid: true,
      code: referrer.referralCode,
      referrerLabel: isSystemOwner(referrer) ? 'Nexora Partner Program' : referrer.fullName,
      rewardRatePct: db.siteConfig.referralRewardRatePct,
      doubleYieldDays: db.siteConfig.referralDoubleYieldDays,
    });
  });

  app.post('/api/auth/register', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const companyName = typeof body.companyName === 'string' ? body.companyName.trim() : '';
    const country = typeof body.country === 'string' ? body.country.trim() : '';
    const city = typeof body.city === 'string' ? body.city.trim() : '';
    const avatarUrl = await persistMediaReference(validateSafeImageRef(body.avatarUrl), 'avatars');
    const referralCodeInput =
      typeof body.referralCode === 'string' ? body.referralCode.trim().toUpperCase() : '';
    const investorTypeRaw =
      typeof body.investorType === 'string' ? body.investorType.trim() : 'Individual Investor';

    if (fullName.length < 2 || fullName.length > 100) {
      res.status(400).json({ error: 'Full name must be between 2 and 100 characters.' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      return;
    }
    if (phone.length < 5 || phone.length > 32) {
      res.status(400).json({ error: 'Please provide a valid phone number.' });
      return;
    }
    if (country.length < 2 || country.length > 64) {
      res.status(400).json({ error: 'Please specify your country or jurisdiction.' });
      return;
    }

    const investorType: InvestorClassification = VALID_CLASSIFICATIONS.includes(
      investorTypeRaw as InvestorClassification
    )
      ? (investorTypeRaw as InvestorClassification)
      : 'Individual Investor';

    const db = isSupabaseConfigured()
      ? await ensureDatabaseLoaded({ forceRefresh: true })
      : loadDatabase();
    if (db.investors.some((inv) => inv.email === email)) {
      res.status(409).json({ error: 'An investor account with this email already exists.' });
      return;
    }

    let referrer: StoredInvestor | undefined;
    if (referralCodeInput) {
      referrer = db.investors.find(
        (inv) => inv.referralCode.toUpperCase() === referralCodeInput
      );
      if (!referrer) {
        res.status(400).json({ error: 'The referral invite code entered was not found.' });
        return;
      }
    }

    const usedCodes = new Set(db.investors.map((i) => i.referralCode));
    const { hash, salt } = hashPassword(password);
    const newInvestor: StoredInvestor = {
      id: `inv_${crypto.randomUUID().slice(0, 12)}`,
      role: 'investor',
      accountStatus: 'active',
      fullName,
      email,
      phone,
      companyName: companyName || 'Personal Portfolio',
      country,
      city: city || undefined,
      avatarUrl,
      investorType,
      kycStatus: 'unverified',
      walletBalance: 0,
      heldBalance: 0,
      totalDeposited: 0,
      totalWithdrawn: 0,
      totalYieldCollected: 0,
      referralCode: generateReferralCode(fullName, usedCodes),
      referredByUserId: referrer?.id,
      referredByCode: referrer?.referralCode,
      referredByName: referrer
        ? isSystemOwner(referrer)
          ? 'Nexora Partner Program'
          : referrer.fullName
        : undefined,
      referralBonusEarned: 0,
      hasApprovedDeposit: false,
      createdAt: new Date().toISOString(),
      passwordHash: hash,
      passwordSalt: salt,
    };

    db.investors.push(newInvestor);

    createNotificationRecord(db, {
      userId: newInvestor.id,
      title: `Welcome to ${db.siteConfig.brandName}`,
      message:
        'Complete your photo & ID verification, make a crypto deposit, and invite partners with your referral code to earn 2x daily yields.',
      category: 'system',
      actionScreen: 'verification',
    });

    if (referrer) {
      notifyUser(db, {
        userId: referrer.id,
        title: 'New Team Member Joined',
        message: `${fullName} registered using your invite code (${referrer.referralCode}). When their first deposit is approved, you earn ${db.siteConfig.referralRewardRatePct}% + 2x daily yields!`,
        category: 'referral',
        actionScreen: 'referrals',
      });
    }

    const token = issueSessionToken(db, newInvestor.id);
    sendToVisibleStaff(db, newInvestor, { type: 'admin:queue_updated' });

    setSessionCookie(req, res, token);
    res.status(201).json({
      token,
      investor: sanitizeInvestor(newInvestor),
    });
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!isValidEmail(email) || !password) {
      res.status(400).json({ error: 'Enter both your email address and password.' });
      return;
    }

    syncEnvMasterAdmin();
    let db = loadDatabase();
    let investor = db.investors.find((inv) => inv.email === email);
    if (!investor) {
      db = isSupabaseConfigured()
        ? await ensureDatabaseLoaded({ forceRefresh: true })
        : refreshLocalDatabaseFromDisk(true);
      syncEnvMasterAdmin();
      investor = db.investors.find((inv) => inv.email === email);
    }
    if (!investor) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (!verifyPassword(password, investor.passwordHash, investor.passwordSalt)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (investor.accountStatus === 'suspended') {
      res.status(403).json({
        error: 'This account is suspended. Contact Nexora Compliance or Technical Support.',
      });
      return;
    }

    const token = issueSessionToken(db, investor.id);
    setSessionCookie(req, res, token);
    res.json({
      token,
      investor: sanitizeInvestor(investor),
    });
  });

  app.post(
    '/api/auth/link-firebase',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as Record<string, unknown>;
      const idToken = typeof body.idToken === 'string' ? body.idToken.trim() : '';
      if (!idToken) {
        res.status(400).json({ error: 'Missing Firebase token.' });
        return;
      }
      let verified: VerifiedFirebaseToken;
      try {
        verified = await verifyFirebaseGoogleIdToken(idToken);
      } catch (err) {
        res.status(401).json({
          error: err instanceof Error ? err.message : 'Firebase token verification failed.',
        });
        return;
      }

      const db = loadDatabase();
      const target = db.investors.find((inv) => inv.id === req.investor!.id);
      if (!target) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }

      const canLink =
        target.email.trim().toLowerCase() === verified.email ||
        (target.role === 'master_admin' && verified.email === OWNER_GOOGLE_EMAIL);
      if (!canLink) {
        res.status(403).json({
          error: 'Google account email does not match this account.',
        });
        return;
      }

      target.firebaseUid = verified.uid;
      saveDatabase(db);
      res.json({ investor: sanitizeInvestor(target) });
    }
  );

  // Public password recovery request -> queued for Nexora Technical Department
  app.post('/api/auth/password-reset-request', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 280) : '';

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }

    const db = loadDatabase();
    const matched = db.investors.find((inv) => inv.email === email);
    if (matched) {
      const existingPending = db.passwordResetRequests.find(
        (r) =>
          r.status === 'pending' &&
          (r.investorId === matched.id || r.email.toLowerCase() === email)
      );
      if (!existingPending) {
        const ticket: PasswordResetRequest = {
          id: `pwr_${crypto.randomUUID().slice(0, 10)}`,
          email,
          investorId: matched.id,
          investorName: matched.fullName,
          note: note || undefined,
          status: 'pending',
          createdAt: new Date().toISOString(),
        };
        db.passwordResetRequests.unshift(ticket);
        if (db.passwordResetRequests.length > 200) {
          db.passwordResetRequests = db.passwordResetRequests.slice(0, 200);
        }
      } else if (note) {
        existingPending.note = note;
      }

      notifyUser(db, {
        userId: matched.id,
        title: 'Password Recovery Logged — Technical Dept',
        message:
          'Your password recovery request was logged with the Nexora Technical Department for verification and reset.',
        category: 'system',
        actionScreen: 'account',
      });

      saveDatabase(db);
      const isOwnerTicket = isSystemOwner(matched) || isSystemOwnerEmail(email, db);
      sendToVisibleStaff(
        db,
        matched,
        {
          type: 'admin:queue_updated',
          notification: `Technical Dept: New password reset ticket for ${email}`,
        },
        isOwnerTicket
      );
    }

    res.status(201).json({
      ok: true,
      message:
        'If an account matches this email, the Nexora Technical Department has logged your password recovery request.',
    });
  });

  // Authenticated user password change (managed by Technical Department policies)
  app.post(
    '/api/auth/change-password',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as Record<string, unknown>;
      const currentPassword =
        typeof body.currentPassword === 'string' ? body.currentPassword : '';
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

      const db = loadDatabase();
      const target = db.investors.find((inv) => inv.id === req.investor!.id);
      if (!target) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }

      if (!verifyPassword(currentPassword, target.passwordHash, target.passwordSalt)) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }

      const minLen = target.role === 'master_admin' ? 8 : 6;
      if (newPassword.length < minLen || newPassword.length > 128) {
        res.status(400).json({
          error: `New password must be between ${minLen} and 128 characters.`,
        });
        return;
      }

      const { hash, salt } = hashPassword(newPassword);
      target.passwordHash = hash;
      target.passwordSalt = salt;

      for (const reqItem of db.passwordResetRequests) {
        if (
          reqItem.status === 'pending' &&
          (reqItem.investorId === target.id || reqItem.email === target.email)
        ) {
          reqItem.status = 'resolved';
          reqItem.resolvedByDepartment = 'Nexora Technical Department (Self-Service)';
          reqItem.resolvedAt = new Date().toISOString();
        }
      }

      revokeUserSessions(db, target.id);

      notifyUser(db, {
        userId: target.id,
        title: 'Password Updated · Technical Department',
        message:
          'Your account credentials were updated and confirmed by the Nexora Technical Department.',
        category: 'system',
        actionScreen: 'account',
      });
      const freshToken = issueSessionToken(db, target.id);
      setSessionCookie(req, res, freshToken);
      res.setHeader('X-Refreshed-Token', freshToken);

      res.json({ ok: true, token: freshToken });
    }
  );

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const { token } = extractToken(req);
    if (token) {
      const db = loadDatabase();
      revokeSessionByToken(db, token);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const refreshedHeader = res.getHeader('X-Refreshed-Token');
    const refreshedToken =
      typeof refreshedHeader === 'string' && refreshedHeader.trim()
        ? refreshedHeader.trim()
        : null;
    const token = refreshedToken || extractToken(req).token;
    if (token && !refreshedHeader) {
      res.setHeader('X-Refreshed-Token', token);
    }
    res.json({
      investor: sanitizeInvestor(req.investor!),
      ...(token ? { token } : {}),
    });
  });

  app.patch('/api/auth/profile', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const companyName = typeof body.companyName === 'string' ? body.companyName.trim() : '';
    const country = typeof body.country === 'string' ? body.country.trim() : '';
    const city = typeof body.city === 'string' ? body.city.trim() : '';
    const investorTypeRaw =
      typeof body.investorType === 'string' ? body.investorType.trim() : '';
    const avatarUrl = await persistMediaReference(validateSafeImageRef(body.avatarUrl), 'avatars');

    if (fullName.length < 2 || fullName.length > 100) {
      res.status(400).json({ error: 'Full name must be between 2 and 100 characters.' });
      return;
    }
    if (phone.length < 5 || phone.length > 32) {
      res.status(400).json({ error: 'Please enter a valid phone number.' });
      return;
    }
    if (country.length < 2 || country.length > 64) {
      res.status(400).json({ error: 'Please enter a valid country.' });
      return;
    }

    const db = loadDatabase();
    const target = db.investors.find((inv) => inv.id === req.investor!.id);
    if (!target) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    target.fullName = fullName;
    target.phone = phone;
    target.companyName = companyName || 'Personal Portfolio';
    target.country = country;
    target.city = city || undefined;
    if (avatarUrl) {
      target.avatarUrl = avatarUrl;
    }
    if (VALID_CLASSIFICATIONS.includes(investorTypeRaw as InvestorClassification)) {
      target.investorType = investorTypeRaw as InvestorClassification;
    }

    saveDatabase(db);
    sendToVisibleStaff(db, target, { type: 'admin:queue_updated' });
    res.json({ investor: sanitizeInvestor(target) });
  });

  // Submit KYC identity records & optional Proof of Financial Ability
  app.post(
    '/api/auth/verification',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as Record<string, unknown>;
      const docTypeRaw = typeof body.documentType === 'string' ? body.documentType.trim() : '';
      const documentNumber =
        typeof body.documentNumber === 'string' ? body.documentNumber.trim() : '';
      const frontImageUrl = await persistMediaReference(
        validateSafeImageRef(body.frontImageUrl),
        'kyc'
      );
      const backOrSelfieUrl = await persistMediaReference(
        validateSafeImageRef(body.backOrSelfieUrl),
        'kyc'
      );
      const sourceOfFunds =
        typeof body.sourceOfFunds === 'string' ? body.sourceOfFunds.trim().slice(0, 120) : '';
      const annualCapacity =
        typeof body.annualCapacity === 'string' ? body.annualCapacity.trim().slice(0, 80) : '';
      const financialProofUrl = await persistMediaReference(
        validateSafeImageRef(body.financialProofUrl),
        'kyc'
      );
      const financialProofNote =
        typeof body.financialProofNote === 'string'
          ? body.financialProofNote.trim().slice(0, 300)
          : '';
      const avatarUrl = await persistMediaReference(
        validateSafeImageRef(body.avatarUrl),
        'avatars'
      );

      if (!VALID_DOC_TYPES.includes(docTypeRaw as IdentityDocType)) {
        res.status(400).json({ error: 'Select a valid identity document type.' });
        return;
      }
      if (documentNumber.length < 4 || documentNumber.length > 48) {
        res.status(400).json({ error: 'Enter a valid ID / passport number.' });
        return;
      }
      if (!frontImageUrl || !backOrSelfieUrl) {
        res.status(400).json({
          error: 'Upload both the front of your ID document and a selfie / back photo.',
        });
        return;
      }

      const db = loadDatabase();
      const target = db.investors.find((inv) => inv.id === req.investor!.id);
      if (!target) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }

      if (avatarUrl) {
        target.avatarUrl = avatarUrl;
      }
      if (!target.avatarUrl) {
        res.status(400).json({
          error: 'Please upload a profile photo before submitting verification.',
        });
        return;
      }

      target.kycStatus = 'pending';
      target.verification = {
        documentType: docTypeRaw as IdentityDocType,
        documentNumber,
        frontImageUrl,
        backOrSelfieUrl,
        sourceOfFunds: sourceOfFunds || undefined,
        annualCapacity: annualCapacity || undefined,
        financialProofUrl: financialProofUrl || undefined,
        financialProofNote: financialProofNote || undefined,
        submittedAt: new Date().toISOString(),
      };

      notifyUser(db, {
        userId: target.id,
        title: 'KYC Verification Submitted',
        message: 'Your identity records have been queued for Nexora Compliance Department review.',
        category: 'kyc',
        actionScreen: 'verification',
      });

      saveDatabase(db);
      const sanitized = sanitizeInvestor(target);
      sendToUser(target.id, { type: 'investor:updated', investor: sanitized });
      sendToVisibleStaff(db, target, {
        type: 'admin:queue_updated',
        notification: `${target.fullName} submitted KYC verification`,
      });

      res.json({ investor: sanitized });
    }
  );

  app.get('/api/robots', async (_req: Request, res: Response) => {
    const db = await getReadDatabase();
    res.json({ robots: db.robots });
  });

  // Referral & Team summary for authenticated user
  app.get('/api/referrals', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = await getReadDatabase();
    const current = db.investors.find((i) => i.id === req.investor!.id);
    if (!current) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json(buildReferralSummary(db, current));
  });

  // Persistent Notifications Inbox
  app.get('/api/notifications', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = await getReadDatabase();
    const list = db.notifications
      .filter((n) => n.userId === req.investor!.id)
      .slice(0, 100);
    res.json({
      notifications: list,
      unreadCount: list.filter((n) => !n.read).length,
    });
  });

  app.post(
    '/api/notifications/:id/read',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const db = loadDatabase();
      const target = db.notifications.find(
        (n) => n.id === req.params.id && n.userId === req.investor!.id
      );
      if (target) {
        target.read = true;
        saveDatabase(db);
      }
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/notifications/read-all',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const db = loadDatabase();
      for (const n of db.notifications) {
        if (n.userId === req.investor!.id) {
          n.read = true;
        }
      }
      saveDatabase(db);
      res.json({ ok: true });
    }
  );

  // Binance multi-network crypto deposit — ALWAYS enters PENDING for Master Admin approval
  app.post('/api/wallet/deposit', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const coinSymbol = (
      typeof body.coinSymbol === 'string' ? body.coinSymbol : 'USDT'
    ) as BinanceCoinSymbol;
    const networkCode = (
      typeof body.networkCode === 'string' ? body.networkCode : 'TRC20'
    ) as BinanceNetworkCode;
    const amountUsd = Number(body.amountUsd);
    const txHash = typeof body.txHash === 'string' ? body.txHash.trim() : '';
    const receiptImageUrl = await persistMediaReference(
      validateSafeImageRef(body.receiptImageUrl),
      'receipts'
    );

    const db = loadDatabase();
    const net = getCoinNetworkFromDb(db, coinSymbol, networkCode);
    if (!net) {
      res.status(400).json({ error: 'Select a supported Binance coin and network.' });
      return;
    }
    const minActiveFleetUnit = getMinActiveFleetPrice(db);
    const requiredMinDeposit = Math.max(net.minDepositUsd, minActiveFleetUnit);
    if (!Number.isFinite(amountUsd) || amountUsd < requiredMinDeposit || amountUsd > 2500000) {
      res.status(400).json({
        error: `Minimum deposit is $${requiredMinDeposit.toLocaleString()} (at least the least expensive active fleet unit) up to $2,500,000 for ${coinSymbol} (${net.networkName}).`,
      });
      return;
    }
    if (txHash.length < 8 && !receiptImageUrl) {
      res.status(400).json({
        error: 'Enter the blockchain TXID / hash or upload a transfer screenshot for verification.',
      });
      return;
    }

    const investor = db.investors.find((inv) => inv.id === req.investor!.id);
    if (!investor) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const cleanAmount = Number(amountUsd.toFixed(2));
    const tx: WalletTransaction = {
      id: `tx_${crypto.randomUUID().slice(0, 12)}`,
      investorId: investor.id,
      investorName: investor.fullName,
      investorEmail: investor.email,
      type: 'deposit',
      amount: cleanAmount,
      status: 'pending',
      coinSymbol,
      networkCode,
      networkName: net.networkName,
      walletAddress: net.depositAddress,
      memo: net.memo,
      txHash: txHash ? txHash.slice(0, 120) : undefined,
      receiptImageUrl,
      reference: `${coinSymbol} Deposit · ${net.networkName}`,
      createdAt: new Date().toISOString(),
    };

    db.transactions.unshift(tx);
    notifyUser(db, {
      userId: investor.id,
      title: `$${cleanAmount.toLocaleString()} ${coinSymbol} Deposit Queued`,
      message:
        'Your transfer proof is waiting for Finance Department verification. Your balance will update as soon as it is approved.',
      category: 'transfer',
      actionScreen: 'activity',
    });
    saveDatabase(db);

    sendToUser(investor.id, { type: 'transaction:created', transaction: tx });
    sendToVisibleStaff(db, investor, {
      type: 'admin:queue_updated',
      notification: `New $${cleanAmount.toLocaleString()} ${coinSymbol} deposit pending review`,
    });

    res.status(201).json({
      investor: sanitizeInvestor(investor),
      transaction: tx,
    });
  });

  // Binance multi-network crypto withdrawal — reserves balance into escrow & awaits Master Admin approval
  app.post('/api/wallet/withdraw', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const coinSymbol = (
      typeof body.coinSymbol === 'string' ? body.coinSymbol : 'USDT'
    ) as BinanceCoinSymbol;
    const networkCode = (
      typeof body.networkCode === 'string' ? body.networkCode : 'TRC20'
    ) as BinanceNetworkCode;
    const amountUsd = Number(body.amountUsd);
    const walletAddress =
      typeof body.walletAddress === 'string' ? body.walletAddress.trim() : '';
    const memo = typeof body.memo === 'string' ? body.memo.trim() : '';

    const db = loadDatabase();
    const net = getCoinNetworkFromDb(db, coinSymbol, networkCode);
    if (!net) {
      res.status(400).json({ error: 'Select a supported Binance coin and network.' });
      return;
    }

    const investor = db.investors.find((inv) => inv.id === req.investor!.id);
    if (!investor) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    if (investor.kycStatus !== 'verified' && investor.role !== 'master_admin') {
      res.status(403).json({
        error:
          'Identity verification must be approved by the Compliance Department before withdrawing.',
      });
      return;
    }

    const addressError = validateNetworkAddress(networkCode, walletAddress);
    if (addressError) {
      res.status(400).json({ error: addressError });
      return;
    }

    if (networkCode === 'XRPL' && !/^\d{4,12}$/.test(memo)) {
      res.status(400).json({
        error: 'XRP Ledger withdrawals require a numeric Destination Tag / Memo.',
      });
      return;
    }
    if (memo && memo.length > 64) {
      res.status(400).json({ error: 'Destination memo / tag must be 64 characters or fewer.' });
      return;
    }

    const dailyLimit = Math.max(1, db.siteConfig.dailyWithdrawLimit ?? 3);
    const todayUtc = new Date().toISOString().slice(0, 10);
    const usedToday = db.transactions.filter(
      (t) =>
        t.investorId === investor.id &&
        t.type === 'withdraw' &&
        t.status !== 'rejected' &&
        t.createdAt.slice(0, 10) === todayUtc
    ).length;
    if (usedToday >= dailyLimit) {
      res.status(400).json({
        error: `Daily withdrawal limit reached (${dailyLimit} withdrawals per day). Please try again tomorrow.`,
      });
      return;
    }

    const effectiveMinWithdraw = Math.max(
      50,
      db.siteConfig.minWithdrawUsd ?? 50,
      net.minWithdrawUsd
    );
    if (!Number.isFinite(amountUsd) || amountUsd < effectiveMinWithdraw) {
      res.status(400).json({
        error: `Minimum withdrawal is $${effectiveMinWithdraw.toLocaleString()} USD for ${coinSymbol} (${net.networkName}).`,
      });
      return;
    }
    if (amountUsd > investor.walletBalance) {
      res.status(400).json({
        error: 'Withdrawal amount exceeds your available wallet balance.',
      });
      return;
    }

    const cleanAmount = Number(amountUsd.toFixed(2));
    const feePct = Number((db.siteConfig.withdrawFeePct ?? 27).toFixed(2));
    const ruleFeeUsd = Number(((cleanAmount * feePct) / 100).toFixed(2));
    const networkFeeUsd = Number((net.withdrawFeeUsd ?? 0).toFixed(2));
    const netAmount = Number((cleanAmount - ruleFeeUsd - networkFeeUsd).toFixed(2));
    const processingDays = Math.max(1, Math.floor(db.siteConfig.withdrawProcessingDays ?? 2));

    if (netAmount <= 0) {
      res.status(400).json({
        error: `Withdrawal amount must exceed the ${feePct}% withdrawal rule plus $${networkFeeUsd.toFixed(2)} network fee.`,
      });
      return;
    }

    investor.walletBalance = Number((investor.walletBalance - cleanAmount).toFixed(2));
    investor.heldBalance = Number(((investor.heldBalance ?? 0) + cleanAmount).toFixed(2));

    const tx: WalletTransaction = {
      id: `tx_${crypto.randomUUID().slice(0, 12)}`,
      investorId: investor.id,
      investorName: investor.fullName,
      investorEmail: investor.email,
      type: 'withdraw',
      amount: cleanAmount,
      status: 'pending',
      coinSymbol,
      networkCode,
      networkName: net.networkName,
      walletAddress,
      memo: memo || undefined,
      feePct,
      ruleFeeUsd,
      networkFeeUsd,
      netAmount,
      processingDays,
      reference: `${coinSymbol} Withdrawal · ${net.networkName} (${feePct}% rule · Net $${netAmount.toFixed(2)})`,
      createdAt: new Date().toISOString(),
    };

    db.transactions.unshift(tx);
    notifyUser(db, {
      userId: investor.id,
      title: `$${cleanAmount.toLocaleString()} ${coinSymbol} Withdrawal Queued`,
      message: `Processing window: ${processingDays} days. Net payout after ${feePct}% withdrawal rule ($${ruleFeeUsd.toFixed(2)}) and $${networkFeeUsd.toFixed(2)} network fee: $${netAmount.toFixed(2)}.`,
      category: 'transfer',
      actionScreen: 'activity',
    });
    saveDatabase(db);

    const sanitized = sanitizeInvestor(investor);
    sendToUser(investor.id, {
      type: 'investor:updated',
      investor: sanitized,
      transaction: tx,
    });
    sendToVisibleStaff(db, investor, {
      type: 'admin:queue_updated',
      notification: `New $${cleanAmount.toLocaleString()} ${coinSymbol} withdrawal pending approval`,
    });

    res.status(201).json({
      investor: sanitized,
      transaction: tx,
    });
  });

  app.post('/api/rentals', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const robotId = typeof body.robotId === 'string' ? body.robotId.trim() : '';
    const quantity = Math.floor(Number(body.quantity ?? 1));

    if (!robotId || !Number.isFinite(quantity) || quantity < 1 || quantity > 50) {
      res.status(400).json({ error: 'Select a valid robot unit and quantity (1–50).' });
      return;
    }

    const db = loadDatabase();
    const investor = db.investors.find((inv) => inv.id === req.investor!.id);
    const robot = db.robots.find((r) => r.id === robotId);

    if (!investor) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    if (!robot) {
      res.status(404).json({ error: 'Selected robotic machine was not found.' });
      return;
    }
    if (robot.availableUnits < quantity) {
      res.status(400).json({
        error: `Only ${robot.availableUnits} unit(s) of ${robot.name} are currently available.`,
      });
      return;
    }

    const totalCost = Number((robot.rentalPrice * quantity).toFixed(2));
    if (investor.walletBalance < totalCost) {
      res.status(400).json({
        error: `Insufficient wallet balance ($${investor.walletBalance.toFixed(2)}). Submit a crypto deposit to cover $${totalCost.toFixed(2)}.`,
      });
      return;
    }

    const dailyPayout = Number(((totalCost * robot.dailyReturnRate) / 100).toFixed(2));
    const multiplier = isDoubleYieldActive(investor) && robot.doubleYieldEligible !== false ? 2 : 1;
    const nowIso = new Date().toISOString();

    investor.walletBalance = Number((investor.walletBalance - totalCost).toFixed(2));
    robot.availableUnits -= quantity;

    const rental: MachineRental = {
      id: `rnt_${crypto.randomUUID().slice(0, 12)}`,
      investorId: investor.id,
      robotId: robot.id,
      robotName: robot.name,
      robotModelCode: robot.modelCode,
      robotImageUrl: robot.imageUrl,
      facilityHub: robot.facilityHub,
      quantity,
      unitPrice: robot.rentalPrice,
      totalCost,
      dailyReturnRate: robot.dailyReturnRate,
      dailyPayout,
      yieldMultiplier: multiplier,
      accruedYieldCarry: 0,
      accrualAnchorAt: nowIso,
      cycleDays: robot.cycleDays,
      simulatedDaysElapsed: 0,
      collectedYield: 0,
      status: 'active',
      rentedAt: nowIso,
      lastClaimedAt: null,
    };

    const tx: WalletTransaction = {
      id: `tx_${crypto.randomUUID().slice(0, 12)}`,
      investorId: investor.id,
      investorName: investor.fullName,
      investorEmail: investor.email,
      type: 'rental',
      amount: totalCost,
      status: 'completed',
      reference: `Rented ${quantity}x ${robot.name} (${robot.cycleDays}d cycle${multiplier === 2 ? ' · 2x Yield' : ''})`,
      createdAt: nowIso,
    };

    db.rentals.unshift(rental);
    db.transactions.unshift(tx);
    notifyUser(db, {
      userId: investor.id,
      title: `Machine Activated: ${quantity}x ${robot.name}`,
      message: `Earning $${(dailyPayout * multiplier).toFixed(2)}/day across a ${robot.cycleDays}-day operating cycle${multiplier === 2 ? ' with your 2x Referral Boost' : ''}.`,
      category: 'rental',
      actionScreen: 'mine',
    });
    saveDatabase(db);

    broadcastAll({
      type: 'fleet:updated',
      robots: db.robots,
      minDepositUsd: getMinActiveFleetPrice(db),
    });
    sendToVisibleStaff(db, investor, { type: 'admin:queue_updated' });

    res.status(201).json({
      investor: sanitizeInvestor(investor),
      rental: enrichRental(rental),
      robot,
      transaction: tx,
    });
  });

  app.get('/api/rentals', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = await getReadDatabase();
    const list = db.rentals
      .filter((r) => r.investorId === req.investor!.id)
      .map(enrichRental);
    res.json({ rentals: list });
  });

  app.post('/api/rentals/:id/claim', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = loadDatabase();
    const investor = db.investors.find((inv) => inv.id === req.investor!.id);
    const rental = db.rentals.find(
      (r) => r.id === req.params.id && r.investorId === req.investor!.id
    );

    if (!investor || !rental) {
      res.status(404).json({ error: 'Rental contract not found.' });
      return;
    }

    const enriched = enrichRental(rental);
    const claimable = Number(enriched.accruedUnclaimedYield.toFixed(2));
    if (claimable < 0.01) {
      res.status(400).json({
        error: 'At least $0.01 of accrued yield is required to collect.',
      });
      return;
    }

    rental.collectedYield = Number((rental.collectedYield + claimable).toFixed(2));
    rental.lastClaimedAt = new Date().toISOString();
    if (enriched.daysElapsed >= rental.cycleDays) {
      rental.status = 'completed';
    }

    investor.walletBalance = Number((investor.walletBalance + claimable).toFixed(2));
    investor.totalYieldCollected = Number((investor.totalYieldCollected + claimable).toFixed(2));

    const tx: WalletTransaction = {
      id: `tx_${crypto.randomUUID().slice(0, 12)}`,
      investorId: investor.id,
      investorName: investor.fullName,
      investorEmail: investor.email,
      type: 'yield_payout',
      amount: claimable,
      status: 'completed',
      reference: `Live yield payout · ${rental.robotName}${rental.yieldMultiplier === 2 ? ' (2x Boost)' : ''}`,
      createdAt: new Date().toISOString(),
    };

    db.transactions.unshift(tx);
    notifyUser(db, {
      userId: investor.id,
      title: `Collected $${claimable.toFixed(2)} Yield`,
      message: `${rental.robotName} yield payout was credited to your wallet balance.`,
      category: 'rental',
      actionScreen: 'mine',
    });
    saveDatabase(db);

    res.json({
      investor: sanitizeInvestor(investor),
      rental: enrichRental(rental),
      transaction: tx,
    });
  });

  app.get('/api/transactions', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = await getReadDatabase();
    const list = db.transactions.filter((tx) => tx.investorId === req.investor!.id);
    res.json({ transactions: list });
  });

  // ============================================================================
  // INVESTOR SUPPORT DESK API (PICTURES & TEXT MESSAGES ONLY — NO AUDIO/VIDEO)
  // ============================================================================

  app.get('/api/support/tickets', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = await getReadDatabase();
    const list = db.supportTickets
      .filter((t) => t.investorId === req.investor!.id)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    res.json({ tickets: list });
  });

  app.post('/api/support/tickets', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const subject = typeof body.subject === 'string' ? body.subject.trim().slice(0, 140) : '';
    const categoryRaw = typeof body.category === 'string' ? body.category.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
    const picCheck = validateSupportPicture(body.imageUrl);
    if (!picCheck.valid) {
      res.status(400).json({ error: picCheck.error });
      return;
    }
    picCheck.imageUrl = await persistMediaReference(picCheck.imageUrl, 'support');
    if (subject.length < 3) {
      res.status(400).json({ error: 'Enter a concise support subject (at least 3 characters).' });
      return;
    }
    if (!message && !picCheck.imageUrl) {
      res.status(400).json({ error: 'Include a message or attach a PNG/JPG/WebP picture.' });
      return;
    }

    const category: SupportTicketCategory = VALID_SUPPORT_CATEGORIES.includes(
      categoryRaw as SupportTicketCategory
    )
      ? (categoryRaw as SupportTicketCategory)
      : 'General Inquiry';

    const db = loadDatabase();
    const investor = db.investors.find((u) => u.id === req.investor!.id);
    if (!investor) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const firstMsg: SupportMessage = {
      id: `smsg_${crypto.randomUUID().slice(0, 12)}`,
      senderId: investor.id,
      senderName: investor.fullName,
      senderRole: investor.role,
      isStaff: false,
      body: message || 'Attached picture',
      imageUrl: picCheck.imageUrl,
      createdAt: nowIso,
    };

    const ticket: SupportTicket = {
      id: `tkt_${crypto.randomUUID().slice(0, 10)}`,
      investorId: investor.id,
      investorName: investor.fullName,
      investorEmail: investor.email,
      investorAvatarUrl: investor.avatarUrl,
      subject,
      category,
      status: 'open',
      assignedDepartment: 'Support Department',
      createdAt: nowIso,
      updatedAt: nowIso,
      messages: [firstMsg],
    };

    db.supportTickets.unshift(ticket);
    createNotificationRecord(db, {
      userId: investor.id,
      title: `Support Ticket Opened · ${ticket.id}`,
      message: `Your inquiry "${subject}" has been routed to the Nexora Support Department.`,
      category: 'system',
      actionScreen: 'support',
    });
    saveDatabase(db);

    sendToVisibleStaff(db, investor, { type: 'support:updated', supportTicket: ticket });
    sendToVisibleStaff(db, investor, {
      type: 'admin:queue_updated',
      notification: `Support Desk: New ticket from ${investor.fullName}`,
    });

    res.status(201).json({ ticket });
  });

  app.post(
    '/api/support/tickets/:id/messages',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as Record<string, unknown>;
      const message = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
      const picCheck = validateSupportPicture(body.imageUrl);

      if (!picCheck.valid) {
        res.status(400).json({ error: picCheck.error });
        return;
      }
      picCheck.imageUrl = await persistMediaReference(picCheck.imageUrl, 'support');
      if (!message && !picCheck.imageUrl) {
        res.status(400).json({ error: 'Enter a message or attach a picture.' });
        return;
      }

      const db = loadDatabase();
      const investor = db.investors.find((u) => u.id === req.investor!.id);
      const ticket = db.supportTickets.find(
        (t) => t.id === req.params.id && t.investorId === req.investor!.id
      );
      if (!investor || !ticket) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const msg: SupportMessage = {
        id: `smsg_${crypto.randomUUID().slice(0, 12)}`,
        senderId: investor.id,
        senderName: investor.fullName,
        senderRole: investor.role,
        isStaff: false,
        body: message || 'Attached picture',
        imageUrl: picCheck.imageUrl,
        createdAt: nowIso,
      };
      ticket.messages.push(msg);
      if (ticket.status === 'resolved' || ticket.status === 'closed') {
        ticket.status = 'open';
      }
      ticket.updatedAt = nowIso;
      saveDatabase(db);

      sendToUser(investor.id, { type: 'support:updated', supportTicket: ticket });
      sendToVisibleStaff(db, investor, { type: 'support:updated', supportTicket: ticket });
      sendToVisibleStaff(db, investor, {
        type: 'admin:queue_updated',
        notification: `Support reply from ${investor.fullName}`,
      });

      res.status(201).json({ ticket });
    }
  );

  // ============================================================================
  // CORPORATE DEPARTMENTS OPERATIONS API (STEALTH & DOWNWARD HIERARCHY ENFORCED)
  // ============================================================================

  app.get(
    '/api/admin/overview',
    requireAuth,
    requireStaff,
    async (req: AuthenticatedRequest, res: Response) => {
      const db =
        isSupabaseConfigured() && isServerlessRuntime()
          ? await ensureDatabaseLoaded({ forceRefresh: true })
          : await getReadDatabase();
      const actor = req.investor!;
      const actorRank = roleRank(actor.role);
      const actorIsOwner = isSystemOwner(actor);

      const visibleUsers = visibleUsersForViewer(db, actor);
      const visibleIds = new Set(visibleUsers.map((u) => u.id));

      const visibleTransactions = db.transactions.filter((t) => visibleIds.has(t.investorId));
      const pendingTransactions = visibleTransactions.filter((t) => t.status === 'pending');
      const pendingDeposits = pendingTransactions.filter((t) => t.type === 'deposit');
      const pendingWithdrawals = pendingTransactions.filter((t) => t.type === 'withdraw');

      const visiblePwRequests = db.passwordResetRequests.filter((pwReq) => {
        if (!actorIsOwner && isSystemOwnerEmail(pwReq.email, db)) {
          return false;
        }
        const matched = db.investors.find(
          (u) =>
            (pwReq.investorId && u.id === pwReq.investorId) ||
            u.email.toLowerCase() === pwReq.email.toLowerCase()
        );
        if (matched) {
          return canViewerSeeUser(actor, matched);
        }
        return actorIsOwner || actorRank >= 3;
      });
      const pendingPasswordResets = visiblePwRequests.filter((r) => r.status === 'pending');

      const visibleSupportTickets = db.supportTickets
        .filter((t) => {
          const owner = db.investors.find((u) => u.id === t.investorId);
          return owner ? canViewerSeeUser(actor, owner) : actorIsOwner;
        })
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
      const openSupportTickets = visibleSupportTickets.filter(
        (t) => t.status === 'open' || t.status === 'in_progress'
      );

      const visibleRentals = db.rentals
        .filter((r) => visibleIds.has(r.investorId))
        .map(enrichRental);

      const ownerIds = new Set(
        db.investors.filter((u) => isSystemOwner(u)).map((u) => u.id)
      );
      const sanitizedUsers = visibleUsers.map((u) => {
        const clean = sanitizeInvestor(u);
        if (!actorIsOwner && clean.createdByUserId && ownerIds.has(clean.createdByUserId)) {
          clean.createdByUserId = 'corporate_ops';
        }
        return clean;
      });

      res.json({
        storageMode: getStorageMode(),
        summary: {
          totalUsers: visibleUsers.length,
          pendingDepositsCount: pendingDeposits.length,
          pendingWithdrawalsCount: pendingWithdrawals.length,
          pendingKycCount: visibleUsers.filter((u) => u.kycStatus === 'pending').length,
          pendingPasswordResetsCount: pendingPasswordResets.length,
          openSupportTicketsCount: openSupportTickets.length,
          pendingDepositVolume: Number(
            pendingDeposits.reduce((s, t) => s + t.amount, 0).toFixed(2)
          ),
          pendingWithdrawalVolume: Number(
            pendingWithdrawals.reduce((s, t) => s + t.amount, 0).toFixed(2)
          ),
          activeRentalsCount: visibleRentals.filter((r) => r.status === 'active').length,
          totalRentalsCount: visibleRentals.length,
          totalReferralPayouts: Number(
            visibleTransactions
              .filter((t) => t.type === 'referral_reward' && t.status === 'completed')
              .reduce((s, t) => s + t.amount, 0)
              .toFixed(2)
          ),
        },
        users: sanitizedUsers,
        pendingTransactions,
        allTransactions: visibleTransactions.slice(0, 120),
        passwordResetRequests: visiblePwRequests.slice(0, 100),
        supportTickets: visibleSupportTickets,
        rentals: visibleRentals,
        robots: db.robots,
        dispatches: db.dispatches,
        cryptoCoins: db.cryptoCoins,
        siteConfig: db.siteConfig,
      });
    }
  );

  // Master Admin ONLY: Export & Restore full database snapshot JSON
  app.get(
    '/api/admin/export-db',
    requireAuth,
    requireMasterAdmin,
    (_req: AuthenticatedRequest, res: Response) => {
      const db = loadDatabase();
      const {
        sessions: _omittedSessions,
        authSecret: _omittedAuthSecret,
        revokedTokens: _omittedRevokedTokens,
        userSessionInvalidBefore: _omittedInvalidBefore,
        ...snapshot
      } = db;
      res.json({
        exportedAt: new Date().toISOString(),
        storageMode: getStorageMode(),
        snapshot,
      });
    }
  );

  app.post(
    '/api/admin/import-db',
    requireAuth,
    requireMasterAdmin,
    (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as Record<string, unknown>;
      const rawSnapshot =
        body && typeof body.snapshot === 'object' && body.snapshot !== null
          ? (body.snapshot as Partial<DatabaseState>)
          : (body as Partial<DatabaseState>);

      if (!rawSnapshot || !Array.isArray(rawSnapshot.investors)) {
        res.status(400).json({ error: 'Invalid backup snapshot format.' });
        return;
      }

      const currentDb = loadDatabase();
      const caller = req.investor!;
      const { db } = normalizeLoadedState({
        ...rawSnapshot,
        sessions: currentDb.sessions,
        authSecret: currentDb.authSecret,
        revokedTokens: currentDb.revokedTokens,
        userSessionInvalidBefore: currentDb.userSessionInvalidBefore,
      });
      const callerEmail = caller.email.trim().toLowerCase();
      let matchedCaller =
        db.investors.find((inv) => inv.id === caller.id) ||
        (caller.firebaseUid
          ? db.investors.find(
              (inv) => inv.firebaseUid && inv.firebaseUid === caller.firebaseUid
            )
          : undefined) ||
        db.investors.find((inv) => inv.email.trim().toLowerCase() === callerEmail);

      if (!matchedCaller) {
        db.investors.unshift(caller);
        matchedCaller = caller;
      } else if (caller.firebaseUid && matchedCaller.firebaseUid !== caller.firebaseUid) {
        matchedCaller.firebaseUid = caller.firebaseUid;
      }

      const freshToken = issueSessionToken(db, matchedCaller.id);
      setSessionCookie(req, res, freshToken);
      res.setHeader('X-Refreshed-Token', freshToken);
      broadcastAll({ type: 'site:updated', siteConfig: db.siteConfig });
      broadcastAll({ type: 'coins:updated', cryptoCoins: db.cryptoCoins });
      broadcastAll({ type: 'dispatches:updated', dispatches: db.dispatches });
      broadcastAll({
        type: 'fleet:updated',
        robots: db.robots,
        minDepositUsd: getMinActiveFleetPrice(db),
      });
      broadcastToStaff({ type: 'admin:queue_updated' });
      res.json({
        ok: true,
        usersCount: db.investors.length,
        storageMode: getStorageMode(),
        token: freshToken,
        investor: sanitizeInvestor(matchedCaller),
      });
    }
  );

  // Support Department Staff Reply (Pictures & Messages Only; Owner appears as Support Department)
  app.post(
    '/api/admin/support/tickets/:id/reply',
    requireAuth,
    requireStaff,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as Record<string, unknown>;
      const message = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
      const statusRaw = typeof body.status === 'string' ? body.status.trim() : '';
      const picCheck = validateSupportPicture(body.imageUrl);

      if (!picCheck.valid) {
        res.status(400).json({ error: picCheck.error });
        return;
      }
      picCheck.imageUrl = await persistMediaReference(picCheck.imageUrl, 'support');
      if (!message && !picCheck.imageUrl) {
        res.status(400).json({ error: 'Enter a reply message or attach a picture.' });
        return;
      }

      const db = loadDatabase();
      const ticket = db.supportTickets.find((t) => t.id === req.params.id);
      if (!ticket) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }

      const ticketOwner = db.investors.find((u) => u.id === ticket.investorId) || null;
      if (!canViewerSeeUser(req.investor!, ticketOwner)) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }

      const actor = req.investor!;
      const actorIsOwner = isSystemOwner(actor);
      const nowIso = new Date().toISOString();
      const replyMsg: SupportMessage = {
        id: `smsg_${crypto.randomUUID().slice(0, 12)}`,
        senderId: actorIsOwner ? 'dept_support' : actor.id,
        senderName: 'Support Department',
        senderRole: actorIsOwner ? 'admin' : actor.role,
        senderDepartment: 'Support Department',
        isStaff: true,
        body: message || 'Attached picture',
        imageUrl: picCheck.imageUrl,
        createdAt: nowIso,
      };

      ticket.messages.push(replyMsg);
      if (VALID_SUPPORT_STATUSES.includes(statusRaw as SupportTicketStatus)) {
        ticket.status = statusRaw as SupportTicketStatus;
      } else if (ticket.status === 'open') {
        ticket.status = 'in_progress';
      }
      ticket.updatedAt = nowIso;

      notifyUser(db, {
        userId: ticket.investorId,
        title: `Support Dept Reply · ${ticket.subject}`,
        message: message
          ? message.slice(0, 140)
          : 'Support Department sent you an image attachment.',
        category: 'admin',
        actionScreen: 'support',
      });
      saveDatabase(db);

      sendToUser(ticket.investorId, {
        type: 'support:updated',
        supportTicket: ticket,
        notification: `Support Department replied to "${ticket.subject}"`,
      });
      sendToVisibleStaff(db, ticketOwner, { type: 'support:updated', supportTicket: ticket });
      sendToVisibleStaff(db, ticketOwner, { type: 'admin:queue_updated' });

      res.json({ ticket });
    }
  );

  app.patch(
    '/api/admin/support/tickets/:id/status',
    requireAuth,
    requireStaff,
    (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as Record<string, unknown>;
      const statusRaw = typeof body.status === 'string' ? body.status.trim() : '';
      if (!VALID_SUPPORT_STATUSES.includes(statusRaw as SupportTicketStatus)) {
        res.status(400).json({ error: 'Select a valid ticket status.' });
        return;
      }

      const db = loadDatabase();
      const ticket = db.supportTickets.find((t) => t.id === req.params.id);
      if (!ticket) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }

      const ticketOwner = db.investors.find((u) => u.id === ticket.investorId) || null;
      if (!canViewerSeeUser(req.investor!, ticketOwner)) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }

      ticket.status = statusRaw as SupportTicketStatus;
      ticket.updatedAt = new Date().toISOString();

      if (ticket.status === 'resolved' || ticket.status === 'closed') {
        notifyUser(db, {
          userId: ticket.investorId,
          title: `Ticket ${ticket.status.toUpperCase()} · ${ticket.subject}`,
          message: `Support Department marked your ticket as ${ticket.status}. Reply anytime to reopen it.`,
          category: 'system',
          actionScreen: 'support',
        });
      }
      saveDatabase(db);

      sendToUser(ticket.investorId, { type: 'support:updated', supportTicket: ticket });
      sendToVisibleStaff(db, ticketOwner, { type: 'support:updated', supportTicket: ticket });
      sendToVisibleStaff(db, ticketOwner, { type: 'admin:queue_updated' });

      res.json({ ticket });
    }
  );

  app.delete(
    '/api/admin/support/tickets/:id',
    requireAuth,
    requireStaff,
    (req: AuthenticatedRequest, res: Response) => {
      if (roleRank(req.investor!.role) < 3) {
        res.status(403).json({
          error: 'Department Officer or Executive Operations clearance is required to delete tickets.',
        });
        return;
      }
      const db = loadDatabase();
      const idx = db.supportTickets.findIndex((t) => t.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }
      const ticket = db.supportTickets[idx];
      const ticketOwner = db.investors.find((u) => u.id === ticket.investorId) || null;
      if (!canViewerSeeUser(req.investor!, ticketOwner)) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }

      db.supportTickets.splice(idx, 1);
      saveDatabase(db);

      sendToVisibleStaff(db, ticketOwner, { type: 'admin:queue_updated' });
      res.json({ ok: true });
    }
  );

  // Approve or Reject Deposit / Withdrawal (+ automatic Referral Rewards & 2x Yield Activation on approved deposit)
  app.post(
    '/api/admin/transactions/:id/review',
    requireAuth,
    requireStaff,
    (req: AuthenticatedRequest, res: Response) => {
      if (
        roleRank(req.investor!.role) < 3 &&
        req.investor!.department !== 'Finance Department'
      ) {
        res.status(403).json({
          error: 'Finance Department or Department Officer clearance is required to review transfers.',
        });
        return;
      }

      const body = req.body as Record<string, unknown>;
      const action = body.action === 'approve' ? 'approve' : body.action === 'reject' ? 'reject' : null;
      const adminNote = typeof body.adminNote === 'string' ? body.adminNote.trim().slice(0, 240) : '';
      const txHashOverride = typeof body.txHash === 'string' ? body.txHash.trim().slice(0, 120) : '';

      if (!action) {
        res.status(400).json({ error: 'Specify approve or reject action.' });
        return;
      }

      const db = loadDatabase();
      const tx = db.transactions.find((t) => t.id === req.params.id);
      if (!tx) {
        res.status(404).json({ error: 'Transaction not found.' });
        return;
      }
      if (tx.status !== 'pending') {
        res.status(400).json({ error: 'This transaction has already been reviewed.' });
        return;
      }
      if (tx.type !== 'deposit' && tx.type !== 'withdraw') {
        res.status(400).json({ error: 'Only deposits and withdrawals require approval.' });
        return;
      }

      const investor = db.investors.find((inv) => inv.id === tx.investorId);
      if (!investor || !canViewerSeeUser(req.investor!, investor)) {
        res.status(404).json({ error: 'Transaction not found.' });
        return;
      }

      const reviewerLabel =
        req.investor!.department && !isSystemOwner(req.investor!)
          ? req.investor!.department
          : 'Nexora Finance Department';
      const now = new Date().toISOString();

      let referrerUpdated: StoredInvestor | undefined;
      let referralTx: WalletTransaction | undefined;

      if (tx.type === 'deposit') {
        if (action === 'approve') {
          tx.status = 'completed';
          investor.walletBalance = Number((investor.walletBalance + tx.amount).toFixed(2));
          investor.totalDeposited = Number((investor.totalDeposited + tx.amount).toFixed(2));
          investor.hasApprovedDeposit = true;
          if (txHashOverride) tx.txHash = txHashOverride;

          notifyUser(db, {
            userId: investor.id,
            title: `$${tx.amount.toLocaleString()} ${tx.coinSymbol || 'Crypto'} Deposit Approved`,
            message:
              'Approved by Nexora Finance Department. Funds are now available in your wallet to rent AI robotic machines.',
            category: 'transfer',
            actionScreen: 'mine',
          });

          // Referral reward payout when invitee successfully deposits!
          if (investor.referredByUserId) {
            const referrer = db.investors.find((u) => u.id === investor.referredByUserId);
            if (referrer) {
              const rate = db.siteConfig.referralRewardRatePct || 5.5;
              const commissionUsd = Number(((tx.amount * rate) / 100).toFixed(2));
              const boostDays = Math.max(1, db.siteConfig.referralDoubleYieldDays || 7);

              if (commissionUsd > 0) {
                referrer.walletBalance = Number(
                  (referrer.walletBalance + commissionUsd).toFixed(2)
                );
                referrer.referralBonusEarned = Number(
                  ((referrer.referralBonusEarned ?? 0) + commissionUsd).toFixed(2)
                );

                const currentBoostMs = referrer.doubleYieldActiveUntil
                  ? Math.max(Date.now(), new Date(referrer.doubleYieldActiveUntil).getTime())
                  : Date.now();
                referrer.doubleYieldActiveUntil = new Date(
                  currentBoostMs + boostDays * 24 * 60 * 60 * 1000
                ).toISOString();

                // Activate 2x daily yield across referrer's active rentals immediately
                for (const r of db.rentals) {
                  if (r.investorId === referrer.id && r.status === 'active' && r.yieldMultiplier < 2) {
                    syncRentalMultiplier(r, 2);
                  }
                }

                referralTx = {
                  id: `tx_${crypto.randomUUID().slice(0, 12)}`,
                  investorId: referrer.id,
                  investorName: referrer.fullName,
                  investorEmail: referrer.email,
                  type: 'referral_reward',
                  amount: commissionUsd,
                  status: 'completed',
                  reference: `Invite Reward (${rate}%) · ${investor.fullName} $${tx.amount.toLocaleString()} deposit + 2x Yield`,
                  createdAt: now,
                };
                db.transactions.unshift(referralTx);

                notifyUser(db, {
                  userId: referrer.id,
                  title: `+$${commissionUsd.toFixed(2)} Invite Reward & 2x Daily Yield!`,
                  message: `Team member ${investor.fullName} completed a $${tx.amount.toLocaleString()} deposit. You earned $${commissionUsd.toFixed(2)} and unlocked ${boostDays} days of 2x daily yields on your active robots.`,
                  category: 'referral',
                  actionScreen: 'referrals',
                });

                referrerUpdated = referrer;
              }
            }
          }
        } else {
          tx.status = 'rejected';
          notifyUser(db, {
            userId: investor.id,
            title: `$${tx.amount.toLocaleString()} Deposit Declined`,
            message: adminNote || 'Transfer could not be matched. Please verify TXID and resubmit.',
            category: 'transfer',
            actionScreen: 'wallet',
          });
        }
      } else if (tx.type === 'withdraw') {
        const held = investor.heldBalance ?? 0;
        investor.heldBalance = Number(Math.max(0, held - tx.amount).toFixed(2));
        if (action === 'approve') {
          tx.status = 'completed';
          investor.totalWithdrawn = Number((investor.totalWithdrawn + tx.amount).toFixed(2));
          tx.txHash =
            txHashOverride || tx.txHash || `0x${crypto.randomBytes(16).toString('hex')}`;
          const payoutAmount = tx.netAmount ?? tx.amount;
          notifyUser(db, {
            userId: investor.id,
            title: `$${payoutAmount.toLocaleString()} ${tx.coinSymbol || 'Crypto'} Payout Sent`,
            message: `Sent net payout $${payoutAmount.toFixed(2)} (after ${tx.feePct ?? db.siteConfig.withdrawFeePct ?? 27}% withdrawal rule) to ${tx.walletAddress || 'your destination wallet'}. TXID: ${tx.txHash}`,
            category: 'transfer',
            actionScreen: 'activity',
          });
        } else {
          tx.status = 'rejected';
          investor.walletBalance = Number((investor.walletBalance + tx.amount).toFixed(2));
          notifyUser(db, {
            userId: investor.id,
            title: `Withdrawal Declined & Refunded`,
            message: `$${tx.amount.toLocaleString()} was returned to your available wallet balance.${adminNote ? ` Reason: ${adminNote}` : ''}`,
            category: 'transfer',
            actionScreen: 'wallet',
          });
        }
      }

      tx.reviewedBy = reviewerLabel;
      tx.reviewedAt = now;
      if (adminNote) {
        tx.adminNote = adminNote;
      }

      saveDatabase(db);

      const sanitized = sanitizeInvestor(investor);
      sendToUser(investor.id, {
        type: 'investor:updated',
        investor: sanitized,
        transaction: tx,
        notification:
          action === 'approve'
            ? `Your $${tx.amount.toLocaleString()} ${tx.type} was approved.`
            : `Your $${tx.amount.toLocaleString()} ${tx.type} was rejected${adminNote ? `: ${adminNote}` : '.'}`,
      });

      if (referrerUpdated) {
        sendToUser(referrerUpdated.id, {
          type: 'investor:updated',
          investor: sanitizeInvestor(referrerUpdated),
          transaction: referralTx,
        });
        sendToUser(referrerUpdated.id, { type: 'rentals:refresh' });
      }

      sendToVisibleStaff(db, investor, { type: 'admin:queue_updated' });
      res.json({ transaction: tx, investor: sanitized });
    }
  );

  // Approve or Reject KYC & Financial Ability Verification
  app.post(
    '/api/admin/users/:id/kyc',
    requireAuth,
    requireStaff,
    (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as Record<string, unknown>;
      const action = body.action === 'approve' ? 'approve' : body.action === 'reject' ? 'reject' : null;
      const reviewNote = typeof body.reviewNote === 'string' ? body.reviewNote.trim().slice(0, 240) : '';

      if (!action) {
        res.status(400).json({ error: 'Specify approve or reject action.' });
        return;
      }

      const db = loadDatabase();
      const target = db.investors.find((u) => u.id === req.params.id);
      if (!target || !canViewerSeeUser(req.investor!, target)) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }

      target.kycStatus = action === 'approve' ? 'verified' : 'rejected';
      if (target.verification) {
        target.verification.reviewedAt = new Date().toISOString();
        target.verification.reviewedBy =
          req.investor!.department && !isSystemOwner(req.investor!)
            ? `Nexora ${req.investor!.department}`
            : 'Nexora Compliance Department';
        target.verification.reviewNote = reviewNote || undefined;
      }

      notifyUser(db, {
        userId: target.id,
        title: action === 'approve' ? 'Identity Verified' : 'Verification Needs Update',
        message:
          action === 'approve'
            ? 'Your KYC documents were approved by the Compliance Department. Crypto withdrawals are now unlocked.'
            : reviewNote || 'Please upload clearer identity photos and resubmit.',
        category: 'kyc',
        actionScreen: 'verification',
      });

      saveDatabase(db);
      const sanitized = sanitizeInvestor(target);
      sendToUser(target.id, {
        type: 'investor:updated',
        investor: sanitized,
        notification:
          action === 'approve'
            ? 'Your identity verification was approved. Withdrawals are now unlocked.'
            : `Verification declined${reviewNote ? `: ${reviewNote}` : '. Please resubmit documents.'}`,
      });
      sendToVisibleStaff(db, target, { type: 'admin:queue_updated' });

      res.json({ user: sanitized });
    }
  );

  // Provision a new account directly (scoped strictly to roles BELOW caller's rank)
  app.post(
    '/api/admin/users',
    requireAuth,
    requireStaff,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.investor!;
      const actorRank = roleRank(actor.role);
      if (actorRank < 3) {
        res.status(403).json({
          error: 'Department Officer or Executive Operations authorization is required to create accounts.',
        });
        return;
      }

      const body = req.body as Record<string, unknown>;
      const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
      const country =
        typeof body.country === 'string' && body.country.trim()
          ? body.country.trim()
          : 'Global';
      const companyName =
        typeof body.companyName === 'string' ? body.companyName.trim() : 'Personal Portfolio';
      const role = typeof body.role === 'string' ? (body.role.trim() as UserRole) : 'investor';
      const departmentRaw =
        typeof body.department === 'string' ? (body.department.trim() as CorporateDepartment) : undefined;
      const department =
        role === 'investor'
          ? undefined
          : departmentRaw &&
              VALID_DEPARTMENTS.includes(departmentRaw) &&
              (isSystemOwner(actor) || departmentRaw !== 'Executive Operations')
            ? departmentRaw
            : departmentForRole(role);
      const walletBalance = Math.max(0, Number(body.walletBalance ?? 0) || 0);
      const kycStatus = VALID_KYC_STATUSES.includes(body.kycStatus as KycStatus)
        ? (body.kycStatus as KycStatus)
        : 'unverified';

      if (fullName.length < 2 || !isValidEmail(email) || password.length < 6) {
        res.status(400).json({ error: 'Provide a valid full name, email, and 6+ char password.' });
        return;
      }
      if (!ASSIGNABLE_ROLES.includes(role)) {
        res.status(400).json({ error: 'Select a valid assignable role.' });
        return;
      }
      if (roleRank(role) >= actorRank) {
        res.status(403).json({
          error: 'You may only create accounts strictly below your own corporate rank.',
        });
        return;
      }

      const db = loadDatabase();
      if (!isSystemOwner(actor) && isSystemOwnerEmail(email, db)) {
        res.status(403).json({ error: 'This email address cannot be provisioned.' });
        return;
      }
      if (db.investors.some((u) => u.email === email)) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const usedCodes = new Set(db.investors.map((i) => i.referralCode));
      const { hash, salt } = hashPassword(password);
      const created: StoredInvestor = {
        id: `inv_${crypto.randomUUID().slice(0, 12)}`,
        role,
        department,
        accountStatus: 'active',
        fullName,
        email,
        phone,
        companyName,
        country,
        investorType: 'Individual Investor',
        kycStatus,
        walletBalance: Number(walletBalance.toFixed(2)),
        heldBalance: 0,
        totalDeposited: Number(walletBalance.toFixed(2)),
        totalWithdrawn: 0,
        totalYieldCollected: 0,
        referralCode: generateReferralCode(fullName, usedCodes),
        referralBonusEarned: 0,
        hasApprovedDeposit: walletBalance > 0,
        createdByUserId: isSystemOwner(actor) ? 'corporate_ops' : actor.id,
        createdAt: new Date().toISOString(),
        passwordHash: hash,
        passwordSalt: salt,
      };

      db.investors.push(created);
      createNotificationRecord(db, {
        userId: created.id,
        title: `Account Provisioned by Nexora Operations`,
        message: `Your ${db.siteConfig.brandName} account is ready${department ? ` (${department})` : ''}.`,
        category: 'system',
        actionScreen: 'mine',
      });
      saveDatabase(db);
      sendToVisibleStaff(db, created, { type: 'admin:queue_updated' });

      res.status(201).json({ user: sanitizeInvestor(created) });
    }
  );

  // Full CRUD update on accounts strictly below caller (System Owner can manage everyone)
  app.patch(
    '/api/admin/users/:id',
    requireAuth,
    requireStaff,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.investor!;
      const actorRank = roleRank(actor.role);
      if (actorRank < 3) {
        res.status(403).json({
          error: 'Department Officer or Executive Operations authorization is required.',
        });
        return;
      }

      const body = req.body as Record<string, unknown>;
      const db = loadDatabase();
      const target = db.investors.find((u) => u.id === req.params.id);
      if (!target || !canViewerSeeUser(actor, target)) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }

      const isTargetMaster = isSystemOwner(target);

      if (typeof body.fullName === 'string' && body.fullName.trim().length >= 2) {
        target.fullName = body.fullName.trim().slice(0, 100);
      }
      if (typeof body.phone === 'string' && body.phone.trim().length >= 4) {
        target.phone = body.phone.trim().slice(0, 32);
      }
      if (typeof body.companyName === 'string') {
        target.companyName = body.companyName.trim().slice(0, 100) || 'Personal Portfolio';
      }
      if (typeof body.country === 'string' && body.country.trim().length >= 2) {
        target.country = body.country.trim().slice(0, 64);
      }
      if (typeof body.city === 'string') {
        target.city = body.city.trim().slice(0, 64) || undefined;
      }
      if (
        typeof body.investorType === 'string' &&
        VALID_CLASSIFICATIONS.includes(body.investorType as InvestorClassification)
      ) {
        target.investorType = body.investorType as InvestorClassification;
      }
      if (body.walletBalance !== undefined && Number.isFinite(Number(body.walletBalance))) {
        target.walletBalance = Number(Math.max(0, Number(body.walletBalance)).toFixed(2));
      }
      if (body.heldBalance !== undefined && Number.isFinite(Number(body.heldBalance))) {
        target.heldBalance = Number(Math.max(0, Number(body.heldBalance)).toFixed(2));
      }
      if (
        typeof body.kycStatus === 'string' &&
        VALID_KYC_STATUSES.includes(body.kycStatus as KycStatus)
      ) {
        target.kycStatus = body.kycStatus as KycStatus;
      }
      if (typeof body.doubleYieldDays === 'number' && Number.isFinite(body.doubleYieldDays)) {
        if (body.doubleYieldDays <= 0) {
          target.doubleYieldActiveUntil = undefined;
          for (const r of db.rentals) {
            if (r.investorId === target.id && r.status === 'active' && r.yieldMultiplier !== 1) {
              syncRentalMultiplier(r, 1);
            }
          }
        } else {
          target.doubleYieldActiveUntil = new Date(
            Date.now() + body.doubleYieldDays * 24 * 60 * 60 * 1000
          ).toISOString();
          for (const r of db.rentals) {
            if (r.investorId === target.id && r.status === 'active' && r.yieldMultiplier !== 2) {
              syncRentalMultiplier(r, 2);
            }
          }
        }
      }

      if (!isTargetMaster) {
        if (typeof body.role === 'string') {
          if (!ASSIGNABLE_ROLES.includes(body.role as UserRole) || roleRank(body.role as UserRole) >= actorRank) {
            res.status(403).json({
              error: 'Cannot assign a role equal to or higher than your own rank.',
            });
            return;
          }
          target.role = body.role as UserRole;
          if (target.role === 'investor') {
            target.department = undefined;
          } else if (!target.department) {
            target.department = departmentForRole(target.role);
          }
        }
        if (
          typeof body.department === 'string' &&
          VALID_DEPARTMENTS.includes(body.department as CorporateDepartment) &&
          (isSystemOwner(actor) || body.department !== 'Executive Operations')
        ) {
          target.department =
            target.role === 'investor' ? undefined : (body.department as CorporateDepartment);
        }
        if (body.accountStatus === 'active' || body.accountStatus === 'suspended') {
          target.accountStatus = body.accountStatus;
          if (body.accountStatus === 'suspended') {
            revokeUserSessions(db, target.id);
          }
        }
      }

      notifyUser(db, {
        userId: target.id,
        title: 'Account Updated · Nexora Operations',
        message: 'Your profile, balance, or department status was updated.',
        category: 'admin',
        actionScreen: 'mine',
      });
      saveDatabase(db);

      const sanitized = sanitizeInvestor(target);
      realtime?.onUserAccessChanged?.(
        target.id,
        target.role,
        target.accountStatus === 'suspended'
      );
      sendToUser(target.id, {
        type: 'investor:updated',
        investor: sanitized,
        notification: 'Your account details were updated by Nexora Operations.',
      });
      sendToUser(target.id, { type: 'rentals:refresh' });
      sendToVisibleStaff(db, target, { type: 'admin:queue_updated' });

      res.json({ user: sanitized });
    }
  );

  // Technical Department: Set or reset password for accounts below caller
  app.post(
    '/api/admin/users/:id/password',
    requireAuth,
    requireStaff,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.investor!;
      if (roleRank(actor.role) < 3) {
        res.status(403).json({
          error: 'Technical or Executive authorization is required to reset credentials.',
        });
        return;
      }

      const body = req.body as Record<string, unknown>;
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
      const resolutionNote =
        typeof body.resolutionNote === 'string' ? body.resolutionNote.trim().slice(0, 240) : '';

      if (newPassword.length < 6 || newPassword.length > 128) {
        res.status(400).json({ error: 'New password must be between 6 and 128 characters.' });
        return;
      }

      const db = loadDatabase();
      const target = db.investors.find((u) => u.id === req.params.id);
      if (!target || !canViewerSeeUser(actor, target)) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }
      if (isSystemOwner(target) && target.id !== actor.id) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }

      const { hash, salt } = hashPassword(newPassword);
      target.passwordHash = hash;
      target.passwordSalt = salt;
      revokeUserSessions(db, target.id);

      const now = new Date().toISOString();
      for (const reqItem of db.passwordResetRequests) {
        if (
          reqItem.status === 'pending' &&
          (reqItem.investorId === target.id || reqItem.email === target.email)
        ) {
          reqItem.status = 'resolved';
          reqItem.resolvedByDepartment = 'Nexora Technical Department';
          reqItem.resolutionNote = resolutionNote || 'Credentials reset by Technical Department.';
          reqItem.resolvedAt = now;
        }
      }

      notifyUser(db, {
        userId: target.id,
        title: 'Password Reset · Nexora Technical Department',
        message:
          resolutionNote ||
          'Your account password has been reset by the Nexora Technical Department.',
        category: 'admin',
        actionScreen: 'account',
      });
      saveDatabase(db);

      sendToUser(target.id, {
        type: 'investor:updated',
        investor: sanitizeInvestor(target),
        notification: 'Technical Department updated your account password.',
      });
      sendToVisibleStaff(db, target, { type: 'admin:queue_updated' });

      res.json({ ok: true, user: sanitizeInvestor(target) });
    }
  );

  app.post(
    '/api/admin/password-requests/:id/dismiss',
    requireAuth,
    requireStaff,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.investor!;
      if (roleRank(actor.role) < 3) {
        res.status(403).json({
          error: 'Technical or Executive authorization is required.',
        });
        return;
      }

      const db = loadDatabase();
      const ticket = db.passwordResetRequests.find((r) => r.id === req.params.id);
      if (!ticket) {
        res.status(404).json({ error: 'Password request not found.' });
        return;
      }
      if (!isSystemOwner(actor) && isSystemOwnerEmail(ticket.email, db)) {
        res.status(404).json({ error: 'Password request not found.' });
        return;
      }
      const matched = db.investors.find(
        (u) =>
          (ticket.investorId && u.id === ticket.investorId) ||
          u.email.toLowerCase() === ticket.email.toLowerCase()
      );
      if (matched && !canViewerSeeUser(actor, matched)) {
        res.status(404).json({ error: 'Password request not found.' });
        return;
      }

      ticket.status = 'dismissed';
      ticket.resolvedByDepartment = 'Nexora Technical Department';
      ticket.resolvedAt = new Date().toISOString();
      saveDatabase(db);
      sendToVisibleStaff(db, matched ?? null, { type: 'admin:queue_updated' });
      res.json({ ok: true });
    }
  );

  // Delete an account strictly below caller (Master Admin can delete anyone except Master Admin)
  app.delete(
    '/api/admin/users/:id',
    requireAuth,
    requireStaff,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.investor!;
      if (roleRank(actor.role) < 3) {
        res.status(403).json({
          error: 'Department Officer or Executive Operations authorization is required.',
        });
        return;
      }

      const db = loadDatabase();
      const target = db.investors.find((u) => u.id === req.params.id);
      if (!target || !canViewerSeeUser(actor, target)) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }
      if (isSystemOwner(target)) {
        res.status(403).json({
          error: 'This protected operations account cannot be deleted.',
        });
        return;
      }

      db.investors = db.investors.filter((u) => u.id !== target.id);
      db.rentals = db.rentals.filter((r) => r.investorId !== target.id);
      db.transactions = db.transactions.filter((t) => t.investorId !== target.id);
      db.notifications = db.notifications.filter((n) => n.userId !== target.id);
      db.supportTickets = db.supportTickets.filter((t) => t.investorId !== target.id);
      db.passwordResetRequests = db.passwordResetRequests.filter(
        (pw) => pw.investorId !== target.id && pw.email.toLowerCase() !== target.email.toLowerCase()
      );
      saveDatabase(db);

      realtime?.onUserAccessChanged?.(target.id, target.role, true);
      sendToVisibleStaff(db, target, { type: 'admin:queue_updated' });
      res.json({ ok: true });
    }
  );

  // Assign Department Role & Suspend / Restore accounts strictly below caller
  app.patch(
    '/api/admin/users/:id/role',
    requireAuth,
    requireStaff,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.investor!;
      const actorRank = roleRank(actor.role);
      if (actorRank < 3) {
        res.status(403).json({
          error: 'Department Officer or Executive Operations authorization is required.',
        });
        return;
      }

      const body = req.body as Record<string, unknown>;
      const role = typeof body.role === 'string' ? (body.role.trim() as UserRole) : undefined;
      const departmentRaw =
        typeof body.department === 'string' ? (body.department.trim() as CorporateDepartment) : undefined;
      const accountStatus =
        typeof body.accountStatus === 'string'
          ? (body.accountStatus.trim() as AccountStatus)
          : undefined;

      const db = loadDatabase();
      const target = db.investors.find((u) => u.id === req.params.id);
      if (!target || !canViewerSeeUser(actor, target)) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }
      if (isSystemOwner(target)) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }

      if (role) {
        if (!ASSIGNABLE_ROLES.includes(role)) {
          res.status(400).json({ error: 'Invalid target role.' });
          return;
        }
        if (roleRank(role) >= actorRank) {
          res.status(403).json({
            error: 'You may only assign roles strictly below your own corporate rank.',
          });
          return;
        }
        target.role = role;
        if (role === 'investor') {
          target.department = undefined;
        } else {
          target.department =
            departmentRaw &&
            VALID_DEPARTMENTS.includes(departmentRaw) &&
            (isSystemOwner(actor) || departmentRaw !== 'Executive Operations')
              ? departmentRaw
              : departmentForRole(role);
        }
      } else if (
        departmentRaw &&
        VALID_DEPARTMENTS.includes(departmentRaw) &&
        target.role !== 'investor' &&
        (isSystemOwner(actor) || departmentRaw !== 'Executive Operations')
      ) {
        target.department = departmentRaw;
      }

      if (accountStatus) {
        if (accountStatus !== 'active' && accountStatus !== 'suspended') {
          res.status(400).json({ error: 'Invalid account status.' });
          return;
        }
        target.accountStatus = accountStatus;
        if (accountStatus === 'suspended') {
          revokeUserSessions(db, target.id);
        }
      }

      const deptLabel = target.department || 'Investor Access';
      notifyUser(db, {
        userId: target.id,
        title: `Department Access Updated · ${deptLabel}`,
        message: `Nexora Operations updated your account assignment to ${deptLabel} (${target.accountStatus}).`,
        category: 'admin',
        actionScreen: target.role === 'investor' ? 'mine' : 'admin',
      });
      saveDatabase(db);
      const sanitized = sanitizeInvestor(target);

      realtime?.onUserAccessChanged?.(
        target.id,
        target.role,
        target.accountStatus === 'suspended'
      );

      sendToUser(target.id, {
        type: 'investor:updated',
        investor: sanitized,
        notification: `Nexora Operations updated your assignment to ${deptLabel} (${target.accountStatus}).`,
      });
      sendToVisibleStaff(db, target, { type: 'admin:queue_updated' });

      res.json({ user: sanitized });
    }
  );

  // Master Admin ONLY: Edit Site Display Content & System Settings (effective system-wide immediately!)
  app.patch(
    '/api/admin/site-config',
    requireAuth,
    requireMasterAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as Record<string, unknown>;
      const db = loadDatabase();
      const cfg = db.siteConfig;

      const strField = (key: keyof typeof cfg, max = 300) => {
        if (typeof body[key] === 'string') {
          const v = (body[key] as string).trim();
          if (v.length > 0 || key === 'announcementBanner') {
            (cfg[key] as string) = v.slice(0, max);
          }
        }
      };

      strField('brandName', 50);
      strField('brandSubtitle', 50);
      strField('headquartersAddress', 160);
      strField('heroKicker', 60);
      strField('heroTitle', 90);
      strField('heroDescription', 360);
      strField('primaryCtaText', 40);
      strField('secondaryCtaText', 40);
      strField('announcementBanner', 220);
      strField('referralHeadline', 100);
      strField('referralDescription', 360);
      strField('footerNotice', 100);

      const heroImg = await persistMediaReference(validateSafeImageRef(body.heroImageUrl), 'site');
      if (heroImg) {
        cfg.heroImageUrl = heroImg;
      }

      if (body.activeHubsCount !== undefined) {
        const hubs = Math.floor(Number(body.activeHubsCount));
        if (Number.isFinite(hubs) && hubs >= 1 && hubs <= 500) {
          cfg.activeHubsCount = hubs;
        }
      }

      if (body.referralRewardRatePct !== undefined) {
        const pct = Number(body.referralRewardRatePct);
        if (Number.isFinite(pct) && pct >= 0.5 && pct <= 50) {
          cfg.referralRewardRatePct = Number(pct.toFixed(2));
        }
      }

      if (body.referralDoubleYieldDays !== undefined) {
        const days = Math.floor(Number(body.referralDoubleYieldDays));
        if (Number.isFinite(days) && days >= 1 && days <= 365) {
          cfg.referralDoubleYieldDays = days;
        }
      }

      if (body.withdrawFeePct !== undefined) {
        const feePct = Number(body.withdrawFeePct);
        if (Number.isFinite(feePct) && feePct >= 0 && feePct <= 90) {
          cfg.withdrawFeePct = Number(feePct.toFixed(2));
        }
      }

      if (body.dailyWithdrawLimit !== undefined) {
        const limit = Math.floor(Number(body.dailyWithdrawLimit));
        if (Number.isFinite(limit) && limit >= 1 && limit <= 50) {
          cfg.dailyWithdrawLimit = limit;
        }
      }

      if (body.withdrawProcessingDays !== undefined) {
        const pDays = Math.floor(Number(body.withdrawProcessingDays));
        if (Number.isFinite(pDays) && pDays >= 1 && pDays <= 30) {
          cfg.withdrawProcessingDays = pDays;
        }
      }

      if (body.minWithdrawUsd !== undefined) {
        const minW = Number(body.minWithdrawUsd);
        if (Number.isFinite(minW) && minW >= 1 && minW <= 10000) {
          cfg.minWithdrawUsd = Number(minW.toFixed(2));
        }
      }

      if (Array.isArray(body.howItWorksSteps) && body.howItWorksSteps.length >= 1) {
        cfg.howItWorksSteps = body.howItWorksSteps
          .slice(0, 6)
          .map((s: unknown) => {
            const step = s as { title?: unknown; body?: unknown };
            return {
              title: typeof step.title === 'string' ? step.title.trim().slice(0, 90) : '',
              body: typeof step.body === 'string' ? step.body.trim().slice(0, 420) : '',
            };
          })
          .filter((s) => s.title && s.body);
      }

      saveDatabase(db);
      broadcastAll({ type: 'site:updated', siteConfig: db.siteConfig });
      broadcastToStaff({ type: 'admin:queue_updated' });
      res.json({ siteConfig: db.siteConfig });
    }
  );

  // Master Admin ONLY: Edit Binance Coin Treasury Deposit Addresses & Network Fees
  app.patch(
    '/api/admin/crypto-coins',
    requireAuth,
    requireMasterAdmin,
    (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as Record<string, unknown>;
      const symbol = typeof body.symbol === 'string' ? body.symbol.trim() : '';
      const networkCode = typeof body.networkCode === 'string' ? body.networkCode.trim() : '';
      const depositAddress =
        typeof body.depositAddress === 'string' ? body.depositAddress.trim() : '';
      const memo = typeof body.memo === 'string' ? body.memo.trim() : undefined;
      const minDepositUsd = Number(body.minDepositUsd);
      const minWithdrawUsd = Number(body.minWithdrawUsd);
      const withdrawFeeUsd = Number(body.withdrawFeeUsd);

      const db = loadDatabase();
      const coin = db.cryptoCoins.find((c) => c.symbol === symbol);
      const net = coin?.networks.find((n) => n.networkCode === networkCode);
      if (!net) {
        res.status(404).json({ error: 'Selected coin or network was not found.' });
        return;
      }

      if (depositAddress) {
        const addrErr = validateNetworkAddress(net.networkCode, depositAddress);
        if (addrErr) {
          res.status(400).json({ error: addrErr });
          return;
        }
        net.depositAddress = depositAddress;
      }
      if (memo !== undefined) {
        net.memo = memo || undefined;
      }
      if (Number.isFinite(minDepositUsd) && minDepositUsd >= 1) {
        net.minDepositUsd = Number(minDepositUsd.toFixed(2));
      }
      if (Number.isFinite(minWithdrawUsd) && minWithdrawUsd >= 1) {
        net.minWithdrawUsd = Number(minWithdrawUsd.toFixed(2));
      }
      if (Number.isFinite(withdrawFeeUsd) && withdrawFeeUsd >= 0) {
        net.withdrawFeeUsd = Number(withdrawFeeUsd.toFixed(2));
      }

      saveDatabase(db);
      broadcastAll({ type: 'coins:updated', cryptoCoins: db.cryptoCoins });
      broadcastToStaff({ type: 'admin:queue_updated' });
      res.json({ cryptoCoins: db.cryptoCoins });
    }
  );

  // Master Admin ONLY: Robots Full CRUD (Create / Update / Delete)
  app.post(
    '/api/admin/robots',
    requireAuth,
    requireMasterAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as Record<string, unknown>;
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const modelCode = typeof body.modelCode === 'string' ? body.modelCode.trim().toUpperCase() : '';
      const category = VALID_ROBOT_CATEGORIES.includes(body.category as RobotCategory)
        ? (body.category as RobotCategory)
        : 'Warehouse & Logistics';
      const tagline = typeof body.tagline === 'string' ? body.tagline.trim() : '';
      const description = typeof body.description === 'string' ? body.description.trim() : tagline;
      const facilityHub = typeof body.facilityHub === 'string' ? body.facilityHub.trim() : 'Zurich Robotics Annex';
      const rentalPrice = Number(body.rentalPrice);
      const dailyReturnRate = Number(body.dailyReturnRate);
      const cycleDays = Math.floor(Number(body.cycleDays));
      const totalUnits = Math.floor(Number(body.totalUnits ?? 10));
      const availableUnits = Math.floor(Number(body.availableUnits ?? totalUnits));
      const imageUrl =
        (await persistMediaReference(validateSafeImageRef(body.imageUrl), 'robots')) ||
        '/src/assets/images/robot_logistics_amr_1795701350768.jpg';

      if (name.length < 3 || modelCode.length < 3 || tagline.length < 5) {
        res.status(400).json({ error: 'Provide robot name, model code, and tagline.' });
        return;
      }
      if (!Number.isFinite(rentalPrice) || rentalPrice < 50 || !Number.isFinite(dailyReturnRate) || dailyReturnRate <= 0 || cycleDays < 1) {
        res.status(400).json({ error: 'Enter valid price, daily rate %, and cycle days.' });
        return;
      }

      const db = loadDatabase();
      const referralBonusUsd =
        body.referralBonusUsd !== undefined && Number.isFinite(Number(body.referralBonusUsd))
          ? Number(Number(body.referralBonusUsd).toFixed(2))
          : Number(((rentalPrice * db.siteConfig.referralRewardRatePct) / 100).toFixed(2));

      const created: RobotMachine = {
        id: `nx-${crypto.randomUUID().slice(0, 8)}`,
        modelCode,
        name,
        category,
        tagline,
        description,
        imageUrl,
        rentalPrice: Number(rentalPrice.toFixed(2)),
        dailyReturnRate: Number(dailyReturnRate.toFixed(2)),
        cycleDays,
        availableUnits: Math.max(0, availableUnits),
        totalUnits: Math.max(1, totalUnits),
        facilityHub,
        referralBonusUsd,
        doubleYieldEligible: body.doubleYieldEligible !== false,
        specs: {
          neuralCore:
            typeof body.neuralCore === 'string' && body.neuralCore.trim()
              ? body.neuralCore.trim()
              : 'Nexora AI Core V4',
          autonomyLevel:
            typeof body.autonomyLevel === 'string' && body.autonomyLevel.trim()
              ? body.autonomyLevel.trim()
              : 'Level 4 Autonomous',
          payloadCapacity:
            typeof body.payloadCapacity === 'string' && body.payloadCapacity.trim()
              ? body.payloadCapacity.trim()
              : '45 kg continuous',
          uptimeSla: '99.4% verified',
        },
      };

      db.robots.unshift(created);
      saveDatabase(db);
      broadcastAll({
        type: 'fleet:updated',
        robots: db.robots,
        minDepositUsd: getMinActiveFleetPrice(db),
      });
      broadcastToStaff({ type: 'admin:queue_updated' });
      res.status(201).json({ robot: created });
    }
  );

  app.patch(
    '/api/admin/robots/:id',
    requireAuth,
    requireMasterAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as Record<string, unknown>;
      const db = loadDatabase();
      const robot = db.robots.find((r) => r.id === req.params.id);
      if (!robot) {
        res.status(404).json({ error: 'Robot machine not found.' });
        return;
      }

      if (typeof body.name === 'string' && body.name.trim().length >= 2) {
        robot.name = body.name.trim();
      }
      if (typeof body.modelCode === 'string' && body.modelCode.trim().length >= 2) {
        robot.modelCode = body.modelCode.trim().toUpperCase();
      }
      if (VALID_ROBOT_CATEGORIES.includes(body.category as RobotCategory)) {
        robot.category = body.category as RobotCategory;
      }
      if (typeof body.tagline === 'string' && body.tagline.trim().length >= 3) {
        robot.tagline = body.tagline.trim();
      }
      if (typeof body.description === 'string' && body.description.trim().length >= 3) {
        robot.description = body.description.trim();
      }
      if (typeof body.facilityHub === 'string' && body.facilityHub.trim().length >= 2) {
        robot.facilityHub = body.facilityHub.trim();
      }
      const nextImg = await persistMediaReference(validateSafeImageRef(body.imageUrl), 'robots');
      if (nextImg) {
        robot.imageUrl = nextImg;
      }
      if (body.rentalPrice !== undefined && Number(body.rentalPrice) >= 50) {
        robot.rentalPrice = Number(Number(body.rentalPrice).toFixed(2));
      }
      if (body.dailyReturnRate !== undefined && Number(body.dailyReturnRate) > 0) {
        robot.dailyReturnRate = Number(Number(body.dailyReturnRate).toFixed(2));
      }
      if (body.cycleDays !== undefined && Number(body.cycleDays) >= 1) {
        robot.cycleDays = Math.floor(Number(body.cycleDays));
      }
      if (body.availableUnits !== undefined && Number(body.availableUnits) >= 0) {
        robot.availableUnits = Math.floor(Number(body.availableUnits));
      }
      if (body.totalUnits !== undefined && Number(body.totalUnits) >= 1) {
        robot.totalUnits = Math.floor(Number(body.totalUnits));
      }
      if (body.referralBonusUsd !== undefined && Number(body.referralBonusUsd) >= 0) {
        robot.referralBonusUsd = Number(Number(body.referralBonusUsd).toFixed(2));
      }

      saveDatabase(db);
      broadcastAll({
        type: 'fleet:updated',
        robots: db.robots,
        minDepositUsd: getMinActiveFleetPrice(db),
      });
      broadcastToStaff({ type: 'admin:queue_updated' });
      res.json({ robot });
    }
  );

  app.delete(
    '/api/admin/robots/:id',
    requireAuth,
    requireMasterAdmin,
    (req: AuthenticatedRequest, res: Response) => {
      const db = loadDatabase();
      const idx = db.robots.findIndex((r) => r.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Robot machine not found.' });
        return;
      }
      db.robots.splice(idx, 1);
      saveDatabase(db);
      broadcastAll({
        type: 'fleet:updated',
        robots: db.robots,
        minDepositUsd: getMinActiveFleetPrice(db),
      });
      broadcastToStaff({ type: 'admin:queue_updated' });
      res.json({ ok: true });
    }
  );

  // Admin / Master Admin: Dispatches / Fleet News Full CRUD
  app.post(
    '/api/admin/dispatches',
    requireAuth,
    requireStaff,
    async (req: AuthenticatedRequest, res: Response) => {
      if (roleRank(req.investor!.role) < 3) {
        res.status(403).json({
          error: 'Department Officer or Executive Operations authorization is required to publish dispatches.',
        });
        return;
      }
      const body = req.body as Record<string, unknown>;
      const category = typeof body.category === 'string' ? body.category.trim() : 'Deployment';
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const summary = typeof body.summary === 'string' ? body.summary.trim() : '';
      const imageUrl = await persistMediaReference(
        validateSafeImageRef(body.imageUrl),
        'dispatches'
      );

      if (title.length < 4 || summary.length < 8) {
        res.status(400).json({ error: 'Provide a clear title and summary for the dispatch.' });
        return;
      }

      const db = loadDatabase();
      const dispatch: FleetDispatch = {
        id: `disp-${crypto.randomUUID().slice(0, 6)}`,
        category: category || 'Deployment',
        publishedAt: new Intl.DateTimeFormat('en-US', {
          month: 'short',
          year: 'numeric',
        }).format(new Date()),
        title,
        summary,
        imageUrl: imageUrl || '/src/assets/images/hero_robotics_floor_1795701351020.jpg',
      };
      db.dispatches.unshift(dispatch);
      saveDatabase(db);

      broadcastAll({ type: 'dispatches:updated', dispatches: db.dispatches });
      broadcastToStaff({ type: 'admin:queue_updated' });
      res.status(201).json({ dispatch });
    }
  );

  app.patch(
    '/api/admin/dispatches/:id',
    requireAuth,
    requireStaff,
    async (req: AuthenticatedRequest, res: Response) => {
      if (roleRank(req.investor!.role) < 3) {
        res.status(403).json({
          error: 'Department Officer or Executive Operations authorization is required to edit dispatches.',
        });
        return;
      }
      const body = req.body as Record<string, unknown>;
      const db = loadDatabase();
      const dispatch = db.dispatches.find((d) => d.id === req.params.id);
      if (!dispatch) {
        res.status(404).json({ error: 'Dispatch not found.' });
        return;
      }
      if (typeof body.category === 'string' && body.category.trim()) {
        dispatch.category = body.category.trim();
      }
      if (typeof body.title === 'string' && body.title.trim().length >= 4) {
        dispatch.title = body.title.trim();
      }
      if (typeof body.summary === 'string' && body.summary.trim().length >= 8) {
        dispatch.summary = body.summary.trim();
      }
      const nextImg = await persistMediaReference(
        validateSafeImageRef(body.imageUrl),
        'dispatches'
      );
      if (nextImg) {
        dispatch.imageUrl = nextImg;
      }
      saveDatabase(db);
      broadcastAll({ type: 'dispatches:updated', dispatches: db.dispatches });
      broadcastToStaff({ type: 'admin:queue_updated' });
      res.json({ dispatch });
    }
  );

  app.delete(
    '/api/admin/dispatches/:id',
    requireAuth,
    requireMasterAdmin,
    (req: AuthenticatedRequest, res: Response) => {
      const db = loadDatabase();
      const idx = db.dispatches.findIndex((d) => d.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Dispatch not found.' });
        return;
      }
      db.dispatches.splice(idx, 1);
      saveDatabase(db);
      broadcastAll({ type: 'dispatches:updated', dispatches: db.dispatches });
      broadcastToStaff({ type: 'admin:queue_updated' });
      res.json({ ok: true });
    }
  );

  // Master Admin ONLY: Edit or Cancel any Rental Contract
  app.patch(
    '/api/admin/rentals/:id',
    requireAuth,
    requireMasterAdmin,
    (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as Record<string, unknown>;
      const db = loadDatabase();
      const rental = db.rentals.find((r) => r.id === req.params.id);
      if (!rental) {
        res.status(404).json({ error: 'Rental contract not found.' });
        return;
      }

      if (body.yieldMultiplier !== undefined) {
        const mult = Number(body.yieldMultiplier);
        if (Number.isFinite(mult) && mult >= 1 && mult <= 5) {
          syncRentalMultiplier(rental, mult);
        }
      }
      if (body.status === 'active' || body.status === 'completed') {
        rental.status = body.status;
      }
      if (body.simulatedDaysAdd !== undefined) {
        const add = Number(body.simulatedDaysAdd);
        if (Number.isFinite(add) && add > 0 && add <= 60) {
          rental.simulatedDaysElapsed += add;
        }
      }

      saveDatabase(db);
      const rentalOwner = db.investors.find((u) => u.id === rental.investorId) || null;
      sendToUser(rental.investorId, { type: 'rentals:refresh' });
      sendToVisibleStaff(db, rentalOwner, { type: 'admin:queue_updated' });
      res.json({ rental: enrichRental(rental) });
    }
  );

  app.delete(
    '/api/admin/rentals/:id',
    requireAuth,
    requireMasterAdmin,
    (req: AuthenticatedRequest, res: Response) => {
      const db = loadDatabase();
      const idx = db.rentals.findIndex((r) => r.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Rental contract not found.' });
        return;
      }
      const [removed] = db.rentals.splice(idx, 1);
      const robot = db.robots.find((r) => r.id === removed.robotId);
      if (robot && removed.status === 'active') {
        robot.availableUnits += removed.quantity;
      }
      saveDatabase(db);
      const rentalOwner = db.investors.find((u) => u.id === removed.investorId) || null;
      sendToUser(removed.investorId, { type: 'rentals:refresh' });
      broadcastAll({
        type: 'fleet:updated',
        robots: db.robots,
        minDepositUsd: getMinActiveFleetPrice(db),
      });
      sendToVisibleStaff(db, rentalOwner, { type: 'admin:queue_updated' });
      res.json({ ok: true });
    }
  );

  // Master Admin ONLY: Delete transaction record
  app.delete(
    '/api/admin/transactions/:id',
    requireAuth,
    requireMasterAdmin,
    (req: AuthenticatedRequest, res: Response) => {
      const db = loadDatabase();
      const idx = db.transactions.findIndex((t) => t.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Transaction not found.' });
        return;
      }
      const [removedTx] = db.transactions.splice(idx, 1);
      saveDatabase(db);
      const txOwner = db.investors.find((u) => u.id === removedTx.investorId) || null;
      sendToVisibleStaff(db, txOwner, { type: 'admin:queue_updated' });
      res.json({ ok: true });
    }
  );

  // Broadcast live notification to downward-visible accounts or targeted user
  app.post(
    '/api/admin/notifications',
    requireAuth,
    requireStaff,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.investor!;
      if (roleRank(actor.role) < 3) {
        res.status(403).json({ error: 'Department Officer or Executive authorization required.' });
        return;
      }
      const body = req.body as Record<string, unknown>;
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const message = typeof body.message === 'string' ? body.message.trim() : '';
      const targetUserId = typeof body.userId === 'string' ? body.userId.trim() : 'all';

      if (title.length < 3 || message.length < 5) {
        res.status(400).json({ error: 'Enter a notification title and message.' });
        return;
      }

      const db = loadDatabase();
      const visibleUsers = visibleUsersForViewer(db, actor);
      const recipients =
        targetUserId === 'all'
          ? visibleUsers
          : visibleUsers.filter((u) => u.id === targetUserId);

      if (recipients.length === 0) {
        res.status(404).json({ error: 'Target recipient not found.' });
        return;
      }

      for (const user of recipients) {
        notifyUser(db, {
          userId: user.id,
          title,
          message,
          category: 'admin',
          actionScreen: 'home' as unknown as AppNotification['actionScreen'],
        });
      }
      saveDatabase(db);
      res.status(201).json({ sentCount: recipients.length });
    }
  );

  // Admin / Master Admin: Credit +24h operating cycle to active user rentals
  app.post(
    '/api/admin/rentals/advance-all',
    requireAuth,
    requireMasterAdmin,
    (_req: AuthenticatedRequest, res: Response) => {
      const db = loadDatabase();
      let updated = 0;
      for (const r of db.rentals) {
        if (r.status === 'active') {
          const enriched = enrichRental(r);
          if (enriched.daysElapsed < r.cycleDays) {
            r.simulatedDaysElapsed += 1;
            updated += 1;
          }
        }
      }
      saveDatabase(db);
      broadcastAll({ type: 'rentals:refresh' });
      broadcastToStaff({ type: 'admin:queue_updated' });
      res.json({ ok: true, updated });
    }
  );

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled API error:', err);
    if (res.headersSent) {
      return;
    }
    const status =
      typeof (err as { status?: unknown })?.status === 'number'
        ? (err as { status: number }).status
        : 500;
    const message =
      status < 500 && err instanceof Error
        ? err.message
        : 'An unexpected server error occurred. Please try again.';
    res.status(status).json({ error: message });
  });

  return app;
}

export {
  canViewerSeeUser,
  isSystemOwner,
  parseCookies,
  SESSION_COOKIE,
};
