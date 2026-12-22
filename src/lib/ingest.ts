import { newId, sql, sqlUnseeded } from "./db";
import { postJournalEntry, reverseJournalEntry } from "./ledger";
import { applyTaggingRules, expenseAccountForTax } from "./tagging";
import { evaluateAuthorization, type AuthDecision } from "./spend";
import { recordActivity } from "./activity";
import { formatUsd } from "./money";

type Opts = { unseeded?: boolean };

export type IngestResult = {
  duplicate: boolean;
  journalEntryId: string | null;
  reconciliationItemId: string | null;
  decision?: AuthDecision;
  message: string;
};

export async function claimIngestEvent(
  input: {
    idempotencyKey: string;
    source: string;
    eventType: string;
    payload: unknown;
  },
  opts?: Opts,
): Promise<{ duplicate: boolean; existingResult: string | null; journalEntryId: string | null }> {
  const run = opts?.unseeded ? sqlUnseeded : sql;
  const existing = await run<{ result: string; journal_entry_id: string | null }>(
    "select result, journal_entry_id from ingest_events where idempotency_key = $1",
    [input.idempotencyKey],
  );
  if (existing[0]) {
    return {
      duplicate: true,
      existingResult: existing[0].result,
      journalEntryId: existing[0].journal_entry_id,
    };
  }
  try {
    await run(
      `insert into ingest_events (id, idempotency_key, source, event_type, payload, result, journal_entry_id)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        newId("ing"),
        input.idempotencyKey,
        input.source,
        input.eventType,
        JSON.stringify(input.payload ?? {}),
        "processing",
        null,
      ],
    );
    return { duplicate: false, existingResult: null, journalEntryId: null };
  } catch (error) {
    const again = await run<{ result: string; journal_entry_id: string | null }>(
      "select result, journal_entry_id from ingest_events where idempotency_key = $1",
      [input.idempotencyKey],
    );
    if (again[0]) {
      return { duplicate: true, existingResult: again[0].result, journalEntryId: again[0].journal_entry_id };
    }
    throw error;
  }
}

async function finishIngest(
  idempotencyKey: string,
  result: IngestResult,
  opts?: Opts,
): Promise<void> {
  const run = opts?.unseeded ? sqlUnseeded : sql;
  await run("update ingest_events set result = $2, journal_entry_id = $3 where idempotency_key = $1", [
    idempotencyKey,
    JSON.stringify(result),
    result.journalEntryId,
  ]);
}

export async function ingestIssuingAuthorization(payload: unknown, opts?: Opts): Promise<AuthDecision> {
  const parsed = parseAuthorization(payload);
  const claim = await claimIngestEvent(
    {
      idempotencyKey: `stripe:auth:${parsed.externalId}`,
      source: "stripe_issuing",
      eventType: "issuing_authorization.request",
      payload,
    },
    opts,
  );
  if (claim.duplicate && claim.existingResult && claim.existingResult !== "processing") {
    const stored = JSON.parse(claim.existingResult) as { decision?: AuthDecision };
    if (stored.decision) return { ...stored.decision, duplicate: true };
  }

  const decision = await evaluateAuthorization(parsed, opts);
  await finishIngest(
    `stripe:auth:${parsed.externalId}`,
    {
      duplicate: decision.duplicate,
      journalEntryId: null,
      reconciliationItemId: null,
      decision,
      message: decision.reason,
    },
    opts,
  );
  return decision;
}

export async function ingestStripeEvent(event: StripeEvent, opts?: Opts): Promise<IngestResult> {
  const idempotencyKey = `stripe:event:${event.id}`;
  const claim = await claimIngestEvent(
    {
      idempotencyKey,
      source: "stripe",
      eventType: event.type,
      payload: event,
    },
    opts,
  );
  if (claim.duplicate) {
    return {
      duplicate: true,
      journalEntryId: claim.journalEntryId,
      reconciliationItemId: null,
      message: "Duplicate Stripe event ignored",
    };
  }

  let result: IngestResult;
  switch (event.type) {
    case "issuing_transaction.created":
      result = await postIssuingTransaction(event, opts);
      break;
    case "payment_intent.succeeded":
      result = await postPaymentIntent(event, opts);
      break;
    case "charge.refunded":
      result = await postRefund(event, opts);
      break;
    case "payout.paid":
      result = await postPayout(event, opts);
      break;
    default:
      result = {
        duplicate: false,
        journalEntryId: null,
        reconciliationItemId: null,
        message: `Ignored unsupported event ${event.type}`,
      };
  }
  await finishIngest(idempotencyKey, result, opts);
  return result;
}

async function postIssuingTransaction(event: StripeEvent, opts?: Opts): Promise<IngestResult> {
  const object = event.data.object;
  const amountCents = Math.abs(Number(object.amount ?? 0));
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new Error("Issuing transaction amount must be positive cents");
  }
  const merchantName = String(object.merchant_data?.name ?? object.merchant_name ?? "Unknown merchant");
  const merchantCategory = String(
    object.merchant_data?.category_code ?? object.merchant_category ?? object.merchant_data?.category ?? "0000",
  );
  const cardObject = object.card && typeof object.card === "object" ? object.card : null;
  const cardRef = String(cardObject?.id ?? (typeof object.card === "string" ? object.card : "") ?? object.card_id ?? "");
  const last4 = cardObject?.last4 ? String(cardObject.last4) : undefined;
  const authId = object.authorization ? String(object.authorization) : null;
  const occurredAt = event.created ? new Date(Number(event.created) * 1000) : new Date();

  const run = opts?.unseeded ? sqlUnseeded : sql;
  const cards = await run<{ id: string; bot_id: string; project_id: string; last4: string; daily_cap_cents: number }>(
    "select id, bot_id, project_id, last4, daily_cap_cents from virtual_cards where id = $1 or stripe_card_id = $1 or last4 = $2",
    [cardRef, last4 ?? ""],
  );
  const card = cards[0];

  if (authId) {
    await run(
      `update card_authorizations
          set status = 'settled', settled_at = $2
        where external_id = $1 and approved = true`,
      [authId, occurredAt.toISOString()],
    );
  } else if (card) {
    await run(
      `insert into card_authorizations
        (id, card_id, external_id, amount_cents, merchant_name, merchant_category, approved, reason, anomaly_flags, status, created_at, settled_at)
       values ($1, $2, $3, $4, $5, $6, true, $7, '[]', 'settled', $8, $8)
       on conflict (external_id) do nothing`,
      [
        newId("auth"),
        card.id,
        `settle:${event.id}`,
        amountCents,
        merchantName,
        merchantCategory,
        "Settled without a prior authorization record",
        occurredAt.toISOString(),
      ],
    );
  }

  const tags = await applyTaggingRules(
    { merchantName, cardId: card?.id, source: "stripe_issuing" },
    opts,
  );
  const taxSlug = tags.taxCategoryId
    ? (
        await run<{ slug: string }>("select slug from tax_categories where id = $1", [tags.taxCategoryId])
      )[0]?.slug
    : null;
  const expenseCode = tags.expenseAccountCode ?? expenseAccountForTax(taxSlug);

  const journal = await postJournalEntry(
    {
      description: `Card spend · ${merchantName}`,
      source: "stripe_issuing",
      idempotencyKey: `stripe:issuing_txn:${object.id ?? event.id}`,
      postedAt: occurredAt,
      metadata: { eventId: event.id, merchantName, cardId: card?.id ?? null },
      postings: [
        {
          accountCode: expenseCode,
          direction: "debit",
          amountCents,
          botId: tags.botId ?? card?.bot_id ?? null,
          projectId: tags.projectId ?? card?.project_id ?? null,
          taxCategoryId: tags.taxCategoryId,
          cardId: card?.id ?? null,
          memo: merchantName,
        },
        {
          accountCode: "1100",
          direction: "credit",
          amountCents,
          botId: tags.botId ?? card?.bot_id ?? null,
          projectId: tags.projectId ?? card?.project_id ?? null,
          taxCategoryId: tags.taxCategoryId,
          cardId: card?.id ?? null,
          memo: "Stripe Issuing settlement",
        },
      ],
    },
    opts,
  );

  const flags = await settlementFlags({
    merchantName,
    amountCents,
    cardId: card?.id ?? null,
    dailyCapCents: card ? Number(card.daily_cap_cents) : null,
    tagged: Boolean(tags.ruleId),
    receiptAttached: false,
  }, opts);

  const reconId = await upsertReconItem(
    {
      source: "stripe_issuing",
      externalId: String(object.id ?? event.id),
      occurredAt,
      amountCents,
      direction: "outflow",
      merchantName,
      description: `Issuing settlement ${merchantName}`,
      cardId: card?.id ?? null,
      botId: tags.botId ?? card?.bot_id ?? null,
      projectId: tags.projectId ?? card?.project_id ?? null,
      taxCategoryId: tags.taxCategoryId,
      journalEntryId: journal.id,
      flags,
      receiptAttached: false,
    },
    opts,
  );

  await recordActivity(
    {
      kind: "settlement",
      title: flags.length ? "Settlement posted and flagged" : "Settlement posted",
      detail: `${merchantName} ${formatUsd(amountCents)} posted to the ledger`,
      severity: flags.length ? "warning" : "success",
      cardId: card?.id ?? null,
      createdAt: occurredAt,
    },
    opts,
  );

  return {
    duplicate: journal.duplicate,
    journalEntryId: journal.id,
    reconciliationItemId: reconId,
    message: journal.duplicate ? "Settlement already posted" : "Settlement posted to the ledger",
  };
}

async function postPaymentIntent(event: StripeEvent, opts?: Opts): Promise<IngestResult> {
  const object = event.data.object;
  const amountCents = Number(object.amount_received ?? object.amount ?? 0);
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new Error("Payment amount must be positive cents");
  }
  const merchantName = String(object.description ?? object.customer_name ?? "Client payment");
  const occurredAt = event.created ? new Date(Number(event.created) * 1000) : new Date();
  const tags = await applyTaggingRules({ merchantName, source: "stripe_revenue" }, opts);

  const journal = await postJournalEntry(
    {
      description: `Client revenue · ${merchantName}`,
      source: "stripe_revenue",
      idempotencyKey: `stripe:payment:${object.id ?? event.id}`,
      postedAt: occurredAt,
      metadata: { eventId: event.id },
      postings: [
        {
          accountCode: "1100",
          direction: "debit",
          amountCents,
          botId: tags.botId,
          projectId: tags.projectId,
          taxCategoryId: tags.taxCategoryId,
          memo: merchantName,
        },
        {
          accountCode: "4000",
          direction: "credit",
          amountCents,
          botId: tags.botId,
          projectId: tags.projectId,
          taxCategoryId: tags.taxCategoryId,
          memo: merchantName,
        },
      ],
    },
    opts,
  );

  const reconId = await upsertReconItem(
    {
      source: "stripe_revenue",
      externalId: String(object.id ?? event.id),
      occurredAt,
      amountCents,
      direction: "inflow",
      merchantName,
      description: merchantName,
      cardId: null,
      botId: tags.botId,
      projectId: tags.projectId,
      taxCategoryId: tags.taxCategoryId,
      journalEntryId: journal.id,
      flags: tags.ruleId ? [] : ["unfamiliar merchant"],
      receiptAttached: true,
    },
    opts,
  );

  return {
    duplicate: journal.duplicate,
    journalEntryId: journal.id,
    reconciliationItemId: reconId,
    message: "Revenue posted to Stripe Clearing",
  };
}

async function postRefund(event: StripeEvent, opts?: Opts): Promise<IngestResult> {
  const object = event.data.object;
  const amountCents = Number(object.amount_refunded ?? object.amount ?? 0);
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new Error("Refund amount must be positive cents");
  }
  const merchantName = String(object.description ?? "Client refund");
  const occurredAt = event.created ? new Date(Number(event.created) * 1000) : new Date();

  const journal = await postJournalEntry(
    {
      description: `Refund · ${merchantName}`,
      source: "stripe_refund",
      idempotencyKey: `stripe:refund:${object.id ?? event.id}`,
      postedAt: occurredAt,
      postings: [
        { accountCode: "4000", direction: "debit", amountCents, memo: merchantName },
        { accountCode: "1100", direction: "credit", amountCents, memo: "Refund from clearing" },
      ],
    },
    opts,
  );

  const reconId = await upsertReconItem(
    {
      source: "stripe_refund",
      externalId: String(object.id ?? event.id),
      occurredAt,
      amountCents,
      direction: "outflow",
      merchantName,
      description: `Refund ${merchantName}`,
      cardId: null,
      botId: null,
      projectId: null,
      taxCategoryId: null,
      journalEntryId: journal.id,
      flags: [],
      receiptAttached: true,
    },
    opts,
  );

  return {
    duplicate: journal.duplicate,
    journalEntryId: journal.id,
    reconciliationItemId: reconId,
    message: "Refund posted",
  };
}

async function postPayout(event: StripeEvent, opts?: Opts): Promise<IngestResult> {
  const object = event.data.object;
  const amountCents = Number(object.amount ?? 0);
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new Error("Payout amount must be positive cents");
  }
  const occurredAt = event.created ? new Date(Number(event.created) * 1000) : new Date();
  const journal = await postJournalEntry(
    {
      description: "Stripe payout to operating cash",
      source: "stripe_payout",
      idempotencyKey: `stripe:payout:${object.id ?? event.id}`,
      postedAt: occurredAt,
      postings: [
        { accountCode: "1000", direction: "debit", amountCents, memo: "Payout received" },
        { accountCode: "1100", direction: "credit", amountCents, memo: "Cleared from Stripe" },
      ],
    },
    opts,
  );

  const reconId = await upsertReconItem(
    {
      source: "stripe_payout",
      externalId: String(object.id ?? event.id),
      occurredAt,
      amountCents,
      direction: "inflow",
      merchantName: "Stripe payout",
      description: "Payout to cash",
      cardId: null,
      botId: null,
      projectId: null,
      taxCategoryId: null,
      journalEntryId: journal.id,
      flags: [],
      receiptAttached: true,
    },
    opts,
  );

  return {
    duplicate: journal.duplicate,
    journalEntryId: journal.id,
    reconciliationItemId: reconId,
    message: "Payout moved from Stripe Clearing to Cash",
  };
}

export async function ingestBankRow(
  row: {
    source: "csv" | "plaid";
    externalId: string;
    postedOn: string;
    amountCents: number;
    description: string;
    raw?: unknown;
  },
  opts?: Opts,
): Promise<IngestResult> {
  const run = opts?.unseeded ? sqlUnseeded : sql;
  const idempotencyKey = `${row.source}:${row.externalId}`;
  const claim = await claimIngestEvent(
    {
      idempotencyKey,
      source: row.source,
      eventType: "bank_row",
      payload: row,
    },
    opts,
  );
  if (claim.duplicate) {
    return {
      duplicate: true,
      journalEntryId: claim.journalEntryId,
      reconciliationItemId: null,
      message: "Duplicate bank row ignored",
    };
  }

  const amountCents = Math.abs(row.amountCents);
  const direction = row.amountCents >= 0 ? "inflow" : "outflow";
  const occurredAt = new Date(`${row.postedOn}T12:00:00.000Z`);
  const tags = await applyTaggingRules({ merchantName: row.description, source: row.source }, opts);

  const match = await findLedgerMatch(amountCents, occurredAt, direction, opts);
  const possibleDuplicate = !match && (await findPossibleDuplicate(amountCents, occurredAt, direction, opts));
  const flags: string[] = [];
  if (!match) flags.push("unmatched bank row");
  if (!tags.ruleId) flags.push("unfamiliar merchant");
  if (direction === "outflow" && amountCents >= 25000) flags.push("missing receipt");
  if (possibleDuplicate) flags.push("possible duplicate");

  let journalEntryId = match?.journal_entry_id ?? null;
  if (!journalEntryId && !possibleDuplicate && tags.ruleId && direction === "outflow") {
    const taxSlug = tags.taxCategoryId
      ? (await run<{ slug: string }>("select slug from tax_categories where id = $1", [tags.taxCategoryId]))[0]?.slug
      : null;
    const journal = await postJournalEntry(
      {
        description: `Bank charge · ${row.description}`,
        source: row.source,
        idempotencyKey: `bankpost:${idempotencyKey}`,
        postedAt: occurredAt,
        postings: [
          {
            accountCode: tags.expenseAccountCode ?? expenseAccountForTax(taxSlug),
            direction: "debit",
            amountCents,
            botId: tags.botId,
            projectId: tags.projectId,
            taxCategoryId: tags.taxCategoryId,
            memo: row.description,
          },
          {
            accountCode: "1000",
            direction: "credit",
            amountCents,
            botId: tags.botId,
            projectId: tags.projectId,
            taxCategoryId: tags.taxCategoryId,
            memo: row.description,
          },
        ],
      },
      opts,
    );
    journalEntryId = journal.id;
  } else if (!journalEntryId && !possibleDuplicate && tags.ruleId && direction === "inflow") {
    const journal = await postJournalEntry(
      {
        description: `Bank deposit · ${row.description}`,
        source: row.source,
        idempotencyKey: `bankpost:${idempotencyKey}`,
        postedAt: occurredAt,
        postings: [
          { accountCode: "1000", direction: "debit", amountCents, memo: row.description },
          {
            accountCode: "4000",
            direction: "credit",
            amountCents,
            taxCategoryId: tags.taxCategoryId,
            memo: row.description,
          },
        ],
      },
      opts,
    );
    journalEntryId = journal.id;
  }

  const reconId = await upsertReconItem(
    {
      source: row.source,
      externalId: row.externalId,
      occurredAt,
      amountCents,
      direction,
      merchantName: row.description,
      description: row.description,
      cardId: null,
      botId: tags.botId,
      projectId: tags.projectId,
      taxCategoryId: tags.taxCategoryId,
      journalEntryId,
      flags: journalEntryId && flags.filter((flag) => flag !== "unmatched bank row").length === 0 ? [] : flags,
      receiptAttached: direction === "inflow",
    },
    opts,
  );

  await run(
    `insert into bank_feed_rows (id, source, external_id, posted_on, amount_cents, description, raw, reconciliation_item_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      newId("bank"),
      row.source,
      row.externalId,
      row.postedOn,
      row.amountCents,
      row.description,
      JSON.stringify(row.raw ?? row),
      reconId,
    ],
  );

  const result = {
    duplicate: false,
    journalEntryId,
    reconciliationItemId: reconId,
    message: journalEntryId ? "Bank row reconciled" : "Bank row queued for review",
  };
  await finishIngest(idempotencyKey, result, opts);
  return result;
}

export async function approveReconItem(itemId: string): Promise<void> {
  await sql("update reconciliation_items set status = 'approved', flags = '[]' where id = $1", [itemId]);
}

export async function categorizeReconItem(
  itemId: string,
  input: {
    botId: string | null;
    projectId: string | null;
    taxCategoryId: string | null;
    expenseAccountCode?: string | null;
  },
): Promise<{ journalEntryId: string | null }> {
  const items = await sql<{
    id: string;
    source: string;
    external_id: string;
    occurred_at: string;
    amount_cents: number;
    direction: "inflow" | "outflow";
    merchant_name: string;
    journal_entry_id: string | null;
    card_id: string | null;
  }>("select * from reconciliation_items where id = $1", [itemId]);
  const item = items[0];
  if (!item) throw new Error("Reconciliation item not found");

  const taxSlug = input.taxCategoryId
    ? (await sql<{ slug: string }>("select slug from tax_categories where id = $1", [input.taxCategoryId]))[0]?.slug
    : null;

  let journalEntryId = item.journal_entry_id;
  if (journalEntryId) {
    const reversal = await reverseJournalEntry(journalEntryId, `Recategorize ${item.merchant_name}`);
    const amountCents = Number(item.amount_cents);
    const cashOrClearing = item.source.startsWith("stripe") ? "1100" : "1000";
    const repost = await postJournalEntry({
      description: `Recategorized · ${item.merchant_name}`,
      source: "reconciliation",
      idempotencyKey: `recat:${item.id}:${reversal.id}`,
      postedAt: item.occurred_at,
      postings:
        item.direction === "outflow"
          ? [
              {
                accountCode: input.expenseAccountCode ?? expenseAccountForTax(taxSlug),
                direction: "debit",
                amountCents,
                botId: input.botId,
                projectId: input.projectId,
                taxCategoryId: input.taxCategoryId,
                cardId: item.card_id,
                memo: item.merchant_name,
              },
              {
                accountCode: cashOrClearing,
                direction: "credit",
                amountCents,
                botId: input.botId,
                projectId: input.projectId,
                taxCategoryId: input.taxCategoryId,
                cardId: item.card_id,
              },
            ]
          : [
              { accountCode: cashOrClearing === "1100" ? "1100" : "1000", direction: "debit", amountCents },
              {
                accountCode: "4000",
                direction: "credit",
                amountCents,
                botId: input.botId,
                projectId: input.projectId,
                taxCategoryId: input.taxCategoryId,
              },
            ],
    });
    journalEntryId = repost.id;
  } else {
    const amountCents = Number(item.amount_cents);
    const posted = await postJournalEntry({
      description: `Categorized · ${item.merchant_name}`,
      source: "reconciliation",
      idempotencyKey: `categorize:${item.id}`,
      postedAt: item.occurred_at,
      postings:
        item.direction === "outflow"
          ? [
              {
                accountCode: input.expenseAccountCode ?? expenseAccountForTax(taxSlug),
                direction: "debit",
                amountCents,
                botId: input.botId,
                projectId: input.projectId,
                taxCategoryId: input.taxCategoryId,
                memo: item.merchant_name,
              },
              { accountCode: "1000", direction: "credit", amountCents, memo: item.merchant_name },
            ]
          : [
              { accountCode: "1000", direction: "debit", amountCents },
              {
                accountCode: "4000",
                direction: "credit",
                amountCents,
                taxCategoryId: input.taxCategoryId,
                memo: item.merchant_name,
              },
            ],
    });
    journalEntryId = posted.id;
  }

  await sql(
    `update reconciliation_items
        set bot_id = $2, project_id = $3, tax_category_id = $4, journal_entry_id = $5, status = 'matched', flags = '[]'
      where id = $1`,
    [itemId, input.botId, input.projectId, input.taxCategoryId, journalEntryId],
  );
  return { journalEntryId };
}

export async function reverseReconItem(itemId: string, reason: string): Promise<{ reversalId: string | null }> {
  const items = await sql<{ journal_entry_id: string | null; merchant_name: string }>(
    "select journal_entry_id, merchant_name from reconciliation_items where id = $1",
    [itemId],
  );
  const item = items[0];
  if (!item) throw new Error("Reconciliation item not found");
  let reversalId: string | null = null;
  if (item.journal_entry_id) {
    const reversal = await reverseJournalEntry(item.journal_entry_id, reason || `Reverse ${item.merchant_name}`);
    reversalId = reversal.id;
  }
  await sql("update reconciliation_items set status = 'reversed' where id = $1", [itemId]);
  return { reversalId };
}

async function settlementFlags(
  input: {
    merchantName: string;
    amountCents: number;
    cardId: string | null;
    dailyCapCents: number | null;
    tagged: boolean;
    receiptAttached: boolean;
  },
  opts?: Opts,
): Promise<string[]> {
  const flags: string[] = [];
  if (!input.tagged) flags.push("unfamiliar merchant");
  if (!input.receiptAttached && input.amountCents >= 15000) flags.push("missing receipt");
  if (input.dailyCapCents && input.amountCents >= Math.ceil(input.dailyCapCents * 0.8)) {
    flags.push("near-limit spend");
  }
  if (input.cardId) {
    const run = opts?.unseeded ? sqlUnseeded : sql;
    const prior = await run<{ n: string | number }>(
      `select count(*) as n from reconciliation_items
        where card_id = $1 and lower(merchant_name) = lower($2)`,
      [input.cardId, input.merchantName],
    );
    if (Number(prior[0]?.n ?? 0) === 0 && !flags.includes("unfamiliar merchant")) {
      const seenAuth = await run<{ n: string | number }>(
        `select count(*) as n from card_authorizations
          where card_id = $1 and lower(merchant_name) = lower($2)`,
        [input.cardId, input.merchantName],
      );
      if (Number(seenAuth[0]?.n ?? 0) <= 1) flags.push("unfamiliar merchant");
    }
  }
  return flags;
}

async function upsertReconItem(
  item: {
    source: string;
    externalId: string;
    occurredAt: Date;
    amountCents: number;
    direction: "inflow" | "outflow";
    merchantName: string;
    description: string;
    cardId: string | null;
    botId: string | null;
    projectId: string | null;
    taxCategoryId: string | null;
    journalEntryId: string | null;
    flags: string[];
    receiptAttached: boolean;
  },
  opts?: Opts,
): Promise<string> {
  const run = opts?.unseeded ? sqlUnseeded : sql;
  const existing = await run<{ id: string }>(
    "select id from reconciliation_items where source = $1 and external_id = $2",
    [item.source, item.externalId],
  );
  if (existing[0]) return existing[0].id;
  const id = newId("rec");
  const status = item.flags.length > 0 ? "flagged" : item.journalEntryId ? "matched" : "unmatched";
  await run(
    `insert into reconciliation_items
      (id, source, external_id, occurred_at, amount_cents, direction, merchant_name, description, card_id, bot_id, project_id, tax_category_id, journal_entry_id, status, flags, receipt_attached)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      id,
      item.source,
      item.externalId,
      item.occurredAt.toISOString(),
      item.amountCents,
      item.direction,
      item.merchantName,
      item.description,
      item.cardId,
      item.botId,
      item.projectId,
      item.taxCategoryId,
      item.journalEntryId,
      status,
      JSON.stringify(item.flags),
      item.receiptAttached,
    ],
  );
  return id;
}

async function findPossibleDuplicate(
  amountCents: number,
  occurredAt: Date,
  direction: "inflow" | "outflow",
  opts?: Opts,
): Promise<boolean> {
  const run = opts?.unseeded ? sqlUnseeded : sql;
  const start = new Date(occurredAt.getTime() - 5 * 24 * 60 * 60 * 1000).toISOString();
  const end = new Date(occurredAt.getTime() + 5 * 24 * 60 * 60 * 1000).toISOString();
  const account = direction === "inflow" ? "4000" : "1000";
  const side = direction === "inflow" ? "credit" : "credit";
  const rows = await run<{ n: string | number }>(
    `select count(*) as n
       from postings p
       join accounts a on a.id = p.account_id
       join journal_entries j on j.id = p.journal_entry_id
      where a.code = $1
        and p.direction = $2
        and p.amount_cents = $3
        and j.posted_at >= $4
        and j.posted_at <= $5
        and not exists (select 1 from journal_entries r where r.reverses_entry_id = j.id)`,
    [account, side, amountCents, start, end],
  );
  return Number(rows[0]?.n ?? 0) > 0;
}

async function findLedgerMatch(
  amountCents: number,
  occurredAt: Date,
  direction: "inflow" | "outflow",
  opts?: Opts,
): Promise<{ journal_entry_id: string } | null> {
  const run = opts?.unseeded ? sqlUnseeded : sql;
  const start = new Date(occurredAt.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString();
  const end = new Date(occurredAt.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString();
  const account = direction === "inflow" ? "1000" : "1000";
  const side = direction === "inflow" ? "debit" : "credit";
  const rows = await run<{ journal_entry_id: string }>(
    `select p.journal_entry_id
       from postings p
       join accounts a on a.id = p.account_id
       join journal_entries j on j.id = p.journal_entry_id
      where a.code = $1
        and p.direction = $2
        and p.amount_cents = $3
        and j.posted_at >= $4
        and j.posted_at <= $5
        and not exists (
          select 1 from reconciliation_items r
           where r.journal_entry_id = p.journal_entry_id
             and r.source in ('csv', 'plaid')
        )
      order by j.posted_at desc
      limit 1`,
    [account, side, amountCents, start, end],
  );
  return rows[0] ?? null;
}

export type StripeEvent = {
  id: string;
  type: string;
  created?: number;
  data: {
    object: {
      id?: string;
      amount?: number;
      amount_received?: number;
      amount_refunded?: number;
      description?: string;
      customer_name?: string;
      merchant_name?: string;
      merchant_category?: string;
      authorization?: string;
      card?: { id?: string; last4?: string } | string;
      card_id?: string;
      merchant_data?: { name?: string; category?: string; category_code?: string };
    };
  };
};

function parseAuthorization(payload: unknown): {
  externalId: string;
  cardId?: string;
  last4?: string;
  amountCents: number;
  merchantName: string;
  merchantCategory: string;
} {
  const body = (payload ?? {}) as Record<string, unknown>;
  const dataObject =
    body.data && typeof body.data === "object" && body.data !== null && "object" in body.data
      ? ((body.data as { object: Record<string, unknown> }).object ?? body)
      : body;
  const merchant = (dataObject.merchant_data ?? {}) as Record<string, unknown>;
  const card = dataObject.card;
  const cardId =
    typeof card === "string"
      ? card
      : card && typeof card === "object" && "id" in card
        ? String((card as { id?: string }).id ?? "")
        : String(dataObject.card_id ?? dataObject.cardId ?? "");
  const last4 =
    card && typeof card === "object" && "last4" in card
      ? String((card as { last4?: string }).last4 ?? "")
      : String(dataObject.last4 ?? "");
  const amountCents = Number(dataObject.amount ?? dataObject.amountCents ?? dataObject.pending_request_amount ?? 0);
  return {
    externalId: String(dataObject.id ?? body.id ?? ""),
    cardId: cardId || undefined,
    last4: last4 || undefined,
    amountCents,
    merchantName: String(merchant.name ?? dataObject.merchant_name ?? dataObject.merchantName ?? "Unknown merchant"),
    merchantCategory: String(
      merchant.category_code ?? dataObject.merchant_category ?? dataObject.merchantCategory ?? merchant.category ?? "0000",
    ),
  };
}
