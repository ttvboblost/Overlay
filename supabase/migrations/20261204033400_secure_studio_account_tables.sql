BEGIN;
CREATE UNIQUE INDEX IF NOT EXISTS studio_rooms_one_per_owner
  ON public.studio_rooms (lower(owner_email))
  WHERE owner_email IS NOT NULL;
REVOKE ALL PRIVILEGES ON TABLE public.studio_users, public.studio_sessions
  FROM anon, authenticated;
COMMIT;
