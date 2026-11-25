# ReplyCleverly Dashboard

Multi-tenant customer-service dashboard: AI-drafted replies, live-agent chat, a
knowledge base with semantic search, review inboxes, and subscription billing.

**Stack:** Next.js 15 (App Router) · Supabase (auth + Postgres via Drizzle) ·
SkipCash billing · Cloudflare edge (Workers, Durable Objects, R2, Queues,
Hyperdrive) · Google Cloud Run + Gemini for document processing.

## Repository layout

| Path | What it is |
|------|------------|
| `app/` | Next.js App Router routes — tenant dashboard, platform admin panel, auth, API routes |
| `lib/` | Server-side domain logic (access control, billing, conversations, knowledge, integrations, …) |
| `workers/` | Cloudflare Workers (each with its own `wrangler.jsonc`, deployed separately) |
| `cloud-run/knowledge-doc-handler/` | Python/Flask service on Google Cloud Run — document extraction, chunking, embeddings |
| `scripts/` | Ops scripts (e.g. `create-worker.js` provisions Workers via the Cloudflare API) |

### Cloudflare Workers

| Worker | Purpose |
|--------|---------|
| `rc-widget-websocket` | Live chat: WebSockets, Durable Objects (chat rooms, presence), agent routing, attachment uploads to R2, Hyperdrive to Postgres |
| `rc-knowledge-index-trigger` | Queue consumer that turns R2 object-create events into Cloud Run processing calls (see pipeline below) |
| `rc-webhook-consumer` | Cloudflare Queues consumer that delivers outbound customer webhooks with retries |
| `rc-billing-cron` | Daily cron (03:00 UTC) driving the dashboard's `/api/cron/billing` endpoint (SkipCash recurring charges, downgrades, dunning) |
| `rc-audit-archive` | Daily cron (03:30 UTC) archiving the Enterprise audit trail from Postgres to R2 as Parquet (upload itself runs on the dashboard) |
| `rc-airbnb-email-ingest` | Email Worker turning forwarded Airbnb review notification emails into Review Inbox entries |

## Knowledge indexing pipeline

Uploads of `.md .txt .csv .xlsx .pdf` are processed server-side, event-driven —
the uploader can close the tab without stranding the job:

```
dashboard upload ──► R2 bucket rc-knowledge-source (PUT)
                          │ R2 event notification (object-create)
                          ▼
             Cloudflare Queue rc-knowledge-source-events
                          │ consumer
                          ▼
             workers/rc-knowledge-index-trigger
                          │ POST /api/webhook/knowledge-upload (x-webhook-key)
                          ▼
             Cloud Run knowledge-doc-handler
             (R2 download → Gemini extract/chunk/embed →
              Supabase chunks + job status + bell notification)
```

Everything else (text, links, FAQ, images, docx/pptx) is handled by the
in-app indexer (`lib/ai/indexer.ts`), which deliberately skips the
Cloud-Run-owned extensions so the two pipelines never double-process.

The Next.js app never calls Cloud Run directly — it uploads to R2 and reads
results back from Supabase.

## Object storage (Cloudflare R2)

| Bucket | Used by | Contents |
|--------|---------|----------|
| `R2_BUCKET_NAME` (app env; feeds Cloud Run's `rc-knowledge-source` default) | Dashboard (`lib/storage/r2.ts`, `lib/audit/archive.ts`) | All dashboard uploads, split by key prefix: branding logos, knowledge files, ticket images, announcement images, widget assets. **Publicly served — never put private data here.** |
| `rc-audit-archive` (staging: `rc-audit-archive-qa`) — **private**, no custom domain / r2.dev; set as `R2_AUDIT_BUCKET_NAME` | Dashboard (`lib/audit/archive.ts`), driven by the `rc-audit-archive` cron | Parquet audit-trail archives, `audit-log/{teamId}/{yyyy}/{mm}/{date}_{id}.parquet`. No default: archiving stops (rows stay in Postgres) until this is set |
| `rc-widget-attachments` | Chat worker | Chat attachment uploads (`ATTACHMENTS_BUCKET` binding) |
| `rc-voice-recordings` (staging: `rc-voice-recordings-qa`) — **private**, no custom domain / r2.dev | Chat worker writes (`VOICE_RECORDINGS_BUCKET` binding); dashboard reads via signed links (`R2_VOICE_BUCKET_NAME`, `lib/conversations/voice-recording.ts`) | Voice-call recordings, `voice/{teamId}/{conversationId}/{messageId}/recording.*` |

## Environment variables

`.env.example` documents the Supabase/database/queue/chat-worker settings.
Cloudflare storage vars used by the app (`lib/storage/r2.ts`):

```env
CF_ACCOUNT_ID=                    # Cloudflare account id (falls back to CLOUDFLARE_ACCOUNT_ID)
R2_ACCESS_KEY=                    # R2 API token access key id
R2_ACCESS_KEY_SECRET=             # R2 API token secret
R2_BUCKET_NAME=                   # target bucket for all dashboard uploads (public; defaults to rc-uploads-prod)
R2_AUDIT_BUCKET_NAME=             # PRIVATE bucket for audit-log archives (rc-audit-archive; staging rc-audit-archive-qa). Required; must differ from R2_BUCKET_NAME
R2_PUBLIC_URL=                    # optional public base URL for served objects (unified: app + worker + Cloud Run)
R2_VOICE_BUCKET_NAME=             # PRIVATE voice-recordings bucket (rc-voice-recordings; staging rc-voice-recordings-qa) — signed playback links only
```

Webhook delivery via Cloudflare Queues (falls back to direct single-attempt
delivery until all three are set):

```env
CLOUDFLARE_ACCOUNT_ID=
CLOUDFLARE_API_TOKEN=             # Queues Edit permission
CLOUDFLARE_QUEUE_ID=
```

Note: the R2 credential names (`R2_ACCESS_KEY`, `R2_ACCESS_KEY_SECRET`) are the
same across the app, the workers, and the Cloud Run service. The Cloud Run
service additionally takes the full endpoint as `R2_S3_ENDPOINT_URL` instead of
deriving it from `CF_ACCOUNT_ID` — see
`cloud-run/knowledge-doc-handler/env.example.md`. Each worker documents its own
secrets in its `wrangler.jsonc` / README.

## Local development

```bash
npm install
cp .env.example .env.local   # fill in values
npm run dev                  # http://localhost:3000
```

There is no test suite; both checks must pass before committing:

```bash
npx tsc --noEmit
npx eslint <changed files>
```

Workers are developed and deployed independently with `wrangler` from their own
directories; the Cloud Run service has its own README and Dockerfile under
`cloud-run/knowledge-doc-handler/`.

## WhatsApp Campaigns (marketing broadcasts)

Dashboard: **WhatsApp Campaigns** in the sidebar (`/dashboard/marketing/whatsapp`).
Three steps - **Templates** (4-step wizard -> Meta review; all 111 Meta languages; a **Template library** with
Meta's pre-approved *utility* templates and our own 10-language *marketing starters*), **Contacts** (CSV import with
mandatory opt-in, a "numbers without a country code are from ..." option, export, unsubscribers),
**Campaigns** (4-step wizard -> send now or schedule; audience = tags or people from an earlier
campaign) - plus a live report per campaign (delivered / read / clicked / replied / failed / opted
out) with **Retry failed**, **Retarget** (e.g. everyone who didn't read it) and **Download CSV**.
**Automations** (`/dashboard/marketing/whatsapp/automations`): date **reminders** (birthdays, renewals ... from a
date column on each contact, at a time of day in a time zone, N days before, yearly or once), **drip sequences**
(when a customer joins a list: message, wait, message ..., stopping on reply / click / STOP) and the **unsubscribe
confirmation** (a short reply when someone sends STOP). Every automated send is an ordinary campaign row, so the same
send queue, retries, opt-out checks and reports apply. They run on the same minute-by-minute tick as campaigns
(`/api/cron/whatsapp-campaigns` runs automations first, then drains the queue), so that scheduler MUST be running. Incoming
replies keep landing in the normal inbox; this feature only sends and reports.

Code: `lib/whatsapp-campaigns/` (logic + server actions), `components/dashboard/whatsapp-campaigns/`
(UI), `app/(dashboard)/dashboard/marketing/whatsapp/` (pages), plus
`app/api/cron/whatsapp-campaigns`, `app/api/internal/whatsapp-campaigns/event`,
`app/public/r/[token]` (click tracking), and
`workers/rc-widget-websocket/utils/wa-campaign-events.ts` (webhook forwarder).
Meta API facts and what is still unverified: [`docs/whatsapp-campaigns/META-API-REFERENCE.md`](docs/whatsapp-campaigns/META-API-REFERENCE.md).

### Environment variables

| Where | Variable | Purpose |
| --- | --- | --- |
| Dashboard | `DATABASE_URL`, `SUPABASE_*` | as for the rest of the app |
| Dashboard | `META_APP_ID` | ReplyCleverly's Meta app id - needed only to upload header image/video/PDF samples |
| Dashboard | `META_GRAPH_VERSION` | optional, default `v21.0` |
| Dashboard | `NEXT_PUBLIC_APP_URL` or `WA_LINK_BASE_URL` | public **https** origin used for click-tracked links. Without it the "count clicks" option is hidden |
| Dashboard | `CRON_SECRET` | authenticates the campaign cron tick |
| Dashboard + worker | `RC_API_KEY` | the worker -> dashboard event calls (same secret as the other `/api/internal` routes) |
| Worker | `APP_BASE_URL` | dashboard origin the worker posts events to (already used by the booking / ticket calls) |
| Worker | `META_APP_SECRET` | verifies Meta signatures for `meta_embedded` connections (manual connections use the tenant's own app secret from Vault) |

Per-business WhatsApp credentials are NOT env vars: each business's token, WABA id and
phone-number id come from its own `channel_connections` row + Supabase Vault, and are only
ever read server-side.

### Run locally

```bash
npm install && cp .env.example .env.local   # DATABASE_URL etc. - point at a DEV/staging Supabase
npm run dev                                  # http://localhost:3000
npm test                                     # includes the WhatsApp Campaigns unit tests
```

The migration (`supabase/migrations/20261124000000_whatsapp_campaigns.sql`, then `20261125000000_whatsapp_automations.sql`) reaches staging through
the **Supabase migrations** workflow (manual dispatch, `staging`) before it reaches production.
Without a public https URL Meta cannot call your localhost webhook: use a tunnel (e.g. ngrok) for
the worker, or rely on **Refresh status** on the Templates page and the manual checks below.

To run the campaign tick yourself locally:
`curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/whatsapp-campaigns`

Full automated check of the server logic against a throwaway Postgres + fake Meta:
[`scripts/whatsapp-campaigns-integration/README.md`](scripts/whatsapp-campaigns-integration/README.md).

### Testing with your own WhatsApp number (do this once before the client demo)

1. Meta app dashboard -> WhatsApp -> API setup: add your own phone as a **recipient** of the test number
   (or use a number registered on the WABA). While a number is in test mode, only recipients you add can be messaged (error 131030 otherwise).
2. Connect that number to a test business in the dashboard (Integrations -> WhatsApp).
3. Templates -> New template -> submit. Check it appears Pending, then Approved (Refresh status if the webhook isn't wired locally).
   Try one with a header image and one with a tracked "Visit website" button - these are the **unverified** payloads
   listed in the reference doc.
4. Contacts -> Add contact with **your** number, "Yes, they agreed".
5. Campaigns -> New campaign -> step 3 -> **Send test** to your number. Verify on the phone: text, header, buttons, copy-code.
6. Send a real 1-contact campaign. Watch the report go Sent -> Delivered -> Read. Tap the quick reply and the tracked link
   (clicks appear within seconds). Reply **STOP**: the contact flips to Opted out and the report counts it.

### Deployment checklist (Rafi)

1. **Migrations** (two files, in order: `...24..._whatsapp_campaigns.sql` then `...25..._whatsapp_automations.sql`): run the Supabase migrations workflow to staging, then production. Edit `wa_campaign_plan_config`
   to change plan access/limits (seeded: Starter off; Growth 5,000 contacts / 20 campaigns a month; Scale 50,000 / 100; Enterprise unlimited).
2. **Dashboard env**: `META_APP_ID`, `CRON_SECRET`, `RC_API_KEY`, `NEXT_PUBLIC_APP_URL` (https) - see table.
3. **Worker**: deploy `workers/rc-widget-websocket` (it now forwards statuses / replies / template reviews). Confirm
   `APP_BASE_URL`, `RC_API_KEY`, `META_APP_SECRET` are set for the environment. Deploy order: migration -> dashboard -> worker.
4. **Meta app -> Webhooks -> WhatsApp Business Account**: callback `<worker>/channels/whatsapp`; subscribe to
   **messages** and **message_template_status_update**. Each connected WABA must be subscribed to the app
   (`POST /{waba}/subscribed_apps`, already done on connect).
5. **Scheduler**: call `GET/POST /api/cron/whatsapp-campaigns` **every minute** with `Authorization: Bearer $CRON_SECRET`
   (Vercel Cron `* * * * *`, a Cloudflare Cron Trigger, or Supabase pg_cron + pg_net). Without it "Send now" sends the first
   batch only and scheduled campaigns never fire. `maxDuration` is 60s; each tick sends up to ~40s of work.
6. **Client WhatsApp account** (UDC): payment method on the WABA (Meta bills them directly), business verification for higher
   messaging limits (starts at 250 customers / 24h), display name approved.
7. **Smoke test in production** with an internal business before the client: one template, one contact, one campaign, one STOP.

### Known limits

- Template **authentication** category, carousels, catalogs, buttons beyond the four types, and location headers are not supported.
- "Clicked" = quick-reply taps + tapped tracked links. A plain (untracked) website button can't be counted.
- A STOP reply is still passed to the AI inbox like any message (the worker has no per-message "skip the AI" switch and its chat room was deliberately left alone). The customer also gets our short confirmation, so with an active AI agent they may see two replies - the Automations page has a switch to turn the confirmation off.
- The legacy `/dashboard/marketing` page (simple SMS/email stub) is unchanged.
- Not built (ideas): saved/dynamic audience segments, assigning a campaign's replies to a specific teammate, Meta's
  template library, WhatsApp Flows (native in-chat forms), keyword auto-replies, branching journeys (drips are linear), Facebook/Instagram post composer (needs a separate Meta App Review: `pages_manage_posts`, `instagram_content_publish`).

## Access model

Tenant rank is **org owner > admin > member**, with permission slugs from
roles below that. The full RBAC rules (team scoping, live-agent model, agent
groups, rank guards) are documented in [`CLAUDE.md`](CLAUDE.md). The platform
admin panel is a separate application and no longer lives in this repo — do not
confuse it with the tenant `is_admin` rank documented there.
