-- The permission catalog (module matrix in the member dialogs and the roles
-- sheet) is now DATA-DRIVEN from permission_slugs instead of a hardcoded
-- constant. Modules are grouped by `category`; sort_order fixes the display
-- order (was the curated order of the old in-code catalog). The module
-- description shown in the UI is the `.view` slug's description.

ALTER TABLE public.permission_slugs
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

UPDATE public.permission_slugs SET sort_order = CASE category
  WHEN 'Dashboard'     THEN 10
  WHEN 'Alerts'        THEN 20
  WHEN 'Conversations' THEN 30
  WHEN 'Reviews'       THEN 40
  WHEN 'Tickets'       THEN 50
  WHEN 'AI Setup'      THEN 60
  WHEN 'CRM'           THEN 70
  WHEN 'Marketing'     THEN 80
  WHEN 'Reports'       THEN 90
  WHEN 'Members'       THEN 100
  WHEN 'Roles'         THEN 110
  WHEN 'Settings'      THEN 120
  ELSE 999
END;
