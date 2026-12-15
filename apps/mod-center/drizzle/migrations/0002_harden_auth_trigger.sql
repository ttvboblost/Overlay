REVOKE ALL ON FUNCTION public.initialize_mod_user() FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.authorized_accounts IS 'Backend-only private access list. No browser grants or RLS policies.';
COMMENT ON TABLE public.admin_accounts IS 'Backend-only administrator grant list. Assigned roles live in user_roles.';
COMMENT ON TABLE public.app_user_connections IS 'Backend-only encrypted connector handles. No browser grants.';
COMMENT ON TABLE public.oauth_requests IS 'Backend-only expiring signed-state requests. No token storage.';