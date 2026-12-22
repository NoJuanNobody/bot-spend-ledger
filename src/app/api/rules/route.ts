import { requireSignedIn, json } from "@/lib/http";
import { newId, sql } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const denied = await requireSignedIn(request);
  if (denied) return denied;
  const body = (await request.json()) as {
    name?: string;
    matchField?: "merchant" | "card" | "source";
    matchValue?: string;
    botId?: string | null;
    projectId?: string | null;
    taxCategoryId?: string | null;
    expenseAccountCode?: string | null;
  };
  if (!body.name?.trim() || !body.matchField || !body.matchValue?.trim()) {
    return json({ error: "name, matchField, and matchValue are required" }, 400);
  }
  if (!["merchant", "card", "source"].includes(body.matchField)) {
    return json({ error: "matchField must be merchant, card, or source" }, 400);
  }
  const id = newId("rule");
  await sql(
    `insert into tagging_rules
      (id, name, match_field, match_value, bot_id, project_id, tax_category_id, expense_account_code, priority)
     values ($1,$2,$3,$4,$5,$6,$7,$8,50)`,
    [
      id,
      body.name.trim(),
      body.matchField,
      body.matchValue.trim(),
      body.botId || null,
      body.projectId || null,
      body.taxCategoryId || null,
      body.expenseAccountCode || null,
    ],
  );
  return json({ id });
}
