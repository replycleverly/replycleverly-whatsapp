-- Seed the first app_config row: the platform-wide knowledge-upload switch.
--
-- WHY A ROW AT ALL, when a missing row already means "use the code default"
-- (true)? Because an operator cannot flip a switch they cannot see. The admin
-- console lists what is in this table; with no row the kill switch exists only
-- in the source, and the person who needs it — mid-incident, with extraction
-- backing up — has to know to INSERT one by hand with the exact key spelling.
-- Seeding it at its current value changes no behaviour and makes the switch
-- discoverable.
--
-- WHAT IT DOES when set to false: every ingestion entry point in the dashboard
-- refuses, for every business at once — file and image uploads, reference links,
-- and the manual text/FAQ forms. Retrieval is untouched: each business keeps
-- answering from what it has already indexed. The per-business equivalent is
-- teams.is_kb_upload_enabled (20260909000000_teams_kb_upload_gate.sql); BOTH
-- must be true for an upload to proceed.
--
-- The reader is lib/app-config (getAppConfigFlag), the rule is
-- lib/knowledge/upload-gate.ts, and the key is declared in
-- lib/app-config/keys.ts as APP_CONFIG_KEYS.KNOWLEDGE_UPLOAD_ENABLED — the key
-- string must match this row exactly.
--
-- DEPLOY ORDERING: after 20260909000200_app_config.sql (the table), and safe in
-- either order relative to the build that reads it — the reader treats a missing
-- row as `true`, so seeding true is a no-op either way.
--
-- ON CONFLICT DO NOTHING, deliberately NOT DO UPDATE: re-running this migration
-- must never resurrect `true` over an operator's deliberate `false`. A migration
-- that silently re-enables a kill switch is worse than no kill switch.

insert into public.app_config (key, value, description)
values (
  'knowledge.upload_enabled',
  'true'::jsonb,
  'Platform-wide switch for adding knowledge base material. Set to false to stop all new uploads, links and manual entries across every business — use when extraction or embedding is degraded. Existing knowledge keeps answering customers. Per-business equivalent: teams.is_kb_upload_enabled.'
)
on conflict (key) do nothing;
