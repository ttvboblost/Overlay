-- STAGED ONLY: move into a CLI-generated migration after disposable DB QA.
-- No existing data, deletion, or account association.
begin;
create schema studio_privacy_internal;
revoke all on schema studio_privacy_internal from public, anon, authenticated, service_role;
create table studio_privacy_internal.requests (
 id uuid primary key default gen_random_uuid(),
 intake_key uuid not null unique,
 received_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 contact_email text not null check (length(contact_email) between 3 and 254),
 category text not null check (category in ('acesso','correcao','exclusao','consentimento','outro')),
 description text not null check (length(description) between 1 and 1000 and octet_length(description)<=4000),
 state text not null default 'received' check (state in ('received','verification_pending','identity_verified','in_progress','closed','rejected')),
 verification_method text check (verification_method in ('account_control_reviewed','identity_manually_reviewed')),
 verified_at timestamptz,
 revision integer not null default 0 check (revision>=0),
 check ((verification_method is null) = (verified_at is null)),
 check (state not in ('identity_verified','in_progress','closed') or verified_at is not null)
);
create table studio_privacy_internal.audit (
 id bigint generated always as identity primary key,
 request_id uuid not null references studio_privacy_internal.requests(id),
 occurred_at timestamptz not null default now(),
 actor text not null,
 old_state text,
 new_state text not null,
 revision integer not null,
 unique(request_id,revision)
);
-- One durable singleton; no contact/IP-specific quota or public intake enumeration.
create table studio_privacy_internal.quota (
 singleton boolean primary key check (singleton),
 day_key date not null,
 hour_key timestamptz not null,
 daily_count integer not null,
 hourly_count integer not null
);
alter table studio_privacy_internal.requests enable row level security;
alter table studio_privacy_internal.audit enable row level security;
alter table studio_privacy_internal.quota enable row level security;
revoke all on all tables in schema studio_privacy_internal from public,anon,authenticated,service_role;
revoke all on all sequences in schema studio_privacy_internal from public,anon,authenticated,service_role;
-- SECURITY DEFINER is intentionally constrained to the database-owned internal
-- schema; only the verified Edge service role can execute the public RPC wrappers.
create function public.studio_privacy_submit(p_email text,p_category text,p_description text,p_key uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare quota_state studio_privacy_internal.quota%rowtype; rid uuid; existing studio_privacy_internal.requests%rowtype; today date := (now() at time zone 'UTC')::date; hr timestamptz := date_trunc('hour',now(),'UTC');
begin
 if p_email is null or p_category is null or p_description is null or p_key is null
 or length(p_email) not between 3 and 254 or p_email !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+[.][^[:space:]@<>]+$'
 or p_category not in ('acesso','correcao','exclusao','consentimento','outro')
 or length(btrim(p_description)) not between 1 and 1000 or octet_length(p_description)>4000
 then return jsonb_build_object('status','invalid'); end if;
 insert into studio_privacy_internal.quota values(true,today,hr,0,0) on conflict do nothing;
 select * into quota_state from studio_privacy_internal.quota where singleton for update;
 -- All submitters serialize before checking the unguessable form idempotency key.
 select * into existing from studio_privacy_internal.requests where intake_key=p_key;
 if found then
  if existing.contact_email=p_email and existing.category=p_category and existing.description=p_description then
   return jsonb_build_object('status','accepted','requestId',existing.id);
  end if;
  return jsonb_build_object('status','invalid');
 end if;
 if quota_state.day_key<>today then quota_state.daily_count:=0; end if;
 if quota_state.hour_key<>hr then quota_state.hourly_count:=0; end if;
 if quota_state.daily_count>=100 or quota_state.hourly_count>=20 then return jsonb_build_object('status','limited'); end if;
 update studio_privacy_internal.quota set day_key=today,hour_key=hr,daily_count=quota_state.daily_count+1,hourly_count=quota_state.hourly_count+1 where singleton;
 insert into studio_privacy_internal.requests(intake_key,contact_email,category,description) values(p_key,p_email,p_category,p_description) returning id into rid;
 insert into studio_privacy_internal.audit(request_id,actor,new_state,revision) values(rid,'public_intake','received',0);
 return jsonb_build_object('status','accepted','requestId',rid);
end $$;
-- The session digest is produced by the Render bridge from a signed cookie.
-- Recheck revocation, expiry, active account and owner role in EVERY RPC.
create function studio_privacy_internal.owner_for(p_session_hash text) returns text language sql stable set search_path='' as $$
 select u.email from public.studio_sessions s join public.studio_users u on u.email=s.email
 where s.token_hash=p_session_hash and s.revoked_at is null and s.expires_at>now() and u.is_active and u.role='owner' limit 1
$$;
revoke all on function studio_privacy_internal.owner_for(text) from public,anon,authenticated,service_role;
create function public.studio_privacy_queue_list(p_session_hash text,p_before timestamptz default null,p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor text; result jsonb;
begin
 actor:=studio_privacy_internal.owner_for(p_session_hash);
 if actor is null then return jsonb_build_object('status','denied'); end if;
 if (p_before is null)<>(p_before_id is null) then return jsonb_build_object('status','invalid'); end if;
 select coalesce(jsonb_agg(to_jsonb(q) order by q.received_at desc,q.id desc),'[]'::jsonb) into result from (
 select r.id,r.received_at,r.updated_at,r.contact_email,r.category,r.description,r.state,r.revision,r.verified_at,r.verification_method,
 (select jsonb_agg(jsonb_build_object('occurred_at',a.occurred_at,'actor',a.actor,'old_state',a.old_state,'new_state',a.new_state,'revision',a.revision) order by a.revision) from studio_privacy_internal.audit a where a.request_id=r.id) as audit
 from studio_privacy_internal.requests r
 where p_before is null or (r.received_at,r.id)<(p_before,p_before_id)
 order by r.received_at desc,r.id desc limit 50
 ) q;
 return jsonb_build_object('status','ok','requests',result);
end $$;
create function public.studio_privacy_queue_transition(p_session_hash text,p_id uuid,p_revision integer,p_next text,p_verification text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor text; rec studio_privacy_internal.requests%rowtype;
begin
 actor:=studio_privacy_internal.owner_for(p_session_hash);
 if actor is null then return jsonb_build_object('status','denied'); end if;
 select * into rec from studio_privacy_internal.requests where id=p_id for update;
 if not found then return jsonb_build_object('status','not_found'); end if;
 if p_revision is null or p_revision<>rec.revision then return jsonb_build_object('status','conflict'); end if;
 if p_next='identity_verified' then
  if rec.state<>'verification_pending' or p_verification is null or p_verification not in ('account_control_reviewed','identity_manually_reviewed') then return jsonb_build_object('status','invalid'); end if;
  rec.verification_method:=p_verification; rec.verified_at:=now();
 elsif p_verification is not null or not coalesce((
  (rec.state='received' and p_next in ('verification_pending','rejected')) or
  (rec.state='verification_pending' and p_next='rejected') or
  (rec.state='identity_verified' and p_next in ('in_progress','rejected')) or
  (rec.state='in_progress' and p_next in ('closed','rejected'))
 ),false) then return jsonb_build_object('status','invalid'); end if;
 insert into studio_privacy_internal.audit(request_id,actor,old_state,new_state,revision) values(rec.id,actor,rec.state,p_next,rec.revision+1);
 update studio_privacy_internal.requests set state=p_next,revision=rec.revision+1,updated_at=now(),
 verification_method=rec.verification_method,verified_at=rec.verified_at where id=rec.id;
 return jsonb_build_object('status','ok','revision',rec.revision+1,'state',p_next);
end $$;
revoke all on function public.studio_privacy_submit(text,text,text,uuid) from public,anon,authenticated,service_role;
revoke all on function public.studio_privacy_queue_list(text,timestamptz,uuid) from public,anon,authenticated,service_role;
revoke all on function public.studio_privacy_queue_transition(text,uuid,integer,text,text) from public,anon,authenticated,service_role;
grant execute on function public.studio_privacy_submit(text,text,text,uuid) to service_role;
grant execute on function public.studio_privacy_queue_list(text,timestamptz,uuid) to service_role;
grant execute on function public.studio_privacy_queue_transition(text,uuid,integer,text,text) to service_role;
commit;
