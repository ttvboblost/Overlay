import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

const container = process.argv[2];
assert.match(container || "", /^supabase_db_studio-qa-[a-z0-9]{8}$/);
assert.equal(process.env.DOCKER_HOST, "unix:///var/run/docker.sock");
assert.equal(process.env.DOCKER_CONTEXT, undefined);
assert.match(process.env.STUDIO_QA_WORK || "", /^\/tmp\/studio-qa\.[A-Za-z0-9]{8}$/);
const endpoint = "http://127.0.0.1:54321/functions/v1/studio-sync-v2";
const clock = Date.now(), iso = delta => new Date(clock + delta).toISOString();
const hour = 3600000;
const owners = ["a", "b"].map(id => "retention-qa-" + id + "@example.invalid");
const sha = data => createHash("sha256").update(data).digest("hex");
const fixture = (owner, label, expires, revoked, valid) => ({
  owner: owners[owner], label, expires: iso(expires),
  revoked: revoked === null ? null : iso(revoked), valid,
  token: randomBytes(32).toString("base64url")
});
const rows = [
  fixture(0, "valid-a", hour, null, true),
  fixture(1, "valid-b", hour, null, true),
  fixture(0, "expired", -25 * hour, null, false),
  fixture(0, "boundary", 0, null, false),
  fixture(1, "revoked", hour, -hour, false),
  fixture(1, "future-revoked", hour, hour, false),
  fixture(1, "expired-future-revoked", -2 * hour, hour, false),
  fixture(0, "overdue-revoked", hour, -24 * hour, false),
];
const expected = { eligible: 5, overdue_24h: 2, future_revocation_anomalies: 2 };
const literal = s => "'" + s.replaceAll("'", "''") + "'";
function db(sql, context) {
  const result = spawnSync("docker", ["exec", "-i", container, "psql", "-XAtq", "-U", "postgres",
    "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-v", "as_of=" + iso(0)],
    { input: sql, encoding: "utf8", timeout: 30000 });
  assert.equal(result.status, 0, "Disposable SQL failed during " + context);
  return result.stdout.trim();
}
async function api(row, action, args = {}, status = row.valid ? 200 : 401) {
  const response = await fetch(endpoint, {
    method: "POST", body: JSON.stringify({ ...args, action, sessionToken: row.token }),
    headers: { "Content-Type": "application/json" }, redirect: "error",
    signal: AbortSignal.timeout(30000)
  });
  assert.equal(response.status, status, row.label + ": " + action);
  return response.json();
}
const userValues = owners.map((email, i) => "(" + literal(email) + ",'retention-qa-" + i + "','user')").join(",");
const sessionValues = rows.map(r =>
  "(" + [literal(sha(r.token)), literal(r.owner), literal(r.expires), r.revoked === null ? "NULL" : literal(r.revoked)].join(",") + ")"
).join(",");
db(`BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.studio_users) OR EXISTS (SELECT FROM public.studio_sessions)
    OR EXISTS (SELECT FROM public.studio_rooms) OR EXISTS (SELECT FROM public.studio_connections)
    OR EXISTS (SELECT FROM public.studio_support_tickets) OR EXISTS (SELECT FROM public.studio_support_messages)
    OR EXISTS (SELECT FROM public.studio_native_handoffs) OR EXISTS (SELECT FROM storage.objects) THEN
    RAISE EXCEPTION 'Fresh fixture required';
  END IF;
END $$;
INSERT INTO public.studio_users(email,google_sub,role) VALUES ${userValues};
INSERT INTO public.studio_sessions(token_hash,email,expires_at,revoked_at) VALUES ${sessionValues};
INSERT INTO public.studio_support_tickets(user_email,area,subject,description)
  SELECT email,'Privacidade','QA','Synthetic pending request' FROM public.studio_users;
INSERT INTO public.studio_support_messages(ticket_id,sender_email,sender_role,body)
  SELECT id,user_email,'user','Synthetic request followup' FROM public.studio_support_tickets;
INSERT INTO public.studio_native_handoffs(id,stage,expires_at)
  VALUES ('retention-qa-handoff','start',now()+interval '15 min');
COMMIT;`, "seed");
for (const row of rows) {
  const result = await api(row, "validate-session");
  assert.equal(row.valid ? result.valid : result.error, row.valid ? true : "session_invalid");
}
const validRows = rows.filter(r => r.valid);
const rooms = [];
for (const [i, row] of validRows.entries()) {
  const { roomKey } = await api(row, "create-room");
  assert.match(roomKey, /^[a-zA-Z0-9_-]{32}$/);
  const id = "retention-" + i;
  const state = { currentScene: id, scenes: [{ id, name: "QA " + i, orientation: "landscape" }], layers: [{ id: id+"-text", sceneId: id, type: "text", text: "Authored fixture", x: 45, y: 45, width: 25, height: 20, visible: true }], deck: [id] };
  assert.equal((await api(row, "save", { roomKey, state })).ok, true);
  assert.equal((await api(row, "save-connection", { kind: "other", label: "Retention fixture", publicValue: id })).ok, true);
  rooms.push({ row, roomKey, id });
}
async function assertProjects() {
  for (const { row, roomKey, id } of rooms) {
    const { state } = await api(row, "load", { roomKey });
    assert.equal(state.currentScene, id);
    assert.deepEqual(state.deck, [id]);
    assert.equal(state.layers[0].text, "Authored fixture");
    const { connections } = await api(row, "list-connections");
    assert.equal(connections.length, 1);
    assert.equal(connections[0].public_value, id);
  }
}
await assertProjects();

// In-memory digests only; nothing from the fixture is exported as a user-data report.
const digest = tables => sha(db(tables.map(([table, key]) =>
  `SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY ${key})::text,'[]') FROM ${table} t;`
).join("\n"), "snapshot"));
const durableTables = [
  ["public.studio_users", "email"], ["public.studio_rooms", "id"],
  ["public.studio_connections", "id"], ["public.studio_support_tickets", "id"],
  ["public.studio_support_messages", "id"], ["public.studio_native_handoffs", "id"],
  ["storage.objects", "id"]
];
const beforeSessions = digest([["public.studio_sessions", "token_hash"]]);
const beforeDurable = digest(durableTables);
const dryRun = readFileSync(new URL("./session-retention-dry-run.sql", import.meta.url), "utf8");
const classify = () => JSON.parse(db("BEGIN READ ONLY;\n" + dryRun + "\nROLLBACK;", "dry run"));
assert.deepEqual(classify(), expected);
assert.deepEqual(classify(), expected);
assert.equal(digest([["public.studio_sessions", "token_hash"]]), beforeSessions);
assert.equal(digest(durableTables), beforeDurable);

// Only fixture rows, never hosted data. No SQL file containing a production deletion job.
const hashes = rows.map(r => literal(sha(r.token))).join(",");
const asOf = literal(iso(0)) + "::timestamptz";
const predicate = `(expires_at <= ${asOf} OR revoked_at <= ${asOf}) AND token_hash IN (${hashes})`;
const outcome = db(`BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
DO $$ BEGIN
  IF (SELECT count(*) FROM public.studio_users) <> 2
    OR (SELECT count(*) FROM public.studio_sessions) <> 8
    OR EXISTS (SELECT FROM public.studio_users WHERE email NOT IN (${owners.map(literal).join(",")}))
    OR EXISTS (SELECT FROM public.studio_sessions WHERE token_hash NOT IN (${hashes}))
    OR EXISTS (SELECT FROM pg_constraint WHERE contype='f' AND confrelid='public.studio_sessions'::regclass)
    OR EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.studio_sessions'::regclass AND NOT tgisinternal)
  THEN RAISE EXCEPTION 'Unexpected session dependencies or fixture rows'; END IF;
END $$;
WITH removed AS (DELETE FROM public.studio_sessions WHERE ${predicate} RETURNING 1)
SELECT count(*) FROM removed;
WITH removed AS (DELETE FROM public.studio_sessions WHERE ${predicate} RETURNING 1)
SELECT count(*) FROM removed;
SELECT count(*) FROM public.studio_sessions WHERE expires_at > ${asOf} AND revoked_at IS NULL;
SELECT count(*) FROM public.studio_sessions WHERE revoked_at > ${asOf};
ROLLBACK;`, "rollback rehearsal");
assert.equal(outcome, "5\n0\n2\n1", "Wrong removal or preserved-session count");
assert.equal(digest([["public.studio_sessions", "token_hash"]]), beforeSessions);
assert.equal(digest(durableTables), beforeDurable);
assert.deepEqual(classify(), expected);
for (const row of rows) {
  const result = await api(row, "validate-session");
  assert.equal(row.valid ? result.valid : result.error, row.valid ? true : "session_invalid");
}
await assertProjects();
console.log("PASS: 8 synthetic sessions; 5 eligible, 2 overdue, 2 future-revocation anomalies; repeated dry run, rollback, valid/invalid Edge sessions and both projects preserved.");
