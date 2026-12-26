import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";

// Session fixture tokens are generated in memory, never taken from the environment,
// never printed, and never entered into a hosted login flow.
const container = process.argv[2];
assert.match(container || "", /^supabase_db_studio-qa-[a-z0-9]{8}$/);
assert.equal(process.env.DOCKER_HOST, "unix:///var/run/docker.sock");
assert.equal(process.env.DOCKER_CONTEXT, undefined);
const fixtures = ["a", "b"].map(id => ({
  id,
  email: "studio-qa-" + id + "@example.invalid",
  token: randomBytes(32).toString("base64url")
}));
const sha256 = data => createHash("sha256").update(data).digest("hex");
const seed = [
  "begin;",
  ...fixtures.flatMap(fixture => [
    "insert into public.studio_users(email,google_sub,role) values " +
      "('" + fixture.email + "','ephemeral-" + fixture.id + "','user');",
    "insert into public.studio_sessions(token_hash,email,expires_at) values " +
      "('" + sha256(fixture.token) + "','" + fixture.email + "',now()+interval '30 minutes');"
  ]),
  "commit;"
].join("\n");
const database = spawnSync("docker", ["exec", "-i", container, "psql", "-Xq", "-U", "postgres",
  "-d", "postgres", "-v", "ON_ERROR_STOP=1"], { input: seed, encoding: "utf8", timeout: 30000 });
assert.equal(database.status, 0, "Could not seed the two synthetic sessions in the local database");

const endpoint = "http://127.0.0.1:54321/functions/v1/studio-sync-v2";
async function request(fixture, action, args = {}, expectedStatus = 200) {
  const payload = { ...args, action, ...(fixture ? { sessionToken: fixture.token } : {}) };
  const response = await fetch(endpoint, {
    method: "POST", body: JSON.stringify(payload), headers: { "Content-Type": "application/json" },
    redirect: "error", signal: AbortSignal.timeout(30000)
  });
  assert.equal(response.status, expectedStatus, "Unexpected QA status for " + action);
  if(action==="privacy-export" && expectedStatus===200) assert.match(response.headers.get("cache-control"),/no-store/);
  return response.json();
}
const stateFor = (fixture, revision) => {
  const id = "qa-" + fixture.id;
  const marker = "QA " + fixture.id.toUpperCase() + " #" + revision;
  return {
    currentScene: id,
    scenes: [{ id, name: marker, orientation: "landscape" }],
    layers: [{ id: id + "-text", sceneId: id, type: "text", name: "Fixture", text: marker,
      x: fixture.id === "a" ? 28 : 72, y: 55, width: 26, height: 18, visible: true, locked: false }],
    deck: [id],
    settings: { stinger: { cut: fixture.id === "a" ? 35 : 60 } }
  };
};
async function checkState(fixture, roomKey, revision, publicOutput = false) {
  const expected = stateFor(fixture, revision);
  const { state } = await request(publicOutput ? null : fixture, "load", { roomKey });
  assert.deepEqual(state.scenes.map(({ id, name, orientation }) => ({ id, name, orientation })), expected.scenes);
  assert.equal(state.currentScene, expected.currentScene);
  assert.deepEqual(state.deck, expected.deck);
  assert.equal(state.settings.stinger.cut, expected.settings.stinger.cut);
  assert.deepEqual(state.layers.map(({ id, sceneId, type, name, text, x, y, width, height, visible, locked }) =>
    ({ id, sceneId, type, name, text, x, y, width, height, visible, locked })), expected.layers);
}
const rooms = await Promise.all(fixtures.map(async fixture => {
  assert.deepEqual(await request(fixture, "validate-session"), {
    valid: true, email: fixture.email, role: "user"
  });
  const { roomKey, ok } = await request(fixture, "create-room");
  assert.equal(ok, true);
  assert.match(roomKey, /^[a-zA-Z0-9_-]{32}$/);
  assert.deepEqual(await request(fixture, "authorize-room", { roomKey }), {
    authorized: true, email: fixture.email
  });
  const connected = await request(fixture, "save-connection", {
    kind: "other", label: "QA conexão " + fixture.id.toUpperCase(), publicValue: fixture.id
  });
  assert.equal(connected.ok, true);
  assert.equal((await request(fixture, "save", { roomKey, state: stateFor(fixture, 1) })).ok, true);
  return { ...fixture, roomKey, connectionId: connected.id };
}));
assert.ok(rooms[0].roomKey !== rooms[1].roomKey);
assert.ok(rooms[0].connectionId !== rooms[1].connectionId);

for (const room of rooms) {
  await checkState(room, room.roomKey, 1);
  await checkState(room, room.roomKey, 1, true);
  const { connections } = await request(room, "list-connections");
  assert.deepEqual(connections.map(({ id, public_value }) => ({ id, public_value })),
    [{ id: room.connectionId, public_value: room.id }]);
}
// Real PostgREST/Edge check: old chat pages remain intact, but neither
// production nor staging history is downloaded by current Studio servers.
for (const room of rooms) {
  for (const label of ["MOD CENTER CHAT fixture 001","MOD CENTER STAGING CHAT fixture 001"]) {
    assert.equal((await request(room,"save-connection",{kind:"other",label,publicValue:room.id.repeat(1900)})).ok,true);
  }
  assert.equal((await request(room,"save-connection",{kind:"obs",label:"MOD CENTER CHAT custom connection",publicValue:room.id})).ok,true);
  const all=(await request(room,"list-connections")).connections;
  const filtered=(await request(room,"list-connections",{excludeChatHistory:true})).connections;
  assert.equal(all.length,4);
  assert.equal(filtered.length,2);
  assert.ok(filtered.some(row=>row.id===room.connectionId));
  assert.ok(filtered.some(row=>row.kind==="obs"));
  assert.ok(filtered.every(row=>row.public_value===room.id));
  assert.ok(JSON.stringify(filtered).length<JSON.stringify(all).length/3);
}
const [first, second] = rooms;

// Negative ownership checks use only the synthetic accounts in this local stack.
for (const [actor, target] of [[first, second], [second, first]]) {
  for (const action of ["authorize-room", "load", "save", "create-upload", "list-assets", "delete-asset"]) {
    const denied = await request(actor, action, {
      roomKey: target.roomKey, state: stateFor(actor, 99),
      name: "fixture", mime: "image/png", size: 1, path: "fixture.png"
    }, 403);
    assert.equal(denied.error, "room_access_denied", "Foreign room must deny " + action);
  }
  assert.equal((await request(actor, "get-connection", { id: target.connectionId }, 404)).error,
    "connection_not_found");
  assert.deepEqual(await request(actor, "delete-connection", { id: target.connectionId }),
    { ok: true, deleted: false });
  // The existing recovery contract creates an actor-owned record, never edits the target.
  const recovered = await request(actor, "save-connection", {
    id: target.connectionId, kind: "other", label: "Synthetic foreign-id attempt", publicValue: "fixture"
  });
  assert.equal(recovered.recovered, true);
  assert.notEqual(recovered.id, target.connectionId);
  assert.equal((await request(actor, "delete-connection", { id: recovered.id })).deleted, true);
  for (const action of ["list-users", "invite-user", "set-user-active", "update-ticket-status"]) {
    assert.equal((await request(actor, action, {}, 403)).error, "owner_required");
  }
  await checkState(target, target.roomKey, 1);
  assert.equal((await request(target, "list-connections")).connections.find(row=>row.id===target.connectionId)?.public_value, target.id);
}
for (const action of ["save", "list-connections", "list-users", "revoke-session"]) {
  assert.equal((await request(null, action, { roomKey: first.roomKey, state: stateFor(first, 99) }, 401)).error,
    "authentication_required");
}
assert.equal((await request({ token: randomBytes(32).toString("base64url") }, "validate-session", {}, 401)).error,
  "session_invalid");
console.log("PASS: cross-account rooms, connections, media authorization, admin and anonymous denials.");

assert.equal((await request(first, "save", { roomKey: first.roomKey, state: stateFor(first, 2) })).ok, true);
await checkState(first, first.roomKey, 2);
await checkState(second, second.roomKey, 1);
await checkState(second, second.roomKey, 1, true);

// Public room capability projects only its own configured production IDs.
for (const room of rooms) {
  const login="fixture_"+room.id,accountId=room.id==="a"?"101":"202",channelId="UC"+room.id.repeat(22);
  const save=async input=>assert.equal((await request(room,"save-connection",input)).ok,true);
  await save({kind:"twitch",label:"Twitch",publicValue:accountId,notes:JSON.stringify({accountId,accountLogin:login,privateExample:"never returned"})});
  await save({kind:"youtube",label:"YouTube",publicValue:channelId,notes:JSON.stringify({accountId:channelId})});
  await save({kind:"twitch",label:"Twitch [STAGING]",publicValue:"999",notes:JSON.stringify({accountId:"999",accountLogin:"wrong"})});
  const config=await request(null,"get-public-chat-config",{roomKey:room.roomKey});
  assert.deepEqual(config,{twitchChannel:login,youtubeHandle:"",youtubeChannelId:channelId,youtubeVideoId:""});
}
assert.equal((await request(null,"get-public-chat-config",{roomKey:"no-such-room"},404)).error,"room_not_found");

// Projection of authored screen geometry/global camera is read by WebView
// output and stays isolated by room. Neither preference nor media is exposed.
const composed=stateFor(first,3);
composed.layers.push({id:"screen-qa",sceneId:composed.currentScene,type:"screen",x:25,y:70,width:40,height:35,src:"https://not-a-screen.invalid/private",visible:true});
composed.layers.push({id:"duplicate-screen-qa",sceneId:composed.currentScene,type:"screen",x:50,y:50,width:100,height:100,visible:false});
composed.settings.globalCamera={enabled:true,x:70,y:65,width:24,height:30,mirror:true,deviceRole:"private-device-preference"};
assert.equal((await request(first,"save",{roomKey:first.roomKey,state:composed})).ok,true);
const publicComposition=(await request(null,"load",{roomKey:first.roomKey})).state;
const screen=publicComposition.layers.find(x=>x.type==="screen");
assert.ok(screen);assert.equal(publicComposition.layers.filter(x=>x.type==="screen").length,1);assert.equal(screen.src,"");assert.equal(screen.x,25);assert.equal(screen.width,40);
assert.deepEqual(publicComposition.settings.globalCamera,{enabled:true,x:70,y:65,width:24,height:30,mirror:true});
assert.equal(JSON.stringify(publicComposition).includes("private-device-preference"),false);
const ownerComposition=(await request(first,"load",{roomKey:first.roomKey})).state;
assert.deepEqual(ownerComposition,publicComposition);
const otherComposition=(await request(null,"load",{roomKey:second.roomKey})).state;
assert.equal(otherComposition.settings.globalCamera,undefined);
assert.equal(otherComposition.layers.some(x=>x.type==="screen"),false);

function sql(text) {
  const result = spawnSync("docker", ["exec", "-i", container, "psql", "-Xq", "-U", "postgres",
    "-d", "postgres", "-v", "ON_ERROR_STOP=1"], { input: text, encoding: "utf8", timeout: 30000 });
  assert.equal(result.status, 0, "Disposable QA database operation failed");
}


// Persist a synthetic unknown field; both public and owner projections must omit it.
sql("update public.studio_rooms set state = state || '{\"privateFixture\":\"qa-hidden-marker\"}'::jsonb where owner_email in ('"+first.email+"','"+second.email+"');");
for(const room of rooms){
 for(const actor of [null,room]){
  const projection=await request(actor,"load",{roomKey:room.roomKey});
  assert.ok(!JSON.stringify(projection).includes("qa-hidden-marker"));
 }
}
const expired={token:randomBytes(32).toString("base64url")};
sql("insert into public.studio_sessions(token_hash,email,expires_at) values ('"+sha256(expired.token)+"','"+first.email+"',now()-interval '1 minute');");
assert.equal((await request(expired,"validate-session",{},401)).error,"session_invalid");
assert.equal((await request(expired,"save",{roomKey:first.roomKey,state:stateFor(first,99)},401)).error,"session_invalid");
sql("update public.studio_users set is_active=false where email='"+first.email+"';");
assert.equal((await request(first,"validate-session",{},403)).error,"account_not_authorized");
assert.equal((await request(first,"save",{roomKey:first.roomKey,state:stateFor(first,99)},403)).error,"account_not_authorized");
assert.equal((await request(second,"validate-session")).valid,true);
sql("update public.studio_users set is_active=true where email='"+first.email+"';");


// Privacy request intake against the real disposable Edge/DB. A and B
// remain normal users; a third, synthetic owner handles the request.
const staff={email:"studio-qa-staff@example.invalid",token:randomBytes(32).toString("base64url")};
function qaSql(sql){
 const result=spawnSync("docker",["exec","-i",container,"psql","-Xq","-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1"],{input:sql,encoding:"utf8",timeout:30000});
 assert.equal(result.status,0,"Synthetic support fixture SQL failed");
}
qaSql("insert into public.studio_users(email,google_sub,role) values ('"+staff.email+"','ephemeral-staff','owner');\n"+
 "insert into public.studio_sessions(token_hash,email,expires_at) values ('"+sha256(staff.token)+"','"+staff.email+"',now()+interval '30 minutes');");
// Fail every actual initial-message INSERT with this synthetic marker.
// A privacy ticket uses its one canonical header and must remain readable.
qaSql(`create function public.qa_fail_privacy_initial() returns trigger language plpgsql as $qa$ begin
 if new.body='Synthetic privacy request' then raise exception 'synthetic second-write failure'; end if; return new; end; $qa$;
 create trigger qa_fail_privacy_initial before insert on public.studio_support_messages for each row execute function public.qa_fail_privacy_initial();`);
const privacyId=randomBytes(16);privacyId[6]=(privacyId[6]&15)|64;privacyId[8]=(privacyId[8]&63)|128;
const hex=privacyId.toString("hex"),requestId=hex.slice(0,8)+"-"+hex.slice(8,12)+"-"+hex.slice(12,16)+"-"+hex.slice(16,20)+"-"+hex.slice(20);
const intake={area:"Privacidade",subject:"QA access",description:"Synthetic privacy request",privacyRequestId:requestId,device:"do not store",browser:"do not store",steps:"do not store",user_email:second.email};
assert.equal((await request(null,"create-ticket",intake,401)).error,"authentication_required");
assert.equal((await request(first,"create-ticket",{...intake,attachmentPaths:["ignored"]},400)).error,"privacy_text_only");
const receipt=await request(first,"create-ticket",intake);
assert.equal(receipt.ok,true);assert.equal(receipt.ticket.id,requestId);assert.equal(receipt.ticket.status,"received");
assert.deepEqual(await request(first,"create-ticket",intake),receipt);
assert.equal((await request(first,"create-ticket",{...intake,description:"Changed"},409)).error,"privacy_request_conflict");
assert.equal((await request(second,"create-ticket",intake,409)).error,"privacy_request_conflict");
const aList=(await request(first,"list-my-tickets")).tickets;
assert.equal(aList.length,1);assert.equal(aList[0].id,requestId);assert.equal(aList[0].area,"Privacidade");
assert.deepEqual((await request(second,"list-my-tickets")).tickets,[]);
const detail=await request(first,"get-ticket",{ticketId:requestId});
assert.equal(detail.ticket.user_email,first.email);assert.equal(detail.ticket.device,"");assert.equal(detail.ticket.browser,"");assert.equal(detail.ticket.steps,"");assert.deepEqual(detail.attachments,[]);
assert.equal(detail.messages.length,1);assert.equal(detail.messages[0].body,intake.description);assert.equal(detail.messages[0].sender_role,"user");
assert.equal((await request(second,"get-ticket",{ticketId:requestId},404)).error,"ticket_not_found");
assert.equal((await request(second,"reply-ticket",{ticketId:requestId,body:"No access"},404)).error,"ticket_not_found");
assert.equal((await request(second,"get-ticket",{ticketId:"11111111-1111-4111-8111-111111111111"},404)).error,"ticket_not_found");
assert.equal((await request(second,"list-tickets",{},403)).error,"owner_required");
assert.equal((await request(staff,"list-tickets")).tickets.length,1);
assert.equal((await request(staff,"get-ticket",{ticketId:requestId})).messages[0].body,intake.description);
assert.equal((await request(staff,"reply-ticket",{ticketId:requestId,body:"Synthetic staff response"})).ok,true);
assert.equal((await request(staff,"update-ticket-status",{ticketId:requestId,status:"in_review"})).ok,true);
const reviewed=await request(first,"get-ticket",{ticketId:requestId});
assert.equal(reviewed.ticket.status,"in_review");assert.deepEqual(reviewed.messages.map(m=>m.body),[intake.description,"Synthetic staff response"]);
assert.equal((await request(second,"get-ticket",{ticketId:requestId},404)).error,"ticket_not_found");
qaSql("drop trigger qa_fail_privacy_initial on public.studio_support_messages; drop function public.qa_fail_privacy_initial();");
console.log("PASS: privacy request receipt, same-request retry, two-account isolation, staff reply and text-only canonical intake.");

// Partial export via the authentic Edge action: only own structural metadata.
// No real users, provider credentials or network access outside loopback.
for (const room of rooms) {
  const other=rooms.find(x=>x!==room);
  const created=room===first?receipt:await request(room,"create-ticket",{subject:"Synthetic privacy request",description:"fixture-only-private-ticket-body"});
  assert.ok(created.ticket?.id);
  const exported=await request(room,"privacy-export");
  assert.equal(exported.scope,"studio_partial_metadata");
  assert.equal(exported.account.email,room.email);
  assert.equal(exported.project.scenes.length,1);
  assert.equal(exported.project.layers[0].x, room.id==="a"?28:72);
  assert.ok(exported.connections.records.every(x=>["obs","twitch","youtube","streamlabs"].includes(x.kind)));
  assert.equal(exported.support.records.length,1);
  assert.equal(exported.support.records[0].status,room===first?"in_review":"received");
  const json=JSON.stringify(exported);
  for (const omitted of [room.roomKey,other.roomKey,other.email,created.ticket.id,"fixture-only-private-ticket-body","Synthetic privacy request","qa-hidden-marker","never returned","private-device-preference","MOD CENTER CHAT","https://not-a-screen.invalid/private","accountLogin","secret_ciphertext"]) assert.ok(!json.includes(omitted));
  await request(room,"privacy-export",{email:other.email},400);
  assert.equal((await request(room,"load",{roomKey:room.roomKey})).state.currentScene,"qa-"+room.id);
}
await request(null,"privacy-export",{},401);


// Ordinary logout contract; second account stays usable.
assert.equal((await request(first, "revoke-session")).ok, true);
assert.equal((await request(first, "validate-session", {}, 401)).error, "session_invalid");
assert.equal((await request(first,"create-ticket",intake,401)).error,"session_invalid");
assert.equal((await request(first, "privacy-export", {}, 401)).error, "session_invalid");
assert.equal((await request(second, "privacy-export")).account.email,second.email);
assert.equal((await request(first,"list-connections",{excludeChatHistory:true},401)).error,"session_invalid");
assert.equal((await request(first,"save",{roomKey:first.roomKey,state:stateFor(first,99)},401)).error,"session_invalid");
assert.equal((await request(second, "validate-session")).valid, true);

await checkState(second,second.roomKey,1);
console.log("PASS: expired, inactive and revoked sessions cannot mutate scenes; private fields and unrelated accounts remain protected.");
