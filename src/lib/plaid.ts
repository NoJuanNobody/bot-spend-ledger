export function plaidConfigured(): boolean {
  return Boolean(
    process.env.PLAID_CLIENT_ID?.trim() && process.env.PLAID_SECRET?.trim() && process.env.PLAID_ACCESS_TOKEN?.trim(),
  );
}

export type PlaidTransaction = {
  transaction_id: string;
  date: string;
  amount: number;
  name: string;
  merchant_name?: string | null;
};

export async function fetchPlaidTransactions(): Promise<PlaidTransaction[]> {
  const clientId = process.env.PLAID_CLIENT_ID?.trim();
  const secret = process.env.PLAID_SECRET?.trim();
  const accessToken = process.env.PLAID_ACCESS_TOKEN?.trim();
  if (!clientId || !secret || !accessToken) {
    throw new Error("Plaid is not configured");
  }
  const host =
    process.env.PLAID_ENV === "production"
      ? "https://production.plaid.com"
      : process.env.PLAID_ENV === "development"
        ? "https://development.plaid.com"
        : "https://sandbox.plaid.com";

  const end = new Date();
  const start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
  const response = await fetch(`${host}/transactions/get`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      secret,
      access_token: accessToken,
      start_date: start.toISOString().slice(0, 10),
      end_date: end.toISOString().slice(0, 10),
      options: { count: 100, offset: 0 },
    }),
  });
  if (!response.ok) {
    throw new Error(`Plaid transactions request failed with status ${response.status}`);
  }
  const body = (await response.json()) as { transactions?: PlaidTransaction[] };
  return body.transactions ?? [];
}

export function plaidAmountToLedgerCents(plaidAmount: number): number {
  // Plaid uses positive amounts for money leaving the account.
  return Math.round(-plaidAmount * 100);
}

export function verifyPlaidWebhookSecret(header: string | null): boolean {
  const secret = process.env.PLAID_WEBHOOK_SECRET?.trim();
  if (!secret) return false;
  return Boolean(header) && header === secret;
}
