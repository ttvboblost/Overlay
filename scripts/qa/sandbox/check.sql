do $$
declare t text;
begin
 foreach t in array array['studio_rooms','studio_users','studio_sessions','studio_connections','studio_native_handoffs','studio_support_tickets','studio_support_messages'] loop
  if not exists(select from pg_class where oid=to_regclass('public.'||t) and relrowsecurity) then raise exception 'RLS missing %',t; end if;
  if has_table_privilege('anon','public.'||t,'select,insert,update,delete') or has_table_privilege('authenticated','public.'||t,'select,insert,update,delete') then raise exception 'unexpected direct grants %',t; end if;
 end loop;
 if exists(select from public.studio_users) or exists(select from public.studio_sessions) or exists(select from public.studio_rooms) or exists(select from storage.objects) then raise exception 'database is not empty'; end if;
 if not exists(select from storage.buckets where id='studio-support' and not public) or not exists(select from storage.buckets where id='studio-assets' and public) then raise exception 'bucket misconfiguration'; end if;
 if has_function_privilege('anon','public.studio_native_step(text,text,text,text,text)','execute') then raise exception 'unexpected RPC access';end if;
end $$;
-- Rehearsal only. No production links, no fixtures, no persisted changes.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
do $$
declare before_count bigint; after_count bigint;
begin
 select count(*) into before_count from public.studio_sessions
 where revoked_at is null and expires_at>current_timestamp;
 delete from public.studio_sessions where least(expires_at,revoked_at)<=current_timestamp - interval '24 hours';
 select count(*) into after_count from public.studio_sessions
 where revoked_at is null and expires_at>current_timestamp;
 if before_count<>after_count then raise exception 'active sessions changed'; end if;
end $$;
rollback;
