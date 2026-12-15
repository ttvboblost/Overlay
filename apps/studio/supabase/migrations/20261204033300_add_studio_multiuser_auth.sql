BEGIN;

CREATE TABLE IF NOT EXISTS public.studio_users (
  email text PRIMARY KEY,
  google_sub text UNIQUE,
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('owner','user')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT studio_users_email_lowercase CHECK (email = lower(email))
);

ALTER TABLE public.studio_rooms
  ADD COLUMN IF NOT EXISTS owner_email text REFERENCES public.studio_users(email) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.studio_sessions (
  token_hash text PRIMARY KEY,
  email text NOT NULL REFERENCES public.studio_users(email) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS studio_sessions_email_idx ON public.studio_sessions(email);
CREATE INDEX IF NOT EXISTS studio_sessions_expiry_idx ON public.studio_sessions(expires_at);

ALTER TABLE public.studio_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.studio_users, public.studio_sessions
  FROM anon, authenticated;

-- The initial owner account is seeded separately from the existing Studio owner record.
-- Future accounts are created only through the owner's account-management panel.

COMMIT;
