-- Token-based credit pricing column (applied to the primary Supabase project
-- on 2026-07-10 via MCP migration `credit_usage_token_credits`; run manually
-- on other environments).
--
-- Future billing basis, computed alongside the legacy per-response `credits`:
--   text reply : 1 credit per 1000 total tokens (ceil; a typical reply <= 1000
--                tokens costs 1 credit)
--   voice reply: minimum 15 credits (= 15 * 1000 token-equivalents)
-- Generated column so the rule applies uniformly to every row, including rows
-- written before a runtime knows about the rule. Switching billing to
-- token-based later = reading SUM(token_credits) instead of SUM(credits).
ALTER TABLE public.credit_usage
  ADD COLUMN IF NOT EXISTS token_credits integer GENERATED ALWAYS AS (
    CASE
      WHEN action = 'voice_reply' THEN GREATEST(CEIL((input_tokens + output_tokens + thinking_tokens) / 1000.0), 15)::integer
      ELSE CEIL((input_tokens + output_tokens + thinking_tokens) / 1000.0)::integer
    END
  ) STORED;
