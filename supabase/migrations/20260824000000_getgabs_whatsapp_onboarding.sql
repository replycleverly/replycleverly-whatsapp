-- Embedded WhatsApp onboarding (GetGabs) — `getgabs_accounts` + the new auth mode
--
-- DEPLOY ORDER: either order works, but apply this FIRST. The table is new and
-- nothing else references it, and the auth_mode value only becomes reachable
-- once NEXT_PUBLIC_GETGABS_ENABLED=true, so applying it early is inert — the
-- WhatsApp card keeps rendering whatever it renders today. Deploying the app
-- first is survivable rather than correct: getIntegrationsStatus() catches the
-- missing table and reports the business as unlinked, so the Integrations page
-- still renders, but a business that HAS linked would read as not connected.
--
-- WHAT THIS ADDS
-- GetGabs is a WhatsApp Business API Meta partner. A business is linked to a
-- GetGabs account server-to-server (create, or merge an account the customer
-- already has), and then completes Meta's WABA signup inside an iframe we embed
-- (app/api/integrations/getgabs/frame). See lib/channels/GETGABS-ONBOARDING.md.
--
-- HOW IT DIFFERS FROM `dualhook`
-- Dualhook onboarded a WABA and handed us the tenant's Cloud API token, so it
-- produced a `channel_connections` row and a Vault secret the chat worker reads.
-- GetGabs does neither: it HOLDS the WABA, messages flow through its platform,
-- and what we keep is the customer's 64-char `platformToken` (in Vault, under
-- `getgabs_<team_id>`) plus the link row below. That is why this migration adds
-- no value to `channel_connections_auth_provider_check` — nothing writes such a
-- row on this path. Add one when/if the inbound-webhook + send integration
-- lands.
--
-- Every statement is idempotent.

-- ---------- integration_providers.auth_mode ---------------------------------
-- Widen the catalog's mechanism list. 'getgabs' joins the existing four; the
-- app still requires NEXT_PUBLIC_GETGABS_ENABLED to offer it and
-- isGetgabsConfigured() server-side to run it, and falls back to the manual
-- credential form with either off.
ALTER TABLE public.integration_providers
  DROP CONSTRAINT IF EXISTS integration_providers_auth_mode_check;
ALTER TABLE public.integration_providers
  ADD CONSTRAINT integration_providers_auth_mode_check
  CHECK (auth_mode IN ('manual', 'nango', 'dualhook', 'getgabs', 'meta_embedded'));

COMMENT ON COLUMN public.integration_providers.auth_mode IS
  'How a connection is established for this provider: manual (hand-entered), '
  'nango (hosted OAuth), dualhook (one-click onboarding), getgabs (embedded '
  'WhatsApp onboarding — no channel_connections row), meta_embedded (our own '
  'Meta Embedded Signup app).';

-- WhatsApp moves from the Dualhook flow to the embedded one. Reverting is the
-- same UPDATE with 'dualhook'.
UPDATE public.integration_providers
SET auth_mode = 'getgabs',
    updated_at = now()
WHERE key = 'whatsapp'
  AND auth_mode = 'dualhook';

-- ---------- getgabs_accounts ------------------------------------------------
-- One row per team: the business's link to its WhatsApp platform account.
-- Deliberately NOT in channel_connections — there is no external_id to route
-- an inbound message to, no provider token for the chat worker, and no
-- per-number semantics. A team links exactly one account, hence the UNIQUE.
CREATE TABLE IF NOT EXISTS public.getgabs_accounts (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  team_id uuid NOT NULL UNIQUE REFERENCES public.teams(id) ON DELETE CASCADE,
  partner_slug text NOT NULL,
  link_type text NOT NULL DEFAULT 'created',
  status text NOT NULL DEFAULT 'pending_verification',
  getgabs_user_id text,
  email text NOT NULL,
  username text,
  phone text,
  country_code text,
  token_last4 text,
  last_session_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz,
  CONSTRAINT getgabs_accounts_link_type_check
    CHECK (link_type IN ('created', 'merged')),
  CONSTRAINT getgabs_accounts_status_check
    CHECK (status IN ('pending_verification', 'active'))
);

CREATE INDEX IF NOT EXISTS idx_getgabs_accounts_org
  ON public.getgabs_accounts (org_id);

COMMENT ON TABLE public.getgabs_accounts IS
  'A team''s link to its WhatsApp platform (GetGabs) account. The 64-char '
  'platformToken this link is built on is admin-equivalent for that account and '
  'lives ONLY in Supabase Vault under getgabs_<team_id>; this row keeps the '
  'last four chars for display.';
COMMENT ON COLUMN public.getgabs_accounts.link_type IS
  'created = we registered the account under our partner slug; merged = the '
  'customer pasted the token of an account they already had.';
COMMENT ON COLUMN public.getgabs_accounts.status IS
  'pending_verification = GetGabs emailed the owner a link and will issue no '
  'session until it is clicked (the normal state right after linking); active = '
  'a session has been minted at least once.';
COMMENT ON COLUMN public.getgabs_accounts.token_last4 IS
  'Display-only mask. The platformToken itself is in Vault — never store it here.';

CREATE OR REPLACE TRIGGER getgabs_accounts_set_updated_at
  BEFORE UPDATE ON public.getgabs_accounts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
