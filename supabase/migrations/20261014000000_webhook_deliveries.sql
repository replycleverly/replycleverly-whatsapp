-- webhook_deliveries — one row per (webhook, event): the delivery log behind
-- Settings → API & Webhooks.
--
-- Until now the only trace of an outbound customer webhook was
-- webhooks.last_status, overwritten by the next attempt. A delivery that
-- exhausted its retries left nothing behind. This table keeps one row per
-- event per endpoint, updated on every attempt by whoever sends it (the
-- rc-webhook-consumer worker, or the Next.js fallback when no queue is
-- configured):
--
--   retrying  — at least one attempt failed and the queue will try again
--   delivered — the endpoint answered 2xx
--   failed    — retries exhausted, or undeliverable (signing secret missing,
--               URL no longer allowed). Needs a person: fix the endpoint, then
--               replay it from the dashboard.
--
-- `body` is the exact signed JSON, kept ONLY while the row is not delivered so a
-- failed delivery can be replayed byte-for-byte; it is nulled the moment the
-- endpoint accepts it, so message content does not pile up here. The response
-- body from the customer's endpoint is never stored.
--
-- (webhook_id, event_id) is unique: event_id is minted once when the event
-- fires and rides along on every retry and replay (X-RC-Event-Id header and the
-- `id` field of the signed body), so a replay updates this row rather than
-- adding one.
--
-- Rows are purged after 30 days by the rc-webhook-consumer worker.
--
-- Deploy ordering: this lands BEFORE the rc-webhook-consumer / dashboard /
-- rc-widget-websocket builds that write it. Nothing existing reads it.

CREATE TABLE IF NOT EXISTS public.webhook_deliveries (
  id               uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  webhook_id       uuid NOT NULL REFERENCES public.webhooks(id) ON DELETE CASCADE,
  team_id          uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  event            text NOT NULL,
  event_id         uuid NOT NULL,
  status           text NOT NULL DEFAULT 'retrying',
  attempts         integer NOT NULL DEFAULT 0,
  last_http_status integer,
  last_error       text,
  body             text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  delivered_at     timestamptz
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'webhook_deliveries_status_check'
      AND conrelid = 'public.webhook_deliveries'::regclass
  ) THEN
    ALTER TABLE public.webhook_deliveries
      ADD CONSTRAINT webhook_deliveries_status_check
      CHECK (status IN ('retrying', 'delivered', 'failed'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_webhook_deliveries_webhook_event
  ON public.webhook_deliveries (webhook_id, event_id);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_webhook_recent
  ON public.webhook_deliveries (webhook_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_team_failed
  ON public.webhook_deliveries (team_id, updated_at DESC)
  WHERE status = 'failed';
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_updated
  ON public.webhook_deliveries (updated_at);

-- Written and read only through the service role (the worker) and the
-- dashboard's direct database connection; tenants never query it from a browser.
ALTER TABLE public.webhook_deliveries ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.webhook_deliveries IS
  'Delivery log for outbound customer webhooks: one row per (webhook, event), updated on every attempt. body is kept only while undelivered so a failure can be replayed.';
COMMENT ON COLUMN public.webhook_deliveries.event_id IS
  'Stable per event across retries and replays; sent as X-RC-Event-Id and as `id` in the signed body so receivers can de-duplicate.';
COMMENT ON COLUMN public.webhook_deliveries.body IS
  'The exact signed JSON payload while status <> delivered (needed to replay); NULL once delivered.';
