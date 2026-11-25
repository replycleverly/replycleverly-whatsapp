# ReplyCleverly Dashboard — Build & Deploy Runbook

Goal: make the full dashboard (the design from replycleverly.com) functional inside **this** Next.js + Supabase app, sharing the **same Supabase project** as the marketing site.

> Status legend: ✅ done by Claude (in this repo) · 🧑‍💻 developer must do (build/test/secrets) · 🟡 to be built next

---

## 0. Backend it connects to
- **Supabase project:** `eyimmgycowgjxqcsuftt` (account: replycleverly@gmail.com) — the SAME project used by the marketing site.
  - Email auth, **Google OAuth**, and **custom SMTP** (Hostinger `noreply@replycleverly.com`) are already configured there.
- Marketing site (static) lives separately on Vercel (repo `replycleverly/replycleverly-website`) at replycleverly.com. This Next.js app will be the **/dashboard** product (deploy as its own Vercel project, e.g. `app.replycleverly.com`).

## 1. Environment variables  🧑‍💻
Copy `.env.example` → `.env.local` and fill from Supabase → Project Settings → API / Database:
```
NEXT_PUBLIC_SUPABASE_URL=https://eyimmgycowgjxqcsuftt.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_51GIA7gxd2Szkc9p9aNHRA_4KzWr_46
SUPABASE_SERVICE_ROLE_KEY=<<from Supabase, keep secret>>
DATABASE_URL=postgresql://postgres.eyimmgycowgjxqcsuftt:<<DB-PASSWORD>>@aws-0-<region>.pooler.supabase.com:6543/postgres
```
Plus the app's other integrations (see `lib/secrets`, `lib/chatwoot`, `lib/storage/r2.ts`):
- **Chatwoot** instance URL + account id + access token (stored per-team in `teams.chatwoot*` and secrets).
- **Cloudflare R2** keys for knowledge-file uploads.

## 2. Database migration  🧑‍💻
New tables were added in `lib/db/schema.ts` (see section 4). Apply them:
```
npx drizzle-kit generate   # creates migration from schema
npx drizzle-kit migrate    # applies to DATABASE_URL
# (or: npx drizzle-kit push  for dev)
```
Verify in Supabase → Table Editor that these exist: `contacts, tickets, ticket_comments, reviews, review_sources, alerts, campaigns, campaign_recipients`.

## 3. Run & deploy  🧑‍💻
- Local: `npm install && npm run dev` → http://localhost:3000
- Deploy: push to a GitHub repo → import into Vercel (Next.js preset) → add the env vars above → deploy.
- Point a subdomain (e.g. `app.replycleverly.com`) at the Vercel project, and update the marketing site's "Login / Dashboard" links to it.

---

## 4. What Claude added  ✅
### Database (`lib/db/schema.ts`)
New enums: `ticket_status_enum, ticket_priority_enum, review_source_enum, alert_type_enum, alert_severity_enum, campaign_channel_enum, campaign_status_enum`.
New tables (all team-scoped, soft-delete where relevant, uuid-v7 ids, matching existing conventions):
- **contacts** — customer records the AI captures (name, email, phone, country_code/country, channel, chatwoot_contact_id, tags, last_contacted_at).
- **tickets** + **ticket_comments** — support tickets (status/priority/source, links to contact + conversation + assigned agent). Auto-create on escalation timeout (see §5 Tickets).
- **reviews** + **review_sources** — reviews from Google/Yelp/TripAdvisor/Trustpilot/Facebook; per-team source connections.
- **alerts** — real-time alerts (TICKET_RAISED, HUMAN_REQUESTED, ANGRY_CUSTOMER, SLA_BREACH, NEW_REVIEW), read/unread.
- **campaigns** + **campaign_recipients** — SMS/WhatsApp/Email marketing campaigns with per-recipient status + stats.

### Navigation (`lib/dashboard/navigation.ts`)
Added sidebar items + page titles for: Alerts, My Inbox, Review Inbox, Tickets, (Conversations), AI Agent, Contacts, Marketing, Reports, Help Center, (Settings).

---

## 5. Sections to build  🟡  (each = a `app/(dashboard)/dashboard/<section>/page.tsx` + `lib/<section>/{queries,actions}.ts`, following the existing `ai-agent` / `conversations` pattern: server component reads via `getDb()` scoped by active team from `lib/team`, mutations via server actions, UI with shadcn components)

- **Alerts** `/dashboard/alerts` — list `alerts` for active team, filter by unread/type, mark read, click-through to the related conversation/ticket. Source: created by the AI/escalation pipeline (insert an `alerts` row when a conversation escalates, customer requests human, or anger detected).
- **My Inbox** `/dashboard/my-inbox` — `conversations` where `assignedAgentId = current user` and human-handling (visibility/status), reusing the existing conversations UI + `lib/conversations/send-message.ts`.
- **Review Inbox** `/dashboard/reviews` — list `reviews`, filter by source/rating, reply (writes `reply_text`, later pushes to the source API). `review_sources` drives the "Connect Google/Yelp/…" UI. Live pull-in = per-source API integration (later).
- **Tickets** `/dashboard/tickets` — list/detail of `tickets` + `ticket_comments`. Auto-creation rule: when a conversation requests a human and no agent responds within 2 min, insert a `tickets` row (`source='escalation_timeout'`) — implement as a scheduled job / Supabase cron / Chatwoot webhook handler.
- **Contacts** `/dashboard/contacts` — table of `contacts` with detail drawer; the AI write path should upsert a contact (name, mobile, email, country from dial code) on each new customer.
- **Marketing** `/dashboard/marketing` — create/list `campaigns` (SMS/WhatsApp/Email), pick audience from `contacts`, draft + schedule; sending = provider integration (Twilio/WhatsApp Cloud API/SMTP) writing `campaign_recipients` + stats (later).
- **Reports** `/dashboard/reports` — aggregate queries over conversations/messages/tickets/reviews/campaigns (counts, CSAT, response time, by channel/AI).
- **Help Center** `/dashboard/help-center` — FAQ content (can reuse the knowledge base FAQs, or a simple `faqs` list).
- **Plan dropdown** — already backed by `pricing_plans` / `organization_subscriptions`; wire the top-left switcher to the active team's plan + `plan_permissions` to gate features.

### AI Setup (most important) — already exists at `/dashboard/ai-agent`
Extend per requirements: business knowledge inputs persist to `teams.ai*` fields + `uploaded_knowledge_files` / `knowledge_document_chunks` (already in schema). The "AI asks name/mobile/email + country from dial code" behaviour belongs in the AI runtime (the agent-bot) and should upsert into `contacts`. Actual model integration is the later step you noted.

---

## 6. Suggested build order
1. Migrate DB (§2). 2. Contacts (simplest CRUD, unblocks Marketing + Tickets). 3. Tickets + auto-create job. 4. Alerts. 5. Reviews + review_sources. 6. Marketing. 7. Reports. 8. Help Center. 9. Plan dropdown polish.

Claude can draft any/all of these section files next on request — they will be **untested drafts** for you to compile, fix types, and run.
