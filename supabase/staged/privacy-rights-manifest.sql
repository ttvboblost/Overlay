-- STAGED ONLY. Apply after privacy-intake.sql in a fresh disposable database.
-- Read-only RPCs; no deletion route, raw asset path, session/token identifier,
-- free-form text, provider token or unrelated account record leaves the DB.
begin;

-- This binding is stricter than a general identity-verification attestation.
-- The reviewer must have confirmed control of the exact Studio account.
-- Manual representatives and non-account subjects require a separate review.
create function studio_privacy_internal.rights_subject(p_session_hash text,p_request_id uuid,p_revision integer)
returns table(status text,subject_email text,category text)
language plpgsql stable security invoker set search_path='' as $$
declare req studio_privacy_internal.requests%rowtype; subject text;
begin
 if studio_privacy_internal.owner_for(p_session_hash) is null then
  return query select 'denied'::text,null::text,null::text; return;
 end if;
 select * into req from studio_privacy_internal.requests where id=p_request_id;
 if not found then return query select 'not_found'::text,null::text,null::text; return; end if;
 if p_revision is null or p_revision<>req.revision then
  return query select 'conflict'::text,null::text,null::text; return;
 end if;
 if req.state<>'in_progress' or req.verified_at is null or req.verified_at<req.received_at or req.verified_at>now() or req.verification_method is distinct from 'account_control_reviewed' then
  return query select 'manual_identity_review_required'::text,null::text,null::text; return;
 end if;
 -- Do not infer ownership from a public form, display name, linked provider,
 -- arbitrary email parameter or a subject named in the description.
 select u.email into subject from public.studio_users u where u.email=req.contact_email;
 if not found then
  return query select 'manual_identity_review_required'::text,null::text,null::text; return;
 end if;
 return query select 'ok'::text,subject,req.category;
end $$;
revoke all on function studio_privacy_internal.rights_subject(text,uuid,integer) from public,anon,authenticated,service_role;

create function public.studio_privacy_subject_manifest(p_session_hash text,p_request_id uuid,p_revision integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare scope record; result jsonb; support_prefix text; blockers jsonb;
begin
 select * into scope from studio_privacy_internal.rights_subject(p_session_hash,p_request_id,p_revision);
 if scope.status<>'ok' then return jsonb_build_object('status',scope.status); end if;
 support_prefix:=encode(sha256(convert_to(scope.subject_email,'UTF8')),'hex');
 -- Exact path namespaces are the ones used by the Studio upload APIs. Neither
 -- proves exclusivity or absence of URL references in external systems.
 with rooms as (select id,room_key_hash from public.studio_rooms where owner_email=scope.subject_email),
 room_objects as (
  select o.id,o.name from storage.objects o join rooms r on split_part(o.name,'/',1)=r.room_key_hash
  where o.bucket_id='studio-assets'
 ), tickets as (select t.id,t.status,t.attachment_paths from public.studio_support_tickets t where user_email=scope.subject_email),
 attachments as (select distinct unnest(t.attachment_paths) as path from tickets t),
 support_objects as (select o.name from storage.objects o where o.bucket_id='studio-support' and split_part(o.name,'/',1)=support_prefix),
 connections as (select c.kind,c.label from public.studio_connections c where owner_email=scope.subject_email),
 sessions as (select s.expires_at,s.revoked_at from public.studio_sessions s where s.email=scope.subject_email)
 select jsonb_build_object(
  'account',jsonb_build_object('records',1,'protectedOwner',u.role='owner','active',u.is_active),
  'projects',jsonb_build_object('rooms',(select count(*) from rooms),'assetObjects',(select count(*) from room_objects),'foreignRoomLiteralReferenceExists',exists(
   select from public.studio_rooms r join room_objects o on strpos(r.state::text,o.name)>0
   where r.owner_email is distinct from scope.subject_email)),
  'sessions',(select jsonb_build_object('total',count(*),'active',count(*) filter(where expires_at>now() and revoked_at is null),
   'ended',count(*) filter(where expires_at<=now() or (revoked_at is not null and revoked_at<=now())),
   'futureRevocationAnomalies',count(*) filter(where revoked_at>now())) from sessions),
  'connections',(select jsonb_build_object('total',count(*),'byKind',coalesce((select jsonb_object_agg(c.kind,c.n) from (select kind,count(*) n from connections group by kind)c),'{}'::jsonb),
   'legacyChatLabelCandidates',count(*) filter(where kind='other' and label~'^MOD CENTER (STAGING )?CHAT .+$'),
   'eventLabelCandidates',count(*) filter(where kind='other' and label~'^MOD CENTER (STAGING )?EVENT .+$')) from connections),
  'support',jsonb_build_object('tickets',(select count(*) from tickets),
   'pendingTickets',(select count(*) from tickets where status in('received','in_review')),
   'messagesOnOwnTickets',(select count(*) from public.studio_support_messages m join tickets t on m.ticket_id=t.id),
   'messagesAuthoredBySubject',(select count(*) from public.studio_support_messages m where m.sender_email=scope.subject_email),
   'authoredElsewhere',(select count(*) from public.studio_support_messages m where m.sender_email=scope.subject_email and not exists(select from tickets t where t.id=m.ticket_id)),
   'attachmentReferences',(select count(*) from attachments),
   'supportObjects',(select count(*) from support_objects),
   'unlinkedSupportObjects',(select count(*) from support_objects o where not exists(select from attachments a where a.path=o.name)),
   'missingAttachments',(select count(*) from attachments a where not exists(select from storage.objects o where o.bucket_id='studio-support' and o.name=a.path)),
   'foreignAttachmentReferenceExists',exists(select from public.studio_support_tickets t join support_objects o on o.name=any(t.attachment_paths) where t.user_email<>scope.subject_email),
   'foreignNamespaceOnOwnTicketExists',exists(select from attachments a where split_part(a.path,'/',1) is distinct from support_prefix)),
  'privacyRecords',jsonb_build_object('matchingContactRequests',(select count(*) from studio_privacy_internal.requests r where r.contact_email=scope.subject_email),
   'auditActorRecords',(select count(*) from studio_privacy_internal.audit a where a.actor=scope.subject_email))
 ) into result from public.studio_users u where u.email=scope.subject_email;
 if result is null then return jsonb_build_object('status','manual_identity_review_required'); end if;
 blockers:=jsonb_build_array('specific_requested_scope_and_approval_required','legal_retention_and_holds_review_required',
  'active_live_freeze_session_and_output_invalidation_required','storage_exclusivity_signed_upload_and_external_reference_review_required',
  'support_free_text_and_third_party_review_required','legacy_chat_and_event_provenance_review_required','provider_revocation_and_clips_identity_review_required',
  'native_handoff_ownership_unavailable','privacy_requests_and_audit_retention_review_required','logs_backups_caches_and_device_data_review_required',
  'post_action_verification_required');
 if (result->'account'->>'protectedOwner')::boolean then blockers:=blockers||jsonb_build_array('owner_role_continuity_required'); end if;
 if (result->'projects'->>'foreignRoomLiteralReferenceExists')::boolean or (result->'support'->>'foreignAttachmentReferenceExists')::boolean
 or (result->'support'->>'foreignNamespaceOnOwnTicketExists')::boolean then blockers:=blockers||jsonb_build_array('cross_account_reference_review_required'); end if;
 if (result->'support'->>'pendingTickets')::bigint>0 then blockers:=blockers||jsonb_build_array('pending_ticket_review_required'); end if;
 if (result->'sessions'->>'futureRevocationAnomalies')::bigint>0 then blockers:=blockers||jsonb_build_array('session_clock_anomaly_review_required'); end if;
 return jsonb_build_object('status','review_required','version',1,'requestId',p_request_id,'revision',p_revision,'category',scope.category,
  'generatedAt',now(),'inventory',result,'blockers',blockers,'executionAvailable',false,
  'complete',false,
  -- Every category starts unfulfilled, regardless of a zero count. Human review
  -- must record the actual scoped result, a justified retention decision, or a
  -- reason for an outstanding item in the private case record before closure.
  'fulfillmentChecklist',jsonb_build_array(
   jsonb_build_object('category','account_projects','state','review_required','evidence',jsonb_build_array('specific_scope','export_opportunity','owner_continuity','write_freeze','verified_post_action_inventory')),
   jsonb_build_object('category','sessions_and_output_links','state','review_required','evidence',jsonb_build_array('legal_hold_review','target_scope_confirmation','session_revocation_and_link_invalidation','verified_post_action_inventory')),
   jsonb_build_object('category','media_and_attachments','state','review_required','evidence',jsonb_build_array('exclusive_ownership_and_reference_review','signed_upload_expiry','retention_exception_review','storage_api_result_and_verified_absence')),
   jsonb_build_object('category','integrations_chat_events_clips','state','review_required','evidence',jsonb_build_array('provider_identity_and_grant_scope','provider_revocation_or_explained_exception','history_provenance','verified_post_action_inventory')),
   jsonb_build_object('category','support_and_rights_records','state','review_required','evidence',jsonb_build_array('pending_ticket_review','third_party_redaction','legal_retention_basis_and_deadline','minimal_receipt')),
   jsonb_build_object('category','external_and_unattributed_records','state','review_required','evidence',jsonb_build_array('handoff_cache_log_backup_and_device_scope_review','external_controller_referral_or_verified_result','residual_exception_reason'))),
  'unknownCategories',jsonb_build_array('unattributed_storage_orphans','native_handoffs','external_providers','logs_backups','outside_account_mentions','local_devices'));
end $$;

-- Additional subject-owned metadata to supplement the current self-service
-- partial JSON. This is NOT automatic delivery, nor a full data copy. Lists
-- capped at 500; an over-limit list is not represented as complete or empty.
create function public.studio_privacy_subject_export(p_session_hash text,p_request_id uuid,p_revision integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare scope record; result jsonb; own_manifest jsonb;
begin
 select * into scope from studio_privacy_internal.rights_subject(p_session_hash,p_request_id,p_revision);
 if scope.status<>'ok' then return jsonb_build_object('status',scope.status); end if;
 if scope.category not in ('acesso','exclusao') then return jsonb_build_object('status','invalid_category'); end if;
 own_manifest:=public.studio_privacy_subject_manifest(p_session_hash,p_request_id,p_revision);
 if own_manifest->>'status'<>'review_required' then return own_manifest; end if;
 with sessions as (select s.created_at,s.expires_at,s.revoked_at from public.studio_sessions s where s.email=scope.subject_email),
 rooms as (select r.created_at,r.updated_at,
  case when jsonb_typeof(r.state->'scenes')='array' then jsonb_array_length(r.state->'scenes') end as scene_count,
  case when jsonb_typeof(r.state->'layers')='array' then jsonb_array_length(r.state->'layers') end as layer_count
  from public.studio_rooms r where r.owner_email=scope.subject_email),
 connections as (select c.kind,c.created_at,c.updated_at from public.studio_connections c where c.owner_email=scope.subject_email),
 tickets as (select t.status,t.created_at,t.updated_at,t.last_message_at from public.studio_support_tickets t where t.user_email=scope.subject_email),
 authorship as (select m.created_at,case when t.user_email=scope.subject_email then 'own_ticket' else 'another_ticket' end as ticket_scope
  from public.studio_support_messages m join public.studio_support_tickets t on t.id=m.ticket_id where m.sender_email=scope.subject_email),
 rights as (select r.category,r.state,r.received_at,r.updated_at,r.verified_at from studio_privacy_internal.requests r where r.contact_email=scope.subject_email)
 select jsonb_build_object(
  'account',jsonb_build_object('email',u.email,'role',u.role,'active',u.is_active,'createdAt',u.created_at,'updatedAt',u.updated_at),
  'sessions',(select jsonb_build_object('total',count(*),'records',case when count(*)<=500 then coalesce(jsonb_agg(to_jsonb(s) order by created_at,expires_at,revoked_at),'[]'::jsonb) end,'manualRequired',count(*)>500) from sessions s),
  'projects',(select jsonb_build_object('total',count(*),'records',case when count(*)<=500 then coalesce(jsonb_agg(to_jsonb(r) order by created_at,updated_at,scene_count,layer_count),'[]'::jsonb) end,'manualRequired',count(*)>500) from rooms r),
  'connections',(select jsonb_build_object('total',count(*),'records',case when count(*)<=500 then coalesce(jsonb_agg(to_jsonb(c) order by created_at,updated_at,kind),'[]'::jsonb) end,'manualRequired',count(*)>500) from connections c),
  'support',(select jsonb_build_object('total',count(*),'records',case when count(*)<=500 then coalesce(jsonb_agg(to_jsonb(t) order by created_at,updated_at,last_message_at,status),'[]'::jsonb) end,'manualRequired',count(*)>500) from tickets t),
  'authorship',(select jsonb_build_object('total',count(*),'records',case when count(*)<=500 then coalesce(jsonb_agg(to_jsonb(a) order by created_at,ticket_scope),'[]'::jsonb) end,'manualRequired',count(*)>500) from authorship a),
  'privacyRequests',(select jsonb_build_object('total',count(*),'records',case when count(*)<=500 then coalesce(jsonb_agg(to_jsonb(r) order by received_at,updated_at,verified_at,category,state),'[]'::jsonb) end,'manualRequired',count(*)>500) from rights r)
 ) into result from public.studio_users u where u.email=scope.subject_email;
 if result is null then return jsonb_build_object('status','manual_identity_review_required'); end if;
 return jsonb_build_object('status','operator_review_required','requestId',p_request_id,'revision',p_revision,'version',1,
  'scope','studio_subject_metadata_addendum','generatedAt',now(),'complete',false,'data',result,
  'omissions',jsonb_build_array('full_scene_content_and_urls','media_and_attachments','free_text_and_third_party_messages',
   'credentials_private_keys_session_hashes_provider_ids','legacy_chat_events_and_unclassified_connection_payloads','outside_account_mentions',
   'external_providers_clips_native_handoffs','logs_backups_and_device_data','privacy_request_text_and_audit_actor_identifiers','lists_over_500_require_manual_delivery'));
end $$;
revoke all on function public.studio_privacy_subject_manifest(text,uuid,integer) from public,anon,authenticated,service_role;
revoke all on function public.studio_privacy_subject_export(text,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.studio_privacy_subject_manifest(text,uuid,integer) to service_role;
grant execute on function public.studio_privacy_subject_export(text,uuid,integer) to service_role;
commit;
