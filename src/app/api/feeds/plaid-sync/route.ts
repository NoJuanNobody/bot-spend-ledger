import { requireSignedIn, json } from "@/lib/http";
import { fetchPlaidTransactions, plaidAmountToLedgerCents, plaidConfigured } from "@/lib/plaid";
import { ingestBankRow } from "@/lib/ingest";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const denied = await requireSignedIn(request);
  if (denied) return denied;

  if (!plaidConfigured()) {
    const sample = [
      {
        transaction_id: `sample_plaid_${new Date().toISOString().slice(0, 10)}`,
        date: new Date().toISOString().slice(0, 10),
        amount: 42.18,
        name: "CLOUDFLARE",
        merchant_name: "CLOUDFLARE",
      },
    ];
    const results = [];
    for (const txn of sample) {
      results.push(
        await ingestBankRow({
          source: "plaid",
          externalId: txn.transaction_id,
          postedOn: txn.date,
          amountCents: plaidAmountToLedgerCents(txn.amount),
          description: txn.merchant_name,
          raw: { ...txn, sample: true },
        }),
      );
    }
    return json({
      mode: "sample",
      message: "Plaid keys are not configured, so a sample bank row was synced into the reconciliation queue.",
      results,
    });
  }

  const transactions = await fetchPlaidTransactions();
  const results = [];
  for (const txn of transactions) {
    results.push(
      await ingestBankRow({
        source: "plaid",
        externalId: txn.transaction_id,
        postedOn: txn.date,
        amountCents: plaidAmountToLedgerCents(txn.amount),
        description: txn.merchant_name || txn.name,
        raw: txn,
      }),
    );
  }
  return json({ mode: "live", ingested: results.length, results });
}
