-- Minimal pre-migration baseline (only what WhatsApp Campaigns touches).
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE OR REPLACE FUNCTION public.uuid_generate_v7() RETURNS uuid LANGUAGE sql AS $$ select gen_random_uuid() $$;
CREATE SCHEMA IF NOT EXISTS vault;
CREATE TABLE vault.decrypted_secrets (name text PRIMARY KEY, decrypted_secret text);

CREATE TABLE public.teams (id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(), name text);
CREATE TABLE public.user_profile (id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7());
CREATE TABLE public.pricing_plans (id text PRIMARY KEY, name text NOT NULL UNIQUE, price numeric NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true);
INSERT INTO public.pricing_plans (id, name, price) VALUES ('free','Free',0),('starter','Starter',49),('growth','Growth',99),('scale','Scale',299);

CREATE TABLE public.channel_connections (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  channel text NOT NULL, external_id text NOT NULL, display_name text,
  is_active boolean NOT NULL DEFAULT true, auth_provider text NOT NULL DEFAULT 'manual', provider text,
  waba_id text, credentials jsonb NOT NULL DEFAULT '{}', metadata jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz
);
CREATE UNIQUE INDEX uq_channel_connections_channel_external ON public.channel_connections (channel, external_id);

CREATE TABLE public.contacts (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  name text, email text, phone text, country_code text, country text, channel text,
  external_user_id text, verified_user_id text, identity_verified boolean NOT NULL DEFAULT false, identity_token text,
  chatwoot_contact_id bigint, notes text, tags jsonb NOT NULL DEFAULT '[]', metadata jsonb NOT NULL DEFAULT '{}',
  last_contacted_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz,
  is_deleted boolean NOT NULL DEFAULT false, deleted_at timestamptz
);
CREATE UNIQUE INDEX uq_contacts_team_email ON public.contacts (team_id, email) WHERE email IS NOT NULL AND is_deleted = false;

CREATE TYPE public.alert_type_enum AS ENUM ('TICKET_RAISED','HUMAN_REQUESTED','ANGRY_CUSTOMER','SLA_BREACH','NEW_REVIEW','OTHER','BOOKING_CONFIRMED','BOOKING_RESCHEDULED','BOOKING_CANCELLED');
CREATE TYPE public.alert_severity_enum AS ENUM ('INFO','WARNING','CRITICAL');
CREATE TABLE public.alerts (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  type public.alert_type_enum NOT NULL, severity public.alert_severity_enum NOT NULL DEFAULT 'INFO',
  title text NOT NULL, body text, conversation_id uuid, ticket_id uuid,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  is_read boolean NOT NULL DEFAULT false, read_at timestamptz, metadata jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TYPE public.campaign_channel_enum AS ENUM ('SMS','WHATSAPP','EMAIL');
CREATE TYPE public.campaign_status_enum AS ENUM ('DRAFT','SCHEDULED','SENDING','SENT','PAUSED','FAILED');
CREATE TABLE public.campaigns (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  name text NOT NULL, channel public.campaign_channel_enum NOT NULL,
  status public.campaign_status_enum NOT NULL DEFAULT 'DRAFT',
  subject text, body text NOT NULL, audience_filter jsonb NOT NULL DEFAULT '{}',
  stats jsonb NOT NULL DEFAULT '{"total":0,"sent":0,"delivered":0,"opened":0,"clicked":0,"failed":0}',
  scheduled_at timestamptz, sent_at timestamptz, created_by uuid REFERENCES public.user_profile(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz,
  is_deleted boolean NOT NULL DEFAULT false, deleted_at timestamptz
);
CREATE INDEX idx_campaigns_team_status ON public.campaigns (team_id, status);
CREATE TABLE public.campaign_recipients (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  campaign_id uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  to_address text NOT NULL, status text NOT NULL DEFAULT 'queued', error text,
  sent_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_campaign_recipients_campaign_id ON public.campaign_recipients (campaign_id);
