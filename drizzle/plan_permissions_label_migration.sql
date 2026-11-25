-- ReplyCleverly — add display label to plan_permissions
-- Lets pricing_plans features be derived via plan_permissions_assignment
-- join instead of the separate pricing_plans.features text[] column.
ALTER TABLE public.plan_permissions
  ADD COLUMN IF NOT EXISTS label text;
