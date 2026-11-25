# WhatsApp onboarding via GetGabs (embedded)

GetGabs is a WhatsApp Business API Meta partner. A business links its GetGabs
account to ReplyCleverly server-to-server, then completes Meta's WABA signup
**inside an iframe we embed** — Settings → Integrations → WhatsApp.

`GETGABS-API-REFERENCE.md` is the transcription of the partner docs this was
built from. Read it before changing a request shape.

## The principle

**GetGabs holds the WABA.** That is the one fact that shapes everything here,
and the thing that makes this different from every other channel in
`lib/channels`:

| | Nango (IG/FB) | Dualhook (WhatsApp, prior) | **GetGabs (WhatsApp)** |
| --- | --- | --- | --- |
| What we get back | a provider token | the tenant's Cloud API token | a `platformToken` for a GetGabs *account* |
| `channel_connections` row | yes | yes | **no** |
| Vault secret the chat worker reads | yes | yes | **no** |
| Where messages flow | Meta ↔ our worker | Meta ↔ our worker | Meta ↔ **GetGabs** |

So nothing in `workers/rc-widget-websocket` changes, and nothing should: there
is no token for it to send with and no webhook addressed to it. Inbound
WhatsApp messages do not reach ReplyCleverly conversations on this path — see
*Not built* below.

## The flow

```
Connect dialog (browser)
   │  create-account form  ─or─  paste an existing platformToken
   ▼
server action (lib/channels/getgabs/actions.ts)
   │  partner-authenticated POST  (X-Signup-Getgabs + Bearer)
   ▼
GetGabs  ──emails the owner a verification link──►  customer
   │  authToken (the 64-char platformToken)
   ▼
Vault  getgabs_<team_id>          +  getgabs_accounts row (last4 only)
   ▲
   │  read server-side, once per frame load
   ▼
GET /api/integrations/getgabs/frame?team=…&page=onboarding
   │  POST /partners/login → sessionToken
   ▼
302 → https://app.getgabs.com/partners/accountSetup/onboarding?token=…
```

## Pieces

| Concern | File |
| --- | --- |
| Env, guards, partner slug, embeddable-page allow-list | `lib/channels/getgabs/config.ts` |
| REST client (signup, merge, login) | `lib/channels/getgabs/client.ts` |
| DB row + Vault token, status transitions | `lib/channels/getgabs/account.ts` |
| Server actions: link / create / state / disconnect | `lib/channels/getgabs/actions.ts` |
| Iframe `src` — mints a session, redirects | `app/api/integrations/getgabs/frame/route.ts` |
| Client-safe iframe `allow` attributes | `lib/channels/getgabs/frame-attrs.ts` |
| Connect panel + embedded frame | `components/dashboard/integrations/whatsapp-getgabs-connect.tsx` |
| Dialog dispatch on `auth_mode = 'getgabs'` | `components/dashboard/integrations/channel-connect-dialog.tsx` |
| Table + auth-mode widening | `supabase/migrations/20260824000000_getgabs_whatsapp_onboarding.sql` |

## Two things that are easy to get wrong

**The `platformToken` is admin-equivalent.** Anyone holding one can send
broadcasts, read templates, and delete users on that GetGabs account. It lives
in Vault (`getgabs_<team_id>`) and is read in exactly two places, both
server-side. It must never be a server-action return value, a prop, or a log
line — `getgabs_accounts` deliberately stores only `token_last4`.

**The session token rides a redirect, not a prop.** The frame's `src` is our
own route. It authenticates the viewer, mints a session, and 302s. Building the
GetGabs URL in a server action and handing it to the client would put a live
credential in the React payload and the client bundle for no gain.

## Setup (one-time)

1. GetGabs provisions the partner integration and issues two secrets: the
   30-char signup secret (`X-Signup-Getgabs`) and the 100-char bearer token.
2. Set `GETGABS_KEY` (the 30-char signup secret — its first 6 chars are our
   `x_signup_prefix`, `t8TMHO`) + `GETGABS_TOKEN` (the 100-char bearer) in the
   app env.
   Confirm the partner slug — `ReplyCleverly` is the default; override with
   `GETGABS_PARTNER_SLUG` if GetGabs registered a different spelling. It is
   case-sensitive and a mismatch 404s.
3. Offer it by setting the WhatsApp row's `integration_providers.auth_mode` to
   `getgabs`. With either secret missing the setup actions report it is
   unavailable.
4. Apply the migration to staging first (manual dispatch), then production.

## Known limitations

**The customer must click a verification email.** GetGabs will not issue a
session until they do, so the iframe cannot load between linking and
verification. The panel says so; there is no way to skip it.

**The embedded page tells us nothing.** GetGabs documents no `postMessage`
contract, so the parent cannot observe progress or completion inside the frame.
Hence the manual *Reload* button and the absence of any "onboarding complete"
state driven off the iframe. If GetGabs adds a completion event, that is the
first thing to wire up.

**Sessions are minted per frame load** and `/partners/login` is rate-limited to
10 requests/minute per IP — a server IP here, shared across tenants. The panel
mounts the frame once per open; do not put it behind anything that remounts on
render.

**Disconnect is local.** It drops our row and Vault secret. The GetGabs account
stays — it is the customer's, and GetGabs' `softDelete` would deactivate it for
every partner portal linked to it, not just us.

## Not built (deliberately)

The Postman collection documents an inbound webhook (GetGabs POSTs
`profile_name` / `message_from` / `message_text` / … to a URL configured in the
customer's GetGabs workspace) and outbound send endpoints
(`/sendservicemessages/sendmessages`, `/whatsappbusiness/send-templated-message`).
Wiring those would put WhatsApp conversations into the ReplyCleverly inbox and
let the AI answer them.

That is a separate piece of work, not a finishing touch on this one: it needs a
receiver endpoint, a per-team shared secret (**GetGabs documents no signature
header**), contact/conversation mapping, and a send path in the chat worker.
Nothing here blocks it.
