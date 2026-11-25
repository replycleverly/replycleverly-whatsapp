# Chat channels — Nango Auth-only (Meta + TikTok + Threads OAuth)

Instagram (Instagram Login), Facebook Messenger (Facebook Login) and TikTok
connect through **Nango OAuth**.
Telegram connects through **Telegram Business and our shared bot** (no OAuth;
see [Telegram](#telegram)). Every other channel (WhatsApp, LINE, Twitter/X, SMS)
is unchanged — the customer still pastes tokens in the connect dialog. TikTok
differs from Meta in two ways; see [TikTok](#tiktok) below.

## The principle

**Nango only acquires and refreshes the OAuth token. It is never in the message
hot path.** The provider token is derived server-side and mirrored into the same
Supabase Vault secret (`channel_<team>_<connection>`) the chat worker already
reads. The Cloudflare worker (`workers/rc-widget-websocket`) never talks to
Nango and needs no changes.

```
Connect UI (browser, session token) ──► Nango OAuth ──► user access token
        │                                                     │
        │  start / list / finalize server actions             │  derive page token
        ▼                                                     ▼
  channel_connections row  ◄── mirror ──  Supabase Vault  ◄── worker reads (unchanged)
        ▲
        │  re-auth (override) → re-derive + re-mirror
  POST /api/nango/webhook  ◄── auth webhook ── failure → flag the row
```

## Pieces

| Concern | File |
| --- | --- |
| Nango REST client, session, `getConnection`, webhook HMAC | `lib/channels/nango.ts` |
| User-token → page-token derivation, target listing | `lib/channels/meta-oauth.ts` |
| TikTok grant → `{ accessToken, businessId }`, single target | `lib/channels/tiktok-oauth.ts` |
| Per-channel dispatch (Meta vs TikTok) | `lib/channels/oauth-targets.ts` |
| Scheduled re-mirror of short-lived tokens | `lib/channels/token-refresh.ts`, `app/api/cron/refresh-channel-tokens`, `workers/rc-channel-token-refresh` |
| Fetch → derive → write-Vault (shared by finalize + webhook) | `lib/channels/nango-mirror.ts` |
| Server actions: start / list / finalize / delete | `lib/channels/actions.ts` |
| OAuth descriptor (which channels, button labels) | `lib/channels/catalog.ts` → `CHANNEL_OAUTH` |
| Browser OAuth flow + page picker | `components/dashboard/integrations/channel-oauth-connect.tsx` |
| Token-refresh receiver | `app/api/nango/webhook/route.ts` |
| DB link columns + migration | `channel_connections.{auth_provider,nango_connection_id,nango_provider_config_key}`, `drizzle/channel_connections_nango_auth.sql` |

## Setup (one-time)

1. **Nango account/environment.** Create an environment in Nango Cloud (or point
   `NANGO_HOST` at your self-hosted instance).
2. **Meta app.** Create one Meta app with Instagram + Messenger products and
   request (App Review) the scopes for DMs **and** comments:
   - Facebook: `pages_show_list`, `pages_manage_metadata` (webhook
     subscription), `pages_messaging` (DMs), `pages_read_user_content` +
     `pages_manage_engagement` (read and reply to Page comments).
   - Instagram (**Instagram Login**, use case "Manage messaging & content on
     Instagram" → *API setup with Instagram login*): `instagram_business_basic`,
     `instagram_business_manage_messages` (DMs),
     `instagram_business_manage_comments` (comments, mentions). No Facebook
     Page needed; see [Instagram](#instagram).
3. **Nango integrations.** Add two integrations (if you name them differently,
   set `auth_config.providerConfigKey` on the channel's `integration_providers`
   row):
   - `facebook` — Nango's **Facebook** provider, the Meta **App ID** / App
     Secret and the Facebook scopes above.
   - `instagram` — Nango's **Instagram** provider, the **Instagram App ID** /
     Instagram app secret (shown under *API setup with Instagram login*, NOT the
     Meta App ID) and the Instagram scopes above.
   Each secret is the ONLY copy you enter — see
   [Platform app secrets](#platform-app-secrets-nango--vault).
4. **Nango webhook.** In the Nango environment settings set the **Webhook URL** to
   `<app-origin>/api/nango/webhook` and copy the **webhook signing key** into
   `NANGO_WEBHOOK_SECRET`. This is what keeps Vault fresh when Nango rotates a
   token.
5. **App env.** Set `NANGO_SECRET_KEY` (+ the optional vars in `.env.example`).
   It needs the `environment:integrations:read_credentials` scope so the app
   secret can be copied into Vault.
6. **Worker env.** Only `META_VERIFY_TOKEN` — the verify token you enter on the
   Meta webhook subscription, used for the one-time GET handshake. OAuth rows'
   per-delivery **signatures** are checked with the app secret from Vault
   (`channel_app_facebook` / `channel_app_instagram`), and a missing one
   **rejects** the delivery. `META_APP_SECRET` is no longer read for these rows
   (it remains for WhatsApp's `meta_embedded` rows only).
7. **Meta webhooks (app-level, one-time).** On the app's Webhooks product:
   - **Page** object → `/channels/facebook`, fields `messages`,
     `messaging_postbacks`, `feed` (Page comments).
   - **Instagram** (configured under *API setup with Instagram login* →
     webhooks) → `/channels/instagram`, fields `messages`, `comments`,
     `mentions`.
   Both use `META_VERIFY_TOKEN` for the handshake.
8. **Per-account subscription — automatic.** OAuth alone starts no webhook
   delivery. On connect, `finalizeNangoChannelConnectAction` subscribes BEFORE
   saving the row, and refuses the connect if Meta rejects it (usually a
   permission the business declined):
   - Facebook: our app on the business's Page (`POST /{page-id}/subscribed_apps`,
     fields `messages,messaging_postbacks,feed`).
   - Instagram: the account itself
     (`POST graph.instagram.com/me/subscribed_apps`, fields
     `messages,comments,mentions`).

## DMs and comments

| Channel | DMs (inbound → reply) | Comments (inbound → reply) |
| --- | --- | --- |
| Facebook | `messaging[]` → Send API `/me/messages` | `feed` (`item=comment`) → `POST /{comment-id}/comments` |
| Instagram | `messaging[]` (incl. story replies/mentions) → `POST graph.instagram.com/<IG_ID>/messages` | `comments` / `mentions` → `POST graph.instagram.com/{comment-id}/replies` |
| TikTok | Business Messaging event → `/business/message/send/` | `comment.update` → `/business/comment/reply/create/` |
| WhatsApp | (out of scope here — not a Nango channel) | — |

Comment threads use a `comment:` reply address (`comment:<comment-id>` for Meta,
`comment:<video-id>:<comment-id>` for TikTok, which needs both), threaded on
the top-level comment so follow-ups share one conversation. Our own replies come
back through the same webhooks and are dropped (Meta: author = the Page/IG
account; TikTok: only comments whose payload says `owner: false` are processed —
fail-safe, so an AI can never answer itself in public). Failed sends (non-2xx,
or TikTok's non-zero `code`) are logged as `send_reply_failed_for`.

## Which secret verifies an inbound Meta webhook

| `channel_connections.auth_provider` | Meta app that sent it | App secret used | Missing? |
| --- | --- | --- | --- |
| `manual` (all WhatsApp, hand-entered IG/FB) | the tenant's own | `credentials.appSecret` (Vault) | **reject** the delivery |
| `nango` (IG/FB OAuth) | the platform's shared app | `channel_app_<channel>.clientSecret` (Vault, from Nango) | **reject** the delivery |
| `meta_embedded` (WhatsApp, our Tech-Provider app) | ours | `env.META_APP_SECRET` | accept + warn |

The GET handshake: `META_VERIFY_TOKEN` is only accepted for channels that can be
OAuth-connected (`instagram`, `facebook`, `messenger`), never for WhatsApp, which
matches per-connection `verifyToken` values only.

## Webhook verification

`POST /api/nango/webhook` verifies the `X-Nango-Hmac-Sha256` header —
`HMAC-SHA256(NANGO_WEBHOOK_SECRET, rawBody)` hex. Nango hashes the exact bytes it
sends, so the route verifies over the **raw** request body; it never re-serializes
the JSON before hashing. Missing/invalid signature → `401` with no side effects.
Only `type: "auth"` events with a `connectionId` are acted on.

## What Nango actually sends (and what we do with it)

**Nango does not emit a webhook on a successful token refresh** — only on
connection creation, re-authorization, and refresh *failure*. So the only
subscription this integration needs is **Auth: new connection webhooks**; the
Syncs/Async-Actions toggles are dropped by the route (we run no syncs).

| Event | Route behaviour |
| --- | --- |
| `auth` / `creation` | Re-mirror. Usually matches 0 rows — finalize inserts the row after the user picks a Page/IG account — and that is fine. |
| `auth` / `override` (re-auth) | Re-mirror every row on the connection; clears any recorded auth error. |
| `auth` with `success: false` | `markNangoConnectionAuthFailed` stamps `metadata.nangoAuthError` on every row for the connection. |
| anything else | `{received: true, acted: false}` |

`metadata.nangoAuthError` (`{type, description, operation, at}`) is diagnostic
display state only — it lives in the existing jsonb column, so no migration.
It surfaces on the integrations card as a red status light plus a "Reconnect"
button, and a successful re-mirror deletes the key. It deliberately does **not**
flip `is_active`: that is the customer's own switch and the chat worker routes
on it.

Because successful refreshes are silent, **nothing re-derives a token on a
schedule.** Facebook Page tokens derived from a long-lived user token do not
expire, so this holds for Messenger. Instagram Login tokens (60 days) and
TikTok tokens (24 hours) do expire, so those channels are re-mirrored on a
schedule (`SHORT_LIVED_TOKEN_CHANNELS` in `lib/channels/token-refresh.ts`).

## Notes

- One Meta login (one Nango connection) can back several Pages / IG accounts —
  i.e. several `channel_connections` rows sharing a `nango_connection_id`. A
  refresh re-mirrors all of them; a disconnect only tears down the Nango
  connection once its **last** row is removed.
- Provider tokens never reach the browser: the client sends only the Nango
  connection id and the chosen account, and receives only masked values.

## TikTok

One platform TikTok app, many businesses: each business authorizes **our** app
through Nango's `tiktok-accounts` provider (TikTok API for Business,
`/open_api/v1.3/tt_user/oauth2/token/`). Not `tiktok-ads` — it has no refresh.

- **One grant = one account.** The token response's `open_id` is the routing key
  (`external_id`; inbound webhooks carry it as `user_openid`) and the
  `business_id` the send API takes. The picker therefore has a single entry, and
  Vault holds `{ accessToken, businessId }`. Reconnecting as a different TikTok
  user cannot re-point an existing row: derivation refuses a grant whose
  `open_id` no longer matches.
- **Tokens live 24 hours.** Nango refreshes on read but is silent on success, so
  `workers/rc-channel-token-refresh` (every 6h) drives
  `/api/cron/refresh-channel-tokens`, which re-mirrors every Nango TikTok
  connection (`SHORT_LIVED_TOKEN_CHANNELS`). A revoked grant still arrives as a
  failed-refresh auth webhook and flags the rows as usual.
- **DMs and comments** share `/channels/tiktok`, split by `event`; see
  [DMs and comments](#dms-and-comments). Comment payload fields are
  unconfirmed: a skipped comment logs `tiktok_comment_skipped_owner_flag_missing`
  with the keys that arrived — check it on the first test.
- **Webhook signature.** TikTok signs with the app's client secret. See
  [Platform app secrets](#platform-app-secrets-nango--vault) — no worker env var.

### Setup (one-time)

1. **TikTok API for Business** (business-api.tiktok.com/portal): register as a
   developer, create the app, get **Business Messaging** approved, plus the
   comment-management scopes (read + reply to comments on owned videos). Set
   the app's redirect URL to Nango's callback
   (`https://api.nango.dev/oauth/callback`) and point BOTH the messaging webhook
   and the Accounts API comment webhook (`comment.update`, portal or
   `/business/webhook/update/`) at the chat worker's `/channels/tiktok`. This is
   app-level — there is no per-business subscription step.
2. **Nango:** add a `tiktok-accounts` integration keyed `tiktok` (or change
   `auth_config.providerConfigKey` on the `tiktok` row) with the app's client key + secret and the
   messaging scopes. This is the ONLY place the secret is entered.
3. **Nango API key scope:** `NANGO_SECRET_KEY` must be allowed
   `environment:integrations:read_credentials`, or the secret can't be copied
   into Vault and every TikTok webhook is rejected.
4. **Refresh worker:** deploy **Deploy channel token refresh** (needs
   `CRON_SECRET`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` in the GitHub
   environment — the same ones the other cron workers use).
5. **Catalog:** migration `20261003000000_tiktok_nango_oauth.sql` parks the card
   at `coming_soon`. Flip `integration_providers.availability` to `available`
   for `key = 'tiktok'` once a test business account has connected and
   exchanged messages.

## Platform app secrets (Nango → Vault)

Every Nango channel runs on ONE platform app per provider, and the provider
signs inbound webhooks with that app's secret. So the number of secrets grows
with **providers**, never with connections — and none of them is a worker env
var:

```
secret entered once → Nango integration ("tiktok", …)
  │ GET /integrations/<key>?include=credentials   (on every Nango connect + each cron run)
  ▼
Vault  channel_app_<channel> = { clientSecret, webhookSecret? }
  │ decrypted in the worker's connection lookup (same SQL statement)
  ▼
routes/channel-webhook.ts — merged over the row's credentials for nango rows;
missing ⇒ the delivery is rejected (fail closed)
```

| Concern | File |
| --- | --- |
| Nango integration credentials read | `getNangoIntegrationCredentials` in `lib/channels/nango.ts` |
| Copy into Vault (write only on change) | `lib/channels/platform-app-secrets.ts` |
| Vault name | `channelAppSecretName` in `lib/integrations/vault.ts` |
| Worker read | `CONNECTION_COLUMNS` in `workers/rc-widget-websocket/utils/channel-connections.ts` |

Adding a webhook-based provider (e.g. LinkedIn) is therefore: configure it in
Nango, switch its catalog row to `nango`, and write its parser / signature check
/ sender in the worker — no GitHub secret, workflow edit or extra deploy step.
Rotating a secret is a change in Nango; the next cron run (≤ 6h) or connect
copies it over.

This covers every Nango channel — Facebook, Instagram and TikTok alike.
WhatsApp is not on it: its rows are `manual`, `dualhook` or `meta_embedded`, never
`nango`.

## Telegram

One shared bot per environment (`@ReplyCleverlyBot` in production,
`@RCStagingQatBot` on staging). A business
links it to its **own Telegram account** through Telegram Business, and the AI
replies as that account. Needs Telegram Premium; the bot can only reply in
private chats with an incoming message in the last 24 hours. Businesses without
Premium paste their **own BotFather token** instead.

| `auth_provider` | How it connects | `external_id` | Token | Webhook |
| --- | --- | --- | --- | --- |
| `telegram_business` | Deep link `t.me/<bot>?start=<code>` → `/start` → bot added under Telegram Business → Chatbots | `business_connection_id` | platform bot, Vault `channel_app_telegram` | `/channels/telegram` |
| `manual` | Token pasted in the dialog; the dashboard calls `getMe` + `setWebhook` | bot id | per row, Vault `channel_<team>_<id>` (`{ botToken, webhookSecret }`) | `/channels/telegram?bot=<id>` |

| Concern | File |
| --- | --- |
| Connect dialog (both tabs) | `components/dashboard/integrations/telegram-connect.tsx` |
| Link code, status, own-bot actions | `lib/channels/telegram/actions.ts` → `connection.ts`, `own-bot.ts` |
| Shared-bot webhook (`/start`, `business_connection`, `business_message`) | `workers/rc-widget-websocket/routes/telegram-business-webhook.ts` |
| Link / connection-row writes | `workers/rc-widget-websocket/utils/telegram-link.ts` |
| Own-bot parse + both senders | `telegram` in `workers/rc-widget-websocket/utils/channel-providers.ts` |
| Tables | `telegram_link_codes`, `telegram_business_links` (`supabase/migrations/20261005000000_telegram_business.sql`) |

- **Link codes** are 32 random bytes (base64url), stored only as SHA-256, valid
  10 minutes, used once (one conditional `UPDATE` in the worker). A new code
  voids the team's unused ones.
- **One Telegram account belongs to one business.** `/start` with another
  business's code is refused before the code is spent.
- **Either order works.** If the bot is added before `/start`, the
  `business_connection` is stored with `team_id = NULL` and the later `/start`
  creates the row.
- **Removing the bot in Telegram** deletes only the `channel_connections` row;
  conversations and messages stay. A dashboard disconnect also detaches the
  account (`team_id = NULL`) — a bot can't remove itself from someone's
  Telegram Business settings, so the dialog tells the customer to do it.
- **Owner's own messages.** Telegram also sends what the owner types in their
  own Telegram app. Those are saved as agent messages with
  `messages.is_from_native_app = true` (shown as "Sent from Telegram app" in the
  inbox), never re-sent, and they turn the AI off for that chat
  (`ai_enabled = false`, recorded as `metadata.aiPaused`). Only an open
  conversation is joined; one is never started. Our own replies carry
  `sender_business_bot` and are skipped.
- **Verification fails closed** on both paths: the shared bot against the
  platform `webhookSecret`, an own bot against its row's `webhookSecret`.

### Setup (once per environment)

1. Create the bot in @BotFather and turn on Business mode ("Secretary Mode")
   under Bot Settings. Telegram allows one webhook URL per bot, so each
   environment needs its own bot.
   Staging uses `@RCStagingQatBot`; production uses `@ReplyCleverlyBot`.
2. Apply `20261005000000_telegram_business.sql`, then deploy the chat worker.
3. Run `DATABASE_URL=<env db> node scripts/telegram/setup-platform-bot.mjs --worker-url https://<chat worker host>`
   and paste the token. It writes `channel_app_telegram`, sets the webhook and
   prints `getWebhookInfo`. Re-run to rotate the webhook secret.
4. Deploy the dashboard, then apply `20261005000100_telegram_catalog.sql`,
   which switches the card to the new dialog.

## Instagram

Instagram connects through **Instagram Login** ("Instagram API with Instagram
Login"), so any Instagram **professional** account (Business or Creator) can
connect, with or without a Facebook Page. Personal accounts can't: Meta offers
them no messaging API. The connect dialog shows the checklist from the catalog
row's `connect_spec.setupGuide` (professional account, "Allow access to
messages").

- **One login = one account.** The routing key (`external_id`) is `/me`'s
  `user_id`, the professional account id webhooks address, not `id` (which is
  app-scoped). The same account has a different id under Facebook Login, so a
  row connected the old way must be reconnected.
- **Vault** holds `{ accessToken, apiHost: "instagram", graphVersion }`;
  `apiHost` tells the worker to call `graph.instagram.com` with the Instagram
  user token instead of a Page token on `graph.facebook.com`.
- **Signatures** use the Instagram app secret, copied from the `instagram` Nango
  integration into `channel_app_instagram` like every platform secret.
- **Tokens** live 60 days; Nango refreshes them silently, so they are
  re-mirrored on schedule with TikTok's.
- **Replies** are sent as plain text (Instagram renders no Markdown), split at
  1000 characters; Messenger the same at 2000.
- **Sender names** are looked up once per new contact
  (`GET graph.instagram.com/<IGSID>?fields=name,username`); Messenger reads the
  PSID's first/last name with the Page token.
- **Media DMs** without text arrive as a line such as "[Sent a photo]" or
  "[Shared a reel]".
- **24-hour window**: Meta only accepts replies within 24 hours of the
  customer's last message.

## Threads

Connect flow only. Threads connects through **Nango OAuth** like Instagram Login:
one grant = one Threads account, the routing key is `/me`'s `id`
(`lib/channels/threads-oauth.ts`), and the token is mirrored into the usual
`channel_<team>_<connection>` Vault secret and re-mirrored by the token-refresh
cron (60-day tokens).

Setup: in the Meta app add the **Threads API** use case (scopes `threads_basic`,
`threads_manage_replies`, `threads_read_replies`), create a Nango integration keyed
`threads` with the Threads App ID / secret, and apply the
`20261006000000_threads_integration.sql` migration (staging first) so the card
appears.

Not built yet: Threads has no DMs, only public replies and mentions. There is no
webhook subscription and the chat worker has no Threads provider, so a connected
account receives and answers nothing. The Deployment step lists the card and its
"AI responding" toggle, which has no effect until that lands.

## YouTube

Connect flow only. YouTube connects through **Nango OAuth** (Nango provider
`youtube`, Google). One grant can own several channels (brand accounts), so the
picker lists every channel `channels.list?mine=true` returns and the routing key
is the channel id (`UC…`, `lib/channels/youtube-oauth.ts`). The token is mirrored
into the usual `channel_<team>_<connection>` Vault secret as
`{ accessToken, channelId }`.

Setup: in Google Cloud enable the **YouTube Data API v3**, create an OAuth client
and add the scope `https://www.googleapis.com/auth/youtube.force-ssl` (sensitive
scope, so it needs Google's verification before non-test users can connect).
Create a Nango integration keyed `youtube` (or change `auth_config.providerConfigKey` on the `youtube` row)
with offline access so Google issues a refresh token, then apply
`20261022000000_youtube_integration.sql` (staging first). It fills in the OAuth
descriptor on the existing `youtube` row and leaves it `coming_soon`.

Comments are **polled**, because YouTube has no webhook. The widget worker's
`*/10` cron (`workers/rc-widget-websocket/utils/youtube-poller.ts`) reads each
connection's newest `commentThreads.list` pages, drops our own replies by author,
and feeds new comments through the normal intake as `comment:<top-level id>`
conversations (people-only: comments are never auto-answered). The existing
inbound-event claim keyed on the comment id makes every poll idempotent, so there
is no cursor. Nothing older than the connection, or 6 hours, is ingested. Replies
go out through `comments.insert` (`utils/youtube-provider.ts`).

Token freshness: Google tokens live 1 hour, so `rc-channel-token-refresh` has a
second `*/15` cron that calls `/api/cron/refresh-channel-tokens?channel=youtube`.
A 401 in the poller means a lapsed token and heals on the next re-mirror.

Quota is **per Google Cloud project, shared by every business**: a poll costs 1
unit per page (max 5), a reply costs 50, default 10,000/day, which is roughly 60
channels polled every 10 minutes. Request a quota extension before onboarding
more; a `quotaExceeded` response stops the whole poll run and logs
`youtube_quota_exceeded`.

Still off: `supports_comments` stays false, so there is no "AI replies to
comments" toggle (comments are answered by a person today regardless), and the
card stays `coming_soon` until a test channel has connected and exchanged a
comment.
