# WhatsApp Embedded Signup — implementation plan

**Goal:** a business owner connects WhatsApp by clicking one button and following
Meta's own screens. No Meta app, no system user, no access token, no phone number
ID, no App Secret, no verify token, no webhook configuration. Nothing technical
reaches the customer.

Status: **Phases 1–3 built (2026-10-21)** — `meta-embedded.ts`, `meta-embedded-actions.ts`, `whatsapp-embedded-connect.tsx`, dialog branch, worker handshake + fail-closed signature check. Needs `META_APP_ID`, `META_APP_SECRET`, `META_EMBEDDED_SIGNUP_CONFIG_ID` on the dashboard host and `META_APP_SECRET`/`META_VERIFY_TOKEN` on the worker. Phase 4 (lifecycle webhooks) not started. Written 2026-07-26.

---

## 1. What the customer does (the whole flow)

1. Integrations → WhatsApp → **Connect WhatsApp**.
2. A Meta-hosted popup opens: log in with Facebook → select or create a Business
   → select or create a WhatsApp Business Account → add a phone number → enter
   the SMS/voice code.
3. Popup closes. Our dashboard shows "WhatsApp connected — +974 …".
4. One follow-up nudge in the UI: *add a payment method to your WhatsApp Business
   account* (Meta requires this of the customer; messaging is billed to them).

Everything else happens server-side in step 3, invisibly.

## 2. What we do behind step 3

| # | Call | Purpose |
|---|---|---|
| 1 | `GET /oauth/access_token` with app id + app secret + `code` | exchange the ES code for the customer's **business integration system user access token** |
| 2 | `GET /{waba-id}/phone_numbers` | read the phone number(s) + their ids — the customer never types one |
| 3 | `POST /{waba-id}/subscribed_apps` | subscribe **our** app to **their** WABA's webhooks |
| 4 | `POST /{phone-number-id}/register` (`messaging_product: whatsapp`, 6-digit `pin`) | register the number so it can send |
| 5 | write token to Vault, insert `channel_connections` row | same storage as every other channel |

All server-to-server. The browser only ever sees the ES `code` and, afterwards,
a masked summary.

Token note: the business integration system user access token is long-lived and
does **not** need refreshing. This is why Nango has no role here — there is no
refresh problem to outsource, and ES is not plain OAuth (JS SDK → code → exchange
→ `subscribed_apps`), so Nango cannot drive it. See `README.md` in this folder
for the IG/FB Nango split, which stays as it is.

## 3. The security model inverts (and gets simpler)

Today every WhatsApp connection is the **tenant's own** Meta app, so its webhook
secrets are per-connection Vault credentials and the worker fails closed without
them (`routes/channel-webhook.ts`). Under Embedded Signup the customer's WABA is
subscribed to **our** app, so:

- All customers' webhooks arrive at one callback URL — the worker's
  `/channels/whatsapp` — signed with **our** `META_APP_SECRET`.
- The `hub.verify_token` handshake uses **our** `META_VERIFY_TOKEN`, set once.
- `appSecret` / `verifyToken` disappear from the connect dialog for these rows.
- Routing is unchanged: `phone_number_id` → `channel_connections.external_id` →
  team. The unique index `uq_channel_connections_channel_external` already
  enforces one team per number.

This is exactly the `auth_provider` split already implemented — Embedded Signup
rows simply join the platform-app side of it. **Nothing built for the manual path
is wasted:** it stays for enterprises that insist on their own Meta app, and it
keeps failing closed.

## 4. Prerequisites (Meta side — start now, this is the long pole)

Tech Provider status is not a thing a vendor can lend us: it attaches to OUR Meta
app and OUR verified business portfolio. Meta's own steps:

**Prerequisites:** a Meta app with the WhatsApp use case, and a connected
business portfolio.

1. **Business verification** — name, address, phone, email, website; confirm the
   connection through Meta's contact method; upload documents if the business
   isn't found. *Independent of any code — start this today.*
2. **App configuration** — icon, privacy policy URL, category.
3. **App Review** for Advanced access to:
   - `whatsapp_business_messaging` — send on clients' behalf
   - `whatsapp_business_management` — access client WABAs

   Review needs **evidence of a working integration**: a screencast (or API /
   WhatsApp Manager alternatives) showing a message created and delivered in the
   WhatsApp client, and a **message template being created**.

   Sequencing consequence: App Review cannot be "started now" the way business
   verification can. Build Phases 1–3 in dev mode against our own test WABA
   first, record the demo, then submit. Verification runs in parallel.

   Scope consequence: template creation must be demonstrable. If we have no
   WhatsApp template management surface, that becomes review-blocking scope —
   decide early whether to build a minimal one or demo via WhatsApp Manager.
4. A **Facebook Login for Business** configuration → gives the `config_id` the
   ES popup needs.
5. App settings: allowed domains for the dashboard origin (prod + dev).
6. Worker env: `META_APP_SECRET`, `META_VERIFY_TOKEN` (both currently unset), and
   the Meta app's WhatsApp webhook pointed at the worker's `/channels/whatsapp`.

**Build against Embedded Signup v4.** v2 is deprecated **2026-10-15**.

### 4b. The alternative: onboard through a BSP instead

If we don't want Tech Provider status, the only other way to keep onboarding
frictionless is to sit behind an existing Business Solution Provider (360dialog,
Twilio, Infobip, Gupshup…). They already hold the Meta partner status and expose
their own embedded signup; we integrate their API instead of Meta's.

- **Buys:** no business verification, no App Review, no partner status, faster to
  market. 360dialog is the closest fit (infrastructure-only, white-label).
- **Costs:** per-message markup or per-number fees forever; the message hot path
  runs through a third party — the same objection that rules out Nango for
  WhatsApp, but larger, since it becomes the whole transport in both directions;
  their outage is our outage; the customer's WABA is bound to that BSP, so
  leaving later means a WABA migration per customer; and most BSPs sell their own
  inbox product, i.e. we would depend on a competitor.

Recommendation: **Tech Provider.** The BSP route trades a one-time verification
for a permanent margin cut and a permanent dependency, and it re-introduces the
middleman we deliberately kept out of the message path.

## 5. Data model

Migration `drizzle/channel_connections_meta_embedded.sql` (applied by hand, like
every other file in `drizzle/` — there is no journal):

- Extend the CHECK on `channel_connections.auth_provider` from
  `('manual','nango')` to `('manual','nango','meta_embedded')`.
- Add `meta_waba_id text` + a non-unique index (one WABA can back several phone
  numbers = several rows, mirroring the Nango one-login-many-pages case).
- No new secret columns. Vault (`channel_<team>_<connection>`) holds
  `{ accessToken, phoneNumberId, twoStepPin, graphVersion? }`. The row keeps only
  the masked map, as today.
- `external_id` = `phone_number_id`, unchanged — so the worker's existing lookup
  and the send path (`utils/channel-providers.ts`, WhatsApp branch, which already
  falls back to `connection.externalId` for the phone number id) need no change.

Also update `lib/db/schema.ts` (the `authProvider` comment) and keep it in step
with the DB; schema.ts outrunning the DB has bitten this project before.

## 6. Work breakdown

### Phase 1 — plumbing (small, do first, safe to ship alone)

- `drizzle/channel_connections_meta_embedded.sql` + `lib/db/schema.ts`.
- Worker: treat `meta_embedded` as a platform-app row.
  - `routes/channel-webhook.ts`: replace `authProvider === 'nango'` with a
    `PLATFORM_APP_AUTH` set containing `nango` + `meta_embedded`.
  - Add `whatsapp` to `PLATFORM_APP_PROVIDERS` so the GET handshake accepts
    `META_VERIFY_TOKEN` **in addition to** any per-connection `verifyToken`.
    Mixed mode is fine: the POST path decides per row, so a tenant-owned app and
    an ES-onboarded customer can coexist on the same channel.
  - `lib/types/channel.types.ts`: widen the `authProvider` union.
- Ship this before the UI exists; it is inert until an ES row appears.

### Phase 2 — server actions (`lib/channels/meta-embedded.ts` + `actions.ts`)

Mirror the existing Nango action trio so the shapes stay familiar:

- `startWhatsAppEmbeddedSignupAction(teamId)` — guard via `teamGuard`, return the
  `config_id` and app id for the popup. Fails cleanly when unconfigured, the way
  `isNangoConfigured()` does today.
- `finalizeWhatsAppEmbeddedSignupAction(teamId, { code, wabaId, phoneNumberId, displayName })`
  — runs the five calls in §2, then upserts the row and Vault secret. Reuse the
  `finalize` upsert pattern at `actions.ts:396-441`: match on
  `(teamId, channel, externalId)` and **upgrade in place** if the number was
  connected before, so a manual → ES migration is seamless.
  - Generate the 6-digit `pin` ourselves, store it in Vault (needed to
    re-register the number later).
  - Skip the `spec.fields` required-loop entirely, exactly as the Nango finalize
    does — the credentials are derived, not typed.
- `lib/channels/meta-embedded.ts` — the Graph calls, `server-only`, never
  exposing the token to the browser. Reuse `metaGraphVersion()` from
  `meta-oauth.ts`.
- Errors that matter to surface verbatim: number already registered to another
  WABA, missing permission, payment method absent.

### Phase 3 — UI (`components/dashboard/integrations/whatsapp-embedded-connect.tsx`)

- Load the Facebook JS SDK, render **Connect WhatsApp**, call:
  ```js
  FB.login(cb, {
    config_id: '<CONFIGURATION_ID>',
    response_type: 'code',
    override_default_response_type: true,
    extras: { setup: {} },
  })
  ```
- Listen for the `message` event carrying `waba_id` and `phone_number_id`; hold
  them, take the `code` from the `FB.login` callback, then call finalize with all
  three. Both halves are required — the event alone has no code, the callback
  alone has no ids.
- Phases `idle → connecting → finalizing → done`, matching
  `channel-oauth-connect.tsx` so the two Meta flows feel identical.
- Wire it in `channel-connect-dialog.tsx`: the dialog currently branches on
  `getChannelOAuthSpec(spec.key)` (`:82`, `:128`). Add a parallel
  `getChannelEmbeddedSpec(spec.key)` branch for whatsapp, and **gate it on
  configuration** — if ES isn't configured, fall through to today's manual form
  rather than showing a dead button. (The IG/FB branch has this bug today: it is
  OAuth-only even though Nango is unconfigured, which is why the two legacy IG/FB
  rows can't be repaired. Fix both while here.)
- Post-connect card state: phone number, quality rating, and a "Add a payment
  method" call to action while Meta reports the WABA unpaid.

### Phase 4 — lifecycle

- Subscribe to the `account_update` webhook field and handle: number deleted,
  WABA banned/disabled, quality-rating drop, PIN reset. Surface as the same red
  status light + reconnect affordance the Nango rows use
  (`metadata.nangoAuthError` sets the precedent — use a neutral key like
  `metadata.channelAuthError` and migrate the Nango one onto it, or add a sibling
  key; don't overload the Nango-specific name).
- Disconnect: `DELETE /{waba-id}/subscribed_apps` before deleting the row and
  Vault secret, so we stop receiving webhooks for a customer who left.
- Deliberately do **not** flip `is_active` on failure — same reasoning as
  `nango-mirror.ts:135`.

### Phase 5 — cleanup and rollout

- Delete the three junk rows (`whatsapp/1152567017949404`, `instagram/18999`,
  `facebook/7090…`) — all test data with fabricated ids.
- Keep the manual WhatsApp path behind an "Advanced: use your own Meta app"
  disclosure. It stays fail-closed and required-fields.
- Update `lib/channels/README.md` with a third row in the verification table.

## 7. Testing

- ES cannot be exercised end-to-end without Tech Provider + App Review, so
  Phases 1–2 land behind a config flag and are tested with a hand-made ES row
  (`auth_provider = 'meta_embedded'`, a real token) to prove the worker verifies
  against `META_APP_SECRET` and routes by `phone_number_id`.
- Inbound testing needs the Cloudflare tunnel back up — Meta must reach the
  worker. Nothing in this plan removes that dev dependency.
- Meta test numbers cover send/receive before a real number is registered.
- Dashboard-side checks as usual: `npx tsc --noEmit`, `npx eslint`, and the
  `run-app-me` driver on :3001 for the dialog.

## 8. Risks / open decisions

1. **App Review is the schedule.** Everything else is a few days of work; review
   is weeks. Start it before any code.
2. **Multi-number WABAs.** If a customer's WABA has several numbers, do we create
   a row per number automatically or make them pick? Recommend: auto-create all,
   let them deactivate the ones they don't want.
3. **Webhook overrides.** `override_callback_uri` on `subscribed_apps` allows a
   per-WABA callback. Not needed now; note it as the escape hatch for an
   enterprise that wants isolated delivery.
4. **Tech Provider status is required — but it is the light option.** It is not
   the same as Solution Partner (BSP): no Meta Business Partner approval, no
   partnership contract, no credit line, no reselling. Meta bills the business
   customer directly for messaging; we never front message costs. Requirements
   are one-time: business verification + App Review for Advanced access.
   Real exposure: the customer's WABA carries its own template quality and
   messaging limits, while OUR app carries platform-policy enforcement — abuse
   at scale by customers onboarded through our app can restrict the app itself.
   Mitigate with opt-in capture at onboarding and template review before send.
   We are also the first-line support surface for a Meta product.
5. **v2 → v4 deadline** of 2026-10-15 — most ES tutorials and AI answers online
   still describe **v2**, recognisable by `extras: { sessionInfoVersion: 2 }` and
   a pinned old Graph version like `v20.0`. v4 uses `extras: { setup: {} }` and
   no `sessionInfoVersion`. Copying a v2 snippet means rebuilding within months;
   check this specific line in any sample before using it.

## 9. What of this applies to Instagram / Messenger

Embedded Signup is WhatsApp-only and IG/FB do not need an equivalent: ES exists
to *provision* a WABA and register a phone number, and a Page/IG account already
exists. Their frictionless flow is plain Facebook Login for Business — click, log
in, pick a Page — which is the Nango path already built. No onboarding work
needed there beyond provisioning Nango.

One step does carry over, and it is **missing today**:

- **Subscribe our app to the customer's Page.** OAuth alone does not start
  webhook delivery. `subscribed_apps` appears nowhere in the codebase, so once
  Nango is live an IG/FB connection will look healthy and receive **nothing**.
  `finalizeNangoChannelConnectAction` derives the page token, writes Vault, and
  stops. Add `POST /{page-id}/subscribed_apps` (messaging fields) to finalize and
  `DELETE` on disconnect, exactly as §2/§6 do for the WABA. Confirm the subscribe
  target for the Instagram side against current docs first — Meta has two IG
  messaging flavors; our `/me/accounts` + `instagram_business_account.id`
  derivation implies the Facebook-Login-linked-Page model.
- **App Review**: submit IG/FB (`pages_messaging`, `instagram_manage_messages`,
  `pages_manage_metadata`) in the SAME batch as the WhatsApp permissions. Two
  separate review cycles is weeks wasted.

What does not carry over: token refresh. Page tokens derived from a long-lived
user token need Nango because the user token expires; the WhatsApp business
integration system user token does not.

## 10. Runbook — direct Tech Provider on Meta Cloud API

No BSP, no Nango. Ordered by dependency; the two tracks (Meta paperwork, our
code) run in parallel. "Owner" is who has to do it — portal work can't be
delegated to an agent.

**Already built, do not redo:** the worker's `/channels/whatsapp` endpoint
already implements all three things Meta requires of a webhook endpoint — the
GET `hub.verify_token` / `hub.challenge` handshake, an always-200 POST ACK, and
`X-Hub-Signature-256` HMAC validation (`routes/channel-webhook.ts`,
`utils/meta-signature.ts`). It needs a public URL and the two env secrets,
nothing more.

| # | Stage | Owner | Done when |
|---|---|---|---|
| 0 | Create/confirm the **business portfolio** (Meta Business account) with real business name, address, phone, email, website | Rafi | Portfolio exists and details match public records |
| 1 | Create the Meta app with the use case **"Connect with customers through WhatsApp"**, connect it to that portfolio | Rafi | App exists, WhatsApp product attached |
| 2 | **Start business verification immediately** — it is the long pole and blocks nothing else | Rafi | Submitted; documents uploaded if the business isn't auto-found |
| 3 | **API Setup** → free **test phone number** + temporary token | Rafi | Test number visible in the dashboard |
| 4 | Bring the Cloudflare tunnel (or a stable public URL) back up for the worker | Rafi | Worker reachable from the internet |
| 5 | **App Dashboard → WhatsApp → Configuration**: Callback URL = `<worker>/channels/whatsapp`, Verify token = the value we will set as `META_VERIFY_TOKEN`; subscribe the **`messages`** field | Rafi | Handshake returns the challenge; field subscribed |
| 6 | Set worker secrets `META_APP_SECRET` (App Dashboard → Settings → Basic) and `META_VERIFY_TOKEN` via `wrangler secret put` | Rafi | Secrets present in the worker env |
| 7 | **Inbound smoke test** from the test number — before any ES code exists | Rafi + me | A real WhatsApp message reaches a conversation in the dashboard |
| 8 | Create a **Facebook Login for Business** configuration → yields the `config_id` the ES popup needs | Rafi | `config_id` in hand |
| 9 | Build Phases 1–3 (§6): DB + worker scoping, server actions, ES popup component | me | ES flow runs end to end in **dev mode** (works for app admins/testers) |
| 10 | Onboard a second **test business** through our own ES flow | Rafi + me | A `meta_embedded` row appears, verified by `META_APP_SECRET`, messages route |
| 11 | App config: icon, privacy policy URL, category | Rafi | App Review prerequisites satisfied |
| 12 | Record **review evidence**: message created and delivered in the WhatsApp client, plus a message template being created (product UI or WhatsApp Manager) | Rafi | Screencast ready |
| 13 | Submit **App Review** for Advanced access to `whatsapp_business_messaging` + `whatsapp_business_management` | Rafi | Submitted |
| 14 | Go live: app in Live mode, production callback URL (not the dev tunnel), ES button enabled for customers | both | First real customer onboards in one click |
| 15 | Post-launch: payment-method nudge, `account_update` handling, decide on the template surface (Phase 4) | both | Lifecycle states visible in the UI |

Stages 3–7 are worth doing **this week** regardless of the ES timeline: they
prove the whole inbound path against a real Meta app with a real number, using
code that already exists. Everything after that is additive.

## 11. App Review playbook

Review is a content exercise, not an engineering one. What reviewers check:

**App settings (checked before the videos — missing any is an instant reject):**
app icon (1024×1024, no Meta branding), a **live** privacy policy URL that
explicitly covers WhatsApp / business-messaging data handling, terms of service
URL, app category, business domain in app domains, and a landing page that
plainly states what the platform does.

**Two videos**, each under ~2 minutes, unedited, narrated:

1. A message created and **received on a real WhatsApp number** — film the phone
   so the arriving message is unmistakable.
2. A message template being created, and appearing in the list afterwards.

**Shortcut worth taking:** neither video requires our ES UI to exist. Video 1 can
be the API Setup cURL from the App Dashboard (terminal + phone on screen); video
2 can be WhatsApp Manager (business.facebook.com → WhatsApp Manager → Message
Templates). This decouples review from Phases 1–3 entirely — it can run in
parallel with the build instead of after it, and it removes the "do we need a
template UI?" blocker noted in §4.

**Never film localhost.** Use a deployed staging domain, or the cURL route.

**Permission justifications** must name the multi-tenant model explicitly:

- `whatsapp_business_messaging` — sending AI-generated replies to end customers
  **on behalf of our business clients**, through *their* WABAs, via Cloud API.
- `whatsapp_business_management` — subscribing webhooks, registering phone
  numbers, and managing templates on client WABAs as part of onboarding.

Vague ("to use WhatsApp") gets rejected. The justification must match what the
videos show.

**Common rejections:** privacy policy silent on WhatsApp data; localhost in
video; receiving phone not clearly visible; justification not matching the video;
landing page doesn't explain the product. Expect ~5–7 business days and budget
for one resubmission — most rejections are fixable in a single round.

### Pricing (affects positioning, verify before publishing any number)

Conversation-based billing is **gone**. Since 2024-11-01 service conversations
are **free and unlimited**, and since 2025-07-01 billing is **per message** for
marketing / utility / authentication templates only. Non-template messages inside
the 24-hour customer service window are free; a Click-to-WhatsApp entry opens a
72-hour free window.

This is materially better for us than the old "1,000 free conversations" line:
ReplyCleverly's core loop — customer messages first, AI replies within the
service window — sits entirely in the **free** tier. Customers pay Meta only when
they initiate with templates. Going direct also avoids BSP per-message markup,
which runs roughly $0.003–$0.010 on top of Meta's rate.

## 12. Non-goals

- Routing WhatsApp through Nango (adds a hop to the message hot path,
  re-centralizes verification on one shared secret, and solves no refresh problem
  — see the Nango section in `README.md`).
- Changing how IG/FB connect. That stays Nango OAuth.
- Removing the manual path. It is the enterprise escape hatch and the reason the
  `auth_provider` split exists.
