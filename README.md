# Bot Spend Ledger

Internal finance app for tracking AI bot spend, client revenue, virtual card controls, and automatic reconciliation.

## Run locally

```bash
npm install
npm run dev
```

The app uses PostgreSQL when `DATABASE_URL` is set. Otherwise it stores data in local PGlite. On first start it seeds realistic sample books.

## Tests

```bash
npm test
```

## Optional live keys

- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `PLAID_CLIENT_ID`
- `PLAID_SECRET`
- `PLAID_ACCESS_TOKEN`
- `PLAID_ENV`
- `PLAID_WEBHOOK_SECRET`

No secrets are hardcoded. Without keys, the seeded ledger, swipe simulator, CSV upload, and sample Plaid sync still work.

## Webhooks

- `POST /api/webhooks/stripe/issuing-auth`
- `POST /api/webhooks/stripe/events`
- `POST /api/webhooks/plaid`

## Bot budget

`GET /api/bot-budget/[botId]` with `Authorization: Bearer <token>`.
