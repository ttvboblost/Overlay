-- Minimal pre-migration baseline for a brand-new, disposable Supabase database.
-- No production owner, rooms, account secrets or data are imported.
create table public.studio_rooms (
  id uuid primary key default gen_random_uuid(),
  room_key_hash text not null unique,
  state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.studio_rooms enable row level security;
revoke all on public.studio_rooms from public, anon, authenticated;

insert into storage.buckets(id, name, public) values ('studio-assets', 'studio-assets', true);
