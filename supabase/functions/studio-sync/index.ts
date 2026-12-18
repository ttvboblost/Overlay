import { toPublicState } from "./public-state.mjs";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { toPublicState } from "./public-state.mjs";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-studio-session",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const BUCKET = "studio-assets";
const SUPPORT_BUCKET = "studio-support";
const MAX_FILE_SIZE = 10 * 1024 * 1024;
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
    if (action !== "load") return json({ error: "legacy_endpoint_read_only" }, 403);
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) throw new Error("Supabase function environment is incomplete");
    const db = createClient(supabaseUrl, serviceRoleKey, { db: { schema: "public" }, auth: { persistSession: false, autoRefreshToken: false } });

    if (action === "create-session") {
      const idToken = typeof body.idToken === "string" ? body.idToken : "";
      if (!idToken || idToken.length > 10000) return json({ error: "invalid_google_token" }, 401);
      const tokenInfoResponse = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken));
      if (!tokenInfoResponse.ok) return json({ error: "invalid_google_token" }, 401);
      const identity = await tokenInfoResponse.json();
      const expectedAudience = "882640420064-2fv3pckeivviq3abs1rh28ts6pu4ios2.apps.googleusercontent.com";
      const email = String(identity.email || "").toLowerCase();
      const googleSub = String(identity.sub || "");
      if (identity.aud !== expectedAudience || !["accounts.google.com", "https://accounts.google.com"].includes(String(identity.iss || "")) || identity.email_verified !== "true" || !email || !googleSub) return json({ error: "invalid_google_identity" }, 401);
      const { data: account, error: accountError } = await db.from("studio_users").select("email,google_sub,role,is_active").eq("email", email).maybeSingle();
      if (accountError) throw accountError;
      if (!account || account.is_active !== true) return json({ error: "account_not_authorized" }, 403);
      if (account.google_sub && account.google_sub !== googleSub) return json({ error: "google_account_mismatch" }, 403);
      if (!account.google_sub) {
        const { error: bindError } = await db.from("studio_users").update({ google_sub: googleSub }).eq("email", email).is("google_sub", null);
        if (bindError) throw bindError;
        const { data: confirmed, error: confirmError } = await db.from("studio_users").select("google_sub,is_active").eq("email", email).maybeSingle();
        if (confirmError) throw confirmError;
        if (!confirmed || confirmed.is_active !== true || confirmed.google_sub !== googleSub) return json({ error: "google_account_mismatch" }, 403);
      }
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
      const { data: connections, error: connectionError } = await db.from("studio_connections").select("kind,endpoint,public_value").eq("owner_email", room.owner_email).in("kind", ["twitch","youtube"]).order("updated_at", { ascending: false });
      if (connectionError) throw connectionError;
      const twitch = (connections || []).find((item: any) => item.kind === "twitch");
      const youtube = (connections || []).find((item: any) => item.kind === "youtube");
      const channelFrom = (item: any, kind: string) => {
        const direct = String(item?.public_value || "").trim().replace(/^@/, "");
        if (direct) return direct;
        try {
          const parts = new URL(String(item?.endpoint || "")).pathname.split("/").filter(Boolean);
          if (kind === "youtube") return parts.find((part: string) => part.startsWith("@"))?.replace(/^@/, "") || "";
          return parts[parts.length - 1]?.replace(/^@/, "") || "";
        } catch { return ""; }
      };
      let twitchChannel = channelFrom(twitch, "twitch").toLowerCase();
      let youtubeHandle = channelFrom(youtube, "youtube");
      let youtubeVideoId = "";
      try {
        const endpoint = new URL(String(youtube?.endpoint || ""));
        youtubeVideoId = endpoint.searchParams.get("v") || (endpoint.hostname === "youtu.be" ? endpoint.pathname.slice(1) : "");
        if (!youtubeVideoId) {
          const parts = endpoint.pathname.split("/").filter(Boolean);
          if (parts[0] === "live" && parts[1]) youtubeVideoId = parts[1];
        }
      } catch {}
      if (!youtubeVideoId && /^[A-Za-z0-9_-]{11}$/.test(youtubeHandle)) { youtubeVideoId = youtubeHandle; youtubeHandle = ""; }
      const { data: ownerAccount, error: ownerError } = await db.from("studio_users").select("role").eq("email", room.owner_email).maybeSingle();
      if (ownerError) throw ownerError;
      if (ownerAccount?.role === "owner") {
        if (!twitch) twitchChannel = "ttv_boblost_";
        if (!youtube) {
          youtubeHandle = "ttv_boblost";
          youtubeVideoId = "2MQJyQAgG3k";
        }
      }
      if (!/^[a-z0-9_]{1,30}$/.test(twitchChannel)) twitchChannel = "";
      if (!/^[A-Za-z0-9._-]{1,100}$/.test(youtubeHandle)) youtubeHandle = "";
      if (!/^[A-Za-z0-9_-]{11}$/.test(youtubeVideoId)) youtubeVideoId = "";
      return json({ twitchChannel, youtubeHandle, youtubeVideoId });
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
      const { data, error } = await db.from("studio_connections").select("id,kind,label,endpoint,public_value,secret_ciphertext,notes,created_at,updated_at").eq("owner_email", sessionEmail).order("updated_at", { ascending: false });
      if (error) throw error;
      return json({ connections: data || [] });
    }
    if (action === "save-connection") {
      const kind = String(body.kind || "");
      const label = String(body.label || "").trim().slice(0, 100);
      const endpoint = String(body.endpoint || "").trim().slice(0, 2048);
      const publicValue = String(body.publicValue || "").slice(0, 2048);
      const notes = String(body.notes || "").trim().slice(0, 1000);
      const secretCiphertext = typeof body.secretCiphertext === "string" ? body.secretCiphertext : "";
      const id = String(body.id || "");
      if (!["twitch","youtube","obs","streamlabs","chat","clips","mod-center","bot","other"].includes(kind) || !label) return json({ error: "invalid_connection" }, 400);
      if (endpoint && !/^(https?|wss?|rtmps?):\/\//i.test(endpoint)) return json({ error: "invalid_endpoint" }, 400);
      if (secretCiphertext && (!secretCiphertext.startsWith("v1.") || secretCiphertext.length > 12000)) return json({ error: "invalid_secret" }, 400);
      if (id) {
        const { data: existing, error: existingError } = await db.from("studio_connections").select("id").eq("id", id).eq("owner_email", sessionEmail).maybeSingle();
        if (existingError) throw existingError;
        if (!existing) return json({ error: "connection_not_found" }, 404);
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
      if (!data) return json({ error: "connection_not_found" }, 404);
      return json({ ok: true });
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
      return json({ ticket, messages: messages || [], attachments });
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
      const { data, error } = await db.from("studio_rooms").select("state").eq("room_key_hash", room_key_hash).maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: "room_not_found" }, 404);
      return json({ state: toPublicState(data.state) });
    }
    return json({ error: "legacy_endpoint_read_only" }, 403);
  } catch (error) {
    console.error("studio-sync error", error);
    return json({ error: "internal_error" }, 500);
  }
});