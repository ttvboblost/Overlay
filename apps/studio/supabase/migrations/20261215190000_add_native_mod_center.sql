-- Native MOD CENTER data model for Bob Lost Studio.
-- This migration is intentionally staged only; do not apply until staging has an isolated
-- Supabase project/database. Studio production and staging currently share one project.
-- All reads/writes are performed by the Studio server with its service-role client.
-- Browser clients receive no direct table access.

create table if not exists public.studio_platform_channels (
  id uuid primary key default gen_random_uuid(),
  owner_email text not null,
  platform text not null check (platform in ('twitch','youtube')),
  provider_channel_id text not null,
  login text not null default '',
  display_name text not null default '',
  custom_name text not null default '',
  enabled boolean not null default true,
  sort_order integer not null default 0,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_email, platform, provider_channel_id)
);

create index if not exists studio_platform_channels_owner_sort_idx
  on public.studio_platform_channels (owner_email, sort_order, created_at);

create table if not exists public.studio_chat_messages (
  id uuid primary key default gen_random_uuid(),
  owner_email text not null,
  platform text not null check (platform in ('twitch','youtube')),
  channel_provider_id text not null,
  provider_message_id text not null,
  author_id text not null default '',
  author_name text not null default '',
  content text not null default '',
  message_kind text not null default 'chat',
  sent_at timestamptz not null,
  received_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  unique (owner_email, platform, provider_message_id)
);

create index if not exists studio_chat_messages_owner_received_idx
  on public.studio_chat_messages (owner_email, received_at desc);
create index if not exists studio_chat_messages_channel_received_idx
  on public.studio_chat_messages (owner_email, platform, channel_provider_id, received_at desc);

create table if not exists public.studio_platform_events (
  id uuid primary key default gen_random_uuid(),
  owner_email text not null,
  platform text not null check (platform in ('twitch','youtube','studio')),
  event_kind text not null,
  description text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists studio_platform_events_owner_created_idx
  on public.studio_platform_events (owner_email, created_at desc);

create table if not exists public.studio_moderation_preferences (
  id uuid primary key default gen_random_uuid(),
  owner_email text not null,
  platform text not null check (platform in ('twitch','youtube','all')),
  channel_provider_id text not null default '',
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique (owner_email, platform, channel_provider_id)
);

create table if not exists public.studio_platform_oauth_requests (
  state_hash text primary key,
  owner_email text not null,
  platform text not null check (platform in ('twitch','youtube')),
  redirect_uri text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists studio_platform_oauth_requests_expiry_idx
  on public.studio_platform_oauth_requests (expires_at);

alter table public.studio_platform_channels enable row level security;
alter table public.studio_chat_messages enable row level security;
alter table public.studio_platform_events enable row level security;
alter table public.studio_moderation_preferences enable row level security;
alter table public.studio_platform_oauth_requests enable row level security;

-- Explicit deny policies: only the trusted Studio server/service role may access these tables.
drop policy if exists "studio server only channels" on public.studio_platform_channels;
create policy "studio server only channels" on public.studio_platform_channels
  for all to anon, authenticated using (false) with check (false);
drop policy if exists "studio server only chat messages" on public.studio_chat_messages;
create policy "studio server only chat messages" on public.studio_chat_messages
  for all to anon, authenticated using (false) with check (false);
drop policy if exists "studio server only platform events" on public.studio_platform_events;
create policy "studio server only platform events" on public.studio_platform_events
  for all to anon, authenticated using (false) with check (false);
drop policy if exists "studio server only moderation preferences" on public.studio_moderation_preferences;
create policy "studio server only moderation preferences" on public.studio_moderation_preferences
  for all to anon, authenticated using (false) with check (false);
drop policy if exists "studio server only oauth requests" on public.studio_platform_oauth_requests;
create policy "studio server only oauth requests" on public.studio_platform_oauth_requests
  for all to anon, authenticated using (false) with check (false);

comment on table public.studio_platform_channels is 'Native Twitch and YouTube channel registry for Bob Lost Studio; owner_email is the Studio account boundary.';
comment on table public.studio_chat_messages is 'Unified chat history stored natively by Bob Lost Studio.';
comment on table public.studio_platform_events is 'Native MOD CENTER event and moderation audit history.';
comment on table public.studio_moderation_preferences is 'Per-account and per-channel moderation preferences.';
comment on table public.studio_platform_oauth_requests is 'Single-use, expiring OAuth state records for native platform authorization.';
