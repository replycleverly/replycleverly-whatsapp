-- user_team_assignments is now the SINGLE source of truth for team
-- membership. user_profile.team_id was a redundant second source (and forced
-- team-level users to exactly one team); all authorization, team resolution
-- and the team selector now read assignments, so a user may belong to
-- several teams.
--
-- Backfill first: any profile still pointing at a team without a matching
-- assignment row gets one (role NULL — no permissions granted implicitly),
-- so nobody loses team access when the column goes away.

INSERT INTO public.user_team_assignments (user_id, team_id)
SELECT up.id, up.team_id
FROM public.user_profile up
WHERE up.team_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.user_team_assignments uta
    WHERE uta.user_id = up.id AND uta.team_id = up.team_id
  );

ALTER TABLE public.user_profile DROP COLUMN team_id;
