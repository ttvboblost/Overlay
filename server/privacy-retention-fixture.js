"use strict";

// Synthetic fixture classifier only. No database, Storage, session revocation,
// routes, deadlines, policy activation or deletion. Reserved fixture owners only.
const DAY_US = 86400000000n;
const PROPOSED = Object.freeze({
  closedTicketDays: 180,
  closedTicketAttachmentDays: 30,
  unattachedSupportHours: 24,
  unlinkedStudioAssetDays: 7,
});
const STATUS = new Set(["received", "in_review", "resolved", "closed"]);

function fail(code) { throw new Error(code); }
function object(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }

// Use elapsed UTC durations and microsecond precision, including PostgreSQL
// timestamp strings with offsets. Bad/unknown dates block, never become zero.
function time(value) {
  const m = typeof value === "string" && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!m) return null;
  const [year, month, date, hour, minute, second] = m.slice(1, 7).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || date < 1 || date > days[month - 1] ||
      hour > 23 || minute > 59 || second > 59) return null;
  const fraction = (m[7] || "").padEnd(6, "0");
  const parsed = Date.parse(value.slice(0, 19) + "." + fraction.slice(0, 3) + m[8]);
  return Number.isFinite(parsed) ? BigInt(parsed) * 1000n + BigInt(fraction.slice(3)) : null;
}

function owned(row, ownerEmail) {
  if (!object(row) || row.ownerEmail !== ownerEmail) fail("retention_fixture_scope_invalid");
}

function completeRows(inventory, key, ownerEmail) {
  const group = inventory?.collections?.[key];
  if (!object(group) || group.complete !== true || !Array.isArray(group.rows)) {
    fail("retention_fixture_inventory_incomplete");
  }
  for (const row of group.rows) owned(row, ownerEmail);
  return group.rows;
}

function stats() { return { considered: 0, candidates: 0, notDue: 0, preserved: 0, blocked: 0 }; }
function add(result, disposition) { result.considered++; result[disposition]++; }

// Unknown legal/open-request flags fail closed, as do active holds.
function clearForReview(row) {
  return row.ownershipVerified === true && row.legalHold === false && row.openRequest === false;
}
function ageDisposition(since, now, threshold) {
  if (since === null || since > now) return "blocked";
  return now - since >= threshold ? "candidates" : "notDue";
}
function latest(a, b) { return a > b ? a : b; }

function closure(row, now) {
  if (!STATUS.has(row.status)) return { disposition: "blocked" };
  if (!clearForReview(row)) return { disposition: "blocked" };
  if (row.status !== "closed") return { disposition: "preserved" };
  const at = row.closureVerified === true ? time(row.closedAt) : null;
  return at === null || at > now ? { disposition: "blocked" } : { at };
}

function unlinkedSince(row, now) {
  const created = time(row.uploadedAt);
  const since = row.unlinkedSinceVerified === true ? time(row.unlinkedSince) : null;
  // Current lack of references is not proof of how long an object was unlinked.
  if (created === null || since === null || created > now || since > now || since < created) return null;
  return since;
}

function classifyRetentionFixture({ fixtureOwnerEmail, inventory, asOf } = {}) {
  // This is intentionally not a reusable production classifier. A reserved
  // synthetic namespace and complete fixtures are required even to preview.
  if (typeof fixtureOwnerEmail !== "string" ||
      !/^[a-z0-9][a-z0-9._-]{0,63}@example\.invalid$/.test(fixtureOwnerEmail)) {
    fail("retention_fixture_only");
  }
  const now = time(asOf);
  if (now === null) fail("retention_fixture_clock_invalid");
  const account = inventory?.account;
  owned(account, fixtureOwnerEmail);
  if (![true, false].includes(account.isActive)) fail("retention_fixture_account_invalid");

  const tickets = completeRows(inventory, "supportTickets", fixtureOwnerEmail);
  const supportAssets = completeRows(inventory, "supportAttachments", fixtureOwnerEmail);
  const studioAssets = completeRows(inventory, "studioAssets", fixtureOwnerEmail);
  const projects = completeRows(inventory, "authoredProjects", fixtureOwnerEmail);
  // Validate reference scope independently even if another blocker applies.
  for (const row of supportAssets) {
    if (Array.isArray(row.ticketReferences)) {
      for (const ref of row.ticketReferences) owned(ref, fixtureOwnerEmail);
    }
  }

  const accountClear = clearForReview(account);
  const closedTickets = stats(), closedTicketAttachments = stats(), unattachedSupportObjects = stats();
  const unlinkedStudioAssets = stats();
  let supportReferenceScopeBlocked = 0;

  for (const ticket of tickets) {
    if (!accountClear) { add(closedTickets, "blocked"); continue; }
    const result = closure(ticket, now);
    if (result.disposition) { add(closedTickets, result.disposition); continue; }
    // Ticket review must account for linked messages/objects and exceptions,
    // so an uncertain dependency never becomes eligible by age alone.
    if (ticket.dependencyInventoryComplete !== true || ticket.dependencyReviewClear !== true) {
      add(closedTickets, "blocked"); continue;
    }
    add(closedTickets, ageDisposition(result.at, now, BigInt(PROPOSED.closedTicketDays) * DAY_US));
  }

  for (const item of supportAssets) {
    if (item.referenceInventoryComplete !== true || !Array.isArray(item.ticketReferences)) {
      // No proof whether attached or unattached: no category guess or candidate.
      supportReferenceScopeBlocked++;
      continue;
    }
    const attached = item.ticketReferences.length > 0;
    const summary = attached ? closedTicketAttachments : unattachedSupportObjects;
    if (!accountClear || !clearForReview(item)) { add(summary, "blocked"); continue; }
    if (!attached) {
      add(summary, ageDisposition(unlinkedSince(item, now), now, BigInt(PROPOSED.unattachedSupportHours) * DAY_US / 24n));
      continue;
    }
    const refs = item.ticketReferences.map(ref => closure(ref, now));
    if (refs.some(ref => ref.disposition === "blocked")) { add(summary, "blocked"); continue; }
    if (refs.some(ref => ref.disposition === "preserved")) { add(summary, "preserved"); continue; }
    // Shared attachment: newest confirmed closure governs. A newly uploaded
    // object may not be older than the closure, so use the later baseline.
    const uploaded = time(item.uploadedAt);
    if (uploaded === null || uploaded > now) { add(summary, "blocked"); continue; }
    const since = refs.reduce((start, ref) => latest(start, ref.at), uploaded);
    add(summary, ageDisposition(since, now, BigInt(PROPOSED.closedTicketAttachmentDays) * DAY_US));
  }

  for (const item of studioAssets) {
    if (!accountClear || !clearForReview(item)) { add(unlinkedStudioAssets, "blocked"); continue; }
    // An authored library object remains preserved even if temporarily unlinked.
    if (item.preservationStatus === "authored_or_preserved") { add(unlinkedStudioAssets, "preserved"); continue; }
    if (item.referenceInventoryComplete !== true || item.externalReferencesResolved !== true ||
        !Number.isSafeInteger(item.referenceCount) || item.referenceCount < 0) {
      add(unlinkedStudioAssets, "blocked"); continue;
    }
    if (item.referenceCount > 0) { add(unlinkedStudioAssets, "preserved"); continue; }
    // "Not currently linked" is insufficient to prove orphan status.
    if (item.preservationStatus !== "orphan_verified") { add(unlinkedStudioAssets, "blocked"); continue; }
    add(unlinkedStudioAssets, ageDisposition(unlinkedSince(item, now), now, BigInt(PROPOSED.unlinkedStudioAssetDays) * DAY_US));
  }

  return {
    version: 1, status: "fixture_only", executionAvailable: false, proposalsAreApprovedPolicy: false,
    proposedThresholds: { ...PROPOSED },
    account: { activeAccountsPreserved: account.isActive ? 1 : 0, inactiveAccountsPreserved: account.isActive ? 0 : 1 },
    authoredProjectsPreserved: projects.length,
    closedTickets,
    supportAttachments: { closedTicketAttachments, unattachedSupportObjects, referenceScopeBlocked: supportReferenceScopeBlocked },
    unlinkedStudioAssets,
    transientChatRuntimeMinutesUnchanged: 15,
    sessionRetention: "separate_rehearsal",
  };
}

module.exports = { classifyRetentionFixture };
