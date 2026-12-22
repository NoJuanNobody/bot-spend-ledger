create table accounts (
  id text primary key,
  code text not null unique,
  name text not null,
  type text not null check (type in ('asset', 'liability', 'equity', 'revenue', 'expense')),
  normal_balance text not null check (normal_balance in ('debit', 'credit'))
);

create table bots (
  id text primary key,
  slug text not null unique,
  name text not null,
  purpose text not null
);

create table projects (
  id text primary key,
  slug text not null unique,
  name text not null
);

create table tax_categories (
  id text primary key,
  slug text not null unique,
  name text not null,
  irs_line text not null
);

create table virtual_cards (
  id text primary key,
  bot_id text not null references bots(id),
  project_id text not null references projects(id),
  label text not null,
  last4 text not null,
  brand text not null default 'Visa',
  stripe_card_id text,
  status text not null check (status in ('active', 'frozen')),
  per_tx_cap_cents integer not null check (per_tx_cap_cents > 0),
  daily_cap_cents integer not null check (daily_cap_cents > 0),
  monthly_cap_cents integer not null check (monthly_cap_cents > 0),
  allowed_mccs text not null default '[]',
  blocked_mccs text not null default '[]',
  created_at timestamptz not null default now()
);

create table journal_entries (
  id text primary key,
  posted_at timestamptz not null,
  description text not null,
  source text not null,
  idempotency_key text not null unique,
  reverses_entry_id text references journal_entries(id),
  metadata text not null default '{}'
);

create table postings (
  id text primary key,
  journal_entry_id text not null references journal_entries(id),
  account_id text not null references accounts(id),
  direction text not null check (direction in ('debit', 'credit')),
  amount_cents integer not null check (amount_cents > 0),
  bot_id text references bots(id),
  project_id text references projects(id),
  tax_category_id text references tax_categories(id),
  card_id text references virtual_cards(id),
  memo text
);

create table ingest_events (
  id text primary key,
  idempotency_key text not null unique,
  source text not null,
  event_type text not null,
  payload text not null,
  result text not null,
  journal_entry_id text references journal_entries(id),
  created_at timestamptz not null default now()
);

create table card_authorizations (
  id text primary key,
  card_id text not null references virtual_cards(id),
  external_id text not null unique,
  amount_cents integer not null check (amount_cents > 0),
  merchant_name text not null,
  merchant_category text not null,
  approved boolean not null,
  reason text not null,
  anomaly_flags text not null default '[]',
  status text not null check (status in ('approved', 'declined', 'settled', 'reversed')),
  created_at timestamptz not null default now(),
  settled_at timestamptz
);

create table tagging_rules (
  id text primary key,
  name text not null,
  match_field text not null check (match_field in ('merchant', 'card', 'source')),
  match_value text not null,
  bot_id text references bots(id),
  project_id text references projects(id),
  tax_category_id text references tax_categories(id),
  expense_account_code text,
  priority integer not null default 100,
  active boolean not null default true
);

create table reconciliation_items (
  id text primary key,
  source text not null,
  external_id text not null,
  occurred_at timestamptz not null,
  amount_cents integer not null,
  direction text not null check (direction in ('inflow', 'outflow')),
  merchant_name text not null,
  description text not null,
  card_id text references virtual_cards(id),
  bot_id text references bots(id),
  project_id text references projects(id),
  tax_category_id text references tax_categories(id),
  journal_entry_id text references journal_entries(id),
  status text not null check (status in ('matched', 'unmatched', 'flagged', 'approved', 'reversed')),
  flags text not null default '[]',
  receipt_attached boolean not null default false,
  unique (source, external_id)
);

create table bank_feed_rows (
  id text primary key,
  source text not null,
  external_id text not null unique,
  posted_on date not null,
  amount_cents integer not null,
  description text not null,
  raw text not null,
  reconciliation_item_id text references reconciliation_items(id),
  created_at timestamptz not null default now()
);

create table bot_api_tokens (
  id text primary key,
  bot_id text not null references bots(id),
  label text not null,
  token_prefix text not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create table activity_events (
  id text primary key,
  kind text not null,
  title text not null,
  detail text not null,
  severity text not null check (severity in ('info', 'warning', 'decline', 'success')),
  card_id text,
  created_at timestamptz not null default now()
);

create index postings_entry_idx on postings (journal_entry_id);
create index postings_account_idx on postings (account_id);
create index postings_bot_idx on postings (bot_id);
create index journal_posted_idx on journal_entries (posted_at);
create index auth_card_created_idx on card_authorizations (card_id, created_at);
create index recon_status_idx on reconciliation_items (status);
create index activity_created_idx on activity_events (created_at);
