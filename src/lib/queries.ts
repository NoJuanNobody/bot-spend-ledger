import { sql } from "./db";
import { trialBalance } from "./ledger";
import { startOfZonedMonth } from "./money";
import { parseJsonArray } from "./spend";

export type LedgerFilters = {
  accountId?: string;
  botId?: string;
  projectId?: string;
  taxCategoryId?: string;
  from?: string;
  to?: string;
};

export async function dashboardData() {
  const monthStart = startOfZonedMonth(new Date()).toISOString();
  const tb = await trialBalance();
  const cash = tb.rows.find((row) => row.code === "1000")?.balanceCents ?? 0;

  const revenue = await sql<{ cents: string | number }>(
    `select coalesce(sum(p.amount_cents), 0) as cents
       from postings p
       join accounts a on a.id = p.account_id
       join journal_entries j on j.id = p.journal_entry_id
      where a.code = '4000' and p.direction = 'credit' and j.posted_at >= $1
        and not exists (select 1 from journal_entries r where r.reverses_entry_id = j.id)`,
    [monthStart],
  );
  const refunds = await sql<{ cents: string | number }>(
    `select coalesce(sum(p.amount_cents), 0) as cents
       from postings p
       join accounts a on a.id = p.account_id
       join journal_entries j on j.id = p.journal_entry_id
      where a.code = '4000' and p.direction = 'debit' and j.posted_at >= $1
        and j.source <> 'reversal'`,
    [monthStart],
  );
  const spend = await sql<{ cents: string | number }>(
    `select coalesce(sum(p.amount_cents), 0) as cents
       from postings p
       join accounts a on a.id = p.account_id
       join journal_entries j on j.id = p.journal_entry_id
      where a.type = 'expense' and p.direction = 'debit' and j.posted_at >= $1
        and not exists (select 1 from journal_entries r where r.reverses_entry_id = j.id)`,
    [monthStart],
  );
  const unreconciled = await sql<{ n: string | number }>(
    `select count(*) as n from reconciliation_items where status in ('unmatched', 'flagged')`,
  );

  const series = await sql<{ day: string; revenue: string | number; spend: string | number }>(
    `select to_char(j.posted_at at time zone 'America/New_York', 'YYYY-MM-DD') as day,
            coalesce(sum(case when a.code = '4000' and p.direction = 'credit' then p.amount_cents else 0 end), 0) as revenue,
            coalesce(sum(case when a.type = 'expense' and p.direction = 'debit' then p.amount_cents else 0 end), 0) as spend
       from journal_entries j
       join postings p on p.journal_entry_id = j.id
       join accounts a on a.id = p.account_id
      where j.posted_at >= now() - interval '90 days'
        and not exists (select 1 from journal_entries r where r.reverses_entry_id = j.id)
      group by 1
      order by 1`,
  );

  const burnByBot = await sql<{ name: string; cents: string | number }>(
    `select coalesce(b.name, 'Unassigned') as name, coalesce(sum(p.amount_cents), 0) as cents
       from postings p
       join accounts a on a.id = p.account_id
       join journal_entries j on j.id = p.journal_entry_id
       left join bots b on b.id = p.bot_id
      where a.type = 'expense' and p.direction = 'debit' and j.posted_at >= $1
        and not exists (select 1 from journal_entries r where r.reverses_entry_id = j.id)
      group by 1
      order by 2 desc`,
    [monthStart],
  );

  const spendByProject = await sql<{ name: string; cents: string | number }>(
    `select coalesce(pr.name, 'Unassigned') as name, coalesce(sum(p.amount_cents), 0) as cents
       from postings p
       join accounts a on a.id = p.account_id
       join journal_entries j on j.id = p.journal_entry_id
       left join projects pr on pr.id = p.project_id
      where a.type = 'expense' and p.direction = 'debit' and j.posted_at >= $1
        and not exists (select 1 from journal_entries r where r.reverses_entry_id = j.id)
      group by 1
      order by 2 desc`,
    [monthStart],
  );

  const spendByTax = await sql<{ name: string; cents: string | number }>(
    `select coalesce(t.name, 'Uncategorized') as name, coalesce(sum(p.amount_cents), 0) as cents
       from postings p
       join accounts a on a.id = p.account_id
       join journal_entries j on j.id = p.journal_entry_id
       left join tax_categories t on t.id = p.tax_category_id
      where a.type = 'expense' and p.direction = 'debit' and j.posted_at >= $1
        and not exists (select 1 from journal_entries r where r.reverses_entry_id = j.id)
      group by 1
      order by 2 desc`,
    [monthStart],
  );

  const feed = await sql<{
    id: string;
    kind: string;
    title: string;
    detail: string;
    severity: string;
    created_at: string;
  }>("select id, kind, title, detail, severity, created_at from activity_events order by created_at desc limit 12");

  const cards = await listCards();
  const mtdRevenue = Number(revenue[0]?.cents ?? 0) - Number(refunds[0]?.cents ?? 0);
  const mtdSpend = Number(spend[0]?.cents ?? 0);

  return {
    cashCents: cash,
    mtdRevenueCents: mtdRevenue,
    mtdSpendCents: mtdSpend,
    netCents: mtdRevenue - mtdSpend,
    unreconciledCount: Number(unreconciled[0]?.n ?? 0),
    balanced: tb.balanced,
    series: series.map((row) => ({
      day: row.day,
      revenue: Number(row.revenue) / 100,
      spend: Number(row.spend) / 100,
    })),
    burnByBot: burnByBot.map((row) => ({ name: row.name, value: Number(row.cents) / 100 })),
    spendByProject: spendByProject.map((row) => ({ name: row.name, value: Number(row.cents) / 100 })),
    spendByTax: spendByTax.map((row) => ({ name: row.name, value: Number(row.cents) / 100 })),
    feed,
    cards,
  };
}

export async function listCards() {
  const cards = await sql<{
    id: string;
    label: string;
    last4: string;
    brand: string;
    status: "active" | "frozen";
    per_tx_cap_cents: number;
    daily_cap_cents: number;
    monthly_cap_cents: number;
    allowed_mccs: string;
    blocked_mccs: string;
    bot_name: string;
    project_name: string;
    bot_id: string;
    project_id: string;
  }>(
    `select c.*, b.name as bot_name, p.name as project_name
       from virtual_cards c
       join bots b on b.id = c.bot_id
       join projects p on p.id = c.project_id
      order by c.label`,
  );

  const result = [];
  for (const card of cards) {
    const daily = await sql<{ spent: string | number }>(
      `select coalesce(sum(amount_cents), 0) as spent
         from card_authorizations
        where card_id = $1 and approved = true and status in ('approved', 'settled')
          and created_at >= date_trunc('day', now() at time zone 'America/New_York') at time zone 'America/New_York'`,
      [card.id],
    );
    const monthly = await sql<{ spent: string | number }>(
      `select coalesce(sum(amount_cents), 0) as spent
         from card_authorizations
        where card_id = $1 and approved = true and status in ('approved', 'settled')
          and created_at >= date_trunc('month', now() at time zone 'America/New_York') at time zone 'America/New_York'`,
      [card.id],
    );
    result.push({
      id: card.id,
      label: card.label,
      last4: card.last4,
      brand: card.brand,
      status: card.status,
      botId: card.bot_id,
      projectId: card.project_id,
      botName: card.bot_name,
      projectName: card.project_name,
      perTxCapCents: Number(card.per_tx_cap_cents),
      dailyCapCents: Number(card.daily_cap_cents),
      monthlyCapCents: Number(card.monthly_cap_cents),
      dailySpentCents: Number(daily[0]?.spent ?? 0),
      monthlySpentCents: Number(monthly[0]?.spent ?? 0),
      allowedMccs: parseJsonArray(card.allowed_mccs),
      blockedMccs: parseJsonArray(card.blocked_mccs),
    });
  }
  return result;
}

export async function ledgerExplorer(filters: LedgerFilters) {
  const clauses = ["1=1"];
  const params: unknown[] = [];
  const add = (sqlText: string, value: unknown) => {
    params.push(value);
    clauses.push(sqlText.replace("?", `$${params.length}`));
  };
  if (filters.accountId) add("p.account_id = ?", filters.accountId);
  if (filters.botId) add("p.bot_id = ?", filters.botId);
  if (filters.projectId) add("p.project_id = ?", filters.projectId);
  if (filters.taxCategoryId) add("p.tax_category_id = ?", filters.taxCategoryId);
  if (filters.from) add("j.posted_at >= ?", `${filters.from}T00:00:00.000Z`);
  if (filters.to) add("j.posted_at <= ?", `${filters.to}T23:59:59.999Z`);

  const rows = await sql<{
    entry_id: string;
    posted_at: string;
    description: string;
    source: string;
    idempotency_key: string;
    reverses_entry_id: string | null;
    reversed: boolean;
    account_code: string;
    account_name: string;
    direction: string;
    amount_cents: number;
    bot_name: string | null;
    project_name: string | null;
    tax_name: string | null;
    memo: string | null;
  }>(
    `select j.id as entry_id, j.posted_at, j.description, j.source, j.idempotency_key, j.reverses_entry_id,
            exists(select 1 from journal_entries r where r.reverses_entry_id = j.id) as reversed,
            a.code as account_code, a.name as account_name, p.direction, p.amount_cents,
            b.name as bot_name, pr.name as project_name, t.name as tax_name, p.memo
       from postings p
       join journal_entries j on j.id = p.journal_entry_id
       join accounts a on a.id = p.account_id
       left join bots b on b.id = p.bot_id
       left join projects pr on pr.id = p.project_id
       left join tax_categories t on t.id = p.tax_category_id
      where ${clauses.join(" and ")}
      order by j.posted_at desc, j.id, p.direction desc
      limit 500`,
    params,
  );

  const tb = await trialBalance();
  return {
    balanced: tb.balanced,
    debitCents: tb.debitCents,
    creditCents: tb.creditCents,
    trialBalance: tb.rows,
    rows: rows.map((row) => ({
      ...row,
      amount_cents: Number(row.amount_cents),
      reversed: Boolean(row.reversed),
    })),
  };
}

export async function referenceData() {
  const [accounts, bots, projects, taxes, rules, tokens] = await Promise.all([
    sql<{ id: string; code: string; name: string; type: string }>("select id, code, name, type from accounts order by code"),
    sql<{ id: string; name: string; slug: string; purpose: string }>("select id, name, slug, purpose from bots order by name"),
    sql<{ id: string; name: string }>("select id, name from projects order by name"),
    sql<{ id: string; name: string; irs_line: string }>("select id, name, irs_line from tax_categories order by name"),
    sql<{
      id: string;
      name: string;
      match_field: string;
      match_value: string;
      priority: number;
      bot_name: string | null;
      project_name: string | null;
      tax_name: string | null;
    }>(
      `select r.id, r.name, r.match_field, r.match_value, r.priority,
              b.name as bot_name, p.name as project_name, t.name as tax_name
         from tagging_rules r
         left join bots b on b.id = r.bot_id
         left join projects p on p.id = r.project_id
         left join tax_categories t on t.id = r.tax_category_id
        order by r.priority, r.name`,
    ),
    sql<{
      id: string;
      label: string;
      token_prefix: string;
      created_at: string;
      last_used_at: string | null;
      revoked_at: string | null;
      bot_name: string;
      bot_id: string;
    }>(
      `select t.id, t.label, t.token_prefix, t.created_at, t.last_used_at, t.revoked_at, t.bot_id, b.name as bot_name
         from bot_api_tokens t
         join bots b on b.id = t.bot_id
        order by t.created_at desc`,
    ),
  ]);
  return { accounts, bots, projects, taxes, rules, tokens };
}

export async function reconciliationQueue() {
  const items = await sql<{
    id: string;
    source: string;
    occurred_at: string;
    amount_cents: number;
    direction: string;
    merchant_name: string;
    description: string;
    status: string;
    flags: string;
    receipt_attached: boolean;
    journal_entry_id: string | null;
    bot_name: string | null;
    project_name: string | null;
    tax_name: string | null;
    bot_id: string | null;
    project_id: string | null;
    tax_category_id: string | null;
  }>(
    `select r.*, b.name as bot_name, p.name as project_name, t.name as tax_name
       from reconciliation_items r
       left join bots b on b.id = r.bot_id
       left join projects p on p.id = r.project_id
       left join tax_categories t on t.id = r.tax_category_id
      order by case r.status when 'flagged' then 0 when 'unmatched' then 1 else 2 end, r.occurred_at desc
      limit 200`,
  );
  return items.map((item) => ({
    ...item,
    amount_cents: Number(item.amount_cents),
    flags: parseJsonArray(item.flags),
    receipt_attached: Boolean(item.receipt_attached),
  }));
}
