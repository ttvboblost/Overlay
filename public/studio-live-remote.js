/* Remote encoder controls and opt-in recording thumbnails. No local capture or stream keys. */
(() => {
  "use strict";
  if (!document.querySelector('meta[name="bls-studio-native-live"][content="1"]')) return;
  const root = document.getElementById("liveRemoteControls");
  const deck = document.getElementById("deckLiveControls");
  if (!root || !deck || window.BobLiveRemote) return;
  let snapshot = null, busy = false, disposed = false, timer = null, requests = new Set();
  const visible = () => !root.closest(".dashboard-page")?.classList.contains("hidden") || deck.closest("#chatDeckView")?.classList.contains("active");
  const grid = document.documentElement?.dataset.studioSkin === "carbon" ? document.getElementById("chatDeckButtons") : null;
  function deckKey(button, icon, shortLabel, fullLabel = button.textContent) {
    button.classList.add("chatdeck-key");
    button.dataset.sceneIcon = icon;
    button.textContent = shortLabel;
    button.setAttribute("aria-label", fullLabel);
    button.title = fullLabel;
    return button;
  }
  const panels = [root, deck].map(host => {
    const status = document.createElement("p"); status.setAttribute("role", "status");
    const mute = document.createElement("button"); mute.type = "button"; mute.textContent = "Mutar mic do transmissor";
    const stop = document.createElement("button"); stop.type = "button"; stop.textContent = "Encerrar live";
    const music = document.createElement("button"); music.type = "button";
    music.textContent = "Sem Música (Manter Call)";
    music.hidden = music.disabled = true;
    const audioBuses = document.createElement("p");
    audioBuses.setAttribute("role", "status");
    audioBuses.hidden = true;
    music.onclick = () => send("music-cut");
    mute.disabled = stop.disabled = true;
    mute.onclick = () => send("mute", !snapshot?.muted);
    stop.onclick = () => { if (window.confirm("Encerrar a transmissão no celular transmissor? O jogo continuará aberto.")) send("stop"); };
    const placedInGrid = host === deck && Boolean(grid);
    if (placedInGrid) {
      host.append(status, audioBuses);
      grid.append(deckKey(mute,"mute","Mutar live"), deckKey(stop,"end","Encerrar live"), deckKey(music,"music","Sem música"));
    } else host.append(status, mute, stop, music, audioBuses);
    return { status, mute, stop, music, audioBuses, placedInGrid };
  });
  const liveRecordingKey = grid ? deckKey(document.createElement("button"),"record","REC","Gravar") : null;
  const liveRecordingStatus = liveRecordingKey ? document.createElement("p") : null;
  if (liveRecordingKey) {
    liveRecordingKey.type = "button";
    liveRecordingKey.id = "deckLiveRecord";
    liveRecordingKey.disabled = liveRecordingStatus.hidden = true;
    liveRecordingKey.title = "REC disponível durante a live no Bob Lost Studio";
    liveRecordingStatus.setAttribute("role", "status");
    liveRecordingKey.onclick = () => {
      const state = snapshot?.liveRecordingState;
      if (["starting","recording"].includes(state)) void send("record-stop");
      else if (["idle","saved","failed"].includes(state)) void send("record-start");
    };
    const localMic = document.getElementById("micStart");
    if (localMic?.parentNode === grid) localMic.after(liveRecordingKey);
    else grid.append(liveRecordingKey);
    deck.append(liveRecordingStatus);
  }
  const recording = document.createElement("div");
  recording.setAttribute("aria-label","Gravação no outro celular");
  recording.hidden = true;
  const recordingStatus = document.createElement("p");
  recordingStatus.setAttribute("role","status");
  const stopRecording = document.createElement("button");
  stopRecording.type = "button";
  stopRecording.textContent = "Parar gravação";
  if (grid) {
    recording.append(recordingStatus);
    stopRecording.hidden = true;
    grid.append(deckKey(stopRecording,"end","Parar gravação"));
  } else recording.append(recordingStatus, stopRecording);
  deck.append(recording);
  let rec = null, recBusy = false, viewing = false, recRequest = null, recExpectedUntil = 0, previewRevision = 0;
  const deckOpen = () => deck.closest("#chatDeckView")?.classList.contains("active") && document.visibilityState !== "hidden";
  function renderRecording() {
    const active = rec?.state === "recording";
    const stopping = rec?.state === "stopping";
    const frame = viewing && deckOpen() && active && typeof rec.frame === "string" && /^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(rec.frame) ? rec.frame : "";
    recording.hidden = !deckOpen() || !rec || !["recording","stopping","saved","failed","unconfirmed"].includes(rec.state);
    window.dispatchEvent(new CustomEvent("bls-deck-recording-preview-status", {
      detail: viewing && deckOpen() && rec ? { state: rec.state, ...(frame ? { frame } : {}) } : null
    }));
    recordingStatus.textContent = active ? (viewing && !frame ? "● Gravando · aguardando imagem" : "● Gravando no outro celular")
      : stopping ? "Comando enviado · aguardando salvar no outro celular"
      : rec?.state === "saved" ? "Gravação salva no outro celular."
      : rec?.state === "failed" ? "O outro celular não conseguiu salvar a gravação."
      : rec?.state === "unconfirmed" ? "Sem confirmação. Confira a gravação na galeria do celular que gravou." : "";
    stopRecording.hidden = recording.hidden || (!active && !stopping);
    stopRecording.disabled = !active || recBusy;
  }
  async function refreshRecording() {
    if (disposed || !deckOpen()) {
      if (recRequest) { previewRevision++; recRequest.abort(); }
      rec = null; renderRecording(); return;
    }
    if (recBusy) return;
    recBusy = true;
    const ctrl = new AbortController();
    recRequest = ctrl;
    const revision = previewRevision;
    try {
      const next = await api("recording/status" + (viewing ? "?preview=1" : ""), {}, ctrl);
      if (disposed || !deckOpen() || revision !== previewRevision) return;
      rec = next;
      if (!viewing && rec) delete rec.frame;
      if (["recording","stopping"].includes(rec?.state)) recExpectedUntil = Date.now()+30_000;
      if (["saved","failed"].includes(rec?.state)) recExpectedUntil = 0;
    } catch { if (revision === previewRevision) rec = null; }
    finally {
      if ((!rec || rec.state==="unknown") && Date.now()<recExpectedUntil && deckOpen()) rec={state:"unconfirmed"};
      recBusy = false; recRequest = null;
      if (!disposed) {
        renderRecording();
        if (revision !== previewRevision && deckOpen()) void refreshRecording();
      }
    }
  }
  function selectRecordingPreview(event) {
    const next = event.detail === true;
    if (next === viewing) return;
    viewing = next;
    previewRevision++;
    recRequest?.abort();
    if (rec) delete rec.frame;
    renderRecording();
    void refreshRecording();
  }
  window.addEventListener("bls-deck-recording-preview-choice", selectRecordingPreview);
  stopRecording.onclick = async () => {
    if (!deckOpen() || recBusy || rec?.state !== "recording" ||
        !window.confirm("Parar e salvar a gravação no outro celular?")) return;
    recBusy = true;
    const id = rec.id;
    renderRecording();
    try {
      await api("recording/stop", {method:"POST", body:JSON.stringify({id})});
      // Acknowledging the stop request is not confirmation that the file was saved.
      if (!disposed && deckOpen()) rec = {state:"stopping"};
    } catch { if (!disposed && deckOpen()) rec = {state:"unconfirmed"}; }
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
  const recordingFacecam=window.BobLiveFacecam &&
    document.querySelector('meta[name="bls-studio-recording-facecam"][content="1"]')
    ? window.BobLiveFacecam.mount({host:deck,placeControls:grid ? (start,stop)=>{
      deckKey(start,"camera","Compartilhar cam");
      deckKey(stop,"camera","Parar câmera");
      grid.append(start,stop);
    } : undefined,api:(path,options={})=>{
      const {signal,...init}=options;
      if(!path.startsWith("/api/live/recording/facecam/publisher"))throw new Error("facecam_endpoint_invalid");
      const ctrl=new AbortController();
      if(signal?.aborted)ctrl.abort();
      const abort=()=>ctrl.abort();
      signal?.addEventListener("abort",abort,{once:true});
      return api(path.slice("/api/live/".length),init,ctrl).finally(()=>signal?.removeEventListener("abort",abort));
    }}) : null;
  function renderMeter(peak) {
    window.dispatchEvent(new CustomEvent("bls-deck-transmitter-peak",{detail:deckOpen() && Number.isInteger(peak) ? peak : null}));
  }
  function render(message) {
    renderMeter(snapshot?.live ? snapshot.audioPeak : null);
    const pending = snapshot?.command?.status === "pending";
    const available = snapshot?.live === true && !pending && !busy;
    if (liveRecordingKey) {
      const recordState = snapshot?.live === true ? snapshot.liveRecordingState : null;
      const recordCommand = ["record-start","record-stop"].includes(snapshot?.command?.kind);
      const capturing = ["starting","recording"].includes(recordState);
      const text = {
        starting:"Preparando gravação…", recording:"Gravando no transmissor · live ativa",
        saving:"Salvando a gravação…", saved:"Gravação salva na galeria do transmissor.",
        failed:"Não foi possível salvar a gravação. Confira o espaço no transmissor."
      }[recordState] || "";
      const canStart = ["idle","saved","failed"].includes(recordState) && snapshot?.state === "live";
      liveRecordingKey.disabled = !available || !(capturing || canStart);
      liveRecordingKey.textContent = capturing ? "Parar REC" : "REC";
      liveRecordingKey.title = capturing ? "Parar apenas a gravação, sem encerrar a live" : canStart ?
        "Gravar no transmissor sem encerrar a live" : "REC disponível durante a live no Bob Lost Studio";
      liveRecordingKey.setAttribute("aria-label", capturing ? "Parar gravação" : "Gravar");
      liveRecordingKey.setAttribute("aria-pressed", String(capturing));
      const rejected = recordCommand && ["rejected","expired"].includes(snapshot.command.status);
      liveRecordingStatus.textContent = rejected ? "Gravação não confirmada. Confira o espaço e o estado no transmissor." : text;
      liveRecordingStatus.hidden = !liveRecordingStatus.textContent;
    }
    for (const panel of panels) {
      panel.status.textContent = message || (pending ? "Comando enviado — aguardando o transmissor" :
        snapshot?.state === "stopped" ? "Transmissão encerrada pelo aparelho" :
        snapshot?.live === true ? "Transmissor: " + ({live:"ao vivo",starting:"conectando",reconnecting:"reconectando",adjusting:"ajustando"}[snapshot.state] || snapshot.state) :
        "Sem confirmação do transmissor. Confira o aparelho antes de iniciar outra live.");
      if (!message && snapshot?.command?.status === "expired") panel.status.textContent += " · Comando expirou sem confirmação.";
      const musicState = snapshot?.live === true ? snapshot.musicState : null;
      panel.music.hidden = panel.audioBuses.hidden = !["active","cut"].includes(musicState);
      panel.music.disabled = !available || musicState !== "active";
      panel.audioBuses.textContent = panel.audioBuses.hidden ? "" :
        "Música: "+(musicState === "active" ? "ATIVA" : "CORTADA")+
        " · Call/P2: "+(snapshot.callP2Active === true ? "ATIVA" : snapshot.callViaV8 === true ? "VIA ENTRADA USB (não medida separadamente)" : "SEM ROTA");
      panel.mute.disabled = !available;
      panel.stop.disabled = !available;
      const muteLabel = snapshot?.muted ? "Desmutar mic do transmissor" : "Mutar mic do transmissor";
      if (panel.placedInGrid) {
        const shortLabel = snapshot?.muted ? "Desmutar live" : "Mutar live";
        if (panel.mute.textContent !== shortLabel) panel.mute.textContent = shortLabel;
        panel.mute.setAttribute("aria-label", muteLabel);
        panel.mute.setAttribute("aria-pressed", String(snapshot?.muted === true));
        panel.mute.title = muteLabel;
        panel.music.setAttribute("aria-pressed", String(musicState === "cut"));
      } else panel.mute.textContent = muteLabel;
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
    if (kind === "music-cut" && snapshot.musicState !== "active") return;
    busy = true; render("Enviando comando…");
    const body = { sessionId: snapshot.sessionId, id: crypto.randomUUID(), kind };
    if (kind === "mute") body.muted = muted;
    try { const data = await api("command", { method:"POST", body:JSON.stringify(body) }); snapshot.command = data.command; }
    catch { snapshot = null; }
    finally { busy = false; if (!disposed) render(); }
  }
  function wake() { if (!disposed) { if (!deckOpen()) renderMeter(null); refresh(); refreshRecording(); } }
  window.addEventListener("bls-live-panel-changed",wake);
  function suspend() { clearInterval(timer); timer = null; previewRevision++; rec = null; requests.forEach(ctrl => ctrl.abort()); renderMeter(null); renderRecording(); }
  function resume() { if (disposed) return; if (!timer) timer = setInterval(wake, 2000); wake(); }
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("pagehide", suspend);
  window.addEventListener("pageshow", resume);
  window.BobLiveRemote = { destroy() { disposed = true; recordingFacecam?.destroy(); suspend(); if(grid){const {mute,stop,music}=panels[1];[mute,stop,music,stopRecording,liveRecordingKey,liveRecordingStatus].forEach(button=>button?.remove());} document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("pagehide", suspend); window.removeEventListener("pageshow", resume); window.removeEventListener("bls-live-panel-changed",wake);
    window.removeEventListener("bls-deck-recording-preview-choice", selectRecordingPreview); } };
  resume();
})();
