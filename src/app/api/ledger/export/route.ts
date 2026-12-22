import { requireSignedIn } from "@/lib/http";
import { ledgerExplorer } from "@/lib/queries";
import { toCsv } from "@/lib/csv";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = await requireSignedIn(request);
  if (denied) return denied;
  const url = new URL(request.url);
  const data = await ledgerExplorer({
    accountId: url.searchParams.get("accountId") ?? undefined,
    botId: url.searchParams.get("botId") ?? undefined,
    projectId: url.searchParams.get("projectId") ?? undefined,
    taxCategoryId: url.searchParams.get("taxCategoryId") ?? undefined,
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
  });

  const csv = toCsv(
    data.rows.map((row) => ({
      posted_at: new Date(row.posted_at).toISOString(),
      entry_id: row.entry_id,
      description: row.description,
      account_code: row.account_code,
      account_name: row.account_name,
      debit: row.direction === "debit" ? (row.amount_cents / 100).toFixed(2) : "",
      credit: row.direction === "credit" ? (row.amount_cents / 100).toFixed(2) : "",
      bot: row.bot_name,
      project: row.project_name,
      tax_category: row.tax_name,
      source: row.source,
      idempotency_key: row.idempotency_key,
      reversed: row.reversed ? "yes" : "no",
      memo: row.memo,
    })),
  );

  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": "attachment; filename=\"cpa-ledger-export.csv\"",
      "cache-control": "private, no-store",
    },
  });
}
