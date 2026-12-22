import { newId, sql, sqlUnseeded, withTransaction, withTransactionUnseeded, type Queryable } from "./db";

export class LedgerError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

export type Direction = "debit" | "credit";

export type PostingInput = {
  accountCode: string;
  direction: Direction;
  amountCents: number;
  botId?: string | null;
  projectId?: string | null;
  taxCategoryId?: string | null;
  cardId?: string | null;
  memo?: string | null;
};

export type JournalInput = {
  description: string;
  source: string;
  idempotencyKey: string;
  postedAt?: Date | string;
  reversesEntryId?: string | null;
  metadata?: Record<string, unknown>;
  postings: PostingInput[];
};

export type PostedJournal = {
  id: string;
  duplicate: boolean;
  debitCents: number;
  creditCents: number;
};

export function assertBalanced(postings: PostingInput[]): { debitCents: number; creditCents: number } {
  if (postings.length < 2) {
    throw new LedgerError("A journal entry needs at least two postings", "unbalanced");
  }
  let debitCents = 0;
  let creditCents = 0;
  for (const posting of postings) {
    if (!Number.isInteger(posting.amountCents) || posting.amountCents <= 0) {
      throw new LedgerError("Posting amounts must be positive integer cents", "invalid_amount");
    }
    if (posting.direction === "debit") debitCents += posting.amountCents;
    else if (posting.direction === "credit") creditCents += posting.amountCents;
    else throw new LedgerError("Posting direction must be debit or credit", "invalid_direction");
  }
  if (debitCents !== creditCents) {
    throw new LedgerError(
      `Unbalanced journal entry: debits ${debitCents} !== credits ${creditCents}`,
      "unbalanced",
    );
  }
  return { debitCents, creditCents };
}

export async function postJournalEntry(input: JournalInput, opts?: { unseeded?: boolean }): Promise<PostedJournal> {
  const totals = assertBalanced(input.postings);
  const run = opts?.unseeded ? withTransactionUnseeded : withTransaction;
  const lookup = opts?.unseeded ? sqlUnseeded : sql;

  try {
    return await run(async (tx) => {
      const existing = await tx.query<{ id: string }>(
        "select id from journal_entries where idempotency_key = $1",
        [input.idempotencyKey],
      );
      if (existing.rows[0]) {
        return { id: existing.rows[0].id, duplicate: true, ...totals };
      }

      const accounts = await tx.query<{ id: string; code: string }>("select id, code from accounts");
      const byCode = new Map(accounts.rows.map((row) => [row.code, row.id]));
      for (const posting of input.postings) {
        if (!byCode.has(posting.accountCode)) {
          throw new LedgerError(`Unknown account code ${posting.accountCode}`, "unknown_account");
        }
      }

      const id = newId("je");
      const postedAt = input.postedAt ? new Date(input.postedAt).toISOString() : new Date().toISOString();
      await tx.query(
        `insert into journal_entries
          (id, posted_at, description, source, idempotency_key, reverses_entry_id, metadata)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id,
          postedAt,
          input.description,
          input.source,
          input.idempotencyKey,
          input.reversesEntryId ?? null,
          JSON.stringify(input.metadata ?? {}),
        ],
      );

      for (const posting of input.postings) {
        await tx.query(
          `insert into postings
            (id, journal_entry_id, account_id, direction, amount_cents, bot_id, project_id, tax_category_id, card_id, memo)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            newId("po"),
            id,
            byCode.get(posting.accountCode),
            posting.direction,
            posting.amountCents,
            posting.botId ?? null,
            posting.projectId ?? null,
            posting.taxCategoryId ?? null,
            posting.cardId ?? null,
            posting.memo ?? null,
          ],
        );
      }

      await assertEntryBalancedInDb(tx, id);
      return { id, duplicate: false, ...totals };
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      const rows = await lookup<{ id: string }>(
        "select id from journal_entries where idempotency_key = $1",
        [input.idempotencyKey],
      );
      if (rows[0]) return { id: rows[0].id, duplicate: true, ...totals };
    }
    throw error;
  }
}

async function assertEntryBalancedInDb(tx: Queryable, entryId: string): Promise<void> {
  const rows = await tx.query<{ debits: string | number; credits: string | number }>(
    `select
        coalesce(sum(case when direction = 'debit' then amount_cents else 0 end), 0) as debits,
        coalesce(sum(case when direction = 'credit' then amount_cents else 0 end), 0) as credits
       from postings
      where journal_entry_id = $1`,
    [entryId],
  );
  const debits = Number(rows.rows[0]?.debits ?? 0);
  const credits = Number(rows.rows[0]?.credits ?? 0);
  if (debits !== credits || debits === 0) {
    throw new LedgerError(`Posted entry ${entryId} failed the balance check`, "unbalanced");
  }
}

export async function reverseJournalEntry(
  entryId: string,
  reason: string,
  opts?: { unseeded?: boolean; postedAt?: Date | string },
): Promise<PostedJournal> {
  const lookup = opts?.unseeded ? sqlUnseeded : sql;
  const entries = await lookup<{
    id: string;
    description: string;
    source: string;
  }>("select id, description, source from journal_entries where id = $1", [entryId]);
  const entry = entries[0];
  if (!entry) throw new LedgerError("Journal entry not found", "not_found");

  const already = await lookup<{ id: string }>(
    "select id from journal_entries where reverses_entry_id = $1",
    [entryId],
  );
  if (already[0]) {
    return { id: already[0].id, duplicate: true, debitCents: 0, creditCents: 0 };
  }

  const postings = await lookup<{
    account_code: string;
    direction: Direction;
    amount_cents: number;
    bot_id: string | null;
    project_id: string | null;
    tax_category_id: string | null;
    card_id: string | null;
    memo: string | null;
  }>(
    `select a.code as account_code, p.direction, p.amount_cents, p.bot_id, p.project_id, p.tax_category_id, p.card_id, p.memo
       from postings p
       join accounts a on a.id = p.account_id
      where p.journal_entry_id = $1
      order by p.id`,
    [entryId],
  );

  return postJournalEntry(
    {
      description: `Reversal: ${reason}`,
      source: "reversal",
      idempotencyKey: `reverse:${entryId}`,
      postedAt: opts?.postedAt,
      reversesEntryId: entryId,
      metadata: { reversedEntryId: entryId, originalDescription: entry.description, originalSource: entry.source },
      postings: postings.map((posting) => ({
        accountCode: posting.account_code,
        direction: posting.direction === "debit" ? "credit" : "debit",
        amountCents: Number(posting.amount_cents),
        botId: posting.bot_id,
        projectId: posting.project_id,
        taxCategoryId: posting.tax_category_id,
        cardId: posting.card_id,
        memo: posting.memo,
      })),
    },
    opts,
  );
}

export type TrialBalanceRow = {
  accountId: string;
  code: string;
  name: string;
  type: string;
  normalBalance: Direction;
  debitCents: number;
  creditCents: number;
  balanceCents: number;
};

export async function trialBalance(): Promise<{
  rows: TrialBalanceRow[];
  debitCents: number;
  creditCents: number;
  balanced: boolean;
}> {
  const rows = await sql<{
    account_id: string;
    code: string;
    name: string;
    type: string;
    normal_balance: Direction;
    debits: string | number;
    credits: string | number;
  }>(
    `select a.id as account_id, a.code, a.name, a.type, a.normal_balance,
            coalesce(sum(case when p.direction = 'debit' then p.amount_cents else 0 end), 0) as debits,
            coalesce(sum(case when p.direction = 'credit' then p.amount_cents else 0 end), 0) as credits
       from accounts a
       left join postings p on p.account_id = a.id
      group by a.id, a.code, a.name, a.type, a.normal_balance
      order by a.code`,
  );

  const mapped = rows.map((row) => {
    const debitCents = Number(row.debits);
    const creditCents = Number(row.credits);
    const balanceCents =
      row.normal_balance === "debit" ? debitCents - creditCents : creditCents - debitCents;
    return {
      accountId: row.account_id,
      code: row.code,
      name: row.name,
      type: row.type,
      normalBalance: row.normal_balance,
      debitCents,
      creditCents,
      balanceCents,
    };
  });

  const debitCents = mapped.reduce((sum, row) => sum + row.debitCents, 0);
  const creditCents = mapped.reduce((sum, row) => sum + row.creditCents, 0);
  return { rows: mapped, debitCents, creditCents, balanced: debitCents === creditCents };
}

export async function accountBalance(code: string): Promise<number> {
  const tb = await trialBalance();
  return tb.rows.find((row) => row.code === code)?.balanceCents ?? 0;
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String(error.code) : "";
  const message = "message" in error ? String(error.message) : "";
  return code === "23505" || message.toLowerCase().includes("unique");
}
