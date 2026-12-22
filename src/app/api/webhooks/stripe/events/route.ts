import { authorizeStripeRequest, json } from "@/lib/http";
import { ingestStripeEvent, type StripeEvent } from "@/lib/ingest";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const rawBody = await request.text();
  const denied = await authorizeStripeRequest(request, rawBody);
  if (denied) return denied;

  let event: StripeEvent;
  try {
    event = JSON.parse(rawBody) as StripeEvent;
  } catch {
    return json({ error: "Request body must be JSON" }, 400);
  }
  if (!event?.id || !event?.type || !event?.data?.object) {
    return json({ error: "Stripe event id, type, and data.object are required" }, 400);
  }

  try {
    const result = await ingestStripeEvent(event);
    return json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Event ingest failed";
    return json({ error: message }, 400);
  }
}
