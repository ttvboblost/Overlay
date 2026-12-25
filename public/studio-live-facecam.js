/* A01 facecam: opt-in one-way camera for a selected recording, never legacy room RTC. */
(() => {
  "use strict";
  const root = globalThis;
  if (root.BobLiveFacecam) return;
  const ENDPOINT = "/api/live/recording/facecam/publisher";
  const DEFAULT_ICE = [{urls:"stun:stun.l.google.com:19302"}];
  const SAFE_ID = /^[A-Za-z0-9_-]{8,80}$/;
  const MAX_SDP = 12_000;
  function envelope(value, type) {
    const media = typeof value?.sdp === "string" ? (value.sdp.match(/^m=[^\r\n]+/gm) || []) : [];
    if (value?.type !== type || typeof value.sdp !== "string" ||
        value.sdp.length > MAX_SDP || !value.sdp.startsWith("v=0") ||
        media.length !== 1 || !/^m=video(?: |\t)/i.test(media[0])) throw new Error("invalid_video_signal");
    return {type, sdp:value.sdp};
  }
  function gather(pc, signal, deadline = 6_000) {
    if (signal.aborted) return Promise.reject(new Error("camera_stopped"));
    if (pc.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((resolve, reject) => {
      const finish = error => {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        pc.removeEventListener("icegatheringstatechange", change);
        if (error) reject(error); else resolve();
      };
      const cancel = () => finish(new Error("camera_stopped"));
      const change = () => { if (pc.iceGatheringState === "complete") finish(); };
      const timer = setTimeout(() => finish(new Error("ice_timeout")), deadline);
      signal.addEventListener("abort", cancel, {once:true});
      pc.addEventListener("icegatheringstatechange", change);
      change();
    });
  }
  const defaultPeer = cfg => new RTCPeerConnection(cfg);
  function createReceiver({onStream, iceServers=DEFAULT_ICE, createPeer=defaultPeer}={}) {
    const pc = createPeer({iceServers});
    const ctrl = new AbortController();
    let video = null, used = false;
    function publish(value) {
      try { onStream?.(value); } catch { /* caller owns only presentation */ }
    }
    pc.ontrack = ({track, streams}) => {
      if (ctrl.signal.aborted || track.kind !== "video" || video) { track.stop(); return; }
      video = track;
      // Always deliver exactly one video track; never pass through a remote stream with other tracks.
      const stream = streams?.[0];
      const videoOnly = stream?.getTracks().length === 1 ? stream : new MediaStream([track]);
      track.addEventListener("ended", () => { if (!ctrl.signal.aborted) publish(null); }, {once:true});
      publish(videoOnly);
    };
    pc.onconnectionstatechange = () => {
      if (["failed","closed"].includes(pc.connectionState)) dispose();
    };
    function dispose() {
      if (ctrl.signal.aborted) return;
      ctrl.abort();
      pc.ontrack = pc.onconnectionstatechange = null;
      video?.stop(); video=null;
      pc.close();
      publish(null);
    }
    async function applyOffer(offer) {
      if (ctrl.signal.aborted || used) throw new Error("receiver_busy");
      used = true;
      try {
        await pc.setRemoteDescription(envelope(offer,"offer"));
        if (ctrl.signal.aborted) throw new Error("receiver_stopped");
        await pc.setLocalDescription(await pc.createAnswer());
        await gather(pc,ctrl.signal);
        if (ctrl.signal.aborted) throw new Error("receiver_stopped");
        return envelope(pc.localDescription,"answer");
      } catch (error) { dispose(); throw error; }
    }
    return {applyOffer,dispose};
  }
  function mount({host, api, placeControls, iceServers=DEFAULT_ICE, createPeer=defaultPeer}={}) {
    if (!host || typeof api !== "function") throw new Error("facecam_host_required");
    const freshId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,"0")).join("");
    let publisherId = freshId(), pageActive = true;
    const pane = document.createElement("section");
    const status = document.createElement("p"), start = document.createElement("button"), stop = document.createElement("button");
    pane.setAttribute("aria-label","Câmera deste celular para gravação");
    pane.hidden=true;
    status.setAttribute("role","status");
    start.type=stop.type="button";
    start.textContent="Ativar câmera deste celular";
    stop.textContent="Parar de compartilhar câmera";
    if (placeControls) { pane.append(status); placeControls(start,stop); }
    else pane.append(status,start,stop);
    host.append(pane);
    let closed=false, scheduled=null, polling=null, choice=null, working=null, notice="";
    const visible=()=>!closed && pageActive && document.visibilityState === "visible" && pane.isConnected &&
      (typeof host.getClientRects !== "function" || host.getClientRects().length > 0);
    const equal=(a,b)=>a && b && a.id===b.id && a.epoch===b.epoch;
    function render() {
      pane.hidden=!choice&&!working&&!notice;
      const runnable=visible() && choice && Date.now()-choice.seen<7_000 && !working;
      const message=notice || (working?.phase === "live" ? "Câmera compartilhada · sem áudio. Mantenha esta tela aberta."
        : working ? "Conectando câmera deste celular…" : choice
          ? "O gravador escolheu a câmera deste celular. Ative-a aqui para compartilhar só a imagem."
          : "Aguardando o outro celular escolher esta câmera para gravar.");
      if (status.textContent !== message) status.textContent=message;
      start.disabled=!runnable;
      if (placeControls) start.hidden=pane.hidden;
      stop.hidden=!working;
    }
    function post(attempt,kind,payload) {
      return api(ENDPOINT,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({id:attempt.id,epoch:attempt.epoch,publisherId:attempt.publisherId,kind,...(payload ? {payload} : {})}),
        ...(kind==="stop" ? {keepalive:true} : {signal:attempt.ctrl.signal})});
    }
    function stopCamera(message="") {
      const current=working;
      if (!current) { if (message) notice=message; render(); return; }
      working=null;
      current.ctrl.abort();
      clearTimeout(current.timeout);
      current.media?.getTracks().forEach(track=>track.stop());
      current.pc?.close();
      // Even an aborted HTTP offer may have reached the server. Release it when possible.
      if (current.offerSent) Promise.resolve().then(()=>post(current,"stop")).catch(()=>{});
      notice=message;
      render();
    }
    function sync() {
      if (closed) return;
      clearTimeout(scheduled);
      if (!visible()) {
        polling?.abort(); choice=null;
        stopCamera("Câmera desligada ao sair desta tela.");
        return;
      }
      if (!polling) void poll();
    }
    async function poll() {
      const controller=new AbortController(), polledPublisherId=publisherId;
      polling=controller;
      const bail=setTimeout(()=>controller.abort(),4_000);
      try {
        const value=await api(ENDPOINT+"?"+new URLSearchParams({publisherId:polledPublisherId}),{signal:controller.signal});
        if (!visible() || controller.signal.aborted || polledPublisherId!==publisherId) return;
        const validEpoch=Number.isSafeInteger(value?.epoch) && value.epoch>=0 ||
          typeof value?.epoch==="string" && SAFE_ID.test(value.epoch);
        const next=value?.enabled === true && SAFE_ID.test(value?.id || "") && validEpoch
          ? {id:value.id,epoch:value.epoch,seen:Date.now()} : null;
        if (!equal(choice,next)) {
          if (working && !equal(working,next)) stopCamera("A gravação não está mais usando esta câmera.");
          else if (next) notice="";
        }
        choice=next;
        const attempt=working;
        if (attempt?.offerSent && !attempt.answerSeen && value?.answer && equal(attempt,choice)) {
          attempt.answerSeen=true;
          try {
            await attempt.pc.setRemoteDescription(envelope(value.answer,"answer"));
          } catch { if (working===attempt) stopCamera("O outro celular não conseguiu concluir a conexão."); }
        }
      } catch {
        if (polledPublisherId===publisherId && (!controller.signal.aborted || visible())) {
          choice=null;
          if (working) stopCamera("Conexão interrompida. Toque em Ativar para compartilhar novamente.");
        }
      } finally {
        clearTimeout(bail);
        if (polling===controller) polling=null;
        render();
        if (visible()) scheduled=setTimeout(sync,working ? 1_500 : 3_000);
      }
    }
    async function startCamera() {
      if (!visible() || !choice || Date.now()-choice.seen>=7_000 || working) return;
      publisherId=freshId();
      polling?.abort();
      const attempt={...choice,publisherId,ctrl:new AbortController(),phase:"connecting"};
      working=attempt;
      notice="";
      render();
      try {
        // This is the only capture call, reached through a local tap. Never request audio.
        const media=await navigator.mediaDevices.getUserMedia({
          audio:false,
          // Remote picture-in-picture uses a higher-quality capture while leaving
          // WebRTC free to lower the transmitted resolution on a weak connection.
          video:{facingMode:{ideal:"user"},width:{ideal:1280},height:{ideal:720},frameRate:{ideal:24,max:24}}
        });
        if (working!==attempt || !visible() || !equal(attempt,choice)) {
          media.getTracks().forEach(track=>track.stop());
          if (working===attempt) stopCamera("A gravação não está mais usando esta câmera.");
          return;
        }
        attempt.media=media;
        const track=media.getVideoTracks()[0];
        for (const item of media.getTracks()) if (item!==track) item.stop();
        if (!track) throw new Error("missing_camera");
        track.addEventListener("ended",()=>{if(working===attempt)stopCamera("Câmera desconectada.");},{once:true});
        const pc=attempt.pc=createPeer({iceServers});
        attempt.timeout=setTimeout(()=>{
          if(working===attempt && attempt.phase!=="live") stopCamera("A câmera não conectou. Confira se os dois celulares estão no mesmo Wi-Fi.");
        },22_000);
        pc.onconnectionstatechange=()=>{
          if (working!==attempt || !visible()) return;
          if (pc.connectionState==="connected") { attempt.phase="live"; clearTimeout(attempt.timeout); render(); }
          else if (["failed","closed","disconnected"].includes(pc.connectionState))
            stopCamera("Conexão da câmera interrompida. Ative novamente se quiser compartilhar.");
        };
        const tx=pc.addTransceiver(track,{direction:"sendonly",streams:[media]});
        try {
          const p=tx.sender.getParameters();
          if (p.encodings?.length) {
            p.encodings[0].maxBitrate=1_500_000;
            p.degradationPreference="balanced";
            await tx.sender.setParameters(p);
          }
        } catch { /* Older WebViews may use their built-in adaptation instead. */ }
        await pc.setLocalDescription(await pc.createOffer());
        await gather(pc,attempt.ctrl.signal);
        if (working!==attempt || !visible() || !equal(attempt,choice)) return;
        attempt.offerSent=true;
        await post(attempt,"offer",envelope(pc.localDescription,"offer"));
        if (working===attempt) sync();
      } catch {
        if (working===attempt) stopCamera("Não foi possível compartilhar a câmera. Confira a permissão e a conexão.");
      }
    }
    const hide=()=>{ pageActive=false; clearTimeout(scheduled); polling?.abort(); choice=null; stopCamera("Câmera desligada ao sair desta tela."); };
    const show=()=>{ pageActive=true; sync(); };
    start.addEventListener("click",()=>void startCamera());
    stop.addEventListener("click",()=>stopCamera("Câmera desligada neste celular."));
    document.addEventListener("visibilitychange",sync);
    root.addEventListener("pagehide",hide);
    root.addEventListener("pageshow",show);
    root.addEventListener("bls-live-panel-changed",sync);
    render(); sync();
    return {refresh:sync,stop:stopCamera,destroy(){
      if(closed)return;
      closed=true;hide();pane.remove();
      if (placeControls) {start.remove();stop.remove();}
      document.removeEventListener("visibilitychange",sync);
      root.removeEventListener("pagehide",hide);
      root.removeEventListener("pageshow",show);
      root.removeEventListener("bls-live-panel-changed",sync);
    }};
  }
  root.BobLiveFacecam={mount,createReceiver};
})();
