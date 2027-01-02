import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash,randomBytes,randomUUID} from "node:crypto";
const container=process.argv[2];
assert.match(container||"",/^supabase_db_studio-qa-[a-z0-9]{8}$/);
assert.equal(process.env.DOCKER_HOST,"unix:///var/run/docker.sock");
assert.equal(process.env.DOCKER_CONTEXT,undefined);
assert.match(process.env.STUDIO_QA_WORK||"",/^\/tmp\/studio-qa\.[A-Za-z0-9]{8}$/);
const key=process.env.STUDIO_PRIVACY_QA_KEY;
assert.match(key||"",/^[A-Za-z0-9_-]{32,256}$/);
const hash=()=>createHash("sha256").update(randomBytes(32)).digest("hex");
const actor=hash(),subjectSession=hash(),endedSession=hash(),foreignSession=hash(),revokedActor=hash();
const subject="rights-subject@example.invalid",foreign="rights-foreign@example.invalid";
function sql(code){
 const r=spawnSync("docker",["exec","-i",container,"psql","-XqAt","-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1"],{input:code,encoding:"utf8",timeout:30000});
 assert.equal(r.status,0,"Disposable privacy rights SQL failed");return r.stdout.trim();
}
sql(`begin;
 insert into public.studio_users(email,role) values('rights-owner@example.invalid','owner'),('${subject}','user'),('${foreign}','user');
 insert into public.studio_sessions(token_hash,email,expires_at,revoked_at) values
 ('${actor}','rights-owner@example.invalid',now()+interval '30 min',null),('${revokedActor}','rights-owner@example.invalid',now()+interval '30 min',now()),
 ('${subjectSession}','${subject}',now()+interval '30 min',null),('${endedSession}','${subject}',now()-interval '2 day',null),
 ('${foreignSession}','${foreign}',now()+interval '30 min',null);
 insert into public.studio_connections(owner_email,kind,label,secret_ciphertext,notes) values
 ('${subject}','twitch','private-label-fixture','PRIVATE_CIPHER_MARKER','PRIVATE_CHAT_MARKER'),
 ('${foreign}','youtube','FOREIGN_LABEL_MARKER','FOREIGN_CIPHER_MARKER','FOREIGN_CHAT_MARKER');
 insert into public.studio_rooms(owner_email,room_key_hash,state) values ('${subject}','${hash()}','{"scenes":[{"name":"PRIVATE_SCENE_MARKER"}],"layers":[]}');
 insert into public.studio_support_tickets(user_email,description) values('${subject}','PRIVATE_TICKET_MARKER'),('${foreign}','FOREIGN_TICKET_MARKER');
 commit;`);
assert.equal(sql(`select has_function_privilege('anon','public.studio_privacy_subject_manifest(text,uuid,integer)','EXECUTE') or
 has_function_privilege('authenticated','public.studio_privacy_subject_export(text,uuid,integer)','EXECUTE')`),"f");
const endpoint="http://127.0.0.1:54321/functions/v1/studio-privacy-intake";
async function post(body,{bridge=key,status=200}={}){
 const r=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json","x-studio-privacy-bridge":bridge},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(20000)});
 assert.equal(r.status,status,"Unexpected disposable rights HTTP status for "+body.action);
 assert.match(r.headers.get("cache-control"),/no-store/);
 return r.json();
}
const accepted=await post({action:"submit",contactEmail:subject,category:"acesso",requestText:"PRIVATE_REQUEST_MARKER",requestKey:randomUUID()});
assert.equal(accepted.status,"accepted");
const id=accepted.requestId;assert.match(id,/^[a-f0-9-]{36}$/);
const review=(action,sessionHash=actor,revision=3)=>post({action,sessionHash,id,revision});
assert.equal((await review("subject_manifest",actor,0)).status,"manual_identity_review_required");
for(const [revision,next,verification] of [[0,"verification_pending",null],[1,"identity_verified","account_control_reviewed"],[2,"in_progress",null]]){
 assert.equal((await post({action:"transition",sessionHash:actor,id,revision,next,verification,outcome:null,responseChannel:null,responseConfirmed:false})).status,"ok");
}
for(const action of ["subject_manifest","subject_export"]){
 assert.equal((await review(action,actor,2)).status,"conflict");
 for(const session of [subjectSession,revokedActor,foreignSession,hash()])assert.equal((await review(action,session)).status,"denied");
 assert.equal((await post({action,sessionHash:actor,id,revision:3},{bridge:"invalid",status:403})).status,"denied");
 assert.equal((await post({action,sessionHash:actor,id,revision:3,subjectEmail:foreign},{status:400})).status,"invalid");
}
const manifest=await review("subject_manifest");
assert.equal(manifest.status,"review_required");
assert.equal(manifest.complete,false);assert.equal(manifest.executionAvailable,false);
assert.equal(manifest.inventory.connections.total,1);assert.equal(manifest.inventory.sessions.ended,1);
assert.equal(manifest.inventory.projects.rooms,1);assert.equal(manifest.fulfillmentChecklist.length,6);
const exported=await review("subject_export");assert.equal(exported.status,"operator_review_required");assert.equal(exported.complete,false);
assert.equal(exported.data.account.email,subject);
assert.equal(exported.data.connections.total,1);assert.equal(exported.data.support.total,1);
assert.equal(exported.data.sessions.total,2);assert.equal(exported.data.projects.records[0].scene_count,1);
const outward=JSON.stringify([manifest,exported]);
for(const marker of ["PRIVATE_CIPHER_MARKER","PRIVATE_CHAT_MARKER","FOREIGN_LABEL_MARKER","FOREIGN_CIPHER_MARKER","FOREIGN_CHAT_MARKER","PRIVATE_SCENE_MARKER","PRIVATE_TICKET_MARKER","FOREIGN_TICKET_MARKER","PRIVATE_REQUEST_MARKER",subjectSession,endedSession,foreignSession,actor,foreign])assert.ok(!outward.includes(marker),"Restricted marker appeared in private response");
assert.equal(sql(`select count(*) from public.studio_sessions where email='${subject}'`),"2","read-only rights review must not delete sessions");
assert.equal(sql(`select count(*) from public.studio_rooms where owner_email='${subject}'`),"1");
assert.equal(sql(`select count(*) from public.studio_support_tickets where user_email='${subject}'`),"1");
console.log("PASS: local Edge verified owner/subject binding, CAS, separate app key, private staged inventory/checklist and scoped metadata addendum; no destructive effects.");
