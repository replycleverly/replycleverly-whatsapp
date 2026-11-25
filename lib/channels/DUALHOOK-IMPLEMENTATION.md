# Dualhook WhatsApp — implementation checklist

The *apply* plan for `DUALHOOK-PLAN.md`. Ordered, file-by-file, with the exact
edit and why. Phases A–B are buildable now and ship the onboarding-friction fix;
Phase C (our own Meta app) is the weeks-long App-Review track; Phase D (the
per-tenant migration) gates on C but touches no tenant until then.

Verification after every phase: `npx tsc --noEmit`, `npx eslint <changed files>`,
and — for UI — the `run-app-me` driver. Leave everything uncommitted for review
(per `CLAUDE.md`).

> **One gotcha that will silently break inbound if missed.** The worker collapses
> every `auth_provider` it doesn't recognise to `'manual'`
> (`utils/channel-connections.ts` `toConnection`, line 60). A `manual` WhatsApp
> row with no `appSecret` **fails closed** — inbound is dropped. So the worker's
> auth-provider *type + mapping + webhook logic* must all learn `dualhook` in the
> **same** change, or the first Dualhook message vanishes with a signature error.
> Steps B4–B6 are a single atomic unit for this reason.

---

## Inbound authentication — RESOLVED from Dualhook docs (shapes B6 + the security model)

Confirmed from Dualhook's docs (`/docs/messaging-webhook`, `/docs/webhook-override`):

- **`X-Hub-Signature-256` is NOT verifiable by us.** Under Embedded Signup the
  message webhook is signed with **Dualhook's** Meta app secret, which we never
  hold. Dualhook's explicit guidance: don't verify the HMAC — validate the
  **payload shape** and the **`waba_id` / `phone_number_id`** against the values
  stored for the connection.
- **GET handshake:** Meta sends `hub.mode=subscribe` + `hub.verify_token` +
  `hub.challenge`; we echo the challenge iff the token matches the one we set for
  this tenant. The worker's handshake already matches against *any* active
  connection's stored `verifyToken` (`handleMetaHandshake`, line 91-104), so this
  works for `dualhook` rows with no change once `whatsapp` payloads carry a
  stored token.
- **Webhook Override is WABA-level.** The `(overrideUrl, verifyToken)` pair is
  shared by every phone number under one WABA; a second number passed a *different*
  URL/token returns `waba_webhook_conflict`. **So the override URL + verify token
  must be stable per tenant/WABA, never per phone-number row.**

### The security consequence — and the mitigation (do NOT skip)

Losing the Meta signature means the public `/channels/whatsapp` POST endpoint has
no cryptographic proof of origin for `dualhook` rows — anyone who learns a
tenant's `phone_number_id` could forge inbound. This is a real downgrade from the
manual path (which fails closed). Restore an auth factor **we** control:

- Put an **unguessable per-team secret in the `webhookOverrideUrl` we register**,
  e.g. `https://<worker>/channels/whatsapp?dht=<token>` where
  `token = base64url(HMAC-SHA256(DUALHOOK_URL_SECRET, teamId))`. Meta calls the
  exact URL we registered (query string included) on both GET and POST.
- On POST for a `dualhook` row: resolve `phone_number_id → connection → teamId`,
  recompute the expected `dht`, and **reject on mismatch** (fail closed on the
  token we own, even though we can't check Meta's signature). Then still validate
  envelope shape + `waba_id`/`phone_number_id`.
- Use the same per-team derivation for `verifyToken` so a second number under the
  tenant's WABA reuses it (avoids `waba_webhook_conflict`) and no per-WABA token
  storage is needed — it's recomputable from `teamId` + the server secret.

This keeps `manual`/`nango` fail-closed exactly as today and makes `dualhook`
"fail-closed on our URL token" — the strongest posture available without the Meta
secret.

---

## Phase A — provisioning seam + DB (inert until a `dualhook` row exists)

Safe to ship alone: no behaviour changes for existing rows.

### A1. DB migration — `drizzle/channel_connections_provisioning.sql` (new)
Applied by hand (no journal), mirroring existing files in `drizzle/`.

```sql
-- 1. Widen the auth_provider CHECK (find the existing constraint name first;
--    it may be inline-unnamed — recreate it explicitly).
ALTER TABLE channel_connections DROP CONSTRAINT IF EXISTS channel_connections_auth_provider_check;
ALTER TABLE channel_connections
  ADD CONSTRAINT channel_connections_auth_provider_check
  CHECK (auth_provider IN ('manual','nango','dualhook','meta_embedded'));

-- 2. Transport-invariant anchor + provisioning ref + token expiry.
ALTER TABLE channel_connections ADD COLUMN IF NOT EXISTS waba_id text;
ALTER TABLE channel_connections ADD COLUMN IF NOT EXISTS provisioning_ref text;
ALTER TABLE channel_connections ADD COLUMN IF NOT EXISTS token_expires_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_channel_connections_waba
  ON channel_connections (waba_id) WHERE waba_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_channel_connections_provisioning_ref
  ON channel_connections (provisioning_ref) WHERE provisioning_ref IS NOT NULL;
```

> Check the live CHECK constraint's real name first (it isn't declared in
> `schema.ts`, so it was created by an earlier raw migration). `\d channel_connections`.

### A2. `lib/db/schema.ts` (~line 359-405)
Add the three columns + two partial indexes to the `channelConnections` table so
Drizzle matches the DB (schema.ts drift has bitten this project — CLAUDE.md).
Update the `authProvider` doc comment to list all four values.

```ts
authProvider: text("auth_provider").notNull().default("manual"), // manual|nango|dualhook|meta_embedded
wabaId: text("waba_id"),
provisioningRef: text("provisioning_ref"),
tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
```
plus the two `index(...).where(sql\`... IS NOT NULL\`)` entries in the table's
index array.

### A3. `lib/channels/whatsapp/provisioner.ts` (new) — the seam
The `WhatsAppProvisioner` interface from `DUALHOOK-PLAN.md` §3 (`startOnboarding`,
`finalize`, `refreshToken`, `release`, `inboundVerification`) + a
`getProvisioner(authProvider)` resolver. Add `ManualProvisioner` that reproduces
today's behaviour (no functional change — this just gives the manual path a home
in the seam). `server-only`.

### A4. Worker — teach the types (do NOT change logic yet)
- `workers/rc-widget-websocket/lib/types/channel.types.ts` line 47: widen
  `authProvider: 'manual' | 'nango'` → `'manual' | 'nango' | 'dualhook' | 'meta_embedded'`.
- `workers/rc-widget-websocket/utils/channel-connections.ts`:
  - `toConnection` line 60: replace the `=== 'nango' ? 'nango' : 'manual'` collapse
    with an allow-list preserving all four known values (unknown/null → `'manual'`).
  - `CONNECTION_COLUMNS` (line 29): add `cc.waba_id` (**required** — B6's dualhook
    validation matches it) and `cc.metadata`. Add both to `ChannelConnectionRow`
    and surface `wabaId` on the `ChannelConnection` type (channel.types.ts).
  - **Parser:** `metaParseInbound` (`utils/channel-providers.ts`) currently reads
    `value.metadata.phone_number_id` for `externalId` but drops the WABA id (it's
    on `entry[].id`). Thread `wabaId` onto `NormalizedInbound` so B6 can compare
    `payload waba_id === connection.wabaId`. Small, additive field.

Shipping A4 alone is safe: no row is `dualhook`/`meta_embedded` yet, so the new
branches are unreachable.

---

## Phase B — Dualhook backend (ship to remove onboarding friction)

### B1. Env / config
- Dashboard: `DUALHOOK_API_BASE`, `DUALHOOK_API_KEY`, `DUALHOOK_LIFECYCLE_SECRET`
  (verifies `X-Dualhook-Signature` on lifecycle webhooks). Add to `.env.example`.
- **`DUALHOOK_URL_SECRET`** — the server secret used to derive the per-team
  `dht` URL token + `verifyToken` (see the security section). Must be readable by
  **both** the dashboard (to register the override URL at onboarding) **and** the
  worker (to verify inbound). Add to the worker env (`wrangler secret put`) too.
- A `isDualhookConfigured()` guard mirroring `isNangoConfigured()`.
- Helper `dualhookTenantWebhook(teamId)` → `{ overrideUrl, verifyToken }`, derived
  deterministically from `teamId` + `DUALHOOK_URL_SECRET`. Shared by B4 and B6.

### B2. `lib/channels/dualhook/client.ts` (new) — thin REST client, `server-only`
Bearer-auth with `DUALHOOK_API_KEY`. Endpoints confirmed from the docs:
- `createOnboardingSession({ tenantId, tenantName, webhookOverrideUrl, webhookVerifyToken, successRedirectUrl, failureRedirectUrl, cancelRedirectUrl, metadata })`
  → `POST /api/v1/onboarding/sessions` → `{ sessionId, onboardingUrl }`. Session
  is valid **1 hour**; redirect URLs are whitelisted; supports idempotency.
- `revealSecrets(connectionId)` → `POST /api/v1/connections/<id>/reveal-secrets`
  with body `{ secretTypes: ['access_token'] }` → the Cloud API token. Response is
  `Cache-Control: no-store` and audited in Dualhook's `secret_reveal_events` —
  **never log it**; write straight to Vault.
- `getConnection(id)` / `listConnections` / `updateConnection` / `disconnect(id)`
  → `/api/v1/connections/<id>` (has `connectionMode`, coexistence, heartbeat).
- `verifyLifecycleSignature(rawBody, header)` → HMAC-SHA256 (`X-Dualhook-Signature`)
  over the **raw** request body, keyed with `DUALHOOK_LIFECYCLE_SECRET`.
- Mind per-API-key rate limits (`X-RateLimit-*`) — reveal-secrets/health have
  their own budgets; back off, don't hammer on the hot path (B9 reads Vault, not
  this).

### B3. `lib/channels/whatsapp/dualhook-provisioner.ts` (new)
Implement `WhatsAppProvisioner` for `key: 'dualhook'` using B2. `finalize` maps
Dualhook's connection → `{ wabaId, phoneNumberId, accessToken, graphVersion }`.
`refreshToken` → `revealSecrets`. `release` → `disconnect`. `inboundVerification`
→ the B6 decision. Register it in `getProvisioner` (A3).

### B4. Server actions — `lib/channels/actions.ts` + `lib/channels/dualhook/actions.ts`
Mirror the Nango action trio (the file already has the exact upsert pattern at
`actions.ts:396-441` — copy it):
- `startWhatsAppDualhookOnboardingAction(teamId)` — `teamGuard('settings.manage')`,
  guard on `isDualhookConfigured()`, get `{ overrideUrl, verifyToken }` from
  `dualhookTenantWebhook(teamId)` (B1 — the URL carries the per-team `dht` token),
  call `createOnboardingSession({ tenantId: teamId, webhookOverrideUrl: overrideUrl,
  webhookVerifyToken: verifyToken, successRedirectUrl: <integrations?dh=ok>, … })`,
  return `{ onboardingUrl }` for the client to redirect to. Because the pair is
  derived from `teamId`, a tenant reconnecting or adding a second number under the
  same WABA reuses it → no `waba_webhook_conflict`, nothing to persist here.
- **Finalization is server-to-server, not a client call** — it's the lifecycle
  webhook (B5), so there is no `finalize…Action` from the browser. Reuse the
  upsert-in-place logic: match `(teamId, channel='whatsapp', externalId=phoneNumberId)`,
  create-or-upgrade the row, write Vault `{ accessToken, phoneNumberId, graphVersion }`,
  set `authProvider='dualhook'`, `wabaId`, `provisioningRef=<dualhook connId>`,
  `tokenExpiresAt`, masked `credentials`. Extract the shared upsert out of
  `finalizeNangoChannelConnectAction` into a helper both callers use.
- `disconnect`: extend `deleteChannelConnectionAction` — when `authProvider==='dualhook'`,
  call Dualhook `disconnect(provisioningRef)` (best-effort, like the Nango sibling
  teardown at line 539) before deleting the row + Vault secret.

### B5. Lifecycle webhook — `app/api/dualhook/webhook/route.ts` (new)
`POST` handler: read the **raw** body, `verifyLifecycleSignature` on
`X-Dualhook-Signature` (401 on mismatch), switch on the confirmed event types:
- **`onboarding.completed`** — payload carries `{ wabaId, phoneNumberId, tenantId,
  <connectionId>, <round-tripped metadata> }`. Call `revealSecrets(connectionId)`
  → run the B4 upsert helper keyed on `(teamId=tenantId, 'whatsapp', phoneNumberId)`:
  write Vault `{ accessToken, phoneNumberId, graphVersion }`, set
  `authProvider='dualhook'`, `wabaId`, `provisioningRef=connectionId`.
  (Independently, `successRedirectUrl` receives `?sessionId&status=completed` — a
  UI cue only; the row is created here, server-to-server.)
- **`connection.mode_resolved`** — the number resolved as coexistence vs direct
  Cloud API (was `unknown` right after signup). Store
  `metadata.provisioning.dualhook.connectionMode`.
- **coexistence heartbeat** — Meta needs the app used every 13 days or coexistence
  lapses; Dualhook tracks it and warns 48h out. Record heartbeat risk in
  `metadata.provisioning.dualhook.heartbeat` and surface it in the UI (our AI/agent
  sends normally keep it alive, so this is mostly a visibility signal).
- **`disconnect`** — surface a red status via `metadata.channelAuthError`; do NOT
  hard-delete on their event (matches the Nango precedent — don't flip `is_active`
  from a provider callback).
Always `200` fast; do the reveal/DB work in the background. (New "provider calls
us" surface — none exists today; model it on `app/api/nango/webhook`.)

### B6. Worker inbound — `routes/channel-webhook.ts` (atomic with A4)
- **GET handshake (line 82-108):** already matches `hub.verify_token` against every
  active connection's stored `verifyToken`, so `dualhook` works once the token is
  present. For it to match without storing per-WABA, compute the expected token in
  the worker from `teamId` + `DUALHOOK_URL_SECRET` for `dualhook` rows (or store it
  in the row's masked credentials at B4 so the existing line-93 collection picks it
  up — pick one; deriving avoids drift). Add `whatsapp` to `PLATFORM_APP_PROVIDERS`
  so `META_VERIFY_TOKEN` is *also* accepted for `meta_embedded` rows.
- **POST verifier (lines 274-311):** replace `platformApp = authProvider === 'nango'`
  with a per-row switch:
  - `manual` → row `appSecret`, **fail-closed** (unchanged).
  - `nango` → `META_APP_SECRET` fallback (unchanged).
  - `meta_embedded` → `META_APP_SECRET` (real Meta signature — we own the app).
  - `dualhook` → **skip the Meta HMAC (unverifiable — Dualhook's app secret).**
    Instead: (1) recompute the per-team `dht` from the request URL query +
    `DUALHOOK_URL_SECRET` and **reject on mismatch** (this is the fail-closed factor
    we own), (2) confirm the payload envelope shape and that `waba_id` +
    `phone_number_id` match the resolved active `dualhook` connection. Only then
    accept. This needs the raw `request.url` (already available) and `waba_id`
    on the connection — so B6 requires the `cc.waba_id` column in
    `CONNECTION_COLUMNS` (A4).
  - Every unknown/null provider → fail-closed (the `toConnection` default).

### B7. Validation schemas — `lib/channels/schemas.ts`
Add `startDualhookOnboardingSchema` ({ teamId }) and a
`dualhookLifecycleEventSchema` for the webhook payload shape. Bound string
lengths like the existing schemas.

### B8. UI — `components/dashboard/integrations/`
- `whatsapp-dualhook-connect.tsx` (new): a "Connect WhatsApp" button that calls
  `startWhatsAppDualhookOnboardingAction` and `window.location = onboardingUrl`.
- `channel-connect-dialog.tsx`: add a `getChannelDualhookSpec('whatsapp')` branch
  parallel to the existing `getChannelOAuthSpec` branch (`:82`, `:128`), **gated
  on `isDualhookConfigured()`** — fall through to today's manual form when
  unconfigured (don't render a dead button; fixes the same latent bug flagged in
  `EMBEDDED-SIGNUP-PLAN.md` §6). Keep the manual form behind an "Advanced: use
  your own Meta app" disclosure.
- `lib/channels/catalog.ts`: no field change; optionally add a `CHANNEL_DUALHOOK`
  map (like `CHANNEL_OAUTH`) for the button label.

### B9. Token-refresh sweep (optional but recommended)
A cron/queue that finds `authProvider='dualhook'` rows with `token_expires_at`
near expiry → `refreshToken` → rewrite Vault. Belongs next to the existing
webhook/cron infra. Hot send path still reads Vault only — never calls Dualhook.

**After B: onboarding friction is gone.** Everything below is the exit path.

---

## Phase C — our own Meta app (parallel long-pole track)

Exactly `EMBEDDED-SIGNUP-PLAN.md` §10 (business verification, App Review for
`whatsapp_business_messaging` + `whatsapp_business_management`, `config_id`, worker
`META_APP_SECRET` / `META_VERIFY_TOKEN`). Then implement `MetaEmbeddedProvisioner`
(A3 seam) + `finalizeWhatsAppEmbeddedSignupAction`. The worker already accepts
`meta_embedded` after B6. No tenant is touched by this phase.

---

## Phase D — switch to our own app (gates on C)

> **Confirmed path.** We launch real customers on Dualhook before our own app is
> approved, so D1–D4 below (the overlap-first per-tenant migration) IS what we
> build in Phase D — after launch, once Meta approval is near. Not now; Phases
> A–B ship first. (Do NOT delete the Dualhook backend until the migrations table
> shows all rows `done` — see D4.)

### D1. State table — `drizzle/whatsapp_provisioning_migrations.sql` + `schema.ts`
Columns per `DUALHOOK-PLAN.md` §2.3 (`connection_id`, `waba_id`, `phone_number_id`,
`from_provider`, `to_provider`, `state`, `overlap_started_at`, `error`, timestamps).

### D2. Migration runner — `lib/channels/whatsapp/migrate-provisioning.ts` (new)
The overlap-first state machine (`DUALHOOK-PLAN.md` §5):
`reauthorized → dual_subscribed → verified → dualhook_released → done`, with
rollback to the retained `metadata.provisioning.dualhook` block. Drive one tenant
at a time from the state table. Order is the guarantee: subscribe-ours → verify →
release-Dualhook; never a gap.

### D3. UI — "Reconnect to finish setup"
Non-blocking affordance on `dualhook` connection cards that runs D2 step 1 (our
own ES for the same WABA). Row upgrades in place — card keeps number + history.

### D4. Cutover
Flip the primary Connect button (B8) to `MetaEmbeddedProvisioner` for **new**
tenants. Drain existing `dualhook` tenants through D2. Retire the Dualhook backend
once the migrations table is all `done`.

---

## What ships when

| Phase | Depends on | Effort | Tenant impact |
|---|---|---|---|
| A | — | ~1 day | none (inert) |
| B | A + Dualhook §7 answers | ~2–4 days | new WhatsApp onboarding = one click |
| C | Meta App Review | weeks (parallel) | none |
| D | B + C | ~2–3 days | per-tenant, zero-downtime, reversible |
