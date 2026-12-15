CREATE TABLE public.oauth_requests (nonce_hash text PRIMARY KEY, user_id uuid NOT NULL, platform text NOT NULL CHECK(platform = 'youtube'), expires_at timestamptz NOT NULL, origin text NOT NULL);
GRANT ALL ON public.oauth_requests TO service_role;
ALTER TABLE public.oauth_requests ENABLE ROW LEVEL SECURITY;