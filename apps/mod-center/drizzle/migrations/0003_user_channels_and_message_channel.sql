CREATE TABLE public.user_channels (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL,
 platform text NOT NULL CHECK (platform IN ('twitch','youtube')),
 provider_id text NOT NULL,
 login text NOT NULL DEFAULT '',
 display_name text NOT NULL,
 custom_name text NOT NULL DEFAULT '',
 avatar_url text NOT NULL DEFAULT '',
 channel_url text NOT NULL,
 favorite boolean NOT NULL DEFAULT false,
 position integer NOT NULL DEFAULT 0,
 last_accessed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(user_id,platform,provider_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_channels TO authenticated;
GRANT ALL ON public.user_channels TO service_role;
ALTER TABLE public.user_channels ENABLE ROW LEVEL SECURITY;
CREATE POLICY channels_own ON public.user_channels FOR ALL TO authenticated USING (user_id=auth.uid() AND public.is_authorized()) WITH CHECK (user_id=auth.uid() AND public.is_authorized());
CREATE INDEX user_channels_user_order ON public.user_channels(user_id,position);
CREATE INDEX user_channels_user_recent ON public.user_channels(user_id,last_accessed_at DESC);
ALTER TABLE public.chat_messages ADD COLUMN channel_provider_id text;
CREATE INDEX chat_messages_channel_history ON public.chat_messages(user_id,platform,channel_provider_id,received_at DESC);