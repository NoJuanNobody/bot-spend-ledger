import { sqlUnseeded } from "./db";
import { postJournalEntry } from "./ledger";
import { recordActivity } from "./activity";

const ACCOUNTS = [
  ["acct_cash", "1000", "Cash", "asset", "debit"],
  ["acct_clearing", "1100", "Stripe Clearing", "asset", "debit"],
  ["acct_revenue", "4000", "Revenue", "revenue", "credit"],
  ["acct_opex", "5000", "Bot OpEx", "expense", "debit"],
  ["acct_hosting", "5100", "Hosting & APIs", "expense", "debit"],
  ["acct_equity", "3000", "Owner Equity", "equity", "credit"],
] as const;

export async function seedIfEmpty(): Promise<void> {
  const existing = await sqlUnseeded<{ n: string | number }>("select count(*) as n from accounts");
  if (Number(existing[0]?.n ?? 0) > 0) return;
  await seedBooks();
}

export async function seedBooks(): Promise<void> {
  for (const [id, code, name, type, normal] of ACCOUNTS) {
    await sqlUnseeded(
      "insert into accounts (id, code, name, type, normal_balance) values ($1, $2, $3, $4, $5)",
      [id, code, name, type, normal],
    );
  }

  const bots = [
    ["bot_devops", "devops", "DevOps Bot", "Keeps Railway, deploys, and runtime hosts healthy"],
    ["bot_content", "content", "Content Bot", "Produces media, edits, and publishing assets"],
    ["bot_research", "research", "Research Bot", "Runs model APIs, search, and evaluation jobs"],
    ["bot_centech", "centech", "Centech Ops", "Handles client delivery tooling and ops subscriptions"],
  ] as const;
  for (const bot of bots) {
    await sqlUnseeded("insert into bots (id, slug, name, purpose) values ($1, $2, $3, $4)", [...bot]);
  }

  const projects = [
    ["proj_railway", "railway", "Railway"],
    ["proj_media", "media", "Media"],
    ["proj_apis", "apis", "APIs"],
    ["proj_centech", "centech", "Centech Ops"],
  ] as const;
  for (const project of projects) {
    await sqlUnseeded("insert into projects (id, slug, name) values ($1, $2, $3)", [...project]);
  }

  const taxes = [
    ["tax_hosting", "cloud-hosting", "Cloud & Hosting", "Schedule C · other expenses / hosting"],
    ["tax_api", "api-usage", "API Usage", "Schedule C · other expenses / software APIs"],
    ["tax_software", "software-subscriptions", "Software Subscriptions", "Schedule C · office expense / software"],
    ["tax_revenue", "client-revenue", "Client Revenue", "Schedule C · gross receipts"],
    ["tax_media", "media-production", "Media Production", "Schedule C · advertising / production"],
    ["tax_ops", "office-operations", "Office & Operations", "Schedule C · office expense"],
  ] as const;
  for (const tax of taxes) {
    await sqlUnseeded("insert into tax_categories (id, slug, name, irs_line) values ($1, $2, $3, $4)", [...tax]);
  }

  const cards = [
    ["card_devops", "bot_devops", "proj_railway", "DevOps Bot / Railway", "4412", 25000, 20000, 90000, ["4816", "5734", "7372"], ["7995", "5813", "5921"]],
    ["card_content", "bot_content", "proj_media", "Content Bot / Media", "8821", 40000, 30000, 150000, ["5817", "7311", "7333", "5734"], ["7995", "5813"]],
    ["card_research", "bot_research", "proj_apis", "Research Bot / APIs", "1904", 50000, 35000, 180000, ["5734", "7372", "4816", "7399"], ["7995", "5921"]],
    ["card_centech", "bot_centech", "proj_centech", "Centech Ops", "7730", 20000, 15000, 70000, ["5734", "7399", "4816"], ["7995", "5813", "5921"]],
  ] as const;
  for (const card of cards) {
    await sqlUnseeded(
      `insert into virtual_cards
        (id, bot_id, project_id, label, last4, status, per_tx_cap_cents, daily_cap_cents, monthly_cap_cents, allowed_mccs, blocked_mccs)
       values ($1,$2,$3,$4,$5,'active',$6,$7,$8,$9,$10)`,
      [card[0], card[1], card[2], card[3], card[4], card[5], card[6], card[7], JSON.stringify(card[8]), JSON.stringify(card[9])],
    );
  }

  const rules = [
    ["rule_railway", "Railway hosting", "merchant", "railway", "bot_devops", "proj_railway", "tax_hosting", "5100", 10],
    ["rule_vercel", "Vercel hosting", "merchant", "vercel", "bot_devops", "proj_railway", "tax_hosting", "5100", 11],
    ["rule_openai", "OpenAI usage", "merchant", "openai", "bot_research", "proj_apis", "tax_api", "5100", 20],
    ["rule_anthropic", "Anthropic usage", "merchant", "anthropic", "bot_research", "proj_apis", "tax_api", "5100", 21],
    ["rule_runway", "Runway media", "merchant", "runway", "bot_content", "proj_media", "tax_media", "5000", 30],
    ["rule_midjourney", "Midjourney media", "merchant", "midjourney", "bot_content", "proj_media", "tax_media", "5000", 31],
    ["rule_notion", "Notion software", "merchant", "notion", "bot_centech", "proj_centech", "tax_software", "5100", 40],
    ["rule_linear", "Linear software", "merchant", "linear", "bot_centech", "proj_centech", "tax_software", "5100", 41],
    ["rule_stripe_rev", "Stripe client revenue", "source", "stripe_revenue", null, "proj_centech", "tax_revenue", null, 5],
    ["rule_client", "Centech client deposits", "merchant", "centech", "bot_centech", "proj_centech", "tax_revenue", null, 6],
    ["rule_northline", "Northline Media revenue", "merchant", "northline", "bot_content", "proj_media", "tax_revenue", null, 7],
    ["rule_harbor", "Harbor Analytics revenue", "merchant", "harbor", "bot_research", "proj_apis", "tax_revenue", null, 8],
  ] as const;
  for (const rule of rules) {
    await sqlUnseeded(
      `insert into tagging_rules
        (id, name, match_field, match_value, bot_id, project_id, tax_category_id, expense_account_code, priority)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [...rule],
    );
  }

  const today = new Date();
  const day = (offset: number, hour = 15) => {
    const date = new Date(today);
    date.setUTCDate(date.getUTCDate() + offset);
    date.setUTCHours(hour, 12, 0, 0);
    return date;
  };

  await postJournalEntry(
    {
      description: "Owner capital contribution",
      source: "opening",
      idempotencyKey: "seed:opening-equity",
      postedAt: day(-82, 13),
      postings: [
        { accountCode: "1000", direction: "debit", amountCents: 2_450_000, memo: "Opening cash" },
        { accountCode: "3000", direction: "credit", amountCents: 2_450_000, memo: "Owner equity" },
      ],
    },
    { unseeded: true },
  );

  const revenues = [
    [-78, "Centech monthly retainer", 420_000, "bot_centech", "proj_centech"],
    [-76, "Northline Media production", 280_000, "bot_content", "proj_media"],
    [-70, "Harbor Analytics research sprint", 165_000, "bot_research", "proj_apis"],
    [-48, "Centech monthly retainer", 420_000, "bot_centech", "proj_centech"],
    [-46, "Northline Media production", 280_000, "bot_content", "proj_media"],
    [-40, "Harbor Analytics research sprint", 185_000, "bot_research", "proj_apis"],
    [-18, "Centech monthly retainer", 420_000, "bot_centech", "proj_centech"],
    [-16, "Northline Media production", 310_000, "bot_content", "proj_media"],
    [-9, "Harbor Analytics research sprint", 175_000, "bot_research", "proj_apis"],
    [-3, "Centech change order", 96_000, "bot_centech", "proj_centech"],
  ] as const;

  for (const [offset, name, amount, botId, projectId] of revenues) {
    await postJournalEntry(
      {
        description: `Client revenue · ${name}`,
        source: "stripe_revenue",
        idempotencyKey: `seed:rev:${offset}:${name}`,
        postedAt: day(offset, 16),
        postings: [
          { accountCode: "1100", direction: "debit", amountCents: amount, botId, projectId, taxCategoryId: "tax_revenue", memo: name },
          { accountCode: "4000", direction: "credit", amountCents: amount, botId, projectId, taxCategoryId: "tax_revenue", memo: name },
        ],
      },
      { unseeded: true },
    );
    await insertRecon({
      id: `rec_rev_${Math.abs(offset)}`,
      source: "stripe_revenue",
      externalId: `pi_seed_${Math.abs(offset)}`,
      occurredAt: day(offset, 16),
      amountCents: amount,
      direction: "inflow",
      merchant: name,
      botId,
      projectId,
      taxId: "tax_revenue",
      journalKey: `seed:rev:${offset}:${name}`,
      status: "matched",
      flags: [],
      receipt: true,
    });
  }

  const spends = [
    [-80, "Railway", 12840, "card_devops", "bot_devops", "proj_railway", "tax_hosting", "5100", "4816"],
    [-79, "OpenAI", 24610, "card_research", "bot_research", "proj_apis", "tax_api", "5100", "5734"],
    [-77, "Runway", 35000, "card_content", "bot_content", "proj_media", "tax_media", "5000", "5817"],
    [-74, "Vercel", 2000, "card_devops", "bot_devops", "proj_railway", "tax_hosting", "5100", "4816"],
    [-73, "Anthropic", 18220, "card_research", "bot_research", "proj_apis", "tax_api", "5100", "5734"],
    [-68, "Midjourney", 3000, "card_content", "bot_content", "proj_media", "tax_media", "5000", "5817"],
    [-66, "Notion", 1600, "card_centech", "bot_centech", "proj_centech", "tax_software", "5100", "5734"],
    [-61, "Railway", 14110, "card_devops", "bot_devops", "proj_railway", "tax_hosting", "5100", "4816"],
    [-58, "OpenAI", 31240, "card_research", "bot_research", "proj_apis", "tax_api", "5100", "5734"],
    [-55, "Linear", 1200, "card_centech", "bot_centech", "proj_centech", "tax_software", "5100", "5734"],
    [-52, "Runway", 28000, "card_content", "bot_content", "proj_media", "tax_media", "5000", "5817"],
    [-49, "Anthropic", 16480, "card_research", "bot_research", "proj_apis", "tax_api", "5100", "5734"],
    [-44, "Railway", 13675, "card_devops", "bot_devops", "proj_railway", "tax_hosting", "5100", "4816"],
    [-41, "OpenAI", 27890, "card_research", "bot_research", "proj_apis", "tax_api", "5100", "5734"],
    [-36, "Midjourney", 3000, "card_content", "bot_content", "proj_media", "tax_media", "5000", "5817"],
    [-33, "Vercel", 2000, "card_devops", "bot_devops", "proj_railway", "tax_hosting", "5100", "4816"],
    [-28, "Anthropic", 20110, "card_research", "bot_research", "proj_apis", "tax_api", "5100", "5734"],
    [-24, "Railway", 15220, "card_devops", "bot_devops", "proj_railway", "tax_hosting", "5100", "4816"],
    [-21, "OpenAI", 33450, "card_research", "bot_research", "proj_apis", "tax_api", "5100", "5734"],
    [-19, "Runway", 42000, "card_content", "bot_content", "proj_media", "tax_media", "5000", "5817"],
    [-14, "Notion", 1600, "card_centech", "bot_centech", "proj_centech", "tax_software", "5100", "5734"],
    [-12, "Railway", 14980, "card_devops", "bot_devops", "proj_railway", "tax_hosting", "5100", "4816"],
    [-11, "Anthropic", 17640, "card_research", "bot_research", "proj_apis", "tax_api", "5100", "5734"],
    [-8, "OpenAI", 22100, "card_research", "bot_research", "proj_apis", "tax_api", "5100", "5734"],
    [-6, "Midjourney", 3000, "card_content", "bot_content", "proj_media", "tax_media", "5000", "5817"],
    [-4, "Linear", 1200, "card_centech", "bot_centech", "proj_centech", "tax_software", "5100", "5734"],
    [-2, "Railway", 11840, "card_devops", "bot_devops", "proj_railway", "tax_hosting", "5100", "4816"],
    [-1, "OpenAI", 9800, "card_research", "bot_research", "proj_apis", "tax_api", "5100", "5734"],
    [0, "Anthropic", 6400, "card_research", "bot_research", "proj_apis", "tax_api", "5100", "5734"],
  ] as const;

  for (const [offset, merchant, amount, cardId, botId, projectId, taxId, account, mcc] of spends) {
    const postedAt = day(offset, 14);
    const key = `seed:spend:${offset}:${merchant}`;
    await postJournalEntry(
      {
        description: `Card spend · ${merchant}`,
        source: "stripe_issuing",
        idempotencyKey: key,
        postedAt,
        postings: [
          { accountCode: account, direction: "debit", amountCents: amount, botId, projectId, taxCategoryId: taxId, cardId, memo: merchant },
          { accountCode: "1100", direction: "credit", amountCents: amount, botId, projectId, taxCategoryId: taxId, cardId, memo: merchant },
        ],
      },
      { unseeded: true },
    );
    await sqlUnseeded(
      `insert into card_authorizations
        (id, card_id, external_id, amount_cents, merchant_name, merchant_category, approved, reason, anomaly_flags, status, created_at, settled_at)
       values ($1,$2,$3,$4,$5,$6,true,$7,'[]','settled',$8,$8)`,
      [`auth_seed_${Math.abs(offset)}_${merchant}`, cardId, `iauth_seed_${Math.abs(offset)}_${merchant}`, amount, merchant, mcc, "Seeded settlement", postedAt.toISOString()],
    );
    const flags = amount >= 30000 ? ["near-limit spend"] : [];
    await insertRecon({
      id: `rec_sp_${Math.abs(offset)}_${merchant}`,
      source: "stripe_issuing",
      externalId: `ipi_seed_${Math.abs(offset)}_${merchant}`,
      occurredAt: postedAt,
      amountCents: amount,
      direction: "outflow",
      merchant,
      cardId,
      botId,
      projectId,
      taxId,
      journalKey: key,
      status: flags.length ? "flagged" : "matched",
      flags,
      receipt: amount < 15000,
    });
  }

  const payouts = [
    [-72, 700_000],
    [-42, 720_000],
    [-10, 780_000],
  ] as const;
  for (const [offset, amount] of payouts) {
    await postJournalEntry(
      {
        description: "Stripe payout to operating cash",
        source: "stripe_payout",
        idempotencyKey: `seed:payout:${offset}`,
        postedAt: day(offset, 11),
        postings: [
          { accountCode: "1000", direction: "debit", amountCents: amount },
          { accountCode: "1100", direction: "credit", amountCents: amount },
        ],
      },
      { unseeded: true },
    );
  }

  await postJournalEntry(
    {
      description: "Client refund · Northline revision credit",
      source: "stripe_refund",
      idempotencyKey: "seed:refund:northline",
      postedAt: day(-15, 17),
      postings: [
        { accountCode: "4000", direction: "debit", amountCents: 25_000, botId: "bot_content", projectId: "proj_media", taxCategoryId: "tax_revenue" },
        { accountCode: "1100", direction: "credit", amountCents: 25_000, botId: "bot_content", projectId: "proj_media", taxCategoryId: "tax_revenue" },
      ],
    },
    { unseeded: true },
  );

  await insertRecon({
    id: "rec_unknown_vendor",
    source: "stripe_issuing",
    externalId: "ipi_unknown_vendor",
    occurredAt: day(-1, 19),
    amountCents: 8740,
    direction: "outflow",
    merchant: "QUICKNODE LABS",
    cardId: "card_research",
    botId: "bot_research",
    projectId: "proj_apis",
    taxId: null,
    journalKey: null,
    status: "flagged",
    flags: ["unfamiliar merchant", "missing receipt"],
    receipt: false,
  });
  await postJournalEntry(
    {
      description: "Card spend · QUICKNODE LABS",
      source: "stripe_issuing",
      idempotencyKey: "seed:spend:quicknode",
      postedAt: day(-1, 19),
      postings: [
        { accountCode: "5000", direction: "debit", amountCents: 8740, botId: "bot_research", projectId: "proj_apis", cardId: "card_research", memo: "QUICKNODE LABS" },
        { accountCode: "1100", direction: "credit", amountCents: 8740, botId: "bot_research", projectId: "proj_apis", cardId: "card_research" },
      ],
    },
    { unseeded: true },
  );
  await sqlUnseeded("update reconciliation_items set journal_entry_id = (select id from journal_entries where idempotency_key = $1) where id = $2", [
    "seed:spend:quicknode",
    "rec_unknown_vendor",
  ]);
  await sqlUnseeded(
    `insert into card_authorizations
      (id, card_id, external_id, amount_cents, merchant_name, merchant_category, approved, reason, anomaly_flags, status, created_at, settled_at)
     values ($1,$2,$3,$4,$5,$6,true,$7,$8,'settled',$9,$9)`,
    [
      "auth_seed_quicknode",
      "card_research",
      "iauth_seed_quicknode",
      8740,
      "QUICKNODE LABS",
      "5734",
      "Approved and flagged: unfamiliar merchant",
      JSON.stringify(["unfamiliar merchant"]),
      day(-1, 19).toISOString(),
    ],
  );

  await insertRecon({
    id: "rec_bank_rent",
    source: "csv",
    externalId: "csv_office_storage",
    occurredAt: day(-5, 12),
    amountCents: 18600,
    direction: "outflow",
    merchant: "CITY STORAGE UNIT 14",
    botId: null,
    projectId: null,
    taxId: null,
    journalKey: null,
    status: "unmatched",
    flags: ["unmatched bank row", "unfamiliar merchant", "missing receipt"],
    receipt: false,
  });

  await insertRecon({
    id: "rec_bank_deposit",
    source: "plaid",
    externalId: "plaid_wire_unknown",
    occurredAt: day(-2, 12),
    amountCents: 54000,
    direction: "inflow",
    merchant: "WIRE IN ACME HOLDINGS",
    botId: null,
    projectId: null,
    taxId: null,
    journalKey: null,
    status: "unmatched",
    flags: ["unmatched bank row", "unfamiliar merchant"],
    receipt: false,
  });

  await sqlUnseeded(
    `insert into card_authorizations
      (id, card_id, external_id, amount_cents, merchant_name, merchant_category, approved, reason, anomaly_flags, status, created_at)
     values ($1,$2,$3,$4,$5,$6,false,$7,'[]','declined',$8)`,
    [
      "auth_seed_decline",
      "card_centech",
      "iauth_seed_decline",
      24000,
      "DELTA AIR LINES",
      "4511",
      "Merchant category 4511 is not on the allowed list",
      day(0, 10).toISOString(),
    ],
  );

  await recordActivity(
    {
      kind: "authorization",
      title: "Authorization declined",
      detail: "Centech Ops · DELTA AIR LINES · $240.00 · Merchant category 4511 is not on the allowed list",
      severity: "decline",
      cardId: "card_centech",
      createdAt: day(0, 10),
    },
    { unseeded: true },
  );
  await recordActivity(
    {
      kind: "settlement",
      title: "Settlement posted and flagged",
      detail: "QUICKNODE LABS $87.40 needs a category and receipt",
      severity: "warning",
      cardId: "card_research",
      createdAt: day(-1, 19),
    },
    { unseeded: true },
  );
  await recordActivity(
    {
      kind: "revenue",
      title: "Client payment posted",
      detail: "Centech change order $960.00 landed in Stripe Clearing",
      severity: "success",
      createdAt: day(-3, 16),
    },
    { unseeded: true },
  );
}

async function insertRecon(item: {
  id: string;
  source: string;
  externalId: string;
  occurredAt: Date;
  amountCents: number;
  direction: "inflow" | "outflow";
  merchant: string;
  cardId?: string | null;
  botId: string | null;
  projectId: string | null;
  taxId: string | null;
  journalKey: string | null;
  status: string;
  flags: string[];
  receipt: boolean;
}) {
  await sqlUnseeded(
    `insert into reconciliation_items
      (id, source, external_id, occurred_at, amount_cents, direction, merchant_name, description, card_id, bot_id, project_id, tax_category_id, journal_entry_id, status, flags, receipt_attached)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,
       (select id from journal_entries where idempotency_key = $13),
       $14,$15,$16)`,
    [
      item.id,
      item.source,
      item.externalId,
      item.occurredAt.toISOString(),
      item.amountCents,
      item.direction,
      item.merchant,
      item.merchant,
      item.cardId ?? null,
      item.botId,
      item.projectId,
      item.taxId,
      item.journalKey,
      item.status,
      JSON.stringify(item.flags),
      item.receipt,
    ],
  );
}
