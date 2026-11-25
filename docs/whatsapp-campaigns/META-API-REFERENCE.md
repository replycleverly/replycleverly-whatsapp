# WhatsApp Campaigns - Meta Cloud API reference (what we rely on)

Compiled 2026-11-24 from Meta's official documentation
(`developers.facebook.com/documentation/business-messaging/whatsapp/...` and the
older `/docs/whatsapp/...` pages that redirect there). Graph version used by the
app: `META_GRAPH_VERSION`, default `v21.0` (the version the rest of the repo
already uses). Anything marked **NOT VERIFIED** was not in the pages read and must
be confirmed once against a real WhatsApp number before relying on it.

Our code: `lib/whatsapp-campaigns/` - `meta-client.ts` (calls), `template-schema.ts`
(payload builders), `send-errors.ts` (error handling), `events.ts` (webhooks).

## 1. Templates

| Action | Call | Notes |
| --- | --- | --- |
| Create | `POST /{WABA_ID}/message_templates` `{name, language, category, components}` | Response `{id, status, category}`. Limit: 100 creations/hour per account. |
| List | `GET /{WABA_ID}/message_templates?fields=id,name,status,category,language,components,rejected_reason,quality_score&limit=100` | Paged (`paging.cursors.after`). |
| Edit | `POST /{TEMPLATE_ID}` `{components, category?}` | Components are replaced wholesale. Approved: max 10 edits / 30 days and 1 / 24h. Docs conflict on whether PAUSED is editable - Meta's reply decides; we surface it. |
| Delete | `DELETE /{WABA_ID}/message_templates?name=...&hsm_id=...` | `name` alone deletes every language. A deleted template's name can't be reused for 30 days. |

- **Name**: `^[a-z0-9_]+$`, max 512 chars. Duplicate name+language -> error 100 / subcode 2388024.
- **Category**: we offer MARKETING and UTILITY (AUTHENTICATION is not built; synced authentication templates are ignored).
- **Status**: APPROVED, PENDING, REJECTED, PAUSED, DISABLED, IN_APPEAL, LIMIT_EXCEEDED, ARCHIVED, DELETED, PENDING_DELETION.
- **rejected_reason**: ABUSIVE_CONTENT, CATEGORY_NOT_AVAILABLE, INCORRECT_CATEGORY, INVALID_FORMAT, NONE, PROMOTIONAL, SCAM, TAG_CONTENT_MISMATCH (we word these in plain English - `template-status.ts`).
- **Languages**: `en`, `en_US`, `en_GB`, `ar` (also `ar_EG`, `ar_AE`, `ar_QA`, ...). Meta does not translate - the text is supplied in that language.

### Components

| Component | Limits / shape |
| --- | --- |
| HEADER text | max 60 chars, one variable `{{1}}`, `example: {header_text: ["..."]}` |
| HEADER image/video/document | `format`, `example: {header_handle: ["<handle>"]}`. Handle comes from the Resumable Upload API (below). |
| BODY | max 1024 chars, variables `{{1}}..{{n}}`, `example: {body_text: [["v1","v2"]]}` |
| FOOTER | max 60 chars, no variables |
| BUTTONS | max 10 total. URL max 2, PHONE_NUMBER max 1, COPY_CODE max 1, QUICK_REPLY max 10. Quick replies must be grouped at the start or end (we always put them first). Label max 25 chars. 4+ buttons, or quick replies mixed with other types, can't be viewed on WhatsApp Desktop. |
| URL button | `{type:"URL", text, url, example?}` - max 2000 chars; one variable allowed, at the very end. |
| PHONE_NUMBER | `{type:"PHONE_NUMBER", text, phone_number:"15550051310"}` (digits, max 20) |
| COPY_CODE | `{type:"COPY_CODE", example:"250FF"}` (example max 20 chars) |

Resumable Upload (header samples): `POST /{APP_ID}/uploads?file_name&file_length&file_type` -> `{id:"upload:..."}`, then
`POST /upload:...` with `Authorization: OAuth <token>` and `file_offset: 0` -> `{h:"<handle>"}`.
Allowed: `image/jpeg`, `image/png`, `video/mp4`, `application/pdf`. Needs `META_APP_ID`.
**NOT VERIFIED**: the docs name a *user* access token for this call; we send the tenant's system-user token. If Meta refuses it, the upload step shows "Meta didn't accept the request" - check this first on the test number.

**NOT VERIFIED** (docs silent, so warnings only, never blockers): variable at the start/end of the body, and the variable-to-words ratio. Meta rejects these with `INVALID_FORMAT`; the user sees Meta's reason.
**NOT VERIFIED**: for a dynamic URL button, whether `example` must be the suffix only (what the docs show, what we send) or the full URL.

## 2. Sending a template

`POST /{PHONE_NUMBER_ID}/messages`

```json
{ "messaging_product": "whatsapp", "recipient_type": "individual", "to": "97455123456",
  "type": "template",
  "template": { "name": "summer_sale", "language": {"code": "en"},
    "components": [
      {"type":"body","parameters":[{"type":"text","text":"Sara"}]},
      {"type":"button","sub_type":"url","index":"0","parameters":[{"type":"text","text":"<suffix>"}]} ] } }
```

Response: `{messages:[{id:"wamid...", message_status?}]}` means *accepted*, not delivered - delivery comes by webhook.
`message_status` may be `accepted`, `held_for_quality_assessment` or `paused` for paced marketing templates.
**NOT VERIFIED** (documented format, but not in the pages read - confirm on the test number): the header media parameter
`{"type":"header","parameters":[{"type":"image","image":{"link":"https://..."}}]}`, the copy-code parameter
`{"type":"button","sub_type":"copy_code","index":"N","parameters":[{"type":"coupon_code","coupon_code":"..."}]}`,
and omitting quick-reply buttons from `components`.

## 3. Limits that shape the sender

- **Throughput**: 80 messages/second per number by default (1,000 after automatic upgrade). Exceeding it -> 130429. We send 10 at a time.
- **Pair rate**: 1 message / 6 seconds to the same customer (-> 131056).
- **Messaging limit** (unique customers per rolling 24h, business-portfolio level): 250 -> 2,000 -> 10,000 -> 100,000 -> unlimited. Read with `GET /{PHONE_NUMBER_ID}?fields=whatsapp_business_manager_messaging_limit` (`TIER_250` ...). The old `messaging_limit_tier` field is deprecated. The campaign wizard blocks a campaign that would exceed it.
- **Per-user marketing cap**: WhatsApp may withhold a marketing template from a customer who has received a lot (-> 131049: wait 24h, don't retry).
- **US numbers**: the docs state marketing templates are currently not delivered to US (+1) numbers. The audience step warns about +1 numbers.

## 4. Errors we handle (`send-errors.ts`)

Retried automatically (Meta did NOT accept the message): 1, 2, 4, 80007, 130429, 131000, 131016, 131056, 131057, 133004, HTTP 429/5xx - up to 4 attempts, 30s / 2m / 8m backoff.
Never retried, customer marked failed with a plain reason: 131026 (can't receive), 131049, 130403, 131047, 130497, 131030 (test-mode allow-list).
**131050** (customer stopped marketing) also opts the contact out.
**Pause the whole campaign** (not the customer's fault): 132000/132001/132005/132007/132012/132015/132016 (template), 131042 (payment), 131048 (spam restriction), 131031/368 (account restricted), 131063, 133010, 190 (token), 131005/10/200 (permission).
No answer from Meta (timeout, dropped connection, 2xx with no id) -> **unknown**, never retried (it may have been delivered).
Upcoming: Meta will add 131066 (marketing not delivered, quality/price) from Feb 2027; it falls into the generic "could not send" message today.

## 5. Webhooks

Callback URL: the worker's `/channels/whatsapp` (unchanged). Signature `X-Hub-Signature-256: sha256=<HMAC-SHA256(raw body, App Secret)>` is verified in the worker before anything is forwarded to `POST /api/internal/whatsapp-campaigns/event`.

- `messages` field -> `value.statuses[]`: `id` (wamid), `status` sent|delivered|read|failed|played, `timestamp` (unix s), `recipient_id`, `errors[]{code,title,message,error_data.details}`. Delivered at least once and possibly out of order: a recipient only moves forward (sent -> delivered -> read); a stale `failed` after delivery is ignored.
- `messages` field -> `value.messages[]`: customer replies. A **quick-reply button tap** arrives as `type:"button"` with `button.text` / `button.payload` and `context.id` = the original wamid. STOP is detected on text, button text and payload (English + Arabic, exact match only).
- `message_template_status_update` (entry.id = WABA id): `event` (APPROVED, REJECTED, PAUSED, DISABLED, FLAGGED, IN_APPEAL, ...), `message_template_id`, `reason`, `rejection_info.{reason,recommendation}`.
- Subscribe the app to the **messages** and **message_template_status_update** fields (WhatsApp Business Account webhooks).

## 6. Click tracking (design note)

In the docs read, Meta sends a webhook for **quick-reply** taps but we found none for **URL-button** taps. So URL clicks are counted by us: a tracked "Visit website" button points at `<app>/public/r/{{1}}`; the sender fills `{{1}}` with `<recipient token>x<button index>`; the route records the click and redirects to the destination stored on the campaign (https only, never taken from the URL). Link-preview bots and HEAD requests are not counted. The template creation docs also list a `cta_url_link_tracking_opted_out` parameter - Meta may offer its own CTA-link tracking; **not investigated**.

## 7. Template library (pre-approved templates) - read 2026-11-24

**Meta's library contains only UTILITY (and AUTHENTICATION) templates. It has NO marketing templates** - every marketing
template is reviewed by Meta after submission. The library's wording is fixed (you only fill in parameters).

- Browse: `GET /message_template_library` with optional `search`, `topic`, `usecase`, `industry`, `language`, `name`
  (the docs' own example also shows `GET /{WABA_ID}/message_templates?search=...`; they don't reconcile the two forms).
  Topics: ACCOUNT_UPDATE, CUSTOMER_FEEDBACK, ORDER_MANAGEMENT, PAYMENTS. Industries: E_COMMERCE, FINANCIAL_SERVICES.
  25 use cases (e.g. ORDER_CONFIRMATION, DELIVERY_UPDATE, PAYMENT_DUE_REMINDER) - the full list is in `lib/whatsapp-campaigns/library.ts`.
- Response fields per template: `name, language, category, topic, usecase, industry[], header?, body, body_params[], body_param_types[], buttons[]{type,text,url|phone_number}, id`.
- Create: `POST /{WABA_ID}/message_templates` `{name, category:"UTILITY", language, library_template_name, library_template_body_inputs?, library_template_button_inputs?}`.
  Buttons: "For utility templates that have button inputs, this property is not optional." URL input shape from the docs:
  `{type:"URL", url:{base_url:"https://x.com/{{1}}", url_suffix_example:"https://x.com/order_update"}}`. The docs' example response shows `status: "APPROVED"`.
- **NOT VERIFIED**: paging and the exact response envelope of the browse call, the permission it needs, the shape of button inputs other than URL,
  and whether "approved" is automatic. Our code accepts several envelopes, supports URL / phone / quick-reply buttons only, reads the created template back
  (`GET /{id}?fields=...`) and stores its real status. Check Templates > Template library > Meta's pre-approved library once on a connected number.

## 8. Languages and countries

All **111** template languages from Meta's "Supported languages" page are offered in the template wizard (codes used exactly as listed,
e.g. `ar`, `ar_QA`, `en_US`, `es_MX`, `pt_BR`, `zh_CN`, `hi`, `ur`, `ja`). The page says nothing about right-to-left languages or which regional
variant to prefer; the preview and editor flip to right-to-left automatically when the text is Arabic/Hebrew/Persian/Urdu script.
Contact import accepts numbers for 176 countries/regions via "Numbers without a country code are from ...".
Meta prices marketing messages per recipient country (see Meta's pricing page) - the campaign wizard reminds the sender that Meta bills their WhatsApp account.
