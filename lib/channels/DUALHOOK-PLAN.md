# WhatsApp onboarding via Dualhook — with a zero-break path to our own Meta app

**Goal.** Kill WhatsApp onboarding friction *now* by onboarding tenants through
[Dualhook](https://dualhook.com) (their co-branded Embedded Signup, no App Review
on our side), while designing the code and database so that later — once our own
Meta app is business-verified and App-Review-approved — we can move every
onboarded tenant off Dualhook and onto our own app **per-tenant, gradually, with
zero downtime and zero data change.**

Status: **plan only.** Companion to `EMBEDDED-SIGNUP-PLAN.md` (the "own Tech
Provider" destination this migrates toward) and `README.md` (the manual/Nango
split). Nothing here changes the manual path or the IG/FB Nango path.

> **Decision (confirmed 2026-07-29).** Launching on **Dualhook this week** (target
> Saturday) — can't wait for Meta App Review. Real customers WILL onboard on
> Dualhook before our own app is approved, so the full §5 overlap migration + the
> `whatsapp_provisioning_migrations` state table (§2.3) ARE the eventual path (not
> the shortcut) and get built in Phase D, *after* launch. **Build now: Phases A–B**
> (`DUALHOOK-IMPLEMENTATION.md`). **Parallel track:** start Meta business
> verification + App Review today (`EMBEDDED-SIGNUP-PLAN.md` §10) — it's the weeks-
> long long pole and gates Phase D. The seam (§3) is what keeps that later swap
> additive rather than a rewrite.

---

## 0. The load-bearing insight — what is invariant

A WhatsApp connection has two independent layers. **Confusing them is the only
way this migration breaks; keeping them separate is the whole design.**

| Layer | What it is | Changes when we leave Dualhook? |
|---|---|---|
| **Transport identity** | the tenant's own **WABA id** + **phone-number id**, and a **Cloud API access token** to send with | **No.** The customer keeps their own WABA and number the entire time. |
| **Provisioning backend** | *who ran Embedded Signup, whose Meta app is subscribed to the WABA, and where the token comes from* | **Yes.** Dualhook's app → our app. |

Because the customer's **WABA and phone number never change**, our `external_id`
(= `phone_number_id`) never changes, so **every conversation, contact, routing
row, and Vault key stays valid across the migration.** Leaving Dualhook is not a
re-onboard — it is *re-subscribing the same WABA to a different Meta app and
swapping the token source behind an unchanged transport identity.*

Everything below enforces one rule: **the runtime message path (worker inbound +
outbound) reads only the transport layer. Only onboarding/lifecycle code ever
touches the provisioning layer.** Swap the provisioning backend and the message
path cannot tell.

---

## 1. What stays identical (do NOT touch for this)

- **Outbound send** — `metaSendReply` → `POST graph.facebook.com/<graphVersion>/<phoneNumberId>/messages`
  (`workers/rc-widget-websocket/utils/channel-providers.ts`). Reads token +
  phone-number id from Vault. Dualhook and our-own-app produce the *same* Cloud
  API token shape, so this never changes.
- **Inbound webhook endpoint** — `/channels/whatsapp` on the worker
  (`routes/channel-webhook.ts`). Both Dualhook's Webhook Override and our own
  app's callback point at this same URL. The URL is stable forever.
- **Intake / conversation reuse** — `utils/channel-intake.ts`, keyed on
  `(channel, external_id)` + provider message id. Unchanged.
- **Vault storage** — `channel_<team>_<connection>` holds
  `{ accessToken, phoneNumberId, graphVersion }`. Same key, same shape, whoever
  provisioned it.

If a proposed change touches any of these four for provider reasons, it is wrong.

---

## 2. Database design (the important part)

### 2.1 Principle

`channel_connections` gets **transport-invariant** columns (stable across the
migration) and a **provisioning** descriptor (the only thing the migration
rewrites). Nothing about a tenant's history is keyed on the provisioning backend.

### 2.2 Column changes on `channel_connections`

Migration file `drizzle/channel_connections_provisioning.sql` (applied by hand,
like every file in `drizzle/` — no journal), plus the matching edit to
`lib/db/schema.ts` (**keep schema.ts in step with the DB — schema.ts outrunning
the DB has bitten this project before**):

1. **Extend the `auth_provider` CHECK** from `('manual','nango')` to
   `('manual','nango','dualhook','meta_embedded')`.
   - `dualhook` — onboarded + token-managed by Dualhook (temporary).
   - `meta_embedded` — onboarded by our own Tech-Provider app (destination).
   - The migration's end state is simply: rows flip `dualhook` → `meta_embedded`.

2. **`waba_id text` (nullable, non-unique index).** The tenant's WhatsApp
   Business Account id. **This is migration-invariant** — it is the anchor that
   proves "same customer, new app." One WABA can back several phone numbers =
   several rows (mirrors the Nango one-login-many-pages case).

3. **`provisioning_ref text` (nullable).** The connection's id *inside the
   provisioning system* — Dualhook's `connectionId` for `dualhook` rows; NULL for
   `meta_embedded`/`manual`. This is how lifecycle webhooks and `reveal-secrets`
   find the row. Cleared to NULL when a row migrates off Dualhook.

4. **`token_expires_at timestamptz` (nullable).** Drives token refresh. Dualhook
   / short-lived tokens set it; the long-lived Tech-Provider system-user token
   leaves it NULL (never expires — see `EMBEDDED-SIGNUP-PLAN.md` §2).

5. **`metadata` JSON — namespaced provisioning block.** Do **not** overload the
   Nango key. Store provider-specific extras under a neutral, per-provider
   namespace so a migration *adds* a block without destroying the old one
   (rollback + audit):
   ```jsonc
   metadata: {
     provisioning: {
       active: "dualhook",                    // which backend currently owns it
       dualhook:      { connectionId, connectionMode, coexistence, onboardedAt },
       meta_embedded: { subscribedAt, configId },   // filled in at migration
     },
     channelAuthError?: { ... }               // neutral key; migrate nango's onto it
   }
   ```
   `metadata.provisioning.active` is the human-readable twin of `auth_provider`;
   `auth_provider` remains the column the worker/queries switch on.

**No new secret columns.** Tokens stay in Vault, masked map stays in the row.
`external_id` stays `phone_number_id`, unchanged — so the worker's lookup and the
send path need no schema-driven change.

### 2.3 Migration bookkeeping table (recommended)

To run the Dualhook→own-app move as a *controlled, resumable, observable*
rollout rather than a risky big-bang, add `whatsapp_provisioning_migrations`:

```
id                uuid pk
connection_id     uuid  -> channel_connections(id)
team_id           uuid
waba_id           text
phone_number_id   text
from_provider     text  -- 'dualhook'
to_provider       text  -- 'meta_embedded'
state             text  -- 'pending'|'reauthorized'|'dual_subscribed'|'verified'|'dualhook_released'|'done'|'failed'|'rolled_back'
overlap_started_at timestamptz  -- both apps subscribed
error             text
created_at / updated_at
```

This lets us answer the questions that keep production safe: *which tenants are
still on Dualhook, which are mid-flight, which failed and need a retry, and is any
tenant in the overlap window right now.* It is the difference between "migrate
everyone and hope" and "migrate tenant #37, verify, then #38."

---

## 3. Code design — a provisioning-provider seam

Add one server-side interface so `dualhook` and `meta_embedded` are two
implementations of the same shape. Adding the second backend later is then
*additive*, and migration is "run backend B's finalize against a row backend A
owns, then flip `auth_provider`."

`lib/channels/whatsapp/provisioner.ts`:

```ts
export interface WhatsAppProvisioner {
  readonly key: 'dualhook' | 'meta_embedded' | 'manual';

  /** Begin onboarding: return a redirect URL (Dualhook) or popup config (ES). */
  startOnboarding(teamId: string): Promise<StartResult>;

  /** Complete onboarding → the transport identity + token to store in Vault. */
  finalize(input: FinalizeInput): Promise<{
    wabaId: string; phoneNumberId: string; displayName?: string;
    accessToken: string; graphVersion?: string; tokenExpiresAt?: Date | null;
  }>;

  /** Refresh the Cloud API token (Dualhook reveal-secrets; no-op for ES). */
  refreshToken(conn: ChannelConnectionRow): Promise<{ accessToken: string; tokenExpiresAt?: Date | null }>;

  /** Stop receiving webhooks for this connection (Dualhook disconnect / DELETE subscribed_apps). */
  release(conn: ChannelConnectionRow): Promise<void>;

  /** Which secret + algo the WORKER must verify inbound webhooks with. */
  inboundVerification(conn: ChannelConnectionRow): InboundVerifier;
}
```

- `DualhookProvisioner` — `startOnboarding` → `POST /api/v1/onboarding/sessions`;
  `refreshToken` → `POST /api/v1/connections/<ref>/reveal-secrets`; `release` →
  Dualhook disconnect. `inboundVerification` → **the one thing to confirm with
  Dualhook** (see §7): under Webhook Override, Meta signs with the *subscribed
  app's* secret (Dualhook's), so we need whatever secret/mechanism Dualhook
  specifies for verifying message webhooks.
- `MetaEmbeddedProvisioner` — exactly `EMBEDDED-SIGNUP-PLAN.md` §2/§6.
  `inboundVerification` → our `META_APP_SECRET`. `refreshToken` → no-op.
- `ManualProvisioner` — today's behaviour; verifier = the row's own `appSecret`.

Dispatch on `auth_provider` in exactly three places, nowhere else:
onboarding actions, the lifecycle/refresh job, and the worker's inbound verifier.

### 3.1 Token accessor — keep the hot path provider-blind

`getSendToken(conn)` reads **Vault only** — it never calls a provider on the send
path. Freshness is maintained *out of band*:

- **Dualhook rows:** on Dualhook lifecycle events (`connection.mode_resolved`,
  coexistence heartbeat) and on a periodic sweep of rows with
  `token_expires_at` near expiry, call `refreshToken` → rewrite Vault + update
  `token_expires_at`.
- **`meta_embedded` rows:** long-lived token, nothing to do.

This is what makes outbound identical before and after migration: the sender
always reads the same Vault key; only the background writer differs.

---

## 4. Worker changes — mixed-mode is mandatory, not optional

During the migration some tenants are `dualhook` and some are `meta_embedded`
**at the same time**. The worker must verify each inbound webhook *per row*.

In `routes/channel-webhook.ts`:

- Replace the `authProvider === 'nango'` branch with a `PLATFORM_APP_AUTH` set =
  `{ 'nango', 'dualhook', 'meta_embedded' }` (all are "not the tenant's own app").
- Add `whatsapp` to `PLATFORM_APP_PROVIDERS` so the GET handshake accepts our
  per-tenant / platform verify token **in addition to** any per-connection one.
- Compute the inbound verifier **per connection row**:
  - `manual` → row's `appSecret` from Vault (fail closed if missing — unchanged).
  - `meta_embedded` → `META_APP_SECRET` env.
  - `dualhook` → Meta's HMAC is unverifiable (Dualhook's app secret), so verify
    our own per-team URL token + payload/`waba_id`/`phone_number_id` match instead
    (§7.1, `DUALHOOK-IMPLEMENTATION.md` B6). Fail-closed on the token we own.
- Widen the `authProvider` union in `lib/types/channel.types.ts`.

Because the decision is per-row, a tenant-owned manual app, a Dualhook tenant,
and a migrated `meta_embedded` tenant all coexist on the one `/channels/whatsapp`
endpoint with no interference. This same property is what lets a *single tenant*
cross over safely (§5).

---

## 5. The migration itself — per-tenant, overlap-first, zero downtime

> **Applies at our swap (confirmed).** We are launching real customers on Dualhook
> before our own app is approved, so at migration time there WILL be live tenants
> to protect — this full procedure is the path we implement in Phase D (after
> launch), not the trivial shortcut. Build it once Meta approval is close.

Runs only after our own Meta app is verified + App-Review-approved and its
`config_id` exists
(`EMBEDDED-SIGNUP-PLAN.md` §4, §10). Then, **one tenant at a time**, driven by the
`whatsapp_provisioning_migrations` state machine:

1. **`reauthorized`** — the tenant authorizes *our* app for the *same WABA* via
   our own Embedded Signup popup. (Meta scopes app access per-WABA, so this
   grant is required — a fully silent swap is not generally possible; confirm
   with Dualhook whether they offer a handoff that avoids it, §7.) We get a token
   on our app. **No row change yet.**
2. **`dual_subscribed`** — `POST /{waba-id}/subscribed_apps` for our app.
   **Meta allows multiple apps subscribed to one WABA simultaneously**, so now
   *both* Dualhook's app and ours receive the tenant's webhooks. Record
   `overlap_started_at`. Intake is idempotent (upsert by provider message id), so
   double delivery in this window is harmless — this overlap is what buys the
   zero-downtime property.
3. **Flip the row in one transaction** — `auth_provider='meta_embedded'`,
   overwrite the Vault secret with our token, set
   `metadata.provisioning.active='meta_embedded'`, keep `external_id` + `waba_id`,
   **keep the `dualhook` metadata block for rollback.** From this instant the
   worker verifies this tenant's inbound with `META_APP_SECRET` and sends with our
   token — everything else about the tenant is byte-for-byte unchanged.
4. **`verified`** — send a real round-trip on the tenant's number through our app
   (or wait for the first inbound verified by our secret) before releasing
   Dualhook. **Never release Dualhook before our path is proven for that tenant.**
5. **`dualhook_released`** — call Dualhook disconnect for that connection, clear
   `provisioning_ref`, drop the `dualhook` metadata block. **`done`.**

**Ordering is the safety guarantee:** subscribe-ours → verify → release-Dualhook.
There is never a moment where *no* app is subscribed. If step 3 or 4 fails, the
`dualhook` block is intact → set state `rolled_back`, flip `auth_provider` back,
Dualhook was never released, tenant never noticed.

New tenants during the transition keep onboarding via whichever backend the
connect button points at — flip the button to `meta_embedded` once the app is
live, and the existing `dualhook` tenants drain through the migration on their own
schedule. **No big-bang cutover ever exists.**

---

## 6. UI

- **Now:** WhatsApp "Connect" button → Dualhook onboarding redirect. Manual form
  stays behind an "Advanced: use your own Meta app" disclosure (unchanged
  fail-closed path). Gate on Dualhook being configured; fall back to manual if
  not (fix the same dead-button bug called out in `EMBEDDED-SIGNUP-PLAN.md` §6).
- **At migration:** for `dualhook` rows, surface a non-blocking "Reconnect to
  finish setup" affordance that runs step 1 above. Because the row upgrades in
  place, the card keeps its number, history, and status light throughout.
- **Later:** flip the primary button to our own Embedded Signup for *new*
  tenants; Dualhook path becomes migration-only, then retires.

---

## 7. Open questions to resolve with Dualhook before building

1. **Inbound webhook authentication — RESOLVED from Dualhook docs.** Dualhook signs
   `X-Hub-Signature-256` with *their* Meta app secret, so it is **not** verifiable
   by us. Auth for `dualhook` inbound = per-tenant **verify token** on the GET
   handshake + **payload shape / `waba_id` / `phone_number_id`** validation on POST,
   plus our own fail-closed factor (an unguessable per-team token in the
   `webhookOverrideUrl` we register, checked on every POST). Webhook Override is
   **WABA-level**, so the override URL + verify token are stable per tenant/WABA,
   never per phone number (else `waba_webhook_conflict`). Full mechanics in
   `DUALHOOK-IMPLEMENTATION.md` ("Inbound authentication" + B6). This is the one
   place `manual`'s strict fail-closed doesn't carry over — handled deliberately.

Still to confirm with Dualhook (shapes §5 only, not blocking A–B):

2. **Migration handoff.** Does Dualhook offer a way to transfer / release a WABA
   subscription to our own app that avoids the per-tenant re-authorization in §5
   step 1? If not, we design for the one-click re-auth (which is fine); if yes,
   the migration can be even quieter.

Also confirm: the exact scope of the token from `reveal-secrets` (customer WABA
vs Dualhook app), rotation cadence + which lifecycle events fire on rotation, and
per-API-key rate limits on `reveal-secrets`/`health-refresh`.

---

## 8. Build order

**Phase A — provisioning seam + DB (safe to ship alone, inert until a row exists)**
- `drizzle/channel_connections_provisioning.sql` + `lib/db/schema.ts` +
  `whatsapp_provisioning_migrations` table.
- `lib/channels/whatsapp/provisioner.ts` interface + `ManualProvisioner`
  (refactor today's behaviour behind it, no functional change).
- Worker: `PLATFORM_APP_AUTH` set, per-row inbound verifier, widened union.

**Phase B — Dualhook backend**
- `DualhookProvisioner`; `startWhatsAppDualhookOnboardingAction`; the
  lifecycle webhook endpoint (verify `X-Dualhook-Signature` HMAC-SHA256 over raw
  body) → `reveal-secrets` → Vault + row upsert; token-refresh sweep; disconnect.
- UI: Connect button → Dualhook redirect.
- **Ship.** Onboarding friction is gone from here.

**Phase C — our own Meta app (parallel track, the long pole)**
- Everything in `EMBEDDED-SIGNUP-PLAN.md` §10: business verification, App Review,
  `config_id`, worker `META_APP_SECRET`/`META_VERIFY_TOKEN`. `MetaEmbeddedProvisioner`.

**Phase D — migration**
- The §5 state machine + the "Reconnect" affordance. Migrate internal/test
  tenants first, then roll through production tenants one at a time. Retire the
  Dualhook backend once the migrations table shows all `done`.

Phases A–B are days. Phase C is weeks (App Review) and runs in parallel. Phase D
gates on C but touches no tenant until C is approved.

## 9. Non-goals

- No change to outbound send, the `/channels/whatsapp` endpoint, intake, or Vault
  layout (§1).
- No removal of the manual path — enterprise escape hatch, stays fail-closed.
- No change to IG/FB Nango onboarding.
- No routing of WhatsApp messages *through* Dualhook — Dualhook provisions and
  manages tokens; message transport stays direct Meta ↔ our worker. (Dualhook is
  explicitly not a BSP; this is what makes it swappable for our own app later.)
