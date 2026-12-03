import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AppNotification,
  BinanceCoinConfig,
  BinanceCoinSymbol,
  CorporateDepartment,
  FleetDispatch,
  InvestorClassification,
  KycStatus,
  MachineRental,
  NotificationCategory,
  PasswordResetRequest,
  RobotCategory,
  RobotMachine,
  SiteConfig,
  SupportMessage,
  SupportTicket,
  SupportTicketCategory,
  SupportTicketStatus,
  UserRole,
  WalletTransaction,
} from '../src/types.ts';
import type { DatabaseState, StoredInvestor, StoredSession } from './store.ts';

let supabaseClientCache: SupabaseClient | null = null;
let supabaseClientKeyCache = '';
let missingSchemaWarned = false;

const rowHashCache = new Map<string, string>();
const knownIdsByTable = new Map<string, Set<string>>();

export function resetSupabaseSyncCache(): void {
  rowHashCache.clear();
  knownIdsByTable.clear();
}

export function getSupabaseUrl(): string {
  return (process.env.SUPABASE_URL || '')
    .trim()
    .replace(/\/rest\/v1\/?$/i, '')
    .replace(/\/+$/, '');
}

export function getSupabaseServiceKey(): string {
  return (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
}

export function getSupabaseMediaBucket(): string {
  return (process.env.SUPABASE_MEDIA_BUCKET || 'nexora-media').trim() || 'nexora-media';
}

export function isSupabaseConfigured(): boolean {
  const url = getSupabaseUrl();
  const key = getSupabaseServiceKey();
  return Boolean(url && key && /^https:\/\//i.test(url) && !/^sb_publishable_/i.test(key));
}

export function getSupabaseAdminClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  const url = getSupabaseUrl();
  const key = getSupabaseServiceKey();
  const cacheSig = `${url}::${key.slice(0, 12)}`;
  if (!supabaseClientCache || supabaseClientKeyCache !== cacheSig) {
    supabaseClientCache = createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    supabaseClientKeyCache = cacheSig;
  }
  return supabaseClientCache;
}

function stableHash(value: unknown): string {
  return JSON.stringify(value);
}

function isMissingRelationError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    Boolean(err.message && /does not exist|Could not find the table/i.test(err.message))
  );
}

let permissionDeniedWarned = false;
function warnIfPermissionDenied(err: { code?: string; message?: string } | null | undefined): void {
  if (!err || permissionDeniedWarned) return;
  if (err.code === '42501' || (err.message && /permission denied for table/i.test(err.message))) {
    permissionDeniedWarned = true;
    console.warn(
      '[Supabase] Permission denied for service_role on public tables. Run the GRANT statements from supabase/schema.sql in Supabase SQL Editor.'
    );
  }
}

function mapInvestorRow(inv: StoredInvestor): Record<string, unknown> {
  return {
    id: inv.id,
    email: inv.email,
    role: inv.role,
    department: inv.department ?? null,
    account_status: inv.accountStatus,
    full_name: inv.fullName,
    phone: inv.phone || '',
    company_name: inv.companyName || 'Personal Portfolio',
    country: inv.country || 'Global',
    city: inv.city ?? null,
    avatar_url: inv.avatarUrl ?? null,
    investor_type: inv.investorType,
    kyc_status: inv.kycStatus,
    verification: inv.verification ?? null,
    wallet_balance: Number(inv.walletBalance ?? 0),
    held_balance: Number(inv.heldBalance ?? 0),
    total_deposited: Number(inv.totalDeposited ?? 0),
    total_withdrawn: Number(inv.totalWithdrawn ?? 0),
    total_yield_collected: Number(inv.totalYieldCollected ?? 0),
    referral_code: inv.referralCode,
    referred_by_user_id: inv.referredByUserId ?? null,
    referred_by_code: inv.referredByCode ?? null,
    referred_by_name: inv.referredByName ?? null,
    referral_bonus_earned: Number(inv.referralBonusEarned ?? 0),
    double_yield_active_until: inv.doubleYieldActiveUntil ?? null,
    has_approved_deposit: Boolean(inv.hasApprovedDeposit),
    created_by_user_id: inv.createdByUserId ?? null,
    firebase_uid: inv.firebaseUid ?? null,
    password_hash: inv.passwordHash,
    password_salt: inv.passwordSalt,
    created_at: inv.createdAt,
  };
}

function unmapInvestorRow(row: Record<string, unknown>): StoredInvestor {
  return {
    id: String(row.id),
    email: String(row.email || ''),
    role: (row.role as UserRole) || 'investor',
    department: (row.department as CorporateDepartment | null) ?? undefined,
    accountStatus: (row.account_status as StoredInvestor['accountStatus']) || 'active',
    fullName: String(row.full_name || 'Investor'),
    phone: String(row.phone || ''),
    companyName: String(row.company_name || 'Personal Portfolio'),
    country: String(row.country || 'Global'),
    city: row.city ? String(row.city) : undefined,
    avatarUrl: row.avatar_url ? String(row.avatar_url) : undefined,
    investorType: String(row.investor_type || 'Individual Investor') as InvestorClassification,
    kycStatus: (row.kyc_status as KycStatus) || 'unverified',
    verification: (row.verification as StoredInvestor['verification']) ?? undefined,
    walletBalance: Number(row.wallet_balance ?? 0),
    heldBalance: Number(row.held_balance ?? 0),
    totalDeposited: Number(row.total_deposited ?? 0),
    totalWithdrawn: Number(row.total_withdrawn ?? 0),
    totalYieldCollected: Number(row.total_yield_collected ?? 0),
    referralCode: String(row.referral_code || ''),
    referredByUserId: row.referred_by_user_id ? String(row.referred_by_user_id) : undefined,
    referredByCode: row.referred_by_code ? String(row.referred_by_code) : undefined,
    referredByName: row.referred_by_name ? String(row.referred_by_name) : undefined,
    referralBonusEarned: Number(row.referral_bonus_earned ?? 0),
    doubleYieldActiveUntil: row.double_yield_active_until
      ? String(row.double_yield_active_until)
      : undefined,
    hasApprovedDeposit: Boolean(row.has_approved_deposit),
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : undefined,
    firebaseUid: row.firebase_uid ? String(row.firebase_uid) : undefined,
    passwordHash: String(row.password_hash || ''),
    passwordSalt: String(row.password_salt || ''),
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

function mapRobotRow(r: RobotMachine): Record<string, unknown> {
  return {
    id: r.id,
    name: r.name,
    model_code: r.modelCode,
    category: r.category,
    tagline: r.tagline,
    description: r.description,
    facility_hub: r.facilityHub,
    rental_price: Number(r.rentalPrice),
    daily_return_rate: Number(r.dailyReturnRate),
    cycle_days: Number(r.cycleDays),
    total_units: Number(r.totalUnits),
    available_units: Number(r.availableUnits),
    referral_bonus_usd: typeof r.referralBonusUsd === 'number' ? r.referralBonusUsd : null,
    image_url: r.imageUrl || '',
    specs: r.specs ?? {},
    double_yield_eligible: Boolean(r.doubleYieldEligible ?? true),
  };
}

function unmapRobotRow(row: Record<string, unknown>): RobotMachine {
  return {
    id: String(row.id),
    name: String(row.name || ''),
    modelCode: String(row.model_code || ''),
    category: String(row.category || 'Warehouse & Logistics') as RobotCategory,
    tagline: String(row.tagline || ''),
    description: String(row.description || ''),
    facilityHub: String(row.facility_hub || 'Global Hub'),
    rentalPrice: Number(row.rental_price ?? 650),
    dailyReturnRate: Number(row.daily_return_rate ?? 1.5),
    cycleDays: Number(row.cycle_days ?? 30),
    totalUnits: Number(row.total_units ?? 1),
    availableUnits: Number(row.available_units ?? 1),
    referralBonusUsd:
      row.referral_bonus_usd !== null && row.referral_bonus_usd !== undefined
        ? Number(row.referral_bonus_usd)
        : undefined,
    imageUrl: String(row.image_url || ''),
    specs: (row.specs as RobotMachine['specs']) || {
      neuralCore: 'Nexora Embodied AI v4',
      autonomyLevel: 'Level 4 Autonomous',
      payloadCapacity: 'Fleet Standard',
      uptimeSla: '99.4% Active Shift',
    },
    doubleYieldEligible: Boolean(row.double_yield_eligible ?? true),
  };
}

function mapDispatchRow(d: FleetDispatch): Record<string, unknown> {
  return {
    id: d.id,
    category: d.category,
    published_at: d.publishedAt,
    title: d.title,
    summary: d.summary,
    image_url: d.imageUrl ?? null,
  };
}

function unmapDispatchRow(row: Record<string, unknown>): FleetDispatch {
  return {
    id: String(row.id),
    category: String(row.category || 'Deployment'),
    publishedAt: String(row.published_at || ''),
    title: String(row.title || ''),
    summary: String(row.summary || ''),
    imageUrl: row.image_url ? String(row.image_url) : undefined,
  };
}

function mapCoinRow(c: BinanceCoinConfig): Record<string, unknown> {
  return {
    symbol: c.symbol,
    name: c.name,
    badge_color: c.badgeColor,
    networks: c.networks ?? [],
  };
}

function unmapCoinRow(row: Record<string, unknown>): BinanceCoinConfig {
  return {
    symbol: String(row.symbol) as BinanceCoinSymbol,
    name: String(row.name || row.symbol),
    badgeColor: String(row.badge_color || '#2563EB'),
    networks: Array.isArray(row.networks)
      ? (row.networks as BinanceCoinConfig['networks'])
      : [],
  };
}

function mapSessionRow(s: StoredSession): Record<string, unknown> {
  return {
    id: s.id,
    token_hash: s.tokenHash,
    investor_id: s.investorId,
    created_at: s.createdAt,
    expires_at: Number(s.expiresAt),
  };
}

function unmapSessionRow(row: Record<string, unknown>): StoredSession {
  return {
    id: String(row.id),
    tokenHash: String(row.token_hash),
    investorId: String(row.investor_id),
    createdAt: String(row.created_at),
    expiresAt: Number(row.expires_at),
  };
}

function mapRentalRow(r: MachineRental): Record<string, unknown> {
  return {
    id: r.id,
    investor_id: r.investorId,
    robot_id: r.robotId,
    robot_name: r.robotName,
    robot_model_code: r.robotModelCode,
    robot_image_url: r.robotImageUrl || '',
    facility_hub: r.facilityHub || 'Global Hub',
    quantity: Number(r.quantity),
    unit_price: Number(r.unitPrice),
    total_cost: Number(r.totalCost),
    daily_return_rate: Number(r.dailyReturnRate),
    daily_payout: Number(r.dailyPayout),
    cycle_days: Number(r.cycleDays),
    yield_multiplier: Number(r.yieldMultiplier ?? 1),
    accrued_yield_carry: Number(r.accruedYieldCarry ?? 0),
    accrual_anchor_at: r.accrualAnchorAt || r.rentedAt,
    status: r.status,
    rented_at: r.rentedAt,
    last_claimed_at: r.lastClaimedAt ?? null,
    collected_yield: Number(r.collectedYield ?? 0),
    simulated_days_elapsed: Number(r.simulatedDaysElapsed ?? 0),
  };
}

function unmapRentalRow(row: Record<string, unknown>): MachineRental {
  return {
    id: String(row.id),
    investorId: String(row.investor_id),
    robotId: String(row.robot_id),
    robotName: String(row.robot_name || ''),
    robotModelCode: String(row.robot_model_code || ''),
    robotImageUrl: String(row.robot_image_url || ''),
    facilityHub: String(row.facility_hub || 'Global Hub'),
    quantity: Number(row.quantity ?? 1),
    unitPrice: Number(row.unit_price ?? 0),
    totalCost: Number(row.total_cost ?? 0),
    dailyReturnRate: Number(row.daily_return_rate ?? 0),
    dailyPayout: Number(row.daily_payout ?? 0),
    cycleDays: Number(row.cycle_days ?? 30),
    yieldMultiplier: Number(row.yield_multiplier ?? 1),
    accruedYieldCarry: Number(row.accrued_yield_carry ?? 0),
    accrualAnchorAt: row.accrual_anchor_at ? String(row.accrual_anchor_at) : String(row.rented_at),
    status: (row.status as MachineRental['status']) || 'active',
    rentedAt: String(row.rented_at || ''),
    lastClaimedAt: row.last_claimed_at ? String(row.last_claimed_at) : null,
    collectedYield: Number(row.collected_yield ?? 0),
    simulatedDaysElapsed: Number(row.simulated_days_elapsed ?? 0),
  };
}

function mapTransactionRow(tx: WalletTransaction): Record<string, unknown> {
  return {
    id: tx.id,
    investor_id: tx.investorId,
    investor_name: tx.investorName ?? null,
    investor_email: tx.investorEmail ?? null,
    type: tx.type,
    amount: Number(tx.amount),
    net_amount: typeof tx.netAmount === 'number' ? tx.netAmount : null,
    rule_fee_usd: typeof tx.ruleFeeUsd === 'number' ? tx.ruleFeeUsd : null,
    fee_pct: typeof tx.feePct === 'number' ? tx.feePct : null,
    coin_symbol: tx.coinSymbol ?? null,
    network_code: tx.networkCode ?? null,
    wallet_address: tx.walletAddress ?? null,
    memo: tx.memo ?? null,
    tx_hash: tx.txHash ?? null,
    receipt_image_url: tx.receiptImageUrl ?? null,
    status: tx.status,
    reference: tx.reference || '',
    reviewed_by: tx.reviewedBy ?? null,
    reviewed_at: tx.reviewedAt ?? null,
    created_at: tx.createdAt,
  };
}

function unmapTransactionRow(row: Record<string, unknown>): WalletTransaction {
  return {
    id: String(row.id),
    investorId: String(row.investor_id),
    investorName: row.investor_name ? String(row.investor_name) : undefined,
    investorEmail: row.investor_email ? String(row.investor_email) : undefined,
    type: row.type as WalletTransaction['type'],
    amount: Number(row.amount ?? 0),
    netAmount:
      row.net_amount !== null && row.net_amount !== undefined
        ? Number(row.net_amount)
        : undefined,
    ruleFeeUsd:
      row.rule_fee_usd !== null && row.rule_fee_usd !== undefined
        ? Number(row.rule_fee_usd)
        : undefined,
    feePct:
      row.fee_pct !== null && row.fee_pct !== undefined
        ? Number(row.fee_pct)
        : undefined,
    coinSymbol: row.coin_symbol ? (String(row.coin_symbol) as BinanceCoinSymbol) : undefined,
    networkCode: row.network_code
      ? (String(row.network_code) as WalletTransaction['networkCode'])
      : undefined,
    walletAddress: row.wallet_address ? String(row.wallet_address) : undefined,
    memo: row.memo ? String(row.memo) : undefined,
    txHash: row.tx_hash ? String(row.tx_hash) : undefined,
    receiptImageUrl: row.receipt_image_url ? String(row.receipt_image_url) : undefined,
    status: row.status as WalletTransaction['status'],
    reference: String(row.reference || ''),
    reviewedBy: row.reviewed_by ? String(row.reviewed_by) : undefined,
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : undefined,
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

function mapNotificationRow(n: AppNotification): Record<string, unknown> {
  return {
    id: n.id,
    user_id: n.userId,
    title: n.title,
    message: n.message,
    category: n.category,
    read: Boolean(n.read),
    action_screen: n.actionScreen ?? null,
    created_at: n.createdAt,
  };
}

function unmapNotificationRow(row: Record<string, unknown>): AppNotification {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    title: String(row.title || ''),
    message: String(row.message || ''),
    category: String(row.category || 'system') as NotificationCategory,
    read: Boolean(row.read),
    actionScreen: row.action_screen
      ? (String(row.action_screen) as AppNotification['actionScreen'])
      : undefined,
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

function mapPasswordResetRow(p: PasswordResetRequest): Record<string, unknown> {
  return {
    id: p.id,
    email: p.email,
    investor_id: p.investorId ?? null,
    investor_name: p.investorName ?? null,
    note: p.note ?? null,
    status: p.status,
    resolved_by_department: p.resolvedByDepartment ?? null,
    resolved_at: p.resolvedAt ?? null,
    created_at: p.createdAt,
  };
}

function unmapPasswordResetRow(row: Record<string, unknown>): PasswordResetRequest {
  return {
    id: String(row.id),
    email: String(row.email || ''),
    investorId: row.investor_id ? String(row.investor_id) : undefined,
    investorName: row.investor_name ? String(row.investor_name) : undefined,
    note: row.note ? String(row.note) : undefined,
    status: (row.status as PasswordResetRequest['status']) || 'pending',
    resolvedByDepartment: row.resolved_by_department
      ? String(row.resolved_by_department)
      : undefined,
    resolvedAt: row.resolved_at ? String(row.resolved_at) : undefined,
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

function mapTicketRow(t: SupportTicket): Record<string, unknown> {
  return {
    id: t.id,
    investor_id: t.investorId,
    investor_name: t.investorName,
    investor_email: t.investorEmail,
    investor_avatar_url: t.investorAvatarUrl ?? null,
    subject: t.subject,
    category: t.category,
    status: t.status,
    assigned_department: t.assignedDepartment,
    messages: t.messages ?? [],
    created_at: t.createdAt,
    updated_at: t.updatedAt,
  };
}

function unmapTicketRow(row: Record<string, unknown>): SupportTicket {
  return {
    id: String(row.id),
    investorId: String(row.investor_id),
    investorName: String(row.investor_name || ''),
    investorEmail: String(row.investor_email || ''),
    investorAvatarUrl: row.investor_avatar_url ? String(row.investor_avatar_url) : undefined,
    subject: String(row.subject || ''),
    category: String(row.category || 'General Inquiry') as SupportTicketCategory,
    status: (row.status as SupportTicketStatus) || 'open',
    assignedDepartment: 'Support Department',
    messages: Array.isArray(row.messages) ? (row.messages as SupportMessage[]) : [],
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || row.created_at || new Date().toISOString()),
  };
}

function recordLoadedHashes(table: string, pkField: string, rows: Record<string, unknown>[]): void {
  const idSet = new Set<string>();
  for (const row of rows) {
    const pk = String(row[pkField]);
    idSet.add(pk);
    rowHashCache.set(`${table}:${pk}`, stableHash(row));
  }
  knownIdsByTable.set(table, idSet);
}

async function syncTableRows(
  client: SupabaseClient,
  table: string,
  pkField: string,
  rows: Record<string, unknown>[]
): Promise<void> {
  const prevIds = knownIdsByTable.get(table) ?? new Set<string>();
  const nextIds = new Set<string>();
  const changedRows: Record<string, unknown>[] = [];

  for (const row of rows) {
    const pk = String(row[pkField]);
    nextIds.add(pk);
    const cacheKey = `${table}:${pk}`;
    const hash = stableHash(row);
    if (rowHashCache.get(cacheKey) !== hash) {
      changedRows.push(row);
    }
  }

  const deletedIds: string[] = [];
  for (const oldId of prevIds) {
    if (!nextIds.has(oldId)) {
      deletedIds.push(oldId);
    }
  }

  const CHUNK_SIZE = 200;
  for (let i = 0; i < changedRows.length; i += CHUNK_SIZE) {
    const chunk = changedRows.slice(i, i + CHUNK_SIZE);
    const { error } = await client.from(table).upsert(chunk, { onConflict: pkField });
    if (error) {
      throw new Error(`Supabase upsert ${table} failed: ${error.message}`);
    }
    for (const row of chunk) {
      const pk = String(row[pkField]);
      rowHashCache.set(`${table}:${pk}`, stableHash(row));
    }
  }

  for (let i = 0; i < deletedIds.length; i += CHUNK_SIZE) {
    const chunk = deletedIds.slice(i, i + CHUNK_SIZE);
    const { error } = await client.from(table).delete().in(pkField, chunk);
    if (error) {
      throw new Error(`Supabase delete ${table} failed: ${error.message}`);
    }
    for (const oldId of chunk) {
      rowHashCache.delete(`${table}:${oldId}`);
    }
  }

  knownIdsByTable.set(table, nextIds);
}

export async function loadDatabaseFromSupabase(): Promise<Partial<DatabaseState> | null> {
  const client = getSupabaseAdminClient();
  if (!client) return null;

  const [
    siteRes,
    coinsRes,
    robotsRes,
    dispatchesRes,
    investorsRes,
    sessionsRes,
    rentalsRes,
    txRes,
    notifRes,
    pwRes,
    ticketsRes,
  ] = await Promise.all([
    client.from('nexora_site_config').select('*').eq('id', 'primary').maybeSingle(),
    client.from('nexora_crypto_coins').select('*').limit(200),
    client.from('nexora_robots').select('*').limit(5000),
    client.from('nexora_dispatches').select('*').limit(2000),
    client.from('nexora_investors').select('*').limit(5000),
    client.from('nexora_sessions').select('*').limit(5000),
    client.from('nexora_rentals').select('*').limit(5000),
    client.from('nexora_transactions').select('*').limit(5000),
    client.from('nexora_notifications').select('*').limit(5000),
    client.from('nexora_password_resets').select('*').limit(5000),
    client.from('nexora_support_tickets').select('*').limit(5000),
  ]);

  const allErrors = [
    siteRes.error,
    coinsRes.error,
    robotsRes.error,
    dispatchesRes.error,
    investorsRes.error,
    sessionsRes.error,
    rentalsRes.error,
    txRes.error,
    notifRes.error,
    pwRes.error,
    ticketsRes.error,
  ].filter(Boolean);

  if (allErrors.length > 0) {
    const firstErr = allErrors[0]!;
    warnIfPermissionDenied(firstErr);
    if (isMissingRelationError(firstErr)) {
      if (!missingSchemaWarned) {
        missingSchemaWarned = true;
        console.warn(
          '[Supabase] Tables are not initialized yet. Run supabase/schema.sql in Supabase SQL Editor.'
        );
      }
      return null;
    }
    throw new Error(`Supabase read failed: ${firstErr.message}`);
  }

  const investorRows = (investorsRes.data ?? []) as Record<string, unknown>[];
  const robotRows = (robotsRes.data ?? []) as Record<string, unknown>[];
  const coinRows = (coinsRes.data ?? []) as Record<string, unknown>[];
  const dispatchRows = (dispatchesRes.data ?? []) as Record<string, unknown>[];
  const sessionRows = (sessionsRes.data ?? []) as Record<string, unknown>[];
  const rentalRows = (rentalsRes.data ?? []) as Record<string, unknown>[];
  const txRows = (txRes.data ?? []) as Record<string, unknown>[];
  const notifRows = (notifRes.data ?? []) as Record<string, unknown>[];
  const pwRows = (pwRes.data ?? []) as Record<string, unknown>[];
  const ticketRows = (ticketsRes.data ?? []) as Record<string, unknown>[];

  // Brand-new empty Supabase schema -> tell store.ts to seed it right away
  if (investorRows.length === 0 && robotRows.length === 0 && !siteRes.data) {
    return null;
  }

  if (siteRes.data) {
    recordLoadedHashes('nexora_site_config', 'id', [
      { id: 'primary', config: siteRes.data.config },
    ]);
  }
  recordLoadedHashes('nexora_crypto_coins', 'symbol', coinRows);
  recordLoadedHashes('nexora_robots', 'id', robotRows);
  recordLoadedHashes('nexora_dispatches', 'id', dispatchRows);
  recordLoadedHashes('nexora_investors', 'id', investorRows);
  recordLoadedHashes('nexora_sessions', 'id', sessionRows);
  recordLoadedHashes('nexora_rentals', 'id', rentalRows);
  recordLoadedHashes('nexora_transactions', 'id', txRows);
  recordLoadedHashes('nexora_notifications', 'id', notifRows);
  recordLoadedHashes('nexora_password_resets', 'id', pwRows);
  recordLoadedHashes('nexora_support_tickets', 'id', ticketRows);

  const transactions = txRows
    .map(unmapTransactionRow)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const notifications = notifRows
    .map(unmapNotificationRow)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const supportTickets = ticketRows
    .map(unmapTicketRow)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return {
    siteConfig: (siteRes.data?.config as SiteConfig | undefined) ?? undefined,
    cryptoCoins: coinRows.map(unmapCoinRow),
    robots: robotRows.map(unmapRobotRow),
    dispatches: dispatchRows.map(unmapDispatchRow),
    investors: investorRows.map(unmapInvestorRow),
    sessions: sessionRows.map(unmapSessionRow),
    rentals: rentalRows.map(unmapRentalRow),
    transactions,
    notifications,
    passwordResetRequests: pwRows.map(unmapPasswordResetRow),
    supportTickets,
  };
}

export async function syncDatabaseToSupabase(db: DatabaseState): Promise<void> {
  const client = getSupabaseAdminClient();
  if (!client) return;

  try {
    await Promise.all([
      syncTableRows(client, 'nexora_site_config', 'id', [
        { id: 'primary', config: db.siteConfig },
      ]),
      syncTableRows(
        client,
        'nexora_crypto_coins',
        'symbol',
        db.cryptoCoins.map(mapCoinRow)
      ),
      syncTableRows(client, 'nexora_robots', 'id', db.robots.map(mapRobotRow)),
      syncTableRows(
        client,
        'nexora_dispatches',
        'id',
        db.dispatches.map(mapDispatchRow)
      ),
      syncTableRows(
        client,
        'nexora_investors',
        'id',
        db.investors.map(mapInvestorRow)
      ),
      syncTableRows(
        client,
        'nexora_sessions',
        'id',
        (db.sessions ?? []).map(mapSessionRow)
      ),
      syncTableRows(client, 'nexora_rentals', 'id', db.rentals.map(mapRentalRow)),
      syncTableRows(
        client,
        'nexora_transactions',
        'id',
        db.transactions.map(mapTransactionRow)
      ),
      syncTableRows(
        client,
        'nexora_notifications',
        'id',
        db.notifications.slice(0, 600).map(mapNotificationRow)
      ),
      syncTableRows(
        client,
        'nexora_password_resets',
        'id',
        db.passwordResetRequests.map(mapPasswordResetRow)
      ),
      syncTableRows(
        client,
        'nexora_support_tickets',
        'id',
        db.supportTickets.map(mapTicketRow)
      ),
    ]);
    missingSchemaWarned = false;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    warnIfPermissionDenied({ message: msg });
    if (/does not exist|Could not find the table/i.test(msg)) {
      if (!missingSchemaWarned) {
        missingSchemaWarned = true;
        console.warn(
          '[Supabase] Tables are not initialized yet. Run supabase/schema.sql in Supabase SQL Editor.'
        );
      }
      return;
    }
    throw err;
  }
}

export async function findSupabaseSessionByTokenHash(
  tokenHash: string
): Promise<StoredSession | null> {
  const client = getSupabaseAdminClient();
  if (!client || !tokenHash) return null;
  try {
    const { data, error } = await client
      .from('nexora_sessions')
      .select('*')
      .eq('token_hash', tokenHash)
      .maybeSingle();
    if (error || !data) return null;
    return unmapSessionRow(data as Record<string, unknown>);
  } catch {
    return null;
  }
}

export async function findSupabaseInvestorById(
  investorId: string
): Promise<StoredInvestor | null> {
  const client = getSupabaseAdminClient();
  if (!client || !investorId) return null;
  try {
    const { data, error } = await client
      .from('nexora_investors')
      .select('*')
      .eq('id', investorId)
      .maybeSingle();
    if (error || !data) return null;
    return unmapInvestorRow(data as Record<string, unknown>);
  } catch {
    return null;
  }
}

export async function deleteSupabaseSessionsByHashes(tokenHashes: string[]): Promise<void> {
  const client = getSupabaseAdminClient();
  if (!client || tokenHashes.length === 0) return;
  try {
    await client.from('nexora_sessions').delete().in('token_hash', tokenHashes);
  } catch {
    // Ignore transient delete errors
  }
}

export async function setSupabaseSessionSecretIfEmpty(secret: string): Promise<string | null> {
  const client = getSupabaseAdminClient();
  const normalized = secret.trim();
  if (!client || normalized.length < 32) return null;

  try {
    const { data, error } = await client
      .from('nexora_runtime_meta')
      .select('session_secret')
      .eq('id', 'primary')
      .maybeSingle();
    if (error) return null;
    if (data?.session_secret && typeof data.session_secret === 'string') {
      return data.session_secret;
    }

    const { error: upsertErr } = await client.from('nexora_runtime_meta').upsert(
      {
        id: 'primary',
        session_secret: normalized,
      },
      { onConflict: 'id' }
    );
    if (upsertErr) return null;
    return normalized;
  } catch {
    return null;
  }
}

export async function getOrCreateSupabaseSessionSecret(): Promise<string | null> {
  const client = getSupabaseAdminClient();
  if (!client) return null;

  try {
    const { data, error } = await client
      .from('nexora_runtime_meta')
      .select('session_secret')
      .eq('id', 'primary')
      .maybeSingle();

    if (error) {
      return null;
    }
    if (data?.session_secret && typeof data.session_secret === 'string') {
      return data.session_secret;
    }

    const generated = crypto.randomBytes(32).toString('hex');
    const { error: upsertErr } = await client.from('nexora_runtime_meta').upsert(
      {
        id: 'primary',
        session_secret: generated,
      },
      { onConflict: 'id' }
    );
    if (upsertErr) return null;
    return generated;
  } catch {
    return null;
  }
}

let bucketChecked = false;

export async function uploadMediaToSupabase(
  buffer: Buffer,
  ext: string,
  mime: string,
  folder = 'uploads'
): Promise<string | null> {
  const client = getSupabaseAdminClient();
  if (!client) return null;
  const bucket = getSupabaseMediaBucket();
  const safeFolder = folder.replace(/[^a-zA-Z0-9_-]/g, '') || 'uploads';
  const filePath = `${safeFolder}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;

  try {
    if (!bucketChecked) {
      bucketChecked = true;
      const { data: buckets } = await client.storage.listBuckets();
      const exists = Array.isArray(buckets) && buckets.some((b) => b.name === bucket);
      if (!exists) {
        await client.storage.createBucket(bucket, { public: true }).catch(() => {});
      }
    }

    const { error } = await client.storage.from(bucket).upload(filePath, buffer, {
      contentType: mime,
      upsert: false,
    });
    if (error) {
      return null;
    }

    const { data } = client.storage.from(bucket).getPublicUrl(filePath);
    return data?.publicUrl || null;
  } catch {
    return null;
  }
}
