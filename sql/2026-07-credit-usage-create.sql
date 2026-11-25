-- Bootstrap the credit_usage ledger on environments that never had it
-- (the primary Supabase project already has this table; applied to the
-- worker-dev project on 2026-07-10). Full current shape — the token-audit and
-- token-credits ALTER files are then no-ops thanks to IF NOT EXISTS.
--
-- 1 credit = 1 AI response (org-pooled). token_credits encodes the future
-- token-based pricing: text = 1 credit per 1000 total tokens (ceil), voice =
-- minimum 15 credits.
CREATE TABLE IF NOT EXISTS public.credit_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  team_id uuid REFERENCES public.teams(id) ON DELETE SET NULL,
  action text NOT NULL DEFAULT 'chat_reply',
  credits integer NOT NULL DEFAULT 1,
  conversation_id uuid,
  review_id uuid,
  from_cache boolean NOT NULL DEFAULT false,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  thinking_tokens integer NOT NULL DEFAULT 0,
  total_tokens integer GENERATED ALWAYS AS (input_tokens + output_tokens + thinking_tokens) STORED,
  token_credits integer GENERATED ALWAYS AS (
    CASE
      WHEN action = 'voice_reply' THEN GREATEST(CEIL((input_tokens + output_tokens + thinking_tokens) / 1000.0), 15)::integer
      ELSE CEIL((input_tokens + output_tokens + thinking_tokens) / 1000.0)::integer
    END
  ) STORED,
  ai_model text,
  ai_family text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_credit_usage_org_created ON public.credit_usage (org_id, created_at);
CREATE INDEX IF NOT EXISTS idx_credit_usage_team_created ON public.credit_usage (team_id, created_at);
