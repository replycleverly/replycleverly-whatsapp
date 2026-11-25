-- Seed the AI Tone-of-Voice catalog (public.system_ai_tones) and backfill the
-- resolved prompt snapshot into existing teams' agent_runtime_config.
--
-- Why a snapshot: the wizard renders chips + the read-only prompt from this
-- catalog, but at runtime BOTH engines (widget worker gemini-templates.ts and
-- the dashboard/voice prompt-builder) read the tone prompt from
-- teams.agent_behaviour_config.tone_of_voice.prompt. Neither queries this
-- table. Saving the wizard re-snapshots the current catalog prompt into the
-- config.
--
-- Idempotent: safe to re-run. Editing a prompt here does NOT rewrite a
-- snapshot an owner may have customised; owners re-save the wizard to adopt
-- catalog edits (their config is the binding source at runtime). The one
-- exception is the legacy-text rewrite at the bottom, which only touches
-- snapshots that still match a previous catalog value verbatim.

-- No em dashes in any prompt text: the model mirrors the punctuation it is
-- given, and an em dash in the tone line comes back out in customer replies.
-- Keep it that way when editing these.
INSERT INTO public.system_ai_tones (key, display_name, ai_prompt, is_active)
VALUES
  ('professional', 'Professional', 'Maintain a polished, professional tone: courteous, competent, and clear.', true),
  ('friendly',     'Friendly',     'Keep a warm, friendly tone: approachable and personable, like talking to a helpful friend.', true),
  ('formal',       'Formal',       'Use a formal, respectful tone with precise wording, no slang, and full sentences.', true),
  ('casual',       'Casual',       'Use a relaxed, casual tone: conversational, light, and easy-going.', true),
  ('empathetic',   'Empathetic',   'Lead with empathy by acknowledging the customer''s feelings before moving to solutions.', true),
  ('enthusiastic', 'Enthusiastic', 'Be upbeat and enthusiastic, showing genuine excitement about helping.', true)
ON CONFLICT (key) DO UPDATE
SET display_name = EXCLUDED.display_name,
    ai_prompt    = EXCLUDED.ai_prompt,
    is_active    = EXCLUDED.is_active,
    updated_at   = now();

-- Backfill (legacy shape): the oldest configs carry only toneKey, because the
-- worker of the day resolved the prompt from a hardcoded map. Snapshot the
-- catalog prompt into agent_runtime_config.tonePrompt so those teams keep a
-- working tone line without re-saving the wizard. Superseded by
-- agent_behaviour_config.tone_of_voice (below), which is what runs today.
UPDATE public.teams t
SET agent_runtime_config = jsonb_set(
      COALESCE(t.agent_runtime_config, '{}'::jsonb),
      '{tonePrompt}',
      to_jsonb(s.ai_prompt)
    )
FROM public.system_ai_tones s
WHERE t.agent_runtime_config ->> 'toneKey' = s.key
  AND s.ai_prompt IS NOT NULL
  AND COALESCE(t.agent_runtime_config ->> 'tonePrompt', '') = '';

-- Legacy-text rewrite: adopt the current catalog wording for any snapshot that
-- still holds a PREVIOUS catalog value verbatim. Safe because an exact match
-- proves the owner never edited it; anything customised is left alone. The
-- listed strings are the em-dash originals retired on 2026-08-16 — append to
-- this list (never edit it) whenever a catalog prompt is reworded again.
UPDATE public.teams t
SET agent_behaviour_config = jsonb_set(
      t.agent_behaviour_config,
      '{tone_of_voice,prompt}',
      to_jsonb(s.ai_prompt)
    )
FROM public.system_ai_tones s,
     (VALUES
       ('professional', 'Maintain a polished, professional tone — courteous, competent, and clear.'),
       ('friendly',     'Keep a warm, friendly tone — approachable and personable, like talking to a helpful friend.'),
       ('formal',       'Use a formal, respectful tone — precise wording, no slang, full sentences.'),
       ('casual',       'Use a relaxed, casual tone — conversational, light, and easy-going.'),
       ('empathetic',   'Lead with empathy — acknowledge the customer''s feelings before moving to solutions.'),
       ('enthusiastic', 'Be upbeat and enthusiastic — show genuine excitement about helping.')
     ) AS legacy(key, ai_prompt)
WHERE t.agent_behaviour_config -> 'tone_of_voice' ->> 'mode' = s.key
  AND legacy.key = s.key
  AND t.agent_behaviour_config -> 'tone_of_voice' ->> 'prompt' = legacy.ai_prompt
  AND s.ai_prompt IS NOT NULL;
