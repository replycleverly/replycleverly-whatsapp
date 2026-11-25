# GetGabs Platform Integration — API reference

Transcribed from the partner docs GetGabs issued to ReplyCleverly
(<https://app.getgabs.com/platform-integration/docs/a3d062adb140385debd4e8c4614f4147677aa8ec>)
and the public Postman collection it links to
(<https://documenter.getpostman.com/view/40451098/2sAYJ1k2VV>), read on
2026-08-24. The docs page is a client-rendered SPA, so it is transcribed here
rather than linked — check the live page before trusting anything below that a
request contradicts.

**Base URL:** `https://app.getgabs.com`
**Our partner slug:** `ReplyCleverly` (case-sensitive; the docs list
`Wortal`, `Dreamcast`, `ShopIQ`, `Barberra`, `Zrix` as the other partners).

GetGabs is a WhatsApp Business API Meta partner. A partner platform links a
customer to a GetGabs account, then embeds GetGabs pages in an iframe — the
customer completes Meta's WABA onboarding inside that frame, on GetGabs'
Business Manager, not ours.

---

## 1. Tokens

| Token | Shape | What it identifies | Where it goes |
| --- | --- | --- | --- |
| **Partner bearer token** | 100 chars | our platform | `Authorization: Bearer …` on signup/merge calls |
| **Partner signup secret** | 30 chars | our platform | `X-Signup-Getgabs` header on signup/merge calls |
| **`platformToken`** | 64 chars | one GetGabs *user account* | request bodies as `adminauthToken` / `UserToken` / `adminAuthId` |
| **`sessionToken`** | JWT | one browser session for that user | `?token=` on the iframe URLs |

The docs are explicit: **never expose a `platformToken` in the browser.** Anyone
holding one acts as that user's admin. The user can regenerate it from GetGabs →
Settings → Developer Tools, which breaks every partner link until they re-paste.

---

## 2. Signup / link (server-to-server)

Headers required on every request in this section:

```
X-Signup-Getgabs: <30-char partner signup secret>
Authorization: Bearer <100-char partner token>
Content-Type: application/json
```

### Case 1 — user already has a GetGabs account

```
POST /services/signuptogetgabs/merge-by-token/platform/ReplyCleverly
{ "platformToken": "<the user's own 64-char token>" }
```

Response: `{ status, message, authToken, emailVerificationNeeded }`. GetGabs
emails the account owner a verification link; **`/partners/login` will not issue
a session until they click it.** If the account was already merged with this
partner and verified, the response carries `emailVerificationNeeded: false` and
`alreadyMerged: true` and login works immediately.

### Case 2 — partner creates the account

```
POST /services/signuptogetgabs/platform/ReplyCleverly
{ "actionType": "create", "name", "username", "email", "phone",
  "countrycode", "role": "admin" }
```

Response: `{ status, message: "User Registered Successfully", authToken }` where
`authToken` is the new `platformToken`.

**A genuinely new account needs NO email verification** — the docs are explicit
that the partner "can immediately call `/partners/login` to mint a session".
This is the common path, and the one to keep in mind before assuming a failed
frame load is an unclicked email.

The exception: if the email was *already* registered natively on GetGabs,
GetGabs attaches that account instead and adds `emailVerificationNeeded: true`
— same wait-for-the-email rule as Case 1. So the flag on the response, not the
endpoint you called, is what decides whether a session can be issued yet.

### Same URL, other actions

`actionType: "edit"` + `clientauthToken` updates an admin. `role: "executive"`
with `adminAuthId` (the parent admin's platformToken) and a `pageAccessability`
map (`autoreply` / `chat` / `createcampaign` / `createtemplate`, `1` = allowed)
creates a sub-user.

---

## 3. Session

```
POST /partners/login
{ "UserToken": "<platformToken>" }
```

Rate-limited to **10 requests/minute per IP**. The two sources disagree on the
response envelope, so read both:

* docs page — `{ status: true, sessionToken: "abc123…", userId: 1234 }`
* Postman — `{ access_token: "<jwt>", token_type: "bearer", expires_in: 86400 }`

`POST /partners/getSessionToken` (documented as GET-with-a-body in Postman) does
the same thing from a partner `api_key` instead of a user token.

---

## 4. Iframe embeds

Mint a `sessionToken`, then append it as `?token=`:

| Page | URL |
| --- | --- |
| WABA Onboarding | `/partners/accountSetup/onboarding?token=…` |
| Chat | `/partners/managechat/chat/index?token=…` |
| Template Designer | `/partners/template/designtemplate?token=…` |
| Automation | `/partners/automation/autoreply/index?token=…` |
| Broadcast | `/partners/broadcast/index?token=…` |
| Settings | `/partners/settings/userlist?token=…` |

The docs require the iframe's `allow` attribute to include
`clipboard-write; camera; microphone` so paste, media capture, and voice notes
work inside the embedded UI.

Sessions expire — regenerate on each iframe load. **The docs describe no
`postMessage` event**, so the parent page cannot observe what happens inside the
frame; there is no completion signal to listen for.

---

## 5. Other server APIs (not used yet)

| Purpose | Endpoint |
| --- | --- |
| List / search templates | `POST /partners/api/template/fetchAll` (`adminauthToken`, optional `searchValue`) |
| One template's full JSON | `POST /partners/api/template/fetchJson` (`adminauthToken`, `template_name`) |
| Send a templated message | `POST /whatsappbusiness/send-templated-message` |
| Send a session message | `POST /sendservicemessages/sendmessages` (`api_key` in the body) |
| Bulk broadcast | `POST /partners/api/broadcast/send` — multipart, `X-Requested-With: XMLHttpRequest`, 100 req/min per IP |
| Soft delete a user | `POST /partners/api/user/softDelete` (`adminauthToken`) |
| Restore a user | `POST /partners/api/user/restore` (`adminauthToken`) |
| Message info | `POST /whatsappbusiness/fetchmessageinfo`, `POST /whatsappbusiness/getmessgageinfobyid` |

### Send a session message (confirmed cURL)

```
POST https://app.getgabs.com/sendservicemessages/sendmessages
{ "to": "<number with country code>", "text": { "body": "…", "preview_url": true },
  "type": "text", "recipient_type": "individual",
  "messaging_product": "whatsapp", "api_key": "<production api key>" }
```

### Inbound messages

GetGabs POSTs incoming WhatsApp messages to a URL the customer configures in
their GetGabs workspace:

```
POST <your-url>
{ "profile_name", "profile_wa_id", "message_from", "message_id",
  "message_text", "message_type", "referral_source_domain",
  "referral_source_type" }
```

A richer variant adds `sub_user_assigned_id`, `message_sub_type`, `direction`
(`inbound`/`outbound`), `status`, and a Unix-seconds `timestamp`. Non-200 or a
timeout counts as a delivery failure.

**Authentication:** by source IP only. The worker accepts a delivery solely when
`CF-Connecting-IP` is in `GETGABS_WEBHOOK_IPS` (comma-separated; empty rejects
everything). No signature or Client Secret is used. The webhook URL is
`/channels/whatsapp/<teamId>/whatsapp-integration/send-message` on the chat worker
(one URL per business). The connection's Vault secret holds the account's
`apiKey`, provisioned by the admin app.

This is the surface a future two-way integration would use; it is deliberately
NOT part of the onboarding work (see `GETGABS-ONBOARDING.md`).
