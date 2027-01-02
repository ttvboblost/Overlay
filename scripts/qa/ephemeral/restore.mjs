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
const [first, second] = rooms;
function sql(text) {
  const result = spawnSync("docker", ["exec", "-i", container, "psql", "-Xq", "-U", "postgres",
    "-d", "postgres", "-v", "ON_ERROR_STOP=1"], { input: text, encoding: "utf8", timeout: 30000 });
  assert.equal(result.status, 0, "Disposable QA database operation failed");
}


assert.equal((await request(first,"save",{roomKey:first.roomKey,state:stateFor(first,2)})).ok,true);
sql(`do $qa$ begin
 if (select count(*) from public.studio_users) <> 2
 or (select count(*) from public.studio_sessions) <> 2
 or (select count(*) from public.studio_rooms) <> 2
 or (select count(*) from public.studio_connections) <> 2
 or exists(select from public.studio_users where email not in ('studio-qa-a@example.invalid','studio-qa-b@example.invalid'))
 or exists(select from public.studio_support_tickets)
 or exists(select from public.studio_support_messages)
 or exists(select from public.studio_native_handoffs)
 or exists(select from storage.objects)
 then raise exception 'Not an exclusive two-account recovery fixture'; end if;
 end; $qa$;`);
const tables=["studio_users","studio_sessions","studio_rooms","studio_connections"];
let snapshot="";
for(const table of tables){
 const dump=spawnSync("docker",["exec",container,"pg_dump","-U","postgres","-d","postgres",
 "--data-only","--no-owner","--no-privileges","--column-inserts","--table=public."+table],
 {encoding:"utf8",timeout:30000,maxBuffer:4*1024*1024});
 assert.equal(dump.status,0,"Could not snapshot isolated fixture table");
 assert.ok(dump.stdout.includes("INSERT INTO public."+table),"Expected fixture rows");
 snapshot+=dump.stdout+"\n";
}
// Simulate a revocation after the snapshot. Neither it nor the other old
// session may regain access when data is restored. Use exact fixture identities.
assert.equal((await request(first,"revoke-session")).ok,true);
const emails="'studio-qa-a@example.invalid','studio-qa-b@example.invalid'";
sql("begin; delete from public.studio_connections where owner_email in ("+emails+");"+
"delete from public.studio_rooms where owner_email in ("+emails+");"+
"delete from public.studio_sessions where email in ("+emails+");"+
"delete from public.studio_users where email in ("+emails+"); commit;");
assert.equal((await request(first,"validate-session",{},401)).error,"session_invalid");
assert.equal((await request(second,"validate-session",{},401)).error,"session_invalid");
const newRooms=rooms.map(r=>({...r,token:randomBytes(32).toString("base64url")}));
const freshSessions=newRooms.map(r=>"insert into public.studio_sessions(token_hash,email,expires_at) values ('"+sha256(r.token)+"','"+r.email+"',now()+interval '30 minutes');").join("\n");
// Restore data and revoke every restored session in the SAME transaction,
// before reopening any application access. Only new synthetic sessions work.
sql("begin;\n"+snapshot+"\nupdate public.studio_sessions set revoked_at=now() where email in ("+emails+");\n"+freshSessions+"\ncommit;");
snapshot="";
for(const oldRoom of rooms)assert.equal((await request(oldRoom,"validate-session",{},401)).error,"session_invalid");
await checkState(newRooms[0],newRooms[0].roomKey,2);
await checkState(newRooms[1],newRooms[1].roomKey,1);
for(const room of newRooms){
 assert.equal((await request(room,"validate-session")).email,room.email);
 const restored=(await request(room,"list-connections")).connections;
 assert.deepEqual(restored.map(({id,public_value})=>({id,public_value})),[{id:room.connectionId,public_value:room.id}]);
}
for(const [actor,target] of [[newRooms[0],newRooms[1]],[newRooms[1],newRooms[0]]]){
 assert.equal((await request(actor,"load",{roomKey:target.roomKey},403)).error,"room_access_denied");
 assert.equal((await request(actor,"get-connection",{id:target.connectionId},404)).error,"connection_not_found");
}
console.log("PASS: separate disposable database fixture round trip, restored state/connection, old sessions revoked and account isolation preserved.");
