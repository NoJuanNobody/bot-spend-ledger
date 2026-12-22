import { beforeEach, describe, expect, it } from "vitest";
import { resetDbForTests, sqlUnseeded } from "../src/lib/db";
import { LedgerError, postJournalEntry, trialBalance } from "../src/lib/ledger";
import { seedBooks } from "../src/lib/seed";
import { evaluateAuthorization } from "../src/lib/spend";
import { ingestIssuingAuthorization, ingestStripeEvent } from "../src/lib/ingest";

async function books() {
  await resetDbForTests();
  await seedBooks();
}

describe("double-entry ledger", () => {
  beforeEach(async () => {
    await books();
  });

  it("rejects an unbalanced journal entry and writes nothing", async () => {
    await expect(
      postJournalEntry({
        description: "Broken entry",
        source: "test",
        idempotencyKey: "test:unbalanced",
        postings: [
          { accountCode: "1000", direction: "debit", amountCents: 500 },
          { accountCode: "4000", direction: "credit", amountCents: 400 },
        ],
      }),
    ).rejects.toBeInstanceOf(LedgerError);

    const rows = await sqlUnseeded<{ n: string | number }>(
      "select count(*) as n from journal_entries where idempotency_key = $1",
      ["test:unbalanced"],
    );
    expect(Number(rows[0].n)).toBe(0);
  });

  it("posts a balanced entry and keeps the trial balance equal", async () => {
    const posted = await postJournalEntry({
      description: "Balanced cash sale",
      source: "test",
      idempotencyKey: "test:balanced",
      postings: [
        { accountCode: "1000", direction: "debit", amountCents: 1250 },
        { accountCode: "4000", direction: "credit", amountCents: 1250 },
      ],
    });
    expect(posted.duplicate).toBe(false);
    const tb = await trialBalance();
    expect(tb.balanced).toBe(true);
    expect(tb.debitCents).toBe(tb.creditCents);
  });

  it("does not double-count a repeated idempotency key", async () => {
    const first = await postJournalEntry({
      description: "Once",
      source: "test",
      idempotencyKey: "test:once",
      postings: [
        { accountCode: "1100", direction: "debit", amountCents: 800 },
        { accountCode: "4000", direction: "credit", amountCents: 800 },
      ],
    });
    const second = await postJournalEntry({
      description: "Once again",
      source: "test",
      idempotencyKey: "test:once",
      postings: [
        { accountCode: "1100", direction: "debit", amountCents: 800 },
        { accountCode: "4000", direction: "credit", amountCents: 800 },
      ],
    });
    expect(second.duplicate).toBe(true);
    expect(second.id).toBe(first.id);
    const rows = await sqlUnseeded<{ n: string | number }>(
      "select count(*) as n from journal_entries where idempotency_key = $1",
      ["test:once"],
    );
    expect(Number(rows[0].n)).toBe(1);
  });
});

describe("webhook idempotency and spend controls", () => {
  beforeEach(async () => {
    await books();
  });

  it("approves a swipe inside the card limits", async () => {
    const decision = await evaluateAuthorization({
      externalId: "iauth_ok",
      cardId: "card_devops",
      amountCents: 4200,
      merchantName: "Railway",
      merchantCategory: "4816",
    });
    expect(decision.approved).toBe(true);
  });

  it("declines a swipe over the daily cap", async () => {
    const decision = await evaluateAuthorization({
      externalId: "iauth_over",
      cardId: "card_centech",
      amountCents: 16000,
      merchantName: "Notion",
      merchantCategory: "5734",
    });
    expect(decision.approved).toBe(false);
    expect(decision.reason.toLowerCase()).toContain("cap");
  });

  it("declines a frozen card and a blocked merchant category", async () => {
    await sqlUnseeded("update virtual_cards set status = 'frozen' where id = $1", ["card_content"]);
    const frozen = await evaluateAuthorization({
      externalId: "iauth_frozen",
      cardId: "card_content",
      amountCents: 2000,
      merchantName: "Runway",
      merchantCategory: "5817",
    });
    expect(frozen.approved).toBe(false);
    expect(frozen.reason).toMatch(/frozen/i);

    const blocked = await evaluateAuthorization({
      externalId: "iauth_blocked",
      cardId: "card_devops",
      amountCents: 1800,
      merchantName: "Sunset Lounge",
      merchantCategory: "5813",
    });
    expect(blocked.approved).toBe(false);
    expect(blocked.reason).toMatch(/blocked|allowed/i);
  });

  it("ingests the same Stripe settlement only once", async () => {
    const event = {
      id: "evt_settle_once",
      type: "issuing_transaction.created",
      created: Math.floor(Date.now() / 1000),
      data: {
        object: {
          id: "ipi_settle_once",
          amount: -3300,
          card: { id: "card_devops", last4: "4412" },
          merchant_data: { name: "Railway", category_code: "4816" },
        },
      },
    };
    const first = await ingestStripeEvent(event);
    const second = await ingestStripeEvent(event);
    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    const journals = await sqlUnseeded<{ n: string | number }>(
      "select count(*) as n from journal_entries where idempotency_key = $1",
      ["stripe:issuing_txn:ipi_settle_once"],
    );
    expect(Number(journals[0].n)).toBe(1);
    const tb = await trialBalance();
    expect(tb.balanced).toBe(true);
  });

  it("returns the original authorization decision on a duplicate delivery", async () => {
    const payload = {
      id: "iauth_dup",
      amount: 2500,
      card: { id: "card_research" },
      merchant_data: { name: "OpenAI", category_code: "5734" },
    };
    const first = await ingestIssuingAuthorization(payload);
    const second = await ingestIssuingAuthorization(payload);
    expect(first.approved).toBe(true);
    expect(second.duplicate).toBe(true);
    expect(second.approved).toBe(first.approved);
    const rows = await sqlUnseeded<{ n: string | number }>(
      "select count(*) as n from card_authorizations where external_id = $1",
      ["iauth_dup"],
    );
    expect(Number(rows[0].n)).toBe(1);
  });
});
