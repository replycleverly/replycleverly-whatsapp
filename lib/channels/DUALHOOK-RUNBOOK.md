# Dualhook WhatsApp — go-live runbook

Phases A + B are built (code below is done; `npx tsc --noEmit` + `eslint` pass in
both the app and `workers/rc-widget-websocket`). What remains is Dualhook account
setup, config, deploy, and a shape-verification pass. Ordered by dependency.

## 0. What's built (nothing to code for launch)

| Area | Files |
|---|---|
| DB | `drizzle/channel_connections_provisioning.sql` + `lib/db/schema.ts` (waba_id, provisioning_ref, token_expires_at; auth_provider += dualhook, meta_embedded) |
| Dualhook client (all API calls isolated here) | `lib/channels/dualhook/{config,client,tenant-webhook,connection,actions}.ts` |
| Lifecycle webhook | `app/api/dualhook/webhook/route.ts` |
| Onboarding UI | `components/dashboard/integrations/whatsapp-dualhook-connect.tsx` + dialog wiring |
| Worker inbound auth | `workers/rc-widget-websocket/routes/channel-webhook.ts` (dualhook = override-URL token + WABA match) |
| Disconnect release | `lib/channels/actions.ts` (calls Dualhook disconnect) |

## 1. VERIFY the Dualhook API shapes (do this first — one focused pass)

Everything the app sends to / expects from Dualhook is in **`lib/channels/dualhook/client.ts`**,
marked with a ⚠ banner. Against `dualhook.com/docs`, confirm and tighten:
- `POST /api/v1/onboarding/sessions` request field names + response (`onboardingUrl`, `sessionId`); does it wrap in `{ data: … }`?
- `POST /api/v1/connections/{id}/reveal-secrets` body (`secretTypes:['access_token']`) + token field name.
- Disconnect method/path (currently `DELETE /api/v1/connections/{id}`).
- Lifecycle event envelope + `X-Dualhook-Signature` format (hex vs `sha256=` — both accepted) — see `app/api/dualhook/webhook/route.ts` (`onboarding.completed`, `connection.mode_resolved`, `disconnect`; field reader is defensive).

## 2. Dualhook account (only you can do this)

1. Create a **Dualhook Platform-tier** account; get the **API key** + base URL.
2. Set the **lifecycle event endpoint** to `https://<app-domain>/api/dualhook/webhook`.
3. Note the **lifecycle signing secret** (→ `DUALHOOK_LIFECYCLE_SECRET`).
4. Whitelist the redirect URLs `https://<app-domain>/dashboard/settings/integrations?whatsapp=*`.

## 3. Env / secrets

Dashboard (`.env`):
```
DUALHOOK_API_KEY=…
DUALHOOK_LIFECYCLE_SECRET=…
DUALHOOK_URL_SECRET=…            # generate a strong random; see below
# DUALHOOK_API_BASE=https://api.dualhook.com   # only if different
NEXT_PUBLIC_SITE_URL=https://<app-domain>       # already required
NEXT_PUBLIC_WEBSOCKET_URL=…                      # already set (worker base)
```
Worker (Cloudflare):
```
wrangler secret put DUALHOOK_URL_SECRET   # MUST equal the dashboard value
```
`DUALHOOK_URL_SECRET` is the only secret shared by both — the worker uses it… no:
the worker verifies the `?dht=` token that the **dashboard** put in Vault, so the
worker actually needs **nothing new** beyond what it has. `DUALHOOK_URL_SECRET`
lives only in the dashboard (it derives the token stored in Vault). *(If you later
switch to deriving in the worker instead of storing in Vault, add it there.)*

## 4. Apply the DB migration

Run `drizzle/channel_connections_provisioning.sql` against the database (same
manual process as every file in `drizzle/`). Idempotent; existing rows untouched.

## 5. Deploy

1. Deploy the **worker** (it must be publicly reachable — Dualhook points Meta's
   Webhook Override at `<worker>/channels/whatsapp`).
2. Deploy the **dashboard** with the env above.

## 6. Smoke test (before real tenants)

1. Open **Settings → Integrations → WhatsApp** → "Connect WhatsApp" → complete
   Dualhook's Embedded Signup with a test number.
2. Confirm `onboarding.completed` hits `/api/dualhook/webhook` (200) and a
   `channel_connections` row appears: `auth_provider='dualhook'`, `waba_id` +
   `provisioning_ref` set, Vault secret written.
3. Send a WhatsApp message **to** the number → it lands in the inbox
   (verifies the worker's `?dht=` token check + WABA match + routing).
4. Reply from the dashboard → delivered (outbound path unchanged).
5. Disconnect → row + Vault gone, Dualhook subscription released.

## 7. Known follow-ups (not launch-blocking)

- **Token refresh sweep (B9):** `refreshDualhookToken` exists and runs on
  `connection.mode_resolved`. If Dualhook tokens are short-lived, add a periodic
  sweep over `auth_provider='dualhook'` rows with `token_expires_at` near expiry
  (schedule next to the existing cron infra). Long-lived tokens need nothing.
- **Heartbeat surfacing:** the 13-day coexistence heartbeat event is currently
  ack-only; surface it in the UI if you want proactive warnings (our normal
  AI/agent sends keep the number alive regardless).
- **Migration to own app (Phase C/D):** start Meta business verification NOW
  (weeks-long). Code path already reserved (`meta_embedded`); see
  `DUALHOOK-PLAN.md` §5 for the zero-downtime per-tenant swap.

## 8. Rollback

Point the WhatsApp row's `integration_providers.auth_mode` back at another mode
(for example `manual`) → the WhatsApp Connect button falls back to that flow. The DB columns + worker branches are inert without
`dualhook` rows, so no code rollback is needed.
