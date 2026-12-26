import test from "node:test";
import assert from "node:assert/strict";
import classifier from "../server/privacy-retention-fixture.js";

const { classifyRetentionFixture } = classifier;
const OWNER = "retention-alpha@example.invalid", OTHER = "retention-beta@example.invalid";
const NOW = "2030-12-01T00:00:00.000000Z";
const atDays = (days, newerByMicrosecond = false) => {
  const base = new Date(Date.parse(NOW) - days * 86400000).toISOString();
  return newerByMicrosecond ? base.replace("Z", "001Z") : base;
};
const own = extra => ({
  ownerEmail: OWNER, ownershipVerified: true, legalHold: false, openRequest: false,
  id: "synthetic-private-id", tokenHash: "synthetic-private-hash", secret: "synthetic-private-token",
  path: "synthetic-private-path", url: "https://example.invalid/private/artifact",
  ...extra,
});
const c = (...rows) => ({ complete: true, rows });
const closed = (closedAt = atDays(180), extra = {}) => own({
  status: "closed", closureVerified: true, closedAt, dependencyInventoryComplete: true, dependencyReviewClear: true, ...extra,
});
const attached = (refs, extra = {}) => own({
  uploadedAt: atDays(90), referenceInventoryComplete: true, ticketReferences: refs, ...extra,
});
const unattached = (since = atDays(1), extra = {}) => attached([], {
  uploadedAt: atDays(10), unlinkedSinceVerified: true, unlinkedSince: since, ...extra,
});
const studioOrphan = (since = atDays(7), extra = {}) => own({
  referenceInventoryComplete: true, externalReferencesResolved: true, referenceCount: 0,
  uploadedAt: atDays(90), unlinkedSinceVerified: true, unlinkedSince: since, preservationStatus: "orphan_verified", ...extra,
});
const summary = (considered, candidates, notDue, preserved, blocked) => ({ considered, candidates, notDue, preserved, blocked });
function fixture() {
  return {
    fixtureOwnerEmail: OWNER, asOf: NOW,
    inventory: {
      account: own({ isActive: true }),
      collections: {
        supportTickets: c(),
        supportAttachments: c(),
        studioAssets: c(),
        authoredProjects: c(own(), own()),
      },
    },
  };
}
function run(key, ...rows) {
  const input = fixture();
  input.inventory.collections[key] = c(...rows);
  return classifyRetentionFixture(input);
}

test("proposals are fixture-only: 180d/30d/24h/7d; chat remains 15 minutes and #84 separate", () => {
  const plan = classifyRetentionFixture(fixture());
  assert.equal(plan.executionAvailable, false);
  assert.equal(plan.proposalsAreApprovedPolicy, false);
  assert.equal(plan.status, "fixture_only");
  assert.deepEqual(plan.proposedThresholds, {
    closedTicketDays: 180, closedTicketAttachmentDays: 30, unattachedSupportHours: 24, unlinkedStudioAssetDays: 7,
  });
  assert.equal(plan.transientChatRuntimeMinutesUnchanged, 15);
  assert.equal(plan.sessionRetention, "separate_rehearsal");
  assert.equal(plan.authoredProjectsPreserved, 2);
});

test("closed-ticket 180d boundary preserves PostgreSQL microseconds; elapsed UTC, not date rounding", () => {
  const p = run("supportTickets", closed(atDays(180)), closed(atDays(180, true)), closed(atDays(181)));
  assert.deepEqual(p.closedTickets, summary(3, 2, 1, 0, 0));
});

test("open/review/resolved tickets preserve; unknown closure, dependencies, hold/request, impossible date block", () => {
  const p = run("supportTickets",
    closed(atDays(181), { status: "received" }),
    closed(atDays(181), { status: "in_review" }),
    closed(atDays(181), { status: "resolved" }),
    closed(atDays(181), { closureVerified: false }),
    closed(null),
    closed(atDays(181), { dependencyInventoryComplete: false }),
    closed(atDays(181), { dependencyReviewClear: false }),
    closed(atDays(181), { legalHold: true }),
    closed(atDays(181), { openRequest: true }),
    closed("2030-02-30T00:00:00Z"),
    closed("2031-01-01T00:00:00Z"),
    closed(atDays(181), { status: "unknown" }),
    closed(atDays(181), { openRequest: undefined }),
  );
  assert.deepEqual(p.closedTickets, summary(13, 0, 0, 3, 10));
});

test("attachment 30d boundary uses latest confirmed closure among all references and upload baseline", () => {
  const p = run("supportAttachments",
    attached([closed(atDays(32)), closed(atDays(30))]),
    attached([closed(atDays(32)), closed(atDays(30, true))]),
    attached([closed(atDays(31))]),
    attached([closed(atDays(31))], { uploadedAt: atDays(1) }),
  );
  assert.deepEqual(p.supportAttachments.closedTicketAttachments, summary(4, 2, 2, 0, 0));
});

test("attachment with active/ref-open ticket preserved; uncertain closure, legal hold or request block", () => {
  const p = run("supportAttachments",
    attached([closed(atDays(31)), closed(atDays(100), { status: "in_review" })]),
    attached([closed(atDays(31), { closureVerified: false })]),
    attached([closed(atDays(31), { legalHold: true })]),
    attached([closed(atDays(31), { openRequest: true })]),
    attached([closed(atDays(31))], { legalHold: true }),
    attached([closed(atDays(31))], { uploadedAt: null }),
    attached([closed(atDays(31))], { ownershipVerified: false }),
    attached([closed(atDays(31))], { referenceInventoryComplete: false }),
    own({ referenceInventoryComplete: true, ticketReferences: null }),
  );
  assert.deepEqual(p.supportAttachments.closedTicketAttachments, summary(7, 0, 0, 1, 6));
  assert.equal(p.supportAttachments.referenceScopeBlocked, 2);
  assert.deepEqual(p.supportAttachments.unattachedSupportObjects, summary(0, 0, 0, 0, 0));
});

test("unattached support orphan 24h requires verified time unlinked and complete reference inventory", () => {
  const p = run("supportAttachments",
    unattached(atDays(1)),
    unattached(atDays(1, true)),
    unattached(atDays(2)),
    unattached(atDays(2), { unlinkedSinceVerified: false }),
    unattached(atDays(1), { uploadedAt: atDays(0.5) }),
    unattached(atDays(2), { openRequest: true }),
    unattached(atDays(2), { referenceInventoryComplete: false }),
    unattached(atDays(2), { unlinkedSince: null }),
  );
  assert.deepEqual(p.supportAttachments.unattachedSupportObjects, summary(7, 2, 1, 0, 4));
  assert.equal(p.supportAttachments.referenceScopeBlocked, 1);
});

test("Studio unlinked orphan 7d boundary requires verified ownership and genuinely orphaned status", () => {
  const p = run("studioAssets",
    studioOrphan(atDays(7)),
    studioOrphan(atDays(7, true)),
    studioOrphan(atDays(8)),
    studioOrphan(atDays(8), { preservationStatus: "authored_or_preserved" }),
    studioOrphan(atDays(8), { preservationStatus: "unknown" }),
    studioOrphan(atDays(8), { ownershipVerified: false }),
    studioOrphan(atDays(8), { referenceCount: 1 }),
    studioOrphan(atDays(8), { referenceInventoryComplete: false }),
    studioOrphan(atDays(8), { externalReferencesResolved: false }),
    studioOrphan(atDays(8), { referenceCount: undefined }),
    studioOrphan(atDays(8), { unlinkedSinceVerified: false }),
    studioOrphan(atDays(8), { uploadedAt: atDays(1) }),
    studioOrphan(atDays(8), { legalHold: true }),
  );
  assert.deepEqual(p.unlinkedStudioAssets, summary(13, 2, 1, 2, 8));
});

test("inactive accounts and authored projects are preserved, no inactivity timer inferred", () => {
  const input = fixture();
  input.inventory.account.isActive = false;
  input.inventory.account.inactiveSince = atDays(2000);
  input.inventory.collections.authoredProjects = c(own({ createdAt: atDays(5000) }));
  const p = classifyRetentionFixture(input);
  assert.deepEqual(p.account, { activeAccountsPreserved: 0, inactiveAccountsPreserved: 1 });
  assert.equal(p.authoredProjectsPreserved, 1);
  assert.equal("inactiveAccountCandidates" in p, false);
});

test("account-wide hold, open request, unknown flags or unverified ownership block every timer", () => {
  for (const override of [{ legalHold: true }, { openRequest: true }, { legalHold: undefined }, { ownershipVerified: false }]) {
    const input = fixture();
    Object.assign(input.inventory.account, override);
    input.inventory.collections.supportTickets = c(closed(atDays(200)));
    input.inventory.collections.supportAttachments = c(attached([closed(atDays(40))]), unattached(atDays(2)));
    input.inventory.collections.studioAssets = c(studioOrphan(atDays(10)));
    const p = classifyRetentionFixture(input);
    assert.deepEqual(p.closedTickets, summary(1, 0, 0, 0, 1));
    assert.deepEqual(p.supportAttachments.closedTicketAttachments, summary(1, 0, 0, 0, 1));
    assert.deepEqual(p.supportAttachments.unattachedSupportObjects, summary(1, 0, 0, 0, 1));
    assert.deepEqual(p.unlinkedStudioAssets, summary(1, 0, 0, 0, 1));
    assert.equal(p.authoredProjectsPreserved, 2);
  }
});

test("scope mismatch or missing owner rejected for every collection and attached-ticket reference", () => {
  for (const key of Object.keys(fixture().inventory.collections)) {
    for (const ownerEmail of [OTHER, undefined]) {
      const input = fixture();
      input.inventory.collections[key] = c(own({ ownerEmail }));
      assert.throws(() => classifyRetentionFixture(input), { message: "retention_fixture_scope_invalid" });
    }
  }
  for (const ownerEmail of [OTHER, undefined]) {
    const input = fixture();
    input.inventory.collections.supportAttachments = c(attached([closed(atDays(40), { ownerEmail })]));
    assert.throws(() => classifyRetentionFixture(input), { message: "retention_fixture_scope_invalid" });
    // Even an incomplete reference inventory cannot conceal a scope mismatch.
    input.inventory.collections.supportAttachments.rows[0].referenceInventoryComplete = false;
    assert.throws(() => classifyRetentionFixture(input), { message: "retention_fixture_scope_invalid" });
  }
  const input = fixture();
  input.inventory.account.ownerEmail = OTHER;
  assert.throws(() => classifyRetentionFixture(input), { message: "retention_fixture_scope_invalid" });
});

test("missing/incomplete inventory never becomes zero; non-fixture owner and invalid clock rejected", () => {
  for (const key of Object.keys(fixture().inventory.collections)) {
    const input = fixture();
    input.inventory.collections[key].complete = false;
    assert.throws(() => classifyRetentionFixture(input), { message: "retention_fixture_inventory_incomplete" });
    delete input.inventory.collections[key];
    assert.throws(() => classifyRetentionFixture(input), { message: "retention_fixture_inventory_incomplete" });
  }
  const input = fixture();
  input.fixtureOwnerEmail = "not-a-fixture@domain.invalid";
  assert.throws(() => classifyRetentionFixture(input), { message: "retention_fixture_only" });
  input.fixtureOwnerEmail = OWNER;
  input.asOf = "2030-02-31T12:00:00Z";
  assert.throws(() => classifyRetentionFixture(input), { message: "retention_fixture_clock_invalid" });
});

function freeze(x) {
  if (x && typeof x === "object") {
    Object.values(x).forEach(freeze);
    Object.freeze(x);
  }
  return x;
}
test("rehearsal deterministic without mutation and serialized output exposes only aggregate counts/fixed labels", () => {
  const input = fixture();
  input.inventory.collections.supportTickets = c(closed(atDays(181)));
  input.inventory.collections.supportAttachments = c(attached([closed(atDays(32))]), unattached(atDays(3)));
  input.inventory.collections.studioAssets = c(studioOrphan(atDays(8)));
  freeze(input);
  const plan = classifyRetentionFixture(input);
  assert.deepEqual(classifyRetentionFixture(input), plan);
  const text = JSON.stringify(plan);
  for (const value of [OWNER, OTHER, "synthetic-private-id", "synthetic-private-hash", "synthetic-private-token", "synthetic-private-path", "https://example.invalid/private/artifact"]) {
    assert.equal(text.includes(value), false);
  }
});
