/* Remote encoder controls and opt-in recording thumbnails. No local capture or stream keys. */
(() => {
  "use strict";
  if (!document.querySelector('meta[name="bls-studio-native-live"][content="1"]')) return;
  const root = document.getElementById("liveRemoteControls");
  const deck = document.getElementById("deckLiveControls");
  if (!root || !deck || window.BobLiveRemote) return;
  let snapshot = null, busy = false, disposed = false, timer = null, requests = new Set();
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
  const recording = document.createElement("div");
  recording.setAttribute("aria-label","Gravação no outro celular");
  recording.hidden = true;
  const recordingStatus = document.createElement("p");
  recordingStatus.setAttribute("role","status");
  const showRecording = document.createElement("button");
  const stopRecording = document.createElement("button");
  showRecording.type = stopRecording.type = "button";
  stopRecording.textContent = "Parar gravação";
  const recordingImage = document.createElement("img");
  recordingImage.alt = "Prévia da gravação no outro celular";
  recordingImage.style.cssText = "display:block;width:100%;max-width:240px;height:auto;object-fit:contain;margin-block:4px";
  recordingImage.style.display = "none";
  recording.append(recordingStatus, recordingImage, showRecording, stopRecording);
  deck.append(recording);
  let rec = null, recBusy = false, viewing = false, recRequest = null, recExpectedUntil = 0;
  const deckOpen = () => deck.closest("#chatDeckView")?.classList.contains("active") && document.visibilityState !== "hidden";
  function renderRecording() {
    const active = rec?.state === "recording";
    const stopping = rec?.state === "stopping";
    const frame = viewing && deckOpen() && active && typeof rec.frame === "string" && /^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(rec.frame) ? rec.frame : "";
    recording.hidden = !deckOpen() || !rec || !["recording","stopping","saved","failed","unconfirmed"].includes(rec.state);
    if (recording.hidden || !frame) { recordingImage.removeAttribute("src"); recordingImage.style.display = "none"; }
    else { recordingImage.src = "data:image/jpeg;base64," + frame; recordingImage.style.display = "block"; }
    recordingStatus.textContent = active ? (viewing && !frame ? "● Gravando · aguardando imagem" : "● Gravando no outro celular")
      : stopping ? "Comando enviado · aguardando salvar no outro celular"
      : rec?.state === "saved" ? "Gravação salva no outro celular."
      : rec?.state === "failed" ? "O outro celular não conseguiu salvar a gravação."
      : rec?.state === "unconfirmed" ? "Sem confirmação. Confira a gravação na galeria do celular que gravou." : "";
    showRecording.hidden = !active;
    showRecording.textContent = viewing ? "Fechar prévia" : "Ver prévia da gravação";
    showRecording.setAttribute("aria-pressed", String(viewing));
    stopRecording.hidden = !active && !stopping;
    stopRecording.disabled = !active || recBusy;
  }
  async function refreshRecording() {
    if (disposed || !deckOpen()) {
      viewing = false; recRequest?.abort(); rec = null; renderRecording(); return;
    }
    if (recBusy) return;
    recBusy = true;
    const ctrl = new AbortController();
    recRequest = ctrl;
    try {
      rec = await api("recording/status" + (viewing ? "?preview=1" : ""), {}, ctrl);
      if (["recording","stopping"].includes(rec?.state)) recExpectedUntil = Date.now()+30_000;
      if (["saved","failed"].includes(rec?.state)) recExpectedUntil = 0;
    } catch { rec = null; }
    finally {
      if ((!rec || rec.state==="unknown") && Date.now()<recExpectedUntil) rec={state:"unconfirmed"};
      if (rec?.state !== "recording") viewing = false;
      recBusy = false; recRequest = null; if (!disposed) renderRecording();
    }
  }
  showRecording.onclick = () => {
    viewing = !viewing;
    if (!viewing && rec) delete rec.frame;
    renderRecording(); refreshRecording();
  };
  stopRecording.onclick = async () => {
    if (!deckOpen() || recBusy || rec?.state !== "recording" ||
        !window.confirm("Parar e salvar a gravação no outro celular?")) return;
    recBusy = true;
    renderRecording();
    try {
      await api("recording/stop", {method:"POST", body:JSON.stringify({id:rec.id})});
      viewing = false; rec = {state:"stopping"};
    } catch { rec = {state:"unconfirmed"}; }
    finally { recBusy = false; if (!disposed) renderRecording(); }
  };
  async function api(path, options = {}, ctrl = new AbortController()) {
    requests.add(ctrl);
    const timeout = setTimeout(() => ctrl.abort(), 8000);
    try {
      const response = await fetch("/api/live/" + path, { credentials: "same-origin", cache: "no-store", signal: ctrl.signal,
        ...options, headers: { "Content-Type": "application/json" } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Controle indisponível");
      return data;
    } finally { clearTimeout(timeout); requests.delete(ctrl); }
  }
  function renderMeter(peak) {
    window.dispatchEvent(new CustomEvent("bls-deck-transmitter-peak",{detail:deckOpen() && Number.isInteger(peak) ? peak : null}));
  }
  function render(message) {
    renderMeter(snapshot?.live ? snapshot.audioPeak : null);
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
  function wake() { if (!disposed) { if (!deckOpen()) renderMeter(null); refresh(); refreshRecording(); } }
  window.addEventListener("bls-live-panel-changed",wake);
  function suspend() { clearInterval(timer); timer = null; viewing = false; rec = null; requests.forEach(ctrl => ctrl.abort()); renderMeter(null); renderRecording(); }
  function resume() { if (disposed) return; if (!timer) timer = setInterval(wake, 2000); wake(); }
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("pagehide", suspend);
  window.addEventListener("pageshow", resume);
  window.BobLiveRemote = { destroy() { disposed = true; suspend(); document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("pagehide", suspend); window.removeEventListener("pageshow", resume); window.removeEventListener("bls-live-panel-changed",wake); } };
  resume();
})();
