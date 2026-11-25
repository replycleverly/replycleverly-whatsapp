-- ── Teams prompt/AI column cleanup ──────────────────────────────────────────
-- 1) Temperature becomes ai_config.temp (single source of truth) — the
--    top-level ai_temp column is dropped.
-- 2) Drop dead prompt/AI columns: no code path in the dashboard or the widget
--    worker reads them, and every active team row was empty (audited 2026-07).
--    extraction_prompt_override is intentionally KEPT for the admin team.
-- 3) team_with_plan_limits is recreated without the dropped columns (the view
--    depends on them, so it must be dropped first).

-- 1. Preserve any configured temperature inside ai_config before the drop.
UPDATE teams
SET ai_config = jsonb_set(COALESCE(ai_config, '{}'::jsonb), '{temp}', to_jsonb(ai_temp))
WHERE ai_temp IS NOT NULL;

-- 2. Recreate the dependent view without the dropped columns.
DROP VIEW IF EXISTS team_with_plan_limits;

ALTER TABLE teams
  DROP COLUMN IF EXISTS ai_temp,
  DROP COLUMN IF EXISTS ai_capabilities,
  DROP COLUMN IF EXISTS answer_prompt_override,
  DROP COLUMN IF EXISTS intent_filter_prompt_override,
  DROP COLUMN IF EXISTS greeting_prompt_override,
  DROP COLUMN IF EXISTS bot_ai_model,
  DROP COLUMN IF EXISTS extraction_ai_model,
  DROP COLUMN IF EXISTS domain_config_override,
  DROP COLUMN IF EXISTS routing_config_override,
  DROP COLUMN IF EXISTS knowledge_threshold;

CREATE VIEW team_with_plan_limits AS
SELECT t.id AS team_id,
  t.name,
  t.ai_config,
  t.ai_agent_type,
  t.description,
  t.business_industry,
  t.extraction_prompt_override,
  t.question_enrich_prompt,
  t.fallback_response,
  t.locale,
  t.agent_max_capacity,
  o.id AS org_id,
  o.org_plan_id,
  ppa.permission_code,
  ppa.limit_value AS plan_limit,
  pp.data_type,
  NULL::text AS ticket_prefix,
  sd.key,
  sd.display_name,
  sd.description AS domain_description,
  sd.default_system_instruction,
  sd.default_answer_prompt,
  sd.default_intent_filter_prompt
FROM teams t
  JOIN organizations o ON o.id = t.org_id
  JOIN plan_permissions_assignment ppa ON ppa.plan_id = o.org_plan_id AND ppa.is_active = true
  JOIN plan_permissions pp ON pp.permission_code = ppa.permission_code AND pp.is_active = true
  LEFT JOIN system_domains sd ON sd.key::text = (t.business_industry ->> 'key')
WHERE t.is_deleted = false
  AND t.is_active = true
  AND t.status = 'ACTIVE'::status_values_enum
  AND o.is_active = true;

GRANT ALL ON team_with_plan_limits TO anon, authenticated, service_role;
