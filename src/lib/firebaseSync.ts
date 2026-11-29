import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  writeBatch,
  type WriteBatch,
} from 'firebase/firestore';
import { exportAdminDatabase, importAdminDatabase } from './api.ts';
import { db, handleFirestoreError, OperationType, OWNER_ADMIN_EMAIL } from './firebase.ts';
import type {
  AppNotification,
  BinanceCoinConfig,
  FleetDispatch,
  InvestorProfile,
  MachineRental,
  PasswordResetRequest,
  RobotMachine,
  SiteConfig,
  SupportMessage,
  SupportTicket,
  WalletTransaction,
} from '../types.ts';

export interface StoredInvestorSnapshot extends InvestorProfile {
  passwordHash: string;
  passwordSalt: string;
}

export interface ServerDatabaseSnapshot {
  investors: StoredInvestorSnapshot[];
  robots: RobotMachine[];
  rentals: MachineRental[];
  transactions: WalletTransaction[];
  dispatches: FleetDispatch[];
  notifications: AppNotification[];
  passwordResetRequests: PasswordResetRequest[];
  supportTickets: SupportTicket[];
  cryptoCoins: BinanceCoinConfig[];
  siteConfig: SiteConfig;
}

interface BatchOp {
  ref: ReturnType<typeof doc>;
  kind: 'set' | 'delete';
  data?: Record<string, unknown>;
  merge?: boolean;
}

const DEFAULT_ROBOT_SPECS = {
  neuralCore: 'Nexora Embodied AI v4',
  autonomyLevel: 'Level 4 Autonomous',
  payloadCapacity: 'Fleet Standard',
  uptimeSla: '99.4% Active Shift',
};

const MAX_STR = 290_000;
const syncedHashCache = new Map<string, string>();
const knownExistsCache = new Set<string>();
let currentMetaRevision = 0;

function safeId(raw: string): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || 'unknown';
}

function clampStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.length > maxLen ? val.slice(0, maxLen) : val;
}

function optClampStr(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      out[k] = v.map((item) =>
        item && typeof item === 'object' && !Array.isArray(item)
          ? stripUndefined(item as Record<string, unknown>)
          : item
      );
    } else if (v && typeof v === 'object' && !(v instanceof Date)) {
      const proto = Object.getPrototypeOf(v);
      if (proto === Object.prototype || proto === null) {
        out[k] = stripUndefined(v as Record<string, unknown>);
      } else {
        out[k] = v;
      }
    } else {
      out[k] = v;
    }
  }
  return out;
}

function stableHash(val: unknown): string {
  try {
    return JSON.stringify(val);
  } catch {
    return String(Date.now());
  }
}

async function commitOpsInBatches(ops: BatchOp[]): Promise<void> {
  const CHUNK_SIZE = 380;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const slice = ops.slice(i, i + CHUNK_SIZE);
    const batch: WriteBatch = writeBatch(db);
    for (const op of slice) {
      if (op.kind === 'delete') {
        batch.delete(op.ref);
      } else if (op.data) {
        if (op.merge) {
          batch.set(op.ref, op.data, { merge: true });
        } else {
          batch.set(op.ref, op.data);
        }
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, slice[0]?.ref.path ?? 'batch');
    }
  }
}

export async function isFirebaseAdminUser(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  const email = (user.email || '').trim().toLowerCase();
  if (email === OWNER_ADMIN_EMAIL) return true;
  try {
    const adminSnap = await getDoc(doc(db, 'admins', user.uid));
    return adminSnap.exists();
  } catch {
    return false;
  }
}

function mapSiteConfigToDoc(cfg: SiteConfig): Record<string, unknown> {
  return stripUndefined({
    id: 'primary',
    brandName: clampStr(cfg.brandName || 'Nexora AI', 80),
    brandSubtitle: clampStr(cfg.brandSubtitle || 'Robotics Fleet', 120),
    headquartersAddress: clampStr(cfg.headquartersAddress || '', 240),
    heroKicker: clampStr(cfg.heroKicker || '', 120),
    heroTitle: clampStr(cfg.heroTitle || '', 160),
    heroDescription: clampStr(cfg.heroDescription || '', 1200),
    heroImageUrl: clampStr(cfg.heroImageUrl || '', 1000),
    primaryCtaText: clampStr(cfg.primaryCtaText || 'Browse Robots', 80),
    secondaryCtaText: clampStr(cfg.secondaryCtaText || 'How it works', 80),
    activeHubsCount: Number(cfg.activeHubsCount ?? 6),
    announcementBanner: clampStr(cfg.announcementBanner || '', 500),
    referralHeadline: clampStr(cfg.referralHeadline || '', 200),
    referralDescription: clampStr(cfg.referralDescription || '', 1000),
    referralRewardRatePct: Number(cfg.referralRewardRatePct ?? 5.5),
    referralDoubleYieldDays: Number(cfg.referralDoubleYieldDays ?? 7),
    withdrawFeePct: Math.min(90, Math.max(0, Number(cfg.withdrawFeePct ?? 27))),
    dailyWithdrawLimit: Math.max(1, Number(cfg.dailyWithdrawLimit ?? 3)),
    withdrawProcessingDays: Math.max(1, Number(cfg.withdrawProcessingDays ?? 2)),
    minWithdrawUsd: Math.max(1, Number(cfg.minWithdrawUsd ?? 50)),
    footerNotice: clampStr(cfg.footerNotice || '', 200),
    howItWorksSteps: Array.isArray(cfg.howItWorksSteps)
      ? cfg.howItWorksSteps.slice(0, 10).map((s) => ({
          title: clampStr(s.title, 200),
          body: clampStr(s.body, 1000),
        }))
      : [],
  });
}

function mapRobotToDoc(r: RobotMachine): Record<string, unknown> {
  return stripUndefined({
    id: safeId(r.id),
    name: clampStr(r.name, 140),
    modelCode: clampStr(r.modelCode, 64),
    category: clampStr(r.category, 80),
    tagline: clampStr(r.tagline, 240),
    description: clampStr(r.description, 2000),
    facilityHub: clampStr(r.facilityHub, 120),
    rentalPrice: Math.max(1, Number(r.rentalPrice ?? 1)),
    dailyReturnRate: Math.max(0, Number(r.dailyReturnRate ?? 0)),
    cycleDays: Math.max(1, Number(r.cycleDays ?? 1)),
    totalUnits: Math.max(0, Number(r.totalUnits ?? 0)),
    availableUnits: Math.max(0, Number(r.availableUnits ?? 0)),
    referralBonusUsd:
      typeof r.referralBonusUsd === 'number' ? Number(r.referralBonusUsd) : undefined,
    imageUrl: clampStr(r.imageUrl || '', MAX_STR),
  });
}

function mapDispatchToDoc(d: FleetDispatch): Record<string, unknown> {
  return stripUndefined({
    id: safeId(d.id),
    category: clampStr(d.category || 'Deployment', 64),
    publishedAt: clampStr(d.publishedAt || 'Nov 2026', 64),
    title: clampStr(d.title || 'Fleet Update', 240),
    summary: clampStr(d.summary || 'Nexora AI fleet operational dispatch.', 2000),
    imageUrl: optClampStr(d.imageUrl, MAX_STR),
  });
}

function mapCryptoCoinToDoc(c: BinanceCoinConfig): Record<string, unknown> {
  return stripUndefined({
    id: safeId(c.symbol),
    symbol: clampStr(c.symbol, 24),
    name: clampStr(c.name, 80),
    networks: Array.isArray(c.networks)
      ? c.networks.slice(0, 12).map((n) => stripUndefined({ ...n }))
      : [],
  });
}

function mapInvestorToDoc(inv: StoredInvestorSnapshot): Record<string, unknown> {
  const safeVerification = inv.verification
    ? stripUndefined({
        ...inv.verification,
        frontImageUrl: clampStr(inv.verification.frontImageUrl || '', MAX_STR),
        backOrSelfieUrl: clampStr(inv.verification.backOrSelfieUrl || '', MAX_STR),
        financialProofUrl: optClampStr(inv.verification.financialProofUrl, MAX_STR),
      })
    : undefined;

  return stripUndefined({
    id: safeId(inv.id),
    firebaseUid: clampStr(inv.firebaseUid || '', 128),
    role: inv.role,
    department: optClampStr(inv.department, 80),
    accountStatus: inv.accountStatus,
    fullName: clampStr(inv.fullName || 'Investor', 120),
    email: clampStr(inv.email, 160),
    phone: clampStr(inv.phone || '', 48),
    companyName: clampStr(inv.companyName || 'Personal Portfolio', 160),
    country: clampStr(inv.country || 'Global', 80),
    city: optClampStr(inv.city, 80),
    avatarUrl: optClampStr(inv.avatarUrl, MAX_STR),
    investorType: clampStr(inv.investorType || 'Individual Investor', 64),
    kycStatus: inv.kycStatus,
    verification: safeVerification,
    walletBalance: Math.max(0, Number(inv.walletBalance ?? 0)),
    heldBalance: Math.max(0, Number(inv.heldBalance ?? 0)),
    totalDeposited: Math.max(0, Number(inv.totalDeposited ?? 0)),
    totalWithdrawn: Math.max(0, Number(inv.totalWithdrawn ?? 0)),
    totalYieldCollected: Math.max(0, Number(inv.totalYieldCollected ?? 0)),
    referralCode: clampStr(inv.referralCode || 'NXR000', 32),
    referredByUserId: optClampStr(inv.referredByUserId, 128),
    referredByCode: optClampStr(inv.referredByCode, 32),
    referredByName: optClampStr(inv.referredByName, 120),
    referralBonusEarned: Math.max(0, Number(inv.referralBonusEarned ?? 0)),
    doubleYieldActiveUntil: optClampStr(inv.doubleYieldActiveUntil, 64),
    hasApprovedDeposit: Boolean(inv.hasApprovedDeposit),
    createdByUserId: optClampStr(inv.createdByUserId, 128),
    registeredAt: clampStr(inv.createdAt || new Date().toISOString(), 64),
  });
}

function mapCredentialToDoc(inv: StoredInvestorSnapshot): Record<string, unknown> {
  return stripUndefined({
    id: safeId(inv.id),
    passwordHash: clampStr(inv.passwordHash, 256),
    passwordSalt: clampStr(inv.passwordSalt, 128),
  });
}

function mapRentalToDoc(
  r: MachineRental,
  uidByInvestorId: Map<string, string>
): Record<string, unknown> {
  const safeRentedAt = r.rentedAt || new Date().toISOString();
  return stripUndefined({
    id: safeId(r.id),
    investorId: safeId(r.investorId),
    firebaseUid: clampStr(r.firebaseUid || uidByInvestorId.get(r.investorId) || '', 128),
    robotId: clampStr(r.robotId || 'nx-unit', 128),
    robotName: clampStr(r.robotName, 160),
    robotModelCode: clampStr(r.robotModelCode, 64),
    robotImageUrl: clampStr(r.robotImageUrl || '', MAX_STR),
    quantity: Math.max(1, Number(r.quantity ?? 1)),
    unitPrice: Math.max(0, Number(r.unitPrice ?? 0)),
    totalCost: Math.max(0, Number(r.totalCost ?? 0)),
    dailyReturnRate: Math.max(0, Number(r.dailyReturnRate ?? 0)),
    dailyPayout: Math.max(0, Number(r.dailyPayout ?? 0)),
    cycleDays: Math.max(1, Number(r.cycleDays ?? 1)),
    yieldMultiplier: Math.max(1, Number(r.yieldMultiplier ?? 1)),
    accruedYieldCarry: Math.max(0, Number(r.accruedYieldCarry ?? 0)),
    accrualAnchorAt: clampStr(r.accrualAnchorAt || safeRentedAt, 64),
    status: r.status,
    rentedAt: clampStr(safeRentedAt, 64),
    lastCollectedAt: clampStr(r.lastClaimedAt || safeRentedAt, 64),
    collectedYield: Math.max(0, Number(r.collectedYield ?? 0)),
    simulatedDaysElapsed: Math.max(0, Number(r.simulatedDaysElapsed ?? 0)),
  });
}

function mapTransactionToDoc(
  tx: WalletTransaction,
  uidByInvestorId: Map<string, string>
): Record<string, unknown> {
  return stripUndefined({
    id: safeId(tx.id),
    investorId: safeId(tx.investorId),
    firebaseUid: clampStr(tx.firebaseUid || uidByInvestorId.get(tx.investorId) || '', 128),
    investorName: clampStr(tx.investorName || '', 120),
    investorEmail: clampStr(tx.investorEmail || '', 160),
    type: tx.type,
    amount: Math.max(0, Number(tx.amount ?? 0)),
    netAmount: typeof tx.netAmount === 'number' ? Math.max(0, tx.netAmount) : undefined,
    feeAmount: typeof tx.ruleFeeUsd === 'number' ? Math.max(0, tx.ruleFeeUsd) : undefined,
    feePct: typeof tx.feePct === 'number' ? Math.max(0, tx.feePct) : undefined,
    coinSymbol: optClampStr(tx.coinSymbol, 24),
    networkCode: optClampStr(tx.networkCode, 32),
    walletAddress: optClampStr(tx.walletAddress, 200),
    memo: optClampStr(tx.memo, 120),
    txHash: optClampStr(tx.txHash, 200),
    receiptImageUrl: optClampStr(tx.receiptImageUrl, MAX_STR),
    status: tx.status,
    reference: clampStr(tx.reference || '', 400),
    reviewedBy: optClampStr(tx.reviewedBy, 120),
    reviewedAt: optClampStr(tx.reviewedAt, 64),
    recordedAt: clampStr(tx.createdAt || new Date().toISOString(), 64),
  });
}

function mapTicketToDoc(
  t: SupportTicket,
  uidByInvestorId: Map<string, string>
): Record<string, unknown> {
  const safeOpenedAt = t.createdAt || new Date().toISOString();
  return stripUndefined({
    id: safeId(t.id),
    investorId: safeId(t.investorId),
    firebaseUid: clampStr(t.firebaseUid || uidByInvestorId.get(t.investorId) || '', 128),
    investorName: clampStr(t.investorName || '', 120),
    investorEmail: clampStr(t.investorEmail || '', 160),
    investorAvatarUrl: optClampStr(t.investorAvatarUrl, MAX_STR),
    subject: clampStr(t.subject || 'Support Inquiry', 240),
    category: clampStr(t.category || 'General Inquiry', 80),
    status: t.status,
    assignedDepartment: clampStr(t.assignedDepartment || 'Support Department', 80),
    openedAt: clampStr(safeOpenedAt, 64),
    lastActivityAt: clampStr(t.updatedAt || safeOpenedAt, 64),
  });
}

function mapSupportMessageToDoc(
  m: SupportMessage,
  ticketOwnerUid: string
): Record<string, unknown> {
  return stripUndefined({
    id: safeId(m.id),
    ticketOwnerUid: clampStr(ticketOwnerUid, 128),
    senderId: clampStr(m.senderId, 128),
    senderName: clampStr(m.senderName, 120),
    senderRole: clampStr(m.senderRole, 32),
    senderDepartment: optClampStr(m.senderDepartment, 80),
    isStaff: Boolean(m.isStaff),
    body: clampStr(m.body || '', 2500),
    imageUrl: optClampStr(m.imageUrl, MAX_STR),
    sentAt: clampStr(m.createdAt || new Date().toISOString(), 64),
  });
}

function mapNotificationToDoc(
  n: AppNotification,
  uidByInvestorId: Map<string, string>
): Record<string, unknown> {
  return stripUndefined({
    id: safeId(n.id),
    userId: safeId(n.userId),
    firebaseUid: clampStr(n.firebaseUid || uidByInvestorId.get(n.userId) || '', 128),
    title: clampStr(n.title || '', 200),
    message: clampStr(n.message || '', 1200),
    category: clampStr(n.category || 'system', 40),
    read: Boolean(n.read),
    actionScreen: optClampStr(n.actionScreen, 40),
    recordedAt: clampStr(n.createdAt, 64),
  });
}

function mapPasswordResetToDoc(p: PasswordResetRequest): Record<string, unknown> {
  return stripUndefined({
    id: safeId(p.id),
    email: clampStr(p.email, 160),
    investorId: optClampStr(p.investorId, 128),
    investorName: optClampStr(p.investorName, 120),
    note: optClampStr(p.note, 400),
    status: p.status,
    resolvedByDepartment: optClampStr(p.resolvedByDepartment, 120),
    resolvedAt: optClampStr(p.resolvedAt, 64),
    requestedAt: clampStr(p.createdAt, 64),
  });
}

function enqueueUpsertCollection(
  ops: BatchOp[],
  collectionName: string,
  items: Array<{ docId: string; payload: Record<string, unknown> }>,
  existingIds?: Set<string>,
  pruneMissing = true
): number {
  let changed = 0;
  const targetIds = new Set<string>();
  for (const item of items) {
    const docId = safeId(item.docId);
    targetIds.add(docId);
    const cacheKey = `${collectionName}/${docId}`;
    const hash = stableHash(item.payload);
    const exists = existingIds ? existingIds.has(docId) : knownExistsCache.has(cacheKey);
    if (exists) {
      knownExistsCache.add(cacheKey);
    }
    if (syncedHashCache.get(cacheKey) === hash && exists) {
      continue;
    }
    const ref = doc(db, collectionName, docId);
    const data = exists
      ? { ...item.payload, updatedAt: serverTimestamp() }
      : { ...item.payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
    ops.push({ ref, kind: 'set', data, merge: exists });
    syncedHashCache.set(cacheKey, hash);
    knownExistsCache.add(cacheKey);
    changed += 1;
  }

  if (pruneMissing && existingIds) {
    for (const oldId of existingIds) {
      if (!targetIds.has(oldId)) {
        ops.push({ ref: doc(db, collectionName, oldId), kind: 'delete' });
        syncedHashCache.delete(`${collectionName}/${oldId}`);
        knownExistsCache.delete(`${collectionName}/${oldId}`);
        changed += 1;
      }
    }
  }

  return changed;
}

async function fetchExistingIds(collectionName: string): Promise<Set<string>> {
  try {
    const snap = await getDocs(collection(db, collectionName));
    const ids = new Set<string>();
    snap.forEach((d) => {
      ids.add(d.id);
      knownExistsCache.add(`${collectionName}/${d.id}`);
    });
    return ids;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, collectionName);
  }
}

export async function syncDatabaseSnapshotToFirestore(
  snapshot: ServerDatabaseSnapshot,
  adminEmail: string,
  options?: { fullScan?: boolean }
): Promise<{ syncedOps: number; revision: number }> {
  const uidByInvestorId = new Map<string, string>();
  for (const inv of snapshot.investors) {
    if (inv.firebaseUid) {
      uidByInvestorId.set(safeId(inv.id), inv.firebaseUid);
    }
  }

  const shouldScanExisting = options?.fullScan || !knownExistsCache.has('vault_meta/primary');
  const existingByCollection: Record<string, Set<string>> = {};

  if (shouldScanExisting) {
    const collectionNames = [
      'site_config',
      'robots',
      'dispatches',
      'crypto_coins',
      'investors',
      'investor_credentials',
      'rentals',
      'transactions',
      'support_tickets',
      'notifications',
      'password_resets',
      'vault_meta',
    ];
    const results = await Promise.all(collectionNames.map((name) => fetchExistingIds(name)));
    collectionNames.forEach((name, idx) => {
      existingByCollection[name] = results[idx];
    });
  }

  const ops: BatchOp[] = [];
  let totalChanged = 0;

  totalChanged += enqueueUpsertCollection(
    ops,
    'site_config',
    [{ docId: 'primary', payload: mapSiteConfigToDoc(snapshot.siteConfig) }],
    existingByCollection.site_config,
    false
  );

  totalChanged += enqueueUpsertCollection(
    ops,
    'robots',
    snapshot.robots.map((r) => ({ docId: r.id, payload: mapRobotToDoc(r) })),
    existingByCollection.robots,
    Boolean(existingByCollection.robots)
  );

  totalChanged += enqueueUpsertCollection(
    ops,
    'dispatches',
    snapshot.dispatches.map((d) => ({ docId: d.id, payload: mapDispatchToDoc(d) })),
    existingByCollection.dispatches,
    Boolean(existingByCollection.dispatches)
  );

  totalChanged += enqueueUpsertCollection(
    ops,
    'crypto_coins',
    snapshot.cryptoCoins.map((c) => ({ docId: c.symbol, payload: mapCryptoCoinToDoc(c) })),
    existingByCollection.crypto_coins,
    Boolean(existingByCollection.crypto_coins)
  );

  totalChanged += enqueueUpsertCollection(
    ops,
    'investors',
    snapshot.investors.map((inv) => ({ docId: inv.id, payload: mapInvestorToDoc(inv) })),
    existingByCollection.investors,
    Boolean(existingByCollection.investors)
  );

  totalChanged += enqueueUpsertCollection(
    ops,
    'investor_credentials',
    snapshot.investors
      .filter((inv) => Boolean(inv.passwordHash && inv.passwordSalt))
      .map((inv) => ({ docId: inv.id, payload: mapCredentialToDoc(inv) })),
    existingByCollection.investor_credentials,
    Boolean(existingByCollection.investor_credentials)
  );

  totalChanged += enqueueUpsertCollection(
    ops,
    'rentals',
    snapshot.rentals.map((r) => ({
      docId: r.id,
      payload: mapRentalToDoc(r, uidByInvestorId),
    })),
    existingByCollection.rentals,
    Boolean(existingByCollection.rentals)
  );

  totalChanged += enqueueUpsertCollection(
    ops,
    'transactions',
    snapshot.transactions.map((t) => ({
      docId: t.id,
      payload: mapTransactionToDoc(t, uidByInvestorId),
    })),
    existingByCollection.transactions,
    Boolean(existingByCollection.transactions)
  );

  totalChanged += enqueueUpsertCollection(
    ops,
    'support_tickets',
    snapshot.supportTickets.map((t) => ({
      docId: t.id,
      payload: mapTicketToDoc(t, uidByInvestorId),
    })),
    existingByCollection.support_tickets,
    Boolean(existingByCollection.support_tickets)
  );

  // Commit parent ticket documents before subcollection messages so exists()/get() rules succeed
  const messageOps: BatchOp[] = [];
  for (const ticket of snapshot.supportTickets) {
    const ticketId = safeId(ticket.id);
    const ownerUid = clampStr(
      ticket.firebaseUid || uidByInvestorId.get(ticket.investorId) || '',
      128
    );
    const subCol = `support_tickets/${ticketId}/messages`;
    for (const msg of ticket.messages || []) {
      const msgId = safeId(msg.id);
      const cacheKey = `${subCol}/${msgId}`;
      const payload = mapSupportMessageToDoc(msg, ownerUid);
      const hash = stableHash(payload);
      const exists = knownExistsCache.has(cacheKey);
      if (syncedHashCache.get(cacheKey) === hash && exists) continue;
      messageOps.push({
        ref: doc(db, 'support_tickets', ticketId, 'messages', msgId),
        kind: 'set',
        data: exists
          ? { ...payload, updatedAt: serverTimestamp() }
          : { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
        merge: exists,
      });
      syncedHashCache.set(cacheKey, hash);
      knownExistsCache.add(cacheKey);
      totalChanged += 1;
    }
  }

  totalChanged += enqueueUpsertCollection(
    ops,
    'notifications',
    snapshot.notifications.slice(0, 300).map((n) => ({
      docId: n.id,
      payload: mapNotificationToDoc(n, uidByInvestorId),
    })),
    existingByCollection.notifications,
    Boolean(existingByCollection.notifications)
  );

  totalChanged += enqueueUpsertCollection(
    ops,
    'password_resets',
    snapshot.passwordResetRequests.map((p) => ({
      docId: p.id,
      payload: mapPasswordResetToDoc(p),
    })),
    existingByCollection.password_resets,
    Boolean(existingByCollection.password_resets)
  );

  if (totalChanged === 0 && knownExistsCache.has('vault_meta/primary')) {
    return { syncedOps: 0, revision: currentMetaRevision };
  }

  const nextRevision = Math.max(Date.now(), currentMetaRevision + 1);
  const metaExists = Boolean(
    existingByCollection.vault_meta?.has('primary') || knownExistsCache.has('vault_meta/primary')
  );
  const metaPayload = {
    id: 'primary',
    schemaVersion: 1,
    revision: nextRevision,
    investorsCount: snapshot.investors.length,
    robotsCount: snapshot.robots.length,
    rentalsCount: snapshot.rentals.length,
    transactionsCount: snapshot.transactions.length,
    ticketsCount: snapshot.supportTickets.length,
    lastSyncedByEmail: clampStr(adminEmail, 160),
  };
  const metaOp: BatchOp = {
    ref: doc(db, 'vault_meta', 'primary'),
    kind: 'set',
    data: metaExists
      ? { ...metaPayload, updatedAt: serverTimestamp() }
      : { ...metaPayload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
    merge: metaExists,
  };

  if (ops.length > 0) {
    await commitOpsInBatches(ops);
  }
  if (messageOps.length > 0) {
    await commitOpsInBatches(messageOps);
  }
  await commitOpsInBatches([metaOp]);

  knownExistsCache.add('vault_meta/primary');
  currentMetaRevision = nextRevision;

  try {
    window.localStorage.setItem('nexora_fs_revision', String(nextRevision));
  } catch {
    // Ignore storage quota errors
  }

  return { syncedOps: ops.length + messageOps.length + 1, revision: nextRevision };
}

async function readFullSnapshotFromFirestore(
  fallback: ServerDatabaseSnapshot
): Promise<ServerDatabaseSnapshot> {
  const [
    siteSnap,
    robotsSnap,
    dispatchesSnap,
    coinsSnap,
    investorsSnap,
    credsSnap,
    rentalsSnap,
    txSnap,
    ticketsSnap,
    notifSnap,
    pwSnap,
  ] = await Promise.all([
    getDoc(doc(db, 'site_config', 'primary')).catch((e) =>
      handleFirestoreError(e, OperationType.GET, 'site_config/primary')
    ),
    getDocs(collection(db, 'robots')).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'robots')
    ),
    getDocs(collection(db, 'dispatches')).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'dispatches')
    ),
    getDocs(collection(db, 'crypto_coins')).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'crypto_coins')
    ),
    getDocs(collection(db, 'investors')).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'investors')
    ),
    getDocs(collection(db, 'investor_credentials')).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'investor_credentials')
    ),
    getDocs(collection(db, 'rentals')).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'rentals')
    ),
    getDocs(collection(db, 'transactions')).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'transactions')
    ),
    getDocs(collection(db, 'support_tickets')).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'support_tickets')
    ),
    getDocs(collection(db, 'notifications')).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'notifications')
    ),
    getDocs(collection(db, 'password_resets')).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'password_resets')
    ),
  ]);

  const credsMap = new Map<string, { passwordHash: string; passwordSalt: string }>();
  credsSnap.forEach((d) => {
    knownExistsCache.add(`investor_credentials/${d.id}`);
    const data = d.data() as { passwordHash?: string; passwordSalt?: string };
    if (data.passwordHash && data.passwordSalt) {
      credsMap.set(d.id, {
        passwordHash: data.passwordHash,
        passwordSalt: data.passwordSalt,
      });
    }
  });

  const fallbackCredsByEmail = new Map<string, { passwordHash: string; passwordSalt: string }>();
  for (const inv of fallback.investors) {
    fallbackCredsByEmail.set(inv.email.toLowerCase(), {
      passwordHash: inv.passwordHash,
      passwordSalt: inv.passwordSalt,
    });
  }

  const investors: StoredInvestorSnapshot[] = [];
  investorsSnap.forEach((d) => {
    knownExistsCache.add(`investors/${d.id}`);
    const raw = d.data() as Record<string, unknown>;
    const cred =
      credsMap.get(d.id) || fallbackCredsByEmail.get(String(raw.email || '').toLowerCase());
    investors.push({
      id: String(raw.id || d.id),
      firebaseUid: optClampStr(raw.firebaseUid, 128),
      role: raw.role as StoredInvestorSnapshot['role'],
      department: optClampStr(raw.department, 80) as StoredInvestorSnapshot['department'],
      accountStatus: raw.accountStatus as StoredInvestorSnapshot['accountStatus'],
      fullName: String(raw.fullName || 'Investor'),
      email: String(raw.email || ''),
      phone: String(raw.phone || ''),
      companyName: String(raw.companyName || 'Personal Portfolio'),
      country: String(raw.country || 'Global'),
      city: optClampStr(raw.city, 80),
      avatarUrl: optClampStr(raw.avatarUrl, MAX_STR),
      investorType: String(
        raw.investorType || 'Individual Investor'
      ) as StoredInvestorSnapshot['investorType'],
      kycStatus: raw.kycStatus as StoredInvestorSnapshot['kycStatus'],
      verification: raw.verification as StoredInvestorSnapshot['verification'],
      walletBalance: Number(raw.walletBalance ?? 0),
      heldBalance: Number(raw.heldBalance ?? 0),
      totalDeposited: Number(raw.totalDeposited ?? 0),
      totalWithdrawn: Number(raw.totalWithdrawn ?? 0),
      totalYieldCollected: Number(raw.totalYieldCollected ?? 0),
      referralCode: String(raw.referralCode || ''),
      referredByUserId: optClampStr(raw.referredByUserId, 128),
      referredByCode: optClampStr(raw.referredByCode, 32),
      referredByName: optClampStr(raw.referredByName, 120),
      referralBonusEarned: Number(raw.referralBonusEarned ?? 0),
      doubleYieldActiveUntil: optClampStr(raw.doubleYieldActiveUntil, 64),
      hasApprovedDeposit: Boolean(raw.hasApprovedDeposit),
      createdByUserId: optClampStr(raw.createdByUserId, 128),
      createdAt: String(raw.registeredAt || new Date().toISOString()),
      passwordHash: cred?.passwordHash || '',
      passwordSalt: cred?.passwordSalt || '',
    });
  });

  const fallbackSpecsByRobotId = new Map(fallback.robots.map((r) => [r.id, r]));
  const robots: RobotMachine[] = [];
  robotsSnap.forEach((d) => {
    knownExistsCache.add(`robots/${d.id}`);
    const raw = d.data() as Record<string, unknown>;
    const fb = fallbackSpecsByRobotId.get(String(raw.id || d.id));
    robots.push({
      id: String(raw.id || d.id),
      name: String(raw.name || fb?.name || 'Nexora Robot'),
      modelCode: String(raw.modelCode || fb?.modelCode || 'NX-UNIT'),
      category: String(raw.category || 'Warehouse & Logistics') as RobotMachine['category'],
      tagline: String(raw.tagline || ''),
      description: String(raw.description || ''),
      facilityHub: String(raw.facilityHub || fb?.facilityHub || 'Munich Hub'),
      rentalPrice: Number(raw.rentalPrice ?? 650),
      dailyReturnRate: Number(raw.dailyReturnRate ?? 1.5),
      cycleDays: Number(raw.cycleDays ?? 30),
      totalUnits: Number(raw.totalUnits ?? 1),
      availableUnits: Number(raw.availableUnits ?? 1),
      referralBonusUsd:
        typeof raw.referralBonusUsd === 'number' ? raw.referralBonusUsd : fb?.referralBonusUsd,
      imageUrl: String(raw.imageUrl || fb?.imageUrl || ''),
      specs: fb?.specs || DEFAULT_ROBOT_SPECS,
      doubleYieldEligible: fb?.doubleYieldEligible ?? true,
    });
  });

  const dispatches: FleetDispatch[] = [];
  dispatchesSnap.forEach((d) => {
    knownExistsCache.add(`dispatches/${d.id}`);
    const raw = d.data() as Record<string, unknown>;
    dispatches.push({
      id: String(raw.id || d.id),
      category: String(raw.category || 'Deployment'),
      publishedAt: String(raw.publishedAt || ''),
      title: String(raw.title || ''),
      summary: String(raw.summary || ''),
      imageUrl: optClampStr(raw.imageUrl, MAX_STR),
    });
  });

  const cryptoCoins: BinanceCoinConfig[] = [];
  const fallbackCoinBySymbol = new Map(fallback.cryptoCoins.map((c) => [c.symbol, c]));
  coinsSnap.forEach((d) => {
    knownExistsCache.add(`crypto_coins/${d.id}`);
    const raw = d.data() as Record<string, unknown>;
    const sym = String(raw.symbol || d.id) as BinanceCoinConfig['symbol'];
    const fb = fallbackCoinBySymbol.get(sym);
    cryptoCoins.push({
      symbol: sym,
      name: String(raw.name || fb?.name || sym),
      badgeColor: fb?.badgeColor || '#2563EB',
      networks: Array.isArray(raw.networks)
        ? (raw.networks as BinanceCoinConfig['networks'])
        : fb?.networks || [],
    });
  });

  const rentals: MachineRental[] = [];
  rentalsSnap.forEach((d) => {
    knownExistsCache.add(`rentals/${d.id}`);
    const raw = d.data() as Record<string, unknown>;
    const fbRobot = fallbackSpecsByRobotId.get(String(raw.robotId || ''));
    rentals.push({
      id: String(raw.id || d.id),
      investorId: String(raw.investorId || ''),
      firebaseUid: optClampStr(raw.firebaseUid, 128),
      robotId: String(raw.robotId || ''),
      robotName: String(raw.robotName || fbRobot?.name || ''),
      robotModelCode: String(raw.robotModelCode || fbRobot?.modelCode || ''),
      robotImageUrl: String(raw.robotImageUrl || fbRobot?.imageUrl || ''),
      facilityHub: fbRobot?.facilityHub || 'Global Hub',
      quantity: Number(raw.quantity ?? 1),
      unitPrice: Number(raw.unitPrice ?? 0),
      totalCost: Number(raw.totalCost ?? 0),
      dailyReturnRate: Number(raw.dailyReturnRate ?? 0),
      dailyPayout: Number(raw.dailyPayout ?? 0),
      cycleDays: Number(raw.cycleDays ?? 30),
      yieldMultiplier: Number(raw.yieldMultiplier ?? 1),
      accruedYieldCarry: Number(raw.accruedYieldCarry ?? 0),
      accrualAnchorAt: String(raw.accrualAnchorAt || raw.rentedAt || ''),
      status: (raw.status as MachineRental['status']) || 'active',
      rentedAt: String(raw.rentedAt || ''),
      lastClaimedAt: raw.lastCollectedAt ? String(raw.lastCollectedAt) : null,
      collectedYield: Number(raw.collectedYield ?? 0),
      simulatedDaysElapsed: Number(raw.simulatedDaysElapsed ?? 0),
    });
  });

  const transactions: WalletTransaction[] = [];
  txSnap.forEach((d) => {
    knownExistsCache.add(`transactions/${d.id}`);
    const raw = d.data() as Record<string, unknown>;
    transactions.push({
      id: String(raw.id || d.id),
      investorId: String(raw.investorId || ''),
      firebaseUid: optClampStr(raw.firebaseUid, 128),
      investorName: optClampStr(raw.investorName, 120),
      investorEmail: optClampStr(raw.investorEmail, 160),
      type: raw.type as WalletTransaction['type'],
      amount: Number(raw.amount ?? 0),
      netAmount: typeof raw.netAmount === 'number' ? raw.netAmount : undefined,
      ruleFeeUsd: typeof raw.feeAmount === 'number' ? raw.feeAmount : undefined,
      feePct: typeof raw.feePct === 'number' ? raw.feePct : undefined,
      coinSymbol: optClampStr(raw.coinSymbol, 24) as WalletTransaction['coinSymbol'],
      networkCode: optClampStr(raw.networkCode, 32) as WalletTransaction['networkCode'],
      walletAddress: optClampStr(raw.walletAddress, 200),
      memo: optClampStr(raw.memo, 120),
      txHash: optClampStr(raw.txHash, 200),
      receiptImageUrl: optClampStr(raw.receiptImageUrl, MAX_STR),
      status: raw.status as WalletTransaction['status'],
      reference: String(raw.reference || ''),
      reviewedBy: optClampStr(raw.reviewedBy, 120),
      reviewedAt: optClampStr(raw.reviewedAt, 64),
      createdAt: String(raw.recordedAt || new Date().toISOString()),
    });
  });
  transactions.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const supportTickets: SupportTicket[] = [];
  for (const d of ticketsSnap.docs) {
    knownExistsCache.add(`support_tickets/${d.id}`);
    const raw = d.data() as Record<string, unknown>;
    const msgsSnap = await getDocs(
      collection(db, 'support_tickets', d.id, 'messages')
    ).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, `support_tickets/${d.id}/messages`)
    );
    const messages: SupportMessage[] = [];
    msgsSnap.forEach((md) => {
      knownExistsCache.add(`support_tickets/${d.id}/messages/${md.id}`);
      const mraw = md.data() as Record<string, unknown>;
      messages.push({
        id: String(mraw.id || md.id),
        senderId: String(mraw.senderId || ''),
        senderName: String(mraw.senderName || 'Support'),
        senderRole: String(mraw.senderRole || 'investor') as SupportMessage['senderRole'],
        senderDepartment: optClampStr(
          mraw.senderDepartment,
          80
        ) as SupportMessage['senderDepartment'],
        isStaff: Boolean(mraw.isStaff),
        body: String(mraw.body || ''),
        imageUrl: optClampStr(mraw.imageUrl, MAX_STR),
        createdAt: String(mraw.sentAt || new Date().toISOString()),
      });
    });
    messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    supportTickets.push({
      id: String(raw.id || d.id),
      investorId: String(raw.investorId || ''),
      firebaseUid: optClampStr(raw.firebaseUid, 128),
      investorName: String(raw.investorName || ''),
      investorEmail: String(raw.investorEmail || ''),
      investorAvatarUrl: optClampStr(raw.investorAvatarUrl, MAX_STR),
      subject: String(raw.subject || ''),
      category: String(raw.category || 'General Inquiry') as SupportTicket['category'],
      status: (raw.status as SupportTicket['status']) || 'open',
      assignedDepartment: 'Support Department',
      createdAt: String(raw.openedAt || new Date().toISOString()),
      updatedAt: String(raw.lastActivityAt || raw.openedAt || new Date().toISOString()),
      messages,
    });
  }
  supportTickets.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const notifications: AppNotification[] = [];
  notifSnap.forEach((d) => {
    knownExistsCache.add(`notifications/${d.id}`);
    const raw = d.data() as Record<string, unknown>;
    notifications.push({
      id: String(raw.id || d.id),
      userId: String(raw.userId || ''),
      firebaseUid: optClampStr(raw.firebaseUid, 128),
      title: String(raw.title || ''),
      message: String(raw.message || ''),
      category: String(raw.category || 'system') as AppNotification['category'],
      read: Boolean(raw.read),
      actionScreen: optClampStr(raw.actionScreen, 40) as AppNotification['actionScreen'],
      createdAt: String(raw.recordedAt || new Date().toISOString()),
    });
  });
  notifications.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const passwordResetRequests: PasswordResetRequest[] = [];
  pwSnap.forEach((d) => {
    knownExistsCache.add(`password_resets/${d.id}`);
    const raw = d.data() as Record<string, unknown>;
    passwordResetRequests.push({
      id: String(raw.id || d.id),
      email: String(raw.email || ''),
      investorId: optClampStr(raw.investorId, 128),
      investorName: optClampStr(raw.investorName, 120),
      note: optClampStr(raw.note, 400),
      status: (raw.status as PasswordResetRequest['status']) || 'pending',
      resolvedByDepartment: optClampStr(raw.resolvedByDepartment, 120),
      resolvedAt: optClampStr(raw.resolvedAt, 64),
      createdAt: String(raw.requestedAt || new Date().toISOString()),
    });
  });

  let siteConfig = fallback.siteConfig;
  if (siteSnap.exists()) {
    knownExistsCache.add('site_config/primary');
    const raw = siteSnap.data() as Record<string, unknown>;
    siteConfig = {
      ...fallback.siteConfig,
      ...(raw as Partial<SiteConfig>),
      howItWorksSteps: Array.isArray(raw.howItWorksSteps)
        ? (raw.howItWorksSteps as SiteConfig['howItWorksSteps'])
        : fallback.siteConfig.howItWorksSteps,
    };
  }

  return {
    investors: investors.length > 0 ? investors : fallback.investors,
    robots: robots.length > 0 ? robots : fallback.robots,
    rentals,
    transactions,
    dispatches: dispatches.length > 0 ? dispatches : fallback.dispatches,
    notifications,
    passwordResetRequests,
    supportTickets,
    cryptoCoins: cryptoCoins.length > 0 ? cryptoCoins : fallback.cryptoCoins,
    siteConfig,
  };
}

function mergeMissingFromLocal(
  cloud: ServerDatabaseSnapshot,
  local: ServerDatabaseSnapshot
): { merged: ServerDatabaseSnapshot; hadLocalAdditions: boolean } {
  let hadLocalAdditions = false;

  const cloudEmails = new Set(cloud.investors.map((i) => i.email.trim().toLowerCase()));
  const cloudIds = new Set(cloud.investors.map((i) => i.id));
  const investors = [...cloud.investors];
  for (const inv of local.investors) {
    if (!cloudIds.has(inv.id) && !cloudEmails.has(inv.email.trim().toLowerCase())) {
      investors.push(inv);
      hadLocalAdditions = true;
    } else if (inv.firebaseUid) {
      const target = investors.find(
        (c) => c.id === inv.id || c.email.trim().toLowerCase() === inv.email.trim().toLowerCase()
      );
      if (target && !target.firebaseUid) {
        target.firebaseUid = inv.firebaseUid;
        hadLocalAdditions = true;
      }
    }
  }

  const mergeById = <T extends { id: string }>(cloudList: T[], localList: T[]): T[] => {
    const ids = new Set(cloudList.map((x) => x.id));
    const out = [...cloudList];
    for (const item of localList) {
      if (!ids.has(item.id)) {
        out.push(item);
        hadLocalAdditions = true;
      }
    }
    return out;
  };

  return {
    hadLocalAdditions,
    merged: {
      investors,
      robots: mergeById(cloud.robots, local.robots),
      rentals: mergeById(cloud.rentals, local.rentals),
      transactions: mergeById(cloud.transactions, local.transactions),
      dispatches: mergeById(cloud.dispatches, local.dispatches),
      notifications: mergeById(cloud.notifications, local.notifications),
      passwordResetRequests: mergeById(
        cloud.passwordResetRequests,
        local.passwordResetRequests
      ),
      supportTickets: mergeById(cloud.supportTickets, local.supportTickets),
      cryptoCoins: cloud.cryptoCoins,
      siteConfig: cloud.siteConfig,
    },
  };
}

export async function reconcileAndSyncAdminDatabase(
  firebaseUser: User,
  options?: { allowCloudRestore?: boolean }
): Promise<{
  restoredFromCloud: boolean;
  syncedOps: number;
  revision: number;
  usersCount: number;
}> {
  const isAdmin = await isFirebaseAdminUser(firebaseUser);
  if (!isAdmin) {
    return { restoredFromCloud: false, syncedOps: 0, revision: 0, usersCount: 0 };
  }

  const adminEmail = firebaseUser.email || OWNER_ADMIN_EMAIL;
  const exportRes = await exportAdminDatabase();
  const localSnapshot = exportRes.snapshot as ServerDatabaseSnapshot;

  let metaSnap;
  try {
    metaSnap = await getDoc(doc(db, 'vault_meta', 'primary'));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'vault_meta/primary');
  }

  if (!metaSnap.exists()) {
    const syncRes = await syncDatabaseSnapshotToFirestore(localSnapshot, adminEmail, {
      fullScan: true,
    });
    return {
      restoredFromCloud: false,
      syncedOps: syncRes.syncedOps,
      revision: syncRes.revision,
      usersCount: localSnapshot.investors.length,
    };
  }

  knownExistsCache.add('vault_meta/primary');
  const metaData = metaSnap.data() as { revision?: number; investorsCount?: number };
  currentMetaRevision = Number(metaData.revision || 0);

  const serverLooksFreshReset =
    localSnapshot.investors.length <= 2 &&
    localSnapshot.transactions.length === 0 &&
    localSnapshot.rentals.length === 0 &&
    localSnapshot.supportTickets.length === 0 &&
    ((metaData.investorsCount ?? 0) > localSnapshot.investors.length ||
      (metaData.revision ?? 0) > 0);

  if (options?.allowCloudRestore && serverLooksFreshReset) {
    const cloudSnapshot = await readFullSnapshotFromFirestore(localSnapshot);
    const { merged, hadLocalAdditions } = mergeMissingFromLocal(cloudSnapshot, localSnapshot);
    await importAdminDatabase(merged);

    let syncedOps = 0;
    let revision = currentMetaRevision;
    if (hadLocalAdditions) {
      const syncRes = await syncDatabaseSnapshotToFirestore(merged, adminEmail, {
        fullScan: true,
      });
      syncedOps = syncRes.syncedOps;
      revision = syncRes.revision;
    }

    return {
      restoredFromCloud: true,
      syncedOps,
      revision,
      usersCount: merged.investors.length,
    };
  }

  const syncRes = await syncDatabaseSnapshotToFirestore(localSnapshot, adminEmail);
  return {
    restoredFromCloud: false,
    syncedOps: syncRes.syncedOps,
    revision: syncRes.revision,
    usersCount: localSnapshot.investors.length,
  };
}
