-- Move the AI persona name ("Agent Display Name") from
-- teams.agent_runtime_config.botName into
-- chatbot_scripts.appearance.agentDisplayName (the widget embed config), so the
-- wizard's Appearance step owns it in a single save target. Readers (dashboard
-- widget config + widget worker prompt identity) now source it from appearance.
--
-- Idempotent: safe to re-run. The backfill only writes scripts whose
-- agentDisplayName is still empty; the strip only touches configs that still
-- carry the key.

-- 1. Backfill agentDisplayName into each team's active widget script(s) from the
--    stored botName, without clobbering a script that already has a value.
UPDATE public.chatbot_scripts cs
SET appearance = jsonb_set(
      COALESCE(cs.appearance, '{}'::jsonb),
      '{agentDisplayName}',
      to_jsonb(t.agent_runtime_config ->> 'botName')
    ),
    updated_at = now()
FROM public.teams t
WHERE cs.team_id = t.id
  AND cs.is_active = true
  AND COALESCE(t.agent_runtime_config ->> 'botName', '') <> ''
  AND COALESCE(cs.appearance ->> 'agentDisplayName', '') = '';

-- 2. Strip botName from agent_runtime_config (now sourced from appearance).
UPDATE public.teams
SET agent_runtime_config = agent_runtime_config - 'botName'
WHERE agent_runtime_config IS NOT NULL
  AND agent_runtime_config ? 'botName';
