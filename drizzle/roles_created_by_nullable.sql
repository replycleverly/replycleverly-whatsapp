-- roles audit columns: deleting a user_profile must not cascade-delete roles
-- (system roles were attributed to a real profile out of necessity — the
-- created_by column was NOT NULL). Make created_by nullable and repoint all
-- three audit FKs from ON DELETE CASCADE to ON DELETE SET NULL.
-- org_id stays CASCADE: deleting an org should delete its roles.

ALTER TABLE public.roles ALTER COLUMN created_by DROP NOT NULL;

ALTER TABLE public.roles
  DROP CONSTRAINT roles_created_by_fkey,
  ADD CONSTRAINT roles_created_by_fkey
    FOREIGN KEY (created_by) REFERENCES public.user_profile(id) ON DELETE SET NULL;

ALTER TABLE public.roles
  DROP CONSTRAINT roles_updated_by_fkey,
  ADD CONSTRAINT roles_updated_by_fkey
    FOREIGN KEY (updated_by) REFERENCES public.user_profile(id) ON DELETE SET NULL;

ALTER TABLE public.roles
  DROP CONSTRAINT roles_deleted_by_fkey,
  ADD CONSTRAINT roles_deleted_by_fkey
    FOREIGN KEY (deleted_by) REFERENCES public.user_profile(id) ON DELETE SET NULL;
