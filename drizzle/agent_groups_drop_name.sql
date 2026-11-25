-- agent_groups.name was an identifier nothing referenced: the chat worker
-- routes by group id, and no code resolves groups by name. Drop it and make
-- display_name the single field, carrying the per-team case-insensitive
-- uniqueness (citext) that name used to provide.

ALTER TABLE public.agent_groups DROP COLUMN name;

ALTER TABLE public.agent_groups
  ALTER COLUMN display_name TYPE citext;

CREATE UNIQUE INDEX agent_groups_team_display_name_unique
  ON public.agent_groups (team_id, display_name);
