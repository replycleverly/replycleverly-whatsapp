-- Token-level audit on the credit ledger (applied to the primary Supabase
-- project on 2026-07-10 via MCP migration `credit_usage_token_audit_columns`;
-- run manually on other environments).
--
-- Records which model consumed how many tokens per AI response, so usage can
-- be audited per model/family and credits can later be priced on token
-- consumption. total_tokens is generated so it can never disagree with the
-- parts.
ALTER TABLE public.credit_usage
  ADD COLUMN IF NOT EXISTS input_tokens integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS output_tokens integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS thinking_tokens integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_tokens integer GENERATED ALWAYS AS (input_tokens + output_tokens + thinking_tokens) STORED,
  ADD COLUMN IF NOT EXISTS ai_model text,
  ADD COLUMN IF NOT EXISTS ai_family text;
