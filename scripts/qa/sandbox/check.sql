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
