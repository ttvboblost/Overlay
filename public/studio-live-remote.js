/* Remote encoder controls. No media capture, stream keys or optimistic stop state. */
(() => {
  "use strict";
  if (!document.querySelector('meta[name="bls-studio-native-live"][content="1"]')) return;
  const root = document.getElementById("liveRemoteControls");
  const deck = document.getElementById("deckLiveControls");
  if (!root || !deck || window.BobLiveRemote) return;
  let snapshot = null, busy = false, disposed = false, timer = null, request = null;
  const visible = () => !root.closest(".dashboard-page")?.classList.contains("hidden") || deck.closest("#chatDeckView")?.classList.contains("active");
  const panels = [root, deck].map(host => {
    const status = document.createElement("p"); status.setAttribute("role", "status");
    const mute = document.createElement("button"); mute.type = "button"; mute.textContent = "Mutar mic do transmissor";
    const stop = document.createElement("button"); stop.type = "button"; stop.textContent = "Encerrar live";
    mute.disabled = stop.disabled = true;
    mute.onclick = () => send("mute", !snapshot?.muted);
    stop.onclick = () => { if (window.confirm("Encerrar a transmissão no celular transmissor? O jogo continuará aberto.")) send("stop"); };
    host.append(status, mute, stop);
    return { status, mute, stop };
  });
  async function api(path, options = {}) {
    const ctrl = new AbortController(); request = ctrl;
    const timeout = setTimeout(() => ctrl.abort(), 8000);
    try {
      const response = await fetch("/api/live/" + path, { credentials: "same-origin", cache: "no-store", signal: ctrl.signal,
        ...options, headers: { "Content-Type": "application/json" } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Controle indisponível");
      return data;
    } finally { clearTimeout(timeout); if (request === ctrl) request = null; }
  }
  function render(message) {
    const pending = snapshot?.command?.status === "pending";
    const available = snapshot?.live === true && !pending && !busy;
    for (const panel of panels) {
      panel.status.textContent = message || (pending ? "Comando enviado — aguardando o transmissor" :
        snapshot?.state === "stopped" ? "Transmissão encerrada pelo aparelho" :
        snapshot?.live === true ? "Transmissor: " + ({live:"ao vivo",starting:"conectando",reconnecting:"reconectando",adjusting:"ajustando"}[snapshot.state] || snapshot.state) :
        "Sem confirmação do transmissor. Confira o aparelho antes de iniciar outra live.");
      if (!message && snapshot?.command?.status === "expired") panel.status.textContent += " · Comando expirou sem confirmação.";
      panel.mute.disabled = !available;
      panel.stop.disabled = !available;
      panel.mute.textContent = snapshot?.muted ? "Desmutar mic do transmissor" : "Mutar mic do transmissor";
    }
  }
  async function refresh() {
    if (disposed || busy || !visible() || document.visibilityState === "hidden") return;
    busy = true;
    try { snapshot = await api("status"); }
    catch { snapshot = null; }
    finally { busy = false; if (!disposed) render(); }
  }
  async function send(kind, muted) {
    if (disposed || busy || snapshot?.live !== true || snapshot?.command?.status === "pending") return;
    busy = true; render("Enviando comando…");
    const body = { sessionId: snapshot.sessionId, id: crypto.randomUUID(), kind };
    if (kind === "mute") body.muted = muted;
    try { const data = await api("command", { method:"POST", body:JSON.stringify(body) }); snapshot.command = data.command; }
    catch { snapshot = null; }
    finally { busy = false; if (!disposed) render(); }
  }
  function wake() { if (!disposed) refresh(); }
  window.addEventListener("bls-live-panel-changed",wake);
  function suspend() { clearInterval(timer); timer = null; request?.abort(); }
  function resume() { if (disposed) return; if (!timer) timer = setInterval(refresh, 2000); refresh(); }
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("pagehide", suspend);
  window.addEventListener("pageshow", resume);
  window.BobLiveRemote = { destroy() { disposed = true; suspend(); document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("pagehide", suspend); window.removeEventListener("pageshow", resume); window.removeEventListener("bls-live-panel-changed",wake); } };
  resume();
})();
