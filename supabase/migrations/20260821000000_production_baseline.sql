-- ============================================================================
-- ReplyCleverly — baseline migration
--
-- The FIRST migration: it builds the whole database from zero. Everything after
-- it is an ordinary incremental migration file next to it in this directory,
-- applied by `supabase db push` from .github/workflows/supabase-migrations.yml.
--
-- Running it against an EMPTY database produces the same `public` schema as the
-- dev/staging project (`eyimmgycowgjxqcsuftt`) had on 2026-08-21.
--
-- ── ONE-SHOT, NOT A REPEATABLE MIGRATION ────────────────────────────────────
-- SECTION 1 is a verbatim `supabase db dump`: its ADD CONSTRAINT and CREATE
-- INDEX statements have no IF NOT EXISTS, so a second run against a populated
-- database fails partway. Postgres rolls the transaction back and the migration
-- stays unrecorded, so a re-run cannot half-apply — but the fix is never to
-- re-run this file. On a database that ALREADY has this schema (dev/staging),
-- register it instead of applying it:
--     supabase migration repair --status applied 20260821000000 --db-url "$URL"
-- which the workflow does for you in `register-baseline` mode.
--
-- It carries no BEGIN/COMMIT of its own: `supabase db push` wraps each migration
-- in a transaction and records the schema_migrations row inside it, so the whole
-- file either lands or rolls back as one unit. Do not add one.
--
-- Connect over port 5432 (session mode), NOT 6543 — the transaction pooler
-- cannot run DDL or multi-statement transactions. The workflow enforces this.
--
-- ── PREREQUISITES on the target project ─────────────────────────────────────
--   * extensions `vector`, `citext`, `pgcrypto`, `uuid-ossp`, `supabase_vault`
--     available (SECTION 1 issues CREATE EXTENSION IF NOT EXISTS for them).
--
-- ── WHAT IS IN IT ───────────────────────────────────────────────────────────
--   SECTION 1  schema — verbatim `supabase db dump` of dev/staging, 2026-07-31
--   SECTION 2  the ten migrations that landed after that dump (08-01 → 08-21)
--   SECTION 3  reference / platform data — 261 rows, ON CONFLICT DO NOTHING
--   SECTION 4  post-apply cleanup — drops the legacy `profiles` table and its
--              on_auth_user_created signup hook, plus two dev-only backups
--
-- ── DELIBERATELY NOT INCLUDED ───────────────────────────────────────────────
--   * the dev-only `affiliate` schema (11 Prisma-owned PascalCase tables, 8
--     enums) and its `affiliate_app` role. Production keeps everything in
--     `public`. Exactly one of those tables is carried over, as the migration
--     that follows this one: affiliate."User" → public.affiliate_users
--     (20260822000000_affiliate_users.sql). The other ten go back only if the
--     feature needs them; their shapes are in
--     migrations/production-baseline/AFFILIATE_SCHEMA.md.
--   * all tenant data (organizations, teams, user_profile, conversations,
--     messages, tickets, contacts, knowledge, subscriptions, invoices) —
--     production starts empty, so the data backfills that shipped inside the
--     SECTION 2 migrations are omitted as guaranteed no-ops
--   * tenant-scoped config (tenant roles, ticket_closing_reasons, review
--     sources, the dev test coupon), Vault secrets, auth.users, storage buckets
--   * `admin_roles`, `admin_permission_slugs`, `admin_role_permission_slugs`
--     and the `admin_users.role_id` / `is_admin` columns. These exist in the
--     dev project but belong to the separate admin-console application; no code
--     in this repository references them.
--
-- ── SECTION 2 PROVENANCE ────────────────────────────────────────────────────
-- Everything that landed after the 2026-07-31 dump, in commit order:
--   e03a91f  drizzle/coupons_affiliate_attribution.sql          (2026-08-01)
--   2e5ba23  drizzle/team_integration_requests.sql              (2026-08-02)
--   71af148  drizzle/drop_ticket_closing_reasons_sends_resolved_email.sql (08-03)
--   2f30b68  drizzle/keyword_search_knowledge_chunks.sql        (2026-08-04)
--   2b20c79  drizzle/pgvector_hnsw_and_match_rpc.sql            (2026-08-04)
--   46d4f1f  drizzle/knowledge_embedding_1024_bge_m3.sql        (2026-08-05)
--   1813f6b  drizzle/chatbot_scripts_admin_block.sql            (2026-08-06)
--   faa4f27  drizzle/chatbot_scripts_drop_contact_collection.sql (2026-08-06)
--   703c1e9  drizzle/knowledge_last_indexed_at.sql              (2026-08-13)
--   9e6e4b3  drizzle/conversations_csat_columns.sql             (2026-08-14)
-- Already inside SECTION 1 and therefore NOT repeated: message rating
-- (e502303), teams.channels_enabled (ff91637), organizations.connection_config
-- + team-scoped webhooks/api_keys/external API (34006cc, 675bb57, bfa1725),
-- tickets/teams CSAT columns. The updated AI tone prompts (8e50e4d) are already
-- in SECTION 3.
--
-- Verified 2026-08-21: the table/column set produced by SECTIONS 1+2 was diffed
-- against the live dev/staging project and matches exactly, with the
-- admin-console tables noted above as the only difference.
-- ============================================================================


-- ############################################################################
-- SECTION 1 — schema   (verbatim `supabase db dump`, dev/staging 2026-07-31)
-- ############################################################################




SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


COMMENT ON SCHEMA "public" IS 'standard public schema';


CREATE EXTENSION IF NOT EXISTS "citext" WITH SCHEMA "extensions";


CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";


CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";


CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";


CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";


CREATE EXTENSION IF NOT EXISTS "vector" WITH SCHEMA "extensions";


CREATE TYPE "public"."agent_availability_status_enum" AS ENUM (
    'AVAILABLE',
    'BUSY',
    'AWAY'
);


ALTER TYPE "public"."agent_availability_status_enum" OWNER TO "postgres";


CREATE TYPE "public"."agent_role_enum" AS ENUM (
    'AGENT',
    'SUPERVISOR'
);


ALTER TYPE "public"."agent_role_enum" OWNER TO "postgres";


CREATE TYPE "public"."ai_family_enum" AS ENUM (
    'GEMINI',
    'OPENAI',
    'CLAUDE'
);


ALTER TYPE "public"."ai_family_enum" OWNER TO "postgres";


CREATE TYPE "public"."alert_severity_enum" AS ENUM (
    'INFO',
    'WARNING',
    'CRITICAL'
);


ALTER TYPE "public"."alert_severity_enum" OWNER TO "postgres";


CREATE TYPE "public"."alert_type_enum" AS ENUM (
    'TICKET_RAISED',
    'HUMAN_REQUESTED',
    'ANGRY_CUSTOMER',
    'SLA_BREACH',
    'NEW_REVIEW',
    'OTHER'
);


ALTER TYPE "public"."alert_type_enum" OWNER TO "postgres";


CREATE TYPE "public"."approval_status" AS ENUM (
    'PROCESSING',
    'WAITING',
    'APPROVED',
    'REJECTED',
    'ERROR'
);


ALTER TYPE "public"."approval_status" OWNER TO "postgres";


CREATE TYPE "public"."assignment_status_enum" AS ENUM (
    'none',
    'queued',
    'assigned',
    'timeout'
);


ALTER TYPE "public"."assignment_status_enum" OWNER TO "postgres";


CREATE TYPE "public"."campaign_channel_enum" AS ENUM (
    'SMS',
    'WHATSAPP',
    'EMAIL'
);


ALTER TYPE "public"."campaign_channel_enum" OWNER TO "postgres";


CREATE TYPE "public"."campaign_status_enum" AS ENUM (
    'DRAFT',
    'SCHEDULED',
    'SENDING',
    'SENT',
    'PAUSED',
    'FAILED'
);


ALTER TYPE "public"."campaign_status_enum" OWNER TO "postgres";


CREATE TYPE "public"."discount_type_enum" AS ENUM (
    'FLAT',
    'PERCENTAGE'
);


ALTER TYPE "public"."discount_type_enum" OWNER TO "postgres";


CREATE TYPE "public"."enum_other_subscription_type" AS ENUM (
    'BRANDING'
);


ALTER TYPE "public"."enum_other_subscription_type" OWNER TO "postgres";


CREATE TYPE "public"."knowledge_doc_tag" AS ENUM (
    'FILE',
    'REFLINK',
    'TEXT',
    'FAQ',
    'IMAGE',
    'PROMO',
    'CTA_LINK',
    'UPSELL',
    'FAQ_FILE'
);


ALTER TYPE "public"."knowledge_doc_tag" OWNER TO "postgres";


CREATE TYPE "public"."payment_status_enum" AS ENUM (
    'PENDING',
    'PAID',
    'FAILED',
    'REFUNDED'
);


ALTER TYPE "public"."payment_status_enum" OWNER TO "postgres";


CREATE TYPE "public"."permission_scope" AS ENUM (
    'ORG',
    'TEAM',
    'BOTH'
);


ALTER TYPE "public"."permission_scope" OWNER TO "postgres";


CREATE TYPE "public"."review_reply_status_enum" AS ENUM (
    'NONE',
    'DRAFT',
    'PENDING_APPROVAL',
    'APPROVED',
    'POSTED',
    'REJECTED'
);


ALTER TYPE "public"."review_reply_status_enum" OWNER TO "postgres";


CREATE TYPE "public"."review_source_enum" AS ENUM (
    'GOOGLE',
    'YELP',
    'TRIPADVISOR',
    'TRUSTPILOT',
    'FACEBOOK',
    'OTHER',
    'BOOKING',
    'AIRBNB',
    'CUSTOM'
);


ALTER TYPE "public"."review_source_enum" OWNER TO "postgres";


CREATE TYPE "public"."role_scope" AS ENUM (
    'ORG',
    'TEAM'
);


ALTER TYPE "public"."role_scope" OWNER TO "postgres";


CREATE TYPE "public"."status_enum" AS ENUM (
    'PENDING',
    'PROCESSING',
    'SUCCESS',
    'FAILED'
);


ALTER TYPE "public"."status_enum" OWNER TO "postgres";


CREATE TYPE "public"."status_values_enum" AS ENUM (
    'ACTIVE',
    'SUSPENDED',
    'SUSPENDED_BY_ORG',
    'SUSPENDED_BY_ADMIN'
);


ALTER TYPE "public"."status_values_enum" OWNER TO "postgres";


CREATE TYPE "public"."subscription_status_enum" AS ENUM (
    'PENDING',
    'ACTIVE',
    'CANCELLED',
    'EXPIRED'
);


ALTER TYPE "public"."subscription_status_enum" OWNER TO "postgres";


CREATE TYPE "public"."ticket_priority_enum" AS ENUM (
    'LOW',
    'MEDIUM',
    'HIGH',
    'URGENT'
);


ALTER TYPE "public"."ticket_priority_enum" OWNER TO "postgres";


CREATE TYPE "public"."ticket_status_enum" AS ENUM (
    'OPEN',
    'PENDING',
    'RESOLVED',
    'CLOSED'
);


ALTER TYPE "public"."ticket_status_enum" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_conversation_with_metadata"("p_conversation_id" "uuid", "p_team_id" "uuid", "p_chatbot_script_id" "uuid", "p_visitor_id" "text", "p_ip_address" "inet" DEFAULT NULL::"inet", "p_user_agent" "text" DEFAULT NULL::"text", "p_browser" "text" DEFAULT NULL::"text", "p_os" "text" DEFAULT NULL::"text", "p_device_type" "text" DEFAULT NULL::"text", "p_country" "text" DEFAULT NULL::"text", "p_city" "text" DEFAULT NULL::"text", "p_timezone" "text" DEFAULT NULL::"text", "p_referrer_url" "text" DEFAULT NULL::"text", "p_utm_source" "text" DEFAULT NULL::"text", "p_utm_medium" "text" DEFAULT NULL::"text", "p_utm_campaign" "text" DEFAULT NULL::"text", "p_custom" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_conversation conversations%ROWTYPE;
  v_created boolean := false;
BEGIN
  BEGIN
    INSERT INTO conversations (
      id, team_id, chatbot_script_id, visitor_id, status, visibility, channel
    )
    VALUES (
      p_conversation_id, p_team_id, p_chatbot_script_id, p_visitor_id,
      'open', 'public', 'web'
    )
    RETURNING * INTO v_conversation;

    INSERT INTO conversation_metadata (
      conversation_id, ip_address, user_agent, browser, os, device_type,
      country, city, timezone, referrer_url, utm_source, utm_medium,
      utm_campaign, custom
    )
    VALUES (
      p_conversation_id, p_ip_address, p_user_agent, p_browser, p_os,
      p_device_type, p_country, p_city, p_timezone, p_referrer_url,
      p_utm_source, p_utm_medium, p_utm_campaign, COALESCE(p_custom, '{}'::jsonb)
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
$$;


ALTER FUNCTION "public"."create_conversation_with_metadata"("p_conversation_id" "uuid", "p_team_id" "uuid", "p_chatbot_script_id" "uuid", "p_visitor_id" "text", "p_ip_address" "inet", "p_user_agent" "text", "p_browser" "text", "p_os" "text", "p_device_type" "text", "p_country" "text", "p_city" "text", "p_timezone" "text", "p_referrer_url" "text", "p_utm_source" "text", "p_utm_medium" "text", "p_utm_campaign" "text", "p_custom" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_team_ticket_number"("p_team_id" "uuid", "p_leading" integer DEFAULT 5) RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $_$
DECLARE
  v_prefix text;
  v_start  bigint;
  v_number bigint;
BEGIN
  SELECT
    COALESCE(
      NULLIF(
        regexp_replace(TRIM(customer_service_config->'general'->>'ticketPrefix'), '-+$', ''),
        ''
      ),
      'TKT'
    ),
    COALESCE(NULLIF(customer_service_config->'general'->>'ticketStart', '')::bigint, 1000)
  INTO v_prefix, v_start
  FROM public.teams
  WHERE id = p_team_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team % not found.', p_team_id;
  END IF;

  INSERT INTO public.team_ticket_counters (team_id, next_number)
  VALUES (p_team_id, v_start)
  ON CONFLICT (team_id) DO NOTHING;

  UPDATE public.team_ticket_counters
  SET next_number = next_number + 1
  WHERE team_id = p_team_id
  RETURNING next_number - 1 INTO v_number;

  IF p_leading IS NULL OR p_leading < 1 THEN
    p_leading := 5;
  END IF;

  RETURN format('%s-%s', v_prefix, LPAD(v_number::text, p_leading, '0'));
END;
$_$;


ALTER FUNCTION "public"."create_team_ticket_number"("p_team_id" "uuid", "p_leading" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."external_api_connection_context"("p_connection_id" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT jsonb_build_object(
    'baseUrl', c.base_url,
    'authType', c.auth_type,
    'authHeader', c.auth_header,
    'isActive', c.is_active,
    'teamId', c.team_id,
    'authValue', s.decrypted_secret
  )
  FROM public.external_api_connections c
  LEFT JOIN vault.decrypted_secrets s
    ON s.name = 'external_api_' || c.team_id::text || '_' || c.id::text
  WHERE c.id = p_connection_id
$$;


ALTER FUNCTION "public"."external_api_connection_context"("p_connection_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
insert into public.profiles (id, full_name, phone, country)
values (new.id,
new.raw_user_meta_data->>'full_name',
new.raw_user_meta_data->>'phone',
new.raw_user_meta_data->>'country');
return new;
end;
$$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."log_ticket_changes"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
DECLARE
  v_actor uuid      := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  v_actor_type text := CASE WHEN v_actor IS NOT NULL THEN 'agent' ELSE 'system' END;
  v_ip text         := NULLIF(current_setting('app.ip_address', true), '');
  v_ua text         := NULLIF(current_setting('app.user_agent', true), '');
  v_agent_name text;
  v_reason text;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'CLOSED' THEN
      v_reason := COALESCE(
        NULLIF(NEW.metadata->>'closingReason', ''),
        (SELECT label FROM public.ticket_closing_reasons
         WHERE id = NEW.closing_reason_id)
      );
      INSERT INTO public.ticket_timeline_events
        (ticket_id, team_id, event_type, actor_id, actor_type, description,
         metadata, ip_address, user_agent)
      VALUES (
        NEW.id, NEW.team_id, 'closed', v_actor, v_actor_type,
        CASE
          WHEN v_reason IS NULL THEN 'Ticket closed'
          ELSE format('Ticket closed (%s)', v_reason)
        END,
        jsonb_build_object('old_status', OLD.status, 'closingReason', v_reason),
        v_ip, v_ua
      );
    ELSIF OLD.status IN ('CLOSED', 'RESOLVED')
      AND NEW.status IN ('OPEN', 'PENDING') THEN
      INSERT INTO public.ticket_timeline_events
        (ticket_id, team_id, event_type, actor_id, actor_type, description,
         metadata, ip_address, user_agent)
      VALUES (
        NEW.id, NEW.team_id, 'reopened', v_actor, v_actor_type,
        'Ticket reopened',
        jsonb_build_object('old_status', OLD.status, 'new_status', NEW.status),
        v_ip, v_ua
      );
    ELSE
      INSERT INTO public.ticket_timeline_events
        (ticket_id, team_id, event_type, actor_id, actor_type, description,
         metadata, ip_address, user_agent)
      VALUES (
        NEW.id, NEW.team_id, 'status_changed', v_actor, v_actor_type,
        format('Status changed to %s', NEW.status),
        jsonb_build_object('old_status', OLD.status, 'new_status', NEW.status),
        v_ip, v_ua
      );
    END IF;
  END IF;

  IF NEW.priority IS DISTINCT FROM OLD.priority THEN
    INSERT INTO public.ticket_timeline_events
      (ticket_id, team_id, event_type, actor_id, actor_type, description,
       metadata, ip_address, user_agent)
    VALUES (
      NEW.id, NEW.team_id, 'priority_changed', v_actor, v_actor_type,
      format('Priority changed to %s', NEW.priority),
      jsonb_build_object('old_priority', OLD.priority, 'new_priority', NEW.priority),
      v_ip, v_ua
    );
  END IF;

  IF NEW.assigned_agent_id IS DISTINCT FROM OLD.assigned_agent_id THEN
    IF NEW.assigned_agent_id IS NULL THEN
      INSERT INTO public.ticket_timeline_events
        (ticket_id, team_id, event_type, actor_id, actor_type, description,
         metadata, ip_address, user_agent)
      VALUES (
        NEW.id, NEW.team_id, 'assigned', v_actor, v_actor_type,
        'Unassigned', '{}'::jsonb, v_ip, v_ua
      );
    ELSE
      SELECT COALESCE(NULLIF(TRIM(display_name), ''), email_id)
      INTO v_agent_name
      FROM public.user_profile
      WHERE id = NEW.assigned_agent_id;

      INSERT INTO public.ticket_timeline_events
        (ticket_id, team_id, event_type, actor_id, actor_type, description,
         metadata, ip_address, user_agent)
      VALUES (
        NEW.id, NEW.team_id, 'assigned', v_actor, v_actor_type,
        format('Assigned to %s', COALESCE(v_agent_name, 'agent')),
        jsonb_build_object('assigned_agent_id', NEW.assigned_agent_id),
        v_ip, v_ua
      );
    END IF;
  END IF;

  IF NEW.is_deleted = true AND OLD.is_deleted = false THEN
    INSERT INTO public.ticket_timeline_events
      (ticket_id, team_id, event_type, actor_id, actor_type, description,
       metadata, ip_address, user_agent)
    VALUES (
      NEW.id, NEW.team_id, 'deleted', v_actor, v_actor_type,
      'Ticket deleted', '{}'::jsonb, v_ip, v_ua
    );
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."log_ticket_changes"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."log_ticket_comment"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
DECLARE
  v_team uuid;
  v_actor uuid := COALESCE(
    NEW.author_id,
    NULLIF(current_setting('app.actor_id', true), '')::uuid
  );
BEGIN
  SELECT team_id INTO v_team FROM public.tickets WHERE id = NEW.ticket_id;
  IF v_team IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.ticket_timeline_events
    (ticket_id, team_id, event_type, actor_id, actor_type, description,
     metadata, ip_address, user_agent)
  VALUES (
    NEW.ticket_id,
    v_team,
    'comment_added',
    v_actor,
    COALESCE(
      NULLIF(NEW.author_type, ''),
      CASE WHEN v_actor IS NULL THEN 'system' ELSE 'agent' END
    ),
    CASE WHEN NEW.is_internal THEN 'Internal note added' ELSE 'Comment added' END,
    '{}'::jsonb,
    NULLIF(current_setting('app.ip_address', true), ''),
    NULLIF(current_setting('app.user_agent', true), '')
  );
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."log_ticket_comment"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."log_ticket_creation"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
DECLARE
  v_actor uuid    := NULLIF(current_setting('app.actor_id', true), '')::uuid;
  v_by_ai boolean := COALESCE(NEW.metadata->>'createdByAi', 'false') = 'true';
BEGIN
  INSERT INTO public.ticket_timeline_events
    (ticket_id, team_id, event_type, actor_id, actor_type, description,
     metadata, ip_address, user_agent)
  VALUES (
    NEW.id,
    NEW.team_id,
    'created',
    v_actor,
    CASE
      WHEN v_by_ai THEN 'ai'
      WHEN v_actor IS NOT NULL THEN 'agent'
      ELSE 'system'
    END,
    CASE WHEN v_by_ai THEN 'Ticket created by AI' ELSE 'Ticket created' END,
    jsonb_build_object(
      'reference', NEW.reference,
      'status', NEW.status,
      'priority', NEW.priority,
      'source', NEW.source
    ),
    NULLIF(current_setting('app.ip_address', true), ''),
    NULLIF(current_setting('app.user_agent', true), '')
  );
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."log_ticket_creation"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."match_knowledge_chunks"("p_team_id" "uuid", "p_embedding" "extensions"."vector", "p_threshold" double precision, "p_match_count" integer, "p_content_type" "text" DEFAULT NULL::"text") RETURNS TABLE("id" "uuid", "content" "text", "display_data" "jsonb", "source_label" "text", "similarity" double precision, "cta_url" "text", "image_url" "text")
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public', 'extensions'
    AS $$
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
$$;


ALTER FUNCTION "public"."match_knowledge_chunks"("p_team_id" "uuid", "p_embedding" "extensions"."vector", "p_threshold" double precision, "p_match_count" integer, "p_content_type" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rls_auto_enable"() RETURNS "event_trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


ALTER FUNCTION "public"."rls_auto_enable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_ticket_first_response_from_comment"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
BEGIN
  IF NEW.author_type = 'agent' AND NEW.is_internal = false THEN
    UPDATE public.tickets
      SET first_response_at = COALESCE(first_response_at, NEW.created_at)
    WHERE id = NEW.ticket_id
      AND first_response_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."set_ticket_first_response_from_comment"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_ticket_first_response_from_message"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
BEGIN
  IF lower(NEW.sender_type) = 'agent' AND NEW.is_internal = false THEN
    UPDATE public.tickets
      SET first_response_at = COALESCE(first_response_at, NEW.created_at)
    WHERE conversation_id = NEW.conversation_id
      AND first_response_at IS NULL
      AND is_deleted = false;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."set_ticket_first_response_from_message"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_ticket_reference"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
BEGIN
  IF NEW.reference IS NULL OR TRIM(NEW.reference) = '' THEN
    NEW.reference := public.create_team_ticket_number(NEW.team_id);
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."set_ticket_reference"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_ticket_sla_deadlines"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
DECLARE
  v_sla     jsonb;
  v_fr_min  integer;
  v_res_min integer;
  v_created timestamptz := COALESCE(NEW.created_at, now());
BEGIN
  SELECT customer_service_config #> '{general,slaTargets}' -> NEW.priority::text
    INTO v_sla
  FROM public.teams
  WHERE id = NEW.team_id;

  IF v_sla IS NOT NULL THEN
    v_fr_min  := NULLIF(v_sla ->> 'firstResponseMinutes', '')::integer;
    v_res_min := NULLIF(v_sla ->> 'resolutionMinutes', '')::integer;
  END IF;

  IF NEW.first_response_due_at IS NULL
     AND v_fr_min IS NOT NULL AND v_fr_min > 0 THEN
    NEW.first_response_due_at := v_created + make_interval(mins => v_fr_min);
  END IF;

  IF NEW.resolution_due_at IS NULL
     AND v_res_min IS NOT NULL AND v_res_min > 0 THEN
    NEW.resolution_due_at := v_created + make_interval(mins => v_res_min);
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."set_ticket_sla_deadlines"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."set_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."webhook_delivery_context"("p_webhook_id" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT jsonb_build_object(
    'url', w.url,
    'isActive', w.is_active,
    'teamId', w.team_id,
    'secret', s.decrypted_secret
  )
  FROM public.webhooks w
  LEFT JOIN vault.decrypted_secrets s
    ON s.name = 'webhook_' || w.team_id::text || '_' || w.id::text
  WHERE w.id = p_webhook_id
$$;


ALTER FUNCTION "public"."webhook_delivery_context"("p_webhook_id" "uuid") OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."addon_pricing" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "addon_code" "text" NOT NULL,
    "kind" "text" NOT NULL,
    "amount" numeric(20,4) NOT NULL,
    "stripe_product_id" "text",
    "stripe_price_id" "text",
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "credits" integer,
    "label" "text" NOT NULL,
    CONSTRAINT "addon_pricing_kind_check" CHECK (("kind" = ANY (ARRAY['one_time'::"text", 'recurring'::"text"])))
);


ALTER TABLE "public"."addon_pricing" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."admin_users" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "email" "text" NOT NULL,
    "display_name" "text",
    "status" "text" DEFAULT 'INVITED'::"text" NOT NULL,
    "is_super_admin" boolean DEFAULT false NOT NULL,
    "auth_id" "uuid",
    "invited_by" "uuid",
    "invited_at" timestamp with time zone,
    "accepted_at" timestamp with time zone,
    "last_login_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "can_access_main" boolean DEFAULT true NOT NULL,
    "can_access_affiliate" boolean DEFAULT false NOT NULL
);


ALTER TABLE "public"."admin_users" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_group_members" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "agent_group_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone
);


ALTER TABLE "public"."agent_group_members" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_groups" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "display_name" "extensions"."citext" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "channels" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "label_ids" "uuid"[] DEFAULT '{}'::"uuid"[] NOT NULL
);


ALTER TABLE "public"."agent_groups" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."ai_answer_cache" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "question_hash" "text" NOT NULL,
    "question_text" "text" NOT NULL,
    "answer_text" "text" NOT NULL,
    "language" "text" DEFAULT 'en'::"text" NOT NULL,
    "embedding" "extensions"."vector"(768),
    "hit_count" integer DEFAULT 0 NOT NULL,
    "last_used_at" timestamp with time zone,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone
);


ALTER TABLE "public"."ai_answer_cache" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."alerts" (
    "id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "type" "public"."alert_type_enum" NOT NULL,
    "severity" "public"."alert_severity_enum" DEFAULT 'INFO'::"public"."alert_severity_enum" NOT NULL,
    "title" "text" NOT NULL,
    "body" "text",
    "conversation_id" "uuid",
    "ticket_id" "uuid",
    "contact_id" "uuid",
    "is_read" boolean DEFAULT false NOT NULL,
    "read_at" timestamp with time zone,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."alerts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."announcements" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "type" "text" DEFAULT 'BANNER'::"text" NOT NULL,
    "title" "text",
    "body" "text",
    "image_url" "text",
    "link_url" "text",
    "link_label" "text",
    "bg_color" "text",
    "dismissible" boolean DEFAULT true NOT NULL,
    "is_active" boolean DEFAULT false NOT NULL,
    "starts_at" timestamp with time zone,
    "ends_at" timestamp with time zone,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone
);


ALTER TABLE "public"."announcements" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."api_keys" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "prefix" "text" NOT NULL,
    "last_four" "text" NOT NULL,
    "key_hash" "text" NOT NULL,
    "scope" "text" DEFAULT 'read'::"text" NOT NULL,
    "created_by" "uuid",
    "last_used_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL
);


ALTER TABLE "public"."api_keys" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."audit_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "org_id" "uuid",
    "actor_id" "uuid",
    "actor_name" "text",
    "action" "text" NOT NULL,
    "label" "text" NOT NULL,
    "category" "text" DEFAULT 'General'::"text" NOT NULL,
    "detail" "text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."audit_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."audit_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "website_url" "text" NOT NULL,
    "email" "text",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "score" integer,
    "report_url" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."audit_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."campaign_recipients" (
    "id" "uuid" NOT NULL,
    "campaign_id" "uuid" NOT NULL,
    "contact_id" "uuid",
    "to_address" "text" NOT NULL,
    "status" "text" DEFAULT 'queued'::"text" NOT NULL,
    "error" "text",
    "sent_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."campaign_recipients" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."campaigns" (
    "id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "channel" "public"."campaign_channel_enum" NOT NULL,
    "status" "public"."campaign_status_enum" DEFAULT 'DRAFT'::"public"."campaign_status_enum" NOT NULL,
    "subject" "text",
    "body" "text" NOT NULL,
    "audience_filter" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "stats" "jsonb" DEFAULT '{"sent": 0, "total": 0, "failed": 0, "opened": 0, "clicked": 0, "delivered": 0}'::"jsonb" NOT NULL,
    "scheduled_at" timestamp with time zone,
    "sent_at" timestamp with time zone,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "is_deleted" boolean DEFAULT false NOT NULL,
    "deleted_at" timestamp with time zone
);


ALTER TABLE "public"."campaigns" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."canned_responses" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "shortcut" "text" NOT NULL,
    "title" "text" NOT NULL,
    "content" "text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "is_deleted" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_at" timestamp with time zone
);


ALTER TABLE "public"."canned_responses" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."channel_connections" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "channel" "text" NOT NULL,
    "external_id" "text" NOT NULL,
    "display_name" "text",
    "is_active" boolean DEFAULT true NOT NULL,
    "credentials" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "auth_provider" "text" DEFAULT 'manual'::"text" NOT NULL,
    "nango_connection_id" "text",
    "nango_provider_config_key" "text",
    "waba_id" "text",
    "provisioning_ref" "text",
    "token_expires_at" timestamp with time zone,
    CONSTRAINT "channel_connections_auth_provider_check" CHECK (("auth_provider" = ANY (ARRAY['manual'::"text", 'nango'::"text", 'dualhook'::"text", 'meta_embedded'::"text"])))
);


ALTER TABLE "public"."channel_connections" OWNER TO "postgres";


COMMENT ON COLUMN "public"."channel_connections"."credentials" IS 'Masked display map only ({"accessToken": "…abcd"}). Real provider tokens live in Supabase Vault under channel_<team_id>_<connection_id>.';


COMMENT ON COLUMN "public"."channel_connections"."metadata" IS 'Audit metadata per operation: {created|updated: {ipAddress, userAgent, location: {city, country}}} — stamped by lib/audit/metadata.ts on every change to this row.';


COMMENT ON COLUMN "public"."channel_connections"."auth_provider" IS 'How the provider token was obtained / who manages it: manual (hand-entered), nango (IG/FB OAuth via Nango), dualhook (WhatsApp onboarded + token-managed by Dualhook), meta_embedded (WhatsApp via our own Meta Embedded Signup app). The real token always lives in Supabase Vault; the chat worker reads only Vault.';


COMMENT ON COLUMN "public"."channel_connections"."nango_connection_id" IS 'Nango connection id — join key used by /api/nango/webhook to re-mirror a refreshed token into Vault. NULL for manual connections.';


COMMENT ON COLUMN "public"."channel_connections"."nango_provider_config_key" IS 'Nango integration key the connection belongs to (e.g. instagram, facebook).';


COMMENT ON COLUMN "public"."channel_connections"."waba_id" IS 'WhatsApp Business Account id. Migration-invariant anchor: dualhook -> meta_embedded keeps the same waba_id and external_id (phone_number_id).';


COMMENT ON COLUMN "public"."channel_connections"."provisioning_ref" IS 'Connection id inside the provisioning system (e.g. Dualhook connectionId) - join key for lifecycle webhooks and reveal-secrets. NULL for manual/meta_embedded.';


COMMENT ON COLUMN "public"."channel_connections"."token_expires_at" IS 'When the Vault-stored access token expires, if it does. Drives the refresh sweep for dualhook rows; NULL for long-lived tokens (manual/meta_embedded).';


CREATE TABLE IF NOT EXISTS "public"."chatbot_scripts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "widget_token" "text" NOT NULL,
    "allowed_domains" "text"[],
    "collect_user_info" boolean DEFAULT false NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "contact_collection_config" "jsonb",
    "appearance" "jsonb",
    "white_label" "jsonb"
);


ALTER TABLE "public"."chatbot_scripts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."contacts" (
    "id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "name" "text",
    "email" "extensions"."citext",
    "phone" "text",
    "country_code" "text",
    "country" "text",
    "channel" "text",
    "chatwoot_contact_id" bigint,
    "notes" "text",
    "tags" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "last_contacted_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "is_deleted" boolean DEFAULT false NOT NULL,
    "deleted_at" timestamp with time zone,
    "external_user_id" "text",
    "verified_user_id" "text",
    "identity_verified" boolean DEFAULT false NOT NULL
);


ALTER TABLE "public"."contacts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."conversation_agents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "conversation_id" "uuid" NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "assigned_by" "uuid",
    "assigned_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "unassigned_at" timestamp with time zone,
    "escalation_summary" "text",
    "escalation_reason" "text",
    "escalation_confidence" smallint,
    "escalated_at" timestamp with time zone
);


ALTER TABLE "public"."conversation_agents" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."conversation_labels" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "color" "text" DEFAULT '#1A35D8'::"text" NOT NULL,
    "ai_hint" "text",
    "is_active" boolean DEFAULT true NOT NULL,
    "is_deleted" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_at" timestamp with time zone,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "updated_by" "uuid",
    "deleted_at" timestamp with time zone,
    "deleted_by" "uuid"
);


ALTER TABLE "public"."conversation_labels" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."conversation_memory" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "conversation_id" "uuid" NOT NULL,
    "summary" "text",
    "updated_at" timestamp with time zone,
    "message_count" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "conversation_summaries_message_count_check" CHECK (("message_count" >= 0))
);


ALTER TABLE "public"."conversation_memory" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."conversation_metadata" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "conversation_id" "uuid" NOT NULL,
    "ip_address" "inet",
    "user_agent" "text",
    "browser" "text",
    "os" "text",
    "device_type" "text",
    "country" "text",
    "city" "text",
    "timezone" "text",
    "referrer_url" "text",
    "utm_source" "text",
    "utm_medium" "text",
    "utm_campaign" "text",
    "custom" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    CONSTRAINT "conversation_metadata_device_type_check" CHECK (("device_type" = ANY (ARRAY['desktop'::"text", 'mobile'::"text", 'tablet'::"text", 'unknown'::"text"])))
);


ALTER TABLE "public"."conversation_metadata" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."conversations" (
    "id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "contact_id" "uuid",
    "chatbot_script_id" "uuid",
    "assigned_agent_id" "uuid",
    "visitor_id" "text",
    "status" "text" NOT NULL,
    "visibility" "text" DEFAULT 'public'::"text" NOT NULL,
    "channel" "text" NOT NULL,
    "script_version" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "guest_email" "text",
    "escalation_summary" "text",
    "escalation_reason" "text",
    "escalation_confidence" numeric,
    "escalated_at" timestamp with time zone,
    "assignment_status" "public"."assignment_status_enum" DEFAULT 'none'::"public"."assignment_status_enum" NOT NULL,
    "last_read_at" timestamp with time zone,
    "ai_enabled" boolean DEFAULT true NOT NULL
);


ALTER TABLE "public"."conversations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."coupon_redemptions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "coupon_id" "uuid" NOT NULL,
    "org_id" "uuid",
    "customer_email" "text",
    "amount_discounted" numeric(20,4) DEFAULT 0 NOT NULL,
    "revenue_generated" numeric(20,4) DEFAULT 0 NOT NULL,
    "currency" "text" DEFAULT 'USD'::"text" NOT NULL,
    "stripe_event_id" "text",
    "redeemed_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."coupon_redemptions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."coupons" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "code" "text" NOT NULL,
    "name" "text",
    "discount_type" "text" DEFAULT 'PERCENT'::"text" NOT NULL,
    "discount_value" numeric(20,4) DEFAULT 0 NOT NULL,
    "currency" "text" DEFAULT 'USD'::"text" NOT NULL,
    "scope" "text" DEFAULT 'ALL'::"text" NOT NULL,
    "plan_id" "text",
    "max_redemptions" integer,
    "per_customer_limit" integer DEFAULT 1 NOT NULL,
    "starts_at" timestamp with time zone,
    "expires_at" timestamp with time zone,
    "is_active" boolean DEFAULT true NOT NULL,
    "redemption_count" integer DEFAULT 0 NOT NULL,
    "stripe_coupon_id" "text",
    "stripe_promotion_code_id" "text",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone
);


ALTER TABLE "public"."coupons" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."credit_usage" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" NOT NULL,
    "team_id" "uuid",
    "action" "text" DEFAULT 'chat_reply'::"text" NOT NULL,
    "credits" integer DEFAULT 1 NOT NULL,
    "conversation_id" "uuid",
    "review_id" "uuid",
    "from_cache" boolean DEFAULT false NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "input_tokens" integer DEFAULT 0 NOT NULL,
    "output_tokens" integer DEFAULT 0 NOT NULL,
    "thinking_tokens" integer DEFAULT 0 NOT NULL,
    "total_tokens" integer GENERATED ALWAYS AS ((("input_tokens" + "output_tokens") + "thinking_tokens")) STORED,
    "ai_model" "text",
    "ai_family" "text",
    "token_credits" integer GENERATED ALWAYS AS (
CASE
    WHEN ("action" = 'voice_reply'::"text") THEN (GREATEST("ceil"((((("input_tokens" + "output_tokens") + "thinking_tokens"))::numeric / 1000.0)), (15)::numeric))::integer
    ELSE ("ceil"((((("input_tokens" + "output_tokens") + "thinking_tokens"))::numeric / 1000.0)))::integer
END) STORED,
    "ref_row_id" "uuid"
);


ALTER TABLE "public"."credit_usage" OWNER TO "postgres";


COMMENT ON COLUMN "public"."credit_usage"."ref_row_id" IS 'Source row the tokens were consumed for. knowledge_extraction → knowledge_document_chunks.id of the uploaded file / crawled link anchor row. NULL for chat/review rows (they use conversation_id / review_id). No FK on purpose: generic across audit actions and survives hard deletes.';


CREATE TABLE IF NOT EXISTS "public"."external_api_connections" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "base_url" "text" NOT NULL,
    "auth_type" "text" DEFAULT 'NONE'::"text" NOT NULL,
    "auth_value" "text",
    "auth_header" "text",
    "description" "text",
    "is_active" boolean DEFAULT true NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL
);


ALTER TABLE "public"."external_api_connections" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."extra_business_subscriptions" (
    "subscription_id" "text" NOT NULL,
    "org_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."extra_business_subscriptions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."integration_providers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "key" "text" NOT NULL,
    "category" "text" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text" NOT NULL,
    "plan_permission_key" "text",
    "channel_key" "text",
    "connect_spec" "jsonb",
    "availability" "text" DEFAULT 'available'::"text" NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "is_enabled" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "auth_mode" "text" DEFAULT 'manual'::"text" NOT NULL,
    "auth_config" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    CONSTRAINT "integration_providers_auth_mode_check" CHECK (("auth_mode" = ANY (ARRAY['manual'::"text", 'nango'::"text", 'dualhook'::"text", 'meta_embedded'::"text"]))),
    CONSTRAINT "integration_providers_availability_check" CHECK (("availability" = ANY (ARRAY['available'::"text", 'unavailable'::"text", 'coming_soon'::"text"])))
);


ALTER TABLE "public"."integration_providers" OWNER TO "postgres";


COMMENT ON TABLE "public"."integration_providers" IS 'Catalog of integration cards shown on Settings → Integrations. Read by lib/integrations/catalog.ts (static fallback when empty).';


COMMENT ON COLUMN "public"."integration_providers"."auth_mode" IS 'How a connection is established for this provider: manual (hand-entered), nango (hosted OAuth), dualhook (one-click onboarding), meta_embedded (our own Meta Embedded Signup app). Replaces the hardcoded CHANNEL_OAUTH map.';


COMMENT ON COLUMN "public"."integration_providers"."auth_config" IS 'Mechanism-specific settings. providerConfigKey (Nango integration key) is SERVER-ONLY and never sent to the client; env NANGO_PROVIDER_CONFIG_<CHANNEL> overrides it. buttonLabel / targetNoun are client-safe dialog copy.';


CREATE SEQUENCE IF NOT EXISTS "public"."invoice_number_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."invoice_number_seq" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."invoices" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" NOT NULL,
    "invoice_number" "text" NOT NULL,
    "kind" "text" DEFAULT 'plan'::"text" NOT NULL,
    "plan_id" "text",
    "subscription_id" "text",
    "skipcash_payment_id" "text",
    "transaction_id" "text",
    "status" "public"."payment_status_enum" DEFAULT 'PAID'::"public"."payment_status_enum" NOT NULL,
    "currency" "text" DEFAULT 'USD'::"text" NOT NULL,
    "subtotal" numeric(20,4) DEFAULT 0 NOT NULL,
    "discount" numeric(20,4) DEFAULT 0 NOT NULL,
    "total" numeric(20,4) DEFAULT 0 NOT NULL,
    "line_items" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "bill_to" "jsonb",
    "period_start" "date",
    "period_end" "date",
    "card_brand" "text",
    "card_last4" "text",
    "issued_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "conversion_rate" numeric(20,4) DEFAULT 1 NOT NULL,
    "charged_amount" numeric(20,4),
    "charged_currency" "text",
    "coupon_code" "text",
    "coupon_discount" "text"
);


ALTER TABLE "public"."invoices" OWNER TO "postgres";


COMMENT ON TABLE "public"."invoices" IS 'Invoices issued by the app on every successful SkipCash payment (SkipCash has no invoice API). Amounts/line items are snapshots.';


COMMENT ON COLUMN "public"."invoices"."conversion_rate" IS 'USD→settlement-currency rate used for this charge. Audit only; invoices display in USD.';


COMMENT ON COLUMN "public"."invoices"."charged_amount" IS 'Amount the payment gateway actually charged, in charged_currency. Audit only.';


COMMENT ON COLUMN "public"."invoices"."charged_currency" IS 'Currency the gateway settled in (QAR for SkipCash). Audit only; invoices display in USD.';


COMMENT ON COLUMN "public"."invoices"."coupon_code" IS 'Coupon code applied to this charge (first payment only). Amount off is in `discount`.';


COMMENT ON COLUMN "public"."invoices"."coupon_discount" IS 'Human-readable coupon terms shown on the receipt, e.g. "20% off" or "$10.00 off".';


CREATE TABLE IF NOT EXISTS "public"."knowledge_document_chunks" (
    "id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "source_label" "uuid",
    "uploaded_content" "jsonb",
    "file_path" "text",
    "file_meta" "jsonb",
    "display_data" "jsonb",
    "embedding" "extensions"."vector"(768),
    "doc_tag" "public"."knowledge_doc_tag" NOT NULL,
    "approval_status" "public"."approval_status" DEFAULT 'PROCESSING'::"public"."approval_status" NOT NULL,
    "job_status" "public"."status_enum" DEFAULT 'PENDING'::"public"."status_enum" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "is_deleted" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "deleted_at" timestamp with time zone,
    "job_completed_at" timestamp with time zone,
    "created_by" "uuid",
    "updated_by" "uuid",
    "deleted_by" "uuid",
    "file_ref_id" "uuid",
    "chunk_index" integer,
    "content" "text",
    "image_url" "text",
    "offer" "jsonb",
    "cta_url" "text",
    "extracted_content_type" "text" DEFAULT 'faq'::"text",
    "error_details" "jsonb",
    "summary_ai_metadata" "jsonb",
    "file_size_bytes" bigint DEFAULT 0 NOT NULL,
    "start_date" "date",
    "end_date" "date"
);


ALTER TABLE "public"."knowledge_document_chunks" OWNER TO "postgres";


COMMENT ON COLUMN "public"."knowledge_document_chunks"."uploaded_content" IS 'Per-kind structured metadata envelope: { title, desc, error? }. Meaning varies by doc_tag — FAQ: title=question, desc=answer (the combined retrievable "Q:/A:" text lives in content); REFLINK: title=target URL to crawl (pipeline input), desc=short description; FILE: title=original file name; IMAGE: title=item name, desc=description; PROMO/UPSELL: title=offer name, desc=offer description; TEXT: title=the literal label "Knowledge text". error = indexer failure reason (mirrors error_details.message), surfaced in the dashboard''s Failed popover. The retrievable text the AI reads always lives in the content column, never here.';


CREATE TABLE IF NOT EXISTS "public"."knowledge_labels" (
    "id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "label" "text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "is_deleted" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid" NOT NULL,
    "updated_at" timestamp with time zone,
    "deleted_at" timestamp with time zone,
    "deleted_by" "uuid"
);


ALTER TABLE "public"."knowledge_labels" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."message_attachments" (
    "id" "uuid" NOT NULL,
    "message_id" "uuid" NOT NULL,
    "file_path" "text" NOT NULL,
    "file_name" "text" NOT NULL,
    "mime_type" "text" NOT NULL,
    "file_size" integer NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone NOT NULL
);


ALTER TABLE "public"."message_attachments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."messages" (
    "id" "uuid" NOT NULL,
    "conversation_id" "uuid" NOT NULL,
    "sender_id" "uuid",
    "reply_to_id" "uuid",
    "sender_type" "text" NOT NULL,
    "content" "text" NOT NULL,
    "is_internal" boolean DEFAULT false NOT NULL,
    "input_token" integer DEFAULT 0 NOT NULL,
    "output_token" integer DEFAULT 0 NOT NULL,
    "thinking_token" integer DEFAULT 0 NOT NULL,
    "ai_family" "text",
    "ai_model" "text",
    "rating" smallint,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "messages_rating_check" CHECK ("rating" IN (-1, 1))
);


ALTER TABLE "public"."messages" OWNER TO "postgres";

COMMENT ON COLUMN "public"."messages"."rating" IS 'Visitor feedback on a bot reply: 1 = like, -1 = dislike, NULL = not rated. Written by the widget worker (POST /widget/message-feedback); shown to agents in the inbox.';


CREATE TABLE IF NOT EXISTS "public"."organization_subscriptions" (
    "id" "uuid" NOT NULL,
    "org_id" "uuid" NOT NULL,
    "plan_id" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "subscription_id" "text",
    "payment_status" "public"."payment_status_enum" DEFAULT 'PENDING'::"public"."payment_status_enum",
    "subscription_status" "public"."subscription_status_enum" DEFAULT 'PENDING'::"public"."subscription_status_enum",
    "request_payload" "jsonb",
    "pg_response" "jsonb",
    "webhook_payload" "jsonb",
    "amount" numeric(20,4) DEFAULT '0'::numeric NOT NULL,
    "conversion_rate" numeric(20,4) DEFAULT '1'::numeric NOT NULL,
    "currency" "text" DEFAULT 'USD'::"text" NOT NULL,
    "starts_at" "date" NOT NULL,
    "ends_at" "date" NOT NULL,
    "cancelled_at" timestamp with time zone,
    "cancelled_response_obj" "jsonb",
    "kind" "text" NOT NULL,
    "tier" "text",
    "billing_interval" "text" DEFAULT 'monthly'::"text" NOT NULL,
    "next_charge_at" "date",
    "failed_attempts" smallint DEFAULT 0 NOT NULL,
    "pending_plan_id" "text",
    "cancel_at_period_end" boolean DEFAULT false NOT NULL,
    "charged_amount" numeric(20,4),
    "charged_currency" "text",
    "coupon_id" "uuid",
    "coupon_code" "text",
    "coupon_discount" numeric(20,4)
);


ALTER TABLE "public"."organization_subscriptions" OWNER TO "postgres";


COMMENT ON COLUMN "public"."organization_subscriptions"."billing_interval" IS '"monthly" | "yearly". Yearly charges the 12-month price and grants 14 months of service.';


COMMENT ON COLUMN "public"."organization_subscriptions"."next_charge_at" IS 'Next date the billing cron charges this subscription via SkipCash MIT; null for one-time kinds.';


COMMENT ON COLUMN "public"."organization_subscriptions"."pending_plan_id" IS 'Plan downgrades take effect at the next renewal: the cron switches plan_id to this before charging.';


COMMENT ON COLUMN "public"."organization_subscriptions"."charged_amount" IS 'Amount the payment gateway actually charged (last successful charge), in charged_currency. Audit only; tenant-facing amounts are USD.';


COMMENT ON COLUMN "public"."organization_subscriptions"."charged_currency" IS 'Currency the gateway settled in (QAR for SkipCash). Audit only; tenant-facing amounts are USD.';


COMMENT ON COLUMN "public"."organization_subscriptions"."coupon_id" IS 'coupons.id applied at the first checkout (audit; no FK so coupon deletion keeps the trail).';


COMMENT ON COLUMN "public"."organization_subscriptions"."coupon_code" IS 'Coupon code applied at the first checkout (audit snapshot).';


COMMENT ON COLUMN "public"."organization_subscriptions"."coupon_discount" IS 'USD discount applied to the FIRST charge only; renewals bill full catalog price.';


CREATE TABLE IF NOT EXISTS "public"."organizations" (
    "id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "updated_at" timestamp with time zone,
    "queue_response" "jsonb",
    "queue_job_status" "public"."status_enum" DEFAULT 'PENDING'::"public"."status_enum" NOT NULL,
    "org_plan_id" "text" DEFAULT 'free'::"text" NOT NULL,
    "owner_id" "uuid",
    "updated_by" "uuid",
    "name" "text",
    "description" "text",
    "stripe_customer_id" "text",
    "stripe_subscription_id" "text",
    "purchased_credits" integer DEFAULT 0 NOT NULL,
    "extra_businesses" integer DEFAULT 0 NOT NULL,
    "onboarding_purchased" boolean DEFAULT false NOT NULL,
    "booster_tier" "text",
    "stripe_booster_subscription_id" "text",
    "stripe_whitelabel_subscription_id" "text",
    "skipcash_token_id" "text",
    "card_brand" "text",
    "card_last4" "text",
    "billing_first_name" "text",
    "billing_last_name" "text",
    "billing_phone" "text",
    "billing_email" "text",
    "billing_address1" "text",
    "billing_address2" "text",
    "billing_city" "text",
    "billing_state" "text",
    "billing_country" "text",
    "billing_postal_code" "text",
    "billing_company" "text",
    "connection_config" "jsonb" DEFAULT '{"external_api": 1, "webhooks": 1, "api_keys": 1}'::"jsonb" NOT NULL
);


ALTER TABLE "public"."organizations" OWNER TO "postgres";


COMMENT ON COLUMN "public"."organizations"."skipcash_token_id" IS 'SkipCash MIT saved-card token from the first hosted payment; used for every recurring charge.';


COMMENT ON COLUMN "public"."organizations"."billing_address1" IS 'Billing address line 1, entered by the customer. Snapshotted into invoices.bill_to at issue time.';


COMMENT ON COLUMN "public"."organizations"."billing_address2" IS 'Billing address line 2 (optional). Snapshotted into invoices.bill_to at issue time.';


COMMENT ON COLUMN "public"."organizations"."billing_city" IS 'Billing address city. Required by SkipCash for US/UK/CA cards.';


COMMENT ON COLUMN "public"."organizations"."billing_state" IS 'Billing address state/province. Required by SkipCash for US/UK/CA cards.';


COMMENT ON COLUMN "public"."organizations"."billing_country" IS 'Billing address country (ISO 3166-1 alpha-2). Required by SkipCash for US/UK/CA cards.';


COMMENT ON COLUMN "public"."organizations"."billing_postal_code" IS 'Billing address postal/ZIP code. Required by SkipCash for US/UK/CA cards.';


COMMENT ON COLUMN "public"."organizations"."billing_company" IS 'Company name shown on invoices (bill_to.organization). Editable from Settings → Billing; falls back to organizations.name when null.';


CREATE TABLE IF NOT EXISTS "public"."other_subscriptions" (
    "id" "uuid" NOT NULL,
    "org_id" "uuid" NOT NULL,
    "team_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "subscription_id" "text",
    "payment_status" "public"."payment_status_enum" DEFAULT 'PENDING'::"public"."payment_status_enum",
    "subscription_status" "public"."subscription_status_enum" DEFAULT 'PENDING'::"public"."subscription_status_enum",
    "request_payload" "jsonb",
    "pg_response" "jsonb",
    "webhook_payload" "jsonb",
    "amount" numeric(20,4) DEFAULT '0'::numeric NOT NULL,
    "conversion_rate" numeric(20,4) DEFAULT '1'::numeric NOT NULL,
    "currency" "text" DEFAULT 'USD'::"text" NOT NULL,
    "starts_at" "date" NOT NULL,
    "ends_at" "date" NOT NULL,
    "cancelled_at" timestamp with time zone,
    "cancelled_response_obj" "jsonb",
    "subscription_type" "public"."enum_other_subscription_type" NOT NULL,
    "charged_amount" numeric(20,4),
    "charged_currency" "text"
);


ALTER TABLE "public"."other_subscriptions" OWNER TO "postgres";


COMMENT ON COLUMN "public"."other_subscriptions"."charged_amount" IS 'Amount the payment gateway actually charged (last successful charge), in charged_currency. Audit only; tenant-facing amounts are USD.';


COMMENT ON COLUMN "public"."other_subscriptions"."charged_currency" IS 'Currency the gateway settled in (QAR for SkipCash). Audit only; tenant-facing amounts are USD.';


CREATE TABLE IF NOT EXISTS "public"."permission_slug_hierarchy" (
    "parent_permission_slug" "extensions"."citext" NOT NULL,
    "child_permission_slug" "extensions"."citext" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp without time zone
);


ALTER TABLE "public"."permission_slug_hierarchy" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."permission_slugs" (
    "slug" "extensions"."citext" NOT NULL,
    "category" "text" NOT NULL,
    "label" "text" NOT NULL,
    "description" "text",
    "allowed_scope" "public"."permission_scope" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp without time zone,
    "sort_order" integer DEFAULT 0 NOT NULL
);


ALTER TABLE "public"."permission_slugs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."plan_permissions" (
    "permission_code" "text" NOT NULL,
    "default_value" "text" NOT NULL,
    "description" "text",
    "data_type" "text" DEFAULT 'number'::"text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "label" "text"
);


ALTER TABLE "public"."plan_permissions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."plan_permissions_assignment" (
    "id" "uuid" NOT NULL,
    "plan_id" "text" NOT NULL,
    "permission_code" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "is_active" boolean DEFAULT true NOT NULL,
    "limit_value" "text"
);


ALTER TABLE "public"."plan_permissions_assignment" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."plan_pricing" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "plan_id" "text" NOT NULL,
    "billing_interval" "text" NOT NULL,
    "price" numeric(20,4) NOT NULL,
    "price_after_discount" numeric(20,4) NOT NULL,
    "billing_days" smallint NOT NULL,
    "trial_days" smallint DEFAULT 0 NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "stripe_product_id" "text",
    "stripe_price_id" "text",
    CONSTRAINT "plan_pricing_billing_interval_check" CHECK (("billing_interval" = ANY (ARRAY['monthly'::"text", 'yearly'::"text"])))
);


ALTER TABLE "public"."plan_pricing" OWNER TO "postgres";


COMMENT ON TABLE "public"."plan_pricing" IS 'Per-(plan_id, billing_interval) pricing rows: one row per plan per monthly/yearly interval, with price and Stripe product/price ids for checkout. NOT the plan catalog — see pricing_plans for name/slogan/features. (Table name is easily confused with pricing_plans; this one is the PRICE detail per interval.)';


COMMENT ON COLUMN "public"."plan_pricing"."plan_id" IS 'FK to pricing_plans.id (the plan catalog row this price belongs to).';


CREATE TABLE IF NOT EXISTS "public"."pricing_plans" (
    "id" "text" NOT NULL,
    "name" "text" NOT NULL,
    "slogan" "text",
    "price" numeric(20,4) NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "is_trial" boolean DEFAULT false NOT NULL,
    "has_offer" boolean DEFAULT false NOT NULL,
    "offer_text" "text",
    "discount_type" "public"."discount_type_enum",
    "discount_value" numeric(20,4),
    "price_after_discount" numeric(20,4) NOT NULL,
    "updated_at" timestamp with time zone,
    "billing_days" smallint DEFAULT 30 NOT NULL,
    "is_popular" boolean DEFAULT false NOT NULL,
    "is_visible_to_public" boolean DEFAULT true NOT NULL,
    "is_custom_pricing" boolean DEFAULT false NOT NULL
);


ALTER TABLE "public"."pricing_plans" OWNER TO "postgres";


COMMENT ON TABLE "public"."pricing_plans" IS 'Catalog of subscription plans (id = plan slug, e.g. starter/growth/scale). Holds display info: name, slogan, features. NOT per-interval pricing — see plan_pricing for the monthly/yearly price + Stripe ids for each plan. (Table name is easily confused with plan_pricing; this one is the PLAN catalog.)';


CREATE OR REPLACE VIEW "public"."pricing_plans_with_features" WITH ("security_invoker"='true') AS
 SELECT "id",
    "name",
    "slogan",
    "price",
    "price_after_discount",
    "is_active",
    "is_trial",
    "is_popular",
    "is_visible_to_public",
    "billing_days",
    "is_custom_pricing",
    ( SELECT COALESCE("jsonb_agg"("jsonb_build_object"('label', "ppm"."label", 'value', COALESCE("ppa"."limit_value", "ppm"."default_value")) ORDER BY "ppm"."label") FILTER (WHERE (("ppm"."label" IS NOT NULL) AND (COALESCE("ppa"."limit_value", "ppm"."default_value") IS NOT NULL))), '[]'::"jsonb") AS "coalesce"
           FROM ("public"."plan_permissions" "ppm"
             LEFT JOIN "public"."plan_permissions_assignment" "ppa" ON ((("ppa"."plan_id" = "pp"."id") AND ("ppa"."permission_code" = "ppm"."permission_code") AND ("ppa"."is_active" = true))))
          WHERE ("ppm"."is_active" = true)) AS "features",
    ( SELECT COALESCE("jsonb_agg"("jsonb_build_object"('interval', "pr"."billing_interval", 'price', "pr"."price", 'price_after_discount', "pr"."price_after_discount", 'billing_days', "pr"."billing_days", 'trial_days', "pr"."trial_days") ORDER BY "pr"."billing_days"), '[]'::"jsonb") AS "coalesce"
           FROM "public"."plan_pricing" "pr"
          WHERE (("pr"."plan_id" = "pp"."id") AND ("pr"."is_active" = true))) AS "pricing"
   FROM "public"."pricing_plans" "pp"
  WHERE ("is_visible_to_public" = true)
  ORDER BY "price";


ALTER VIEW "public"."pricing_plans_with_features" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "full_name" "text",
    "business_name" "text",
    "country" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "phone" "text"
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."review_sources" (
    "id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "source" "public"."review_source_enum" NOT NULL,
    "is_connected" boolean DEFAULT false NOT NULL,
    "external_account_ref" "text",
    "config" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "last_synced_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "credentials" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL
);


ALTER TABLE "public"."review_sources" OWNER TO "postgres";


COMMENT ON COLUMN "public"."review_sources"."config" IS 'Non-secret channel settings (autoReply, …). Tokens are never stored here — they go to Supabase Vault; secret-looking keys are stripped on save.';


COMMENT ON COLUMN "public"."review_sources"."credentials" IS 'Masked display map only ({"apiKey": "…abcd"}). Real tokens live in Supabase Vault under review_<team_id>_<source_id>.';


CREATE TABLE IF NOT EXISTS "public"."reviews" (
    "id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "source" "public"."review_source_enum" NOT NULL,
    "external_id" "text",
    "author_name" "text",
    "rating" smallint,
    "title" "text",
    "body" "text",
    "review_url" "text",
    "sentiment" "text",
    "reviewed_at" timestamp with time zone,
    "is_replied" boolean DEFAULT false NOT NULL,
    "reply_text" "text",
    "replied_at" timestamp with time zone,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "is_deleted" boolean DEFAULT false NOT NULL,
    "reply_status" "public"."review_reply_status_enum" DEFAULT 'NONE'::"public"."review_reply_status_enum" NOT NULL,
    "reply_draft" "text",
    "reply_source" "text",
    "reply_approved_by" "uuid",
    "reply_approved_at" timestamp with time zone,
    "ai_confidence" numeric
);


ALTER TABLE "public"."reviews" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."role_permissions" (
    "role_id" "uuid" NOT NULL,
    "permission_slug" "extensions"."citext" NOT NULL,
    "created_at" timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE "public"."role_permissions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."roles" (
    "id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "created_by" "uuid",
    "updated_at" timestamp without time zone,
    "updated_by" "uuid",
    "scope" "public"."role_scope" NOT NULL,
    "description" "text",
    "is_system" boolean DEFAULT false NOT NULL,
    "org_id" "uuid",
    "is_deleted" boolean DEFAULT false NOT NULL,
    "deleted_at" timestamp without time zone,
    "deleted_by" "uuid"
);


ALTER TABLE "public"."roles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."system_ai_tones" (
    "key" "extensions"."citext" NOT NULL,
    "display_name" "text" NOT NULL,
    "ai_prompt" "text",
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone
);


ALTER TABLE "public"."system_ai_tones" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."system_domains" (
    "key" "extensions"."citext" NOT NULL,
    "display_name" "text" NOT NULL,
    "description" "text",
    "config_json" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "default_system_instruction" "text",
    "default_answer_prompt" "text",
    "default_intent_filter_prompt" "text",
    "domain_routing_config" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "default_extraction_prompt" "text"
);


ALTER TABLE "public"."system_domains" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."team_notices" (
    "id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "notice" "text" NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "valid_until" timestamp with time zone NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "updated_at" timestamp with time zone
);


ALTER TABLE "public"."team_notices" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."team_ticket_counters" (
    "team_id" "uuid" NOT NULL,
    "next_number" bigint DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone
);


ALTER TABLE "public"."team_ticket_counters" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."teams" (
    "id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" "uuid" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "website" "text",
    "address1" "text",
    "address2" "text",
    "country" "text",
    "updated_at" timestamp with time zone,
    "locale" "text" DEFAULT 'en'::"text" NOT NULL,
    "is_deleted" boolean DEFAULT false NOT NULL,
    "deleted_at" timestamp with time zone,
    "deleted_by" "uuid",
    "is_master" boolean DEFAULT false NOT NULL,
    "custom_instructions" "text",
    "fallback_response" "text",
    "extraction_prompt_override" "text",
    "question_enrich_prompt" "text",
    "sso_enabled" boolean DEFAULT false NOT NULL,
    "sso_config" "jsonb",
    "sso_auto_provision" boolean DEFAULT false NOT NULL,
    "sso_provider_id" "text",
    "status" "public"."status_values_enum" DEFAULT 'ACTIVE'::"public"."status_values_enum" NOT NULL,
    "contact_email" "text",
    "description" "text",
    "contact_phone" "text",
    "ai_agent_type" "text",
    "business_industry" "jsonb",
    "agent_runtime_config" "jsonb",
    "customer_service_config" "jsonb",
    "reviews_config" "jsonb",
    "data_collection_config" "jsonb",
    "agent_max_capacity" smallint DEFAULT 1 NOT NULL,
    "email_config" "jsonb",
    "agent_behaviour_config" "jsonb",
    "email_templates" "jsonb",
    "ticket_fields" "jsonb",
    "ticket_config" "jsonb",
    "channels_enabled" boolean DEFAULT true NOT NULL
);


ALTER TABLE "public"."teams" OWNER TO "postgres";


COMMENT ON COLUMN "public"."teams"."channels_enabled" IS 'Master switch for all customer-facing communication channels (web widget, WhatsApp, Instagram, Messenger, …). When false the widget is not served and no channel_connections row for the team resolves, so nothing is shown to or received from end users. Separate from is_active/status (account lifecycle) and channel_connections.is_active (per-channel connect state).';


COMMENT ON COLUMN "public"."teams"."email_templates" IS 'Customer Service email templates: { ticketCreated, ticketResolved, couldNotReach, customTemplates[] } — see CustomerServiceConfig["emailTemplates"] in lib/ai-setup/types.ts. Migrated out of customer_service_config->emailTemplates.';


COMMENT ON COLUMN "public"."teams"."ticket_fields" IS 'What every ticket collects: { standard[], additional[] }, each field { key, label, type, required }. Standard is the canonical always-collected/always-required four (name, email, phone, complaint) and is re-derived on read; additional is business-defined. See TicketFieldsConfig in lib/ai-setup/types.ts. Migrated out of customer_service_config->ticketFields.';


CREATE OR REPLACE VIEW "public"."team_with_plan_limits" WITH ("security_invoker"='true') AS
 SELECT "t"."id" AS "team_id",
    "t"."name",
    "t"."ai_agent_type",
    "t"."description",
    "t"."business_industry",
    "t"."extraction_prompt_override",
    "t"."question_enrich_prompt",
    "t"."fallback_response",
    "t"."locale",
    "t"."agent_max_capacity",
    "o"."id" AS "org_id",
    "o"."org_plan_id",
    "ppa"."permission_code",
    "ppa"."limit_value" AS "plan_limit",
    "pp"."data_type",
    NULL::"text" AS "ticket_prefix",
    "sd"."key",
    "sd"."display_name",
    "sd"."description" AS "domain_description",
    "sd"."default_system_instruction",
    "sd"."default_answer_prompt",
    "sd"."default_intent_filter_prompt"
   FROM (((("public"."teams" "t"
     JOIN "public"."organizations" "o" ON (("o"."id" = "t"."org_id")))
     JOIN "public"."plan_permissions_assignment" "ppa" ON ((("ppa"."plan_id" = "o"."org_plan_id") AND ("ppa"."is_active" = true))))
     JOIN "public"."plan_permissions" "pp" ON ((("pp"."permission_code" = "ppa"."permission_code") AND ("pp"."is_active" = true))))
     LEFT JOIN "public"."system_domains" "sd" ON ((("sd"."key")::"text" = ("t"."business_industry" ->> 'key'::"text"))))
  WHERE (("t"."is_deleted" = false) AND ("t"."is_active" = true) AND ("t"."status" = 'ACTIVE'::"public"."status_values_enum") AND ("o"."is_active" = true));


ALTER VIEW "public"."team_with_plan_limits" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."teams_email_templates_backup_20260727" (
    "team_id" "uuid" NOT NULL,
    "email_templates" "jsonb",
    "backed_up_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."teams_email_templates_backup_20260727" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."teams_ticket_fields_backup_20260727" (
    "team_id" "uuid" NOT NULL,
    "ticket_fields" "jsonb",
    "backed_up_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."teams_ticket_fields_backup_20260727" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."ticket_closing_reasons" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "label" "text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "is_deleted" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_at" timestamp with time zone,
    "sends_resolved_email" boolean DEFAULT false NOT NULL
);


ALTER TABLE "public"."ticket_closing_reasons" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."ticket_comments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "ticket_id" "uuid" NOT NULL,
    "author_id" "uuid",
    "author_type" "text" DEFAULT 'agent'::"text" NOT NULL,
    "body" "text" NOT NULL,
    "is_internal" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."ticket_comments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."ticket_timeline_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "ticket_id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "event_type" "text" NOT NULL,
    "actor_id" "uuid",
    "actor_type" "text" DEFAULT 'agent'::"text" NOT NULL,
    "description" "text" NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "ip_address" "text",
    "user_agent" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."ticket_timeline_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tickets" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "reference" "text",
    "contact_id" "uuid",
    "conversation_id" "uuid",
    "assigned_agent_id" "uuid",
    "subject" "text" NOT NULL,
    "description" "text",
    "status" "public"."ticket_status_enum" DEFAULT 'OPEN'::"public"."ticket_status_enum" NOT NULL,
    "priority" "public"."ticket_priority_enum" DEFAULT 'MEDIUM'::"public"."ticket_priority_enum" NOT NULL,
    "source" "text",
    "channel" "text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "resolved_at" timestamp with time zone,
    "is_deleted" boolean DEFAULT false NOT NULL,
    "deleted_at" timestamp with time zone,
    "closing_reason_id" "uuid",
    "first_response_at" timestamp with time zone,
    "first_response_due_at" timestamp with time zone,
    "resolution_due_at" timestamp with time zone,
    "csat_status" "text",
    "csat_rating" smallint,
    "csat_token" "uuid",
    "csat_requested_at" timestamp with time zone,
    "csat_rated_at" timestamp with time zone,
    CONSTRAINT "tickets_csat_rating_range" CHECK ((("csat_rating" IS NULL) OR (("csat_rating" >= 1) AND ("csat_rating" <= 5))))
);


ALTER TABLE "public"."tickets" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_inbox_access" (
    "id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "chatwoot_inbox_id" integer NOT NULL,
    "granted_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone
);


ALTER TABLE "public"."user_inbox_access" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_notifications" (
    "id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "content" "jsonb",
    "last_visit_at" timestamp with time zone,
    "user_id" "uuid",
    "team_id" "uuid",
    "org_id" "uuid",
    "updated_at" timestamp with time zone,
    "route_to" "text"
);


ALTER TABLE "public"."user_notifications" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_profile" (
    "id" "uuid" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "status" "public"."status_values_enum" DEFAULT 'ACTIVE'::"public"."status_values_enum" NOT NULL,
    "is_admin" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "email_id" "text" NOT NULL,
    "org_id" "uuid",
    "auth_id" "uuid",
    "auth_provider" "text" DEFAULT 'email'::"text",
    "sso_provider_id" "text",
    "invited_by" "uuid",
    "invited_at" timestamp with time zone,
    "accepted_at" timestamp with time zone,
    "display_name" "text",
    "mobile" "text",
    "global_role_id" "uuid",
    "user_level" "public"."role_scope" DEFAULT 'TEAM'::"public"."role_scope" NOT NULL,
    "agent_max_capacity" smallint,
    "agent_role" "public"."agent_role_enum",
    "agent_availability_status" "public"."agent_availability_status_enum" DEFAULT 'AVAILABLE'::"public"."agent_availability_status_enum",
    CONSTRAINT "user_profile_admin_is_org_level" CHECK (((NOT "is_admin") OR ("user_level" = 'ORG'::"public"."role_scope"))),
    CONSTRAINT "user_profile_global_role_org_only" CHECK ((("global_role_id" IS NULL) OR ("user_level" = 'ORG'::"public"."role_scope")))
);


ALTER TABLE "public"."user_profile" OWNER TO "postgres";


COMMENT ON COLUMN "public"."user_profile"."is_admin" IS 'Tenant admin rank (org owner > admin > member). Admins hold every permission; only the org owner may manage admin accounts.';


CREATE TABLE IF NOT EXISTS "public"."user_team_assignments" (
    "user_id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "role_id" "uuid",
    "assigned_at" timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "is_agent" boolean DEFAULT false NOT NULL
);


ALTER TABLE "public"."user_team_assignments" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."user_role_status" WITH ("security_invoker"='true') AS
 SELECT "up"."id" AS "user_id",
    "up"."org_id",
    "up"."user_level",
    'GLOBAL'::"text" AS "source",
    NULL::"uuid" AS "team_id",
    "r"."id" AS "role_id",
    "r"."name" AS "role_name",
    "r"."scope" AS "role_scope",
    "r"."is_system" AS "role_is_system",
    "r"."is_active" AS "role_is_active",
    "r"."is_deleted" AS "role_is_deleted",
    (("r"."scope" = 'ORG'::"public"."role_scope") AND "r"."is_active" AND (NOT "r"."is_deleted") AND (("r"."org_id" = "up"."org_id") OR "r"."is_system") AND ("up"."user_level" = 'ORG'::"public"."role_scope")) AS "is_valid"
   FROM ("public"."user_profile" "up"
     JOIN "public"."roles" "r" ON (("r"."id" = "up"."global_role_id")))
UNION ALL
 SELECT "up"."id" AS "user_id",
    "up"."org_id",
    "up"."user_level",
    'TEAM'::"text" AS "source",
    "uta"."team_id",
    "r"."id" AS "role_id",
    "r"."name" AS "role_name",
    "r"."scope" AS "role_scope",
    "r"."is_system" AS "role_is_system",
    "r"."is_active" AS "role_is_active",
    "r"."is_deleted" AS "role_is_deleted",
    (("r"."scope" = 'TEAM'::"public"."role_scope") AND "r"."is_active" AND (NOT "r"."is_deleted") AND (("r"."org_id" = "up"."org_id") OR "r"."is_system")) AS "is_valid"
   FROM (("public"."user_team_assignments" "uta"
     JOIN "public"."user_profile" "up" ON (("up"."id" = "uta"."user_id")))
     JOIN "public"."roles" "r" ON (("r"."id" = "uta"."role_id")));


ALTER VIEW "public"."user_role_status" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."webhooks" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "url" "text" NOT NULL,
    "secret" "text" NOT NULL,
    "events" "text" DEFAULT ''::"text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "last_status" integer,
    "last_delivery_at" timestamp with time zone,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL
);


ALTER TABLE "public"."webhooks" OWNER TO "postgres";


ALTER TABLE ONLY "public"."addon_pricing"
    ADD CONSTRAINT "addon_pricing_addon_code_key" UNIQUE ("addon_code");


ALTER TABLE ONLY "public"."addon_pricing"
    ADD CONSTRAINT "addon_pricing_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."admin_users"
    ADD CONSTRAINT "admin_users_email_key" UNIQUE ("email");


ALTER TABLE ONLY "public"."admin_users"
    ADD CONSTRAINT "admin_users_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."agent_group_members"
    ADD CONSTRAINT "agent_group_members_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."agent_group_members"
    ADD CONSTRAINT "agent_group_members_unique" UNIQUE ("team_id", "agent_group_id", "user_id");


ALTER TABLE ONLY "public"."agent_groups"
    ADD CONSTRAINT "agent_groups_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."ai_answer_cache"
    ADD CONSTRAINT "ai_answer_cache_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."alerts"
    ADD CONSTRAINT "alerts_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."announcements"
    ADD CONSTRAINT "announcements_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."api_keys"
    ADD CONSTRAINT "api_keys_key_hash_key" UNIQUE ("key_hash");


ALTER TABLE ONLY "public"."api_keys"
    ADD CONSTRAINT "api_keys_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."audit_events"
    ADD CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."audit_requests"
    ADD CONSTRAINT "audit_requests_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."campaign_recipients"
    ADD CONSTRAINT "campaign_recipients_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."campaigns"
    ADD CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."canned_responses"
    ADD CONSTRAINT "canned_responses_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."channel_connections"
    ADD CONSTRAINT "channel_connections_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."chatbot_scripts"
    ADD CONSTRAINT "chatbot_scripts_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."chatbot_scripts"
    ADD CONSTRAINT "chatbot_scripts_team_id_name_key" UNIQUE ("team_id", "name");


ALTER TABLE ONLY "public"."chatbot_scripts"
    ADD CONSTRAINT "chatbot_scripts_widget_token_key" UNIQUE ("widget_token");


ALTER TABLE ONLY "public"."contacts"
    ADD CONSTRAINT "contacts_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."conversation_agents"
    ADD CONSTRAINT "conversation_agents_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."conversation_labels"
    ADD CONSTRAINT "conversation_labels_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."conversation_metadata"
    ADD CONSTRAINT "conversation_metadata_conversation_id_key" UNIQUE ("conversation_id");


ALTER TABLE ONLY "public"."conversation_metadata"
    ADD CONSTRAINT "conversation_metadata_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."conversation_memory"
    ADD CONSTRAINT "conversation_summaries_conversation_id_key" UNIQUE ("conversation_id");


ALTER TABLE ONLY "public"."conversation_memory"
    ADD CONSTRAINT "conversation_summaries_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."conversations"
    ADD CONSTRAINT "conversations_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."coupon_redemptions"
    ADD CONSTRAINT "coupon_redemptions_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."coupons"
    ADD CONSTRAINT "coupons_code_key" UNIQUE ("code");


ALTER TABLE ONLY "public"."coupons"
    ADD CONSTRAINT "coupons_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."credit_usage"
    ADD CONSTRAINT "credit_usage_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."external_api_connections"
    ADD CONSTRAINT "external_api_connections_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."extra_business_subscriptions"
    ADD CONSTRAINT "extra_business_subscriptions_pkey" PRIMARY KEY ("subscription_id");


ALTER TABLE ONLY "public"."integration_providers"
    ADD CONSTRAINT "integration_providers_key_key" UNIQUE ("key");


ALTER TABLE ONLY "public"."integration_providers"
    ADD CONSTRAINT "integration_providers_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."invoices"
    ADD CONSTRAINT "invoices_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."knowledge_document_chunks"
    ADD CONSTRAINT "knowledge_document_chunks_file_ref_id_chunk_index_key" UNIQUE ("file_ref_id", "chunk_index");


ALTER TABLE ONLY "public"."knowledge_document_chunks"
    ADD CONSTRAINT "knowledge_document_chunks_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."knowledge_labels"
    ADD CONSTRAINT "knowledge_labels_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."message_attachments"
    ADD CONSTRAINT "message_attachments_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."messages"
    ADD CONSTRAINT "messages_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."organization_subscriptions"
    ADD CONSTRAINT "organization_subscriptions_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."organizations"
    ADD CONSTRAINT "organizations_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."other_subscriptions"
    ADD CONSTRAINT "other_subscriptions_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."permission_slug_hierarchy"
    ADD CONSTRAINT "permission_slug_hierarchy_pkey" PRIMARY KEY ("parent_permission_slug", "child_permission_slug");


ALTER TABLE ONLY "public"."permission_slugs"
    ADD CONSTRAINT "permission_slugs_pkey" PRIMARY KEY ("slug");


ALTER TABLE ONLY "public"."plan_permissions_assignment"
    ADD CONSTRAINT "plan_permissions_assignment_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."plan_permissions"
    ADD CONSTRAINT "plan_permissions_pkey" PRIMARY KEY ("permission_code");


ALTER TABLE ONLY "public"."plan_pricing"
    ADD CONSTRAINT "plan_pricing_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."plan_pricing"
    ADD CONSTRAINT "plan_pricing_plan_id_billing_interval_key" UNIQUE ("plan_id", "billing_interval");


ALTER TABLE ONLY "public"."pricing_plans"
    ADD CONSTRAINT "pricing_plans_name_unique" UNIQUE ("name");


ALTER TABLE ONLY "public"."pricing_plans"
    ADD CONSTRAINT "pricing_plans_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."review_sources"
    ADD CONSTRAINT "review_sources_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."reviews"
    ADD CONSTRAINT "reviews_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."role_permissions"
    ADD CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role_id", "permission_slug");


ALTER TABLE ONLY "public"."roles"
    ADD CONSTRAINT "roles_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."system_ai_tones"
    ADD CONSTRAINT "system_ai_tones_pkey" PRIMARY KEY ("key");


ALTER TABLE ONLY "public"."system_domains"
    ADD CONSTRAINT "system_domains_pkey" PRIMARY KEY ("key");


ALTER TABLE ONLY "public"."team_notices"
    ADD CONSTRAINT "team_notices_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."team_ticket_counters"
    ADD CONSTRAINT "team_ticket_counters_pkey" PRIMARY KEY ("team_id");


ALTER TABLE ONLY "public"."teams_email_templates_backup_20260727"
    ADD CONSTRAINT "teams_email_templates_backup_20260727_pkey" PRIMARY KEY ("team_id");


ALTER TABLE ONLY "public"."teams"
    ADD CONSTRAINT "teams_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."teams_ticket_fields_backup_20260727"
    ADD CONSTRAINT "teams_ticket_fields_backup_20260727_pkey" PRIMARY KEY ("team_id");


ALTER TABLE ONLY "public"."ticket_closing_reasons"
    ADD CONSTRAINT "ticket_closing_reasons_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."ticket_comments"
    ADD CONSTRAINT "ticket_comments_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."ticket_timeline_events"
    ADD CONSTRAINT "ticket_timeline_events_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."tickets"
    ADD CONSTRAINT "tickets_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."user_inbox_access"
    ADD CONSTRAINT "user_inbox_access_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."user_notifications"
    ADD CONSTRAINT "user_notifications_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."user_profile"
    ADD CONSTRAINT "user_profile_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."user_team_assignments"
    ADD CONSTRAINT "user_team_assignments_pkey" PRIMARY KEY ("user_id", "team_id");


ALTER TABLE ONLY "public"."webhooks"
    ADD CONSTRAINT "webhooks_pkey" PRIMARY KEY ("id");


CREATE UNIQUE INDEX "agent_groups_team_display_name_unique" ON "public"."agent_groups" USING "btree" ("team_id", "display_name");


CREATE INDEX "idx_admin_users_email" ON "public"."admin_users" USING "btree" ("email");


CREATE INDEX "idx_agent_group_members_agent_group_id" ON "public"."agent_group_members" USING "btree" ("agent_group_id");


CREATE INDEX "idx_agent_group_members_team_id" ON "public"."agent_group_members" USING "btree" ("team_id");


CREATE INDEX "idx_agent_group_members_user_id" ON "public"."agent_group_members" USING "btree" ("user_id");


CREATE INDEX "idx_agent_groups_team_id" ON "public"."agent_groups" USING "btree" ("team_id");


CREATE INDEX "idx_ai_answer_cache_team_active" ON "public"."ai_answer_cache" USING "btree" ("team_id", "is_active");


CREATE INDEX "idx_alerts_team_read" ON "public"."alerts" USING "btree" ("team_id", "is_read");


CREATE INDEX "idx_announcements_active" ON "public"."announcements" USING "btree" ("is_active", "type");


CREATE INDEX "idx_api_keys_hash" ON "public"."api_keys" USING "btree" ("key_hash");


CREATE INDEX "idx_api_keys_org" ON "public"."api_keys" USING "btree" ("org_id");


CREATE INDEX "idx_api_keys_team" ON "public"."api_keys" USING "btree" ("team_id");


CREATE INDEX "idx_audit_events_team_created" ON "public"."audit_events" USING "btree" ("team_id", "created_at" DESC);


CREATE INDEX "idx_campaign_recipients_campaign_id" ON "public"."campaign_recipients" USING "btree" ("campaign_id");


CREATE INDEX "idx_campaigns_team_status" ON "public"."campaigns" USING "btree" ("team_id", "status");


CREATE INDEX "idx_canned_responses_team" ON "public"."canned_responses" USING "btree" ("team_id");


CREATE INDEX "idx_channel_connections_nango_connection" ON "public"."channel_connections" USING "btree" ("nango_connection_id") WHERE ("nango_connection_id" IS NOT NULL);


CREATE INDEX "idx_channel_connections_provisioning_ref" ON "public"."channel_connections" USING "btree" ("provisioning_ref") WHERE ("provisioning_ref" IS NOT NULL);


CREATE INDEX "idx_channel_connections_team" ON "public"."channel_connections" USING "btree" ("team_id");


CREATE INDEX "idx_channel_connections_waba" ON "public"."channel_connections" USING "btree" ("waba_id") WHERE ("waba_id" IS NOT NULL);


CREATE INDEX "idx_chatbot_scripts_team_id" ON "public"."chatbot_scripts" USING "btree" ("team_id");


CREATE INDEX "idx_chatbot_scripts_widget_token" ON "public"."chatbot_scripts" USING "btree" ("widget_token");


CREATE INDEX "idx_contacts_team_channel_external_user" ON "public"."contacts" USING "btree" ("team_id", "channel", "external_user_id") WHERE (("external_user_id" IS NOT NULL) AND ("is_deleted" = false));


CREATE INDEX "idx_contacts_team_id" ON "public"."contacts" USING "btree" ("team_id");


CREATE INDEX "idx_contacts_team_verified_user" ON "public"."contacts" USING "btree" ("team_id", "verified_user_id") WHERE (("verified_user_id" IS NOT NULL) AND ("is_deleted" = false));


CREATE INDEX "idx_conv_agents_agent" ON "public"."conversation_agents" USING "btree" ("agent_id");


CREATE INDEX "idx_conv_agents_conversation" ON "public"."conversation_agents" USING "btree" ("conversation_id");


CREATE INDEX "idx_conv_metadata_conversation" ON "public"."conversation_metadata" USING "btree" ("conversation_id");


CREATE INDEX "idx_conv_metadata_ip" ON "public"."conversation_metadata" USING "btree" ("ip_address");


CREATE UNIQUE INDEX "idx_conversation_agents_active" ON "public"."conversation_agents" USING "btree" ("conversation_id") WHERE ("unassigned_at" IS NULL);


CREATE INDEX "idx_conversations_assigned_agent" ON "public"."conversations" USING "btree" ("assigned_agent_id");


CREATE INDEX "idx_conversations_team_queue" ON "public"."conversations" USING "btree" ("team_id", "status", "assignment_status", "ai_enabled") WHERE ("assigned_agent_id" IS NULL);


CREATE INDEX "idx_conversations_team_status" ON "public"."conversations" USING "btree" ("team_id", "status");


CREATE INDEX "idx_coupon_redemptions_coupon" ON "public"."coupon_redemptions" USING "btree" ("coupon_id");


CREATE INDEX "idx_coupon_redemptions_redeemed_at" ON "public"."coupon_redemptions" USING "btree" ("redeemed_at");


CREATE INDEX "idx_coupons_code" ON "public"."coupons" USING "btree" ("code");


CREATE INDEX "idx_credit_usage_org_created" ON "public"."credit_usage" USING "btree" ("org_id", "created_at");


CREATE INDEX "idx_credit_usage_ref_row_id" ON "public"."credit_usage" USING "btree" ("ref_row_id") WHERE ("ref_row_id" IS NOT NULL);


CREATE INDEX "idx_credit_usage_team_created" ON "public"."credit_usage" USING "btree" ("team_id", "created_at");


CREATE INDEX "idx_ext_api_org" ON "public"."external_api_connections" USING "btree" ("org_id");


CREATE INDEX "idx_ext_api_team" ON "public"."external_api_connections" USING "btree" ("team_id");


CREATE INDEX "idx_extra_business_subscriptions_org" ON "public"."extra_business_subscriptions" USING "btree" ("org_id");


CREATE INDEX "idx_integration_providers_auth_mode" ON "public"."integration_providers" USING "btree" ("auth_mode") WHERE ("auth_mode" <> 'manual'::"text");


CREATE INDEX "idx_integration_providers_category" ON "public"."integration_providers" USING "btree" ("category");


CREATE INDEX "idx_invoices_org_issued_at" ON "public"."invoices" USING "btree" ("org_id", "issued_at");


CREATE INDEX "idx_knowledge_chunks_team_deleted_size" ON "public"."knowledge_document_chunks" USING "btree" ("team_id", "is_deleted") INCLUDE ("file_size_bytes");


CREATE INDEX "idx_message_attachments_message_id" ON "public"."message_attachments" USING "btree" ("message_id");


CREATE INDEX "idx_messages_conversation_id" ON "public"."messages" USING "btree" ("conversation_id");


CREATE INDEX "idx_org_subscriptions_next_charge_at" ON "public"."organization_subscriptions" USING "btree" ("next_charge_at") WHERE (("subscription_status" = 'ACTIVE'::"public"."subscription_status_enum") AND ("next_charge_at" IS NOT NULL));


CREATE INDEX "idx_other_subscriptions_ends_at" ON "public"."other_subscriptions" USING "btree" ("ends_at") WHERE ("subscription_status" = 'ACTIVE'::"public"."subscription_status_enum");


CREATE INDEX "idx_other_subscriptions_org_status" ON "public"."other_subscriptions" USING "btree" ("org_id", "subscription_status") WHERE ("subscription_status" = 'ACTIVE'::"public"."subscription_status_enum");


CREATE INDEX "idx_other_subscriptions_subscription_id" ON "public"."other_subscriptions" USING "btree" ("subscription_id") WHERE ("subscription_id" IS NOT NULL);


CREATE INDEX "idx_other_subscriptions_subscription_type" ON "public"."other_subscriptions" USING "btree" ("subscription_type");


CREATE INDEX "idx_other_subscriptions_team_id" ON "public"."other_subscriptions" USING "btree" ("team_id");


CREATE INDEX "idx_reviews_team_source" ON "public"."reviews" USING "btree" ("team_id", "source");


CREATE INDEX "idx_roles_org" ON "public"."roles" USING "btree" ("org_id") WHERE ("is_deleted" = false);


CREATE INDEX "idx_ticket_closing_reasons_team" ON "public"."ticket_closing_reasons" USING "btree" ("team_id");


CREATE INDEX "idx_ticket_comments_ticket_id" ON "public"."ticket_comments" USING "btree" ("ticket_id");


CREATE INDEX "idx_ticket_timeline_events_team_id" ON "public"."ticket_timeline_events" USING "btree" ("team_id");


CREATE INDEX "idx_ticket_timeline_events_ticket_id" ON "public"."ticket_timeline_events" USING "btree" ("ticket_id", "created_at");


CREATE INDEX "idx_tickets_closing_reason_id" ON "public"."tickets" USING "btree" ("closing_reason_id");


CREATE INDEX "idx_tickets_contact_id" ON "public"."tickets" USING "btree" ("contact_id");


CREATE INDEX "idx_tickets_conversation_id" ON "public"."tickets" USING "btree" ("conversation_id");


CREATE INDEX "idx_tickets_csat_pending" ON "public"."tickets" USING "btree" ("team_id") WHERE ("csat_status" = 'pending'::"text");


CREATE INDEX "idx_tickets_first_response_due" ON "public"."tickets" USING "btree" ("first_response_due_at") WHERE (("first_response_at" IS NULL) AND ("is_deleted" = false));


CREATE INDEX "idx_tickets_resolution_due" ON "public"."tickets" USING "btree" ("resolution_due_at") WHERE (("resolved_at" IS NULL) AND ("is_deleted" = false));


CREATE INDEX "idx_tickets_team_status" ON "public"."tickets" USING "btree" ("team_id", "status");


CREATE INDEX "idx_user_profile_global_role" ON "public"."user_profile" USING "btree" ("global_role_id") WHERE ("global_role_id" IS NOT NULL);


CREATE INDEX "idx_user_team_assignments_role" ON "public"."user_team_assignments" USING "btree" ("role_id");


CREATE INDEX "idx_user_team_assignments_team" ON "public"."user_team_assignments" USING "btree" ("team_id");


CREATE INDEX "idx_webhooks_org" ON "public"."webhooks" USING "btree" ("org_id");


CREATE INDEX "idx_webhooks_team" ON "public"."webhooks" USING "btree" ("team_id");


CREATE UNIQUE INDEX "invoices_invoice_number_key" ON "public"."invoices" USING "btree" ("invoice_number");


CREATE UNIQUE INDEX "invoices_skipcash_payment_id_key" ON "public"."invoices" USING "btree" ("skipcash_payment_id");


CREATE INDEX "knowledge_document_chunks_promo_end_date_idx" ON "public"."knowledge_document_chunks" USING "btree" ("team_id", "end_date") WHERE ("doc_tag" = 'PROMO'::"public"."knowledge_doc_tag");


CREATE UNIQUE INDEX "one_master_team_per_org" ON "public"."teams" USING "btree" ("org_id") WHERE (("is_master" = true) AND ("is_deleted" = false));


CREATE UNIQUE INDEX "organization_subscriptions_subscription_id_key" ON "public"."organization_subscriptions" USING "btree" ("subscription_id");


CREATE UNIQUE INDEX "uq_ai_answer_cache_team_hash" ON "public"."ai_answer_cache" USING "btree" ("team_id", "question_hash");


CREATE UNIQUE INDEX "uq_canned_responses_team_shortcut" ON "public"."canned_responses" USING "btree" ("team_id", "shortcut") WHERE ("is_deleted" = false);


CREATE UNIQUE INDEX "uq_channel_connections_channel_external" ON "public"."channel_connections" USING "btree" ("channel", "external_id");


CREATE UNIQUE INDEX "uq_contacts_team_email" ON "public"."contacts" USING "btree" ("team_id", "email") WHERE (("email" IS NOT NULL) AND ("is_deleted" = false));


CREATE UNIQUE INDEX "uq_conversation_labels_team_name" ON "public"."conversation_labels" USING "btree" ("team_id", "name") WHERE ("is_deleted" = false);


CREATE UNIQUE INDEX "uq_review_sources_team_source" ON "public"."review_sources" USING "btree" ("team_id", "source");


CREATE UNIQUE INDEX "uq_reviews_team_source_external" ON "public"."reviews" USING "btree" ("team_id", "source", "external_id") WHERE ("external_id" IS NOT NULL);


CREATE UNIQUE INDEX "uq_ticket_closing_reasons_team_label" ON "public"."ticket_closing_reasons" USING "btree" ("team_id", "label") WHERE ("is_deleted" = false);


CREATE UNIQUE INDEX "uq_tickets_team_reference" ON "public"."tickets" USING "btree" ("team_id", "reference") WHERE ("reference" IS NOT NULL);


CREATE UNIQUE INDEX "user_inbox_access_unique" ON "public"."user_inbox_access" USING "btree" ("user_id", "team_id", "chatwoot_inbox_id");


CREATE OR REPLACE TRIGGER "agent_group_members_set_updated_at" BEFORE UPDATE ON "public"."agent_group_members" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "agent_groups_set_updated_at" BEFORE UPDATE ON "public"."agent_groups" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "set_updated_at" BEFORE UPDATE ON "public"."conversation_memory" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "set_updated_at" BEFORE UPDATE ON "public"."permission_slug_hierarchy" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "set_updated_at" BEFORE UPDATE ON "public"."permission_slugs" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "trg_chatbot_scripts_updated_at" BEFORE UPDATE ON "public"."chatbot_scripts" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "trg_conv_metadata_updated_at" BEFORE UPDATE ON "public"."conversation_metadata" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "trg_messages_set_ticket_first_response" AFTER INSERT ON "public"."messages" FOR EACH ROW EXECUTE FUNCTION "public"."set_ticket_first_response_from_message"();


CREATE OR REPLACE TRIGGER "trg_team_ticket_counters_set_updated_at" BEFORE UPDATE ON "public"."team_ticket_counters" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "trg_ticket_comments_log" AFTER INSERT ON "public"."ticket_comments" FOR EACH ROW EXECUTE FUNCTION "public"."log_ticket_comment"();


CREATE OR REPLACE TRIGGER "trg_ticket_comments_set_first_response" AFTER INSERT ON "public"."ticket_comments" FOR EACH ROW EXECUTE FUNCTION "public"."set_ticket_first_response_from_comment"();


CREATE OR REPLACE TRIGGER "trg_tickets_log_changes" AFTER UPDATE ON "public"."tickets" FOR EACH ROW EXECUTE FUNCTION "public"."log_ticket_changes"();


CREATE OR REPLACE TRIGGER "trg_tickets_log_creation" AFTER INSERT ON "public"."tickets" FOR EACH ROW EXECUTE FUNCTION "public"."log_ticket_creation"();


CREATE OR REPLACE TRIGGER "trg_tickets_set_reference" BEFORE INSERT ON "public"."tickets" FOR EACH ROW EXECUTE FUNCTION "public"."set_ticket_reference"();


CREATE OR REPLACE TRIGGER "trg_tickets_set_sla_deadlines" BEFORE INSERT ON "public"."tickets" FOR EACH ROW EXECUTE FUNCTION "public"."set_ticket_sla_deadlines"();


ALTER TABLE ONLY "public"."agent_group_members"
    ADD CONSTRAINT "agent_group_members_agent_group_id_fkey" FOREIGN KEY ("agent_group_id") REFERENCES "public"."agent_groups"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_group_members"
    ADD CONSTRAINT "agent_group_members_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_group_members"
    ADD CONSTRAINT "agent_group_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."user_profile"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_groups"
    ADD CONSTRAINT "agent_groups_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."ai_answer_cache"
    ADD CONSTRAINT "ai_answer_cache_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."alerts"
    ADD CONSTRAINT "alerts_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."alerts"
    ADD CONSTRAINT "alerts_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."alerts"
    ADD CONSTRAINT "alerts_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."alerts"
    ADD CONSTRAINT "alerts_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."api_keys"
    ADD CONSTRAINT "api_keys_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."api_keys"
    ADD CONSTRAINT "api_keys_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."audit_events"
    ADD CONSTRAINT "audit_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."audit_events"
    ADD CONSTRAINT "audit_events_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."audit_events"
    ADD CONSTRAINT "audit_events_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."audit_requests"
    ADD CONSTRAINT "audit_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."campaign_recipients"
    ADD CONSTRAINT "campaign_recipients_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."campaign_recipients"
    ADD CONSTRAINT "campaign_recipients_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."campaigns"
    ADD CONSTRAINT "campaigns_created_by_user_profile_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."campaigns"
    ADD CONSTRAINT "campaigns_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."canned_responses"
    ADD CONSTRAINT "canned_responses_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."canned_responses"
    ADD CONSTRAINT "canned_responses_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."channel_connections"
    ADD CONSTRAINT "channel_connections_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."chatbot_scripts"
    ADD CONSTRAINT "chatbot_scripts_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."contacts"
    ADD CONSTRAINT "contacts_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."conversation_agents"
    ADD CONSTRAINT "conversation_agents_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."user_profile"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."conversation_agents"
    ADD CONSTRAINT "conversation_agents_assigned_by_fkey" FOREIGN KEY ("assigned_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."conversation_agents"
    ADD CONSTRAINT "conversation_agents_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."conversation_labels"
    ADD CONSTRAINT "conversation_labels_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."conversation_labels"
    ADD CONSTRAINT "conversation_labels_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."conversation_labels"
    ADD CONSTRAINT "conversation_labels_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."conversation_labels"
    ADD CONSTRAINT "conversation_labels_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."conversation_metadata"
    ADD CONSTRAINT "conversation_metadata_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."conversations"
    ADD CONSTRAINT "conversations_assigned_agent_id_user_profile_id_fk" FOREIGN KEY ("assigned_agent_id") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."conversations"
    ADD CONSTRAINT "conversations_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."coupon_redemptions"
    ADD CONSTRAINT "coupon_redemptions_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "public"."coupons"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."credit_usage"
    ADD CONSTRAINT "credit_usage_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."credit_usage"
    ADD CONSTRAINT "credit_usage_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."external_api_connections"
    ADD CONSTRAINT "external_api_connections_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."external_api_connections"
    ADD CONSTRAINT "external_api_connections_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."invoices"
    ADD CONSTRAINT "invoices_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."invoices"
    ADD CONSTRAINT "invoices_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."pricing_plans"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."knowledge_document_chunks"
    ADD CONSTRAINT "knowledge_document_chunks_created_by_user_profile_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."knowledge_document_chunks"
    ADD CONSTRAINT "knowledge_document_chunks_deleted_by_user_profile_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."knowledge_document_chunks"
    ADD CONSTRAINT "knowledge_document_chunks_source_label_knowledge_labels_id_fk" FOREIGN KEY ("source_label") REFERENCES "public"."knowledge_labels"("id");


ALTER TABLE ONLY "public"."knowledge_document_chunks"
    ADD CONSTRAINT "knowledge_document_chunks_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id");


ALTER TABLE ONLY "public"."knowledge_document_chunks"
    ADD CONSTRAINT "knowledge_document_chunks_updated_by_user_profile_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."knowledge_labels"
    ADD CONSTRAINT "knowledge_labels_created_by_user_profile_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user_profile"("id");


ALTER TABLE ONLY "public"."knowledge_labels"
    ADD CONSTRAINT "knowledge_labels_deleted_by_user_profile_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."user_profile"("id");


ALTER TABLE ONLY "public"."knowledge_labels"
    ADD CONSTRAINT "knowledge_labels_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id");


ALTER TABLE ONLY "public"."message_attachments"
    ADD CONSTRAINT "message_attachments_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."messages"
    ADD CONSTRAINT "messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."organization_subscriptions"
    ADD CONSTRAINT "organization_subscriptions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."organization_subscriptions"
    ADD CONSTRAINT "organization_subscriptions_pending_plan_id_fkey" FOREIGN KEY ("pending_plan_id") REFERENCES "public"."pricing_plans"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."organization_subscriptions"
    ADD CONSTRAINT "organization_subscriptions_plan_id_pricing_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."pricing_plans"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "public"."organizations"
    ADD CONSTRAINT "organizations_org_plan_id_pricing_plans_id_fk" FOREIGN KEY ("org_plan_id") REFERENCES "public"."pricing_plans"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "public"."organizations"
    ADD CONSTRAINT "organizations_updated_by_user_profile_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."other_subscriptions"
    ADD CONSTRAINT "other_subscriptions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."other_subscriptions"
    ADD CONSTRAINT "other_subscriptions_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."permission_slug_hierarchy"
    ADD CONSTRAINT "permission_slug_hierarchy_child_permission_slug_fkey" FOREIGN KEY ("child_permission_slug") REFERENCES "public"."permission_slugs"("slug") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."permission_slug_hierarchy"
    ADD CONSTRAINT "permission_slug_hierarchy_parent_permission_slug_fkey" FOREIGN KEY ("parent_permission_slug") REFERENCES "public"."permission_slugs"("slug") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."plan_permissions_assignment"
    ADD CONSTRAINT "plan_permissions_assignment_permission_code_plan_permissions_pe" FOREIGN KEY ("permission_code") REFERENCES "public"."plan_permissions"("permission_code") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."plan_permissions_assignment"
    ADD CONSTRAINT "plan_permissions_assignment_plan_id_pricing_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."pricing_plans"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."plan_pricing"
    ADD CONSTRAINT "plan_pricing_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."pricing_plans"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."review_sources"
    ADD CONSTRAINT "review_sources_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."reviews"
    ADD CONSTRAINT "reviews_reply_approved_by_fkey" FOREIGN KEY ("reply_approved_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."reviews"
    ADD CONSTRAINT "reviews_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."role_permissions"
    ADD CONSTRAINT "role_permissions_permission_slug_fkey" FOREIGN KEY ("permission_slug") REFERENCES "public"."permission_slugs"("slug") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."role_permissions"
    ADD CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."roles"
    ADD CONSTRAINT "roles_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."roles"
    ADD CONSTRAINT "roles_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."roles"
    ADD CONSTRAINT "roles_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."roles"
    ADD CONSTRAINT "roles_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."team_notices"
    ADD CONSTRAINT "team_notices_created_by_user_profile_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."team_notices"
    ADD CONSTRAINT "team_notices_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."team_ticket_counters"
    ADD CONSTRAINT "team_ticket_counters_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."teams"
    ADD CONSTRAINT "teams_deleted_by_user_profile_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."teams"
    ADD CONSTRAINT "teams_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."ticket_closing_reasons"
    ADD CONSTRAINT "ticket_closing_reasons_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."ticket_closing_reasons"
    ADD CONSTRAINT "ticket_closing_reasons_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."ticket_comments"
    ADD CONSTRAINT "ticket_comments_author_id_user_profile_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."ticket_comments"
    ADD CONSTRAINT "ticket_comments_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."ticket_timeline_events"
    ADD CONSTRAINT "ticket_timeline_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."ticket_timeline_events"
    ADD CONSTRAINT "ticket_timeline_events_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."ticket_timeline_events"
    ADD CONSTRAINT "ticket_timeline_events_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."tickets"
    ADD CONSTRAINT "tickets_assigned_agent_id_user_profile_id_fk" FOREIGN KEY ("assigned_agent_id") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."tickets"
    ADD CONSTRAINT "tickets_closing_reason_id_fkey" FOREIGN KEY ("closing_reason_id") REFERENCES "public"."ticket_closing_reasons"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."tickets"
    ADD CONSTRAINT "tickets_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."tickets"
    ADD CONSTRAINT "tickets_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."tickets"
    ADD CONSTRAINT "tickets_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."user_inbox_access"
    ADD CONSTRAINT "user_inbox_access_granted_by_user_profile_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."user_profile"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."user_inbox_access"
    ADD CONSTRAINT "user_inbox_access_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."user_inbox_access"
    ADD CONSTRAINT "user_inbox_access_user_id_user_profile_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_profile"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."user_notifications"
    ADD CONSTRAINT "user_notifications_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."user_notifications"
    ADD CONSTRAINT "user_notifications_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."user_notifications"
    ADD CONSTRAINT "user_notifications_user_id_user_profile_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user_profile"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."user_profile"
    ADD CONSTRAINT "user_profile_global_role_id_fkey" FOREIGN KEY ("global_role_id") REFERENCES "public"."roles"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."user_team_assignments"
    ADD CONSTRAINT "user_team_assignments_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."user_team_assignments"
    ADD CONSTRAINT "user_team_assignments_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."user_team_assignments"
    ADD CONSTRAINT "user_team_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."user_profile"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."webhooks"
    ADD CONSTRAINT "webhooks_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."webhooks"
    ADD CONSTRAINT "webhooks_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE;


ALTER TABLE "public"."addon_pricing" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."admin_users" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_group_members" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_groups" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."ai_answer_cache" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."alerts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."announcements" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."api_keys" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."audit_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."audit_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."campaign_recipients" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."campaigns" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."canned_responses" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."channel_connections" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."chatbot_scripts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."contacts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."conversation_agents" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."conversation_labels" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."conversation_memory" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."conversation_metadata" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."conversations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."coupon_redemptions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."coupons" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."credit_usage" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."external_api_connections" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."extra_business_subscriptions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."integration_providers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."invoices" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."knowledge_document_chunks" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."knowledge_labels" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."message_attachments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."messages" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."organization_subscriptions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."organizations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."other_subscriptions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "own audits insert" ON "public"."audit_requests" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));


CREATE POLICY "own audits read" ON "public"."audit_requests" FOR SELECT USING (("auth"."uid"() = "user_id"));


CREATE POLICY "own profile insert" ON "public"."profiles" FOR INSERT WITH CHECK (("auth"."uid"() = "id"));


CREATE POLICY "own profile read" ON "public"."profiles" FOR SELECT USING (("auth"."uid"() = "id"));


CREATE POLICY "own profile update" ON "public"."profiles" FOR UPDATE USING (("auth"."uid"() = "id"));


ALTER TABLE "public"."permission_slug_hierarchy" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."permission_slugs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."plan_permissions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."plan_permissions_assignment" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."plan_pricing" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."pricing_plans" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."review_sources" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."reviews" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."role_permissions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."roles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."system_ai_tones" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."system_domains" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."team_notices" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."team_ticket_counters" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."teams" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."teams_email_templates_backup_20260727" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."teams_ticket_fields_backup_20260727" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."ticket_closing_reasons" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."ticket_comments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."ticket_timeline_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."tickets" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_inbox_access" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_notifications" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_profile" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_team_assignments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."webhooks" ENABLE ROW LEVEL SECURITY;


ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";


GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";


REVOKE ALL ON FUNCTION "public"."create_conversation_with_metadata"("p_conversation_id" "uuid", "p_team_id" "uuid", "p_chatbot_script_id" "uuid", "p_visitor_id" "text", "p_ip_address" "inet", "p_user_agent" "text", "p_browser" "text", "p_os" "text", "p_device_type" "text", "p_country" "text", "p_city" "text", "p_timezone" "text", "p_referrer_url" "text", "p_utm_source" "text", "p_utm_medium" "text", "p_utm_campaign" "text", "p_custom" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_conversation_with_metadata"("p_conversation_id" "uuid", "p_team_id" "uuid", "p_chatbot_script_id" "uuid", "p_visitor_id" "text", "p_ip_address" "inet", "p_user_agent" "text", "p_browser" "text", "p_os" "text", "p_device_type" "text", "p_country" "text", "p_city" "text", "p_timezone" "text", "p_referrer_url" "text", "p_utm_source" "text", "p_utm_medium" "text", "p_utm_campaign" "text", "p_custom" "jsonb") TO "service_role";


GRANT ALL ON FUNCTION "public"."create_team_ticket_number"("p_team_id" "uuid", "p_leading" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."create_team_ticket_number"("p_team_id" "uuid", "p_leading" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."create_team_ticket_number"("p_team_id" "uuid", "p_leading" integer) TO "service_role";


REVOKE ALL ON FUNCTION "public"."external_api_connection_context"("p_connection_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."external_api_connection_context"("p_connection_id" "uuid") TO "service_role";


REVOKE ALL ON FUNCTION "public"."handle_new_user"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";


GRANT ALL ON FUNCTION "public"."log_ticket_changes"() TO "anon";
GRANT ALL ON FUNCTION "public"."log_ticket_changes"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."log_ticket_changes"() TO "service_role";


GRANT ALL ON FUNCTION "public"."log_ticket_comment"() TO "anon";
GRANT ALL ON FUNCTION "public"."log_ticket_comment"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."log_ticket_comment"() TO "service_role";


GRANT ALL ON FUNCTION "public"."log_ticket_creation"() TO "anon";
GRANT ALL ON FUNCTION "public"."log_ticket_creation"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."log_ticket_creation"() TO "service_role";


REVOKE ALL ON FUNCTION "public"."rls_auto_enable"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "service_role";


GRANT ALL ON FUNCTION "public"."set_ticket_first_response_from_comment"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_ticket_first_response_from_comment"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_ticket_first_response_from_comment"() TO "service_role";


GRANT ALL ON FUNCTION "public"."set_ticket_first_response_from_message"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_ticket_first_response_from_message"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_ticket_first_response_from_message"() TO "service_role";


GRANT ALL ON FUNCTION "public"."set_ticket_reference"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_ticket_reference"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_ticket_reference"() TO "service_role";


GRANT ALL ON FUNCTION "public"."set_ticket_sla_deadlines"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_ticket_sla_deadlines"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_ticket_sla_deadlines"() TO "service_role";


GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "service_role";


REVOKE ALL ON FUNCTION "public"."webhook_delivery_context"("p_webhook_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."webhook_delivery_context"("p_webhook_id" "uuid") TO "service_role";


GRANT ALL ON TABLE "public"."addon_pricing" TO "anon";
GRANT ALL ON TABLE "public"."addon_pricing" TO "authenticated";
GRANT ALL ON TABLE "public"."addon_pricing" TO "service_role";


GRANT ALL ON TABLE "public"."admin_users" TO "anon";
GRANT ALL ON TABLE "public"."admin_users" TO "authenticated";
GRANT ALL ON TABLE "public"."admin_users" TO "service_role";


GRANT ALL ON TABLE "public"."agent_group_members" TO "anon";
GRANT ALL ON TABLE "public"."agent_group_members" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_group_members" TO "service_role";


GRANT ALL ON TABLE "public"."agent_groups" TO "anon";
GRANT ALL ON TABLE "public"."agent_groups" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_groups" TO "service_role";


GRANT ALL ON TABLE "public"."ai_answer_cache" TO "anon";
GRANT ALL ON TABLE "public"."ai_answer_cache" TO "authenticated";
GRANT ALL ON TABLE "public"."ai_answer_cache" TO "service_role";


GRANT ALL ON TABLE "public"."alerts" TO "anon";
GRANT ALL ON TABLE "public"."alerts" TO "authenticated";
GRANT ALL ON TABLE "public"."alerts" TO "service_role";


GRANT ALL ON TABLE "public"."announcements" TO "anon";
GRANT ALL ON TABLE "public"."announcements" TO "authenticated";
GRANT ALL ON TABLE "public"."announcements" TO "service_role";


GRANT ALL ON TABLE "public"."api_keys" TO "anon";
GRANT ALL ON TABLE "public"."api_keys" TO "authenticated";
GRANT ALL ON TABLE "public"."api_keys" TO "service_role";


GRANT ALL ON TABLE "public"."audit_events" TO "anon";
GRANT ALL ON TABLE "public"."audit_events" TO "authenticated";
GRANT ALL ON TABLE "public"."audit_events" TO "service_role";


GRANT ALL ON TABLE "public"."audit_requests" TO "anon";
GRANT ALL ON TABLE "public"."audit_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."audit_requests" TO "service_role";


GRANT ALL ON TABLE "public"."campaign_recipients" TO "anon";
GRANT ALL ON TABLE "public"."campaign_recipients" TO "authenticated";
GRANT ALL ON TABLE "public"."campaign_recipients" TO "service_role";


GRANT ALL ON TABLE "public"."campaigns" TO "anon";
GRANT ALL ON TABLE "public"."campaigns" TO "authenticated";
GRANT ALL ON TABLE "public"."campaigns" TO "service_role";


GRANT ALL ON TABLE "public"."canned_responses" TO "anon";
GRANT ALL ON TABLE "public"."canned_responses" TO "authenticated";
GRANT ALL ON TABLE "public"."canned_responses" TO "service_role";


GRANT ALL ON TABLE "public"."channel_connections" TO "anon";
GRANT ALL ON TABLE "public"."channel_connections" TO "authenticated";
GRANT ALL ON TABLE "public"."channel_connections" TO "service_role";


GRANT ALL ON TABLE "public"."chatbot_scripts" TO "anon";
GRANT ALL ON TABLE "public"."chatbot_scripts" TO "authenticated";
GRANT ALL ON TABLE "public"."chatbot_scripts" TO "service_role";


GRANT ALL ON TABLE "public"."contacts" TO "anon";
GRANT ALL ON TABLE "public"."contacts" TO "authenticated";
GRANT ALL ON TABLE "public"."contacts" TO "service_role";


GRANT ALL ON TABLE "public"."conversation_agents" TO "anon";
GRANT ALL ON TABLE "public"."conversation_agents" TO "authenticated";
GRANT ALL ON TABLE "public"."conversation_agents" TO "service_role";


GRANT ALL ON TABLE "public"."conversation_labels" TO "anon";
GRANT ALL ON TABLE "public"."conversation_labels" TO "authenticated";
GRANT ALL ON TABLE "public"."conversation_labels" TO "service_role";


GRANT ALL ON TABLE "public"."conversation_memory" TO "anon";
GRANT ALL ON TABLE "public"."conversation_memory" TO "authenticated";
GRANT ALL ON TABLE "public"."conversation_memory" TO "service_role";


GRANT ALL ON TABLE "public"."conversation_metadata" TO "anon";
GRANT ALL ON TABLE "public"."conversation_metadata" TO "authenticated";
GRANT ALL ON TABLE "public"."conversation_metadata" TO "service_role";


GRANT ALL ON TABLE "public"."conversations" TO "anon";
GRANT ALL ON TABLE "public"."conversations" TO "authenticated";
GRANT ALL ON TABLE "public"."conversations" TO "service_role";


GRANT ALL ON TABLE "public"."coupon_redemptions" TO "anon";
GRANT ALL ON TABLE "public"."coupon_redemptions" TO "authenticated";
GRANT ALL ON TABLE "public"."coupon_redemptions" TO "service_role";


GRANT ALL ON TABLE "public"."coupons" TO "anon";
GRANT ALL ON TABLE "public"."coupons" TO "authenticated";
GRANT ALL ON TABLE "public"."coupons" TO "service_role";


GRANT ALL ON TABLE "public"."credit_usage" TO "anon";
GRANT ALL ON TABLE "public"."credit_usage" TO "authenticated";
GRANT ALL ON TABLE "public"."credit_usage" TO "service_role";


GRANT ALL ON TABLE "public"."external_api_connections" TO "anon";
GRANT ALL ON TABLE "public"."external_api_connections" TO "authenticated";
GRANT ALL ON TABLE "public"."external_api_connections" TO "service_role";


GRANT ALL ON TABLE "public"."extra_business_subscriptions" TO "anon";
GRANT ALL ON TABLE "public"."extra_business_subscriptions" TO "authenticated";
GRANT ALL ON TABLE "public"."extra_business_subscriptions" TO "service_role";


GRANT ALL ON TABLE "public"."integration_providers" TO "anon";
GRANT ALL ON TABLE "public"."integration_providers" TO "authenticated";
GRANT ALL ON TABLE "public"."integration_providers" TO "service_role";


GRANT ALL ON SEQUENCE "public"."invoice_number_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."invoice_number_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."invoice_number_seq" TO "service_role";


GRANT ALL ON TABLE "public"."invoices" TO "anon";
GRANT ALL ON TABLE "public"."invoices" TO "authenticated";
GRANT ALL ON TABLE "public"."invoices" TO "service_role";


GRANT ALL ON TABLE "public"."knowledge_document_chunks" TO "anon";
GRANT ALL ON TABLE "public"."knowledge_document_chunks" TO "authenticated";
GRANT ALL ON TABLE "public"."knowledge_document_chunks" TO "service_role";


GRANT ALL ON TABLE "public"."knowledge_labels" TO "anon";
GRANT ALL ON TABLE "public"."knowledge_labels" TO "authenticated";
GRANT ALL ON TABLE "public"."knowledge_labels" TO "service_role";


GRANT ALL ON TABLE "public"."message_attachments" TO "anon";
GRANT ALL ON TABLE "public"."message_attachments" TO "authenticated";
GRANT ALL ON TABLE "public"."message_attachments" TO "service_role";


GRANT ALL ON TABLE "public"."messages" TO "anon";
GRANT ALL ON TABLE "public"."messages" TO "authenticated";
GRANT ALL ON TABLE "public"."messages" TO "service_role";


GRANT ALL ON TABLE "public"."organization_subscriptions" TO "anon";
GRANT ALL ON TABLE "public"."organization_subscriptions" TO "authenticated";
GRANT ALL ON TABLE "public"."organization_subscriptions" TO "service_role";


GRANT ALL ON TABLE "public"."organizations" TO "anon";
GRANT ALL ON TABLE "public"."organizations" TO "authenticated";
GRANT ALL ON TABLE "public"."organizations" TO "service_role";


GRANT ALL ON TABLE "public"."other_subscriptions" TO "anon";
GRANT ALL ON TABLE "public"."other_subscriptions" TO "authenticated";
GRANT ALL ON TABLE "public"."other_subscriptions" TO "service_role";


GRANT ALL ON TABLE "public"."permission_slug_hierarchy" TO "anon";
GRANT ALL ON TABLE "public"."permission_slug_hierarchy" TO "authenticated";
GRANT ALL ON TABLE "public"."permission_slug_hierarchy" TO "service_role";


GRANT ALL ON TABLE "public"."permission_slugs" TO "anon";
GRANT ALL ON TABLE "public"."permission_slugs" TO "authenticated";
GRANT ALL ON TABLE "public"."permission_slugs" TO "service_role";


GRANT ALL ON TABLE "public"."plan_permissions" TO "anon";
GRANT ALL ON TABLE "public"."plan_permissions" TO "authenticated";
GRANT ALL ON TABLE "public"."plan_permissions" TO "service_role";


GRANT ALL ON TABLE "public"."plan_permissions_assignment" TO "anon";
GRANT ALL ON TABLE "public"."plan_permissions_assignment" TO "authenticated";
GRANT ALL ON TABLE "public"."plan_permissions_assignment" TO "service_role";


GRANT ALL ON TABLE "public"."plan_pricing" TO "anon";
GRANT ALL ON TABLE "public"."plan_pricing" TO "authenticated";
GRANT ALL ON TABLE "public"."plan_pricing" TO "service_role";


GRANT ALL ON TABLE "public"."pricing_plans" TO "anon";
GRANT ALL ON TABLE "public"."pricing_plans" TO "authenticated";
GRANT ALL ON TABLE "public"."pricing_plans" TO "service_role";


GRANT ALL ON TABLE "public"."pricing_plans_with_features" TO "anon";
GRANT ALL ON TABLE "public"."pricing_plans_with_features" TO "authenticated";
GRANT ALL ON TABLE "public"."pricing_plans_with_features" TO "service_role";


GRANT ALL ON TABLE "public"."profiles" TO "anon";
GRANT ALL ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";


GRANT ALL ON TABLE "public"."review_sources" TO "anon";
GRANT ALL ON TABLE "public"."review_sources" TO "authenticated";
GRANT ALL ON TABLE "public"."review_sources" TO "service_role";


GRANT ALL ON TABLE "public"."reviews" TO "anon";
GRANT ALL ON TABLE "public"."reviews" TO "authenticated";
GRANT ALL ON TABLE "public"."reviews" TO "service_role";


GRANT ALL ON TABLE "public"."role_permissions" TO "anon";
GRANT ALL ON TABLE "public"."role_permissions" TO "authenticated";
GRANT ALL ON TABLE "public"."role_permissions" TO "service_role";


GRANT ALL ON TABLE "public"."roles" TO "anon";
GRANT ALL ON TABLE "public"."roles" TO "authenticated";
GRANT ALL ON TABLE "public"."roles" TO "service_role";


GRANT ALL ON TABLE "public"."system_ai_tones" TO "anon";
GRANT ALL ON TABLE "public"."system_ai_tones" TO "authenticated";
GRANT ALL ON TABLE "public"."system_ai_tones" TO "service_role";


GRANT ALL ON TABLE "public"."system_domains" TO "anon";
GRANT ALL ON TABLE "public"."system_domains" TO "authenticated";
GRANT ALL ON TABLE "public"."system_domains" TO "service_role";


GRANT ALL ON TABLE "public"."team_notices" TO "anon";
GRANT ALL ON TABLE "public"."team_notices" TO "authenticated";
GRANT ALL ON TABLE "public"."team_notices" TO "service_role";


GRANT ALL ON TABLE "public"."team_ticket_counters" TO "anon";
GRANT ALL ON TABLE "public"."team_ticket_counters" TO "authenticated";
GRANT ALL ON TABLE "public"."team_ticket_counters" TO "service_role";


GRANT ALL ON TABLE "public"."teams" TO "anon";
GRANT ALL ON TABLE "public"."teams" TO "authenticated";
GRANT ALL ON TABLE "public"."teams" TO "service_role";


GRANT ALL ON TABLE "public"."team_with_plan_limits" TO "anon";
GRANT ALL ON TABLE "public"."team_with_plan_limits" TO "authenticated";
GRANT ALL ON TABLE "public"."team_with_plan_limits" TO "service_role";


GRANT ALL ON TABLE "public"."teams_email_templates_backup_20260727" TO "anon";
GRANT ALL ON TABLE "public"."teams_email_templates_backup_20260727" TO "authenticated";
GRANT ALL ON TABLE "public"."teams_email_templates_backup_20260727" TO "service_role";


GRANT ALL ON TABLE "public"."teams_ticket_fields_backup_20260727" TO "anon";
GRANT ALL ON TABLE "public"."teams_ticket_fields_backup_20260727" TO "authenticated";
GRANT ALL ON TABLE "public"."teams_ticket_fields_backup_20260727" TO "service_role";


GRANT ALL ON TABLE "public"."ticket_closing_reasons" TO "anon";
GRANT ALL ON TABLE "public"."ticket_closing_reasons" TO "authenticated";
GRANT ALL ON TABLE "public"."ticket_closing_reasons" TO "service_role";


GRANT ALL ON TABLE "public"."ticket_comments" TO "anon";
GRANT ALL ON TABLE "public"."ticket_comments" TO "authenticated";
GRANT ALL ON TABLE "public"."ticket_comments" TO "service_role";


GRANT ALL ON TABLE "public"."ticket_timeline_events" TO "anon";
GRANT ALL ON TABLE "public"."ticket_timeline_events" TO "authenticated";
GRANT ALL ON TABLE "public"."ticket_timeline_events" TO "service_role";


GRANT ALL ON TABLE "public"."tickets" TO "anon";
GRANT ALL ON TABLE "public"."tickets" TO "authenticated";
GRANT ALL ON TABLE "public"."tickets" TO "service_role";


GRANT ALL ON TABLE "public"."user_inbox_access" TO "anon";
GRANT ALL ON TABLE "public"."user_inbox_access" TO "authenticated";
GRANT ALL ON TABLE "public"."user_inbox_access" TO "service_role";


GRANT ALL ON TABLE "public"."user_notifications" TO "anon";
GRANT ALL ON TABLE "public"."user_notifications" TO "authenticated";
GRANT ALL ON TABLE "public"."user_notifications" TO "service_role";


GRANT ALL ON TABLE "public"."user_profile" TO "anon";
GRANT ALL ON TABLE "public"."user_profile" TO "authenticated";
GRANT ALL ON TABLE "public"."user_profile" TO "service_role";


GRANT ALL ON TABLE "public"."user_team_assignments" TO "anon";
GRANT ALL ON TABLE "public"."user_team_assignments" TO "authenticated";
GRANT ALL ON TABLE "public"."user_team_assignments" TO "service_role";


GRANT ALL ON TABLE "public"."user_role_status" TO "anon";
GRANT ALL ON TABLE "public"."user_role_status" TO "authenticated";
GRANT ALL ON TABLE "public"."user_role_status" TO "service_role";


GRANT ALL ON TABLE "public"."webhooks" TO "anon";
GRANT ALL ON TABLE "public"."webhooks" TO "authenticated";
GRANT ALL ON TABLE "public"."webhooks" TO "service_role";


ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";


ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";


ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";

-- ############################################################################
-- SECTION 2 — post-dump migrations   (2026-08-01 → 08-21)
-- ############################################################################

-- SECTION 1 was dumped on 2026-07-31 and only some of the later changes were
-- hand-merged back into it; these are the ten that were not.
--
-- Data backfills from the original drizzle/ files are omitted here: production
-- starts empty, so every one of them is a no-op. Each section notes what was
-- dropped and why.

-- ---------- 2.1  coupons: affiliate attribution, drop Stripe mirror ---------
-- Source: drizzle/coupons_affiliate_attribution.sql
-- Affiliate codes are folded into public.coupons instead of the separate
-- affiliate."PromoCode" tables: coupon_redemptions already records org_id and
-- revenue_generated, which is what a commission is calculated from.

ALTER TABLE public.coupons
  ADD COLUMN IF NOT EXISTS affiliate_id text,
  ADD COLUMN IF NOT EXISTS commission_rate numeric(5, 2),
  ADD COLUMN IF NOT EXISTS commission_duration_months integer;

-- affiliate_id deliberately has NO foreign key: the affiliate identity store is
-- moving to its own application. It is text, not uuid, because that app issues
-- Prisma cuids.
COMMENT ON COLUMN public.coupons.affiliate_id IS
  'Affiliate who earns commission on this code. Null = ordinary admin coupon, no commission. Intentionally unconstrained: the affiliate identity store lives in a separate application.';
COMMENT ON COLUMN public.coupons.commission_rate IS
  'Percent of revenue_generated paid to the affiliate. Null = inherit the affiliate profile default (currently 20). Ignored when affiliate_id is null.';
COMMENT ON COLUMN public.coupons.commission_duration_months IS
  'How many months commission accrues from a redemption before it stops. Null = inherit the affiliate program default (currently 12). Ignored when affiliate_id is null.';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'coupons_commission_rate_range') THEN
    ALTER TABLE public.coupons
      ADD CONSTRAINT coupons_commission_rate_range
      CHECK (commission_rate IS NULL OR (commission_rate >= 0 AND commission_rate <= 100));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'coupons_commission_duration_positive') THEN
    ALTER TABLE public.coupons
      ADD CONSTRAINT coupons_commission_duration_positive
      CHECK (commission_duration_months IS NULL OR commission_duration_months > 0);
  END IF;
END
$$;

-- Partial: nearly every coupon is an ordinary admin coupon with no affiliate,
-- and the only query this serves is "codes belonging to affiliate X".
CREATE INDEX IF NOT EXISTS idx_coupons_affiliate
  ON public.coupons (affiliate_id)
  WHERE affiliate_id IS NOT NULL;

-- Billing moved from Stripe to SkipCash (lib/billing/skipcash-billing.ts); these
-- three columns held Stripe object ids and nothing reads or writes them.
ALTER TABLE public.coupons
  DROP COLUMN IF EXISTS stripe_coupon_id,
  DROP COLUMN IF EXISTS stripe_promotion_code_id;

ALTER TABLE public.coupon_redemptions
  DROP COLUMN IF EXISTS stripe_event_id;

-- ---------- 2.2  team-scoped integration catalog + request inbox ------------
-- Source: drizzle/team_integration_requests.sql
-- The global catalog (integration_providers rows with team_id IS NULL) is a
-- curated list every team sees. Anything outside it is a request; on approval a
-- reviewer mints a TEAM-PRIVATE integration_providers row that only that team
-- sees. Key policy is mirrored in lib/integrations/team-integration-key.ts:
--   shape ^[a-z][a-z0-9_]{1,95}$ ; global keys may not start with "t_" ;
--   team-private keys are always "t_<32hex-of-team-id>_<slug>".
-- Embedding the team id keeps the existing UNIQUE(key) sufficient for global and
-- cross-team uniqueness, and the reserved prefix stops a private key shadowing a
-- global one.

ALTER TABLE public.integration_providers
  ADD COLUMN IF NOT EXISTS team_id uuid
    REFERENCES public.teams(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_integration_providers_team
  ON public.integration_providers (team_id);

COMMENT ON COLUMN public.integration_providers.team_id IS
  'Owning team for a team-private catalog entry, or NULL for a global entry. Team-private rows are minted on approval of a team_integration_requests row.';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'integration_providers_key_shape'
      AND conrelid = 'public.integration_providers'::regclass
  ) THEN
    ALTER TABLE public.integration_providers
      ADD CONSTRAINT integration_providers_key_shape
      CHECK (key ~ '^[a-z][a-z0-9_]{1,95}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'integration_providers_global_key_not_team_scoped'
      AND conrelid = 'public.integration_providers'::regclass
  ) THEN
    ALTER TABLE public.integration_providers
      ADD CONSTRAINT integration_providers_global_key_not_team_scoped
      CHECK (team_id IS NOT NULL OR key NOT LIKE 't\_%');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'integration_providers_team_key_prefixed'
      AND conrelid = 'public.integration_providers'::regclass
  ) THEN
    ALTER TABLE public.integration_providers
      ADD CONSTRAINT integration_providers_team_key_prefixed
      CHECK (team_id IS NULL OR key LIKE 't\_%');
  END IF;
END
$$;

-- The request inbox. Free text until approved; provider_id is backfilled when
-- the reviewer builds the team-private catalog entry.
CREATE TABLE IF NOT EXISTS public.team_integration_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  name text NOT NULL,                       -- requested integration, free text
  website_url text,                         -- vendor site / API docs
  use_case text,                            -- why they want it
  status text NOT NULL DEFAULT 'pending',   -- pending | approved | rejected
  requested_by uuid,
  reviewed_by uuid,
  reviewed_at timestamptz,
  provider_id uuid REFERENCES public.integration_providers(id) ON DELETE SET NULL,
  reject_reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz,
  CONSTRAINT team_integration_requests_status
    CHECK (status IN ('pending', 'approved', 'rejected'))
);

CREATE INDEX IF NOT EXISTS idx_team_integration_requests_team
  ON public.team_integration_requests (team_id);
CREATE INDEX IF NOT EXISTS idx_team_integration_requests_org
  ON public.team_integration_requests (org_id);
CREATE INDEX IF NOT EXISTS idx_team_integration_requests_status
  ON public.team_integration_requests (status);

-- At most one OPEN request per team for the same integration name.
CREATE UNIQUE INDEX IF NOT EXISTS uq_team_integration_requests_open
  ON public.team_integration_requests (team_id, lower(name))
  WHERE status = 'pending';

COMMENT ON TABLE public.team_integration_requests IS
  'Tenant requests for integrations outside the global catalog. Reviewed, then approval mints a team-private integration_providers row (provider_id).';

-- ---------- 2.3  ticket_closing_reasons: drop sends_resolved_email ----------
-- Source: drizzle/drop_ticket_closing_reasons_sends_resolved_email.sql
-- Closing a ticket no longer auto-sends the "Ticket Resolved" email based on the
-- chosen closing reason; an agent picks a template explicitly at close time.

ALTER TABLE public.ticket_closing_reasons
  DROP COLUMN IF EXISTS sends_resolved_email;

-- ---------- 2.4  knowledge chunks: keyword (BM25-style) search --------------
-- Source: drizzle/keyword_search_knowledge_chunks.sql
-- The keyword half of the hybrid retriever. It catches EXACT terms embeddings
-- blur together — "weekday" vs "weekend", "AED 199", product names — so it uses
-- the 'simple' text-search config (no stemming). A STORED generated column holds
-- the pre-computed tsvector and a GIN index makes matching an index lookup.
--
-- NOTE: on an empty table the generated column and the plain CREATE INDEX are
-- instant. Re-running either statement against a LARGE table would rewrite it
-- under ACCESS EXCLUSIVE — see the source file for the online path.

ALTER TABLE public.knowledge_document_chunks
  ADD COLUMN IF NOT EXISTS content_tsv tsvector
  GENERATED ALWAYS AS (to_tsvector('simple', coalesce(content, ''))) STORED;

CREATE INDEX IF NOT EXISTS knowledge_document_chunks_content_tsv_gin
  ON public.knowledge_document_chunks
  USING GIN (content_tsv);

DROP FUNCTION IF EXISTS public.keyword_search_knowledge_chunks(uuid, text, integer);

CREATE OR REPLACE FUNCTION public.keyword_search_knowledge_chunks(
  p_team_id uuid,
  p_query text,
  p_match_count integer DEFAULT 20
)
RETURNS TABLE(
  id uuid,
  content text,
  cta_url text,
  image_url text,
  extracted_content_type text,
  doc_tag text,
  rank double precision
)
LANGUAGE sql
STABLE
AS $function$
  SELECT
    kdc.id,
    kdc.content,
    kdc.cta_url,
    kdc.image_url,
    kdc.extracted_content_type,
    kdc.doc_tag::text AS doc_tag,
    ts_rank(kdc.content_tsv, websearch_to_tsquery('simple', p_query)) AS rank
  FROM knowledge_document_chunks kdc
  WHERE
    kdc.team_id = p_team_id
    AND kdc.is_active = true
    AND kdc.is_deleted = false
    AND kdc.approval_status = 'APPROVED'
    -- Validity window (offers/promos); null bounds are open.
    AND (kdc.start_date IS NULL OR kdc.start_date <= current_date)
    AND (kdc.end_date IS NULL OR kdc.end_date >= current_date)
    -- Index-backed match against the stored tsvector (uses the GIN index).
    AND kdc.content_tsv @@ websearch_to_tsquery('simple', p_query)
  ORDER BY rank DESC
  LIMIT p_match_count;
$function$;

-- ---------- 2.5  knowledge embeddings: bge-m3 (1024-dim) + HNSW + RPC -------
-- Sources: drizzle/knowledge_embedding_1024_bge_m3.sql
--          drizzle/pgvector_hnsw_and_match_rpc.sql
-- Chunk and query embeddings moved from Gemini gemini-embedding-2 (768-dim) to
-- Cloudflare Workers AI @cf/baai/bge-m3 (1024-dim, multilingual — notably better
-- Arabic recall). SECTION 1 still creates the column at vector(768) because the
-- dump predates the change; it is replaced here. On this empty database there
-- are no vectors to discard, and DROP + ADD is metadata-only either way.
--
-- Postgres is the single vector store (no Qdrant). The widget worker runs the
-- search on the READ REPLICA (HYPERDRIVE_READ), which picks up this index via WAL.

ALTER TABLE public.knowledge_document_chunks
  DROP COLUMN IF EXISTS embedding;
ALTER TABLE public.knowledge_document_chunks
  ADD COLUMN embedding extensions.vector(1024);

-- Partial HNSW index: only approved + active + not-deleted chunks are ever
-- searched, so the predicate matches the query filter exactly — smaller index,
-- faster build, less RAM.
--
-- NOTE: the plain form below is correct here (empty table, inside this
-- transaction). Rebuilding it later on a populated production table must use
-- CREATE INDEX CONCURRENTLY, off-peak, outside any transaction:
--     SET maintenance_work_mem = '2GB';
--     CREATE INDEX CONCURRENTLY IF NOT EXISTS knowledge_document_chunks_embedding_hnsw
--       ON public.knowledge_document_chunks
--       USING hnsw (embedding extensions.vector_cosine_ops)
--       WHERE is_active AND NOT is_deleted AND approval_status = 'APPROVED';
CREATE INDEX IF NOT EXISTS knowledge_document_chunks_embedding_hnsw
  ON public.knowledge_document_chunks
  USING hnsw (embedding extensions.vector_cosine_ops)
  WHERE is_active AND NOT is_deleted AND approval_status = 'APPROVED';

-- Modernized match_knowledge_chunks. Replaces the version created in SECTION 1:
-- adds the offer/promo validity window and returns doc_tag +
-- extracted_content_type (the worker needs them for plan-gating and telemetry).
-- content_type stays a SOFT hint (NULL = no filter) — a wrong label must never
-- hide a chunk. Dropped first because the return type changes.
DROP FUNCTION IF EXISTS public.match_knowledge_chunks(uuid, extensions.vector, double precision, integer, text);

CREATE OR REPLACE FUNCTION public.match_knowledge_chunks(
  p_team_id uuid,
  p_embedding extensions.vector,
  p_threshold double precision,
  p_match_count integer,
  p_content_type text DEFAULT NULL::text
)
RETURNS TABLE(
  id uuid,
  content text,
  cta_url text,
  image_url text,
  extracted_content_type text,
  doc_tag text,
  similarity double precision
)
LANGUAGE sql
STABLE
AS $function$
  SELECT
    kdc.id,
    kdc.content,
    kdc.cta_url,
    kdc.image_url,
    kdc.extracted_content_type,
    kdc.doc_tag::text AS doc_tag,
    1 - (kdc.embedding <=> p_embedding) AS similarity
  FROM knowledge_document_chunks kdc
  WHERE
    kdc.team_id = p_team_id
    AND kdc.is_active = true
    AND kdc.is_deleted = false
    AND kdc.approval_status = 'APPROVED'
    AND kdc.embedding IS NOT NULL
    AND (p_content_type IS NULL OR kdc.extracted_content_type = p_content_type)
    -- Validity window (offers/promos); null bounds are open.
    AND (kdc.start_date IS NULL OR kdc.start_date <= current_date)
    AND (kdc.end_date IS NULL OR kdc.end_date >= current_date)
    AND 1 - (kdc.embedding <=> p_embedding) > p_threshold
  ORDER BY kdc.embedding <=> p_embedding
  LIMIT p_match_count;
$function$;

-- Keep the search_path hardening from the original function (the <=> operator
-- lives in the extensions schema on Supabase; tables are referenced unqualified).
ALTER FUNCTION public.match_knowledge_chunks(uuid, extensions.vector, double precision, integer, text)
  SET search_path = public, extensions;

-- The widget worker calls this directly over Hyperdrive as the postgres role, so
-- no PostgREST (anon/authenticated) grant is required; keep it off PUBLIC.
REVOKE EXECUTE ON FUNCTION public.match_knowledge_chunks(uuid, extensions.vector, double precision, integer, text)
  FROM PUBLIC, anon, authenticated;

-- ---------- 2.6  chatbot_scripts: platform-admin block ----------------------
-- Source: drizzle/chatbot_scripts_admin_block.sql
-- Separate from the tenant's is_active switch. When admin_blocked is true the
-- widget worker stops serving the widget regardless of is_active
-- (is_widget_enabled = is_active AND NOT admin_blocked). Only the platform admin
-- panel sets or clears it; the tenant cannot.

ALTER TABLE public.chatbot_scripts
  ADD COLUMN IF NOT EXISTS admin_blocked boolean NOT NULL DEFAULT false;
ALTER TABLE public.chatbot_scripts
  ADD COLUMN IF NOT EXISTS admin_blocked_at timestamptz;
ALTER TABLE public.chatbot_scripts
  ADD COLUMN IF NOT EXISTS admin_block_reason text;

-- ---------- 2.7  chatbot_scripts: drop pre-chat contact capture -------------
-- Source: drizzle/chatbot_scripts_drop_contact_collection.sql
-- The dormant pre-chat contact-capture form ("System B") is gone; user-info
-- collection is handled entirely by the AI conversational flow via
-- teams.data_collection_config.
--
-- DEPLOY ORDER (irrelevant on a fresh database, critical anywhere else): the
-- updated worker + widget bundle must be live BEFORE these columns disappear,
-- because the old worker's chatbot_scripts SELECT names them.

ALTER TABLE public.chatbot_scripts DROP COLUMN IF EXISTS collect_user_info;
ALTER TABLE public.chatbot_scripts DROP COLUMN IF EXISTS contact_collection_config;

-- ---------- 2.8  knowledge chunks: last_indexed_at --------------------------
-- Source: drizzle/knowledge_last_indexed_at.sql
-- Records when a row's content was last (re)built, so the Knowledge Base can
-- show "Last indexed …". It matters most for REFLINK anchors, which are
-- re-crawled daily: job_completed_at keeps showing the FIRST crawl, so without
-- this a link not refreshed in weeks looks identical to one refreshed today.
--
-- A trigger rather than application code because the Cloud Run
-- knowledge-doc-handler — not the dashboard — flips a row to SUCCESS. Stamping
-- in the database means every writer gets it for free and it cannot drift from
-- the status it describes.
--
-- The backfill in the source file (copy job_completed_at into last_indexed_at
-- for already-SUCCESS rows) is omitted: the table is empty here.

ALTER TABLE public.knowledge_document_chunks
  ADD COLUMN IF NOT EXISTS last_indexed_at timestamptz;

COMMENT ON COLUMN public.knowledge_document_chunks.last_indexed_at IS
  'When the indexing pipeline last completed this row successfully. Set by trg_knowledge_chunks_last_indexed_at on each transition into job_status = SUCCESS; unlike job_completed_at it advances on every re-crawl.';

CREATE OR REPLACE FUNCTION public.knowledge_chunks_stamp_last_indexed_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Only a transition INTO SUCCESS counts. On UPDATE, a row already SUCCESS
  -- that is re-saved for an unrelated reason (e.g. is_active toggled) keeps its
  -- existing timestamp.
  IF NEW.job_status = 'SUCCESS'::public.status_enum
     AND (TG_OP = 'INSERT' OR OLD.job_status IS DISTINCT FROM 'SUCCESS'::public.status_enum)
  THEN
    NEW.last_indexed_at = now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_knowledge_chunks_last_indexed_at
  ON public.knowledge_document_chunks;

CREATE TRIGGER trg_knowledge_chunks_last_indexed_at
  BEFORE INSERT OR UPDATE OF job_status
  ON public.knowledge_document_chunks
  FOR EACH ROW
  EXECUTE FUNCTION public.knowledge_chunks_stamp_last_indexed_at();

-- ---------- 2.9  conversations: CSAT columns --------------------------------
-- Source: drizzle/conversations_csat_columns.sql
-- In-chat CSAT promoted out of conversations.metadata into real columns, so a
-- rating can be aggregated, filtered and indexed in Postgres instead of the CSAT
-- and Conversations Statistics reports streaming whole jsonb documents to the app.
--
--   csat_requested_at : the request was sent (NULL = never asked)
--   csat_rating       : the captured 1-5 score (NULL = not rated)
--   csat_rated_at     : when that score came in
-- Derived, no flag column needed:
--   pending = csat_requested_at IS NOT NULL AND csat_rating IS NULL
--
-- The metadata backfill and drizzle/conversations_csat_metadata_cleanup.sql are
-- omitted: there are no legacy rows on a fresh database.

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS csat_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS csat_rating       smallint,
  ADD COLUMN IF NOT EXISTS csat_rated_at     timestamptz;

ALTER TABLE public.conversations
  DROP CONSTRAINT IF EXISTS conversations_csat_rating_range;
ALTER TABLE public.conversations
  ADD CONSTRAINT conversations_csat_rating_range
  CHECK (csat_rating IS NULL OR (csat_rating BETWEEN 1 AND 5));

-- The CSAT + Conversations Statistics reports aggregate rated rows per team.
CREATE INDEX IF NOT EXISTS idx_conversations_team_csat_rating
  ON public.conversations (team_id, csat_rating)
  WHERE csat_rating IS NOT NULL;

-- "Asked but never answered" scans (follow-up, response-rate reporting).
CREATE INDEX IF NOT EXISTS idx_conversations_csat_pending
  ON public.conversations (team_id, csat_requested_at)
  WHERE csat_requested_at IS NOT NULL AND csat_rating IS NULL;

-- ############################################################################
-- SECTION 3 — reference / platform data
--
-- 261 rows of global platform config. Every statement is ON CONFLICT DO NOTHING.
-- ############################################################################

-- ReplyCleverly - production baseline: reference / platform data
-- Source project: eyimmgycowgjxqcsuftt (dev+staging)
-- Captured 2026-07-31. Runs after SECTION 1.
--
-- Contains ONLY global platform config. No tenant rows (organizations, teams,
-- user_profile, conversations, tickets, ...) are included.
-- Every statement is ON CONFLICT DO NOTHING, so re-running is safe.
--
-- No explicit BEGIN/COMMIT: run with `psql --single-transaction` (-1) so the
-- caller controls the transaction. This is what lets the CI workflow apply all
-- four files inside one transaction and ROLLBACK for a dry run -- an inner
-- COMMIT here would end that transaction early and make the dry run write.

-- ---------- permission_slugs (28 rows) ----------
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('members.view', 'Members', 'View Members', 'View org-level and team-level members.', 'ORG', true, '2026-07-16 17:21:11.390736', '2026-07-17 10:37:59.060284', 100) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('members.manage', 'Members', 'Manage Members', 'Add and manage org-level or team-level members.', 'ORG', true, '2026-07-16 17:21:11.390736', '2026-07-17 10:37:59.060284', 100) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('dashboard.view', 'Dashboard', 'View Dashboard', 'Overview metrics and home view.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 10) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('alerts.view', 'Alerts', 'View Alerts', 'Alert rules and notifications.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 20) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('alerts.manage', 'Alerts', 'Manage Alerts', 'Create and edit alert rules and notifications.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 20) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('conversations.view', 'Conversations', 'View Conversations', 'Inbox conversations and replies.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 30) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('conversations.manage', 'Conversations', 'Manage Conversations', 'Reply to, assign and close inbox conversations.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 30) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('reviews.view', 'Reviews', 'View Reviews', 'Incoming customer reviews to triage.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 40) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('reviews.manage', 'Reviews', 'Manage Reviews', 'Reply to and manage customer reviews.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 40) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('tickets.view', 'Tickets', 'View Tickets', 'Support tickets and their lifecycle.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 50) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('tickets.manage', 'Tickets', 'Manage Tickets', 'Create, assign and resolve support tickets.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 50) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('ai_setup.view', 'AI Setup', 'View AI Setup', 'AI Agent, Customer Service and Customer Reviews configuration.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 60) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('ai_setup.manage', 'AI Setup', 'Manage AI Setup', 'Edit AI Agent, Customer Service and Customer Reviews configuration.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 60) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('crm.view', 'CRM', 'View CRM', 'Customer contacts and CRM records.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 70) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('crm.manage', 'CRM', 'Manage CRM', 'Create and edit customer contacts and CRM records.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 70) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('contacts.export', 'CRM', 'Export Contacts', 'Export customer contact data (sensitive).', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 70) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('marketing.view', 'Marketing', 'View Marketing', 'Campaigns and marketing tools.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 80) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('marketing.manage', 'Marketing', 'Manage Marketing', 'Create and run campaigns and marketing tools.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 80) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('reports.view', 'Reports', 'View Reports', 'Analytics and reporting.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 90) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('reports.export', 'Reports', 'Export Reports', 'Export analytics and reporting data (sensitive).', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 90) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('roles.view', 'Roles', 'View Roles', 'Roles and their permissions.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 110) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('roles.manage', 'Roles', 'Manage Roles', 'Create and edit roles and their permissions.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 110) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('settings.view', 'Settings', 'View Settings', 'Business settings, branding and SSO.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 120) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('settings.manage', 'Settings', 'Manage Settings', 'Edit business settings, branding and SSO.', 'BOTH', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:45:21.766579', 120) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('live_agent.view', 'Live Agents', 'View Live Agents', 'See the live-agent roster and toggle your own presence.', 'BOTH', true, '2026-07-17 10:37:59.060284', NULL, 105) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('live_agent.manage', 'Live Agents', 'Manage Live Agents', 'Enable or disable agents, set capacity and manage presence.', 'BOTH', true, '2026-07-17 10:37:59.060284', NULL, 105) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('agent_group.view', 'Agent Groups', 'View Agent Groups', 'See agent groups and their members.', 'BOTH', true, '2026-07-17 13:31:22.235868', NULL, 106) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slugs (slug, category, label, description, allowed_scope, is_active, created_at, updated_at, sort_order) VALUES ('agent_group.manage', 'Agent Groups', 'Manage Agent Groups', 'Create agent groups and manage their members.', 'BOTH', true, '2026-07-17 13:31:22.235868', NULL, 106) ON CONFLICT DO NOTHING;

-- ---------- permission_slug_hierarchy (14 rows) ----------
INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug, is_active, created_at, updated_at) VALUES ('alerts.manage', 'alerts.view', true, '2026-07-05 20:05:12.040068', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug, is_active, created_at, updated_at) VALUES ('conversations.manage', 'conversations.view', true, '2026-07-05 20:05:12.040068', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug, is_active, created_at, updated_at) VALUES ('reviews.manage', 'reviews.view', true, '2026-07-05 20:05:12.040068', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug, is_active, created_at, updated_at) VALUES ('tickets.manage', 'tickets.view', true, '2026-07-05 20:05:12.040068', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug, is_active, created_at, updated_at) VALUES ('ai_setup.manage', 'ai_setup.view', true, '2026-07-05 20:05:12.040068', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug, is_active, created_at, updated_at) VALUES ('crm.manage', 'crm.view', true, '2026-07-05 20:05:12.040068', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug, is_active, created_at, updated_at) VALUES ('contacts.export', 'crm.view', true, '2026-07-05 20:05:12.040068', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug, is_active, created_at, updated_at) VALUES ('marketing.manage', 'marketing.view', true, '2026-07-05 20:05:12.040068', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug, is_active, created_at, updated_at) VALUES ('reports.export', 'reports.view', true, '2026-07-05 20:05:12.040068', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug, is_active, created_at, updated_at) VALUES ('roles.manage', 'roles.view', true, '2026-07-05 20:05:12.040068', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug, is_active, created_at, updated_at) VALUES ('settings.manage', 'settings.view', true, '2026-07-05 20:05:12.040068', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug, is_active, created_at, updated_at) VALUES ('members.manage', 'members.view', true, '2026-07-05 20:05:12.040068', '2026-07-16 17:21:11.390736') ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug, is_active, created_at, updated_at) VALUES ('live_agent.manage', 'live_agent.view', true, '2026-07-17 10:37:59.060284', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.permission_slug_hierarchy (parent_permission_slug, child_permission_slug, is_active, created_at, updated_at) VALUES ('agent_group.manage', 'agent_group.view', true, '2026-07-17 13:31:22.235868', NULL) ON CONFLICT DO NOTHING;

-- ---------- pricing_plans (5 rows) ----------
INSERT INTO public.pricing_plans (id, name, slogan, price, created_at, is_active, is_trial, has_offer, offer_text, discount_type, discount_value, price_after_discount, updated_at, billing_days, is_popular, is_visible_to_public, is_custom_pricing) VALUES ('free', 'Free', 'Get started at no cost', 0.0000, '2026-06-27 11:50:25.374819+00', true, false, false, NULL, NULL, NULL, 0.0000, NULL, 30, false, true, false) ON CONFLICT DO NOTHING;
INSERT INTO public.pricing_plans (id, name, slogan, price, created_at, is_active, is_trial, has_offer, offer_text, discount_type, discount_value, price_after_discount, updated_at, billing_days, is_popular, is_visible_to_public, is_custom_pricing) VALUES ('starter', 'Starter', 'For growing businesses', 49.0000, '2026-06-27 11:50:25.374819+00', true, false, false, NULL, NULL, NULL, 49.0000, NULL, 30, false, true, false) ON CONFLICT DO NOTHING;
INSERT INTO public.pricing_plans (id, name, slogan, price, created_at, is_active, is_trial, has_offer, offer_text, discount_type, discount_value, price_after_discount, updated_at, billing_days, is_popular, is_visible_to_public, is_custom_pricing) VALUES ('growth', 'Growth', 'Most popular', 99.0000, '2026-06-27 11:50:25.374819+00', true, false, false, NULL, NULL, NULL, 99.0000, NULL, 30, true, true, false) ON CONFLICT DO NOTHING;
INSERT INTO public.pricing_plans (id, name, slogan, price, created_at, is_active, is_trial, has_offer, offer_text, discount_type, discount_value, price_after_discount, updated_at, billing_days, is_popular, is_visible_to_public, is_custom_pricing) VALUES ('scale', 'Scale', 'For high volume', 299.0000, '2026-06-27 11:50:25.374819+00', true, false, false, NULL, NULL, NULL, 299.0000, NULL, 30, false, true, false) ON CONFLICT DO NOTHING;
INSERT INTO public.pricing_plans (id, name, slogan, price, created_at, is_active, is_trial, has_offer, offer_text, discount_type, discount_value, price_after_discount, updated_at, billing_days, is_popular, is_visible_to_public, is_custom_pricing) VALUES ('enterprise', 'Enterprise', 'Tailored to your needs', 0.0000, '2026-06-27 11:50:25.374819+00', true, false, false, NULL, NULL, NULL, 0.0000, NULL, 30, false, true, true) ON CONFLICT DO NOTHING;

-- ---------- plan_pricing (7 rows) ----------
INSERT INTO public.plan_pricing (id, plan_id, billing_interval, price, price_after_discount, billing_days, trial_days, is_active, created_at, updated_at, stripe_product_id, stripe_price_id) VALUES ('c3a0efab-b68d-4f6a-bc6c-5f3f985ef128', 'free', 'monthly', 0.0000, 0.0000, 30, 0, true, '2026-07-01 22:16:20.604225+00', NULL, 'prod_UoVcif9FGz98q1', 'price_1Tosb6GjJYk5MR3vm838Dbcv') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_pricing (id, plan_id, billing_interval, price, price_after_discount, billing_days, trial_days, is_active, created_at, updated_at, stripe_product_id, stripe_price_id) VALUES ('2c1e42f7-ecd9-4b45-8160-f0705e061da9', 'starter', 'monthly', 49.0000, 49.0000, 30, 0, true, '2026-07-01 22:16:20.604225+00', '2026-07-03 09:41:54.411945+00', 'prod_UofnDfunEbm4ky', 'price_1Tp2S4GjJYk5MR3vEu1RXsIb') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_pricing (id, plan_id, billing_interval, price, price_after_discount, billing_days, trial_days, is_active, created_at, updated_at, stripe_product_id, stripe_price_id) VALUES ('de032d1e-03f8-411d-835a-aab0490d5719', 'starter', 'yearly', 588.0000, 588.0000, 365, 60, true, '2026-07-01 22:16:20.604225+00', '2026-07-03 09:41:54.411945+00', 'prod_UofnDfunEbm4ky', 'price_1Tp2S5GjJYk5MR3vmsMrpkNv') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_pricing (id, plan_id, billing_interval, price, price_after_discount, billing_days, trial_days, is_active, created_at, updated_at, stripe_product_id, stripe_price_id) VALUES ('320cc153-46c6-4d7e-8927-b8a78cdefc56', 'growth', 'monthly', 99.0000, 99.0000, 30, 0, true, '2026-07-01 22:16:20.604225+00', '2026-07-03 09:41:54.411945+00', 'prod_Uofn4louoR5nOQ', 'price_1Tp2S5GjJYk5MR3vWxQlQZIR') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_pricing (id, plan_id, billing_interval, price, price_after_discount, billing_days, trial_days, is_active, created_at, updated_at, stripe_product_id, stripe_price_id) VALUES ('0c2b97ca-3121-477b-92a6-ae56ac4fb3d1', 'growth', 'yearly', 1188.0000, 1188.0000, 365, 60, true, '2026-07-01 22:16:20.604225+00', '2026-07-03 09:41:54.411945+00', 'prod_Uofn4louoR5nOQ', 'price_1Tp2S6GjJYk5MR3vFkctx0nC') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_pricing (id, plan_id, billing_interval, price, price_after_discount, billing_days, trial_days, is_active, created_at, updated_at, stripe_product_id, stripe_price_id) VALUES ('744ec9d6-1f09-4d79-a503-013635e1c2ec', 'scale', 'monthly', 299.0000, 299.0000, 30, 0, true, '2026-07-01 22:16:20.604225+00', '2026-07-03 09:41:54.411945+00', 'prod_Uofnjab62UCsuM', 'price_1Tp2S6GjJYk5MR3v246Y6WID') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_pricing (id, plan_id, billing_interval, price, price_after_discount, billing_days, trial_days, is_active, created_at, updated_at, stripe_product_id, stripe_price_id) VALUES ('cd1d7cb0-f3f9-4a7b-a1a0-5a2caad169fc', 'scale', 'yearly', 3588.0000, 3588.0000, 365, 60, true, '2026-07-01 22:16:20.604225+00', '2026-07-03 09:41:54.411945+00', 'prod_Uofnjab62UCsuM', 'price_1Tp2S7GjJYk5MR3vs4wYpJ7H') ON CONFLICT DO NOTHING;

-- ---------- plan_permissions (40 rows) ----------
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('max_businesses_allowed', '1', 'Maximum number of businesses (teams) on the plan; -1 = unlimited', 'number', true, '2026-07-01 21:30:01.062066+00', NULL, 'Businesses') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('enabled_channels', 'website', 'Channels enabled for the plan (e.g. website, all)', 'text', true, '2026-07-01 21:30:01.062066+00', NULL, 'Channels') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('smart_alerts_enabled', 'false', 'Smart alert notifications', 'boolean', true, '2026-07-01 21:30:01.062066+00', NULL, 'Smart Alerts') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('ai_image_responses_enabled', 'false', 'AI image responses', 'boolean', true, '2026-07-01 21:30:01.062066+00', NULL, 'Image Responses') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('cta_automation_enabled', 'false', 'CTA automation in AI replies', 'boolean', true, '2026-07-01 21:30:01.062066+00', NULL, 'CTA Automation') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('upsell_offers_enabled', 'false', 'Upsell and promotional offers', 'boolean', true, '2026-07-01 21:30:01.062066+00', NULL, 'Upsell/Offers') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('whitelabel_enabled', 'false', 'Remove "Powered by ReplyCleverly" branding across the organization''s customer-facing experiences.', 'boolean', true, '2026-07-03 13:51:08.818842+00', NULL, 'White Labeling') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('ai_response_enabled', 'false', 'Autonomous AI replies to customer messages.', 'boolean', true, '2026-07-06 17:48:41.182741+00', NULL, 'AI Response') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('ai_customer_service_enabled', 'false', 'AI customer service product (ticketing, live-agent workflows).', 'boolean', true, '2026-07-06 17:48:41.182741+00', NULL, 'AI Customer Service') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('ai_customer_review_enabled', 'false', 'AI review management product (review inbox, AI reply drafts).', 'boolean', true, '2026-07-06 17:48:41.182741+00', NULL, 'AI Customer Review') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('api_integrations_enabled', 'false', 'ReplyCleverly API keys and external API connections.', 'boolean', true, '2026-07-06 17:48:41.182741+00', NULL, 'API Integration') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('webhooks_enabled', 'false', 'Outbound webhooks to customer systems.', 'boolean', true, '2026-07-06 17:48:41.182741+00', NULL, 'Webhook Integration') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('ai_voice_enabled', 'false', 'AI Voice calling channels (Twilio/Telnyx/Exotel/SIP). Internal gate — not shown on the pricing page.', 'boolean', true, '2026-07-06 17:48:41.182741+00', NULL, NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('knowledge_base_storage_mb', '5', 'Knowledge base storage limit in MB; -1 = unlimited', 'number', true, '2026-07-01 21:30:01.062066+00', '2026-07-06 18:11:18.117725+00', 'KB Storage') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('smart_booking_enabled', 'false', 'Smart appointment booking', 'boolean', true, '2026-07-01 21:30:01.062066+00', '2026-07-06 18:16:10.189573+00', 'Booking & Reservations') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('ai_chat_assist_enabled', 'false', 'AI Chat Assist knowledge-base tab / feature', 'boolean', true, '2026-07-01 21:30:01.062066+00', '2026-07-06 18:16:10.189573+00', 'AI Smart Assist') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('online_payments_enabled', 'false', 'Accept online payments', 'boolean', true, '2026-07-01 21:30:01.062066+00', '2026-07-06 18:16:10.189573+00', 'Payment Integration') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('on_premise_deployment_enabled', 'false', 'On-premise deployment', 'boolean', true, '2026-07-01 21:30:01.062066+00', '2026-07-06 18:28:34.13958+00', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('data_tokenization_enabled', 'false', 'Data tokenization for sensitive fields', 'boolean', true, '2026-07-01 21:30:01.062066+00', '2026-07-06 18:28:34.13958+00', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('custom_integration_enabled', 'false', 'Enterprise: custom integrations built for the customer.', 'boolean', true, '2026-07-06 18:28:34.13958+00', NULL, NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('custom_features_enabled', 'false', 'Enterprise: bespoke product features.', 'boolean', true, '2026-07-06 18:28:34.13958+00', NULL, NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('mobile_apps_enabled', 'false', 'Enterprise: mobile app access.', 'boolean', true, '2026-07-06 18:28:34.13958+00', NULL, NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('sla_enabled', 'false', 'Enterprise: guaranteed service-level agreement.', 'boolean', true, '2026-07-06 18:28:34.13958+00', NULL, NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('dedicated_account_manager_enabled', 'false', 'Enterprise: dedicated account manager.', 'boolean', true, '2026-07-06 18:28:34.13958+00', NULL, NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('e2e_encryption_enabled', 'false', 'Enterprise: end-to-end encryption.', 'boolean', true, '2026-07-06 18:28:34.13958+00', NULL, NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('custom_api_development_enabled', 'false', 'Enterprise: custom API development.', 'boolean', true, '2026-07-06 18:28:34.13958+00', NULL, NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('advanced_analytics_enabled', 'false', 'Enterprise: advanced analytics.', 'boolean', true, '2026-07-06 18:28:34.13958+00', NULL, NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('role_management_enabled', 'false', 'Allow creation and management of custom roles and permissions', 'boolean', true, '2026-07-04 08:46:50.42993+00', '2026-07-06 19:41:26.278099+00', 'Role Management') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('review_google_enabled', 'false', 'Google Business Profile review platform (connect, sync, reply).', 'boolean', true, '2026-07-07 13:07:57.952926+00', NULL, NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('review_trustpilot_enabled', 'false', 'Trustpilot review platform.', 'boolean', true, '2026-07-07 13:07:57.952926+00', NULL, NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('review_tripadvisor_enabled', 'false', 'TripAdvisor review platform.', 'boolean', true, '2026-07-07 13:07:57.952926+00', NULL, NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('review_booking_enabled', 'false', 'Booking.com review platform.', 'boolean', true, '2026-07-07 13:07:57.952926+00', NULL, NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('review_yelp_enabled', 'false', 'Yelp review platform.', 'boolean', true, '2026-07-07 13:07:57.952926+00', NULL, NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('review_airbnb_enabled', 'false', 'Airbnb review templates (manual replies).', 'boolean', true, '2026-07-07 13:07:57.952926+00', NULL, NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('review_custom_api_enabled', 'false', 'Custom review platform via webhook / REST API.', 'boolean', true, '2026-07-07 13:07:57.952926+00', NULL, NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('ai_credits_per_month', '50', 'Pooled AI credits included with the plan per month; -1 = unlimited', 'number', true, '2026-07-12 12:21:48.10787+00', NULL, 'AI Credits') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('team_collaboration_enabled', 'false', 'Live human agents, shared inbox, conversation assignment, and internal notes.', 'boolean', true, '2026-07-15 19:31:39.603063+00', NULL, 'Live Agents & Team Collaboration') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('sso_saml_enabled', 'false', 'Single sign-on via SAML', 'boolean', true, '2026-07-01 21:30:01.062066+00', NULL, 'SSO / SAML') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('ai_ticketing_enabled', 'false', 'AI-created support tickets: the Tickets page and ticket settings.', 'boolean', true, '2026-07-17 19:48:51.932536+00', NULL, 'AI Ticketing') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions (permission_code, default_value, description, data_type, is_active, created_at, updated_at, label) VALUES ('audit_logs_enabled', 'false', 'Audit logging', 'boolean', true, '2026-07-01 21:30:01.062066+00', NULL, 'Audit Logs') ON CONFLICT DO NOTHING;

-- ---------- plan_permissions_assignment (114 rows) ----------
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('c02f1acc-7fdb-4be5-84a2-c002495fab8a', 'starter', 'max_businesses_allowed', '2026-07-01 21:46:32.561899+00', NULL, true, '1') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('f6e913b9-e149-4b8d-8304-737fb59e5093', 'starter', 'enabled_channels', '2026-07-01 21:46:32.561899+00', NULL, true, 'all') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('84ef0407-a738-4602-9e02-d0def1928506', 'growth', 'max_businesses_allowed', '2026-07-01 21:48:41.089624+00', NULL, true, '1') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('0f68348c-ce5b-4f31-bdb9-823b06039201', 'growth', 'enabled_channels', '2026-07-01 21:48:41.089624+00', NULL, true, 'all') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('5af38ac9-5c72-4d07-a558-1f262a14cd74', 'growth', 'ai_chat_assist_enabled', '2026-07-01 21:48:41.089624+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('854d8779-e9ba-4cc9-838c-afa7faa45a12', 'growth', 'smart_alerts_enabled', '2026-07-01 21:48:41.089624+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('74acb588-01d0-4045-b815-ba826cfb90fd', 'growth', 'ai_image_responses_enabled', '2026-07-01 21:48:41.089624+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('4bad80ef-d01c-4f5d-87e8-c19bed4f5989', 'growth', 'cta_automation_enabled', '2026-07-01 21:48:41.089624+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('fe311616-06c9-481a-adc7-d87fb4aa4d41', 'growth', 'smart_booking_enabled', '2026-07-01 21:48:41.089624+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('c7ee904f-7c08-41f0-a570-87a33f8f6204', 'growth', 'upsell_offers_enabled', '2026-07-01 21:48:41.089624+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('7813ddf4-a8d9-4211-a8f8-4cc9903dda9f', 'scale', 'max_businesses_allowed', '2026-07-01 21:49:20.856997+00', NULL, true, '1') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('f564259b-9097-41ea-8cdd-e799c4b45a9e', 'scale', 'enabled_channels', '2026-07-01 21:49:20.856997+00', NULL, true, 'all') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('d9ce4b2e-a015-47d9-8c20-5ee842cb2cd1', 'scale', 'ai_chat_assist_enabled', '2026-07-01 21:49:20.856997+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('e0e8d921-5fcc-44c8-a823-668399f598a5', 'scale', 'smart_alerts_enabled', '2026-07-01 21:49:20.856997+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('e63191d4-cbf4-4892-b99f-23cdc5f45c58', 'scale', 'ai_image_responses_enabled', '2026-07-01 21:49:20.856997+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('94dbbb64-fa96-4f24-afff-4d2f134ad98f', 'scale', 'cta_automation_enabled', '2026-07-01 21:49:20.856997+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('4e058825-0ee2-4ca7-a7bc-aa66a87ef2e0', 'scale', 'smart_booking_enabled', '2026-07-01 21:49:20.856997+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('30a0e16d-da1c-4adc-9545-5c45d5b70ff8', 'scale', 'upsell_offers_enabled', '2026-07-01 21:49:20.856997+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('152b9f93-12ba-4713-9063-c02bd600b23a', 'scale', 'online_payments_enabled', '2026-07-01 21:49:20.856997+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('c735f191-62e1-4724-aa8f-b8de2413bc33', 'scale', 'sso_saml_enabled', '2026-07-01 21:49:20.856997+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('9af1075d-5780-4293-a7a2-ac8c37352f0e', 'scale', 'audit_logs_enabled', '2026-07-01 21:49:20.856997+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('c2f8adad-d76a-4c02-ad1d-9744d5a27a2f', 'enterprise', 'max_businesses_allowed', '2026-07-01 21:49:47.874524+00', NULL, true, '-1') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('82848281-c156-4a1b-9c54-562606f93bbf', 'enterprise', 'enabled_channels', '2026-07-01 21:49:47.874524+00', NULL, true, 'all') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('67b45267-73a1-484b-b814-44be5b2d4116', 'enterprise', 'ai_chat_assist_enabled', '2026-07-01 21:49:47.874524+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('986471ec-69d6-4f39-838c-fd21de850e4f', 'enterprise', 'smart_alerts_enabled', '2026-07-01 21:49:47.874524+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('df97e8b2-4975-458f-bebe-7bf635104481', 'enterprise', 'knowledge_base_storage_mb', '2026-07-01 21:49:47.874524+00', NULL, true, '-1') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('08b2124a-be10-4f61-9128-152f582d4c8d', 'enterprise', 'ai_image_responses_enabled', '2026-07-01 21:49:47.874524+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('923fcf3e-ae4f-4372-b661-100901c46459', 'enterprise', 'cta_automation_enabled', '2026-07-01 21:49:47.874524+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('368c4f85-07e8-4fef-a152-6d5857ca62c6', 'enterprise', 'smart_booking_enabled', '2026-07-01 21:49:47.874524+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('412c4ef1-7d9f-4b2f-a353-cc9405602833', 'enterprise', 'upsell_offers_enabled', '2026-07-01 21:49:47.874524+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('5acadfc4-4215-41b6-805c-aba357cb7b26', 'enterprise', 'online_payments_enabled', '2026-07-01 21:49:47.874524+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('eed43e7c-f887-4ca5-a475-f536eccaa2f3', 'enterprise', 'sso_saml_enabled', '2026-07-01 21:49:47.874524+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('06336aac-e22a-4f60-b502-ffac4de81640', 'enterprise', 'audit_logs_enabled', '2026-07-01 21:49:47.874524+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('769511ea-555f-40a6-a411-8a5ad54cf6b5', 'enterprise', 'on_premise_deployment_enabled', '2026-07-01 21:49:47.874524+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('3324fdd9-43c1-4f5f-9c80-b4e27b436217', 'enterprise', 'data_tokenization_enabled', '2026-07-01 21:49:47.874524+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('74b28ffc-4247-48b3-9fb6-7e13ff96039f', 'scale', 'whitelabel_enabled', '2026-07-03 13:51:27.703579+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('7fe2b4c1-9614-4cfc-a9c0-028eb321da97', 'enterprise', 'whitelabel_enabled', '2026-07-03 13:51:27.703579+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('14a147ac-5575-4f28-9780-d999b7f58eed', 'enterprise', 'webhooks_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('208b724b-83ef-45cf-b8ed-1a5e6c9192c6', 'growth', 'ai_voice_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('456d6519-9efd-4487-81ce-beece861ad5b', 'scale', 'ai_customer_service_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('ab988d38-33ea-4cdb-8569-d04aabec1eac', 'scale', 'api_integrations_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('0cc2ddd9-b6ad-4386-8e5f-c5e250de03cd', 'enterprise', 'ai_customer_service_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('9837ddc3-e240-4fd2-a86b-946a34fb2076', 'enterprise', 'api_integrations_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('349be51b-1d05-4728-9b4f-811b72e16395', 'growth', 'ai_response_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('1edab5e4-fa34-42fb-98a6-64121949351a', 'growth', 'ai_customer_review_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('3c540e3b-5855-4e0e-8300-67d977ff90a5', 'scale', 'webhooks_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('6c55cde7-3bcd-44ba-b83c-f1ec3e63e46d', 'growth', 'ai_customer_service_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('889b11f6-ef93-4113-95ba-f4d577971b89', 'enterprise', 'ai_response_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('674b15ef-e5eb-47ab-9be1-c3011262ead1', 'starter', 'ai_response_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('7a520b0f-1ed7-44d7-8856-a5e4bc8d5a6c', 'enterprise', 'ai_customer_review_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('63036305-7520-42ce-bbbd-dcd9253d57d7', 'free', 'ai_response_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('cc275c9a-4eb6-4d74-8ade-158413f1664e', 'scale', 'ai_voice_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('379a9144-1b3a-42ce-b002-104dfaa3e1b8', 'scale', 'ai_customer_review_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('4338baac-dbf7-4bf8-9eb3-6f739cfa5ed5', 'starter', 'ai_voice_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('d99c220b-b32d-4d0b-9164-0353b8b0bb16', 'enterprise', 'ai_voice_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('5f96c13b-45ca-4e7b-8b54-02ec702b4b9a', 'free', 'ai_voice_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('8e2b2637-27af-4aa8-a69e-26e5a3df761f', 'scale', 'ai_response_enabled', '2026-07-06 17:48:41.182741+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('d90b1c2c-a084-4f20-96d9-f659b4ac55ea', 'starter', 'cta_automation_enabled', '2026-07-06 18:11:18.117725+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('e34af00d-8869-44f9-b2d8-098de439fa3b', 'starter', 'ai_image_responses_enabled', '2026-07-06 18:11:18.117725+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('557be4ad-d8a8-456b-b709-66e94c919f16', 'starter', 'ai_chat_assist_enabled', '2026-07-01 21:46:32.561899+00', '2026-07-06 18:11:18.117725+00', true, 'false') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('91f6327e-fe2f-4d28-a6e7-7ff504e7afbe', 'starter', 'smart_alerts_enabled', '2026-07-01 21:46:32.561899+00', '2026-07-06 18:11:18.117725+00', true, 'false') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('eb3734f6-ad60-4504-b5d8-da22d10d34c0', 'starter', 'knowledge_base_storage_mb', '2026-07-01 21:46:32.561899+00', '2026-07-06 18:11:18.117725+00', true, '250') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('a29d2824-85f1-4f98-a854-c91ba0a49b89', 'growth', 'knowledge_base_storage_mb', '2026-07-01 21:48:41.089624+00', '2026-07-06 18:11:18.117725+00', true, '1024') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('6803995a-33cb-4e92-b393-730a9b10984d', 'scale', 'knowledge_base_storage_mb', '2026-07-01 21:49:20.856997+00', '2026-07-06 18:11:18.117725+00', true, '3072') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('19d67aef-007d-40b1-9ee0-6244f5d80c59', 'enterprise', 'custom_features_enabled', '2026-07-06 18:28:34.13958+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('f37443fd-6621-4eff-a831-7c188f23c946', 'enterprise', 'advanced_analytics_enabled', '2026-07-06 18:28:34.13958+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('8bddb748-1122-4cb2-b3aa-6f98e8741a46', 'enterprise', 'custom_integration_enabled', '2026-07-06 18:28:34.13958+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('08c261ab-0645-41a0-b29c-ab7ea1d7169d', 'enterprise', 'dedicated_account_manager_enabled', '2026-07-06 18:28:34.13958+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('a8e40024-10dc-4726-8cf0-2e03a01d6619', 'enterprise', 'custom_api_development_enabled', '2026-07-06 18:28:34.13958+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('972a8e72-841c-4a24-a9c4-7517fbf25a33', 'enterprise', 'mobile_apps_enabled', '2026-07-06 18:28:34.13958+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('6baf4723-b693-4c95-9da6-970e59aabb30', 'enterprise', 'sla_enabled', '2026-07-06 18:28:34.13958+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('8104d215-8622-4465-ac3f-b996852b77e6', 'enterprise', 'e2e_encryption_enabled', '2026-07-06 18:28:34.13958+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('5912603b-c658-4dfd-81b6-a674c85120cb', 'starter', 'role_management_enabled', '2026-07-06 19:41:26.278099+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('71206541-9d8a-441c-a34d-211c0874a7a0', 'growth', 'role_management_enabled', '2026-07-06 19:41:26.278099+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('b757c721-ebb8-41dd-9aad-cc37a6e6397d', 'scale', 'role_management_enabled', '2026-07-06 19:41:26.278099+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('0af80919-1322-4c87-8c10-77dd92a88469', 'enterprise', 'role_management_enabled', '2026-07-06 19:41:26.278099+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('f4ff31e2-9c2f-4b5e-84c1-f1778e9216c1', 'starter', 'review_google_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('17944a57-6993-424e-ad43-0421b49ce309', 'growth', 'review_google_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('29164f00-62af-4d36-a909-291eca68b800', 'scale', 'review_google_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('82bc9043-b0ff-4ed3-b7f5-a409534e7fa6', 'enterprise', 'review_google_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('402c17da-cf71-4901-adb0-1ec021b1a6da', 'starter', 'review_trustpilot_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('b0dcae42-e3b9-4634-91af-4fd294194d9f', 'growth', 'review_trustpilot_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('5cdae190-b84d-4b9b-a62f-580275da0e70', 'scale', 'review_trustpilot_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('f5d98b96-88ad-4143-9733-eb1ef8c2731b', 'enterprise', 'review_trustpilot_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('9e8cb0fb-623a-4205-ba10-2e2321e1002e', 'starter', 'review_tripadvisor_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('95367211-fb33-4c15-b7af-939a48634bbd', 'growth', 'review_tripadvisor_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('819043c6-988f-4ed8-84e2-411d0063c4f2', 'scale', 'review_tripadvisor_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('b509b456-b43b-4065-b1de-40e3f7e76ad1', 'enterprise', 'review_tripadvisor_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('c63ae109-50de-41fa-8ac3-3a28b92b71bc', 'starter', 'review_booking_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('c5044404-1842-4ac9-a733-ee1f5bdb8a72', 'growth', 'review_booking_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('6f6eb07d-58f9-43f5-b365-114dfb754980', 'scale', 'review_booking_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('12ca8e4e-6f47-4aed-87a1-f2a3120015df', 'enterprise', 'review_booking_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('f1a21b0e-3314-4809-be9d-d5ad830ec1e5', 'starter', 'review_yelp_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('dac74989-64af-4aad-9128-dfd6a9c5d31d', 'growth', 'review_yelp_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('170fbd02-01e5-4203-bd43-c6a9e9d69a97', 'scale', 'review_yelp_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('94fcd457-c971-4211-95e1-c8bc97fc62bc', 'enterprise', 'review_yelp_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('8c6e231d-77ad-4367-a956-bb43465357f3', 'starter', 'review_airbnb_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('6dd40938-526d-453a-83fc-63655f2fce9a', 'growth', 'review_airbnb_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('fd54ff09-cda5-4331-8eaa-d50b283c3acc', 'scale', 'review_airbnb_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('628b213f-5ec1-4f32-9dd1-353590643e4c', 'enterprise', 'review_airbnb_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('e50179a0-ff25-45e6-9e55-d39eeb997d2e', 'scale', 'review_custom_api_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('39439386-5790-4d7c-ba23-876965ab9553', 'enterprise', 'review_custom_api_enabled', '2026-07-07 13:07:57.952926+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('60887a4c-b702-4352-8ccd-525906f0e4c6', 'enterprise', 'ai_credits_per_month', '2026-07-01 21:49:47.874524+00', '2026-07-12 12:21:48.10787+00', true, '-1') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('c8b5bcc5-02bb-4d55-88aa-288218ab8eef', 'starter', 'ai_credits_per_month', '2026-07-01 21:46:32.561899+00', '2026-07-12 12:21:48.10787+00', true, '2000') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('12794b1c-873d-43d9-a5c5-62ac3d1abe21', 'growth', 'ai_credits_per_month', '2026-07-01 21:48:41.089624+00', '2026-07-12 12:21:48.10787+00', true, '5000') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('910b50a4-910d-4dd0-8f08-8e7713dd162c', 'scale', 'ai_credits_per_month', '2026-07-01 21:49:20.856997+00', '2026-07-12 12:21:48.10787+00', true, '20000') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('229afa30-ee42-43ec-8a9b-fe13f98ea415', 'growth', 'team_collaboration_enabled', '2026-07-15 19:31:39.603063+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('bcba5135-49b2-4973-bdc8-a7b66ba68e70', 'scale', 'team_collaboration_enabled', '2026-07-15 19:31:39.603063+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('abf63dc0-68eb-4eac-a3bb-38dc02f54dca', 'enterprise', 'team_collaboration_enabled', '2026-07-15 19:31:39.603063+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('ee33a4d6-8ec0-4b33-8bd9-4bafaa4b15d8', 'starter', 'team_collaboration_enabled', '2026-07-15 19:31:39.603063+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('d64a7f6f-adc2-4d1f-b722-3454514c38f7', 'starter', 'ai_ticketing_enabled', '2026-07-17 19:48:51.932536+00', NULL, true, 'false') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('b1ded3c5-6668-4fb6-8b1e-c3e1050f9303', 'growth', 'ai_ticketing_enabled', '2026-07-17 19:48:51.932536+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('0126dea9-411d-4442-b4c9-1bae74821b95', 'scale', 'ai_ticketing_enabled', '2026-07-17 19:48:51.932536+00', NULL, true, 'true') ON CONFLICT DO NOTHING;
INSERT INTO public.plan_permissions_assignment (id, plan_id, permission_code, created_at, updated_at, is_active, limit_value) VALUES ('f4c412ee-1406-41bd-94ca-7c47b986932a', 'enterprise', 'ai_ticketing_enabled', '2026-07-17 19:48:51.932536+00', NULL, true, 'true') ON CONFLICT DO NOTHING;

-- ---------- addon_pricing (6 rows) ----------
INSERT INTO public.addon_pricing (id, addon_code, kind, amount, stripe_product_id, stripe_price_id, is_active, created_at, updated_at, credits, label) VALUES ('2a0de31a-83da-4a6e-a952-50afcce85f45', 'credits_3k', 'recurring', 50.0000, 'prod_UogtjYNnMCAHYs', 'price_1Tp3VdGjJYk5MR3vUOrqrtDt', true, '2026-07-02 22:50:07.515032+00', '2026-07-03 09:37:35.355047+00', 3000, '3,000 credits') ON CONFLICT DO NOTHING;
INSERT INTO public.addon_pricing (id, addon_code, kind, amount, stripe_product_id, stripe_price_id, is_active, created_at, updated_at, credits, label) VALUES ('7803731e-eefc-4e9d-b9eb-50662074c98c', 'credits_8k', 'recurring', 100.0000, 'prod_UogtjYNnMCAHYs', 'price_1Tp3VdGjJYk5MR3vDyz6guWx', true, '2026-07-02 22:50:07.515032+00', '2026-07-03 09:37:35.355047+00', 8000, '8,000 credits') ON CONFLICT DO NOTHING;
INSERT INTO public.addon_pricing (id, addon_code, kind, amount, stripe_product_id, stripe_price_id, is_active, created_at, updated_at, credits, label) VALUES ('a463f34b-5e43-458e-8bd0-66c555b0c6ba', 'extra_business', 'recurring', 25.0000, 'prod_UogtjYNnMCAHYs', 'price_1Tp3VeGjJYk5MR3v7I1n6Znv', true, '2026-07-02 22:50:07.515032+00', '2026-07-03 09:37:35.355047+00', NULL, '+1 Business') ON CONFLICT DO NOTHING;
INSERT INTO public.addon_pricing (id, addon_code, kind, amount, stripe_product_id, stripe_price_id, is_active, created_at, updated_at, credits, label) VALUES ('0bca7794-6586-4398-816f-47f703b2d697', 'whitelabel', 'recurring', 25.0000, 'prod_UogtjYNnMCAHYs', 'price_1Tp3VeGjJYk5MR3voLAPgp14', true, '2026-07-02 22:50:07.515032+00', '2026-07-03 09:37:35.355047+00', NULL, 'Whitelabel') ON CONFLICT DO NOTHING;
INSERT INTO public.addon_pricing (id, addon_code, kind, amount, stripe_product_id, stripe_price_id, is_active, created_at, updated_at, credits, label) VALUES ('9ee4de0f-0f1c-428e-bcfd-42a3af78e050', 'onboarding', 'one_time', 149.0000, 'prod_UogtjYNnMCAHYs', 'price_1Tp3VeGjJYk5MR3vZd0jEBk5', true, '2026-07-02 22:50:07.515032+00', '2026-07-03 09:37:35.355047+00', NULL, 'Onboarding') ON CONFLICT DO NOTHING;
INSERT INTO public.addon_pricing (id, addon_code, kind, amount, stripe_product_id, stripe_price_id, is_active, created_at, updated_at, credits, label) VALUES ('b9a98791-278e-4100-b77a-092c29cc23f0', 'credits_1k', 'recurring', 20.0000, 'prod_UogtjYNnMCAHYs', 'price_1Tp3VcGjJYk5MR3v9r15Xs6Q', true, '2026-07-02 22:50:07.515032+00', '2026-07-03 09:37:35.355047+00', 1000, '1,000 credits') ON CONFLICT DO NOTHING;

-- ---------- integration_providers (21 rows) ----------
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('9ef6bef7-5df4-48d5-aa6f-f5fcf16b05aa', 'review_google', 'review', 'Google Business Profile', 'Read and reply to Google Maps reviews via the Business Profile API.', 'review_google_enabled', NULL, '{"access": "connect", "source": "GOOGLE", "refLabel": "Google Place ID", "actionIcon": "ti-plug-connected", "actionLabel": "Connect", "refPlaceholder": "e.g. ChIJN1t_tDeuEmsRUsoyG83frY4"}', 'available', 310, true, '2026-07-07 12:25:45.451703+00', NULL, 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('016c9161-025a-4019-851f-bf0860eccd88', 'whatsapp', 'chat', 'WhatsApp', 'Reply to WhatsApp Business conversations.', 'enabled_channels', 'whatsapp', '{"fields": [{"key": "accessToken", "label": "Access token", "secret": true, "required": true, "placeholder": "Meta system-user access token"}, {"key": "graphVersion", "label": "Graph API version (optional)", "required": false, "placeholder": "v21.0"}, {"key": "appSecret", "label": "App secret", "secret": true, "required": true, "placeholder": "Your Meta app''s App Secret — verifies webhook signatures"}, {"key": "verifyToken", "label": "Webhook verify token", "secret": true, "required": true, "placeholder": "Same token you enter in Meta webhook setup"}], "externalIdHint": "The WhatsApp Cloud API phone-number ID inbound webhooks are addressed to.", "externalIdLabel": "Phone number ID", "externalIdPlaceholder": "e.g. 106540352242922"}', 'available', 10, true, '2026-07-06 20:01:08.536062+00', '2026-07-26 06:59:06.163713+00', 'dualhook', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('d0254324-b5c3-417d-8a43-8488acb82824', 'line', 'chat', 'LINE', 'Reply to LINE Official Account messages.', 'enabled_channels', 'line', '{"fields": [{"key": "channelAccessToken", "label": "Channel access token", "secret": true, "required": true, "placeholder": "Long-lived channel access token"}], "externalIdHint": "The LINE Official Account channel ID.", "externalIdLabel": "Channel ID", "externalIdPlaceholder": "e.g. 1656008923"}', 'available', 50, true, '2026-07-06 20:01:08.536062+00', '2026-07-07 13:28:07.367469+00', 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('d8fa42fd-425b-4884-860c-fa21a1e83d93', 'twitter', 'chat', 'Twitter / X', 'Handle DMs and mentions on X.', 'enabled_channels', 'twitter', '{"fields": [{"key": "bearerToken", "label": "Bearer token", "secret": true, "required": true, "placeholder": "OAuth2 token with dm.write scope"}], "externalIdHint": "The numeric X account id that receives DMs.", "externalIdLabel": "Account ID", "externalIdPlaceholder": "e.g. 2244994945"}', 'available', 60, true, '2026-07-06 20:01:08.536062+00', '2026-07-07 13:28:07.367469+00', 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('fd7157b6-e6ee-4295-9b4a-afa94ec1fc25', 'facebook', 'chat', 'Facebook Messenger', 'Respond to Messenger conversations and Page comments.', 'enabled_channels', 'facebook', '{"fields": [{"key": "pageAccessToken", "label": "Page access token", "secret": true, "required": true, "placeholder": "Meta page access token"}, {"key": "appSecret", "label": "App secret", "secret": true, "required": true, "placeholder": "Your Meta app''s App Secret — verifies webhook signatures"}, {"key": "verifyToken", "label": "Webhook verify token", "secret": true, "required": true, "placeholder": "Same token you enter in Meta webhook setup"}], "externalIdHint": "The page whose Messenger conversations route here.", "externalIdLabel": "Facebook Page ID", "externalIdPlaceholder": "e.g. 104297561234567"}', 'available', 30, true, '2026-07-06 20:01:08.536062+00', '2026-07-26 06:59:06.163713+00', 'nango', '{"targetNoun": "Facebook Page", "buttonLabel": "Connect with Facebook", "providerConfigKey": "facebook"}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('ca9add2b-38b6-441c-aa90-ee4eea6f1afe', 'telegram', 'chat', 'Telegram', 'Connect a Telegram bot for chats.', 'enabled_channels', 'telegram', '{"fields": [{"key": "botToken", "label": "Bot token", "secret": true, "required": true, "placeholder": "123456:ABC-DEF…"}], "externalIdHint": "The numeric bot id (the part of the bot token before the colon).", "externalIdLabel": "Bot ID", "externalIdPlaceholder": "e.g. 7123456789"}', 'available', 40, true, '2026-07-06 20:01:08.536062+00', '2026-07-07 13:28:07.367469+00', 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('1c8ad8b2-6c97-4f97-aaef-ada56f1be037', 'review_airbnb', 'review', 'Airbnb', 'No public API. Set templates here and reply manually in Airbnb. Reviews won''t appear in Review Inbox.', 'review_airbnb_enabled', NULL, '{"access": "manual", "source": "AIRBNB", "refLabel": "Airbnb listing ID or URL", "actionIcon": "ti-template", "actionLabel": "Set Up Templates", "staticBadge": {"icon": "ti-pencil", "label": "Manual only"}, "refPlaceholder": "e.g. 12345678", "actionSecondary": true}', 'available', 360, true, '2026-07-07 12:25:45.451703+00', NULL, 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('cd0e3be2-3caa-4d4b-b00d-6e1136453d00', 'review_custom', 'review', 'Custom API Integration', 'Connect any review platform using a custom webhook or REST API endpoint.', 'review_custom_api_enabled', NULL, '{"access": "custom", "source": "CUSTOM", "refLabel": "Endpoint URL or reference", "actionIcon": "ti-plus", "actionLabel": "Add Custom Channel", "refPlaceholder": "e.g. https://api.yourplatform.com/reviews", "credentialFields": [{"key": "apiKey", "label": "API key / bearer token", "secret": true, "required": false, "placeholder": "Credential sent to your endpoint"}, {"key": "webhookSecret", "label": "Webhook signing secret", "secret": true, "required": false, "placeholder": "Used to verify inbound review webhooks"}]}', 'available', 370, true, '2026-07-07 12:25:45.451703+00', NULL, 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('0c293dd4-4c74-4bfd-b62b-7c3ce7c6aacc', 'sms', 'chat', 'SMS (Twilio)', 'Two-way SMS messaging via Twilio.', 'enabled_channels', 'sms', '{"fields": [{"key": "accountSid", "label": "Account SID", "required": true, "placeholder": "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}, {"key": "authToken", "label": "Auth token", "secret": true, "required": true, "placeholder": "Twilio auth token"}, {"key": "messagingServiceSid", "label": "Messaging service SID (optional)", "required": false, "placeholder": "MGxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}], "externalIdHint": "The E.164 number customers text — Twilio''s \"To\" on inbound webhooks.", "externalIdLabel": "Twilio phone number", "externalIdPlaceholder": "+15551234567"}', 'available', 70, true, '2026-07-06 20:01:08.536062+00', '2026-07-07 13:28:07.367469+00', 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('651f03ba-6592-4529-a76b-58f6c3348e80', 'review_trustpilot', 'review', 'Trustpilot', 'Full read + respond API. Connect your Trustpilot business account.', 'review_trustpilot_enabled', NULL, '{"access": "connect", "source": "TRUSTPILOT", "refLabel": "Trustpilot business URL or ID", "actionIcon": "ti-plug-connected", "actionLabel": "Connect", "refPlaceholder": "e.g. www.trustpilot.com/review/yourbrand.com", "credentialFields": [{"key": "apiKey", "label": "API key", "secret": true, "required": false, "placeholder": "Trustpilot API key"}, {"key": "apiSecret", "label": "API secret", "secret": true, "required": false, "placeholder": "Trustpilot API secret"}, {"key": "businessUserId", "label": "Business user ID (for replies)", "secret": false, "required": false, "placeholder": "From your Trustpilot business user profile"}]}', 'available', 320, true, '2026-07-07 12:25:45.451703+00', '2026-07-07 21:29:54.467242+00', 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('048979db-ace0-44be-8ba3-ded8acb64733', 'review_booking', 'review', 'Booking.com', 'Read guest reviews and post property responses via the Connectivity API.', 'review_booking_enabled', NULL, '{"access": "connect", "source": "BOOKING", "refLabel": "Booking.com property (hotel) ID", "actionIcon": "ti-plug-connected", "actionLabel": "Connect", "refPlaceholder": "e.g. 1234567", "credentialFields": [{"key": "username", "label": "Machine account username", "secret": false, "required": false, "placeholder": "Connectivity machine account username"}, {"key": "password", "label": "Machine account password", "secret": true, "required": false, "placeholder": "Connectivity machine account password"}]}', 'available', 340, true, '2026-07-07 12:25:45.451703+00', '2026-07-08 07:27:28.161021+00', 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('0b3feedc-78e8-4067-854e-f279846148a5', 'review_yelp', 'review', 'Yelp', 'Sync review excerpts via the Yelp Fusion API (paid Yelp plan, usage-billed). Live replies need Yelp partner access; otherwise replies save here to post manually.', 'review_yelp_enabled', NULL, '{"access": "connect", "source": "YELP", "refLabel": "Yelp business ID or URL", "actionIcon": "ti-plug-connected", "actionLabel": "Connect", "staticBadge": {"icon": "ti-coin", "label": "Paid Yelp API"}, "refPlaceholder": "e.g. your-business-name-city", "credentialFields": [{"key": "apiKey", "label": "Fusion API key", "secret": true, "required": false, "placeholder": "Yelp Fusion (Places) API key"}, {"key": "businessUserToken", "label": "Partner access token (optional, for replies)", "secret": true, "required": false, "placeholder": "Respond-to-Reviews business user token"}]}', 'available', 350, true, '2026-07-07 12:25:45.451703+00', '2026-07-08 07:55:26.060832+00', 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('2078c006-ed1a-4113-a308-fdb277bfac69', 'review_tripadvisor', 'review', 'TripAdvisor', 'Sync the latest reviews via the Tripadvisor Content API (5,000 free calls/month, then pay-as-you-grow). Replies save here to post in the Management Center.', 'review_tripadvisor_enabled', NULL, '{"access": "connect", "source": "TRIPADVISOR", "refLabel": "TripAdvisor location ID or URL", "actionIcon": "ti-plug-connected", "actionLabel": "Connect", "staticBadge": {"icon": "ti-coin", "label": "Content API"}, "refPlaceholder": "e.g. 12345678", "credentialFields": [{"key": "apiKey", "label": "Content API key", "secret": true, "required": false, "placeholder": "Tripadvisor Content API key"}]}', 'available', 330, true, '2026-07-07 12:25:45.451703+00', '2026-07-08 08:29:05.147556+00', 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('812bb2ad-2b19-4dd8-8fa3-ce996cd82947', 'tiktok', 'chat', 'TikTok', 'Reply to TikTok direct messages.', 'enabled_channels', 'tiktok', '{"fields": [{"key": "accessToken", "label": "Access token", "secret": true, "required": true, "placeholder": "Business API access token"}, {"key": "clientSecret", "label": "Client secret", "secret": true, "required": true, "placeholder": "App client secret (verifies webhooks)"}, {"key": "businessId", "label": "Business ID", "secret": false, "required": false, "placeholder": "Defaults to the account open ID"}], "externalIdHint": "The authorized TikTok business account''s open ID (user_openid from the OAuth grant).", "externalIdLabel": "Business account open ID", "externalIdPlaceholder": "e.g. 74230000000000000"}', 'available', 80, true, '2026-07-06 20:01:08.536062+00', '2026-07-07 13:28:07.367469+00', 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('c4a7eea7-e868-432f-8fb6-b762d6c60dc5', 'twilio_voice', 'voice', 'Twilio', 'Voice calling via Twilio.', 'ai_voice_enabled', NULL, NULL, 'coming_soon', 110, true, '2026-07-06 20:01:08.536062+00', '2026-07-07 13:28:07.367469+00', 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('28517516-0fbf-4256-a48c-5a5000b664bb', 'telnyx', 'voice', 'Telnyx', 'Voice calling via Telnyx.', 'ai_voice_enabled', NULL, NULL, 'coming_soon', 120, true, '2026-07-06 20:01:08.536062+00', '2026-07-07 13:28:07.367469+00', 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('58d87236-da66-4ce3-a65f-6fe5df8e7baf', 'exotel', 'voice', 'Exotel', 'Voice calling via Exotel.', 'ai_voice_enabled', NULL, NULL, 'coming_soon', 130, true, '2026-07-06 20:01:08.536062+00', '2026-07-07 13:28:07.367469+00', 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('1f60457f-dd02-4ea8-b6d0-3fc001212fed', 'sip', 'voice', 'SIP (FreePBX)', 'Connect a SIP / FreePBX trunk.', 'ai_voice_enabled', NULL, NULL, 'coming_soon', 140, true, '2026-07-06 20:01:08.536062+00', '2026-07-07 13:28:07.367469+00', 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('9c504ab3-c27d-4b6f-a45e-52baa94fe372', 'payment_gateway', 'payment', 'Payment gateway', 'Collect payments inside conversations.', 'online_payments_enabled', NULL, NULL, 'coming_soon', 210, true, '2026-07-06 20:01:08.536062+00', '2026-07-07 13:28:07.367469+00', 'manual', '{}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('48c500d1-4b9e-4e5e-b939-e45143902923', 'instagram', 'chat', 'Instagram', 'Manage Instagram DMs, comments, and story mentions.', 'enabled_channels', 'instagram', '{"fields": [{"key": "pageAccessToken", "label": "Page access token", "secret": true, "required": true, "placeholder": "Meta page access token"}, {"key": "appSecret", "label": "App secret", "secret": true, "required": true, "placeholder": "Your Meta app''s App Secret — verifies webhook signatures"}, {"key": "verifyToken", "label": "Webhook verify token", "secret": true, "required": true, "placeholder": "Same token you enter in Meta webhook setup"}], "externalIdHint": "The IG professional account (or linked page) ID that receives DMs.", "externalIdLabel": "Instagram account / page ID", "externalIdPlaceholder": "e.g. 17841400000000000"}', 'available', 20, true, '2026-07-06 20:01:08.536062+00', '2026-07-26 06:59:06.163713+00', 'nango', '{"targetNoun": "Instagram account", "buttonLabel": "Connect with Instagram", "providerConfigKey": "instagram"}') ON CONFLICT DO NOTHING;
INSERT INTO public.integration_providers (id, key, category, name, description, plan_permission_key, channel_key, connect_spec, availability, sort_order, is_enabled, created_at, updated_at, auth_mode, auth_config) VALUES ('ff9cdf86-c366-46dc-8236-55e6f59a02f7', 'linkedin', 'chat', 'LinkedIn', 'Reply to LinkedIn messages.', 'enabled_channels', 'linkedin', '{"fields": [{"key": "accessToken", "label": "Access token", "secret": true, "required": true, "placeholder": "LinkedIn OAuth access token"}], "externalIdHint": "The LinkedIn organization (or member) URN whose messages route here.", "externalIdLabel": "Organization URN / ID", "externalIdPlaceholder": "e.g. urn:li:organization:12345678"}', 'available', 90, true, '2026-07-30 06:35:25.000019+00', NULL, 'nango', '{"targetNoun": "LinkedIn account", "buttonLabel": "Connect with LinkedIn", "providerConfigKey": "linkedin"}') ON CONFLICT DO NOTHING;

-- ---------- system_ai_tones (6 rows) ----------
INSERT INTO public.system_ai_tones (key, display_name, ai_prompt, is_active, created_at, updated_at) VALUES ('professional', 'Professional', 'Maintain a polished, professional tone: courteous, competent, and clear.', true, '2026-07-23 18:41:19.92665+00', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_ai_tones (key, display_name, ai_prompt, is_active, created_at, updated_at) VALUES ('friendly', 'Friendly', 'Keep a warm, friendly tone: approachable and personable, like talking to a helpful friend.', true, '2026-07-23 18:41:19.92665+00', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_ai_tones (key, display_name, ai_prompt, is_active, created_at, updated_at) VALUES ('formal', 'Formal', 'Use a formal, respectful tone with precise wording, no slang, and full sentences.', true, '2026-07-23 18:41:19.92665+00', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_ai_tones (key, display_name, ai_prompt, is_active, created_at, updated_at) VALUES ('casual', 'Casual', 'Use a relaxed, casual tone: conversational, light, and easy-going.', true, '2026-07-23 18:41:19.92665+00', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_ai_tones (key, display_name, ai_prompt, is_active, created_at, updated_at) VALUES ('empathetic', 'Empathetic', 'Lead with empathy by acknowledging the customer''s feelings before moving to solutions.', true, '2026-07-23 18:41:19.92665+00', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_ai_tones (key, display_name, ai_prompt, is_active, created_at, updated_at) VALUES ('enthusiastic', 'Enthusiastic', 'Be upbeat and enthusiastic, showing genuine excitement about helping.', true, '2026-07-23 18:41:19.92665+00', NULL) ON CONFLICT DO NOTHING;

-- ---------- system_domains (18 rows) ----------
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('retail-ecommerce', 'Retail & E-commerce', 'Online stores, boutiques, supermarkets, electronics.', '{"allowedTopics": ["products", "pricing", "availability", "orders", "shipping", "returns", "store location", "opening hours"], "subIndustries": [{"key": "fashion-store", "displayName": "fashion store"}, {"key": "electronics-store", "displayName": "electronics store"}, {"key": "beauty-store", "displayName": "beauty store"}, {"key": "grocery-store", "displayName": "grocery store"}, {"key": "supermarket", "displayName": "supermarket"}, {"key": "boutique", "displayName": "boutique"}, {"key": "marketplace-seller", "displayName": "marketplace seller"}, {"key": "home-decor-shop", "displayName": "home decor shop"}, {"key": "jewelry-store", "displayName": "jewelry store"}, {"key": "bookstore", "displayName": "bookstore"}, {"key": "toy-store", "displayName": "toy store"}, {"key": "pet-store", "displayName": "pet store"}, {"key": "sporting-goods-store", "displayName": "sporting goods store"}, {"key": "online-store", "displayName": "online store"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Retail & E-commerce business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: products, pricing, availability, orders, shipping, returns, store location, opening hours. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('food-beverage', 'Food & Beverage', 'Restaurants, cafes, bakeries, catering.', '{"allowedTopics": ["menu", "pricing", "reservations", "opening hours", "delivery", "location", "offers"], "subIndustries": [{"key": "restaurant", "displayName": "restaurant"}, {"key": "cafe", "displayName": "cafe"}, {"key": "bakery", "displayName": "bakery"}, {"key": "cloud-kitchen", "displayName": "cloud kitchen"}, {"key": "catering-company", "displayName": "catering company"}, {"key": "fast-food", "displayName": "fast food"}, {"key": "fine-dining", "displayName": "fine dining"}, {"key": "food-truck", "displayName": "food truck"}, {"key": "juice-bar", "displayName": "juice bar"}, {"key": "dessert-shop", "displayName": "dessert shop"}, {"key": "bar-pub", "displayName": "bar / pub"}, {"key": "grocery-store", "displayName": "grocery store"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Food & Beverage business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: menu, pricing, reservations, opening hours, delivery, location, offers. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('hospitality-travel', 'Hospitality & Travel', 'Hotels, resorts, travel agencies, tourism.', '{"allowedTopics": ["room availability", "pricing", "bookings", "check-in / check-out", "amenities", "location", "cancellation policy"], "subIndustries": [{"key": "hotel", "displayName": "hotel"}, {"key": "resort", "displayName": "resort"}, {"key": "motel", "displayName": "motel"}, {"key": "hostel", "displayName": "hostel"}, {"key": "travel-agency", "displayName": "travel agency"}, {"key": "tour-operator", "displayName": "tour operator"}, {"key": "vacation-rental", "displayName": "vacation rental"}, {"key": "cruise-line", "displayName": "cruise line"}, {"key": "airline-services", "displayName": "airline services"}, {"key": "car-rental", "displayName": "car rental"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Hospitality & Travel business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: room availability, pricing, bookings, check-in / check-out, amenities, location, cancellation policy. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('entertainment-leisure', 'Entertainment & Leisure', 'Parks, gaming centers, event venues, cinemas.', '{"allowedTopics": ["tickets", "pricing", "timings", "events", "bookings", "location", "age policy"], "subIndustries": [{"key": "amusement-park", "displayName": "amusement park"}, {"key": "gaming-center", "displayName": "gaming center"}, {"key": "event-venue", "displayName": "event venue"}, {"key": "cinema", "displayName": "cinema"}, {"key": "theater", "displayName": "theater"}, {"key": "nightclub", "displayName": "nightclub"}, {"key": "bowling-alley", "displayName": "bowling alley"}, {"key": "escape-room", "displayName": "escape room"}, {"key": "museum", "displayName": "museum"}, {"key": "zoo-aquarium", "displayName": "zoo / aquarium"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Entertainment & Leisure business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: tickets, pricing, timings, events, bookings, location, age policy. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('healthcare', 'Healthcare', 'Clinics, dental, pharmacies, labs, home care.', '{"allowedTopics": ["appointments", "services", "doctors", "opening hours", "insurance", "location", "pricing policy"], "subIndustries": [{"key": "clinic", "displayName": "clinic"}, {"key": "dental-clinic", "displayName": "dental clinic"}, {"key": "hospital", "displayName": "hospital"}, {"key": "pharmacy", "displayName": "pharmacy"}, {"key": "laboratory", "displayName": "laboratory"}, {"key": "physiotherapy-center", "displayName": "physiotherapy center"}, {"key": "veterinary-clinic", "displayName": "veterinary clinic"}, {"key": "home-healthcare", "displayName": "home healthcare"}, {"key": "optician", "displayName": "optician"}, {"key": "mental-health-clinic", "displayName": "mental health clinic"}, {"key": "diagnostic-center", "displayName": "diagnostic center"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Healthcare business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: appointments, services, doctors, opening hours, insurance, location, pricing policy. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('education', 'Education', 'Schools, universities, tutors, training centers.', '{"allowedTopics": ["courses", "admissions", "fees", "schedules", "location", "enrollment", "certifications"], "subIndustries": [{"key": "school", "displayName": "school"}, {"key": "university", "displayName": "university"}, {"key": "college", "displayName": "college"}, {"key": "tutoring-center", "displayName": "tutoring center"}, {"key": "training-institute", "displayName": "training institute"}, {"key": "online-course-provider", "displayName": "online course provider"}, {"key": "nursery-preschool", "displayName": "nursery / preschool"}, {"key": "language-school", "displayName": "language school"}, {"key": "vocational-training", "displayName": "vocational training"}, {"key": "coaching-center", "displayName": "coaching center"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Education business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: courses, admissions, fees, schedules, location, enrollment, certifications. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('real-estate-construction', 'Real Estate & Construction', 'Brokers, developers, contractors, property services.', '{"allowedTopics": ["listings", "pricing", "viewings", "availability", "services", "location", "documents"], "subIndustries": [{"key": "real-estate-broker", "displayName": "real estate broker"}, {"key": "property-developer", "displayName": "property developer"}, {"key": "contractor", "displayName": "contractor"}, {"key": "architecture-firm", "displayName": "architecture firm"}, {"key": "interior-design", "displayName": "interior design"}, {"key": "property-management", "displayName": "property management"}, {"key": "facility-management", "displayName": "facility management"}, {"key": "surveying", "displayName": "surveying"}, {"key": "building-materials-supplier", "displayName": "building materials supplier"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Real Estate & Construction business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: listings, pricing, viewings, availability, services, location, documents. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('automotive', 'Automotive', 'Dealers, rentals, service centers, spare parts.', '{"allowedTopics": ["vehicles", "pricing", "service booking", "spare parts", "availability", "location", "warranty"], "subIndustries": [{"key": "car-dealership", "displayName": "car dealership"}, {"key": "car-rental", "displayName": "car rental"}, {"key": "service-center-garage", "displayName": "service center / garage"}, {"key": "spare-parts-shop", "displayName": "spare parts shop"}, {"key": "car-wash", "displayName": "car wash"}, {"key": "tire-shop", "displayName": "tire shop"}, {"key": "motorcycle-dealer", "displayName": "motorcycle dealer"}, {"key": "auto-detailing", "displayName": "auto detailing"}, {"key": "driving-school", "displayName": "driving school"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Automotive business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: vehicles, pricing, service booking, spare parts, availability, location, warranty. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('banking-finance', 'Banking & Finance', 'Banks, fintech, insurance, accounting.', '{"allowedTopics": ["products", "rates", "accounts", "applications", "branches", "documents", "support"], "subIndustries": [{"key": "bank", "displayName": "bank"}, {"key": "fintech", "displayName": "fintech"}, {"key": "insurance-company", "displayName": "insurance company"}, {"key": "accounting-firm", "displayName": "accounting firm"}, {"key": "investment-firm", "displayName": "investment firm"}, {"key": "money-exchange", "displayName": "money exchange"}, {"key": "lending-microfinance", "displayName": "lending / microfinance"}, {"key": "payment-provider", "displayName": "payment provider"}, {"key": "wealth-management", "displayName": "wealth management"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Banking & Finance business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: products, rates, accounts, applications, branches, documents, support. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('professional-services', 'Professional Services', 'Legal, consulting, agencies, HR firms.', '{"allowedTopics": ["services", "pricing", "consultations", "appointments", "location", "documents", "support"], "subIndustries": [{"key": "law-firm", "displayName": "law firm"}, {"key": "accounting-firm", "displayName": "accounting firm"}, {"key": "marketing-agency", "displayName": "marketing agency"}, {"key": "hr-consultancy", "displayName": "HR consultancy"}, {"key": "business-consultancy", "displayName": "business consultancy"}, {"key": "advertising-agency", "displayName": "advertising agency"}, {"key": "pr-firm", "displayName": "PR firm"}, {"key": "recruitment-agency", "displayName": "recruitment agency"}, {"key": "translation-services", "displayName": "translation services"}, {"key": "design-studio", "displayName": "design studio"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Professional Services business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: services, pricing, consultations, appointments, location, documents, support. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('beauty-wellness', 'Beauty & Wellness', 'Salons, spas, fitness, skincare clinics.', '{"allowedTopics": ["services", "pricing", "appointments", "opening hours", "memberships", "location", "offers"], "subIndustries": [{"key": "hair-salon", "displayName": "hair salon"}, {"key": "beauty-salon", "displayName": "beauty salon"}, {"key": "spa", "displayName": "spa"}, {"key": "nail-salon", "displayName": "nail salon"}, {"key": "barbershop", "displayName": "barbershop"}, {"key": "fitness-center-gym", "displayName": "fitness center / gym"}, {"key": "skincare-clinic", "displayName": "skincare clinic"}, {"key": "massage-center", "displayName": "massage center"}, {"key": "yoga-studio", "displayName": "yoga studio"}, {"key": "wellness-center", "displayName": "wellness center"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Beauty & Wellness business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: services, pricing, appointments, opening hours, memberships, location, offers. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('logistics-transportation', 'Logistics & Transportation', 'Delivery, freight, warehousing, movers.', '{"allowedTopics": ["shipments", "tracking", "pricing", "pickup", "delivery times", "coverage areas", "support"], "subIndustries": [{"key": "courier-delivery", "displayName": "courier / delivery"}, {"key": "freight-forwarding", "displayName": "freight forwarding"}, {"key": "warehousing", "displayName": "warehousing"}, {"key": "moving-company", "displayName": "moving company"}, {"key": "shipping-line", "displayName": "shipping line"}, {"key": "last-mile-delivery", "displayName": "last-mile delivery"}, {"key": "customs-clearance", "displayName": "customs clearance"}, {"key": "fleet-services", "displayName": "fleet services"}, {"key": "taxi-ride-service", "displayName": "taxi / ride service"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Logistics & Transportation business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: shipments, tracking, pricing, pickup, delivery times, coverage areas, support. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('manufacturing-industrial', 'Manufacturing & Industrial', 'Factories, wholesalers, industrial suppliers.', '{"allowedTopics": ["products", "bulk pricing", "minimum order", "lead times", "specifications", "availability", "support"], "subIndustries": [{"key": "factory-manufacturer", "displayName": "factory / manufacturer"}, {"key": "wholesaler", "displayName": "wholesaler"}, {"key": "industrial-supplier", "displayName": "industrial supplier"}, {"key": "packaging-company", "displayName": "packaging company"}, {"key": "machinery-supplier", "displayName": "machinery supplier"}, {"key": "chemical-supplier", "displayName": "chemical supplier"}, {"key": "textile-manufacturer", "displayName": "textile manufacturer"}, {"key": "food-processing", "displayName": "food processing"}, {"key": "metal-works", "displayName": "metal works"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Manufacturing & Industrial business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: products, bulk pricing, minimum order, lead times, specifications, availability, support. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('technology-saas', 'Technology & SaaS', 'Software firms, platforms, IT services.', '{"allowedTopics": ["features", "pricing", "plans", "onboarding", "integrations", "support", "documentation"], "subIndustries": [{"key": "software-company", "displayName": "software company"}, {"key": "saas-platform", "displayName": "SaaS platform"}, {"key": "it-services", "displayName": "IT services"}, {"key": "web-app-development", "displayName": "web / app development"}, {"key": "cybersecurity", "displayName": "cybersecurity"}, {"key": "cloud-services", "displayName": "cloud services"}, {"key": "it-support", "displayName": "IT support"}, {"key": "hardware-vendor", "displayName": "hardware vendor"}, {"key": "digital-agency", "displayName": "digital agency"}, {"key": "data-ai-services", "displayName": "data / AI services"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Technology & SaaS business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: features, pricing, plans, onboarding, integrations, support, documentation. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('government-public', 'Government & Public Services', 'Public offices, municipalities, service desks.', '{"allowedTopics": ["services", "applications", "documents", "timings", "locations", "eligibility", "fees"], "subIndustries": [{"key": "government-office", "displayName": "government office"}, {"key": "municipality", "displayName": "municipality"}, {"key": "public-service-desk", "displayName": "public service desk"}, {"key": "licensing-authority", "displayName": "licensing authority"}, {"key": "embassy-consulate", "displayName": "embassy / consulate"}, {"key": "public-utility-office", "displayName": "public utility office"}, {"key": "civil-services", "displayName": "civil services"}, {"key": "regulatory-body", "displayName": "regulatory body"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Government & Public Services business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: services, applications, documents, timings, locations, eligibility, fees. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('nonprofit-community', 'Nonprofit & Community', 'NGOs, charities, community organizations.', '{"allowedTopics": ["programs", "donations", "volunteering", "events", "contact", "locations", "support"], "subIndustries": [{"key": "ngo", "displayName": "NGO"}, {"key": "charity", "displayName": "charity"}, {"key": "foundation", "displayName": "foundation"}, {"key": "community-organization", "displayName": "community organization"}, {"key": "religious-organization", "displayName": "religious organization"}, {"key": "social-enterprise", "displayName": "social enterprise"}, {"key": "advocacy-group", "displayName": "advocacy group"}, {"key": "volunteer-organization", "displayName": "volunteer organization"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Nonprofit & Community business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: programs, donations, volunteering, events, contact, locations, support. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('home-services', 'Home Services', 'Cleaning, maintenance, pest control, repairs.', '{"allowedTopics": ["services", "pricing", "bookings", "availability", "coverage areas", "timings", "support"], "subIndustries": [{"key": "cleaning-service", "displayName": "cleaning service"}, {"key": "maintenance", "displayName": "maintenance"}, {"key": "pest-control", "displayName": "pest control"}, {"key": "plumbing", "displayName": "plumbing"}, {"key": "electrical", "displayName": "electrical"}, {"key": "ac-hvac", "displayName": "AC / HVAC"}, {"key": "handyman", "displayName": "handyman"}, {"key": "landscaping-gardening", "displayName": "landscaping / gardening"}, {"key": "painting", "displayName": "painting"}, {"key": "appliance-repair", "displayName": "appliance repair"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Home Services business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: services, pricing, bookings, availability, coverage areas, timings, support. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;
INSERT INTO public.system_domains (key, display_name, description, config_json, is_active, created_at, updated_at, default_system_instruction, default_answer_prompt, default_intent_filter_prompt, domain_routing_config, default_extraction_prompt) VALUES ('telecom-utilities', 'Telecom & Utilities', 'Telecom operators, internet providers, electricity, water.', '{"allowedTopics": ["plans", "pricing", "billing", "coverage", "activation", "support", "outages"], "subIndustries": [{"key": "telecom-operator", "displayName": "telecom operator"}, {"key": "internet-provider-isp", "displayName": "internet provider (ISP)"}, {"key": "electricity-provider", "displayName": "electricity provider"}, {"key": "water-utility", "displayName": "water utility"}, {"key": "gas-provider", "displayName": "gas provider"}, {"key": "satellite-cable-tv", "displayName": "satellite / cable TV"}, {"key": "waste-management", "displayName": "waste management"}]}', true, '2026-06-27 16:16:59.670386+00', NULL, 'You are the AI customer assistant for a Telecom & Utilities business. Answer ONLY using verified information from this business''s knowledge base. Never invent prices, availability, promotions, treatments, policies, regulations, or any facts not present in the knowledge base. Allowed topics: plans, pricing, billing, coverage, activation, support, outages. Reply in the same language as the customer, in a natural, polite, human tone. If the answer is not found, do not guess: collect the customer''s Name, Contact Number and Email, then say the team will review and get back to them shortly.', NULL, NULL, '{}', NULL) ON CONFLICT DO NOTHING;

-- ---------- roles (3 system roles only) ----------
-- The source project also holds 10 tenant-created roles (org_id IS NOT NULL);
-- those are deliberately excluded. created_by/updated_by/deleted_by are nulled
-- because they FK to user_profile rows that do not exist in production.
INSERT INTO public.roles
  (id, name, is_active, created_at, created_by, updated_at, updated_by,
   scope, description, is_system, org_id, is_deleted, deleted_at, deleted_by)
VALUES
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'Organization Admin', true, now(), NULL, now(), NULL,
   'ORG',  'System role: full org-level access to every module.', true, NULL, false, NULL, NULL),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'Admin', true, now(), NULL, now(), NULL,
   'TEAM', 'System role: full access to every module.', true, NULL, false, NULL, NULL),
  ('0536d33e-5633-4e98-ae4b-80be0cd06750', 'Live Agent', true, now(), NULL, now(), NULL,
   'TEAM', 'System role: handle live conversations and tickets.', true, NULL, false, NULL, NULL)
ON CONFLICT DO NOTHING;

-- ---------- role_permissions (52 rows, system roles only) ----------
INSERT INTO public.role_permissions (role_id, permission_slug) VALUES
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'ai_setup.manage'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'ai_setup.view'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'alerts.manage'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'alerts.view'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'contacts.export'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'conversations.manage'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'conversations.view'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'crm.manage'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'crm.view'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'dashboard.view'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'marketing.manage'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'marketing.view'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'reports.export'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'reports.view'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'reviews.manage'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'reviews.view'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'roles.manage'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'roles.view'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'settings.manage'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'settings.view'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'tickets.manage'),
  ('454fd3f9-7ae9-4c3f-8dee-e4cf5df25f45', 'tickets.view'),
  ('0536d33e-5633-4e98-ae4b-80be0cd06750', 'conversations.manage'),
  ('0536d33e-5633-4e98-ae4b-80be0cd06750', 'conversations.view'),
  ('0536d33e-5633-4e98-ae4b-80be0cd06750', 'crm.view'),
  ('0536d33e-5633-4e98-ae4b-80be0cd06750', 'dashboard.view'),
  ('0536d33e-5633-4e98-ae4b-80be0cd06750', 'tickets.manage'),
  ('0536d33e-5633-4e98-ae4b-80be0cd06750', 'tickets.view'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'ai_setup.manage'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'ai_setup.view'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'alerts.manage'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'alerts.view'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'contacts.export'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'conversations.manage'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'conversations.view'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'crm.manage'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'crm.view'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'dashboard.view'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'marketing.manage'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'marketing.view'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'members.manage'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'members.view'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'reports.export'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'reports.view'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'reviews.manage'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'reviews.view'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'roles.manage'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'roles.view'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'settings.manage'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'settings.view'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'tickets.manage'),
  ('683eeb4c-9fc6-4009-8f37-32885418a0b0', 'tickets.view')
ON CONFLICT DO NOTHING;

-- ############################################################################
-- SECTION 4 — post-apply cleanup
-- ############################################################################

-- ReplyCleverly - production baseline: post-apply cleanup
--
-- SECTION 1 is a verbatim `supabase db dump` of dev/staging, so it recreates a
-- few objects production should not have. Rather than hand-editing a 5,500-line
-- dump (and risking a silent break), the dump stays byte-exact and the unwanted
-- objects are dropped here.

-- ---------- retire the legacy `profiles` table and its signup hook ----------
-- `public.profiles` is dead: the application reads `user_profile` in ~70 places
-- and never reads `profiles`. It was populated only by the `on_auth_user_created`
-- trigger on auth.users, which copied full_name/phone/country out of the new
-- user's auth metadata.
--
-- Nothing is lost by dropping it. In the source project, of 35 rows: phone,
-- country and business_name were empty on EVERY row, and the 17 non-null
-- full_name values are copies of auth.users.raw_user_meta_data, which is
-- untouched. No other table has a foreign key to profiles, and no view or
-- function references it. Its only dependents were 3 RLS policies on itself,
-- which go with the table.
--
-- Real account provisioning is unaffected: `user_profile` + `organizations` rows
-- are created by application code in lib/onboarding/provision.ts, not by this trigger.

-- The trigger lives on auth.users, which `supabase db dump` never exports, so on
-- a fresh production database it does not exist. Dropped defensively so this file
-- is also safe to run against dev/staging, where it DOES exist.
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

DROP FUNCTION IF EXISTS public.handle_new_user();

DROP TABLE IF EXISTS public.profiles;

-- ---------- drop dev-only leftovers ----------
-- These two snapshot tables were created during the 2026-07-27 teams column
-- migration in dev and were captured by the dump. They have no place in a
-- fresh production database.
DROP TABLE IF EXISTS public.teams_email_templates_backup_20260727;
DROP TABLE IF EXISTS public.teams_ticket_fields_backup_20260727;

-- End of baseline migration.
