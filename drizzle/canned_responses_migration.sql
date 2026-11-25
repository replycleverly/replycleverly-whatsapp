-- ReplyCleverly — canned_responses (per-business saved replies for Live Agents)
CREATE TABLE IF NOT EXISTS public.canned_responses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id     uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  shortcut    text NOT NULL,
  title       text NOT NULL,
  content     text NOT NULL,
  is_active   boolean NOT NULL DEFAULT true,
  is_deleted  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  updated_at  timestamptz
);
CREATE INDEX IF NOT EXISTS idx_canned_responses_team ON public.canned_responses(team_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_canned_responses_team_shortcut
  ON public.canned_responses(team_id, shortcut) WHERE is_deleted = false;
