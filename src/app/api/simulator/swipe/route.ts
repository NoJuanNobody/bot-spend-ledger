import { requireSignedIn, json } from "@/lib/http";
import { ingestIssuingAuthorization, ingestStripeEvent } from "@/lib/ingest";
import { newId } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const denied = await requireSignedIn(request);
  if (denied) return denied;

  const body = (await request.json()) as {
    cardId?: string;
    amountCents?: number;
    merchantName?: string;
    merchantCategory?: string;
    settle?: boolean;
  };

  const amountCents = Number(body.amountCents);
  if (!body.cardId || !Number.isInteger(amountCents) || amountCents <= 0 || !body.merchantName || !body.merchantCategory) {
    return json({ error: "cardId, amountCents, merchantName, and merchantCategory are required" }, 400);
  }

  const authId = newId("iauth");
  const decision = await ingestIssuingAuthorization({
    id: authId,
    amount: amountCents,
    card: { id: body.cardId },
    merchant_data: {
      name: body.merchantName,
      category_code: body.merchantCategory,
    },
  });

  let settlement = null;
  if (decision.approved && body.settle) {
    settlement = await ingestStripeEvent({
      id: newId("evt"),
      type: "issuing_transaction.created",
      created: Math.floor(Date.now() / 1000),
      data: {
        object: {
          id: newId("ipi"),
          amount: -amountCents,
          authorization: authId,
          card: { id: body.cardId },
          merchant_data: {
            name: body.merchantName,
            category_code: body.merchantCategory,
          },
        },
      },
    });
  }

  return json({ authorizationId: authId, decision, settlement });
}
