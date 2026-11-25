# rc-email-sender

Sends staff-notification email (e.g. "a customer asked for WhatsApp setup")
through the Cloudflare Email Service **binding**. It exists so the dashboard,
which runs on Vercel, needs no `CLOUDFLARE_ACCOUNT_ID` / email API token.

## Contract

`POST {EMAIL_WORKER_URL}/send` with `Authorization: Bearer $CRON_SECRET`:

```json
{ "to": ["a@x.com"], "subject": "…", "html": "…", "text": "…", "replyTo": "b@y.com",
  "attachments": [{ "filename": "cv.pdf", "type": "application/pdf", "content": "<base64>" }] }
```

- `200 { ok: true, messageId }` on success.
- `401` bad/missing secret, `400` invalid body, `503` worker has no secret,
  `502` the Email Service rejected the send.
- The sender is fixed to `notifications@mail.replycleverly.xyz`, overridable with the worker's `FROM_EMAIL` var; the
  binding only allows the addresses listed in `wrangler.jsonc`. Callers choose recipients and
  content only; at most 20 recipients, bounded subject and body.
- `attachments` is optional: at most 3 files, base64 `content`, at most 4 MiB of base64 in total (Email Service
  caps the whole message at 5 MiB).

### Health check

`GET {EMAIL_WORKER_URL}/health` (no auth) returns
`{ "ok": true, "secretConfigured": true, "emailBinding": true }` with `200`, or
`503` with `ok: false` if the `CRON_SECRET` secret or the `EMAIL` binding is
missing. It sends nothing and exposes no values. Point an uptime monitor at it.

## Setup

1. Onboard the domain once: `npx wrangler email sending enable mail.replycleverly.xyz`.
2. Deploy with `.github/workflows/deploy-email-sender.yml` (pushes `CRON_SECRET`).
3. Set the deployed worker's workers.dev URL as `EMAIL_WORKER_URL` in the dashboard
   env. `CRON_SECRET` is already there.

Local: `npm run dev` (put `CRON_SECRET` in `.dev.vars`). The binding sends real mail.
