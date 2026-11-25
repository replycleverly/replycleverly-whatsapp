# airbnb-email-ingest

Cloudflare Email Worker that turns forwarded Airbnb review notification emails
into reviews in the ReplyCleverly Review Inbox. Airbnb has no public API, so
this is the automation ceiling: reviews + AI reply drafts arrive automatically;
posting the response in Airbnb stays a manual paste.

```
Airbnb → host mailbox → auto-forward → Email Routing → this Worker
  → POST /api/v1/reviews (x-ingest-secret) → review row + AI draft
  → host pastes the drafted response in airbnb.com/hosting/reviews
```

## Setup

1. **Onboard the ingest domain** to Cloudflare Email Routing (e.g.
   `in.replycleverly.com`), Dashboard → Email Service → Email Routing, or:

   ```sh
   npx wrangler email routing enable in.replycleverly.com
   ```

2. **Deploy the Worker** and set the shared secret (generate one, e.g.
   `openssl rand -hex 32`; the same value must be set as `INGEST_EMAIL_SECRET`
   in the Next.js app's environment):

   ```sh
   npm install
   npx wrangler secret put INGEST_EMAIL_SECRET
   npm run deploy
   ```

3. **Create a catch-all routing rule** for the domain with action
   "Send to Worker" → `airbnb-email-ingest` (Dashboard → Email Routing →
   Routing Rules). Catch-all is required because team addresses are dynamic
   (`reviews+<teamId>@in.replycleverly.com`).

4. **Point `APP_INGEST_URL` / `APP_FORWARDING_OTP_URL`** in `wrangler.jsonc`
   at the app if they differ from the defaults. Also set
   `INGEST_EMAIL_DOMAIN=in.replycleverly.com` in the app env — that is what
   makes the forwarding address (and OTP display) appear on the Airbnb card
   in Settings → Integrations.

5. **Per host** (self-service from the Airbnb card's "Set Up Templates"
   dialog): copy the team's forwarding address, then in the host's mail
   client add an auto-forward rule for Airbnb review notifications (from
   `automated@airbnb.com` / `express@airbnb.com`, subject contains "review")
   to that address. When Gmail/Outlook sends its forwarding-verification
   email, the Worker captures the confirmation code and the dialog shows it
   (Refresh) — the host enters it in their mail client to finish setup.

## Behavior & guarantees

- **Idempotent** — the email `Message-ID` becomes the review's `externalId`,
  so duplicate forwards or Email Routing retries upsert instead of duplicating.
- **Sender-filtered** — mail whose `From` header isn't `…airbnb.com` is
  dropped (logged). Header-From is spoofable; the unguessable per-team address
  plus the shared secret keeps that to noise. Injected content only ever
  creates a review draft for human eyes — it triggers no automated outbound.
- **Retry semantics** — app 5xx → the Worker throws so Email Routing retries
  delivery; 4xx → logged and swallowed (retrying can't fix a bad payload).
- **Best-effort parsing** — guest name and star rating are extracted from the
  subject/body heuristically and may be absent; reviews unlock on Airbnb only
  after both sides submit (or 14 days), so early notifications may carry
  little text. Staff complete the record in the inbox if needed.
- **Cost** — Email Workers run on the normal Workers plan: effectively free at
  review-notification volume, and zero Airbnb API calls (there is no API).

## Development

```sh
npm run cf-typegen   # regenerate Env types from wrangler.jsonc
npm run typecheck
npx wrangler dev     # local dev; send test mail via `wrangler dev` email stub
```
