import { authorizeStripeRequest, json } from "@/lib/http";
import { ingestIssuingAuthorization } from "@/lib/ingest";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const rawBody = await request.text();
  const denied = await authorizeStripeRequest(request, rawBody);
  if (denied) return denied;

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return json({ approved: false, reason: "Request body must be JSON" }, 400);
  }

  try {
    const decision = await ingestIssuingAuthorization(payload);
    return json({
      approved: decision.approved,
      reason: decision.reason,
      duplicate: decision.duplicate,
      anomalyFlags: decision.anomalyFlags,
      remainingDailyCents: decision.remainingDailyCents,
      remainingMonthlyCents: decision.remainingMonthlyCents,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Authorization failed";
    return json({ approved: false, reason: message }, 400);
  }
}
