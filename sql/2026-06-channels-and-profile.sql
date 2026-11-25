-- ReplyCleverly — schema additions for:
--   1) Profile settings: user mobile number
--   2) All-channel inbound routing: channel_connections
--
-- Safe to run multiple times (IF NOT EXISTS guards). Run in the Supabase
-- SQL Editor against the production database.

-- 1) Profile: user's mobile number (Profile settings form)
ALTER TABLE user_profile
  ADD COLUMN IF NOT EXISTS mobile text;

-- 2) Channel connections — maps an external messaging-channel account to a
--    business (team) so inbound webhooks route to the right business + AI.
--    The developer fills `credentials` (provider tokens) and `external_id`
--    (the provider account id the inbound payload is addressed to).
CREATE TABLE IF NOT EXISTS channel_connections (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id      uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  channel      text NOT NULL,            -- whatsapp|instagram|facebook|messenger|telegram|line|twitter|sms|voice|email
  external_id  text NOT NULL,            -- provider account id used for routing
  display_name text,
  is_active    boolean NOT NULL DEFAULT true,
  credentials  jsonb NOT NULL DEFAULT '{}'::jsonb,
  metadata     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz
);

-- A given provider account maps to exactly one team (used for inbound routing).
CREATE UNIQUE INDEX IF NOT EXISTS uq_channel_connections_channel_external
  ON channel_connections (channel, external_id);

CREATE INDEX IF NOT EXISTS idx_channel_connections_team
  ON channel_connections (team_id);
