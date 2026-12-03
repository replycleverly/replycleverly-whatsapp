#!/bin/bash
# Resets the throwaway test database (Docker container rc-wa-test) to a minimal
# pre-migration baseline, then applies the WhatsApp Campaigns migration on top.
# Run from the repo root. The container is the one started in README.md.
set -e
export PATH="$HOME/.docker/bin:$PATH"
HERE="$(cd "$(dirname "$0")" && pwd)"
M1="$HERE/../../supabase/migrations/20261124000000_whatsapp_campaigns.sql"
M2="$HERE/../../supabase/migrations/20261125000000_whatsapp_automations.sql"
M3="$HERE/../../supabase/migrations/20261126000000_whatsapp_template_types.sql"
M4="$HERE/../../supabase/migrations/20261127000000_whatsapp_flows.sql"
M5="$HERE/../../supabase/migrations/20261128000000_whatsapp_recipient_events.sql"
M6="$HERE/../../supabase/migrations/20261129000000_whatsapp_journeys.sql"
M7="$HERE/../../supabase/migrations/20261203000000_whatsapp_alerts.sql"
docker exec rc-wa-test psql -q -U postgres -c "drop schema if exists vault cascade; drop schema public cascade; create schema public;" 2>&1 | grep -v "NOTICE\|DETAIL\|drop cascades" || true
docker exec -i rc-wa-test psql -v ON_ERROR_STOP=1 -q -U postgres < "$HERE/base.sql" 2>&1 | grep -v NOTICE || true
for M in "$M1" "$M2" "$M3" "$M4" "$M5" "$M6" "$M7"; do docker exec -i rc-wa-test psql -v ON_ERROR_STOP=1 -q -U postgres < "$M" 2>&1 | grep -v NOTICE || true; done
echo "test database reset + migrations applied"
