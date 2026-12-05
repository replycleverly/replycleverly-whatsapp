# WhatsApp Campaigns - integration test

Runs the REAL server code (template actions, CSV import, opt-in, campaign
creation, the send queue with retries / unknown outcomes / double-send guards,
webhook events, STOP handling, click tracking, reports) against a
real Postgres 17 with a FAKE Meta Graph API. Only the login/session helpers and
Next's request-scope helpers are stubbed. It never talks to Meta or to your
real database.

```bash
# 1. a throwaway Postgres (once)
docker run -d --name rc-wa-test -e POSTGRES_PASSWORD=test -p 54330:5432 postgres:17-alpine

# 2. reset it and apply supabase/migrations/20261124000000_whatsapp_campaigns.sql
./scripts/whatsapp-campaigns-integration/reset.sh

# 3. run (tsx is not a project dependency: --no-save keeps package.json clean)
npm i --no-save tsx
npx tsx --tsconfig tsconfig.json scripts/whatsapp-campaigns-integration/harness.cts

# 4. clean up
docker rm -f rc-wa-test
```

Expected: `95 passed, 0 failed`. Re-run `reset.sh` before each run (the scenarios
create data). Last run: 2026-11-24 against Postgres 17.12.

What this does NOT prove: that Meta accepts our template / message payloads (that
needs your real WhatsApp test number - see the README section "Testing with your
own WhatsApp number"), or the browser UI.
