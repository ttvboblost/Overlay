-- Only used by the empty, local Supabase runner. No owner or data seeding.
create table public.studio_rooms (
 id uuid primary key default gen_random_uuid(),
 room_key_hash text not null unique,
 state jsonb not null default jsonb_build_object('currentScene','inicio','scenes',jsonb_build_array(
 jsonb_build_object('id','inicio','name','Início'),jsonb_build_object('id','chat','name','Chat'),
 jsonb_build_object('id','gameplay','name','Gameplay'),jsonb_build_object('id','fim','name','Encerramento')),
 'cameraUrl','','layers',jsonb_build_array()),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
alter table public.studio_rooms enable row level security;
revoke all on public.studio_rooms from public,anon,authenticated;
insert into storage.buckets(id,name,public) values ('studio-assets','studio-assets',true);
