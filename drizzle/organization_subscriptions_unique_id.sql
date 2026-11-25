-- ReplyCleverly — makes organization_subscriptions.subscription_id uniquely
-- indexed so the Stripe webhook can upsert one row per PLAN subscription id
-- instead of inserting duplicates on every event.
-- See app/api/stripe/webhook (upsertPlanSubscriptionRecord).
--
-- Plain (non-partial) index: Postgres already allows unlimited NULL rows
-- under a standard UNIQUE index, and a partial index (WHERE subscription_id
-- IS NOT NULL) requires ON CONFLICT to repeat that exact predicate to match
-- it — Drizzle's onConflictDoUpdate({ target }) doesn't do that, so a partial
-- version of this index breaks the upsert with "no unique or exclusion
-- constraint matching the ON CONFLICT specification" (confirmed by testing).
CREATE UNIQUE INDEX IF NOT EXISTS organization_subscriptions_subscription_id_key
  ON public.organization_subscriptions (subscription_id);
