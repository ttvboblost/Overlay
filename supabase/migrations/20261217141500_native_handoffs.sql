create table public.studio_native_handoffs (
  id text primary key,
  stage text not null check (stage in ('start','opened','ready')),
  code_hash text unique,
  proof_hash text,
  payload text,
  expires_at timestamptz not null
);
alter table public.studio_native_handoffs enable row level security;
revoke all on public.studio_native_handoffs from public, anon, authenticated;
grant select, insert, update, delete on public.studio_native_handoffs to service_role;
create index studio_native_expiry on public.studio_native_handoffs(expires_at);

create function public.studio_native_step(op text, ref text, ticket text, proof text, box text)
returns text language plpgsql security invoker set search_path = '' as $$
declare result text;
begin
  delete from public.studio_native_handoffs where expires_at <= now();
  if op = 'start' then
    if (select count(*) from public.studio_native_handoffs) >= 1000 then return null; end if;
    insert into public.studio_native_handoffs(id,stage,payload,expires_at)
      values(ref,'start',box,now()+interval '15 minutes') on conflict do nothing returning 'ok' into result;
  elsif op = 'open' then
    select payload into result from public.studio_native_handoffs
      where id=ref and stage='start' and expires_at>now() for update;
    if found then
      update public.studio_native_handoffs set stage='opened',payload=null where id=ref;
    end if;
  elsif op = 'finish' then
    update public.studio_native_handoffs set stage='ready',code_hash=ticket,proof_hash=proof,
      payload=box,expires_at=now()+interval '60 seconds'
      where id=ref and stage='opened' and expires_at>now() returning 'ok' into result;
  elsif op = 'exchange' then
    delete from public.studio_native_handoffs
      where stage='ready' and code_hash=ticket and proof_hash=proof and expires_at>now()
      returning payload into result;
  end if;
  return result;
end $$;
revoke all on function public.studio_native_step(text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.studio_native_step(text,text,text,text,text) to service_role;
