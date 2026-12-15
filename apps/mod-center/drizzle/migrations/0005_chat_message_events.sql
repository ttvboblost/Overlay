ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'chat';
ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS event_title text;
ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS amount text;
CREATE INDEX IF NOT EXISTS chat_messages_channel_received_idx ON public.chat_messages (user_id, channel_provider_id, received_at);