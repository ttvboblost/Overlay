import {PGlite} from "@electric-sql/pglite";
import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";

// Disposable PostgreSQL WASM only. No network, keys, DB URL or real subject.
const db=new PGlite();
const sha=s=>createHash("sha256").update(s).digest("hex");
const member="member@example.invalid", other="other@example.invalid", owner="owner@example.invalid";
const ownRoomHash=sha("fixture-room-local"),otherRoomHash=sha("fixture-room-other");
const ownAsset=ownRoomHash+"/fixture-private-asset.png",otherAsset=otherRoomHash+"/fixture-foreign-asset.png";
const supp=sha(member),foreign=sha(other);
const ownAttach=supp+"/fixture-private-attachment.png", orphan=supp+"/fixture-unlinked.png", foreignAttach=foreign+"/fixture-foreign-attachment.png";
const read=async p=>readFile(new URL("../"+p,import.meta.url),"utf8");
const exec=async(sql,args=[])=>db.query(sql,args);
const one=async(sql,args=[])=> (await exec(sql,args)).rows[0].result;
await db.exec(`
 create role anon; create role authenticated; create role service_role bypassrls;
 create schema storage;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,metadata jsonb,unique(bucket_id,name));
 ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
`);
await db.exec(await read("scripts/qa/ephemeral/bootstrap.sql"));
for (const m of ["20261204033300_add_studio_multiuser_auth","20261204033400_secure_studio_account_tables",
 "20261204033500_add_private_studio_support_center","20261204033600_add_per_user_connections","20261204033700_store_encrypted_private_room_key","20261217141500_native_handoffs"]) await db.exec(await read("supabase/migrations/"+m+".sql"));
await db.exec(await read("supabase/staged/privacy-intake.sql"));
await db.exec(await read("supabase/staged/privacy-rights-manifest.sql"));
await exec("insert into public.studio_users(email,google_sub,role,is_active) values ($1,'excluded-owner-sub','owner',true),($2,'excluded-member-sub','user',true),($3,'excluded-foreign-sub','user',true),('inactive@example.invalid','inactive-sub','owner',false),('disabled-member@example.invalid','disabled-member-sub','user',false)",[owner,member,other]);
await exec(`insert into public.studio_sessions(token_hash,email,expires_at,revoked_at) values
 ('owner-hash',$1,now()+interval '1 hour',null),
 ('member-session-secret',$2,now()+interval '1 hour',null),
 ('ended-member-expired',$2,now()-interval '3 day',null),
 ('ended-member-revoked',$2,now()+interval '1 hour',now()-interval '2 day'),
 ('future-member-revocation',$2,now()+interval '1 hour',now()+interval '5 minute'),
 ('foreign-ended-session',$3,now()-interval '2 day',null),
 ('expired-owner',$1,now()-interval '1 second',null),
 ('revoked-owner',$1,now()+interval '1 hour',now()),
 ('inactive-owner','inactive@example.invalid',now()+interval '1 hour',null)`,[owner,member,other]);
await exec("insert into public.studio_rooms(room_key_hash,owner_email,room_key_ciphertext,state) values($1,$2,'excluded-room-secret',$3::jsonb),($4,$5,'foreign-secret',$6::jsonb)",[ownRoomHash,member,JSON.stringify({scenes:[{name:"exclude private scene"}],layers:[{src:ownAsset,text:"exclude scene text"}]}),otherRoomHash,other,JSON.stringify({layers:[{src:ownAsset,text:"foreign-secret-media"}]})]);
await exec("insert into storage.objects(bucket_id,name) values('studio-assets',$1),('studio-assets',$2),('studio-support',$3),('studio-support',$4),('studio-support',$5)",[ownAsset,otherAsset,ownAttach,orphan,foreignAttach]);
await exec(`insert into public.studio_connections(owner_email,kind,label,endpoint,public_value,secret_ciphertext,notes) values
 ($1,'twitch','exclude connection label','https://example.invalid/secret','exclude external id','exclude oauth cipher','exclude token notes'),
 ($1,'other','MOD CENTER CHAT fixture','https://example.invalid/secret','exclude chatter','exclude cipher','exclude chat messages'),
 ($1,'other','MOD CENTER EVENT fixture','','','exclude cipher','exclude moderation events'),
 ($2,'clips','foreign label','','foreign id','foreign cipher','foreign notes')`,[member,other]);
const ticket=await one("insert into public.studio_support_tickets(user_email,description,attachment_paths) values($1,'exclude ticket text',array[$2,$3,$4]) returning id as result",[member,ownAttach,supp+"/fixture-missing.png",foreignAttach]);
const otherTicket=await one("insert into public.studio_support_tickets(user_email,description,attachment_paths) values($1,'foreign ticket secret',array[$2]) returning id as result",[other,ownAttach]);
await exec(`insert into public.studio_support_messages(ticket_id,sender_email,sender_role,body) values
 ($1,$2,'user','exclude own message raw'),($1,$3,'owner','exclude agent reply'),($4,$2,'user','exclude authored on other ticket'),($4,$5,'user','feature other author')`,[ticket,member,owner,otherTicket,other]);
await db.exec("insert into public.studio_native_handoffs(id,stage,payload,expires_at) values('exclude-handoff-id','start','exclude handoff secret',now()+interval '1 minute')");

const manifest=(id,rev=3,session="owner-hash")=>one("select public.studio_privacy_subject_manifest($1,$2,$3) as result",[session,id,rev]);
const exp=(id,rev=3,session="owner-hash")=>one("select public.studio_privacy_subject_export($1,$2,$3) as result",[session,id,rev]);
await db.exec("set role anon");
await assert.rejects(()=>manifest(randomUUID()),/permission denied/);
await assert.rejects(()=>exp(randomUUID()),/permission denied/);
await db.exec("reset role; set role authenticated");
await assert.rejects(()=>manifest(randomUUID()),/permission denied/);
await assert.rejects(()=>exp(randomUUID()),/permission denied/);
await db.exec("reset role; set role service_role");
await assert.rejects(()=>one("select public.studio_privacy_subject_manifest('owner-hash',null,0,'foreign@example.invalid') as result"),/does not exist/);
await assert.rejects(()=>exec("select * from studio_privacy_internal.requests"),/permission denied/);
const submit=async(email,category="acesso")=> (await one("select public.studio_privacy_submit($1,$2,'Synthetic request, secret body withheld',$3) as result",[email,category,randomUUID()])).requestId;
const transition=(id,revision,state,verify=null)=>one("select public.studio_privacy_queue_transition('owner-hash',$1,$2,$3,$4) as result",[id,revision,state,verify]);
const request=async(email,category="acesso",method="account_control_reviewed")=>{
 const id=await submit(email,category);
 for (const [revision,state,verify] of [[0,"verification_pending",null],[1,"identity_verified",method],[2,"in_progress",null]]) assert.equal((await transition(id,revision,state,verify)).status,"ok");
 return id;
};
const fresh=await submit(member);
assert.equal((await manifest(fresh,0)).status,"manual_identity_review_required");
const access=await request(member), deletion=await request(member,"exclusao");
for(const session of ["member-session-secret","expired-owner","revoked-owner","inactive-owner","unknown"]) {
 assert.deepEqual(await manifest(access,3,session),{status:"denied"});
 assert.deepEqual(await exp(access,3,session),{status:"denied"});
}
assert.deepEqual(await manifest(access,2),{status:"conflict"});
assert.deepEqual(await exp(access,2),{status:"conflict"});
assert.deepEqual(await manifest(await request("missing@example.invalid")),{status:"manual_identity_review_required"});
assert.deepEqual(await manifest(await request(member,"acesso","identity_manually_reviewed")),{status:"manual_identity_review_required"});
assert.equal((await exp(await request(other,"correcao"))).status,"invalid_category");
assert.equal((await manifest(await request("disabled-member@example.invalid"))).inventory.account.active,false,"inactive subjects retain rights");

const plan=await manifest(deletion);
assert.equal(plan.status,"review_required");
assert.equal(plan.complete,false);
assert.equal(plan.executionAvailable,false);
assert.deepEqual(plan.inventory.sessions,{active:1,total:4,ended:2,futureRevocationAnomalies:1});
assert.deepEqual(plan.inventory.projects,{rooms:1,assetObjects:1,foreignRoomLiteralReferenceExists:true});
assert.deepEqual(plan.inventory.connections.byKind,{twitch:1,other:2});
assert.equal(plan.inventory.connections.legacyChatLabelCandidates,1);
assert.equal(plan.inventory.connections.eventLabelCandidates,1);
assert.deepEqual(plan.inventory.support,{tickets:1,pendingTickets:1,messagesOnOwnTickets:2,messagesAuthoredBySubject:2,authoredElsewhere:1,
 attachmentReferences:3,supportObjects:2,unlinkedSupportObjects:1,missingAttachments:1,foreignAttachmentReferenceExists:true,foreignNamespaceOnOwnTicketExists:true});
assert.ok(plan.blockers.includes("cross_account_reference_review_required"));
assert.ok(plan.blockers.includes("session_clock_anomaly_review_required"));
assert.ok(plan.unknownCategories.includes("outside_account_mentions"));
assert.equal(plan.fulfillmentChecklist.length,6);
assert.ok(plan.fulfillmentChecklist.every(item=>item.state==="review_required"&&item.evidence.length>=3));
const json=await exp(access);
assert.equal(json.status,"operator_review_required");
assert.equal(json.complete,false);
assert.equal(json.data.account.email,member);
assert.equal(json.data.connections.total,3);
assert.equal(json.data.sessions.total,4);
assert.equal(json.data.projects.records[0].scene_count,1);
assert.equal(json.data.authorship.total,2);
assert.ok(json.omissions.includes("free_text_and_third_party_messages"));
const outward=JSON.stringify([plan,json]);
for (const marker of ["exclude ","excluded-","foreign-secret",other,owner,"own_ticket"+ownAttach,"fixture-private-asset","fixture-private-attachment",
 "member-session-secret","owner-hash","ended-member-expired",ownRoomHash,supp,"foreign-ended-session","Synthetic request"]) assert.ok(!outward.includes(marker),"data leak: "+marker);

await db.exec("reset role");
// Explicit list cap: no silent truncation.
await exec("insert into public.studio_connections(owner_email,kind,label) select $1,'other','excluded' from generate_series(1,500)",[other]);
await db.exec("set role service_role");
const tooMany=await exp(await request(other));
assert.equal(tooMany.data.connections.total,501);
assert.equal(tooMany.data.connections.records,null);
assert.equal(tooMany.data.connections.manualRequired,true);

await db.exec("reset role");
const snapshot=async()=>one(`select jsonb_build_object('users',(select jsonb_agg(to_jsonb(t) order by email) from public.studio_users t),
 'sessions',(select jsonb_agg(to_jsonb(t) order by token_hash) from public.studio_sessions t),
 'projects',(select jsonb_agg(to_jsonb(t) order by id) from public.studio_rooms t),
 'connections',(select jsonb_agg(to_jsonb(t) order by id) from public.studio_connections t),
 'tickets',(select jsonb_agg(to_jsonb(t) order by id) from public.studio_support_tickets t),
 'messages',(select jsonb_agg(to_jsonb(t) order by id) from public.studio_support_messages t),
 'native',(select jsonb_agg(to_jsonb(t) order by id) from public.studio_native_handoffs t),
 'storage',(select jsonb_agg(to_jsonb(t) order by id) from storage.objects t)) as result`);
const before=await snapshot();
// Rehearsal ONLY: scope + specific authorization + retention/hold verified;
// never run this against a live database. An open request does not by itself
// authorize deletion. Future anomalies block any execution; a separate clean
// request is rehearsed using the other fixture's expired session only.
await db.exec("set role service_role");
const cleanDeletion=await request(other,"exclusao");
await db.exec("reset role");
await db.exec("begin");
// A synthetic policy decision/hold register for the exercise; not a real
// legal basis or production hold registry.
await db.exec("create temp table fixture_approval(request_id uuid,revision int,subject text,approved boolean,hold_clear boolean,scope text)");
await exec("insert into fixture_approval values($1,3,$2,true,true,'terminated_sessions')",[cleanDeletion,other]);
// Check exact queue request/revision, identity binding and protected owner;
// any unidentified or future revocation anomaly blocks the scoped removal.
const rehearsal=async()=>one(`with binding as (
 select s.subject_email from studio_privacy_internal.rights_subject('owner-hash',$1,3)s
 join fixture_approval a on a.request_id=$1 and a.revision=3 and a.subject=s.subject_email and a.approved and a.hold_clear and a.scope='terminated_sessions'
 join public.studio_users u on u.email=s.subject_email and u.role='user'
 where s.status='ok' and s.category='exclusao'
 and not exists(select from public.studio_sessions t where t.email=s.subject_email and t.revoked_at>now())
), removed as (
 delete from public.studio_sessions s using binding b where s.email=b.subject_email and
 least(s.expires_at,s.revoked_at)<=now()-interval '24 hours' and (s.revoked_at is null or s.revoked_at<=now())
 returning 1
) select count(*)::int as result from removed`,[cleanDeletion]);
await db.exec("update fixture_approval set hold_clear=false");
assert.equal(await rehearsal(),0,"hold protects data");
await db.exec("update fixture_approval set hold_clear=true,approved=false");
assert.equal(await rehearsal(),0,"approval required");
await db.exec("update fixture_approval set approved=true");
assert.equal(await rehearsal(),1);
assert.equal(await rehearsal(),0,"repeated selective operation safe within rehearsal");
const during=await snapshot();
assert.equal(during.sessions.length,before.sessions.length-1);
assert.ok(during.sessions.some(s=>s.token_hash==="member-session-secret"));
assert.ok(during.sessions.some(s=>s.token_hash==="owner-hash"));
for (const key of ["users","projects","connections","tickets","messages","native","storage"]) assert.deepEqual(during[key],before[key],key+" mutated in rehearsal");
await db.exec("rollback");
assert.deepEqual(await snapshot(),before,"rollback restores every tested store");
console.log("PASS: real PostgreSQL WASM migrations; verified owner + account-bound request/revision, read-only scoped manifest/export, foreign refs/holds/unknowns flagged, over-limit explicit, secrets excluded, approved selective ended-session cleanup rehearsed+rolled back; no hosted access.");
await db.close();
