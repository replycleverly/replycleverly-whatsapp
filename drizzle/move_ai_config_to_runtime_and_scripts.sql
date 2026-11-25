-- ai_config decommission:
--  * widget appearance → chatbot_scripts.appearance (new jsonb; one script row
--    per team, backfilled — the widget embed registry is now the single home
--    of widget rendering config for the dashboard AND the worker)
--  * AI keys → agent_runtime_config: botName (persona), temperature,
--    topP/topK/maxOutputTokens (admin tuning)
--  * teams.ai_config dropped; team_with_plan_limits recreated without it.

INSERT INTO chatbot_scripts (team_id, name, widget_token)
SELECT t.id, 'Default', 'widget_' || replace(gen_random_uuid()::text, '-', '')
FROM teams t
WHERE t.is_deleted = false
  AND NOT EXISTS (SELECT 1 FROM chatbot_scripts cs WHERE cs.team_id = t.id);

ALTER TABLE chatbot_scripts ADD COLUMN IF NOT EXISTS appearance jsonb;

UPDATE chatbot_scripts cs
SET appearance = t.ai_config->'widget'
FROM teams t
WHERE t.id = cs.team_id
  AND t.ai_config ? 'widget'
  AND cs.appearance IS NULL;

UPDATE teams
SET agent_runtime_config =
  COALESCE(agent_runtime_config, '{}'::jsonb)
  || jsonb_strip_nulls(jsonb_build_object(
       'botName', COALESCE(
         NULLIF(TRIM(ai_config->'widget'->>'agentDisplayName'), ''),
         NULLIF(TRIM(ai_config->>'bot_name'), '')
       ),
       'temperature', (ai_config->>'temp')::numeric,
       'topP', (ai_config->>'top_p')::numeric,
       'topK', (ai_config->>'top_k')::numeric,
       'maxOutputTokens', (ai_config->>'max_output_tokens')::numeric
     ))
WHERE ai_config IS NOT NULL;

DROP VIEW IF EXISTS team_with_plan_limits;

ALTER TABLE teams DROP COLUMN IF EXISTS ai_config;

CREATE VIEW team_with_plan_limits AS
SELECT t.id AS team_id,
  t.name,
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
