import { requireSignedIn, json } from "@/lib/http";
import { sql } from "@/lib/db";
import { syncStripeCardStatus } from "@/lib/stripe";
import { recordActivity } from "@/lib/activity";
import { parseJsonArray } from "@/lib/spend";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const denied = await requireSignedIn(request);
  if (denied) return denied;
  const { id } = await context.params;
  const body = (await request.json()) as {
    status?: "active" | "frozen";
    perTxCapCents?: number;
    dailyCapCents?: number;
    monthlyCapCents?: number;
    allowedMccs?: string[];
    blockedMccs?: string[];
  };

  const cards = await sql<{ id: string; label: string; stripe_card_id: string | null; status: string }>(
    "select id, label, stripe_card_id, status from virtual_cards where id = $1",
    [id],
  );
  const card = cards[0];
  if (!card) return json({ error: "Card not found" }, 404);

  if (body.status && body.status !== "active" && body.status !== "frozen") {
    return json({ error: "Status must be active or frozen" }, 400);
  }
  for (const value of [body.perTxCapCents, body.dailyCapCents, body.monthlyCapCents]) {
    if (value !== undefined && (!Number.isInteger(value) || value <= 0)) {
      return json({ error: "Caps must be positive integer cents" }, 400);
    }
  }

  if (body.status && card.stripe_card_id) {
    await syncStripeCardStatus(card.stripe_card_id, body.status);
  }

  await sql(
    `update virtual_cards
        set status = coalesce($2, status),
            per_tx_cap_cents = coalesce($3, per_tx_cap_cents),
            daily_cap_cents = coalesce($4, daily_cap_cents),
            monthly_cap_cents = coalesce($5, monthly_cap_cents),
            allowed_mccs = coalesce($6, allowed_mccs),
            blocked_mccs = coalesce($7, blocked_mccs)
      where id = $1`,
    [
      id,
      body.status ?? null,
      body.perTxCapCents ?? null,
      body.dailyCapCents ?? null,
      body.monthlyCapCents ?? null,
      body.allowedMccs ? JSON.stringify(body.allowedMccs.map(String)) : null,
      body.blockedMccs ? JSON.stringify(body.blockedMccs.map(String)) : null,
    ],
  );

  if (body.status) {
    await recordActivity({
      kind: "card",
      title: body.status === "frozen" ? "Card frozen" : "Card unfrozen",
      detail: `${card.label} is now ${body.status}`,
      severity: body.status === "frozen" ? "warning" : "success",
      cardId: id,
    });
  }

  const updated = await sql<{ allowed_mccs: string; blocked_mccs: string }>("select * from virtual_cards where id = $1", [id]);
  return json({
    card: {
      ...updated[0],
      allowedMccs: parseJsonArray(updated[0]?.allowed_mccs),
      blockedMccs: parseJsonArray(updated[0]?.blocked_mccs),
    },
  });
}
