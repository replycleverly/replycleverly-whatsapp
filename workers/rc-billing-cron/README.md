# rc-billing-cron

Daily recurring-billing scheduler: **Cron Trigger (03:00 UTC) → batched loop
over the dashboard's `/api/cron/billing` endpoint.**

The dashboard endpoint charges every ACTIVE subscription whose
`next_charge_at` has arrived (SkipCash MIT), applies scheduled downgrades and
period-end cancellations, and duns failures (email on the first failure,
downgrade to Free after 5). This worker only *drives* it — all billing logic
lives in the dashboard (`lib/billing/skipcash-billing.ts`).

## Flow

```
Cron Trigger 03:00 UTC
        │
        ▼
this worker ──► POST {APP_URL}/api/cron/billing?limit=25            (batch 1)
            ──► POST …?limit=25&cursor=<last row id>                (batch 2)
            ──► …repeat until the response says done: true
                or the 10-minute run budget is hit (leftovers roll
                to tomorrow — successes advance next_charge_at)
```

Why batches: each endpoint call charges at most 25 subscriptions, keeping
every invocation inside Workers subrequest/duration limits no matter how many
renewals are due (they cluster on the 1st of the month). The endpoint
paginates by row id so a failed charge is never re-attempted by a later batch
— dunning stays at one attempt per day.

## Setup

```bash
cd workers/billing-cron
npm install

# Must match the dashboard's CRON_SECRET env var.
npx wrangler secret put CRON_SECRET

npm run deploy
```

`APP_URL` is a plain var in `wrangler.jsonc` — change it there for a
different environment.

## Test locally

```bash
npm run dev
curl "http://localhost:8787/__scheduled?cron=0+3+*+*+*"
```

## Notes

- Cron Triggers are **at-least-once**; a duplicate firing is harmless because
  every billing side effect is invoice-gated (idempotent per SkipCash payment
  id).
- A failed batch throws, marking the invocation failed in observability —
  unprocessed rows stay due and are picked up on the next run.
- The billing route refuses to run without `CRON_SECRET` configured on the
  dashboard side, so this worker can never trigger charges anonymously.
