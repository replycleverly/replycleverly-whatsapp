-- Split the "core behaviour" wizard cards out of teams.agent_runtime_config into
-- a focused teams.agent_behaviour_config jsonb column, then de-pollute the old
-- column by dropping the moved keys.
--
-- New column shape (snake_case keys, read raw by the widget worker):
--   {
--     "ai_temp": 0.5,
--     "tone_of_voice": { "mode": "professional", "prompt": "…", "additional_note": "…" },
--     "behaviour_on_no_information": "escalate_to_human" | "create_ticket"
--                                     | "decline_politely" | "custom_response"
--   }
--
-- Field mapping from the old agent_runtime_config:
--   temperature  -> ai_temp
--   toneKey      -> tone_of_voice.mode
--   tonePrompt   -> tone_of_voice.prompt
--   toneNotes    -> tone_of_voice.additional_note
--   fallbackMode -> behaviour_on_no_information  (values renamed, see CASE below)
--
-- The custom fallback MESSAGE is unchanged — it stays in teams.fallback_response.
--
-- Idempotent: safe to re-run. The backfill only writes rows whose
-- agent_behaviour_config is still NULL, so a second run is a no-op; the key-strip
-- is naturally idempotent (removing an absent key does nothing).

-- 1. Add the column.
ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS agent_behaviour_config jsonb;

-- 2. Backfill from agent_runtime_config (defaults applied where the old key is
--    absent — including teams whose agent_runtime_config is NULL).
UPDATE public.teams t
SET agent_behaviour_config = jsonb_build_object(
      'ai_temp', COALESCE(
        NULLIF(t.agent_runtime_config ->> 'temperature', '')::numeric,
        0.5
      ),
      'tone_of_voice', jsonb_build_object(
        'mode', COALESCE(NULLIF(t.agent_runtime_config ->> 'toneKey', ''), 'professional'),
        'prompt', COALESCE(t.agent_runtime_config ->> 'tonePrompt', ''),
        'additional_note', COALESCE(t.agent_runtime_config ->> 'toneNotes', '')
      ),
      'behaviour_on_no_information', CASE t.agent_runtime_config ->> 'fallbackMode'
        WHEN 'collect'  THEN 'create_ticket'
        WHEN 'decline'  THEN 'decline_politely'
        WHEN 'custom'   THEN 'custom_response'
        WHEN 'escalate' THEN 'escalate_to_human'
        ELSE 'escalate_to_human'
      END
    )
WHERE t.agent_behaviour_config IS NULL;

-- 3. De-pollute: drop the moved keys from agent_runtime_config so it holds a
--    single source of truth. Also drop four already-dead legacy keys that no
--    code reads and that are not in the AgentRuntimeConfig schema:
--      - `escalation`      : replaced by fallbackMode (removed earlier)
--      - `behaviourRules`  : the old "Core Behaviour toggles" (removed from product)
--      - `upsell`          : the old upsell on/off toggle (offers now always surface)
--      - `liveAgentAccess` : superseded by the user_team_assignments / agent_role
--                            live-agent model (this jsonb approach is unused)
UPDATE public.teams t
SET agent_runtime_config = (t.agent_runtime_config
      - 'temperature'
      - 'toneKey'
      - 'tonePrompt'
      - 'toneNotes'
      - 'fallbackMode'
      - 'escalation'
      - 'behaviourRules'
      - 'upsell'
      - 'liveAgentAccess')
WHERE t.agent_runtime_config IS NOT NULL
  AND (t.agent_runtime_config ?| array['temperature','toneKey','tonePrompt','toneNotes','fallbackMode','escalation','behaviourRules','upsell','liveAgentAccess']);
