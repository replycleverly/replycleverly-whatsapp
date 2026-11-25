-- Constrain integration_providers.availability to the known states. Adds
-- 'coming_soon' alongside 'available' / 'unavailable': a card the product
-- intends to ship but hasn't wired up yet (renders a "Coming soon" badge and
-- a disabled Configure button). Kept as plain text + CHECK (not a native PG
-- enum) to match the rest of this schema and avoid enum-migration pain.
--
-- Read by lib/integrations/catalog.ts. A card is active only when
-- availability = 'available' AND its plan gate is unlocked; 'unavailable' and
-- 'coming_soon' both render inactive.

-- Fold any legacy/unexpected values back to a safe default before constraining.
UPDATE public.integration_providers
SET availability = 'available'
WHERE availability NOT IN ('available', 'unavailable', 'coming_soon');

ALTER TABLE public.integration_providers
  DROP CONSTRAINT IF EXISTS integration_providers_availability_check;

ALTER TABLE public.integration_providers
  ADD CONSTRAINT integration_providers_availability_check
  CHECK (availability IN ('available', 'unavailable', 'coming_soon'));
