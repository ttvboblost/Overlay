/* BOB LIVE — painel "Ir ao vivo" do Studio. Só aparece dentro do app Android.
 *
 * Ciclo de vida (isolado; nada global além de window.BobLiveUI):
 *   BobLiveUI.mount()   cria estilo, botão, painel, listeners do plugin e timers.
 *   BobLiveUI.unmount() remove tudo isso. Seguro chamar várias vezes.
 *   Monta sozinho ao carregar; desmonta em "pagehide" (navegação/fechamento) e remonta em "pageshow".
 *
 * Contrato com o studio-app.js (eventos de window, já usados na v2):
 *   "bls-live-release-media" {detail:{keepCamera, hasCameraLayer}}  → o Studio solta câmera/microfone
 *   "bls-live-restore-media"                                       → o Studio pode reabrir a câmera
 *
 * Desconexão: toda chamada tem prazo (rede 12 s, plugin 8 s); ao voltar ao app, ao voltar a internet
 * ou se os eventos pararem por 15 s durante a live, o painel pergunta o estado ao Android e se acerta.
 * Nenhuma espera trava a WebView.
 */
(() => {
  "use strict";
  if (!document.querySelector('meta[name="bls-studio-native-live"][content="1"]')) return;
  const cap = window.Capacitor;
  if (!cap?.isNativePlatform?.() || cap.getPlatform?.() !== "android") return;
  if (window.BobLiveUI) return; // script incluído duas vezes

  const NET_TIMEOUT_MS = 12_000;
  const PLUGIN_TIMEOUT_MS = 8_000;
  const STALE_EVENTS_MS = 15_000;
  const PREFS_KEY = "bls-live-prefs";
  const STYLE_ID = "blsLiveStyle";

  let instance = null;

  function roomKeyFromPath() {
    const parts = location.pathname.split("/").filter(Boolean);
    return parts[0] === "studio" && parts[1] ? decodeURIComponent(parts[1]) : null;
  }

  function withTimeout(promise, ms, code = "TIMEOUT") {
    let t;
    return Promise.race([
      promise,
      new Promise((_, reject) => { t = setTimeout(() => reject(Object.assign(new Error("O app demorou para responder."), { code })), ms); }),
    ]).finally(() => clearTimeout(t));
  }

  function readPrefs() {
    const base = { destination: "custom", source: "screen", audio: "mic", quality: "720p", privacy: "public", cameraFacing: "back", title: "", overlay: "on" };
    try {
      const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
      for (const k of Object.keys(base)) if (typeof saved[k] === "string") base[k] = saved[k].slice(0, 100);
      if (Array.isArray(saved.selectedDestinations)) base.selectedDestinations =
        saved.selectedDestinations.filter(id => typeof id === "string" && id.length <= 50).slice(0,20);
    } catch { /* prefs corrompidas: usa o padrão */ }
    return base;
  }

  function createInstance(roomKey, BobLive) {
    const disposers = [];
    const timers = new Set();
    const requests = new Set(); // AbortControllers de fetch em andamento
    disposers.push(() => { requests.forEach((c) => c.abort()); requests.clear(); });
    let alive = true;
    let caps = null, destinations = [], state = "idle", startedAt = 0, clock = null, hasCameraLayer = false;
    let profilesAvailable = false, activeOverlay = true, loadRevision = 0, maxTargets = 0;
    const selectedTargets = new Set();
    const activeTargetNames = new Map();
    const targetIds = () => maxTargets ? Array.from(selectedTargets)
      : destSel.value === "youtube+twitch" ? ["youtube","twitch"] : [destSel.value];
    const selectedRows = () => targetIds().map(id => destinations.find(d => d.id === id)).filter(Boolean);
    let lastEventAt = Date.now(), resyncing = null, restorable = null, lastNativeError = "";
    const prefs = readPrefs();
    const savePrefs = () => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {} };

    const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); if (alive) fn(); }, ms); timers.add(id); return id; };
    const every = (fn, ms) => { const id = setInterval(() => { if (alive) fn(); }, ms); disposers.push(() => clearInterval(id)); return id; };
    const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); disposers.push(() => target.removeEventListener(type, fn, opts)); };
    const plugin = (name, args, ms = PLUGIN_TIMEOUT_MS) => withTimeout(Promise.resolve().then(() => BobLive[name](args)), ms);

    // Modo Câmera: a câmera nativa é o fundo, então a camada de câmera do /output fica oculta.
    const overlayUrl = (source,facecam="off") => location.origin + "/output/" + encodeURIComponent(roomKey) + "?native=1" +
      (source === "camera" || facecam==="g42" || facecam==="scene" ? "&hideCamera=1" : "") +
      (facecam==="scene"?"&facecam=g42&sceneCamera=1":facecam!=="off"?"&facecam="+facecam:"");

    async function api(path, options = {}) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), NET_TIMEOUT_MS);
      requests.add(ctrl);
      try {
        const r = await fetch(path, { credentials: "same-origin", headers: { "Content-Type": "application/json" }, signal: ctrl.signal, ...options });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw Object.assign(new Error(data.message || data.error || "Erro " + r.status), { code: data.error || "http_" + r.status, status: r.status });
        return data;
      } catch (e) {
        if (e.name === "AbortError") throw Object.assign(new Error(navigator.onLine ? "O servidor demorou para responder." : "Sem internet."), { code: "network" });
        if (e instanceof TypeError) throw Object.assign(new Error("Sem conexão com o servidor."), { code: "network" });
        throw e;
      } finally { clearTimeout(t); requests.delete(ctrl); }
    }

    const el = (tag, attrs = {}, ...kids) => {
      const n = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) {
        if (k === "class") n.className = v; else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
        else if (v !== false && v != null) n.setAttribute(k, v === true ? "" : v);
      }
      kids.flat().forEach((k) => n.append(k instanceof Node ? k : document.createTextNode(String(k))));
      return n;
    };

    // ------------------------------------------------------------ estilo (uma vez)
    if (!document.getElementById(STYLE_ID)) document.head.append(el("style", { id: STYLE_ID }, `
#blsLiveFab{position:fixed;right:16px;bottom:calc(16px + env(safe-area-inset-bottom));z-index:9000;border:0;border-radius:999px;
 padding:12px 18px;font:700 14px system-ui;color:#fff;background:#d6283b;box-shadow:0 6px 18px #0006}
#blsLiveFab.live{background:#111;outline:2px solid #d6283b}
#blsLiveFab .dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#fff;margin-right:8px;vertical-align:middle}
#blsLiveFab.live .dot{background:#ff3048;animation:blsPulse 1.2s infinite}
@keyframes blsPulse{50%{opacity:.25}}
@media (prefers-reduced-motion:reduce){#blsLiveFab.live .dot{animation:none}}
#blsLive{border:0;border-radius:16px;padding:0;width:min(440px,94vw);max-height:90vh;background:#141d20;color:#eef;font:14px system-ui}
#blsLive::backdrop{background:#000a}
#blsLive .wrap{padding:18px;display:grid;gap:12px}
#blsLive h2{margin:0;font-size:18px} #blsLive label{display:grid;gap:4px;font-size:12px;color:#9ab}
#blsLive select,#blsLive input{font:15px system-ui;padding:10px;border-radius:10px;border:1px solid #2c3b40;background:#0d1416;color:#fff}
#blsLive .row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
#blsLive button{font:700 14px system-ui;padding:12px;border-radius:10px;border:0;background:#24353a;color:#fff}
#blsLive button.primary{background:#d6283b} #blsLive button:disabled{opacity:.5}
#blsLive .note{font-size:12px;color:#9ab;margin:0} #blsLive .warn{color:#ffcf6e} #blsLive .err{color:#ff8a8a}
#blsLive .stats{display:flex;flex-wrap:wrap;gap:14px;font:600 13px ui-monospace,monospace;color:#cfe}
#blsLive .hidden,.bls-live-entry .hidden{display:none!important}
.bls-live-entry{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:10px;margin:0 0 14px}
.bls-live-entry button{display:grid;grid-template-columns:36px minmax(0,1fr);gap:10px;align-items:center;
 position:static!important;min-height:68px;padding:12px 14px;text-align:left;border:1px solid #59444b;
 border-radius:14px;background:#241b25;color:#fff;cursor:pointer;font:600 16px system-ui}
.bls-live-entry button#blsRecordFab{background:#1b2536;border-color:#3f5377}
.bls-live-entry button:focus-visible{outline:2px solid #91b7ff;outline-offset:3px}
.bls-live-entry .entry-icon{font-size:16px;display:grid;place-items:center;border-radius:10px;width:34px;height:34px;background:#d6283b}
.bls-live-entry #blsRecordFab .entry-icon{background:#375eaf}
.bls-live-entry .entry-copy{display:grid;gap:3px;line-height:1.2}
.bls-live-entry .entry-copy small{font:500 12px system-ui;color:#c3cada}
#blsLive .bls-mode-switch{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
#blsLive .bls-mode-switch button[aria-pressed="true"]{background:#38517f;box-shadow:inset 0 0 0 1px #a7bfff}
#blsLive .bls-local-explain{line-height:1.45}

#blsLiveFab.hidden{display:none!important}
#blsLive.bls-destination-picker{margin:0;border-radius:0;width:100vw;max-width:none;height:100dvh;max-height:none;background:#000;color:#fff;box-sizing:border-box;overscroll-behavior:contain}
#blsLive .picker-head{display:flex;align-items:center;justify-content:flex-start}
#blsLive .picker-head button{min-width:48px;min-height:44px;font-size:25px;background:transparent;color:#9da6cb}
#blsLive .picker-heading{text-align:center;font-size:clamp(22px,6vw,32px);line-height:1.24;margin:14px auto 19px;max-width:17ch}
#blsLive .destination-cards{display:grid;gap:11px}
#blsLive button.dst-card{display:grid;grid-template-columns:38px minmax(0,1fr) auto;align-items:center;gap:10px;text-align:left;min-height:64px;padding:12px 15px;border:1px solid transparent;border-radius:16px;background:#151724;font-size:16px}
#blsLive button.dst-card:nth-child(odd){background:#31323b}
#blsLive button.dst-card[aria-pressed="true"]{border-color:#729bff}
#blsLive .dst-name{overflow-wrap:anywhere}
#blsLive .dst-icon{display:grid;place-items:center;width:32px;height:32px;border-radius:8px;background:#222b4a;color:#8ab6ff;font-size:18px}
#blsLive .dst-icon[data-kind="youtube"]{background:#f00;color:white}
#blsLive .dst-icon[data-kind="twitch"]{background:#9146ff;color:white}
#blsLive .dst-icon[data-kind="kick"]{background:#21562a;color:#d7ffd0}
#blsLive .dst-badge{border:1px solid #5078cb;padding:5px 8px;border-radius:999px;color:#e0e7ff;font:600 11px system-ui;white-space:nowrap}
#blsLive .picker-overlay{grid-template-columns:minmax(0,1fr) auto;align-items:center;background:#151724;color:#fff;padding:12px 15px;border-radius:12px;font-weight:700;font-size:15px;min-height:44px}
#blsLive .picker-overlay input{width:22px;height:22px;accent-color:#739bff}
#blsLive .picker-options summary{padding:12px 0;color:#dfe6ff;cursor:pointer}
#blsLive .picker-options .row{margin-bottom:8px}
`));

    // ------------------------------------------------------------ elementos
    const fabText = el("strong", {}, "Transmitir ao vivo");
    const recText = el("strong", {}, "Gravar no celular");
    const fab = el("button", { id: "blsLiveFab", type: "button", onclick: () => openPanel("live") },
      el("span", {class:"entry-icon","aria-hidden":"true"}, "▶"),
      el("span", {class:"entry-copy"}, fabText, el("small",{}, "Escolha um destino e entre no ar")));
    const recordFab = el("button", {id:"blsRecordFab",class:"hidden",type:"button",onclick:()=>openPanel("record")},
      el("span", {class:"entry-icon","aria-hidden":"true"}, "●"),
      el("span", {class:"entry-copy"}, recText, el("small",{}, "Salve um MP4 na galeria, sem transmitir")));
    const entryAudioStatus = el("p", {class:"note hidden", role:"status"});
    const entry = el("div",{class:"bls-live-entry"},fab,recordFab,entryAudioStatus);
    const msg = el("p", { class: "note", role: "status", "aria-live": "polite" });
    const netNote = el("p", { class: "note warn hidden" }, "Sem internet no celular. A live tenta reconectar sozinha.");
    const destSel = el("select", { "aria-label": "Destino", onchange: () => { prefs.destination = destSel.value; savePrefs(); renderKeyForm(); } });
    const cards = el("div", {class:"destination-cards",role:"group","aria-label":"Destinos de transmissão"});
    const presetName = el("input", {type:"text",maxlength:"48",placeholder:"Ex.: Restream"});
    const overlayToggle = el("input", {type:"checkbox",role:"switch"});
    overlayToggle.checked = prefs.overlay !== "off";
    on(overlayToggle,"change",()=>{prefs.overlay=overlayToggle.checked?"on":"off";savePrefs();renderCaps();});
    const keyBox = el("div", { class: "hidden", style: "display:grid;gap:8px" });
    const ingestIn = el("input", { type: "url", placeholder: "rtmps://… ou rtmp://…", autocomplete: "off", maxlength: "512" });
    const plainRtmpConsent = el("input", { type: "checkbox" });
    const plainRtmpNote = el("span");
    const multiConsent = el("label",{class:"note warn hidden"},plainRtmpConsent,plainRtmpNote);
    const isPlainRtmp = (value) => /^rtmp:\/\//.test(value || "");
    const keyIn = el("input", { type: "password", placeholder: "Chave de transmissão", autocomplete: "off", maxlength: "300" });
    const keyInfo = el("p", { class: "note" });
    const titleIn = el("input", { type: "text", maxlength: "100", placeholder: "Título da live (YouTube)", value: prefs.title });
    const privSel = el("select", {}, el("option", { value: "public" }, "Pública"), el("option", { value: "unlisted" }, "Não listada"), el("option", { value: "private" }, "Privada"));
    const ytBox = el("div", { style: "display:grid;gap:8px" }, el("label", {}, "Título", titleIn), el("label", {}, "Privacidade", privSel));
    const srcSel = el("select", {}, el("option", { value: "camera" }, "Câmera"), el("option", { value: "screen" }, "Tela (jogos, apps)"));
    const v8Mode = value => value === "v8" || value === "v8+internal";
    const audSel = el("select", {}, el("option", { value: "mic" }, "Só microfone"), el("option", { value: "mic+internal" }, "Microfone + som do celular"), el("option", { value: "internal" }, "Só som do celular"),
      el("option", { value: "v8", hidden: true, disabled: true }, "Mesa / interface externa com fio"),
      el("option", { value: "v8+internal", hidden: true, disabled: true }, "Mesa / interface externa com fio + som do jogo"));
    const nativeInputHost = el("div", {});
    window.mountStudioAudioInputs?.(nativeInputHost);
    const wiredMixerHint = el("p", { class:"note hidden", role:"status" });
    const destinationAudioEnabled = el("input", {type:"checkbox", disabled:true});
    const destinationAudioChoose = el("button", {type:"button", disabled:true}, "Escolher WAV autorizado para a Twitch ao vivo");
    const isolatedAnalog = el("input", {type:"checkbox", disabled:true});
    const destinationAudioSetupStatus = el("p", {class:"note", role:"status"});
    const destinationAudioConfig = el("fieldset", {class:"hidden"},
      el("legend",{},"Áudio por destino"),
      el("label",{},isolatedAnalog," Confirme: não entra música pela interface USB"),
      el("label",{},destinationAudioEnabled," Faixa VOD separada na Twitch (desligado = faixa única sem música do Studio)"),
      destinationAudioChoose,destinationAudioSetupStatus,
      el("p",{class:"note"},"Se a call do outro celular entra na mesma interface de áudio, ela segue junto ao microfone. Cortar a música não altera essa rota. Configure antes de transmitir, com ou sem destino selecionado. A segunda faixa vale para Twitch direta compatível; YouTube e RTMP de retransmissão recebem uma faixa sem o WAV do Studio."));
    let destinationAudio = null, destinationAudioBusy = false;
    const canConfigureDestinationAudio = () => state === "idle" && mode === "live" && destinationAudio?.canConfigure === true;
    function renderDestinationAudio() {
      const supported = caps?.destinationAudio === true;
      destinationAudioConfig.classList.toggle("hidden",!supported || mode !== "live");
      const configurable = supported && canConfigureDestinationAudio() && !destinationAudioBusy;
      isolatedAnalog.disabled = !configurable;
      isolatedAnalog.checked = destinationAudio?.isolatedAnalog===true;
      destinationAudioEnabled.disabled = !configurable || !isolatedAnalog.checked;
      destinationAudioChoose.disabled = !configurable || !isolatedAnalog.checked;
      destinationAudioEnabled.checked = destinationAudio?.enabled===true;
      destinationAudioSetupStatus.textContent = !destinationAudio ? "Aguardando confirmação do transmissor." :
        destinationAudio.musicSelected===true ? "Música WAV selecionada." : "Nenhuma música selecionada.";
      // Show only confirmed native routes, not the settings selected before start.
      const outputActive = supported && ["starting","live","reconnecting","adjusting"].includes(state) &&
        destinationAudio?.enabled===true && !recordingActive;
      const outputSummary = !outputActive ? "" : destinationAudio.fallbackReason ?
         destinationAudio.fallbackReason :
        "Música: "+(destinationAudio.musicState==="active"?"ativa":destinationAudio.musicState==="cut"?"cortada":"não confirmada")+
        (destinationAudio.callViaV8===true?" · Entrada USB confirmada • Call não medida separadamente":"");
      for(const note of [destinationAudioLiveStatus,entryAudioStatus]){
        note.classList.toggle("hidden",!outputActive);
        if(note.textContent!==outputSummary)note.textContent=outputSummary;
      }
      destinationAudioCut.classList.toggle("hidden",!outputActive || Boolean(destinationAudio?.fallbackReason));
      destinationAudioCut.disabled = destinationAudioBusy || state!=="live" || destinationAudio?.musicState!=="active";
    }
    async function destinationAudioAction(name,args,picking=false) {
      if(caps?.destinationAudio!==true || destinationAudioBusy)return;
      if(name==="setDestinationMusicCut"){
        if(state!=="live" || recordingActive || destinationAudio?.enabled!==true ||
            destinationAudio?.fallbackReason || destinationAudio.musicState!=="active")return;
      } else if(!canConfigureDestinationAudio())return;
      destinationAudioBusy=true;renderDestinationAudio();
      try{
        await plugin(name,args,picking?120_000:PLUGIN_TIMEOUT_MS);
        if(alive)applyState(await plugin("getStatus"));
      }catch(error){say(error?.message||"Não foi possível ajustar o áudio por destino.","err");}
      finally{destinationAudioBusy=false;if(alive)renderDestinationAudio();}
    }
    on(isolatedAnalog,"change",()=>void destinationAudioAction("configureDestinationAudio",{
      isolatedAnalog:isolatedAnalog.checked, ...(isolatedAnalog.checked?{enabled:false}:{})
    }));
    on(destinationAudioEnabled,"change",()=>void destinationAudioAction("configureDestinationAudio",{enabled:destinationAudioEnabled.checked}));
    on(destinationAudioChoose,"click",()=>void destinationAudioAction("chooseDestinationMusic",undefined,true));
    async function requireWiredMixer() {
      if (externalAudioMigration) await externalAudioMigration;
      if (!v8Mode(audSel.value)) return;
      if (caps?.wiredMixerAudio !== true) throw new Error("Atualize o Studio para captar a interface externa com fio.");
      if (audSel.value === "v8+internal" && !caps.internalAudio) throw new Error("Interface externa + som do jogo exige Android 10 ou mais novo.");
    }
    const qualSel = el("select", {}, el("option", { value: "auto" }, "Automática"), el("option", { value: "1080p" }, "1080p30"), el("option", { value: "720p" }, "720p30"), el("option", { value: "480p" }, "480p30 (leve)"));
    const qualLabel = el("label", {}, "Qualidade", qualSel);
    const competitiveInput = el("input", { type: "checkbox" });
    const competitiveLabel = el("label", { class: "hidden" }, competitiveInput, "Modo competitivo: tela em 480p30, sem overlay");
    const camSel = el("select", {}, el("option", { value: "back" }, "Traseira"), el("option", { value: "front" }, "Frontal"));
    const camLabel = el("label", {}, "Câmera", camSel);
    const capsInfo = el("p", { class: "note" });
    const overlayBtn = el("button", { type: "button", class: "hidden", onclick: () => guarded(overlayBtn, async () => {
      await plugin("requestOverlayPermission", undefined, 120_000); await loadCaps(); }) }, "Permitir overlay com o app minimizado");
    let mode = "live", recordingActive = false, migratingExternalAudio = false, externalAudioMigration = null;
    const liveTab=el("button",{type:"button","aria-pressed":"true",onclick:()=>selectMode("live")},"Transmitir");
    const recordTab=el("button",{type:"button","aria-pressed":"false",onclick:()=>selectMode("record")},"Gravar");
    const recordingModeLabel=el("div",{class:"bls-mode-switch hidden",role:"group","aria-label":"Modo"},liveTab,recordTab);
    const localExplain=el("p",{class:"note bls-local-explain hidden"},"O MP4 fica na galeria. Escolha tela ou câmera, áudio e qualidade, sem selecionar um destino.");
    const facecamSource = el("select", {},
      el("option",{value:"off"},"Só as câmeras das cenas"),
      el("option",{value:"g42"},"Câmera deste celular"),
      el("option",{value:"a01"},"Câmera do outro celular"));
    const facecamLabel=el("label",{class:"hidden"},"Facecam da gravação",facecamSource);
    const facecamHint=el("p",{class:"note hidden"},"A facecam escolhida permanece na gravação ao trocar de cena.");
    const liveFacecamSource=el("select", {"aria-label":"Facecam da live"},
      el("option",{value:"off"},"Só as câmeras das cenas"),
      el("option",{value:"front"},"Deste celular · frontal"),
      el("option",{value:"back"},"Deste celular · traseira"));
    const liveFacecamLabel=el("label",{class:"hidden"},"Facecam da live",liveFacecamSource);
    const liveFacecamHint=el("p",{class:"note hidden"},"Escolha Tela e uma câmera deste celular antes de iniciar. A facecam acompanha a live ao trocar de cena.");
    let liveFacecamFacing=null,liveSceneCamera=false,liveFacecamChosen=false,recordFacecamChosen=false;
    liveFacecamSource.addEventListener("change",()=>{liveFacecamChosen=true;});
    facecamSource.addEventListener("change",()=>{recordFacecamChosen=true;});
    const facecamPilot=Boolean(document.querySelector('meta[name="bls-studio-recording-facecam"][content="1"]'));
    const recordingDeckInput = el("input",{type:"checkbox"});
    const recordingDeckLabel = el("label",{class:"check hidden"},recordingDeckInput,
      "Permitir prévia e controle pelo Deck da minha conta (envia só imagens enquanto você estiver vendo)");
    const pickerHeading = el("h2", {class:"picker-heading"}, "Onde você quer transmitir?");
    const pickerHint = el("p",{class:"note"}, "Você pode combinar YouTube e Twitch quando o multistream estiver disponível.");
    const overlayChoice = el("label",{class:"picker-overlay"},"Ativar overlay da transmissão",overlayToggle);
    const optionsSummary = el("summary",{},"Opções da transmissão");
    const options = el("details",{class:"picker-options"},optionsSummary,
      ytBox,el("div", {class:"row"},el("label",{},"Vídeo",srcSel),camLabel),
      el("div", {class:"row"},el("label",{},"Áudio",audSel),qualLabel),
      nativeInputHost,wiredMixerHint,destinationAudioConfig,competitiveLabel,capsInfo,overlayBtn);
    const isRecordMode = () => mode === "record" && caps?.localRecording === true;
    const goBtn = el("button", { type: "button", class: "primary", onclick: () => isRecordMode() ? recordLocally() : goLive() }, "INICIAR LIVE");
    const setup = el("div", { style: "display:grid;gap:12px" },
      recordingModeLabel, localExplain, facecamLabel, facecamHint, liveFacecamLabel, liveFacecamHint, recordingDeckLabel, pickerHeading,
      el("div",{class:"hidden"},destSel),cards,keyBox,multiConsent,pickerHint,overlayChoice,options,goBtn);

    const timeTxt = el("span", {}, "00:00"), rateTxt = el("span", {}, "— kbps"), qTxt = el("span", {}, "");
    const stats = el("div", { class: "stats" }, timeTxt, rateTxt, qTxt);
    const dualStatus = el("p", { class: "note hidden", role: "status", "aria-live": "polite" });
    const destinationAudioLiveStatus = el("p",{class:"note hidden",role:"status"});
    const destinationAudioCut = el("button",{type:"button",class:"hidden",disabled:true,
      onclick:()=>void destinationAudioAction("setDestinationMusicCut",{cut:true})},"Sem música (manter call)");
    const muteBtn = el("button", { type: "button", onclick: () => guarded(muteBtn, () => plugin("setMuted", { muted: muteBtn.dataset.muted !== "1" }).then(render)) }, "MUTAR MIC DESTE APARELHO");
    const liveFacecamStatus=el("span",{class:"note",role:"status"});
    const changeLiveFacecam=el("button",{type:"button",class:"secondary",
      onclick:()=>guarded(changeLiveFacecam,async()=>{
        if(!liveFacecamFacing)return;
        const on=changeLiveFacecam.dataset.active==="1";
        if(!on){
          await requireLocalFacecamPermission();
          await releaseWebMedia("screen",false);
        }
        render(await plugin("setFacecamConfig",on?{enabled:false}:{enabled:true,facing:liveFacecamFacing,...(liveSceneCamera?{sceneCamera:true}:{})}));
      })},"Desligar facecam");
    const liveFacecamControl=el("div",{class:"row hidden"},liveFacecamStatus,changeLiveFacecam);
    const stopFacecamBtn = el("button",{type:"button",class:"hidden",onclick:()=>guarded(stopFacecamBtn,async()=>{
      const off=await plugin("setFacecamConfig",{enabled:false});
      render(off?.recordingFacecamA01===true?await plugin("stopRecordingFacecam"):off);
    })},"Desligar facecam");
    const swapBtn = el("button", { type: "button", onclick: () => switchSource() }, "TROCAR PARA TELA");
    const flipBtn = el("button", { type: "button", onclick: () => guarded(flipBtn, () => plugin("switchCamera")) }, "VIRAR CÂMERA");
    const stopBtn = el("button", { type: "button", class: "primary", onclick: () => stopLive() }, "ENCERRAR LIVE");
    // Aparece quando o aparelho ficou sem memória e o overlay saiu da live para ela não cair.
    const overlayBackBtn = el("button", { type: "button", class: "hidden", onclick: () => guarded(overlayBackBtn, () => plugin("setOverlayVisible", { visible: true })) }, "REATIVAR OVERLAY");
    // Aparece quando a live desceu de qualidade e a memória folgou.
    const restoreBtn = el("button", { type: "button", class: "hidden", onclick: () => guarded(restoreBtn, async () => {
      if (!restorable) return;
      await plugin("setQuality", { quality: restorable.quality === "720p-lite" ? "720p" : restorable.quality }, 20_000);
      restorable = null; restoreBtn.classList.add("hidden");
    }) }, "VOLTAR A QUALIDADE");
    const watch = el("a", { class: "note hidden", target: "_blank", rel: "noopener" }, "Abrir a live no YouTube");
    const liveBox = el("div", { class: "hidden", style: "display:grid;gap:10px" }, stats, dualStatus,destinationAudioLiveStatus,destinationAudioCut,
      el("div", { class: "row" }, muteBtn, swapBtn), el("div", { class: "row" }, flipBtn, stopBtn), stopFacecamBtn, liveFacecamControl, overlayBackBtn, restoreBtn, watch,
      el("p", { class: "note" }, "Assistir à própria live dentro do app pesa no celular. Use outro aparelho para conferir."));

    const panelTitle=el("h2",{},"Transmissão ao vivo");
    const dialog = el("dialog", { id: "blsLive", "aria-label": "Transmissão ao vivo" }, el("div", { class: "wrap" },
      el("div", { style: "display:flex;justify-content:space-between;align-items:center" }, panelTitle,
        el("button", { type: "button", "aria-label": "Fechar", onclick: () => dialog.close() }, "✕")),
      netNote, msg, setup, liveBox));
    (document.getElementById("nativeLiveSetup") || document.body).append(entry);
    const inlineSetup=document.documentElement.dataset.bl==="studio"&&document.getElementById("nativeLiveSetup");
    (inlineSetup||document.body).append(dialog);
    disposers.push(() => { if (dialog.open) dialog.close(); dialog.remove(); entry.remove(); });

    srcSel.value = prefs.source; audSel.value = prefs.audio; qualSel.value = prefs.quality; camSel.value = prefs.cameraFacing; privSel.value = prefs.privacy;
    [[srcSel, "source"], [audSel, "audio"], [qualSel, "quality"], [camSel, "cameraFacing"], [privSel, "privacy"]].forEach(([s, k]) =>
      s.addEventListener("change", () => { prefs[k] = s.value; savePrefs(); renderCaps(); }));
    competitiveInput.addEventListener("change", renderCaps);
    titleIn.addEventListener("change", () => { prefs.title = titleIn.value; savePrefs(); });

    const say = (text, kind = "") => {
      if (!alive) return;
      msg.textContent = text || ""; msg.className = "note " + kind;
      // The destination picker can scroll for several screens on Android.
      // Bring a start failure/requirement into view instead of leaving it above
      // the visible INICIAR LIVE button with no apparent response to the tap.
      if(text && (kind === "err" || kind === "warn") && dialog.open) {
        if(inlineSetup){if(!setup.classList.contains("hidden"))goBtn.before(msg);else liveBox.before(msg);}
        msg.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});
      }
    };

    /** Desliga o botão enquanto a ação roda; qualquer erro vira mensagem, nunca exceção solta. */
    async function guarded(btn, fn) {
      if (btn.disabled) return;
      btn.disabled = true;
      try { await fn(); } catch (e) { say(e?.message || "Algo deu errado.", "err"); }
      finally { if (alive) btn.disabled = false; }
    }

    // ------------------------------------------------------------ dados
    let capsPending=null;
    function loadCaps() {
      if (!capsPending) capsPending = plugin("getCapabilities").catch(() => null)
        .then(value=>{if(alive){caps=value;renderCaps();}})
        .finally(()=>{capsPending=null;});
      return capsPending;
    }
    function selectMode(next) {
      mode = next === "record" && caps?.localRecording === true ? "record" : "live";
      options.open = mode === "record";
      say("");
      renderCaps(); renderKeyForm();
      if (mode === "live" && state === "idle" && dialog.open) loadDestinations();
    }
    function renderTitle(recording) {
      const title=recording ? "Gravar no celular" : "Transmissão ao vivo";
      panelTitle.textContent=title; dialog.setAttribute("aria-label",title);
      dialog.classList.toggle("bls-destination-picker",!recording);
    }
    function renderCaps() {
      if (!alive) return;
      renderDestinationAudio();
      camLabel.classList.toggle("hidden", srcSel.value !== "camera");
      if (!caps) return;
      const recording = isRecordMode();
      const active=LIVE_STATES.includes(state);
      recordFab.classList.toggle("hidden", caps.localRecording !== true || (active && !recordingActive));
      fab.classList.toggle("hidden", active && recordingActive);
      recordingModeLabel.classList.toggle("hidden", caps.localRecording !== true);
      liveTab.setAttribute("aria-pressed",String(!recording));
      recordTab.setAttribute("aria-pressed",String(recording));
      localExplain.classList.toggle("hidden", !recording);
      recordingDeckLabel.classList.toggle("hidden", !recording || caps?.recordingDeck !== true);
      const showFacecam=recording && srcSel.value==="screen" && state==="idle" && facecamPilot;
      facecamLabel.classList.toggle("hidden",!showFacecam);
      facecamHint.classList.toggle("hidden",!showFacecam);
      facecamSource.querySelector('[value="g42"]').disabled=caps.nativeScreenFacecam!==true;
      facecamSource.querySelector('[value="a01"]').disabled=caps.recordingFacecamA01!==true;
      const showLiveFacecam=!recording && srcSel.value==="screen" && state==="idle" &&
        caps.nativeScreenFacecam===true && typeof BobLive.requestFacecamPermission==="function" &&
        typeof BobLive.setFacecamConfig==="function";
      liveFacecamLabel.classList.toggle("hidden",!showLiveFacecam);
      liveFacecamHint.classList.toggle("hidden",!showLiveFacecam);
      liveFacecamSource.disabled=competitiveInput.checked;
      const localIntent=window.BobStudioLocalSceneCamera?.intent?.();
      const localFront=Boolean(localIntent);
      if(!liveFacecamChosen&&showLiveFacecam)liveFacecamSource.value=localFront&&!competitiveInput.checked?localIntent.facing:"off";
      if(!recordFacecamChosen&&showFacecam)facecamSource.value=localFront&&caps.nativeScreenFacecam===true?"g42":"off";
      if(showLiveFacecam)liveFacecamHint.textContent=competitiveInput.checked
        ?"Desative o modo competitivo para usar a câmera deste celular."
        :"Ative a facecam antes de iniciar. Ela continua na live ao trocar de cena.";
      if (!active) renderTitle(recording);
      netNote.textContent=recording ? "Sem internet para carregar as overlays da cena." : "Sem internet no celular. A live tenta reconectar sozinha.";
      for (const el of [pickerHeading,cards,pickerHint,overlayChoice]) el.classList.toggle("hidden",recording);
      optionsSummary.textContent = recording ? "Opções da gravação" : "Opções da transmissão";
      ytBox.classList.toggle("hidden", recording || !targetIds().includes("youtube"));
      if (recording) keyBox.classList.add("hidden");
      goBtn.textContent = recording ? "INICIAR GRAVAÇÃO" : "INICIAR LIVE";
      const available = !recording && caps.competitiveMode === true && srcSel.value === "screen";
      if (!available) competitiveInput.checked = false;
      competitiveLabel.classList.toggle("hidden", !available);
      qualSel.disabled = competitiveInput.checked;
      qualLabel.classList.toggle("hidden", competitiveInput.checked);
      const ram = (caps.ramMb / 1024).toFixed(1).replace(".", ",");
      const weak = caps.tier === "low" || caps.tier === "min";
      capsInfo.textContent = "Aparelho: " + ram + " GB de RAM · recomendado " + caps.recommended +
        (caps.hardware1080p30 ? "" : " (sem encoder 1080p por hardware)") +
        (weak ? " · modo leve: feche outros apps antes de começar." : "") +
        (caps.freeRamMb < 350 ? " Memória livre agora: " + caps.freeRamMb + " MB." : "");
      for (const option of audSel.options) {
        const external = v8Mode(option.value);
        if (external) option.hidden = caps.audioInputManager === true || caps.wiredMixerAudio !== true;
        option.disabled = (external && (caps.audioInputManager === true || caps.wiredMixerAudio !== true)) ||
          (option.value.includes("internal") && !caps.internalAudio);
      }
      if (caps.audioInputManager === true && v8Mode(audSel.value)) {
        audSel.value = audSel.value === "v8+internal" && caps.internalAudio ? "mic+internal" : "mic";
        // Carry forward the old external-only intent, not the old P2 preset.
        if (!migratingExternalAudio) {
          migratingExternalAudio = true;
          externalAudioMigration = plugin("setPreferExternalAudioInput",{enabled:true}).then(()=>{
            prefs.audio=audSel.value; savePrefs();
          });
          externalAudioMigration.catch(()=>{ migratingExternalAudio=false; });
        }
      }
      // Never change a saved V8 selection to the built-in microphone.
      if (!caps.internalAudio && !v8Mode(audSel.value) && audSel.value !== "mic") {
        audSel.value = "mic"; prefs.audio = "mic"; savePrefs();
      }
      wiredMixerHint.classList.toggle("hidden",!v8Mode(audSel.value));
      wiredMixerHint.textContent = caps.wiredMixerDetected === true
        ? "Entrada P2 detectada. O Studio confirma a captura ao iniciar."
        : "Conecte a V8 no P2. O Studio não usa o microfone interno nesse modo.";
      overlayBtn.classList.toggle("hidden", caps.canDrawOverlays || srcSel.value !== "screen" || competitiveInput.checked || (!recording && !overlayToggle.checked));
    }
    async function loadDestinations() {
      if (isRecordMode()) return;
      try {
        const revision = ++loadRevision;
        const data = await api("/api/live/destinations");
        if (!alive || revision !== loadRevision) return;
        maxTargets = Number.isInteger(data.multiTargets) && Number.isInteger(caps?.multiTargets) ?
          Math.max(0, Math.min(data.multiTargets, caps.multiTargets, 20)) : 0;
        profilesAvailable = data.savedRtmpProfiles === true && caps?.savedRtmpProfiles === true;
        destinations = (data.destinations || [])
          .filter(d => (d.id !== "youtube+twitch" || caps?.multistream === true) &&
            (d.id !== "custom" || !profilesAvailable || d.keyMasked));
        if (profilesAvailable) {
          destinations.push(...(data.presets || []).map(d => ({...d, id:"rtmp:"+d.id, presetId:d.id, auto:false})));
          destinations.push({id:"rtmp-new", name:"Adicionar RTMP personalizado", auto:false, ready:false});
        }
        destSel.replaceChildren(...destinations.map(d => el("option", {value:d.id},d.name)));
        destSel.value = destinations.some(d => d.id === prefs.destination) ? prefs.destination
          : destinations.some(d => d.id === "youtube" && d.ready) ? "youtube"
          : destinations.find(d => d.ready && d.id !== "youtube+twitch")?.id || "youtube";
        if (maxTargets) {
          const initial = prefs.selectedDestinations ??
            (destSel.value === "youtube+twitch" ? ["youtube","twitch"] : [destSel.value]);
          selectedTargets.clear();
          for (const id of initial) {
            if (selectedTargets.size < maxTargets && destinations.some(d => d.id === id && d.ready)) selectedTargets.add(id);
          }
        }
        plainRtmpConsent.checked = false;
        renderDestinationCards();
        renderKeyForm();
      } catch (e) { if (!isRecordMode()) say("Não foi possível carregar os destinos: " + e.message, "err"); }
    }
    function chooseDestination(id) {
      const clicked = id;
      if (maxTargets) {
        const row = destinations.find(d => d.id === id);
        if (row?.ready) {
          if (selectedTargets.has(id)) selectedTargets.delete(id);
          else if (selectedTargets.size < maxTargets) selectedTargets.add(id);
          prefs.selectedDestinations = [...selectedTargets];
        }
        plainRtmpConsent.checked = false;
        destSel.value = id; prefs.destination = id; savePrefs();
        renderDestinationCards(clicked); renderKeyForm();
        return;
      }
      const previously = destSel.value;
      const dual = destinations.find(d=>d.id === "youtube+twitch" && d.ready);
      if (dual && ["youtube","twitch"].includes(id)) {
        if (previously === dual.id) id = id === "youtube" ? "twitch" : "youtube";
        else if (["youtube","twitch"].includes(previously) && previously !== id) id = dual.id;
      }
      destSel.value=id; prefs.destination=id; savePrefs();
      renderDestinationCards(clicked); renderKeyForm();
    }
    function renderDestinationCards(restoreFocus) {
      const current = destSel.value;
      cards.replaceChildren(...destinations.filter(d => d.id !== "youtube+twitch").map(d => {
        const selected = maxTargets ? selectedTargets.has(d.id)
          : d.id === current || (current === "youtube+twitch" && ["youtube","twitch"].includes(d.id));
        const icon = {youtube:"▶",twitch:"▣",kick:"K"}[d.id] || (d.id === "rtmp-new" ? "+" : "↗");
        const label = d.id === "rtmp-new" ? "Adicionar" : d.presetId || (d.id === "custom" && d.ready) ? "Salvo"
          : d.ready ? "Conectado" : "Configurar";
        return el("button",{type:"button",class:"dst-card","data-destination":d.id,"aria-pressed":String(selected),
            onclick:()=>chooseDestination(d.id)},
          el("span",{class:"dst-icon","aria-hidden":"true","data-kind":d.id},icon),
          el("span",{class:"dst-name"},d.name),el("span",{class:"dst-badge"},selected ? label+" ✓" : label));
      }));
      pickerHint.textContent = maxTargets
        ? (selectedTargets.size + (selectedTargets.size === 1 ? " destino selecionado. " : " destinos selecionados. ") +
          "Marque Twitch, YouTube e RTMPs salvos em qualquer combinação. Cada destino extra aumenta o upload.")
        : "Você pode combinar YouTube e Twitch quando o multistream estiver disponível neste APK.";
      if (restoreFocus) Array.from(cards.children).find(c => c.dataset.destination === restoreFocus)?.focus();
    }
    function renderKeyForm() {
      renderDestinationAudio();
      const plainRows = selectedRows().filter(d => isPlainRtmp(d.ingestUrl));
      multiConsent.classList.toggle("hidden", isRecordMode() || !maxTargets || !plainRows.length);
      if (maxTargets) {
        if (plainRtmpConsent.parentElement !== multiConsent) multiConsent.prepend(plainRtmpConsent);
        plainRtmpNote.textContent = " Autorizo RTMP sem criptografia para: " + plainRows.map(d=>d.name).join(", ") +
          ". A chave, o áudio e o vídeo trafegam sem criptografia.";
      }
      if (isRecordMode()) { keyBox.classList.add("hidden"); ytBox.classList.add("hidden"); return; }
      const d = destinations.find((x) => x.id === destSel.value);
      ytBox.classList.toggle("hidden", !targetIds().includes("youtube"));
      keyBox.classList.toggle("hidden", !d || d.auto);
      if (!d) return;
      plainRtmpConsent.checked = false;
      if (d.auto) { say(d.hint, d.ready ? "" : "warn"); return; }
      say("");
      ingestIn.value = d.ingestUrl || "";
      plainRtmpConsent.checked = false;
      keyIn.value = "";
      keyInfo.textContent = d.keyMasked ? "Chave salva: " + d.keyMasked + ". Cole outra só se quiser trocar."
        : destSel.value === "kick" ? "No Kick: Configurações → Stream URL & Key. Cole a URL e a chave."
        : destSel.value === "twitch" ? "Na Twitch: Painel do criador → Configurações → Transmissão → Chave primária."
        : "Cole a URL RTMPS ou RTMP e a chave do serviço. Prefira RTMPS.";
      const isProfile = d.presetId || d.id === "rtmp-new";
      const saveBtn = el("button", { type: "button" }, isProfile ? "SALVAR DESTINO" : "SALVAR CHAVE");
      const delBtn = el("button", { type: "button", disabled: !d.keyMasked }, isProfile ? "REMOVER DESTINO" : "APAGAR");
      saveBtn.addEventListener("click", () => guarded(saveBtn, saveKey));
      delBtn.addEventListener("click", () => guarded(delBtn, removeKey));
      const editor = el("div",{style:"display:grid;gap:8px"},
        el("label", { class: destSel.value === "twitch" ? "hidden" : "" }, "URL do servidor", ingestIn),
        el("label", {}, "Chave", keyIn), keyInfo, el("div", { class: "row" }, saveBtn, delBtn));
      if (isProfile) {
        presetName.value = d.presetId ? d.name : "";
        editor.prepend(el("label", {}, "Nome do destino", presetName));
      }
      keyBox.replaceChildren(d.ready ? el("details",{class:"picker-options"},
        el("summary",{},d.id === "twitch" ? "Opções da chave manual" : "Editar destino"),editor) : editor);
      if (d.id === "twitch") {
        if (d.automaticReady) {
          keyBox.append(el("p", { class: "note" }, "Transmissão autorizada pela conta Twitch. Você não precisa colar a chave."));
        } else if (window.BobLostStudioOpenConnections && window.startStudioNativeAuth) {
          const authorize = el("button", { type: "button" }, "AUTORIZAR TRANSMISSÃO EM CONEXÕES");
          authorize.addEventListener("click", () => {
            dialog.close();
            window.BobLostStudioOpenConnections({twitchBroadcast:true});
          });
          keyBox.prepend(authorize);
        }
      }
      if (!maxTargets && d.ready && isPlainRtmp(d.ingestUrl)) {
        keyBox.append(el("label", {}, plainRtmpConsent, " Autorizo esta live via RTMP: a chave e o áudio/vídeo trafegam sem criptografia."));
      }
    }
    async function saveKey() {
      const d = destinations.find(row => row.id === destSel.value);
      const isProfile = d?.id === "rtmp-new" || !!d?.presetId;
      const body = isProfile ? {name:presetName.value.trim(), ...(d.presetId ? {id:d.presetId} : {})} : {platform:destSel.value};
      if (isProfile && !body.name) throw new Error("Dê um nome para esse destino.");
      const ingestUrl = ingestIn.value.trim();
      if (ingestUrl && !/^rtmps?:\/\//.test(ingestUrl)) {
        throw new Error("Use uma URL que comece com rtmps:// ou rtmp://.");
      }
      if (isPlainRtmp(ingestUrl) && caps?.manualRtmp !== true) {
        throw new Error("Atualize o APK do Studio para usar RTMP. Esta versão aceita apenas RTMPS.");
      }
      if (ingestUrl) body.ingestUrl = ingestUrl;
      if (keyIn.value.trim()) body.streamKey = keyIn.value.trim();
      const saved = await api(isProfile ? "/api/live/rtmp-profiles" : "/api/live/destinations", { method:"POST",body:JSON.stringify(body) });
      if (isProfile && saved.id) {
        prefs.destination = "rtmp:"+saved.id;
        if (maxTargets) prefs.selectedDestinations = [...new Set([...selectedTargets,prefs.destination])].slice(0,maxTargets);
        savePrefs();
      }
      keyIn.value = ""; await loadDestinations();
      say(isPlainRtmp(ingestUrl) ? "Destino RTMP salvo. Confirme o aviso antes de iniciar." : "Chave salva com segurança.");
    }
    async function removeKey() {
      const d = destinations.find(row => row.id === destSel.value);
      if (d?.presetId && !window.confirm("Remover este destino salvo e sua chave?")) return;
      await api(d?.presetId ? "/api/live/rtmp-profiles/"+encodeURIComponent(d.presetId)
        : "/api/live/destinations/"+encodeURIComponent(destSel.value), {method:"DELETE"});
      await loadDestinations(); say(d?.presetId ? "Destino removido." : "Chave apagada.");
    }

    // ------------------------------------------------------------ live
    function releaseWebMedia(source, keepOverlayCamera = true) {
      const detail = { keepCamera: keepOverlayCamera && source === "screen", hasCameraLayer: false };
      window.dispatchEvent(new CustomEvent("bls-live-release-media", { detail }));
      hasCameraLayer = detail.hasCameraLayer;
      document.documentElement.classList.add("bls-native-live"); // o Studio pausa prévias pesadas
      return (async()=>{ // wait for any pending Web camera request to unwind before native owns hardware
        for(let i=0;i<12&&!detail.keepCamera&&detail.cameraOpening?.();i++)await new Promise(r=>later(r,150));
        if(!detail.keepCamera&&detail.cameraOpening?.())throw new Error("A câmera anterior ainda está sendo liberada. Tente novamente quando concluir.");
        await new Promise(r=>later(r,400));
      })();
    }
    function restoreWebMedia() {
      document.documentElement.classList.remove("bls-native-live");
      window.dispatchEvent(new CustomEvent("bls-live-restore-media"));
    }

    async function requireLocalFacecamPermission(deniedMessage="Permita a câmera deste celular ou inicie sem a facecam.") {
      const permission=await plugin("requestFacecamPermission",undefined,120_000);
      if(permission?.granted!==true)throw new Error(deniedMessage);
      for(let i=0; !document.hasFocus()&&i<12; i++)await new Promise(resolve=>later(resolve,150));
      if(!document.hasFocus())throw new Error("Volte para o Studio neste celular para ativar a facecam.");
    }

    function requireScreenComposition(source, overlays) {
      const detail={hasScreenLayer:false,hasVideoFilters:false};
      window.dispatchEvent(new CustomEvent("bls-live-check-screen-composition",{detail}));
      if(detail.hasVideoFilters){
        if(caps?.sourceVideoFilters!==true)throw new Error("Atualize o APK para usar filtros de vídeo ou desative os filtros.");
        if(!overlays)throw new Error("Para usar filtros de vídeo, ligue as overlays e desligue o modo competitivo.");
      }
      if(source!=="screen"||!detail.hasScreenLayer)return detail.hasVideoFilters;
      if(caps?.screenComposition!==true)throw new Error("Atualize o APK para redimensionar a captura de tela; ou retire a geometria da captura para usar tela cheia.");
      if(!overlays)throw new Error("Para usar a geometria da captura, ligue as overlays e desligue o modo competitivo.");
      return detail.hasVideoFilters;
    }

    async function confirmNativeStart(kind="live") {
      // The native bridge may acknowledge start before a WebView event becomes
      // visible (or the event may be lost during Android permission screens).
      // Reconcile with the local service, never send a second start request.
      if(!alive || LIVE_STATES.includes(state))return;
      const mediaReleased=()=>document.documentElement.classList.contains("bls-native-live");
      if(lastNativeError&&!mediaReleased())return; // error followed by confirmed idle
      try{
        for(let attempt=0;attempt<3;attempt++){
          const status=await plugin("getStatus");
          if(!alive || LIVE_STATES.includes(state))return;
          if(lastNativeError&&!mediaReleased())return;
          if(LIVE_STATES.includes(status?.state) || status?.state==="error"){
            applyState(status);
            if(LIVE_STATES.includes(state))return;
          }else if(status?.state==="idle" && (lastNativeError || attempt===2)){
            // Restore the Web input only on a definitive idle confirmation;
            // give low-RAM Android devices time to publish STARTING first.
            if(lastNativeError)applyState(status);
            else{
              if(mediaReleased())restoreWebMedia();
              say("O Android não confirmou o início da "+kind+". Confira as permissões e tente novamente.","err");
            }
            return;
          }
          if(attempt<2)await new Promise(resolve=>later(resolve,attempt===0?1000:2000));
        }
      }catch{
        if(!alive || LIVE_STATES.includes(state) || lastNativeError)return;
      }
      // Status unavailable: do not claim failure or reopen Web mic/camera while
      // the native service might still be capturing. Never retry automatically.
      if(!lastNativeError)say("O Android não respondeu com o estado da "+kind+". Volte ao app para conferir antes de tentar novamente.","err");
    }

    async function goLive() {
      const chosen = maxTargets ? selectedRows() : destinations.filter(x => x.id === destSel.value);
      const d = chosen[0];
      if (!d?.ready || chosen.some(row => !row.ready)) {
        say(maxTargets ? "Marque pelo menos um destino pronto para transmitir." :
          d?.auto ? d.hint : "Salve a chave desse destino primeiro.", "warn"); return;
      }
      if (!navigator.onLine) { say("Sem internet no celular.", "err"); return; }
      const plainRtmp = chosen.some(row => isPlainRtmp(row.ingestUrl));
      const multiple = chosen.length > 1;
      const route = multiple ? {destination:"multi", targets:chosen.map(row=>row.id)}
        : {destination:d.presetId ? "custom" : d.id, ...(d.presetId ? {presetId:d.presetId} : {})};
      if (plainRtmp && caps?.manualRtmp !== true) { say("Atualize o APK do Studio para usar RTMP.", "warn"); return; }
      if (plainRtmp && !plainRtmpConsent.checked) { say("Confirme o uso de RTMP sem criptografia antes de iniciar.", "warn"); return; }
      plainRtmpConsent.checked = false;
      activeTargetNames.clear();
      for (const row of chosen) activeTargetNames.set(row.id,row.name);
      await guarded(goBtn, async () => {
        lastNativeError="";
        goBtn.textContent="PREPARANDO…";
        try {
          const source = srcSel.value;
          const competitive = caps?.competitiveMode === true && source === "screen" && competitiveInput.checked;
          say("Preparando…");
          activeOverlay = !competitive && overlayToggle.checked;
          const requireSourceFilters=requireScreenComposition(source,activeOverlay);
          await requireWiredMixer();
          const localIntent=window.BobStudioLocalSceneCamera?.intent?.();
          const manualFacing=liveFacecamChosen?liveFacecamSource.value:null;
          let sceneCamera=!competitive&&activeOverlay&&source==="screen"&&caps?.nativeSceneCamera===true
            ?(manualFacing===null?localIntent:["front","back"].includes(manualFacing)?{...localIntent,facing:manualFacing}:null):null;
          if(!competitive&&activeOverlay&&source==="screen"&&["front","back"].includes(manualFacing)&&!sceneCamera)
            throw new Error("Atualize o APK para usar a câmera deste celular na cena.");
          let facecamFacing=sceneCamera?.facing||null;
          let facecamRequested=false, mediaReleased=false;
          liveFacecamFacing=null;
          try {
            if(facecamFacing){
              try{await requireLocalFacecamPermission();}
              catch(error){
                if(!sceneCamera||liveFacecamChosen)throw error;
                sceneCamera=null;facecamFacing=null;
                say("Câmera da cena indisponível; iniciando a live sem ela.","warn");
              }
            }
            mediaReleased=true;
            // Older bridges cannot acquire a native scene camera. Keep their existing
            // authorized browser publisher for overlays; never retain it if Android
            // owns the camera or the new native scene pipeline is available.
            await releaseWebMedia(source,activeOverlay&&caps?.nativeSceneCamera!==true&&!facecamFacing);
            if(facecamFacing){
              facecamRequested=true;
              try{
                await plugin("setFacecamConfig",{enabled:true,facing:facecamFacing,...(sceneCamera?{sceneCamera:true,captureEnabled:sceneCamera.captureEnabled!==false,...(sceneCamera.placement?{placement:sceneCamera.placement}:{})}:{})});
                liveFacecamFacing=facecamFacing;liveSceneCamera=Boolean(sceneCamera);
              }catch(error){
                if(!sceneCamera||liveFacecamChosen)throw error;
                try{await plugin("setFacecamConfig",{enabled:false});}catch{}
                facecamRequested=false;sceneCamera=null;facecamFacing=null;
                say("Não foi possível abrir a câmera da cena; a live continua.","warn");
              }
            }
            // Sem prazo curto: o Android pode mostrar pedidos de permissão e de captura de tela.
            const res = await plugin("start", {
              apiBase: location.origin, ...(activeOverlay ? {overlayUrl:overlayUrl(source,sceneCamera?"scene":facecamFacing?"g42":"off")} : {}),
              ...route,
              title: titleIn.value.trim(), privacy: privSel.value, quality: competitive ? "480p" : qualSel.value,
              source, audio: audSel.value, cameraFacing: camSel.value, competitive, requireSourceFilters,
              // Modo Tela com facecam: 24 fps deixa o rosto fluido; sem ela, 15 fps. O Android limita pelo aparelho.
              overlayFps: source === "screen" && (hasCameraLayer||sceneCamera) ? 24 : 15,
              autoRestore: false, ...(plainRtmp ? { allowPlainRtmp: true } : {}),
            }, 180_000);
            if (res?.audio === "mic" && audSel.value !== "mic") say("Sem permissão de captura: seguindo só com o microfone.", "warn");
            await confirmNativeStart();
          } catch (e) {
            liveFacecamFacing=null;
            if(facecamRequested)try{await plugin("setFacecamConfig",{enabled:false});}catch{}
            if(mediaReleased)restoreWebMedia();
            throw e;
          }
        }finally{goBtn.textContent=isRecordMode()?"INICIAR GRAVAÇÃO":"INICIAR LIVE";}
      });
    }
    async function recordLocally() {
      if (!navigator.onLine) { say("Conecte à internet para carregar as overlays. A gravação não abre uma live.", "warn"); return; }
      if (srcSel.value === "screen" && !caps?.canDrawOverlays) {
        say("Permita a overlay com o app minimizado para gravar o jogo com as cenas do Studio.", "warn");
        return;
      }
      await guarded(goBtn, async () => {
        const source = srcSel.value;
        lastNativeError="";
        say("Preparando a gravação…");
        const requireSourceFilters=requireScreenComposition(source,true);
        const localIntent=window.BobStudioLocalSceneCamera?.intent?.();
        const selected=facecamPilot&&source==="screen"&&recordFacecamChosen?facecamSource.value:"off";
        let sceneCamera=source==="screen"&&caps?.nativeSceneCamera===true
          ?(!recordFacecamChosen?localIntent:selected==="g42"?{...localIntent,facing:localIntent?.facing||"front"}:null):null;
        if(selected==="g42"&&!sceneCamera)throw new Error("Atualize o APK para usar a câmera deste celular na cena.");
        const chosen=sceneCamera?"g42":selected;
        let mode=chosen==="g42"&&caps?.nativeScreenFacecam===true ? "g42" :
          chosen==="a01"&&caps?.recordingFacecamA01===true ? "a01" : "off";
        if(mode!==chosen)throw new Error("Atualize o Studio para usar essa facecam.");
        await requireWiredMixer();
        let armed=false;
        try {
          if(mode==="g42"){
            try{await requireLocalFacecamPermission("Permita a câmera neste aparelho ou selecione outra fonte.");}
            catch(error){
              if(!sceneCamera||recordFacecamChosen)throw error;
              mode="off";sceneCamera=null;
              say("Câmera da cena indisponível; iniciando a gravação sem ela.","warn");
            }
          }
          if(mode==="g42"){
            if(!sceneCamera)window.dispatchEvent(new Event("bls-native-facecam-release-web"));
            // For the scene hand-off, release the single browser producer before arming Android.
            if(sceneCamera)await releaseWebMedia(source,false);
            try{
              await plugin("setFacecamConfig",{enabled:true,facing:sceneCamera?.facing||"front",...(sceneCamera?{sceneCamera:true,captureEnabled:sceneCamera.captureEnabled!==false,...(sceneCamera.placement?{placement:sceneCamera.placement}:{})}:{})});
              armed=true;
            }catch(error){
              if(!sceneCamera||recordFacecamChosen)throw error;
              try{await plugin("setFacecamConfig",{enabled:false});}catch{}
              mode="off";sceneCamera=null;
              say("Câmera da cena indisponível; a gravação continua.","warn");
            }
          }else if(caps?.nativeScreenFacecam===true){
            await plugin("setFacecamConfig",{enabled:false});
          }
          if(!sceneCamera)await releaseWebMedia(source,mode==="off"&&caps?.nativeSceneCamera!==true);
          await plugin("startRecording", {
            requireSourceFilters, recordingDeck: caps?.recordingDeck === true && recordingDeckInput.checked,
            ...(mode==="a01"?{recordingFacecamA01:true}:{}),
            apiBase: location.origin, overlayUrl: overlayUrl(source,sceneCamera?"scene":mode), source, audio: audSel.value,
            cameraFacing: camSel.value, quality: qualSel.value, overlayFps: source === "screen" && (hasCameraLayer||mode==="a01") ? 24 : 15,
          }, 180_000);
          await confirmNativeStart("gravação");
          if(mode==="a01"&&LIVE_STATES.includes(state))say("No outro celular, deixe o Deck aberto e ative a câmera de lá.");
        } catch (e) {
          if(armed)try{await plugin("setFacecamConfig",{enabled:false});}catch{}
          restoreWebMedia(); throw e;
        }
      });
    }
    function stopLive() { return guarded(stopBtn, () => plugin("stop", { reason: "user" }, 15_000)); }
    function switchSource() {
      return guarded(swapBtn, async () => {
        const next = swapBtn.dataset.source === "screen" ? "camera" : "screen";
        requireScreenComposition(next,activeOverlay);
        if (next === "camera") await releaseWebMedia("camera", activeOverlay);
        render(await plugin("setSource", {source:next,
          ...(activeOverlay ? {overlayUrl:overlayUrl(next,next==="screen"&&liveFacecamFacing?"g42":"off")} : {})},120_000));
      });
    }

    const LIVE_STATES = ["starting", "live", "reconnecting", "adjusting", "recording", "stopping"];
    const FAB_TEXT = { live: "AO VIVO", starting: "CONECTANDO…", reconnecting: "RECONECTANDO…", adjusting: "AJUSTANDO…", recording: "GRAVANDO NO CELULAR", stopping: "ENCERRANDO…" };

    function render(s) {
      if (!alive) return;
      const live = LIVE_STATES.includes(state);
      fab.classList.toggle("live", live);
      recordingActive=live && (s?.recording===true || state==="recording" || (s?.recording==null && recordingActive));
      if(s || !recordingActive)stopFacecamBtn.classList.toggle("hidden",!recordingActive||
        !(s?.recordingFacecamA01===true||["armed","opening","active"].includes(s?.facecamState)));
      fabText.textContent = live && !recordingActive ? (FAB_TEXT[state] || "Ao vivo") : "Transmitir ao vivo";
      recText.textContent = recordingActive ? (state==="stopping" ? "Salvando gravação…" : "Gravação em andamento") : "Gravar no celular";
      fab.classList.toggle("hidden",recordingActive);
      recordFab.classList.toggle("hidden",caps?.localRecording!==true || (live && !recordingActive));
      renderTitle(live ? recordingActive : isRecordMode());
      setup.classList.toggle("hidden", live);
      liveBox.classList.toggle("hidden", !live);
      if(s)destinationAudio = s.destinationAudio || null;
      renderDestinationAudio();
      if (!s) return;
      if (typeof s.overlayEnabled === "boolean") activeOverlay = s.overlayEnabled;
      if(typeof s.facecamSceneCamera==="boolean")liveSceneCamera=s.facecamSceneCamera;
      if(s.facecamState)window.dispatchEvent(new CustomEvent("bls-native-facecam-status",{detail:s.facecamState}));
      if(!recordingActive&&live&&s.source==="screen"&&["front","back"].includes(s.facecamFacing) &&
        ["armed","opening","active","disabled","unavailable"].includes(s.facecamState))liveFacecamFacing=s.facecamFacing;
      const facecamVisible=live&&!recordingActive&&s.source==="screen"&&s.competitive!==true&&Boolean(liveFacecamFacing);
      liveFacecamControl.classList.toggle("hidden",!facecamVisible);
      if(facecamVisible){
        const enabled=["armed","opening","active"].includes(s.facecamState);
        changeLiveFacecam.disabled=s.facecamState==="disabled";
        changeLiveFacecam.dataset.active=enabled?"1":"0";
        changeLiveFacecam.textContent=s.facecamState==="disabled"?"Ligue pelo Deck":enabled?"Desligar facecam":"Ligar facecam";
        liveFacecamStatus.textContent=s.facecamState==="active"?"Facecam ativa":
          enabled?"Abrindo a facecam…":s.facecamState==="unavailable"?"Facecam indisponível":s.facecamState==="disabled"?"Captura desligada pelo Deck":"Facecam desligada";
      }
      const outputLabels = { connecting: "conectando", live: "envio ativo", reconnecting: "reconectando", failed: "sem conexão" };
      const defaults = { youtube:"YouTube", twitch:"Twitch", kick:"Kick", custom:"RTMP personalizado" };
      const outputs = Object.entries(s.outputs || {}).flatMap(([id, output], i) => {
        const label = activeTargetNames.get(id) || destinations.find(d=>d.id===id)?.name || defaults[id] || "RTMP " + (i + 1);
        return outputLabels[output] ? [label + ": " + outputLabels[output]] : [];
      });
      dualStatus.classList.toggle("hidden", !live || outputs.length < 2);
      const statusText = live && outputs.length >= 2 ? outputs.join(" · ") : "";
      if (dualStatus.textContent !== statusText) dualStatus.textContent = statusText;
      muteBtn.dataset.muted = s.muted ? "1" : "0";
      muteBtn.textContent = s.muted ? "DESMUTAR" : "MUTAR";
      const recording = s.recording === true || state === "recording";
      rateTxt.classList.toggle("hidden", recording);
      stopBtn.textContent = recording ? "PARAR GRAVAÇÃO" : "ENCERRAR LIVE";
      swapBtn.classList.toggle("hidden", recording || s.competitive === true);
      swapBtn.dataset.source = s.source;
      swapBtn.textContent = s.source === "screen" ? "TROCAR PARA CÂMERA" : "TROCAR PARA TELA";
      flipBtn.classList.toggle("hidden", s.source !== "camera");
      if (s.quality) qTxt.textContent = s.quality;
      overlayBackBtn.classList.toggle("hidden", s.competitive === true || !s.overlaySuspended);
      if (!s.downgradedFrom) { restorable = null; restoreBtn.classList.add("hidden"); }
      if (s.watchUrl) {
        watch.href = s.watchUrl;
        watch.textContent = "Abrir a live no destino";
        watch.classList.remove("hidden");
      } else watch.classList.add("hidden");
    }
    function tick() {
      const sec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
      const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, ss = sec % 60;
      timeTxt.textContent = (h ? h + ":" : "") + String(m).padStart(2, "0") + ":" + String(ss).padStart(2, "0");
    }
    function startClock(at) {
      startedAt = at || startedAt || Date.now();
      if (clock) return;
      clock = every(tick, 1000);
      tick();
    }
    function stopClock() { if (clock) clearInterval(clock); clock = null; startedAt = 0; }

    function applyState(s) {
      lastEventAt = Date.now();
      if (!s || typeof s.state !== "string") return;
      if (s.state === "error") { lastNativeError=s.message||"O Android informou um erro de captura."; say(lastNativeError, "err"); return; }
      const was = state; state = s.state;
      window.dispatchEvent(new CustomEvent("bls-native-live-active",{detail:LIVE_STATES.includes(state)}));
      if (s.message) say(s.message);
      if (state === "recording") { lastNativeError=""; startClock(s.startedAt); say(""); }
      if (state === "live") { lastNativeError=""; startClock(s.startedAt); if (was !== "live" && was !== "adjusting") say(""); }
      if (state === "idle") {
        if(was !== "idle" || (lastNativeError && document.documentElement.classList.contains("bls-native-live"))){
          stopClock(); restoreWebMedia(); restorable = null; liveFacecamFacing=null;
        }
        // Explicit native error wins over the generic idle acknowledgement,
        // including when startup failed before the first STARTING event.
        if (lastNativeError) say(lastNativeError,"err");
        else if (!s.message && !isRecordMode() && LIVE_STATES.includes(was) && was !== "starting" && was !== "recording") say("Live encerrada.");
      }
      render(s);
    }

    /** Pergunta o estado ao Android (volta do segundo plano, internet de volta, eventos sumiram). */
    function resync() {
      if (resyncing) return resyncing;
      resyncing = plugin("getStatus").then(applyState).catch(() => {
        if (LIVE_STATES.includes(state)) say("Sem resposta do app. Se a live travou, toque em ENCERRAR LIVE.", "warn");
      }).finally(() => { resyncing = null; });
      return resyncing;
    }

    // ------------------------------------------------------------ listeners do plugin (removidos no unmount)
    const handles = [];
    const listen = (name, fn) => {
      const guardedFn = (data) => { if (alive) { lastEventAt = Date.now(); try { fn(data || {}); } catch { console.warn("[bls-live] falha ao tratar evento do app"); } } };
      const h = Promise.resolve(BobLive.addListener(name, guardedFn)).catch(() => null);
      handles.push(h);
    };
    disposers.push(() => handles.forEach((h) => h.then((x) => x?.remove?.()).catch(() => {})));

    listen("liveState", applyState);
    listen("liveStats", (s) => {
      if (typeof s.bitrate === "number") rateTxt.textContent = Math.round(s.bitrate / 1000) + " kbps";
      if (s.quality) qTxt.textContent = s.quality;
    });
    listen("liveWarning", (w) => say(w.message, "warn"));
    listen("liveQualityRestorable", (r) => {
      restorable = r;
      restoreBtn.textContent = "VOLTAR PARA " + String(r.label || "").toUpperCase();
      restoreBtn.classList.remove("hidden");
    });

    // ------------------------------------------------------------ desconexão / volta
    const onOnline = () => { netNote.classList.add("hidden"); resync(); if (state === "idle" && dialog.open) loadDestinations(); };
    const onOffline = () => netNote.classList.remove("hidden");
    on(window, "bls-platform-oauth-result", event => {
      if (event.detail?.platform === "twitch" && event.detail?.result === "connected" && state === "idle" && dialog.open) loadDestinations();
    });
    on(window, "online", onOnline);
    on(window, "offline", onOffline);
    on(document, "visibilitychange", () => { if (document.visibilityState === "visible") resync(); });
    if (!navigator.onLine) onOffline();
    every(() => { if (LIVE_STATES.includes(state) && Date.now() - lastEventAt > STALE_EVENTS_MS) resync(); }, 5_000);

    async function openPanel(next) {
      if (!dialog.open) {if(inlineSetup&&typeof dialog.show==="function")dialog.show();else dialog.showModal();}
      await loadCaps();
      if (!alive || !dialog.open) return;
      if (state === "idle") selectMode(next);
    }

    resync();
    loadCaps();

    return {
      dashboardConfiguration() {
        return {quality:qualSel.selectedOptions[0]?.textContent||"",
          destinations:selectedRows().map(row=>String(row.name||"").slice(0,60)).filter(Boolean)};
      },
      destroy() {
        if (!alive) return;
        alive = false;
        stopClock();
        timers.forEach(clearTimeout); timers.clear();
        while (disposers.length) { try { disposers.pop()(); } catch {} }
      },
    };
  }

  function mount() {
    if (instance) return true;
    const roomKey = roomKeyFromPath();
    const BobLive = window.Capacitor?.Plugins?.BobLive;
    if (!roomKey || !BobLive || !document.body) return false;
    instance = createInstance(roomKey, BobLive);
    return true;
  }
  function unmount() {
    if (!instance) return;
    instance.destroy();
    instance = null;
    document.getElementById(STYLE_ID)?.remove();
  }

  window.BobLiveUI = Object.freeze({ mount, unmount, dashboardConfiguration:()=>instance?.dashboardConfiguration(), get mounted() { return Boolean(instance); } });
  // A live nativa continua no serviço Android; desmontar o painel não encerra a transmissão.
  window.addEventListener("pagehide", unmount);
  window.addEventListener("pageshow", () => mount());
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => mount(), { once: true });
  else mount();
})();
