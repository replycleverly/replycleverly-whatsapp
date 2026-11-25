-- ════════════════════════════════════════════════════════════════════════
-- ReplyCleverly — AI Setup migration (run in Supabase SQL editor)
-- Safe / idempotent: uses IF NOT EXISTS and ADD VALUE IF NOT EXISTS.
-- Apply AFTER the base schema. Run seed_industries.sql separately.
-- ════════════════════════════════════════════════════════════════════════

-- 1) Per-business AI Setup config columns on teams ------------------------
ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS business_sub_industry  jsonb,
  ADD COLUMN IF NOT EXISTS agent_runtime_config   jsonb,
  ADD COLUMN IF NOT EXISTS customer_service_config jsonb,
  ADD COLUMN IF NOT EXISTS reviews_config         jsonb,
  ADD COLUMN IF NOT EXISTS data_collection_config jsonb;

-- 2) Extend review source enum (new channels) -----------------------------
ALTER TYPE public.review_source_enum ADD VALUE IF NOT EXISTS 'BOOKING';
ALTER TYPE public.review_source_enum ADD VALUE IF NOT EXISTS 'AIRBNB';
ALTER TYPE public.review_source_enum ADD VALUE IF NOT EXISTS 'CUSTOM';

-- 3) Review reply lifecycle enum ------------------------------------------
DO $$ BEGIN
  CREATE TYPE public.review_reply_status_enum AS ENUM
    ('NONE','DRAFT','PENDING_APPROVAL','APPROVED','POSTED','REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 4) Review reply / approval columns -------------------------------------
ALTER TABLE public.reviews
  ADD COLUMN IF NOT EXISTS reply_status      public.review_reply_status_enum NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS reply_draft       text,
  ADD COLUMN IF NOT EXISTS reply_source      text,
  ADD COLUMN IF NOT EXISTS reply_approved_by uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reply_approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_confidence     numeric;

-- 5) Conversation labels (per-business, AI auto-tagged) -------------------
CREATE TABLE IF NOT EXISTS public.conversation_labels (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id     uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  name        text NOT NULL,
  color       text NOT NULL DEFAULT '#1A35D8',
  ai_hint     text,
  is_active   boolean NOT NULL DEFAULT true,
  is_deleted  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  updated_at  timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_conversation_labels_team_name
  ON public.conversation_labels(team_id, name) WHERE is_deleted = false;

-- 6) Live agent presence (online + concurrency) --------------------------
CREATE TABLE IF NOT EXISTS public.live_agent_presence (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id              uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  agent_id             uuid NOT NULL REFERENCES public.user_profile(id) ON DELETE CASCADE,
  is_online            boolean NOT NULL DEFAULT false,
  max_concurrent_chats smallint NOT NULL DEFAULT 3,
  active_chats         smallint NOT NULL DEFAULT 0,
  last_seen_at         timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_live_agent_presence_team_agent
  ON public.live_agent_presence(team_id, agent_id);
CREATE INDEX IF NOT EXISTS idx_live_agent_presence_team_online
  ON public.live_agent_presence(team_id, is_online);

-- 7) Credit usage ledger (1 credit = 1 AI response; org-pooled) ----------
CREATE TABLE IF NOT EXISTS public.credit_usage (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  team_id         uuid REFERENCES public.teams(id) ON DELETE SET NULL,
  action          text NOT NULL DEFAULT 'chat_reply',
  credits         integer NOT NULL DEFAULT 1,
  conversation_id uuid,
  review_id       uuid,
  from_cache      boolean NOT NULL DEFAULT false,
  metadata        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_credit_usage_org_created  ON public.credit_usage(org_id, created_at);
CREATE INDEX IF NOT EXISTS idx_credit_usage_team_created ON public.credit_usage(team_id, created_at);

-- 8) Answer cache (cache-first: FAQ / semantic) --------------------------
CREATE TABLE IF NOT EXISTS public.ai_answer_cache (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id       uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  question_hash text NOT NULL,
  question_text text NOT NULL,
  answer_text   text NOT NULL,
  language      text NOT NULL DEFAULT 'en',
  embedding     vector(768),
  hit_count     integer NOT NULL DEFAULT 0,
  last_used_at  timestamptz,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_answer_cache_team_hash
  ON public.ai_answer_cache(team_id, question_hash);
CREATE INDEX IF NOT EXISTS idx_ai_answer_cache_team_active
  ON public.ai_answer_cache(team_id, is_active);

-- Done.
