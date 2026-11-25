-- Telegram — connect through Telegram Business and ONE shared platform bot.
--
-- A business links ReplyCleverly's bot (@ReplyCleverlyBot in production,
-- @RCStagingQatBot on staging) to its own Telegram account under
-- Settings → Telegram Business → Chatbots. Telegram
-- then delivers that account's private chats to the chat worker's
-- /channels/telegram tagged with a business_connection_id, and the AI replies
-- through the same bot AS the business account. The bot's token + webhook
-- secret are one Vault secret per environment, `channel_app_telegram`, written
-- by scripts/telegram/setup-platform-bot.mjs — never a worker env var.
--
-- The dashboard's "Connect Telegram" issues a one-time code shown as
-- t.me/<bot>?start=<code>; the bot's `/start <code>` ties the Telegram user to
-- the business, and the later `business_connection` update creates the
-- channel_connections row (auth_provider 'telegram_business', external_id =
-- business_connection_id). Customers without Telegram Premium paste their own
-- BotFather token instead (auth_provider 'manual'), unchanged by this file.
--
-- This migration:
--   1. telegram_link_codes      — the one-time codes (hash only, 10 min TTL).
--   2. telegram_business_links  — Telegram user ↔ business, plus the latest
--      business_connection state. team_id is NULL when the customer added the
--      bot in Telegram before pressing Start; the later /start claims it.
--   3. channel_connections_auth_provider_check / integration_providers_auth_mode_check
--      gain 'telegram_business'.
--   4. messages.is_from_native_app — true on a message the business typed in the
--      provider's own app on its own device (Telegram on the owner's phone),
--      not in ReplyCleverly. Named for any channel: WhatsApp / Instagram owner
--      echoes can set it later.
--
-- Deploy ordering: land BEFORE the chat worker and dashboard that read these
-- (additive only — older code ignores every object here). The catalog switch
-- that shows the new connect flow is the separate
-- 20261005000100_telegram_catalog.sql, which lands AFTER that code.
--
-- Idempotent: IF NOT EXISTS everywhere, constraints dropped and re-added.

-- ---------- 1. one-time link codes ------------------------------------------
CREATE TABLE IF NOT EXISTS public.telegram_link_codes (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  created_by uuid,
  code_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_telegram_link_codes_team
  ON public.telegram_link_codes (team_id);

COMMENT ON TABLE public.telegram_link_codes IS
  'One-time codes behind the dashboard''s t.me/<bot>?start=<code> link. Only the '
  'SHA-256 of the code is stored; a code is good for 10 minutes and one use '
  '(redeemed by a single conditional UPDATE in the chat worker).';
COMMENT ON COLUMN public.telegram_link_codes.code_hash IS
  'Hex SHA-256 of the code. The code itself only ever exists in the customer''s '
  'browser and their Telegram app.';

-- ---------- 2. Telegram user ↔ business -------------------------------------
CREATE TABLE IF NOT EXISTS public.telegram_business_links (
  telegram_user_id bigint PRIMARY KEY,
  team_id uuid REFERENCES public.teams(id) ON DELETE SET NULL,
  linked_by uuid,
  linked_at timestamptz,
  business_connection_id text UNIQUE,
  user_chat_id bigint,
  is_enabled boolean NOT NULL DEFAULT false,
  can_reply boolean NOT NULL DEFAULT false,
  telegram_username text,
  display_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_telegram_business_links_team
  ON public.telegram_business_links (team_id);

COMMENT ON TABLE public.telegram_business_links IS
  'Which business a Telegram account belongs to (set by /start <code>) and the '
  'latest business_connection Telegram sent for it. One Telegram account = one '
  'business. The channel_connections row exists only while team_id is set AND '
  'is_enabled is true.';
COMMENT ON COLUMN public.telegram_business_links.team_id IS
  'NULL until /start redeems a code — the customer may add the bot in Telegram '
  'first — and again after the business disconnects from the dashboard.';

CREATE OR REPLACE TRIGGER telegram_business_links_set_updated_at
  BEFORE UPDATE ON public.telegram_business_links
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Match the baseline tables: RLS on, no policies. Default privileges in this
-- schema GRANT ALL on new tables to anon/authenticated, so without this the
-- tables would be readable through PostgREST with the publishable key. The
-- dashboard (direct Postgres) and the worker (Hyperdrive) both bypass RLS.
ALTER TABLE public.telegram_link_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_business_links ENABLE ROW LEVEL SECURITY;

-- ---------- 3. widen the mechanism lists -------------------------------------
ALTER TABLE public.channel_connections
  DROP CONSTRAINT IF EXISTS channel_connections_auth_provider_check;
ALTER TABLE public.channel_connections
  ADD CONSTRAINT channel_connections_auth_provider_check
  CHECK (auth_provider IN ('manual', 'nango', 'dualhook', 'meta_embedded', 'telegram_business'));

COMMENT ON COLUMN public.channel_connections.auth_provider IS
  'How the provider token was obtained / who manages it: manual (hand-entered), '
  'nango (platform-app OAuth via Nango), dualhook (WhatsApp onboarded + '
  'token-managed by Dualhook), meta_embedded (WhatsApp via our own Meta Embedded '
  'Signup app), telegram_business (a Telegram account linked to our shared bot; '
  'the token is the platform bot''s, Vault channel_app_telegram). The real token '
  'always lives in Supabase Vault; the chat worker reads only Vault.';

ALTER TABLE public.integration_providers
  DROP CONSTRAINT IF EXISTS integration_providers_auth_mode_check;
ALTER TABLE public.integration_providers
  ADD CONSTRAINT integration_providers_auth_mode_check
  CHECK (auth_mode IN ('manual', 'nango', 'dualhook', 'getgabs', 'meta_embedded', 'telegram_business'));

COMMENT ON COLUMN public.integration_providers.auth_mode IS
  'How a connection is established for this provider: manual (hand-entered), '
  'nango (hosted OAuth), dualhook (one-click onboarding), getgabs (embedded '
  'WhatsApp onboarding — no channel_connections row), meta_embedded (our own '
  'Meta Embedded Signup app), telegram_business (link our shared Telegram bot '
  'through Telegram Business, with a paste-your-own-bot fallback).';

-- ---------- 4. messages typed in the provider's own app ----------------------
-- A constant default is a metadata-only change in Postgres 11+: no table
-- rewrite, instant even on a large messages table.
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS is_from_native_app boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.messages.is_from_native_app IS
  'true = the business typed this in the provider''s own app on its own device '
  '(e.g. Telegram on the owner''s phone), not in ReplyCleverly. Saved as an agent '
  'message so the transcript is complete; never re-sent to the provider.';
