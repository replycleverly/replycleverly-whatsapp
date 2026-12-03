# Go-live setup for whatsapps.replycleverly.com (for Rafi)

The app is already deployed and showing the login page at https://whatsapps.replycleverly.com.
It needs **its own new database** and a few settings. Nothing below touches the current production database or its migrations.

Repo: https://github.com/replycleverly/replycleverly-whatsapp (private, branch `main`)
Vercel project: `replycleverly-whatsapp` (team "Reply Cleverly's projects")

**Do not use the existing production Supabase project.** Create a new one.

---

## 1. Create a new Supabase project
1. In Supabase, create a **new project** (name e.g. `replycleverly-whatsapp`). Choose the region closest to the users, and save the database password somewhere safe.
2. In **Settings → API** copy: the **Project URL**, the **anon / publishable key** and the **service_role key**.
3. In **Settings → Database → Connection string** copy two URLs (replace `[YOUR-PASSWORD]`; if the password has special characters, percent-encode it):
   - **Transaction pooler (port 6543)**: used by the app (becomes `DATABASE_URL` on Vercel).
   - **Session pooler (port 5432)**: used only to apply the migrations in step 2. The 6543 URL cannot run migrations.

## 2. Build the database (all migrations, once, on the NEW project only)
The first migration builds the whole schema from zero, including the reference data, and the rest follow in date order. The seven newest are the WhatsApp ones (`20261124` to `20261203`). The extensions it needs (vector, citext, pgcrypto, uuid-ossp, vault) are available on every Supabase project.

```bash
git clone https://github.com/replycleverly/replycleverly-whatsapp.git
cd replycleverly-whatsapp
npm i -g supabase            # or: brew install supabase/tap/supabase

# 1) look first: lists what would be applied, runs nothing
supabase db push --dry-run --db-url "postgresql://postgres.<ref>:<ENCODED-PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres"

# 2) apply (only after the dry run shows ~74 migrations and the target is the NEW project)
supabase db push --db-url "postgresql://postgres.<ref>:<ENCODED-PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres"
```
- Double-check the project reference in the URL is the **new** project before the second command.
- Don't edit any migration file. If one fails, send me the exact error text.
- Afterwards, in the Supabase SQL editor, this should return one row with 7 columns, none of them null: `select to_regclass('public.wa_templates'), to_regclass('public.wa_flows'), to_regclass('public.wa_flow_responses'), to_regclass('public.wa_recipient_events'), to_regclass('public.wa_journey_steps'), to_regclass('public.wa_alert_settings'), to_regclass('public.campaign_recipients');`

## 3. Auth settings (new Supabase project → Authentication → URL Configuration)
- **Site URL:** `https://whatsapps.replycleverly.com`
- **Redirect URLs:** add `https://whatsapps.replycleverly.com/**`
- Email sign-in is on by default. Google / Microsoft / SSO only if wanted (not needed for the first check).

## 4. Environment variables (Vercel → project `replycleverly-whatsapp` → Settings → Environment Variables → Production)
| Name | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | the new project's URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | the anon / publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | the service_role key (secret) |
| `DATABASE_URL` | the **6543** transaction pooler URL |
| `NEXT_PUBLIC_APP_URL` | `https://whatsapps.replycleverly.com` |
| `WA_LINK_BASE_URL` | `https://whatsapps.replycleverly.com` |
| `CRON_SECRET` | a long random string (keep it, step 5 needs it) |
| `RC_API_KEY` | a long random string (shared with the Cloudflare worker, step 6) |
| `META_APP_ID` | the Meta app id used for WhatsApp |

Everything else in `.env.example` can stay empty for now; the features that need them (queues, Nango, Dualhook, analytics) simply stay off.
After saving, **Redeploy** the latest production deployment so the new variables take effect.

## 5. A one-minute scheduler (sends scheduled campaigns and keeps big ones moving)
Call this every minute (Vercel's free plan only allows daily crons, so use a Cloudflare Worker cron trigger, cron-job.org or similar):

```
GET https://whatsapps.replycleverly.com/api/cron/whatsapp-campaigns
Header:  Authorization: Bearer <CRON_SECRET>
```
Expected answer: HTTP 200 with a small JSON summary. 401 means a wrong secret, 503 means `CRON_SECRET` or the database isn't configured.

## 6. WhatsApp events (delivery ticks, replies, form answers, carts)
These come from Meta through the Cloudflare worker (`rc-widget-websocket`). For the new site to receive them, the worker needs to forward to `https://whatsapps.replycleverly.com/api/internal/whatsapp-campaigns/event` using the same `RC_API_KEY`. This can be done after the first check; until then sending works but the report won't show delivered / read / replies.

---

## What to check once it's up (tell me when steps 1 to 4 are done)
1. Open https://whatsapps.replycleverly.com and **sign up**; confirm you land in the dashboard.
2. Open **WhatsApp Campaigns**: Templates, Forms, Contacts, Campaigns and Automations should all load without errors.
3. Connecting a real WhatsApp number is a separate step; I'll give a safe way to do it once the above is confirmed.

## Safety notes
- This repo deliberately has **no CI workflows**, so pushing to it can never run a migration. Migrations are applied only by hand with step 2.
- Never paste the service_role key, the database password or `CRON_SECRET` into chat or the repo. Put them only in Vercel (and the scheduler).
