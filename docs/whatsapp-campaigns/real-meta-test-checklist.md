# Real WhatsApp test checklist

One careful test on **your own WhatsApp number** for everything that has only been tried against the
pretend Meta so far: forms (Flows), Catalog, Multi-product, and the full campaign report.

Allow about 90 minutes, plus waiting for Meta to approve templates (minutes to a few hours; start the
three templates first and do the rest while you wait).

## What this test proves, and what it can't

| Already proven locally (pretend Meta) | Only a real test can prove |
|---|---|
| The screens, the saving, the sending queue, the report, the CSV | That Meta **accepts** the form, the three templates and the send payloads |
| Answers and carts are stored and shown once, per customer | That Meta's real webhook messages have the shape the code expects |
| Product choices and limits | That your token is **allowed** to read the catalog and manage Flows |

Each step below says what to do, what you should see, and what to send me if it goes wrong.

---

## 0. Before you start

**Money and safety**
- Marketing messages are billed by Meta to your WhatsApp Business account. A handful of test messages cost very little.
- Send only to **your own number** (and one or two colleagues who agreed). Don't use a customer list.
- Meta currently does **not deliver marketing templates to US (+1) numbers**. Use a Qatar/GCC/Europe number for the test phone.

**Switch off the pretend Meta**
1. Stop the pretend Meta (the `node fake-meta.mjs` process).
2. In `.env.local`, comment out the line `META_GRAPH_BASE_URL=…` (put `#` in front). Keep `META_APP_ID` as the real app id.
3. Restart the dashboard on port 3001.

**Connect your real number to the local test business**
Run this once from the project folder and enter your own values when asked (the token is typed hidden and never printed; it only ever writes to the **local** database):

```bash
node scripts/whatsapp-campaigns-integration/connect-whatsapp-local.mjs
```
It asks for your WhatsApp Business Account ID, phone-number ID and access token. To undo later, run it with `--remove`.

**Token permissions** (the number's system-user token)
- `whatsapp_business_management` (templates and Flows) and `whatsapp_business_messaging` (sending): required.
- Catalog reading may need `business_management` / `catalog_management`. Not confirmed. Step 4 tells you what happens without it.

**Database**
All five WhatsApp migrations must be applied (the local database already has them):
`20261124…`, `20261125…`, `20261126…`, `20261127000000_whatsapp_flows.sql`, `20261128000000_whatsapp_recipient_events.sql`.

**Delivery, read, replies, form answers and carts come back through the webhook**
Meta → Cloudflare worker → the dashboard's `/api/internal/whatsapp-campaigns/event`. The worker already passes each
customer message through whole (so form answers and carts arrive untouched). On your laptop the worker can't reach
`localhost`, so pick one:

- **A. Tunnel (best for this test):** run a tunnel (e.g. `cloudflared tunnel --url http://localhost:3001`) and point the worker's dashboard
  URL at it for the duration of the test. Then every step below works live.
- **B. Without webhooks:** you can still test building, publishing, template approval and **sending**, and read the message on your phone.
  Delivered/read ticks, replies, form answers and carts will **not** appear in the report. Steps marked 🔔 need the webhook.

Also needed for **click counting on links** (step 6): `WA_LINK_BASE_URL` / `NEXT_PUBLIC_APP_URL` must be a public https address
(the tunnel address works). Without it, tracked-link buttons can't be created.

---

## 1. Plain check (5 minutes)

1. **WhatsApp Campaigns → Templates → Refresh status.** Your real templates should appear with their real status.
2. Create a simple Custom message template, submit it, and send it as a campaign to your own number once.

Expect: it arrives; 🔔 the report shows Delivered and Read once you open it.
If not: the connection or token is the problem, not the new features. Fix that first (the page shows Meta's reason in plain English).

---

## 2. Start the three templates early (so approval runs while you do the rest)

### 2a. Build and publish a form
1. **Templates → Forms (Flows) → New form.** Name it *Test sign-up*. Keep Full name, Email, Phone; add one **Dropdown** ("Class": Yoga, Pilates) and one **Choose several** ("Days": Mon, Tue).
2. **Save draft.**
   - Expect: "Draft saved." and the button **Try the saved form (Meta preview)**.
   - Check: in Meta's WhatsApp Manager → Account tools → Flows, a draft called *Test sign-up* exists.
   - If a **red/amber "Meta found a problem"** box appears, it quotes Meta's own error. Send me the text. (My length limits are guesses; Meta's validator is the authority.)
   - If you see "isn't allowed to manage Flows": the token lacks permission (see Step 0).
3. **Try the saved form.** The Meta preview opens. Fill it in the preview to check it looks right.
4. **Publish.** Expect status **Published**.

### 2b. Flows template
1. **Templates → New template → Flows.** Name `test_signup_form`. Pick *Test sign-up* in the **Form** list (it should be listed).
2. Write a body (30+ characters), **Submit for approval.** Expect status **Pending**, later **Approved**.
   - If **Rejected**: the reason is shown. Common causes are the body wording or a form Meta dislikes. Send me the reason.

### 2c. Catalog template
Needs a product catalog in Meta Commerce Manager, connected to your WhatsApp number, with "show catalog" switched on for that number.
1. **New template → Catalog.** Name `test_catalog`, body 30+ characters. Submit.
2. Expect **Pending → Approved**. If Meta says a catalog is missing, connect one first, then resubmit.

### 2d. Multi-product template
1. **New template → Multi-product.** Name `test_items`. **Header text is required** (e.g. *Today's menu*). Body 30+ characters. Submit.
2. Expect **Pending → Approved**. If Meta rejects it for the header, tell me exactly what it says.

---

## 3. Form campaign (after 2b is Approved)

1. **Campaigns → New campaign.** Choose `test_signup_form`, audience = your test contact, **Send now**.
2. On your phone: the message arrives with an **Open form** button. Tap it.
   - Expect: **your real form opens** with the four questions. Fill it in and send.
3. 🔔 Open the campaign's **View report** within a minute:
   - **Form answers (1)** card, the **Form answers** table (columns = your questions), and **Filled in the form** on the customer row.
   - Dropdown and checkbox answers should read as the option **text** (Pilates, Mon, Tue), not codes.
4. **Download answers** should give a CSV with the same row.

If the answers don't show: this is the most likely place for a surprise. Please send me **one** of:
- the worker log line `webhook_received` for that message (it contains the raw body), or
- the row from the database: `select answers from wa_flow_responses order by received_at desc limit 1;`

That tells me exactly how Meta names the fields so I can fix the reader in minutes.

---

## 4. Catalog campaign (after 2c is Approved)

1. **New campaign → test_catalog.** On **Message details** the **Thumbnail product** list should load your real products with pictures and prices.
   - If you see "Couldn't read the products from Meta…" the token can't read the catalog. Type a **product ID** (the *retailer ID* from Commerce Manager) instead. That path must still send.
2. **Send now.** On your phone: the message shows a product thumbnail and a **View catalog** button.
   - Expect Meta to accept it. If it refuses, the campaign report shows Meta's reason. Send it to me.
3. Open the catalog, add 2 items to the cart and send the cart.
4. 🔔 The report's customer row should show **Sent a cart** with the items, quantities and total.

---

## 5. Multi-product campaign (after 2d is Approved)

1. **New campaign → test_items.** Pick a thumbnail, **Add a section** ("Burgers"), tick 2 to 3 products, add a second section if you like.
   - The counter shows "x of 30 products · y of 10 sections". Duplicate products and empty titles are blocked with a reason.
2. **Send now.** On your phone: the message shows the header, the thumbnail and **View items**. Tapping it should list your sections and products.
3. Add items to the cart and send it. 🔔 The report shows **Sent a cart** again.

---

## 6. Every action in the report (🔔 webhook needed)

Use any of the campaigns above, or a Custom message with a button and a tracked link.

| Do on the phone | Expect in the campaign report |
|---|---|
| Wait | **Delivered** then **Read** times on the customer |
| Reply with some text | **Replied** with your text |
| Tap a quick-reply button | **Tapped a button** with its label |
| Tap a tracked link (needs a public https base URL) | **Opened a link** with the address |
| Send a cart (Catalog/Multi-product) | **Sent a cart** with items and total |
| Reply **STOP** | **Unsubscribed** (badge, KPI card, and your STOP text); the contact becomes opted-out |
| (Send to a number that isn't on WhatsApp) | **Rejected**, with Meta's reason; counted under **Not delivered** |

Then check: the **Not delivered**, **Rejected** and **Unsubscribed** filters work, and **Download** contains the reply, button,
link, cart and unsubscribe text.

---

## 7. What to send me

For each step that doesn't match, the shortest useful report is:
1. the step number,
2. what you saw (a screenshot is perfect),
3. the message the page showed, or the worker `webhook_received` log line / the database row named above.

I'll fix the reading or sending code from that, and re-run the local checks.

## 8. Clean up

- Disconnect the number from the local test business: run the connect script with `--remove`.
- Put `META_GRAPH_BASE_URL` back in `.env.local` if you want the pretend Meta again.
- **Published forms can't be deleted at Meta.** In **Forms**, use **Retire** (that deprecates them). Delete the test templates from the Templates page.
- Stop the tunnel and restore the worker's dashboard URL.
