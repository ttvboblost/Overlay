import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { toPublicState } from "./public-state.mjs";
import { projectGlobalCamera } from "./global-camera.mjs";
import { projectSceneLayerFields } from "../_shared/scene-layer-fields.mjs";
import { provisionGoogleAccount } from "./account-provisioning.mjs";
import { publicChatConfig } from "./public-chat-config.mjs";
import { buildPrivacyExport } from "./privacy-export.mjs";
import { resolveGoogleAudience, parseStagingSubjects } from "./google-audience.mjs";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-studio-session",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const BUCKET = "studio-assets";
const SUPPORT_BUCKET = "studio-support";
const MAX_FILE_SIZE = 50 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "audio/mpeg", "audio/wav", "audio/x-wav", "audio/ogg", "audio/mp4", "audio/x-m4a", "audio/aac", "audio/webm"]);

async function hashKey(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: cors });
}
function defaultState() {
  return { currentScene: null, scenes: [], deck: [], cameraUrl: "", layers: [], settings: { stinger: { type: "slide", duration: 4200, entryMs: 850, holdMs: 2500, exitMs: 850, cut: 50, volume: 0.7, imageUrl: "", audioUrl: "" }, countdown: { status: "idle", remainingSeconds: 300, endsAt: null, finishedAt: null } }, updatedAt: Date.now() };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  try {
    const body = await req.json();
    const action = body.action;
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) throw new Error("Supabase function environment is incomplete");
    const db = createClient(supabaseUrl, serviceRoleKey, { db: { schema: "public" }, auth: { persistSession: false, autoRefreshToken: false } });

    if (action === "create-session") {
      const idToken = typeof body.idToken === "string" ? body.idToken : "";
      if (!idToken || idToken.length > 10000) return json({ error: "invalid_google_token" }, 401);
      const stageRef = Deno.env.get("STUDIO_STAGING_PROJECT_REF");
      const expectedAudience = resolveGoogleAudience(supabaseUrl, stageRef, Deno.env.get("STUDIO_STAGING_GOOGLE_CLIENT_ID"));
      const stageSubjects = stageRef ? parseStagingSubjects(Deno.env.get("STUDIO_STAGING_GOOGLE_SUBJECTS")) : null;
      if (!expectedAudience || (stageRef && !stageSubjects)) return json({ error: "google_audience_not_configured" }, 503);
      const tokenInfoResponse = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken));
      if (!tokenInfoResponse.ok) return json({ error: "invalid_google_token" }, 401);
      const identity = await tokenInfoResponse.json();
      const email = String(identity.email || "").trim().toLowerCase();
      const googleSub = String(identity.sub || "");
      if (identity.aud !== expectedAudience || !["accounts.google.com", "https://accounts.google.com"].includes(String(identity.iss || "")) || identity.email_verified !== "true" || !email || !googleSub) return json({ error: "invalid_google_identity" }, 401);
      if (stageSubjects && !stageSubjects.has(googleSub)) return json({ error: "account_not_authorized" }, 403);
      const provisioned = await provisionGoogleAccount(db, email, googleSub);
      if (provisioned.error) return json({ error: provisioned.error }, 403);
      const account = provisioned.account;
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const sessionToken = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
      const tokenHash = await hashKey(sessionToken);
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const { error: sessionError } = await db.from("studio_sessions").insert({ token_hash: tokenHash, email, expires_at: expiresAt });
      if (sessionError) throw sessionError;
      return json({ sessionToken, expiresAt, email, role: account.role });
    }

    if (action === "get-public-chat-config") {
      const roomKey = typeof body.roomKey === "string" ? body.roomKey : "";
      if (roomKey.length < 4 || roomKey.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(roomKey)) return json({ error: "invalid_room_key" }, 400);
      const roomHash = await hashKey(roomKey);
      const { data: room, error: roomError } = await db.from("studio_rooms").select("owner_email").eq("room_key_hash", roomHash).maybeSingle();
      if (roomError) throw roomError;
      if (!room?.owner_email) return json({ error: "room_not_found" }, 404);
      const { data: ownerAccount, error: ownerError } = await db.from("studio_users").select("is_active").eq("email", room.owner_email).maybeSingle();
      if (ownerError) throw ownerError;
      if (ownerAccount?.is_active !== true) return json({ error: "room_not_found" }, 404);
      const { data: connections, error: connectionError } = await db.from("studio_connections")
        .select("kind,label,endpoint,public_value,notes").eq("owner_email", room.owner_email)
        .in("kind", ["twitch","youtube"]).not("label","like","% [STAGING]").order("updated_at", { ascending: false });
      if (connectionError) throw connectionError;
      return json(publicChatConfig(connections));

    }

    const sessionToken = typeof body.sessionToken === "string" ? body.sessionToken : "";
    let sessionEmail = "";
    let sessionRole = "";
    if (action !== "load" || sessionToken) {
      if (!sessionToken || sessionToken.length > 256) return json({ error: "authentication_required" }, 401);
      const tokenHash = await hashKey(sessionToken);
      const { data: session, error: sessionError } = await db.from("studio_sessions").select("email,expires_at,revoked_at").eq("token_hash", tokenHash).maybeSingle();
      if (sessionError) throw sessionError;
      if (!session || session.revoked_at || new Date(session.expires_at).getTime() <= Date.now()) return json({ error: "session_invalid" }, 401);
      const { data: account, error: accountError } = await db.from("studio_users").select("email,role,is_active").eq("email", session.email).maybeSingle();
      if (accountError) throw accountError;
      if (!account || account.is_active !== true) return json({ error: "account_not_authorized" }, 403);
      sessionEmail = account.email;
      sessionRole = account.role;
    }
    if (action === "validate-session") return json({ valid: true, email: sessionEmail, role: sessionRole });
    if (action === "privacy-export") {
      // Never accept an email, room key, or account selector from the request.
      const headers = { ...cors, "Cache-Control": "no-store, private" };
      if (Object.keys(body).some(key => !["action", "sessionToken"].includes(key))) {
        return new Response(JSON.stringify({ error: "invalid_export_request" }), { status: 400, headers });
      }
      const data = await buildPrivacyExport(db, sessionEmail);
      return new Response(JSON.stringify(data), { status: 200, headers });
    }
    if (action === "revoke-session") {
      const tokenHash = await hashKey(sessionToken);
      const { error } = await db.from("studio_sessions").update({ revoked_at: new Date().toISOString() }).eq("token_hash", tokenHash).is("revoked_at", null);
      if (error) throw error;
      return json({ ok: true });
    }

    if (action === "list-users") {
      if (sessionRole !== "owner") return json({ error: "owner_required" }, 403);
      const { data, error } = await db.from("studio_users").select("email,role,is_active,created_at").order("created_at", { ascending: true });
      if (error) throw error;
      return json({ users: data || [] });
    }
    if (action === "invite-user") {
      if (sessionRole !== "owner") return json({ error: "owner_required" }, 403);
      const email = String(body.email || "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return json({ error: "invalid_email" }, 400);
      const { error } = await db.from("studio_users").insert({ email, role: "user", is_active: true });
      if (error?.code === "23505") return json({ error: "user_already_exists" }, 409);
      if (error) throw error;
      return json({ ok: true, email });
    }
    if (action === "set-user-active") {
      if (sessionRole !== "owner") return json({ error: "owner_required" }, 403);
      const email = String(body.email || "").trim().toLowerCase();
      const isActive = body.isActive === true;
      if (!email || email === sessionEmail) return json({ error: "invalid_target" }, 400);
      const { data: target, error: targetError } = await db.from("studio_users").select("role").eq("email", email).maybeSingle();
      if (targetError) throw targetError;
      if (!target || target.role === "owner") return json({ error: "target_not_found_or_protected" }, 404);
      const { error } = await db.from("studio_users").update({ is_active: isActive, updated_at: new Date().toISOString() }).eq("email", email);
      if (error) throw error;
      if (!isActive) {
        const { error: revokeError } = await db.from("studio_sessions").update({ revoked_at: new Date().toISOString() }).eq("email", email).is("revoked_at", null);
        if (revokeError) throw revokeError;
      }
      return json({ ok: true, email, isActive });
    }
    if (action === "ensure-room") {
      const proposedRoomKey = typeof body.roomKey === "string" ? body.roomKey : "";
      const ciphertext = typeof body.ciphertext === "string" ? body.ciphertext : "";
      if (proposedRoomKey.length < 24 || proposedRoomKey.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(proposedRoomKey) || !ciphertext.startsWith("v1.") || ciphertext.length > 12000) {
        return json({ error: "invalid_room_key_storage" }, 400);
      }
      const proposedHash = await hashKey(proposedRoomKey);
      const { data: existing, error: existingError } = await db.from("studio_rooms")
        .select("room_key_hash,room_key_ciphertext")
        .eq("owner_email", sessionEmail)
        .maybeSingle();
      if (existingError) throw existingError;
      if (existing?.room_key_ciphertext) return json({ ciphertext: existing.room_key_ciphertext, created: false });
      if (existing) {
        const { data, error } = await db.from("studio_rooms")
          .update({ room_key_hash: proposedHash, room_key_ciphertext: ciphertext })
          .eq("owner_email", sessionEmail)
          .is("room_key_ciphertext", null)
          .select("room_key_ciphertext")
          .maybeSingle();
        if (error) throw error;
        if (data?.room_key_ciphertext) return json({ ciphertext: data.room_key_ciphertext, created: true });
        const { data: current, error: currentError } = await db.from("studio_rooms")
          .select("room_key_ciphertext").eq("owner_email", sessionEmail).maybeSingle();
        if (currentError) throw currentError;
        if (current?.room_key_ciphertext) return json({ ciphertext: current.room_key_ciphertext, created: false });
        return json({ error: "room_provisioning_conflict" }, 409);
      }
      const { error: insertError } = await db.from("studio_rooms").insert({
        room_key_hash: proposedHash, room_key_ciphertext: ciphertext,
        owner_email: sessionEmail, state: defaultState()
      });
      if (!insertError) return json({ ciphertext, created: true });
      if (insertError.code !== "23505") throw insertError;
      const { data: raced, error: racedError } = await db.from("studio_rooms")
        .select("room_key_ciphertext").eq("owner_email", sessionEmail).maybeSingle();
      if (racedError) throw racedError;
      if (raced?.room_key_ciphertext) return json({ ciphertext: raced.room_key_ciphertext, created: false });
      return json({ error: "room_provisioning_conflict" }, 409);
    }

    if (action === "get-my-room-key") {
      const { data, error } = await db.from("studio_rooms").select("room_key_ciphertext").eq("owner_email", sessionEmail).maybeSingle();
      if (error) throw error;
      return json({ hasRoom: Boolean(data), ciphertext: data?.room_key_ciphertext || "" });
    }
    if (action === "store-room-key") {
      const roomKey = typeof body.roomKey === "string" ? body.roomKey : "";
      const ciphertext = typeof body.ciphertext === "string" ? body.ciphertext : "";
      if (roomKey.length < 4 || roomKey.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(roomKey) || !ciphertext.startsWith("v1.") || ciphertext.length > 12000) return json({ error: "invalid_room_key_storage" }, 400);
      const roomHash = await hashKey(roomKey);
      const { data: room, error: roomError } = await db.from("studio_rooms").select("room_key_hash,room_key_ciphertext").eq("room_key_hash", roomHash).eq("owner_email", sessionEmail).maybeSingle();
      if (roomError) throw roomError;
      if (!room) return json({ error: "room_access_denied" }, 403);
      if (room.room_key_ciphertext) return json({ ok: true, stored: false });
      const { error } = await db.from("studio_rooms").update({ room_key_ciphertext: ciphertext }).eq("room_key_hash", roomHash).eq("owner_email", sessionEmail).is("room_key_ciphertext", null);
      if (error) throw error;
      return json({ ok: true, stored: true });
    }
    if (action === "get-room-status") {
      const { data, error } = await db.from("studio_rooms").select("id").eq("owner_email", sessionEmail).limit(1);
      if (error) throw error;
      return json({ hasRoom: Boolean(data?.length) });
    }
    if (action === "create-room") {
      const { data: existingRooms, error: existingError } = await db.from("studio_rooms").select("id").eq("owner_email", sessionEmail).limit(1);
      if (existingError) throw existingError;
      if (existingRooms?.length) return json({ error: "room_already_exists" }, 409);
      const bytes = crypto.getRandomValues(new Uint8Array(24));
      const roomKey = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
      const room_key_hash = await hashKey(roomKey);
      const { error } = await db.from("studio_rooms").insert({ room_key_hash, owner_email: sessionEmail, state: defaultState() });
      if (error) throw error;
      return json({ ok: true, roomKey });
    }

    if (action === "list-connections") {
      let query = db.from("studio_connections").select("id,kind,label,endpoint,public_value,secret_ciphertext,notes,created_at,updated_at").eq("owner_email", sessionEmail);
      // Fixed, non-user-supplied predicates; older callers keep their original contract.
      // Two OR groups combine with AND to retain all non-chat records, including
      // credentials and settings, without transferring archived chat payloads.
      if (body.excludeChatHistory === true) {
        query = query.or("kind.neq.other,label.not.like.MOD CENTER CHAT *")
          .or("kind.neq.other,label.not.like.MOD CENTER STAGING CHAT *");
      }
      const { data, error } = await query.order("updated_at", { ascending: false });
      if (error) throw error;
      return json({ connections: data || [] });
    }
    if (action === "change-platform-connection") {
      const { id, kind, label, accountId, revision, operation, secretCiphertext, notes } = body;
      const base = kind === "twitch" ? "Twitch" : kind === "youtube" ? "YouTube" : "";
      if (!base || (label !== base && label !== base + " [STAGING]") ||
          !id || typeof accountId !== "string" || !accountId ||
          typeof revision !== "string" || !Number.isFinite(Date.parse(revision))) {
        return json({ error: "invalid_connection" }, 400);
      }
      const updated_at = new Date(Math.max(Date.now(), Date.parse(revision) + 1)).toISOString();
      const table = db.from("studio_connections");
      const mutation = operation === "disconnect" ? table.delete()
        : operation === "refresh" && typeof secretCiphertext === "string" &&
          secretCiphertext.startsWith("v1.") && secretCiphertext.length <= 12000
          ? table.update({ secret_ciphertext: secretCiphertext, updated_at })
        : operation === "metadata" && typeof notes === "string" && notes.length <= 1000
          ? table.update({ notes, updated_at }) : null;
      if (!mutation) return json({ error: "invalid_operation" }, 400);
      // One conditional statement. A stale refresh must never recreate a deleted row.
      const { data, error } = await mutation.eq("owner_email", sessionEmail).eq("id", id)
        .eq("kind", kind).eq("label", label).eq("public_value", accountId)
        .eq("updated_at", revision).select("id").maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: "connection_changed" }, 409);
      return json({ ok: true, id: data.id });
    }
    if (action === "save-connection") {
      const kind = String(body.kind || "").trim().toLowerCase();
      const label = String(body.label || "").trim().slice(0, 100);
      const endpoint = String(body.endpoint || "").trim().slice(0, 2048);
      const publicValue = String(body.publicValue || "").slice(0, 2048);
      const notes = String(body.notes || "").trim().slice(0, 1000);
      const secretCiphertext = typeof body.secretCiphertext === "string" ? body.secretCiphertext : "";
      const id = String(body.id || "");
      if (!["twitch","youtube","obs","streamlabs","chat","clips","bot","other"].includes(kind) || !label) return json({ error: "invalid_connection" }, 400);
      if (endpoint && !/^(https?|wss?|rtmps?):\/\//i.test(endpoint)) return json({ error: "invalid_endpoint" }, 400);
      if (secretCiphertext && (!secretCiphertext.startsWith("v1.") || secretCiphertext.length > 12000)) return json({ error: "invalid_secret" }, 400);
      if (id) {
        const { data: existing, error: existingError } = await db.from("studio_connections").select("id").eq("id", id).eq("owner_email", sessionEmail).maybeSingle();
        if (existingError) throw existingError;
        if (!existing) {
          const { data: recovered, error: insertError } = await db.from("studio_connections").insert({ owner_email: sessionEmail, kind, label, endpoint, public_value: publicValue, secret_ciphertext: secretCiphertext || null, notes }).select("id").single();
          if (insertError) throw insertError;
          return json({ ok: true, id: recovered.id, recovered: true });
        }
        const update: { kind: string; label: string; endpoint: string; public_value: string; notes: string; updated_at: string; secret_ciphertext?: string | null } = { kind, label, endpoint, public_value: publicValue, notes, updated_at: new Date().toISOString() };
        if (secretCiphertext) update.secret_ciphertext = secretCiphertext;
        if (body.clearSecret === true) update.secret_ciphertext = null;
        const { error } = await db.from("studio_connections").update(update).eq("id", id).eq("owner_email", sessionEmail);
        if (error) throw error;
        return json({ ok: true, id });
      }
      const { data, error } = await db.from("studio_connections").insert({
        owner_email: sessionEmail, kind, label, endpoint, public_value: publicValue,
        secret_ciphertext: secretCiphertext || null, notes
      }).select("id").single();
      if (error) throw error;
      return json({ ok: true, id: data.id });
    }
    if (action === "get-connection") {
      const id = String(body.id || "");
      const { data, error } = await db.from("studio_connections").select("id,secret_ciphertext").eq("id", id).eq("owner_email", sessionEmail).maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: "connection_not_found" }, 404);
      return json({ connection: data });
    }
    if (action === "delete-connection") {
      const id = String(body.id || "");
      const { data, error } = await db.from("studio_connections").delete().eq("id", id).eq("owner_email", sessionEmail).select("id").maybeSingle();
      if (error) throw error;
      if (!data) return json({ ok: true, deleted: false });
      return json({ ok: true, deleted: true });
    }

    if (action === "upload-support-image") {
      const mime = typeof body.mime === "string" ? body.mime.toLowerCase() : "";
      const encoded = typeof body.data === "string" ? body.data : "";
      const extensions: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
      if (!extensions[mime] || !encoded || encoded.length > 4 * 1024 * 1024) return json({ error: "invalid_support_image" }, 400);
      const binary = atob(encoded);
      if (binary.length > 3 * 1024 * 1024) return json({ error: "invalid_support_image" }, 400);
      const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
      const prefix = await hashKey(sessionEmail);
      const path = prefix + "/" + crypto.randomUUID() + "." + extensions[mime];
      const { error } = await db.storage.from(SUPPORT_BUCKET).upload(path, bytes, { contentType: mime, upsert: false, cacheControl: "3600" });
      if (error) throw error;
      return json({ ok: true, path });
    }
    if (action === "create-ticket") {
      const subject = String(body.subject || "Relato de problema").trim().slice(0, 120);
      const description = String(body.description || "").trim();
      const steps = String(body.steps || "").trim().slice(0, 5000);
      const area = String(body.area || "Geral").trim().slice(0, 80);
      if (!description || description.length > 6000) return json({ error: "invalid_description" }, 400);
      // Privacy requests are text-only. The ticket description is the original
      // message, so this intake has one canonical write rather than two
      // independently fallible inserts. No schema or general support change.
      if (area === "Privacidade") {
        if (Array.isArray(body.attachmentPaths) && body.attachmentPaths.length) return json({ error: "privacy_text_only" }, 400);
        const providedId = typeof body.privacyRequestId === "string" ? body.privacyRequestId : "";
        if (providedId && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(providedId)) return json({ error: "invalid_privacy_request_id" }, 400);
        const id = providedId || crypto.randomUUID();
        const { data, error } = await db.from("studio_support_tickets").insert({
          id, user_email: sessionEmail, area, subject, description,
          route: "/privacy-center", steps: "", device: "", browser: "", app_version: "", attachment_paths: []
        }).select("id,status,created_at").single();
        if (!error) return json({ ok: true, ticket: data });
        // A retry after an uncertain network response is safe. Neither another
        // account's receipt nor changed content may be returned or overwritten.
        if (error.code === "23505") {
          const { data: existing, error: lookupError } = await db.from("studio_support_tickets")
            .select("id,status,created_at,area,subject,description,route")
            .eq("id", id).eq("user_email", sessionEmail).maybeSingle();
          if (lookupError) throw lookupError;
          if (!existing || existing.area !== area || existing.route !== "/privacy-center" || existing.subject !== subject || existing.description !== description)
            return json({ error: "privacy_request_conflict" }, 409);
          return json({ ok: true, ticket: { id: existing.id, status: existing.status, created_at: existing.created_at } });
        }
        throw error;
      }
      const rawAttachments = Array.isArray(body.attachmentPaths) ? body.attachmentPaths.slice(0, 3) : [];
      const prefix = await hashKey(sessionEmail) + "/";
      const attachmentPaths: string[] = rawAttachments.filter((path: unknown): path is string => typeof path === "string" && path.startsWith(prefix) && !path.includes(".."));
      if (attachmentPaths.length !== rawAttachments.length) return json({ error: "invalid_attachment" }, 400);
      const { data, error } = await db.from("studio_support_tickets").insert({
        user_email: sessionEmail, area, subject, description, steps,
        device: String(body.device || "").slice(0, 160),
        browser: String(body.browser || "").slice(0, 160),
        app_version: String(body.appVersion || "").slice(0, 80),
        route: String(body.route || "").slice(0, 300),
        attachment_paths: attachmentPaths
      }).select("id,status,created_at").single();
      if (error) throw error;
      const { error: messageError } = await db.from("studio_support_messages").insert({
        ticket_id: data.id, sender_email: sessionEmail, sender_role: sessionRole, body: description
      });
      if (messageError) throw messageError;
      return json({ ok: true, ticket: data });
    }
    if (action === "list-my-tickets" || action === "list-tickets") {
      if (action === "list-tickets" && sessionRole !== "owner") return json({ error: "owner_required" }, 403);
      let query = db.from("studio_support_tickets").select("id,user_email,area,subject,status,created_at,updated_at,last_message_at");
      if (action === "list-my-tickets") query = query.eq("user_email", sessionEmail);
      const { data, error } = await query.order("updated_at", { ascending: false }).limit(1000);
      if (error) throw error;
      return json({ tickets: data || [] });
    }
    if (action === "get-ticket") {
      const ticketId = String(body.ticketId || "");
      const { data: ticket, error: ticketError } = await db.from("studio_support_tickets").select("*").eq("id", ticketId).maybeSingle();
      if (ticketError) throw ticketError;
      if (!ticket || (sessionRole !== "owner" && ticket.user_email !== sessionEmail)) return json({ error: "ticket_not_found" }, 404);
      const { data: messages, error: messagesError } = await db.from("studio_support_messages").select("id,sender_email,sender_role,body,created_at").eq("ticket_id", ticketId).order("created_at", { ascending: true });
      if (messagesError) throw messagesError;
      const attachments: Array<{ path: string; url: string }> = [];
      for (const path of (ticket.attachment_paths || []).slice(0, 3)) {
        const { data: signed, error } = await db.storage.from(SUPPORT_BUCKET).createSignedUrl(path, 3600);
        if (!error && signed?.signedUrl) attachments.push({ path, url: signed.signedUrl });
      }
      const thread = messages || [];
      if (ticket.area === "Privacidade" && ticket.route === "/privacy-center") {
        thread.unshift({ id: "intake:" + ticket.id, sender_email: ticket.user_email, sender_role: "user", body: ticket.description, created_at: ticket.created_at });
      }
      return json({ ticket, messages: thread, attachments });
    }
    if (action === "reply-ticket") {
      const ticketId = String(body.ticketId || "");
      const messageBody = String(body.body || "").trim();
      if (!messageBody || messageBody.length > 4000) return json({ error: "invalid_message" }, 400);
      const { data: ticket, error: ticketError } = await db.from("studio_support_tickets").select("id,user_email,status").eq("id", ticketId).maybeSingle();
      if (ticketError) throw ticketError;
      if (!ticket || (sessionRole !== "owner" && ticket.user_email !== sessionEmail)) return json({ error: "ticket_not_found" }, 404);
      const { error } = await db.from("studio_support_messages").insert({ ticket_id: ticketId, sender_email: sessionEmail, sender_role: sessionRole, body: messageBody });
      if (error) throw error;
      const updatePatch: { updated_at: string; last_message_at: string; status?: string } = { updated_at: new Date().toISOString(), last_message_at: new Date().toISOString() };
      if (sessionRole !== "owner" && ["resolved", "closed"].includes(ticket.status)) updatePatch.status = "in_review";
      const { error: updateError } = await db.from("studio_support_tickets").update(updatePatch).eq("id", ticketId);
      if (updateError) throw updateError;
      return json({ ok: true });
    }
    if (action === "update-ticket-status") {
      if (sessionRole !== "owner") return json({ error: "owner_required" }, 403);
      const ticketId = String(body.ticketId || "");
      const status = String(body.status || "");
      if (!["received", "in_review", "resolved", "closed"].includes(status)) return json({ error: "invalid_status" }, 400);
      const { data, error } = await db.from("studio_support_tickets").update({ status, updated_at: new Date().toISOString() }).eq("id", ticketId).select("id").maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: "ticket_not_found" }, 404);
      return json({ ok: true, status });
    }

    const roomKey = typeof body.roomKey === "string" ? body.roomKey : "";
    if (roomKey.length < 4 || roomKey.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(roomKey)) return json({ error: "invalid_room_key" }, 400);
    const room_key_hash = await hashKey(roomKey);
    const assertRoomOwner = async () => {
      const { data: room, error } = await db.from("studio_rooms").select("owner_email").eq("room_key_hash", room_key_hash).maybeSingle();
      if (error) throw error;
      if (!room) return false;
      return String(room.owner_email || "").toLowerCase() === String(sessionEmail || "").toLowerCase();
    };
    if (action === "authorize-room") {
      if (!(await assertRoomOwner())) return json({ error: "room_access_denied" }, 403);
      return json({ authorized: true, email: sessionEmail });
    }
    if (action === "load") {
      const { data: room, error: roomError } = await db.from("studio_rooms").select("state,owner_email").eq("room_key_hash", room_key_hash).maybeSingle();
      if (roomError) throw roomError;
      if (!room) return json({ error: "room_not_found" }, 404);
      if (sessionToken && String(room.owner_email || "").toLowerCase() !== String(sessionEmail).toLowerCase()) return json({ error: "room_access_denied" }, 403);
      const state = room.state && typeof room.state === "object" ? room.state : defaultState();
      // Room keys are intentionally public for OBS/Streamlabs output URLs.
      // Return only the overlay projection; never serialize arbitrary stored fields.
      return json({ state: toPublicState(state) });
    }

    if (action === "save") {
      if (!(await assertRoomOwner())) return json({ error: "room_access_denied" }, 403);
      const state = body.state;
      if (!state || !Array.isArray(state.scenes) || !Array.isArray(state.layers)) return json({ error: "invalid_state" }, 400);
      const scenes = state.scenes.slice(0, 20).map((s: any, i: number) => ({ id: String(s?.id || "scene-" + i).slice(0, 64), name: String(s?.name || "Cena").trim().slice(0, 40) || "Cena", orientation: s?.orientation === "portrait" ? "portrait" : "landscape", defaultLayers: Array.isArray(s?.defaultLayers) ? s.defaultLayers.slice(0, 80) : undefined }));
      const sceneIds = new Set(scenes.map((scene: any) => scene.id));
      const requestedScene = String(state.currentScene || "");
      const currentScene = sceneIds.has(requestedScene) ? requestedScene : null;
      const screenScenes = new Set<string>();
      const layers = scenes.length ? state.layers.slice(0, 80).map((l: any, i: number) => {
        const sceneId = String(l?.sceneId || "");
        if (!sceneIds.has(sceneId)) return null;
        const type = ["image", "iframe", "text", "camera", "countdown", "screen"].includes(l?.type) ? l.type : "image";
        if (type === "screen") {
          if (screenScenes.has(sceneId)) return null;
          screenScenes.add(sceneId);
        }
        const rawSrc = typeof l?.src === "string" ? l.src : "";
        const imageData = type === "image" && rawSrc.length <= 700000 && /^data:image\/(?:webp|png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/.test(rawSrc);
        let src = "";
        if (type === "image" && imageData) src = rawSrc;
        else if (type === "image" || type === "iframe") {
          try { const parsed = new URL(rawSrc); if (parsed.protocol === "https:") src = rawSrc.slice(0, 700000); } catch {}
        }
        const text = typeof l?.text === "string" ? l.text.slice(0, 500) : "";
        if (!["text", "camera", "countdown", "screen"].includes(type) && !src) return null;
        if (type === "text" && !text.trim()) return null;
        const durationMinutes = type === "countdown" ? Math.max(1, Math.min(1440, Number(l?.durationMinutes) || 5)) : undefined;
        const timerStatus = type === "countdown" && ["idle", "running", "paused", "finished"].includes(l?.timerStatus) ? l.timerStatus : "idle";
        const remainingSeconds = type === "countdown" ? Math.max(0, Math.min(86400, Math.floor(Number(l?.remainingSeconds ?? (durationMinutes ?? 5) * 60) || 0))) : undefined;
        const endsAt = type === "countdown" && timerStatus === "running" && Number.isFinite(Number(l?.endsAt)) ? Math.max(0, Math.min(Date.now() + 86400000, Number(l.endsAt))) : null;
        const finishedAt = type === "countdown" && timerStatus === "finished" && Number.isFinite(Number(l?.finishedAt)) ? Math.max(0, Math.min(Date.now(), Number(l.finishedAt))) : null;
        return {
          id: String(l?.id || "layer-" + i).slice(0, 50), type, sceneId, src, text: type === "screen" ? "" : text,
          ...(type === "countdown" ? { durationMinutes, timerStatus, remainingSeconds, endsAt, finishedAt } : {}),
          name: String(l?.name || "Camada").slice(0, 100), color: /^#[0-9a-f]{6}$/i.test(l?.color || "") ? l.color : "#ffffff",
          fontSize: Math.max(8, Math.min(240, Number(l?.fontSize) || 56)),
          cameraDeviceId: type === "camera" ? String(l?.cameraDeviceId || "").slice(0, 256) : "",
          cameraStreamId: type === "camera" ? String(l?.cameraStreamId || "camera").slice(0, 64) : "",
          mirror: type === "camera" && l?.mirror === true, visible: type === "screen" || l?.visible !== false, locked: l?.locked === true,
          ...projectSceneLayerFields(l, type),
          x: Math.max(0, Math.min(100, Number(l?.x) || 0)), y: Math.max(0, Math.min(100, Number(l?.y) || 0)),
          width: Math.max(1, Math.min(100, Number(l?.width) || 30)), height: Math.max(1, Math.min(200, Number(l?.height) || 20))
        };
      }).filter(Boolean) : [];
      const deck = [...new Set((Array.isArray(state.deck) ? state.deck : []).map((id: any) => String(id)).filter((id: string) => sceneIds.has(id)))].slice(0, 20);
      const rawSettings = state.settings && typeof state.settings === "object" ? state.settings : {};
      const rawStinger = rawSettings.stinger && typeof rawSettings.stinger === "object" ? rawSettings.stinger : {};
      const rawCountdown = rawSettings.countdown && typeof rawSettings.countdown === "object" ? rawSettings.countdown : {};
      const safeHttps = (v: any) => { if (typeof v !== "string" || !v.trim()) return ""; try { const u = new URL(v); return u.protocol === "https:" ? v.slice(0, 2048) : ""; } catch { return ""; } };
      const entryMs = Math.max(250, Math.min(3000, Number(rawStinger.entryMs) || 850));
      const holdMs = Math.max(1000, Math.min(10000, Number(rawStinger.holdMs) || 2500));
      const exitMs = Math.max(250, Math.min(3000, Number(rawStinger.exitMs) || 850));
      const stinger = { type: ["slide", "wipe", "flash"].includes(rawStinger.type) ? rawStinger.type : "slide", duration: entryMs + holdMs + exitMs, entryMs, holdMs, exitMs, cut: Math.max(10, Math.min(90, Number(rawStinger.cut) || 50)), volume: Math.max(0, Math.min(1, Number(rawStinger.volume ?? 0.7))), imageUrl: safeHttps(rawStinger.imageUrl), audioUrl: safeHttps(rawStinger.audioUrl) };
      const countdownStatus = ["idle", "running", "paused", "finished"].includes(rawCountdown.status) ? rawCountdown.status : "idle";
      const countdown = { status: countdownStatus, remainingSeconds: Math.max(0, Math.min(86400, Math.floor(Number(rawCountdown.remainingSeconds ?? 300) || 0))), endsAt: countdownStatus === "running" && Number.isFinite(Number(rawCountdown.endsAt)) ? Math.max(0, Math.min(Date.now() + 86400000, Number(rawCountdown.endsAt))) : null, finishedAt: countdownStatus === "finished" && Number.isFinite(Number(rawCountdown.finishedAt)) ? Math.max(0, Math.min(Date.now(), Number(rawCountdown.finishedAt))) : null };
      const globalCamera = projectGlobalCamera(rawSettings.globalCamera);
      const safeState = { currentScene, scenes, deck, cameraUrl: safeHttps(state.cameraUrl), layers, settings: { stinger, countdown, ...(globalCamera ? { globalCamera } : {}) }, updatedAt: Date.now() };
      const { error } = await db.from("studio_rooms").upsert({ room_key_hash, state: safeState }, { onConflict: "room_key_hash" });
      if (error) throw error;
      return json({ ok: true, updatedAt: safeState.updatedAt });
    }

    if (["create-upload", "list-assets", "delete-asset"].includes(action)) {
      if (!(await assertRoomOwner())) return json({ error: "room_access_denied" }, 403);
    }

    if (action === "create-upload") {
      const name = typeof body.name === "string" ? body.name : "";
      const mime = typeof body.mime === "string" ? body.mime.toLowerCase() : "";
      const size = Number(body.size);
      if (!ALLOWED_TYPES.has(mime) || !Number.isFinite(size) || size <= 0 || size > MAX_FILE_SIZE) return json({ error: "invalid_file" }, 400);
      const ext = ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac", "audio/webm": "webm" } as Record<string, string>)[mime];
      const safeName = name.normalize("NFKD").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || (mime.startsWith("audio/") ? "audio" : "imagem");
      const { data: existingAssets, error: listError } = await db.storage.from(BUCKET).list(room_key_hash, { limit: 100, offset: 0 });
      if (listError) throw listError;
      if ((existingAssets || []).filter((item: any) => item.name && item.id).length >= 100) return json({ error: "asset_limit_reached" }, 429);
      const path = room_key_hash + "/" + crypto.randomUUID() + "-" + safeName + "." + ext;
      const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
      if (error) throw error;
      return json({ path, token: data.token, bucket: BUCKET, projectUrl: supabaseUrl });
    }

    if (action === "list-assets") {
      const { data, error } = await db.storage.from(BUCKET).list(room_key_hash, { limit: 100, offset: 0, sortBy: { column: "created_at", order: "desc" } });
      if (error) throw error;
      const assets = (data || []).filter((item: any) => item.name && item.id).map((item: any) => {
        const path = room_key_hash + "/" + item.name;
        return { name: item.name, path, size: item.metadata?.size || null, mime: item.metadata?.mimetype || null, url: supabaseUrl + "/storage/v1/object/public/" + BUCKET + "/" + path };
      });
      return json({ assets });
    }

    if (action === "delete-asset") {
      const path = typeof body.path === "string" ? body.path : "";
      if (!path.startsWith(room_key_hash + "/") || path.includes("..")) return json({ error: "invalid_asset_path" }, 400);
      const { error } = await db.storage.from(BUCKET).remove([path]);
      if (error) throw error;
      return json({ ok: true });
    }

    return json({ error: "invalid_action" }, 400);
  } catch (error) {
    console.error("studio-sync error");
    return json({ error: "internal_error" }, 500);
  }
});
