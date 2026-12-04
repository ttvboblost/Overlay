BEGIN;
CREATE TABLE IF NOT EXISTS public.studio_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_email text NOT NULL REFERENCES public.studio_users(email) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('twitch','youtube','obs','streamlabs','chat','clips','bot','other')),
  label text NOT NULL,
  endpoint text NOT NULL DEFAULT '',
  public_value text NOT NULL DEFAULT '',
  secret_ciphertext text,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS studio_connections_owner_idx
  ON public.studio_connections(owner_email, updated_at DESC);
ALTER TABLE public.studio_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.studio_connections FROM anon, authenticated;
COMMIT;
