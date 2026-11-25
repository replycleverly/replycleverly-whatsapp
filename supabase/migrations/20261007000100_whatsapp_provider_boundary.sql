-- WhatsApp provider boundary + staff-run onboarding (additive schema).
--
-- WhatsApp is connected by our own team: the customer asks, an admin onboards
-- them in the GetGabs dashboard and saves that account's API key + webhook
-- client secret from the admin app. That is a stop-gap — we will move
-- customers to our own WhatsApp service one at a time — so the row has to say
-- WHICH transport carries its traffic without the rest of the code caring.
--
-- 1. channel_connections.provider — the transport behind a WhatsApp row:
--      'meta_cloud'  the tenant's own Meta app (every pre-existing row)
--      'getgabs'     onboarded by staff through GetGabs
--      'rc_whatsapp' our own service (future)
--    Distinct from auth_provider, which records how the credentials were
--    obtained. NULL for every non-WhatsApp channel. A GetGabs row keeps
--    auth_provider = 'manual' (its credentials are entered by hand, by staff).
-- 2. migrated_from_provider / migrated_at — set when a customer is moved
--    between providers, so "has this customer been migrated?" is a query.
-- 3. channel_connection_events — append-only audit of who set/rotated a key or
--    switched a provider. Never holds a secret.
-- 4. whatsapp_onboarding_requests — the customer's "please set up WhatsApp"
--    click; drives the admin email and de-duplicates repeat clicks.
-- 5. admin permission `channels.manage` (role_index 20) for the admin app.
--
-- The GetGabs API key and webhook client secret are team-level and live in the
-- connection's Vault secret (`channel_<team>_<connection>`, JSON), exactly like
-- every other channel credential. Nothing here stores them.
--
-- Deploy ordering: this lands BEFORE the chat worker and dashboard that read
-- channel_connections.provider. The catalog switch that points the customer UI
-- at the contact-support card is the NEXT migration and lands AFTER them.
--
-- Idempotent: every statement is guarded.

-- ---------- 1. channel_connections.provider ----------------------------------
ALTER TABLE public.channel_connections
  ADD COLUMN IF NOT EXISTS provider text,
  ADD COLUMN IF NOT EXISTS migrated_from_provider text,
  ADD COLUMN IF NOT EXISTS migrated_at timestamptz;

-- Every existing WhatsApp row is a tenant's own Meta app. Only rows not yet
-- classified are touched, so a re-run never overwrites a later switch.
UPDATE public.channel_connections
SET provider = 'meta_cloud'
WHERE channel = 'whatsapp'
  AND provider IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'channel_connections_provider_check'
  ) THEN
    ALTER TABLE public.channel_connections
      ADD CONSTRAINT channel_connections_provider_check
      CHECK (provider IS NULL OR provider IN ('meta_cloud', 'getgabs', 'rc_whatsapp'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'channel_connections_migrated_from_check'
  ) THEN
    ALTER TABLE public.channel_connections
      ADD CONSTRAINT channel_connections_migrated_from_check
      CHECK (migrated_from_provider IS NULL OR migrated_from_provider IN ('meta_cloud', 'getgabs', 'rc_whatsapp'));
  END IF;
END $$;

COMMENT ON COLUMN public.channel_connections.provider IS
  'WhatsApp transport behind this row: meta_cloud (tenant''s own Meta app), '
  'getgabs (staff-onboarded through GetGabs), rc_whatsapp (our own service, future). '
  'NULL for non-WhatsApp channels. Separate from auth_provider (how credentials '
  'were obtained). Credentials of every provider live in the connection''s Vault secret.';
COMMENT ON COLUMN public.channel_connections.migrated_from_provider IS
  'The provider this row ran on before it was switched; NULL if never migrated.';
COMMENT ON COLUMN public.channel_connections.migrated_at IS
  'When the row was last switched to its current provider; NULL if never migrated.';

-- ---------- 2. audit trail ----------------------------------------------------
CREATE TABLE IF NOT EXISTS public.channel_connection_events (
  id               uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  connection_id    uuid REFERENCES public.channel_connections(id) ON DELETE SET NULL,
  team_id          uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  actor_admin_id   uuid,
  action           text NOT NULL
                   CONSTRAINT channel_connection_events_action_check
                   CHECK (action IN ('connected', 'key_rotated', 'activated', 'deactivated', 'provider_changed')),
  from_provider    text,
  to_provider      text,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_channel_connection_events_team
  ON public.channel_connection_events (team_id, created_at DESC);

COMMENT ON TABLE public.channel_connection_events IS
  'Append-only audit of staff actions on a channel connection. Written by the admin app. Never stores a secret.';

-- ---------- 3. onboarding requests --------------------------------------------
CREATE TABLE IF NOT EXISTS public.whatsapp_onboarding_requests (
  id             uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  team_id        uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  requested_by   uuid,
  status         text NOT NULL DEFAULT 'pending'
                 CONSTRAINT whatsapp_onboarding_requests_status_check
                 CHECK (status IN ('pending', 'completed', 'cancelled')),
  email_sent_at  timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  completed_at   timestamptz
);

-- At most one open request per business: a second click is a no-op, not a second email.
CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_onboarding_requests_pending
  ON public.whatsapp_onboarding_requests (team_id)
  WHERE status = 'pending';

COMMENT ON TABLE public.whatsapp_onboarding_requests IS
  'A business asking our team to set up WhatsApp. Written by the dashboard, closed by the admin app when the connection is saved.';

-- Same posture as the other server-only tables: RLS on, no policies. The
-- dashboard and the admin app connect as a role that bypasses RLS.
ALTER TABLE public.channel_connection_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_onboarding_requests ENABLE ROW LEVEL SECURITY;

-- ---------- 4. admin permission ----------------------------------------------
INSERT INTO public.admin_permission_slugs (slug, role_index, description)
VALUES ('channels.manage', 20, 'Connect, update and disable a business''s WhatsApp connection and its provider credentials')
ON CONFLICT (role_index) DO NOTHING;
