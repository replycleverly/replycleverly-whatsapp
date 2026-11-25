# SkipCash integration (`lib/skipcash`)

Server-only client for the SkipCash payment gateway. It replaces Stripe for
plan billing. SkipCash has **no native subscriptions** — recurring billing is
driven by us (lib/billing/skipcash-billing.ts) using Merchant Initiated
Transactions (MIT) against a saved-card token.

## Flow

1. **Subscribe (first payment / CIT):** `createPayment({ saveCard: true })` →
   redirect the customer to the returned `payUrl`. The hosted page charges the
   first period **and** tokenizes the card (the `mit: true` request flag).
   Monthly plans bill on the 1st (first charge prorated); yearly plans charge
   the 12-month price for **14 months of service**.
2. **Confirm:** SkipCash calls our webhook (`/api/skipcash/webhook`) and/or we
   `getPayment(id)`. On `statusId === 2` we activate the plan and store the
   card `tokenId` + billing schedule.
3. **Recurring (MIT):** `/api/cron/billing` (run daily by any scheduler, with
   `CRON_SECRET`) finds subscriptions whose `next_charge_at` arrived and calls
   `chargeMit({ tokenId })` (`POST /api/v1/payments/mit`, per the MIT
   supplement). `statusId === 2` extends the period; otherwise we retry daily,
   warn the owner, and downgrade after the org's grace attempts (default 5: `organizations.billing_grace_attempts`, else `app_config` `billing.grace_attempts`).
4. **Cancel:** stop scheduling — no provider call.

## Modules

| File | Purpose |
|------|---------|
| `config.ts` | Env resolution (`SKIPCASH_API_URL`, `SKIPCASH_KEY_ID`, `SKIPCASH_KEY_SECRET`, `SKIPCASH_WEBHOOK_KEY`). |
| `signature.ts` | Authorization = base64(HMAC-SHA256(`Key=Value,…`, keySecret)), ordered, empties dropped. Plus `verifySignature` for the webhook. |
| `client.ts` | `createPayment`, `chargeMit`, `getPayment`; tolerant response parsing. |
| `status.ts` | `statusId` codes; only `2 = Paid` is acted upon. |
| `types.ts` | Wire types. |

## ⚠️ Confirm against the sandbox (dev.skipcash.app) before go-live

These are the assumptions baked into the client. Each is isolated so confirming
it is a one-line change:

1. **Create-payment response shape** — we read the hosted URL from
   `resultObj.payUrl` (also try `PayUrl`/`url`) and the id from
   `resultObj.id`/`paymentId`. Confirm the envelope + field names.
2. **`tokenId` delivery** — confirm whether the saved-card token comes back on
   the confirming **webhook**, on `getPayment(id)`, or both.
3. **`statusId` enum** — only `2 = Paid` is confirmed. `status.ts` lists the
   commonly-documented rest but only *acts* on `2`; confirm before using the
   others for dunning (`isTerminalFailure`).
4. **`getPayment` Authorization** — we sign over `id`. Confirm the exact scheme
   (some deployments sign over `KeyId`/`Uid`, some need no signature).
5. **Webhook signature** — SkipCash signs the inbound webhook with the Webhook
   Key over the payload fields; the field set/order must be confirmed from a
   real sandbox webhook sample before enabling strict verification in the route.
6. **Signature empty-field rule** — the manual says "combine all not empty
   fields" (we drop empties); the MIT sample shows `Custom1` always present. We
   always send `Custom1` (the org id), so this is moot in practice — confirm.

## Environment

```
SKIPCASH_API_URL=https://dev.skipcash.app      # prod: https://api.skipcash.app
SKIPCASH_KEY_ID=<merchant key id>
SKIPCASH_KEY_SECRET=<merchant key secret>       # secret
SKIPCASH_WEBHOOK_KEY=<webhook key>              # secret
CRON_SECRET=<random string>                     # guards /api/cron/billing
```

Configure the webhook URL (`https://<host>/api/skipcash/webhook`) and the
payment-page return URL in the SkipCash merchant portal.

Currency stays **USD** (plan/addon prices unchanged). Amount is sent as a
string with ≤ 2 decimals.
