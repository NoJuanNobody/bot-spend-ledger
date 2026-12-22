import { requireIdentity } from "../../cursor/identity";
import { verifyStripeSignature } from "./stripe";
import { verifyPlaidWebhookSecret } from "./plaid";

export async function requireSignedIn(request: Request): Promise<Response | null> {
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;
  return null;
}

export async function authorizeStripeRequest(request: Request, rawBody: string): Promise<Response | null> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (secret) {
    const valid = verifyStripeSignature(rawBody, request.headers.get("stripe-signature"), secret);
    if (!valid) {
      return Response.json({ error: "Invalid Stripe signature" }, { status: 400 });
    }
    return null;
  }
  return requireSignedIn(request);
}

export async function authorizePlaidRequest(request: Request): Promise<Response | null> {
  const secret = process.env.PLAID_WEBHOOK_SECRET?.trim();
  if (secret) {
    if (!verifyPlaidWebhookSecret(request.headers.get("x-plaid-webhook-secret"))) {
      return Response.json({ error: "Invalid Plaid webhook secret" }, { status: 401 });
    }
    return null;
  }
  return requireSignedIn(request);
}

export function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
}
