-- ════════════════════════════════════════════════════════════════════════
-- Widget worker support migration
--
-- Ports the schema objects the rc-widget-websocket worker depends on from
-- the legacy database (catalog dump taken 2026-07-08) into this one.
-- Everything is additive. Adaptations where this database differs:
--
--  * team_with_plan_limits: legacy joined org_plan_permissions, which does
--    not exist here — rebuilt on plan_permissions_assignment/plan_permissions
--    via organizations.org_plan_id. teams.ticket_prefix does not exist here
--    (emitted as NULL to keep the view shape). organizations has no status
--    column (only is_active). business_industry is jsonb here, so the
--    system_domains join uses ->>'key'.
--  * match_knowledge_chunks: knowledge_document_chunks.source_label is a
--    uuid FK here (legacy stored text) — resolved to knowledge_labels.label.
--  * create_conversation_with_metadata: conversations.visibility is NOT NULL
--    with no default here, so the insert sets it explicitly.
--  * support_tickets is NOT ported: the worker writes escalation-timeout
--    tickets to the dashboard's `tickets` table instead (single source of
--    truth) — see workers/rc-widget-websocket/utils/agent-wait-timeout.ts.
-- ════════════════════════════════════════════════════════════════════════

-- 1) Enums -------------------------------------------------------------------

DO $$ BEGIN
  CREATE TYPE assignment_status_enum AS ENUM ('none', 'queued', 'assigned', 'timeout');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE agent_role_enum AS ENUM ('AGENT', 'SUPERVISOR');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE agent_availability_status_enum AS ENUM ('AVAILABLE', 'BUSY', 'AWAY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2) Missing columns on existing tables --------------------------------------

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS assignment_status assignment_status_enum NOT NULL DEFAULT 'none';

-- The worker's conversation inserts rely on these defaults (legacy DB had them).
ALTER TABLE conversations ALTER COLUMN visibility SET DEFAULT 'public';
ALTER TABLE conversations ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE messages ALTER COLUMN created_at SET DEFAULT now();

ALTER TABLE teams
  ADD COLUMN IF NOT EXISTS agent_max_capacity smallint NOT NULL DEFAULT 1;

ALTER TABLE user_profile
  ADD COLUMN IF NOT EXISTS agent_team_id uuid,
  ADD COLUMN IF NOT EXISTS agent_max_capacity smallint,
  ADD COLUMN IF NOT EXISTS agent_role agent_role_enum,
  ADD COLUMN IF NOT EXISTS agent_availability_status agent_availability_status_enum DEFAULT 'AVAILABLE';

-- 3) chatbot_scripts — widget_token validation --------------------------------

CREATE TABLE IF NOT EXISTS chatbot_scripts (
  id                        uuid NOT NULL DEFAULT gen_random_uuid(),
  team_id                   uuid NOT NULL,
  name                      text NOT NULL,
  description               text,
  widget_token              text NOT NULL,
  allowed_domains           text[],
  widget_color              text,
  widget_position           text DEFAULT 'bottom_right',
  bot_name                  text DEFAULT 'Assistant',
  bot_avatar_url            text,
  greeting_message          text,
  collect_user_info         boolean NOT NULL DEFAULT false,
  is_active                 boolean NOT NULL DEFAULT true,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz,
  welcome_title             text,
  welcome_subtitle          text,
  welcome_cta_label         text DEFAULT 'Start Chat',
  welcome_suggested_prompts jsonb,
  contact_collection_config jsonb,
  CONSTRAINT chatbot_scripts_pkey PRIMARY KEY (id),
  CONSTRAINT chatbot_scripts_team_id_fkey FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
  CONSTRAINT chatbot_scripts_team_id_name_key UNIQUE (team_id, name),
  CONSTRAINT chatbot_scripts_widget_token_key UNIQUE (widget_token),
  CONSTRAINT chatbot_scripts_widget_position_check CHECK (widget_position = ANY (ARRAY['bottom_right'::text, 'bottom_left'::text]))
);

CREATE INDEX IF NOT EXISTS idx_chatbot_scripts_team_id ON chatbot_scripts (team_id);
CREATE INDEX IF NOT EXISTS idx_chatbot_scripts_widget_token ON chatbot_scripts (widget_token);

CREATE OR REPLACE TRIGGER trg_chatbot_scripts_updated_at
  BEFORE UPDATE ON chatbot_scripts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 4) conversation_metadata — per-conversation visitor context -----------------

CREATE TABLE IF NOT EXISTS conversation_metadata (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL,
  ip_address      inet,
  user_agent      text,
  browser         text,
  os              text,
  device_type     text,
  country         text,
  city            text,
  timezone        text,
  referrer_url    text,
  utm_source      text,
  utm_medium      text,
  utm_campaign    text,
  custom          jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz,
  CONSTRAINT conversation_metadata_pkey PRIMARY KEY (id),
  CONSTRAINT conversation_metadata_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
  CONSTRAINT conversation_metadata_conversation_id_key UNIQUE (conversation_id),
  CONSTRAINT conversation_metadata_device_type_check CHECK (device_type = ANY (ARRAY['desktop'::text, 'mobile'::text, 'tablet'::text, 'unknown'::text]))
);

CREATE INDEX IF NOT EXISTS idx_conv_metadata_conversation ON conversation_metadata (conversation_id);
CREATE INDEX IF NOT EXISTS idx_conv_metadata_ip ON conversation_metadata (ip_address);

CREATE OR REPLACE TRIGGER trg_conv_metadata_updated_at
  BEFORE UPDATE ON conversation_metadata
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 5) conversation_agents — human-agent assignment audit trail -----------------

CREATE TABLE IF NOT EXISTS conversation_agents (
  id                    uuid NOT NULL DEFAULT gen_random_uuid(),
  conversation_id       uuid NOT NULL,
  agent_id              uuid NOT NULL,
  assigned_by           uuid,
  assigned_at           timestamptz NOT NULL DEFAULT now(),
  unassigned_at         timestamptz,
  escalation_summary    text,
  escalation_reason     text,
  escalation_confidence smallint,
  escalated_at          timestamptz,
  CONSTRAINT conversation_agents_pkey PRIMARY KEY (id),
  CONSTRAINT conversation_agents_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
  CONSTRAINT conversation_agents_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES user_profile(id) ON DELETE CASCADE,
  CONSTRAINT conversation_agents_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES user_profile(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_conv_agents_agent ON conversation_agents (agent_id);
CREATE INDEX IF NOT EXISTS idx_conv_agents_conversation ON conversation_agents (conversation_id);
-- At most one live (unassigned_at IS NULL) assignment per conversation.
CREATE UNIQUE INDEX IF NOT EXISTS idx_conversation_agents_active
  ON conversation_agents (conversation_id) WHERE (unassigned_at IS NULL);

-- 6) conversation_memory — AI summary memory ----------------------------------
-- Legacy constraint names ("conversation_summaries_*") kept for diffability.
-- Deliberately no FK on conversation_id: the worker can write memory before the
-- conversation row is flushed from Durable Object storage to Postgres.

CREATE TABLE IF NOT EXISTS conversation_memory (
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  conversation_id uuid NOT NULL,
  summary         text,
  updated_at      timestamptz,
  message_count   integer NOT NULL DEFAULT 0,
  CONSTRAINT conversation_summaries_pkey PRIMARY KEY (id),
  CONSTRAINT conversation_summaries_conversation_id_key UNIQUE (conversation_id),
  CONSTRAINT conversation_summaries_message_count_check CHECK (message_count >= 0)
);

CREATE OR REPLACE TRIGGER set_updated_at
  BEFORE UPDATE ON conversation_memory
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 7) agent_groups + agent_group_members — agent routing pools ------------------

CREATE TABLE IF NOT EXISTS agent_groups (
  id           uuid NOT NULL DEFAULT gen_random_uuid(),
  team_id      uuid NOT NULL,
  name         citext NOT NULL,
  display_name text NOT NULL,
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz,
  CONSTRAINT agent_groups_pkey PRIMARY KEY (id),
  CONSTRAINT agent_groups_team_id_fkey FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
  CONSTRAINT agent_groups_unique UNIQUE (team_id, name)
);

CREATE INDEX IF NOT EXISTS idx_agent_groups_name ON agent_groups (name);
CREATE INDEX IF NOT EXISTS idx_agent_groups_team_id ON agent_groups (team_id);

CREATE OR REPLACE TRIGGER agent_groups_set_updated_at
  BEFORE UPDATE ON agent_groups
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS agent_group_members (
  id             uuid NOT NULL DEFAULT gen_random_uuid(),
  team_id        uuid NOT NULL,
  agent_group_id uuid NOT NULL,
  user_id        uuid NOT NULL,
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz,
  CONSTRAINT agent_group_members_pkey PRIMARY KEY (id),
  CONSTRAINT agent_group_members_team_id_fkey FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
  CONSTRAINT agent_group_members_agent_group_id_fkey FOREIGN KEY (agent_group_id) REFERENCES agent_groups(id) ON DELETE CASCADE,
  CONSTRAINT agent_group_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES user_profile(id) ON DELETE CASCADE,
  CONSTRAINT agent_group_members_unique UNIQUE (team_id, agent_group_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_agent_group_members_agent_group_id ON agent_group_members (agent_group_id);
CREATE INDEX IF NOT EXISTS idx_agent_group_members_team_id ON agent_group_members (team_id);
CREATE INDEX IF NOT EXISTS idx_agent_group_members_user_id ON agent_group_members (user_id);

CREATE OR REPLACE TRIGGER agent_group_members_set_updated_at
  BEFORE UPDATE ON agent_group_members
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 8) Row-level security (matches every other table in this database; the
--    worker connects with the service role / direct Postgres and is unaffected)

ALTER TABLE chatbot_scripts      ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversation_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversation_agents  ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversation_memory  ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_groups         ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_group_members  ENABLE ROW LEVEL SECURITY;

-- 9) team_with_plan_limits view (adapted — see header) -------------------------

CREATE OR REPLACE VIEW team_with_plan_limits AS
SELECT
  t.id AS team_id,
  t.name,
  t.ai_config,
  t.ai_capabilities,
  t.ai_agent_type,
  t.ai_temp,
  t.domain_config_override,
  t.description,
  t.business_industry,
  t.intent_filter_prompt_override,
  t.answer_prompt_override,
  t.extraction_prompt_override,
  t.question_enrich_prompt,
  t.greeting_prompt_override,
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
JOIN plan_permissions_assignment ppa
  ON ppa.plan_id = o.org_plan_id AND ppa.is_active = true
JOIN plan_permissions pp
  ON pp.permission_code = ppa.permission_code AND pp.is_active = true
LEFT JOIN system_domains sd ON sd.key = (t.business_industry ->> 'key')
WHERE t.is_deleted = false
  AND t.is_active = true
  AND t.status = 'ACTIVE'::status_values_enum
  AND o.is_active = true;

-- 10) RPC: create_conversation_with_metadata (adapted: explicit visibility) ----

CREATE OR REPLACE FUNCTION public.create_conversation_with_metadata(
  p_conversation_id uuid,
  p_team_id uuid,
  p_chatbot_script_id uuid,
  p_visitor_id text,
  p_ip_address inet DEFAULT NULL::inet,
  p_user_agent text DEFAULT NULL::text,
  p_browser text DEFAULT NULL::text,
  p_os text DEFAULT NULL::text,
  p_device_type text DEFAULT NULL::text,
  p_country text DEFAULT NULL::text,
  p_city text DEFAULT NULL::text,
  p_timezone text DEFAULT NULL::text,
  p_referrer_url text DEFAULT NULL::text,
  p_utm_source text DEFAULT NULL::text,
  p_utm_medium text DEFAULT NULL::text,
  p_utm_campaign text DEFAULT NULL::text,
  p_custom jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_conversation conversations%ROWTYPE;
  v_created boolean := false;
BEGIN
  BEGIN
    INSERT INTO conversations (
      id,
      team_id,
      chatbot_script_id,
      visitor_id,
      status,
      visibility,
      channel
    )
    VALUES (
      p_conversation_id,
      p_team_id,
      p_chatbot_script_id,
      p_visitor_id,
      'open',
      'public',
      'web'
    )
    RETURNING * INTO v_conversation;

    INSERT INTO conversation_metadata (
      conversation_id,
      ip_address,
      user_agent,
      browser,
      os,
      device_type,
      country,
      city,
      timezone,
      referrer_url,
      utm_source,
      utm_medium,
      utm_campaign,
      custom
    )
    VALUES (
      p_conversation_id,
      p_ip_address,
      p_user_agent,
      p_browser,
      p_os,
      p_device_type,
      p_country,
      p_city,
      p_timezone,
      p_referrer_url,
      p_utm_source,
      p_utm_medium,
      p_utm_campaign,
      COALESCE(p_custom, '{}'::jsonb)
    );

    v_created := true;
  EXCEPTION
    WHEN unique_violation THEN
      SELECT * INTO v_conversation
      FROM conversations
      WHERE id = p_conversation_id;

      IF NOT FOUND THEN
        RAISE;
      END IF;
  END;

  RETURN jsonb_build_object(
    'conversation', to_jsonb(v_conversation),
    'created', v_created
  );
END;
$function$;

-- 11) RPC: match_knowledge_chunks (adapted: source_label uuid → label text) ----

CREATE OR REPLACE FUNCTION public.match_knowledge_chunks(
  p_team_id uuid,
  p_embedding vector,
  p_threshold double precision,
  p_match_count integer,
  p_content_type text DEFAULT NULL::text
)
RETURNS TABLE(
  id uuid,
  content text,
  display_data jsonb,
  source_label text,
  similarity double precision,
  cta_url text,
  image_url text
)
LANGUAGE sql
STABLE
AS $function$
  SELECT
    kdc.id,
    kdc.content,
    kdc.display_data,
    kl.label AS source_label,
    1 - (kdc.embedding <=> p_embedding) AS similarity,
    kdc.cta_url,
    kdc.image_url
  FROM knowledge_document_chunks kdc
  LEFT JOIN knowledge_labels kl ON kl.id = kdc.source_label
  WHERE
    kdc.team_id = p_team_id
    AND kdc.is_active = true
    AND kdc.is_deleted = false
    AND kdc.approval_status = 'APPROVED'
    AND (p_content_type IS NULL OR kdc.extracted_content_type = p_content_type)
    AND 1 - (kdc.embedding <=> p_embedding) > p_threshold
  ORDER BY kdc.embedding <=> p_embedding
  LIMIT p_match_count;
$function$;
