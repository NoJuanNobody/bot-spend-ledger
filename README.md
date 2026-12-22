# Bot Spend Ledger

Bot Spend Ledger is a full-stack finance app for tracking what AI bots and projects spend, what revenue comes in, and whether the books still balance. It keeps an append-only double-entry ledger, issues virtual cards with spend controls, reconciles card and bank activity, and exposes a read-only budget API so a bot can check remaining funds without holding root credentials.

The app ships with realistic sample books. Live Stripe and Plaid keys are optional.

## What it does

- **Immutable double-entry ledger.** Accounts cover Cash, Stripe Clearing, Revenue, Bot OpEx, Hosting & APIs, and Owner Equity. Every journal entry must balance in integer cents. Posted rows are never edited or deleted; corrections are reversing entries.
- **Virtual cards and spend controls.** Each bot and project can have a card with per-transaction, daily, and monthly caps, allowed and blocked merchant categories, and freeze/unfreeze controls.
- **Inbound revenue, bank feeds, and reconciliation.** Tagging rules map merchants, cards, and sources to a bot, project, and tax category. Unmatched or flagged items land in a reconciliation queue with Approve, Categorize, and Reverse actions. CSV bank statements and a Plaid-ready sync path post into the same ledger.
- **Founder dashboard.** Cash, month-to-date revenue, bot spend, net burn or profit, unreconciled count, charts, an anomaly and decline feed, and quick card controls.
- **Bot budget API.** A bot can read its remaining daily and monthly budget with a read-only token created in Settings.

## Architecture

The app is a Next.js App Router project in TypeScript.

| Layer | Role |
| --- | --- |
| `src/app` | Pages for Overview, Ledger, Cards, Reconciliation, and Settings, plus API routes |
| `src/lib/ledger.ts` | Journal posting, balance checks, reversals, and trial balance |
| `src/lib/spend.ts` | Card authorization rules and remaining budget |
| `src/lib/ingest.ts` | Idempotent Stripe, CSV, and Plaid ingest into journal entries and the reconciliation queue |
| `src/lib/db.ts` | PostgreSQL via `DATABASE_URL`, or local PGlite when that variable is unset |
| `migrations/` | PostgreSQL-ready schema |

Amounts are stored as integer cents. Webhook and feed events carry an idempotency key, so a duplicate delivery does not post twice.

When `DATABASE_URL` is set, the app uses PostgreSQL. Otherwise local development uses PGlite and stores data in `.pglite/`, which is gitignored. On first start with an empty database, the app seeds sample accounts, bots, cards, rules, and journal history.

## Quick start

Requirements: Node.js 20 or newer.

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

```bash
npm test
npm run build
```

`npm test` checks double-entry balance enforcement, idempotent webhook ingestion, and real-time spend-limit approval and decline. `npm run build` builds the Next.js app and runs migrations when `DATABASE_URL` is set.

## Optional environment variables

Do not commit `.env` files. Set these in the environment when you want live integrations:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. If unset, the app uses local PGlite. |
| `STRIPE_SECRET_KEY` | Calls Stripe to freeze or unfreeze a live Issuing card. |
| `STRIPE_WEBHOOK_SECRET` | Verifies Stripe webhook signatures. If unset, webhook routes accept a signed-in app session so the simulator and local testing still work. |
| `PLAID_CLIENT_ID` | Plaid client id for live transaction sync. |
| `PLAID_SECRET` | Plaid secret for live transaction sync. |
| `PLAID_ACCESS_TOKEN` | Plaid access token for the linked bank item. |
| `PLAID_ENV` | `sandbox`, `development`, or `production`. Defaults to sandbox. |
| `PLAID_WEBHOOK_SECRET` | Shared secret expected in the `x-plaid-webhook-secret` header. If unset, the Plaid webhook accepts a signed-in app session. |

Without Stripe and Plaid keys, the seeded ledger, Live Swipe Simulator, CSV upload, and sample Plaid sync still work.

## Webhooks and bot-budget API

| Endpoint | Purpose |
| --- | --- |
| `POST /api/webhooks/stripe/issuing-auth` | Real-time Issuing authorization. Returns `{ approved, reason }` after checking card status, caps, and merchant rules. |
| `POST /api/webhooks/stripe/events` | Settled activity. Handles `issuing_transaction.created`, `payment_intent.succeeded`, `charge.refunded`, and `payout.paid`, and writes balanced journal entries. |
| `POST /api/webhooks/plaid` | Ingests bank transactions into the same reconciliation and ledger path. |
| `POST /api/feeds/csv` | Uploads a bank CSV with `date`, `description`, and `amount` columns. |
| `POST /api/feeds/plaid-sync` | Pulls Plaid transactions when keys are set, or syncs a sample row when they are not. |
| `GET /api/bot-budget/[botId]` | Read-only remaining daily and monthly budget, caps, card status, and recent spend. Send `Authorization: Bearer <token>`. |
| `GET /api/ledger/export` | CPA-ready CSV export of journal lines. |

Create and revoke bot budget tokens on the Settings page. The raw token is shown once and stored only as a hash.

## Live Swipe Simulator

Open **Cards & swipes** and use the Live Swipe Simulator to send a test authorization through the same rules engine as the Stripe Issuing webhook. You can settle an approved swipe immediately and watch it post to the ledger.

The page includes presets for an unfamiliar merchant, an over-cap amount, and a blocked merchant category. Freeze a card, swipe again, and the authorization declines with a clear reason.

## License

MIT. See [LICENSE](LICENSE). Copyright (c) 2026 Alejandro Londono.
