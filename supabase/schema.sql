-- Nexora AI — Permanent Supabase PostgreSQL Schema
-- Run this once in Supabase Dashboard -> SQL Editor

create table if not exists public.nexora_site_config (
  id text primary key,
  config jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.nexora_crypto_coins (
  symbol text primary key,
  name text not null,
  badge_color text not null default '#2563EB',
  networks jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.nexora_robots (
  id text primary key,
  name text not null,
  model_code text not null,
  category text not null,
  tagline text not null default '',
  description text not null default '',
  facility_hub text not null default 'Global Hub',
  rental_price numeric not null,
  daily_return_rate numeric not null,
  cycle_days integer not null,
  total_units integer not null,
  available_units integer not null,
  referral_bonus_usd numeric,
  image_url text not null default '',
  specs jsonb not null default '{}'::jsonb,
  double_yield_eligible boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.nexora_dispatches (
  id text primary key,
  category text not null,
  published_at text not null,
  title text not null,
  summary text not null,
  image_url text,
  updated_at timestamptz not null default now()
);

create table if not exists public.nexora_investors (
  id text primary key,
  email text not null unique,
  role text not null default 'investor',
  department text,
  account_status text not null default 'active',
  full_name text not null,
  phone text not null default '',
  company_name text not null default 'Personal Portfolio',
  country text not null default 'Global',
  city text,
  avatar_url text,
  investor_type text not null default 'Individual Investor',
  kyc_status text not null default 'unverified',
  verification jsonb,
  wallet_balance numeric not null default 0,
  held_balance numeric not null default 0,
  total_deposited numeric not null default 0,
  total_withdrawn numeric not null default 0,
  total_yield_collected numeric not null default 0,
  referral_code text not null unique,
  referred_by_user_id text,
  referred_by_code text,
  referred_by_name text,
  referral_bonus_earned numeric not null default 0,
  double_yield_active_until text,
  has_approved_deposit boolean not null default false,
  created_by_user_id text,
  firebase_uid text,
  password_hash text not null,
  password_salt text not null,
  created_at text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.nexora_sessions (
  id text primary key,
  token_hash text not null unique,
  investor_id text not null,
  created_at text not null,
  expires_at bigint not null
);

create index if not exists idx_nexora_sessions_token_hash on public.nexora_sessions (token_hash);
create index if not exists idx_nexora_sessions_expires_at on public.nexora_sessions (expires_at);

create table if not exists public.nexora_rentals (
  id text primary key,
  investor_id text not null,
  robot_id text not null,
  robot_name text not null,
  robot_model_code text not null,
  robot_image_url text not null default '',
  facility_hub text not null default 'Global Hub',
  quantity integer not null default 1,
  unit_price numeric not null,
  total_cost numeric not null,
  daily_return_rate numeric not null,
  daily_payout numeric not null,
  cycle_days integer not null,
  yield_multiplier numeric not null default 1,
  accrued_yield_carry numeric not null default 0,
  accrual_anchor_at text,
  status text not null default 'active',
  rented_at text not null,
  last_claimed_at text,
  collected_yield numeric not null default 0,
  simulated_days_elapsed integer not null default 0,
  updated_at timestamptz not null default now()
);

create index if not exists idx_nexora_rentals_investor_id on public.nexora_rentals (investor_id);

create table if not exists public.nexora_transactions (
  id text primary key,
  investor_id text not null,
  investor_name text,
  investor_email text,
  type text not null,
  amount numeric not null,
  net_amount numeric,
  rule_fee_usd numeric,
  fee_pct numeric,
  coin_symbol text,
  network_code text,
  wallet_address text,
  memo text,
  tx_hash text,
  receipt_image_url text,
  status text not null default 'pending',
  reference text not null default '',
  reviewed_by text,
  reviewed_at text,
  created_at text not null,
  updated_at timestamptz not null default now()
);

create index if not exists idx_nexora_transactions_investor_id on public.nexora_transactions (investor_id);

create table if not exists public.nexora_notifications (
  id text primary key,
  user_id text not null,
  title text not null,
  message text not null,
  category text not null default 'system',
  read boolean not null default false,
  action_screen text,
  created_at text not null
);

create index if not exists idx_nexora_notifications_user_id on public.nexora_notifications (user_id);

create table if not exists public.nexora_password_resets (
  id text primary key,
  email text not null,
  investor_id text,
  investor_name text,
  note text,
  status text not null default 'pending',
  resolved_by_department text,
  resolved_at text,
  created_at text not null
);

create table if not exists public.nexora_support_tickets (
  id text primary key,
  investor_id text not null,
  investor_name text not null,
  investor_email text not null,
  investor_avatar_url text,
  subject text not null,
  category text not null,
  status text not null default 'open',
  assigned_department text not null default 'Support Department',
  messages jsonb not null default '[]'::jsonb,
  created_at text not null,
  updated_at text not null
);

create index if not exists idx_nexora_support_tickets_investor_id on public.nexora_support_tickets (investor_id);

create table if not exists public.nexora_runtime_meta (
  id text primary key,
  session_secret text not null,
  updated_at timestamptz not null default now()
);

-- Lock down all tables with Row Level Security (only server-side service_role key can access)
alter table public.nexora_site_config enable row level security;
alter table public.nexora_crypto_coins enable row level security;
alter table public.nexora_robots enable row level security;
alter table public.nexora_dispatches enable row level security;
alter table public.nexora_investors enable row level security;
alter table public.nexora_sessions enable row level security;
alter table public.nexora_rentals enable row level security;
alter table public.nexora_transactions enable row level security;
alter table public.nexora_notifications enable row level security;
alter table public.nexora_password_resets enable row level security;
alter table public.nexora_support_tickets enable row level security;
alter table public.nexora_runtime_meta enable row level security;

-- Grant backend service_role full access to all Nexora tables (while RLS blocks anon/public access)
grant usage on schema public to service_role;
grant all privileges on table
  public.nexora_site_config,
  public.nexora_crypto_coins,
  public.nexora_robots,
  public.nexora_dispatches,
  public.nexora_investors,
  public.nexora_sessions,
  public.nexora_rentals,
  public.nexora_transactions,
  public.nexora_notifications,
  public.nexora_password_resets,
  public.nexora_support_tickets,
  public.nexora_runtime_meta
to service_role;

-- Optional public media bucket for uploaded KYC, avatars, receipts, and fleet images
insert into storage.buckets (id, name, public)
values ('nexora-media', 'nexora-media', true)
on conflict (id) do nothing;
