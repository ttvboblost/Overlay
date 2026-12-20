-- Run before creating fixtures, and only inside the new QA database container.
do $$
declare
  relation_name text;
begin
  foreach relation_name in array array[
    'studio_rooms', 'studio_users', 'studio_sessions', 'studio_connections',
    'studio_support_tickets', 'studio_support_messages', 'studio_native_handoffs'
  ] loop
    if not exists (select from pg_class where oid = to_regclass('public.' || relation_name) and relrowsecurity) then
      raise exception 'QA schema missing expected RLS: %', relation_name;
    end if;
    if has_table_privilege('anon', 'public.' || relation_name, 'SELECT,INSERT,UPDATE,DELETE')
        or has_table_privilege('authenticated', 'public.' || relation_name, 'SELECT,INSERT,UPDATE,DELETE') then
      raise exception 'QA schema has unexpected direct grants: %', relation_name;
    end if;
  end loop;

  if exists (select from public.studio_users)
      or exists (select from public.studio_sessions)
      or exists (select from public.studio_rooms)
      or exists (select from public.studio_connections)
      or exists (select from storage.objects) then
    raise exception 'Expected a fresh, empty QA database; refusing to seed';
  end if;
  if not exists (select from storage.buckets where id = 'studio-support' and not public)
      or not exists (select from storage.buckets where id = 'studio-assets' and public) then
    raise exception 'QA bucket configuration does not match the expected baseline';
  end if;
end $$;
