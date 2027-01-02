"use strict";

// QA-only, pure planner. It has no route, database, storage client or deletion
// capability. A future adapter must construct verifiedSession and inventory
// after authenticating the current session server-side; neither is request data.
const SELECTIVE = Object.freeze([
  "terminated_sessions",
  "legacy_chat_history",
  "moderation_event_history",
  "external_integrations",
]);
const OWNED = ["rooms", "roomAssets", "sessions", "connections", "supportTickets",
  "ticketMessages", "supportAuthorship", "supportAttachments"];
const KINDS = new Set(["twitch", "youtube", "obs", "streamlabs", "chat", "clips", "bot", "other"]);
const TICKET_STATUS = new Set(["received", "in_review", "resolved", "closed"]);

function fail(code) {
  // Do not echo caller values, identifiers, or inventory into logs/errors.
  throw new Error(code);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isCanonicalEmail(value) {
  return typeof value === "string" && value.length <= 254 &&
    value === value.toLowerCase() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function timestamp(value) {
  // Postgres may emit microseconds. Date.parse truncates them to milliseconds;
  // preserve the extra digits so a session just beyond the boundary is not
  // mislabeled as ended. Reject normalized impossible calendar dates too.
  const match = typeof value === "string" && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) fail("privacy_inventory_timestamp_invalid");
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1] ||
      hour > 23 || minute > 59 || second > 59) fail("privacy_inventory_timestamp_invalid");
  const fraction = (match[7] || "").padEnd(6, "0");
  const time = Date.parse(value.slice(0, 19) + "." + fraction.slice(0, 3) + match[8]);
  if (!Number.isFinite(time)) fail("privacy_inventory_timestamp_invalid");
  return BigInt(time) * 1000n + BigInt(fraction.slice(3));
}

function normalizeRequest(request) {
  if (!isObject(request) || Object.keys(request).some(key => !["mode", "categories"].includes(key))) {
    fail("privacy_request_invalid");
  }
  if (request.mode === "integral" && !Object.hasOwn(request, "categories")) {
    return { mode: "integral", categories: [] };
  }
  if (request.mode !== "selective" || !Array.isArray(request.categories) ||
      request.categories.length === 0 || request.categories.length > SELECTIVE.length ||
      request.categories.some(category => !SELECTIVE.includes(category))) {
    fail("privacy_request_invalid");
  }
  // Repeated requests and reordered/duplicated categories yield the same plan.
  return { mode: "selective", categories: SELECTIVE.filter(category => request.categories.includes(category)) };
}

function validatePrincipal(verifiedSession, inventory) {
  const account = inventory?.account;
  if (!isObject(verifiedSession) || verifiedSession.valid !== true ||
      !isCanonicalEmail(verifiedSession.email) || !["user", "owner"].includes(verifiedSession.role) ||
      !isObject(account) || account.isActive !== true ||
      account.email !== verifiedSession.email || account.role !== verifiedSession.role) {
    fail("privacy_account_unverified");
  }
  return verifiedSession.email;
}

function ownedRows(inventory, key, ownerEmail) {
  // Explicit coverage is required so partial pagination or missing permissions
  // never silently become zero. A future adapter must verify completeness.
  const collection = inventory?.collections?.[key];
  if (!isObject(collection) || collection.complete !== true || !Array.isArray(collection.rows)) {
    fail("privacy_inventory_incomplete");
  }
  for (const row of collection.rows) {
    if (!isObject(row) || row.ownerEmail !== ownerEmail) fail("privacy_inventory_scope_invalid");
  }
  return collection.rows;
}

function sessionCounts(rows, asOf) {
  let terminated = 0, futureRevocation = 0;
  for (const row of rows) {
    const expires = timestamp(row.expiresAt);
    // SQL NULL means not revoked. Undefined is missing metadata, not NULL.
    const revoked = row.revokedAt === null ? null : timestamp(row.revokedAt);
    if (revoked !== null && revoked > asOf) futureRevocation++;
    if (expires <= asOf || (revoked !== null && revoked <= asOf)) terminated++;
  }
  return { total: rows.length, terminated, futureRevocation };
}

function connectionCounts(rows) {
  let chat = 0, events = 0, integrations = 0, clips = 0;
  for (const row of rows) {
    if (!KINDS.has(row.kind) || typeof row.label !== "string") {
      fail("privacy_inventory_connection_invalid");
    }
    // Current native MOD CENTER labels are not proof of data origin: a user may
    // choose the same label. These are REVIEW candidates, never delete targets.
    if (row.kind === "other" && /^MOD CENTER (?:STAGING )?CHAT .+$/s.test(row.label)) chat++;
    if (row.kind === "other" && /^MOD CENTER (?:STAGING )?EVENT .+$/s.test(row.label)) events++;
    if (row.kind !== "other" || /^MOD CENTER (?:STAGING )?KICK CONNECTION$/.test(row.label)) integrations++;
    if (row.kind === "clips") clips++;
  }
  return { total: rows.length, chat, events, integrations, clips };
}

function supportCounts(tickets, authorship) {
  let pending = 0, authoredElsewhere = 0;
  for (const row of tickets) {
    if (!TICKET_STATUS.has(row.status)) fail("privacy_inventory_support_invalid");
    if (["received", "in_review"].includes(row.status)) pending++;
  }
  for (const row of authorship) {
    if (!["own_ticket", "another_ticket"].includes(row.ticketScope)) fail("privacy_inventory_support_invalid");
    if (row.ticketScope === "another_ticket") authoredElsewhere++;
  }
  return { pending, authoredElsewhere };
}

function previewPrivacyDeletion({ verifiedSession, request, inventory, asOf } = {}) {
  const ownerEmail = validatePrincipal(verifiedSession, inventory);
  const normalized = normalizeRequest(request);
  const at = timestamp(asOf);
  const integral = normalized.mode === "integral";
  const required = new Set(["rooms", "roomAssets"]);
  if (integral) OWNED.forEach(key => required.add(key));
  if (normalized.categories.includes("terminated_sessions")) required.add("sessions");
  if (normalized.categories.some(category => category !== "terminated_sessions")) required.add("connections");
  const rows = {};
  for (const key of required) rows[key] = ownedRows(inventory, key, ownerEmail);

  const sessions = rows.sessions ? sessionCounts(rows.sessions, at) : null;
  const connections = rows.connections ? connectionCounts(rows.connections) : null;
  const impact = {
    studioProjects: rows.rooms.length,
    studioAssetObjects: rows.roomAssets.length,
    projectDisposition: integral ? "review_integral_scope" : "preserve_all",
  };
  // Always a preview; no candidate count is authorization to mutate anything.
  const blockers = ["execution_not_implemented", "specific_confirmation_required", "retention_policy_review_required"];
  const selective = [];
  for (const category of normalized.categories) {
    let candidates;
    if (category === "terminated_sessions") candidates = sessions.terminated;
    if (category === "legacy_chat_history") candidates = connections.chat;
    if (category === "moderation_event_history") candidates = connections.events;
    if (category === "external_integrations") candidates = connections.integrations;
    selective.push({ category, candidates, disposition: "review_only" });
  }
  if (sessions && sessions.futureRevocation > 0) blockers.push("future_revocation_review_required");
  if (normalized.categories.some(category => ["legacy_chat_history", "moderation_event_history"].includes(category))) {
    blockers.push("history_provenance_review_required");
  }
  if (normalized.categories.includes("external_integrations")) {
    blockers.push("integration_revocation_review_required", "clips_identity_review_required");
  }

  // Explicit full-account review, never cascade blindly. Ticket message counts
  // and authorship counts overlap: they are labels, not a summed deletion total.
  const fullAccount = integral ? (() => {
    const support = supportCounts(rows.supportTickets, rows.supportAuthorship);
    blockers.push(
      "export_opportunity_required", "fresh_identity_verification_required",
      "freeze_and_link_invalidation_required", "storage_ownership_and_orphan_review_required",
      "support_and_legal_review_required", "clips_identity_review_required",
      "native_handoff_scope_review_required", "external_provider_review_required",
      "backups_and_logs_review_required", "hosted_isolation_required",
    );
    if (verifiedSession.role === "owner") blockers.push("owner_role_continuity_review_required");
    if (support.pending > 0) blockers.push("pending_support_review_required");
    if (support.authoredElsewhere > 0) blockers.push("third_party_ticket_authorship_review_required");
    return {
      accountRecords: 1,
      sessionRows: sessions.total,
      endedSessionRows: sessions.terminated,
      connectionRows: connections.total,
      localClipsConnectionRows: connections.clips,
      supportTickets: rows.supportTickets.length,
      pendingSupportTickets: support.pending,
      ticketMessageRows: rows.ticketMessages.length,
      messagesAuthoredInAnotherTicket: support.authoredElsewhere,
      supportAssetObjects: rows.supportAttachments.length,
      supportDisposition: "preserve_until_review",
      clipsDisposition: "separate_identity_unverified",
      nativeHandoffsDisposition: "owner_scope_unverified",
      externalProvidersDisposition: "independent_review",
    };
  })() : null;

  if (!integral) blockers.push("authored_projects_preserved");
  return {
    version: 1,
    mode: normalized.mode,
    status: "preview_only",
    executionAvailable: false,
    impact,
    selective,
    ...(sessions ? { sessionClockAnomalies: sessions.futureRevocation } : {}),
    ...(fullAccount ? { fullAccount } : {}),
    blockers,
    reviewSequence: integral ? [
      "verify_identity_scope_and_retention_exceptions",
      "offer_export_and_obtain_specific_confirmation",
      "recheck_inventory_and_active_live_then_freeze_writes",
      "revoke_sessions_and_invalidate_output_links_handoffs_and_caches",
      "resolve_provider_grants_and_clips_identity_before_local_credentials",
      "verify_owned_storage_and_support_disposition",
      "resolve_account_and_project_records_without_blind_cascade",
      "verify_residual_data_and_preserve_minimal_receipt",
    ] : [
      "verify_identity_scope_and_retention_exceptions",
      "review_categories_and_obtain_specific_confirmation",
      "recheck_inventory_and_preserve_projects_and_active_sessions",
      "verify_category_outcome_and_preserve_minimal_receipt",
    ],
  };
}

module.exports = { previewPrivacyDeletion };
