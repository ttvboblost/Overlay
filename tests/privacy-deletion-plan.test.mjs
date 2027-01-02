import test from "node:test";
import assert from "node:assert/strict";
import planner from "../server/privacy-deletion-plan.js";

const { previewPrivacyDeletion } = planner;
const A = "alpha@example.invalid", B = "beta@example.invalid";
const AS_OF = "2030-02-01T12:00:00.000Z";
const BEFORE = "2030-02-01T11:59:00+00:00", AFTER = "2030-02-01T12:01:00+00:00";
const owned = (extra = {}, ownerEmail = A) => ({
  ownerEmail,
  id: "private-row-id-for-test",
  secretCiphertext: "secret-fixture-ciphertext",
  tokenHash: "hash-fixture",
  url: "https://example.invalid/private/fixture",
  ...extra,
});
const collection = (...rows) => ({ complete: true, rows });
function fixture(mode = "integral") {
  return {
    verifiedSession: { valid: true, email: A, role: "user", sessionToken: "fixture-private-token" },
    asOf: AS_OF,
    request: mode === "integral" ? { mode } : { mode, categories: ["terminated_sessions", "legacy_chat_history", "moderation_event_history", "external_integrations"] },
    inventory: {
      account: { email: A, role: "user", isActive: true, googleSub: "private-google-id" },
      collections: {
        rooms: collection(owned()),
        roomAssets: collection(owned(), owned()),
        sessions: collection(
          owned({ expiresAt: AFTER, revokedAt: null }),
          owned({ expiresAt: BEFORE, revokedAt: null }),
          owned({ expiresAt: AS_OF, revokedAt: null }),
          owned({ expiresAt: AFTER, revokedAt: AS_OF }),
          owned({ expiresAt: AFTER, revokedAt: AFTER }),
          owned({ expiresAt: BEFORE, revokedAt: AFTER }),
        ),
        connections: collection(
          owned({ kind: "other", label: "MOD CENTER CHAT 123" }),
          owned({ kind: "other", label: "MOD CENTER STAGING CHAT 123" }),
          owned({ kind: "other", label: "MOD CENTER EVENT 123" }),
          owned({ kind: "other", label: "MOD CENTER STAGING EVENT 123" }),
          owned({ kind: "other", label: "MOD CENTER PREFERENCES" }),
          owned({ kind: "other", label: "MOD CENTER CHANNEL REMOVED twitch abc" }),
          owned({ kind: "other", label: "MOD CENTER CHAT" }),
          owned({ kind: "twitch", label: "MOD CENTER CHAT disguised connection" }),
          owned({ kind: "youtube", label: "YouTube" }),
          owned({ kind: "other", label: "MOD CENTER KICK CONNECTION" }),
          owned({ kind: "clips", label: "BOB LOST CLIPS" }),
        ),
        supportTickets: collection(owned({ status: "received" }), owned({ status: "closed" })),
        ticketMessages: collection(owned(), owned(), owned()),
        supportAuthorship: collection(owned({ ticketScope: "own_ticket" }), owned({ ticketScope: "another_ticket" })),
        supportAttachments: collection(owned()),
      },
    },
  };
}

function frozen(value) {
  if (value && typeof value === "object") for (const child of Object.values(value)) frozen(child);
  if (value && typeof value === "object") Object.freeze(value);
  return value;
}

test("selective review classifies only explicit categories and preserves all authored projects/assets", () => {
  const input = frozen(fixture("selective"));
  const plan = previewPrivacyDeletion(input);
  assert.deepEqual(plan.impact, { studioProjects: 1, studioAssetObjects: 2, projectDisposition: "preserve_all" });
  assert.deepEqual(plan.selective, [
    { category: "terminated_sessions", candidates: 4, disposition: "review_only" },
    { category: "legacy_chat_history", candidates: 2, disposition: "review_only" },
    { category: "moderation_event_history", candidates: 2, disposition: "review_only" },
    { category: "external_integrations", candidates: 4, disposition: "review_only" },
  ]);
  assert.equal(plan.sessionClockAnomalies, 2);
  assert.equal(plan.fullAccount, undefined);
  assert.equal(plan.status, "preview_only");
  assert.equal(plan.executionAvailable, false);
  assert.ok(plan.blockers.includes("authored_projects_preserved"));
  assert.ok(plan.blockers.includes("history_provenance_review_required"));
  assert.ok(plan.blockers.includes("integration_revocation_review_required"));
});

test("selective preview only requires chosen category metadata and preservation counts", () => {
  const input = fixture("selective");
  input.request.categories = ["terminated_sessions"];
  delete input.inventory.collections.connections;
  delete input.inventory.collections.supportTickets;
  delete input.inventory.collections.supportAuthorship;
  delete input.inventory.collections.ticketMessages;
  delete input.inventory.collections.supportAttachments;
  const plan = previewPrivacyDeletion(input);
  assert.deepEqual(plan.selective, [{ category: "terminated_sessions", candidates: 4, disposition: "review_only" }]);
  assert.equal(plan.blockers.includes("clips_identity_review_required"), false);
});

test("duplicate and reordered categories produce the same deterministic plan with no mutation", () => {
  const input = fixture("selective");
  input.request.categories = ["moderation_event_history", "terminated_sessions", "terminated_sessions"];
  const expected = previewPrivacyDeletion(frozen(fixtureFor(["terminated_sessions", "moderation_event_history"])));
  const actual = previewPrivacyDeletion(frozen(input));
  assert.deepEqual(actual, expected);
  assert.deepEqual(previewPrivacyDeletion(input), actual);
});

function fixtureFor(categories) {
  const input = fixture("selective");
  input.request.categories = categories;
  return input;
}

test("integral preview reviews support, authorship elsewhere, Clips and provider ownership, never authorizes deletion", () => {
  const input = fixture();
  const plan = previewPrivacyDeletion(frozen(input));
  assert.deepEqual(plan.fullAccount, {
    accountRecords: 1,
    sessionRows: 6,
    endedSessionRows: 4,
    connectionRows: 11,
    localClipsConnectionRows: 1,
    supportTickets: 2,
    pendingSupportTickets: 1,
    ticketMessageRows: 3,
    messagesAuthoredInAnotherTicket: 1,
    supportAssetObjects: 1,
    supportDisposition: "preserve_until_review",
    clipsDisposition: "separate_identity_unverified",
    nativeHandoffsDisposition: "owner_scope_unverified",
    externalProvidersDisposition: "independent_review",
  });
  assert.ok(plan.blockers.includes("pending_support_review_required"));
  assert.ok(plan.blockers.includes("third_party_ticket_authorship_review_required"));
  assert.ok(plan.blockers.includes("freeze_and_link_invalidation_required"));
  assert.ok(plan.blockers.includes("hosted_isolation_required"));
  assert.ok(plan.reviewSequence.indexOf("recheck_inventory_and_active_live_then_freeze_writes") < plan.reviewSequence.indexOf("resolve_account_and_project_records_without_blind_cascade"));
  assert.equal(plan.executionAvailable, false);
  assert.equal(plan.impact.projectDisposition, "review_integral_scope");
});

test("integral preview remains blocked even for empty inventory, including owner-role continuity", () => {
  const input = fixture();
  input.verifiedSession.role = "owner";
  input.inventory.account.role = "owner";
  for (const key of Object.keys(input.inventory.collections)) input.inventory.collections[key] = collection();
  const plan = previewPrivacyDeletion(input);
  assert.equal(plan.executionAvailable, false);
  assert.ok(plan.blockers.includes("owner_role_continuity_review_required"));
  assert.ok(plan.blockers.includes("clips_identity_review_required"));
  assert.ok(plan.blockers.includes("support_and_legal_review_required"));
  assert.ok(plan.blockers.includes("backups_and_logs_review_required"));
});

test("unverified, inactive, mismatched accounts and role mismatch fail closed", () => {
  for (const change of [
    x => { x.verifiedSession.valid = false; },
    x => { delete x.verifiedSession; },
    x => { x.verifiedSession.email = B; },
    x => { x.verifiedSession.email = "Alpha@example.invalid"; },
    x => { x.inventory.account.email = B; },
    x => { x.inventory.account.isActive = false; },
    x => { x.verifiedSession.role = "owner"; },
    x => { delete x.inventory.account; },
  ]) {
    const input = fixture();
    change(input);
    assert.throws(() => previewPrivacyDeletion(input), { message: "privacy_account_unverified" });
  }
});

test("request accepts no client-supplied identity, row IDs, credentials, force, or unknown scope", () => {
  for (const request of [
    { mode: "integral", ownerEmail: B },
    { mode: "integral", ids: ["another-account"] },
    { mode: "integral", categories: [] },
    { mode: "integral", force: true },
    { mode: "selective", categories: ["projects"] },
    { mode: "selective", categories: [] },
    { mode: "selective", categories: ["raw-storage-path"] },
    { mode: "selective", categories: ["terminated_sessions"], userId: B },
    { mode: "whatever" },
  ]) {
    const input = fixture();
    input.request = request;
    assert.throws(() => previewPrivacyDeletion(input), { message: "privacy_request_invalid" });
  }
});

test("mixed ownership or absent ownership fails closed for every integral collection", () => {
  for (const key of Object.keys(fixture().inventory.collections)) {
    for (const ownerEmail of [B, undefined, null, ""]) {
      const input = fixture();
      input.inventory.collections[key].rows.push({ ownerEmail });
      assert.throws(() => previewPrivacyDeletion(input), { message: "privacy_inventory_scope_invalid" });
    }
  }
});

test("incomplete coverage, missing collection and sparse inventory do not become zero", () => {
  for (const key of Object.keys(fixture().inventory.collections)) {
    const incomplete = fixture();
    incomplete.inventory.collections[key].complete = false;
    assert.throws(() => previewPrivacyDeletion(incomplete), { message: "privacy_inventory_incomplete" });
    const missing = fixture();
    delete missing.inventory.collections[key];
    assert.throws(() => previewPrivacyDeletion(missing), { message: "privacy_inventory_incomplete" });
  }
  const input = fixture();
  input.inventory.collections.sessions.rows.length += 1;
  assert.throws(() => previewPrivacyDeletion(input), { message: "privacy_inventory_scope_invalid" });
});

test("malformed session clock or unknown support status/authorship and connection kind fail closed", () => {
  for (const mutate of [
    x => { delete x.inventory.collections.sessions.rows[0].revokedAt; },
    x => { x.inventory.collections.sessions.rows[0].expiresAt = "invalid"; },
    x => { x.asOf = "2030-02-01"; },
  ]) {
    const input = fixture();
    mutate(input);
    assert.throws(() => previewPrivacyDeletion(input), { message: "privacy_inventory_timestamp_invalid" });
  }
  const badStatus = fixture();
  badStatus.inventory.collections.supportTickets.rows[0].status = "unknown";
  assert.throws(() => previewPrivacyDeletion(badStatus), { message: "privacy_inventory_support_invalid" });
  const unknownTicket = fixture();
  unknownTicket.inventory.collections.supportAuthorship.rows[0].ticketScope = "unknown";
  assert.throws(() => previewPrivacyDeletion(unknownTicket), { message: "privacy_inventory_support_invalid" });
  const kind = fixture();
  kind.inventory.collections.connections.rows[0].kind = "new-kind";
  assert.throws(() => previewPrivacyDeletion(kind), { message: "privacy_inventory_connection_invalid" });
});


test("session clock preserves Postgres microseconds and rejects impossible calendar dates", () => {
  const input = fixtureFor(["terminated_sessions"]);
  input.asOf = "2030-02-01T12:00:00.000001Z";
  input.inventory.collections.sessions = collection(
    owned({ expiresAt: "2030-02-01T12:00:00.000001+00:00", revokedAt: null }),
    owned({ expiresAt: "2030-02-01T12:00:00.000002Z", revokedAt: null }),
  );
  assert.deepEqual(previewPrivacyDeletion(input).selective, [
    { category: "terminated_sessions", candidates: 1, disposition: "review_only" },
  ]);
  input.asOf = "2030-02-30T12:00:00Z";
  assert.throws(() => previewPrivacyDeletion(input), { message: "privacy_inventory_timestamp_invalid" });
});

test("output contains only fixed metadata and counts, not emails, IDs, tokens, hashes, provider URLs or free labels", () => {
  for (const mode of ["integral", "selective"]) {
    const text = JSON.stringify(previewPrivacyDeletion(fixture(mode)));
    for (const forbidden of [
      A, B, "private-row-id-for-test", "secret-fixture-ciphertext", "hash-fixture", "fixture-private-token",
      "https://example.invalid/private/fixture", "private-google-id", "MOD CENTER CHAT", "BOB LOST CLIPS",
    ]) assert.equal(text.includes(forbidden), false);
  }
});
