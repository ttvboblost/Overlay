const express = require("express");
const http = require("http");
const path = require("path");
const WebSocket = require("ws");
const { WebSocketServer } = WebSocket;

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
const PORT = process.env.PORT || 10000;
const PUBLIC_DIR = path.join(__dirname, "public");
const SUPABASE_SYNC_URL = process.env.SUPABASE_SYNC_URL || "https://wxhmdvbsktdtdtzeweru.supabase.co/functions/v1/studio-sync";
const saveQueues = new Map();

app.disable("x-powered-by");
app.use(express.static(PUBLIC_DIR, { etag: true, maxAge: "1h" }));
app.get("/health", (_req, res) => res.json({ ok: true, service: "bob-lost-studio" }));
app.get(["/studio/:key", "/output/:key"], (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});
app.get("/", (_req, res) => res.redirect("/studio/boblost-demo"));

const defaultState = () => ({
  currentScene: "inicio",
  scenes: [
    { id: "inicio", name: "Início" },
    { id: "chat", name: "Chat" },
    { id: "gameplay", name: "Gameplay" },
    { id: "fim", name: "Encerramento" }
  ],
  cameraUrl: "",
  layers: [],
  updatedAt: Date.now()
});
const rooms = new Map();
const clients = new Map();

async function loadPersistentState(key) {
  const response = await fetch(SUPABASE_SYNC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "load", roomKey: key }),
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error("Supabase load failed: HTTP " + response.status);
  const data = await response.json();
  if (!data.state) throw new Error("Supabase returned no room state");
  return data.state;
}

function savePersistentState(key, state) {
  const previous = saveQueues.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(async () => {
    const response = await fetch(SUPABASE_SYNC_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save", roomKey: key, state }),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error("Supabase save failed: HTTP " + response.status);
  }).catch(error => console.error("Persistent save error:", error.message));
  saveQueues.set(key, next);
  return next;
}

function roomFor(key) {
  if (!rooms.has(key)) rooms.set(key, defaultState());
  return rooms.get(key);
}
function send(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}
function broadcast(key) {
  const state = roomFor(key);
  for (const client of clients.get(key) || []) send(client, { type: "state", state });
}

server.on("upgrade", (request, socket, head) => {
  const url = new URL(request.url, "http://localhost");
  const match = url.pathname.match(/^\/ws\/([a-zA-Z0-9_-]{4,80})$/);
  if (!match) return socket.destroy();
  const key = match[1];
  wss.handleUpgrade(request, socket, head, (ws) => {
    ws.roomKey = key;
    ws.clientType = url.searchParams.get("type") === "output" ? "output" : "studio";
    wss.emit("connection", ws);
  });
});

wss.on("connection", (ws) => {
  const key = ws.roomKey;
  if (!clients.has(key)) clients.set(key, new Set());
  clients.get(key).add(ws);
  send(ws, { type: "state", state: roomFor(key) });

  ws.on("message", (raw) => {
    let message;
    try { message = JSON.parse(raw.toString()); } catch { return; }
    if (ws.clientType !== "studio" || !message || message.type !== "update") return;
    const incoming = message.state;
    if (!incoming || !Array.isArray(incoming.scenes) || !Array.isArray(incoming.layers)) return;
    const state = roomFor(key);
    state.currentScene = String(incoming.currentScene || "inicio").slice(0, 40);
    state.scenes = incoming.scenes.slice(0, 20).map((scene, index) => ({
      id: String(scene.id || "scene-" + index).slice(0, 40),
      name: String(scene.name || "Cena").slice(0, 40)
    }));
    state.cameraUrl = typeof incoming.cameraUrl === "string" ? incoming.cameraUrl.slice(0, 2048) : "";
    state.layers = incoming.layers.slice(0, 80).map((layer, index) => ({
      id: String(layer.id || "layer-" + index).slice(0, 50),
      type: ["image", "iframe", "text"].includes(layer.type) ? layer.type : "image",
      sceneId: String(layer.sceneId || "inicio").slice(0, 40),
      src: typeof layer.src === "string" ? layer.src.slice(0, 2048) : "",
      text: typeof layer.text === "string" ? layer.text.slice(0, 500) : "",
      x: Math.max(0, Math.min(100, Number(layer.x) || 0)),
      y: Math.max(0, Math.min(100, Number(layer.y) || 0)),
      width: Math.max(5, Math.min(100, Number(layer.width) || 30)),
      height: Math.max(5, Math.min(100, Number(layer.height) || 20))
    }));
    state.updatedAt = Date.now();
    broadcast(key);
  });

  ws.on("close", () => {
    clients.get(key)?.delete(ws);
    if (clients.get(key)?.size === 0) clients.delete(key);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("Bob Lost Studio listening on " + PORT);
});
