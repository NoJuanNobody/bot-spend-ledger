import { newId, sql, sqlUnseeded } from "./db";
import { recordActivity } from "./activity";
import { addZonedDays, addZonedMonths, formatUsd, startOfZonedDay, startOfZonedMonth } from "./money";

export type CardRow = {
  id: string;
  bot_id: string;
  project_id: string;
  label: string;
  last4: string;
  brand: string;
  stripe_card_id: string | null;
  status: "active" | "frozen";
  per_tx_cap_cents: number;
  daily_cap_cents: number;
  monthly_cap_cents: number;
  allowed_mccs: string;
  blocked_mccs: string;
};

export type AuthRequest = {
  externalId: string;
  cardId?: string;
  last4?: string;
  amountCents: number;
  merchantName: string;
  merchantCategory: string;
  occurredAt?: Date | string;
};

export type AuthDecision = {
  approved: boolean;
  reason: string;
  duplicate: boolean;
  cardId: string | null;
  authorizationId: string | null;
  anomalyFlags: string[];
  remainingDailyCents: number | null;
  remainingMonthlyCents: number | null;
};

export async function evaluateAuthorization(
  input: AuthRequest,
  opts?: { unseeded?: boolean },
): Promise<AuthDecision> {
  const run = opts?.unseeded ? sqlUnseeded : sql;
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
    return decline("Amount must be a positive integer number of cents", null);
  }

  const existing = await run<{
    id: string;
    card_id: string;
    approved: boolean;
    reason: string;
    anomaly_flags: string;
  }>("select id, card_id, approved, reason, anomaly_flags from card_authorizations where external_id = $1", [
    input.externalId,
  ]);
  if (existing[0]) {
    const budget = await cardBudget(existing[0].card_id, opts);
    return {
      approved: existing[0].approved,
      reason: existing[0].reason,
      duplicate: true,
      cardId: existing[0].card_id,
      authorizationId: existing[0].id,
      anomalyFlags: parseJsonArray(existing[0].anomaly_flags),
      remainingDailyCents: budget?.remainingDailyCents ?? null,
      remainingMonthlyCents: budget?.remainingMonthlyCents ?? null,
    };
  }

  const card = await findCard(input, opts);
  if (!card) {
    await recordActivity(
      {
        kind: "authorization",
        title: "Authorization declined",
        detail: `${input.merchantName} ${formatUsd(input.amountCents)}: card not found`,
        severity: "decline",
      },
      opts,
    );
    return decline("Card not found", null);
  }

  const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
  const budget = await spendWindows(card, occurredAt, opts);
  const allowed = parseJsonArray(card.allowed_mccs);
  const blocked = parseJsonArray(card.blocked_mccs);
  const mcc = input.merchantCategory.trim();

  let approved = true;
  let reason = "Approved within card limits and merchant rules";

  if (card.status === "frozen") {
    approved = false;
    reason = "Card is frozen";
  } else if (input.amountCents > Number(card.per_tx_cap_cents)) {
    approved = false;
    reason = `Amount ${formatUsd(input.amountCents)} exceeds the per-transaction cap of ${formatUsd(Number(card.per_tx_cap_cents))}`;
  } else if (budget.dailySpentCents + input.amountCents > Number(card.daily_cap_cents)) {
    approved = false;
    reason = `Daily cap exceeded: ${formatUsd(budget.dailySpentCents)} already used of ${formatUsd(Number(card.daily_cap_cents))}`;
  } else if (budget.monthlySpentCents + input.amountCents > Number(card.monthly_cap_cents)) {
    approved = false;
    reason = `Monthly cap exceeded: ${formatUsd(budget.monthlySpentCents)} already used of ${formatUsd(Number(card.monthly_cap_cents))}`;
  } else if (blocked.includes(mcc)) {
    approved = false;
    reason = `Merchant category ${mcc} is blocked on this card`;
  } else if (allowed.length > 0 && !allowed.includes(mcc)) {
    approved = false;
    reason = `Merchant category ${mcc} is not on the allowed list`;
  }

  const anomalyFlags = approved
    ? await detectAnomalies(card, input, budget, occurredAt, opts)
    : [];

  if (approved && anomalyFlags.length > 0) {
    reason = `Approved and flagged: ${anomalyFlags.join(", ")}`;
  }

  const authorizationId = newId("auth");
  await run(
    `insert into card_authorizations
      (id, card_id, external_id, amount_cents, merchant_name, merchant_category, approved, reason, anomaly_flags, status, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      authorizationId,
      card.id,
      input.externalId,
      input.amountCents,
      input.merchantName,
      mcc,
      approved,
      reason,
      JSON.stringify(anomalyFlags),
      approved ? "approved" : "declined",
      occurredAt.toISOString(),
    ],
  );

  const remainingDailyCents = Number(card.daily_cap_cents) - budget.dailySpentCents - (approved ? input.amountCents : 0);
  const remainingMonthlyCents =
    Number(card.monthly_cap_cents) - budget.monthlySpentCents - (approved ? input.amountCents : 0);

  await recordActivity(
    {
      kind: "authorization",
      title: approved ? (anomalyFlags.length ? "Authorization flagged" : "Authorization approved") : "Authorization declined",
      detail: `${card.label} · ${input.merchantName} · ${formatUsd(input.amountCents)} · ${reason}`,
      severity: approved ? (anomalyFlags.length ? "warning" : "success") : "decline",
      cardId: card.id,
      createdAt: occurredAt,
    },
    opts,
  );

  return {
    approved,
    reason,
    duplicate: false,
    cardId: card.id,
    authorizationId,
    anomalyFlags,
    remainingDailyCents,
    remainingMonthlyCents,
  };
}

export async function cardBudget(cardId: string, opts?: { unseeded?: boolean }) {
  const run = opts?.unseeded ? sqlUnseeded : sql;
  const cards = await run<CardRow>("select * from virtual_cards where id = $1", [cardId]);
  const card = cards[0];
  if (!card) return null;
  const windows = await spendWindows(card, new Date(), opts);
  return {
    card,
    dailySpentCents: windows.dailySpentCents,
    monthlySpentCents: windows.monthlySpentCents,
    remainingDailyCents: Number(card.daily_cap_cents) - windows.dailySpentCents,
    remainingMonthlyCents: Number(card.monthly_cap_cents) - windows.monthlySpentCents,
  };
}

export async function botBudget(botId: string) {
  const cards = await sql<CardRow>("select * from virtual_cards where bot_id = $1 order by label", [botId]);
  const summaries = [];
  for (const card of cards) {
    const budget = await cardBudget(card.id);
    if (!budget) continue;
    summaries.push({
      cardId: card.id,
      label: card.label,
      last4: card.last4,
      status: card.status,
      perTransactionCapCents: Number(card.per_tx_cap_cents),
      dailyCapCents: Number(card.daily_cap_cents),
      monthlyCapCents: Number(card.monthly_cap_cents),
      dailySpentCents: budget.dailySpentCents,
      monthlySpentCents: budget.monthlySpentCents,
      remainingDailyCents: budget.remainingDailyCents,
      remainingMonthlyCents: budget.remainingMonthlyCents,
      allowedMerchantCategories: parseJsonArray(card.allowed_mccs),
      blockedMerchantCategories: parseJsonArray(card.blocked_mccs),
    });
  }

  const recent = await sql<{
    merchant_name: string;
    amount_cents: number;
    approved: boolean;
    reason: string;
    status: string;
    created_at: string;
    last4: string;
  }>(
    `select a.merchant_name, a.amount_cents, a.approved, a.reason, a.status, a.created_at, c.last4
       from card_authorizations a
       join virtual_cards c on c.id = a.card_id
      where c.bot_id = $1
      order by a.created_at desc
      limit 12`,
    [botId],
  );

  return {
    botId,
    cards: summaries,
    remainingDailyCents: summaries.reduce((sum, card) => sum + Math.max(0, card.remainingDailyCents), 0),
    remainingMonthlyCents: summaries.reduce((sum, card) => sum + Math.max(0, card.remainingMonthlyCents), 0),
    recentSpend: recent.map((row) => ({
      merchantName: row.merchant_name,
      amountCents: Number(row.amount_cents),
      approved: row.approved,
      reason: row.reason,
      status: row.status,
      last4: row.last4,
      createdAt: row.created_at,
    })),
  };
}

async function findCard(input: AuthRequest, opts?: { unseeded?: boolean }): Promise<CardRow | null> {
  const run = opts?.unseeded ? sqlUnseeded : sql;
  if (input.cardId) {
    const rows = await run<CardRow>("select * from virtual_cards where id = $1 or stripe_card_id = $1", [input.cardId]);
    if (rows[0]) return rows[0];
  }
  if (input.last4) {
    const rows = await run<CardRow>("select * from virtual_cards where last4 = $1", [input.last4]);
    if (rows[0]) return rows[0];
  }
  return null;
}

async function spendWindows(card: CardRow, at: Date, opts?: { unseeded?: boolean }) {
  const run = opts?.unseeded ? sqlUnseeded : sql;
  const dayStart = startOfZonedDay(at);
  const dayEnd = addZonedDays(dayStart, 1);
  const monthStart = startOfZonedMonth(at);
  const monthEnd = addZonedMonths(monthStart, 1);

  const daily = await run<{ spent: string | number }>(
    `select coalesce(sum(amount_cents), 0) as spent
       from card_authorizations
      where card_id = $1
        and approved = true
        and status in ('approved', 'settled')
        and created_at >= $2
        and created_at < $3`,
    [card.id, dayStart.toISOString(), dayEnd.toISOString()],
  );
  const monthly = await run<{ spent: string | number }>(
    `select coalesce(sum(amount_cents), 0) as spent
       from card_authorizations
      where card_id = $1
        and approved = true
        and status in ('approved', 'settled')
        and created_at >= $2
        and created_at < $3`,
    [card.id, monthStart.toISOString(), monthEnd.toISOString()],
  );

  return {
    dailySpentCents: Number(daily[0]?.spent ?? 0),
    monthlySpentCents: Number(monthly[0]?.spent ?? 0),
  };
}

async function detectAnomalies(
  card: CardRow,
  input: AuthRequest,
  budget: { dailySpentCents: number; monthlySpentCents: number },
  occurredAt: Date,
  opts?: { unseeded?: boolean },
): Promise<string[]> {
  const run = opts?.unseeded ? sqlUnseeded : sql;
  const flags: string[] = [];
  const remainingDaily = Number(card.daily_cap_cents) - budget.dailySpentCents;
  if (remainingDaily > 0 && input.amountCents >= Math.ceil(remainingDaily * 0.8)) {
    flags.push("near daily limit");
  }

  const seen = await run<{ n: string | number }>(
    `select count(*) as n from card_authorizations
      where card_id = $1 and lower(merchant_name) = lower($2) and approved = true`,
    [card.id, input.merchantName],
  );
  if (Number(seen[0]?.n ?? 0) === 0) flags.push("unfamiliar merchant");

  const windowStart = new Date(occurredAt.getTime() - 10 * 60 * 1000).toISOString();
  const velocity = await run<{ n: string | number }>(
    `select count(*) as n from card_authorizations
      where card_id = $1 and approved = true and created_at >= $2 and created_at <= $3`,
    [card.id, windowStart, occurredAt.toISOString()],
  );
  if (Number(velocity[0]?.n ?? 0) >= 3) flags.push("spend velocity");

  return flags;
}

function decline(reason: string, cardId: string | null): AuthDecision {
  return {
    approved: false,
    reason,
    duplicate: false,
    cardId,
    authorizationId: null,
    anomalyFlags: [],
    remainingDailyCents: null,
    remainingMonthlyCents: null,
  };
}

export function parseJsonArray(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}
