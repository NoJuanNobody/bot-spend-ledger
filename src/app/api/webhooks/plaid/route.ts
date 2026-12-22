import { authorizePlaidRequest, json } from "@/lib/http";
import { ingestBankRow } from "@/lib/ingest";
import { plaidAmountToLedgerCents, type PlaidTransaction } from "@/lib/plaid";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const denied = await authorizePlaidRequest(request);
  if (denied) return denied;

  const body = (await request.json()) as {
    transactions?: Array<PlaidTransaction & { amount_cents?: number; description?: string }>;
  };
  const transactions = body.transactions ?? [];
  const results = [];
  for (const txn of transactions) {
    const amountCents =
      typeof txn.amount_cents === "number" ? txn.amount_cents : plaidAmountToLedgerCents(Number(txn.amount));
    results.push(
      await ingestBankRow({
        source: "plaid",
        externalId: txn.transaction_id,
        postedOn: txn.date,
        amountCents,
        description: txn.merchant_name || txn.name || txn.description || "Plaid transaction",
        raw: txn,
      }),
    );
  }
  return json({ ingested: results.length, results });
}
