BEGIN;

CREATE TABLE IF NOT EXISTS public.studio_support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_email text NOT NULL REFERENCES public.studio_users(email) ON DELETE CASCADE,
  area text NOT NULL DEFAULT 'Geral',
  subject text NOT NULL DEFAULT 'Relato de problema',
  description text NOT NULL,
  steps text NOT NULL DEFAULT '',
  device text NOT NULL DEFAULT '',
  browser text NOT NULL DEFAULT '',
  app_version text NOT NULL DEFAULT '',
  route text NOT NULL DEFAULT '',
  attachment_paths text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received','in_review','resolved','closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.studio_support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.studio_support_tickets(id) ON DELETE CASCADE,
  sender_email text NOT NULL REFERENCES public.studio_users(email) ON DELETE CASCADE,
  sender_role text NOT NULL CHECK (sender_role IN ('owner','user')),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS studio_support_tickets_user_idx
  ON public.studio_support_tickets(user_email, updated_at DESC);
CREATE INDEX IF NOT EXISTS studio_support_tickets_status_idx
  ON public.studio_support_tickets(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS studio_support_messages_ticket_idx
  ON public.studio_support_messages(ticket_id, created_at ASC);

ALTER TABLE public.studio_support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_support_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.studio_support_tickets, public.studio_support_messages
  FROM anon, authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('studio-support', 'studio-support', false, 5242880, ARRAY['image/png','image/jpeg','image/webp'])
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/png','image/jpeg','image/webp'];

COMMIT;
