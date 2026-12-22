import { requireSignedIn, json } from "@/lib/http";
import { parseBankCsv } from "@/lib/csv";
import { ingestBankRow } from "@/lib/ingest";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const denied = await requireSignedIn(request);
  if (denied) return denied;

  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return json({ error: "Upload a CSV file" }, 400);
  if (file.size > 1_000_000) return json({ error: "CSV must be 1 MB or smaller" }, 400);

  try {
    const rows = parseBankCsv(await file.text());
    if (rows.length > 500) return json({ error: "CSV is limited to 500 rows" }, 400);
    const results = [];
    for (const row of rows) {
      results.push(
        await ingestBankRow({
          source: "csv",
          externalId: row.externalId,
          postedOn: row.postedOn,
          amountCents: row.amountCents,
          description: row.description,
          raw: row,
        }),
      );
    }
    return json({ ingested: results.length, results });
  } catch (error) {
    const message = error instanceof Error ? error.message : "CSV ingest failed";
    return json({ error: message }, 400);
  }
}
