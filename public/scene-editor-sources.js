(function (global) {
  "use strict";

  /** @typedef {'idle'|'loading'|'ready'|'embedded'|'paused'|'error'} SourceState */
  /** @typedef {{state: SourceState, message: string}} SourceStatus */
  /**
   * @typedef {Object} SceneSource
   * @property {string} id
   * @property {string} type
   * @property {string} [name]
   * @property {string} [src]
   * @property {string} [cameraDeviceId]
   * @property {'user'|'environment'} [facingMode]
   * @property {boolean} [mirror]
   * @property {'contain'|'cover'|'fill'} [fit]
   * @property {number} [viewportWidth]
   * @property {number} [viewportHeight]
   * @property {number} [width]
   * @property {number} [height]
   * @property {string} [text]
   * @property {string} [color]
   * @property {number} [fontSize]
   */
  /**
   * @typedef {Object} SourceEntry
   * @property {HTMLElement} host
   * @property {HTMLElement} shell
   * @property {HTMLElement} placeholder
   * @property {SceneSource} source
   * @property {string} kind
   * @property {string} key
   * @property {boolean} portrait
   * @property {SourceStatus} status
   * @property {HTMLElement|null} media
   * @property {MediaStream|null} stream
   * @property {number} generation
   * @property {number} timeout
   * @property {ResizeObserver|null} observer
   */

  function httpsUrl(source) {
    try {
      const url = new global.URL(source);
      return url.protocol === "https:" && !url.username && !url.password ? url : null;
    } catch { return null; }
  }

  function imageUrl(source) {
    if (httpsUrl(source)) return source;
    return typeof source === "string" && source.length <= 700000 &&
      /^data:image\/(?:gif|png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(source) ? source : "";
  }

  function dimension(value, fallback) {
    return Math.min(4096, Math.max(1, Math.round(Number.isFinite(+value) && +value > 0 ? +value : fallback)));
  }

  /** Layout the widget against logical pixels, not the phone's editor zoom. */
  function widgetViewport(source, portrait = false) {
    return {
      width: dimension(source.viewportWidth, (portrait ? 1080 : 1920) * (Number(source.width) || 30) / 100),
      height: dimension(source.viewportHeight, (portrait ? 1920 : 1080) * (Number(source.height) || 20) / 100)
    };
  }

  function applyOwnedTransparency(frame, url) {
    if (url.origin !== global.location.origin) return false;
    try {
      const child = frame.contentDocument;
      if (!child || child.location.origin !== global.location.origin || !child.body) return false;
      for (const root of child.querySelectorAll("html,body,#root,#app")) {
        // Keep animation, authored imagery, gradients, box-shadows and QR modules.
        root.style.setProperty("background-color","transparent","important");
        root.style.setProperty("color-scheme","light","important");
      }
      return true;
    } catch { return false; }
  }

  /**
   * @param {HTMLIFrameElement} frame
   * @param {string} source
   * @param {{inert?:boolean}} [options]
   */
  function configureWidgetFrame(frame, source, {inert = true} = {}) {
    const url = httpsUrl(source);
    if (!url) return null;
    const sameOrigin = url.origin === global.location.origin;
    frame.referrerPolicy = "no-referrer";
    // Never grant both allow-scripts and allow-same-origin. An external URL may redirect
    // into the studio's origin, so the original URL alone is not a trust boundary.
    frame.setAttribute("sandbox", sameOrigin ? "allow-same-origin" : "allow-scripts");
    frame.setAttribute("allow","autoplay; camera 'none'; microphone 'none'; geolocation 'none'");
    frame.setAttribute("allowtransparency","true");
    Object.assign(frame.style,{backgroundColor:"transparent",colorScheme:"light",border:"0"});
    if (inert) {
      frame.tabIndex = -1;
      frame.style.pointerEvents = "none";
    }
    return url;
  }

  /**
   * Create a source host independent from the selection/gizmo. Use one manager per editor.
   * @param {{onStatus?:(id:string,status:SourceStatus)=>void, loadTimeout?:number}} [options]
   */
  function createManager({onStatus = () => {}, loadTimeout = 12000} = {}) {
    const doc = global.document;
    /** @type {Map<string,SourceEntry>} */
    const entries = new Map();
    let destroyed = false, away = false;

    function status(entry, state, message = "") {
      if (entry.status.state === state && entry.status.message === message) return;
      entry.status = {state, message};
      entry.shell.dataset.status = state;
      entry.placeholder.textContent = message;
      entry.placeholder.hidden = state === "ready" || state === "embedded" || !message;
      // Only camera controls themselves can request permission; no media auto-start via mounted layers.
      onStatus(entry.source.id, {...entry.status});
    }

    function detachMedia(entry) {
      entry.filterBinding?.dispose();entry.filterBinding=null;
      global.clearTimeout(entry.timeout);
      entry.timeout = 0;
      entry.generation++;
      entry.observer?.disconnect();
      entry.observer = null;
      entry.stream?.getTracks().forEach(track => track.stop());
      entry.stream = null;
      if (entry.media?.tagName === "VIDEO") entry.media.srcObject = null;
      entry.media?.remove();
      entry.media = null;
    }

    function removeEntry(id) {
      const entry = entries.get(id);
      if (!entry) return;
      entries.delete(id);
      detachMedia(entry);
      entry.shell.remove();
    }

    function putMedia(entry, node) {
      entry.media = node;
      entry.shell.prepend(node);
      return node;
    }

    function cameraSelection(source) {
      const id = source.cameraDeviceId;
      return id && id !== "default" ? {deviceId:{exact:id}} : {facingMode:source.facingMode === "environment" ? "environment" : "user"};
    }

    function applyFit(entry) {
      const media = entry.media, layer = entry.source;
      if (entry.kind === "text") {
        if (!media) return;
        media.textContent = layer.text || "Texto";
        media.style.color = /^#[\da-f]{3,8}$/i.test(layer.color || "") ? layer.color : "#fff";
        // Font size is authored in logical scene pixels. Scale with the stage, not the layer.
        media.style.fontSize = "calc(" + dimension(layer.fontSize, 56) + " * var(--scene-logical-px, 1px))";
        return;
      }
      if (!media || !["camera","image"].includes(entry.kind)) return;
      media.style.objectFit = ["contain","cover","fill"].includes(layer.fit) ? layer.fit : (entry.kind === "camera" ? "cover" : "contain");
      media.style.transform = entry.kind === "camera" && layer.mirror ? "scaleX(-1)" : "";
      if(entry.kind==="camera"&&media.tagName==="VIDEO"&&global.BobSourceVideoFilterRenderer){
        const signature=JSON.stringify(layer.videoFilters||[]);
        if(signature!==entry.filterSignature||!entry.filterBinding){
          entry.filterSignature=signature;
          if(!entry.filterBinding)entry.filterBinding=global.BobSourceVideoFilterRenderer.attach(media,layer.videoFilters,{onError:()=>status(entry,"error","Não foi possível aplicar os filtros nesta GPU.")});
          else entry.filterBinding.update(layer.videoFilters);
        }
      }
    }

    function startImage(entry) {
      const src = imageUrl(entry.source.src);
      if (!src) return status(entry, "error", "Escolha uma imagem válida.");
      const image = doc.createElement("img");
      image.alt = "";
      image.decoding = "async";
      image.draggable = false;
      image.referrerPolicy = "no-referrer";
      image.style.cssText = "display:block;width:100%;height:100%;pointer-events:none;background:transparent";
      const generation = entry.generation;
      status(entry, "loading", "Carregando imagem…");
      function settle(state, message = "") {
        if (entry.generation !== generation) return;
        global.clearTimeout(entry.timeout);
        entry.timeout = 0;
        if (state === "error") detachMedia(entry);
        status(entry, state, message);
      }
      image.addEventListener("load", () => settle("ready"), {once:true});
      image.addEventListener("error", () => settle("error", "Imagem indisponível."), {once:true});
      entry.timeout = global.setTimeout(() => settle("error", "A imagem demorou a carregar."), loadTimeout);
      putMedia(entry, image);
      applyFit(entry);
      image.src = src;
    }

    function fitWidget(entry) {
      const frame = entry.media;
      if (!frame) return;
      const {width,height} = widgetViewport(entry.source, entry.portrait);
      const w = entry.shell.clientWidth, h = entry.shell.clientHeight;
      if (!w || !h) return;

      Object.assign(frame.style,{width:width+"px",height:height+"px",
        transform:"scale("+w/width+","+h/height+")"});
    }

    function startWidget(entry) {
      const frame = doc.createElement("iframe");
      const url = configureWidgetFrame(frame,entry.source.src);
      if (!url) return status(entry, "error", "Cole uma URL HTTPS válida para o widget.");
      frame.title = entry.source.name || "Widget";
      Object.assign(frame.style,{display:"block",position:"absolute",top:"0",left:"0",transformOrigin:"0 0"});
      frame.style.visibility = "hidden";
      const generation = entry.generation;
      const fail = (message) => {
        if (entry.generation !== generation) return;
        detachMedia(entry);
        status(entry, "error", message);
      };
      frame.addEventListener("load", () => {
        if (entry.generation !== generation) return;
        // An iframe can fire 'load' even when its provider denies embedding.
        // Do not report a validated render for an external/opaque document.
        global.clearTimeout(entry.timeout);
        entry.timeout = 0;
        frame.style.visibility = "visible";
        status(entry, applyOwnedTransparency(frame,url) ? "ready" : "embedded");
        fitWidget(entry);
      });
      frame.addEventListener("error", () => fail("Widget indisponível."), {once:true});
      status(entry, "loading", "Carregando widget…");
      entry.timeout = global.setTimeout(() => fail("O widget demorou a carregar."), loadTimeout);
      frame.src = url.href;
      putMedia(entry,frame);
      if (typeof global.ResizeObserver === "function") {
        entry.observer = new global.ResizeObserver(() => fitWidget(entry));
        entry.observer.observe(entry.shell);
      }
      fitWidget(entry);
    }

    function startText(entry) {
      const text = doc.createElement("div");
      text.style.cssText = "display:grid;place-items:center;overflow:hidden;width:100%;height:100%;font-weight:700;white-space:pre-wrap;overflow-wrap:anywhere;text-align:center;pointer-events:none";
      putMedia(entry, text);
      applyFit(entry);
      status(entry, "ready");
    }

    function cameraIdle(entry, message = "Prévia da câmera desligada.") {
      detachMedia(entry);
      status(entry, "idle", message);
    }

    async function startCamera(id) {
      const entry = entries.get(id);
      if (!entry || entry.kind !== "camera" || destroyed || away || doc.hidden) return false;
      if (entry.status.state === "loading") return false;
      if (entry.stream?.getVideoTracks().some(track => track.readyState === "live")) return true;
      if (!global.isSecureContext || typeof global.navigator.mediaDevices?.getUserMedia !== "function") {
        status(entry,"error","A câmera precisa de conexão segura e de um navegador compatível.");
        return false;
      }
      // Only one camera lease at a time so switching cameras works on mobile.
      for (const other of entries.values()) {
        if (other !== entry && other.kind === "camera" &&
            (other.stream || other.status.state === "loading")) cameraIdle(other);
      }
      detachMedia(entry);
      const generation = entry.generation;
      const stillWanted = () => !destroyed && !away && !doc.hidden && entries.get(id) === entry && entry.generation === generation;
      status(entry,"loading","Abrindo câmera…");
      try {
        const selection = cameraSelection(entry.source);
        const video = global.BobLostStudioCore?.sceneCameraConstraints?.(selection) ||
          {...selection,width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:30,max:30}};
        const stream = await global.navigator.mediaDevices.getUserMedia({video,audio:false});
        if (!stillWanted() || !entry.host.isConnected) {
          stream.getTracks().forEach(track => track.stop());
          if (stillWanted()) cameraIdle(entry);
          return false;
        }
        entry.stream = stream;
        const el = doc.createElement("video");
        el.autoplay = true;
        el.muted = true;
        el.playsInline = true;
        el.style.cssText = "display:block;width:100%;height:100%;pointer-events:none;background:transparent";
        putMedia(entry,el);
        applyFit(entry);
        stream.getVideoTracks().forEach(track => track.addEventListener("ended", () => {
          if (!stillWanted()) return;
          detachMedia(entry);
          status(entry,"error","A câmera foi desconectada.");
        }, {once:true}));
        el.srcObject = stream;
        await el.play();
        if (!stillWanted()) return false;
        status(entry,"ready");
        return true;
      } catch (error) {
        if (!stillWanted()) return false;
        detachMedia(entry);
        const messages = {
          NotAllowedError:"Permita o acesso à câmera para abrir a prévia.",
          NotReadableError:"A câmera pode estar em uso em outro lugar.",
          OverconstrainedError:"A câmera selecionada não está disponível.",
          NotFoundError:"Nenhuma câmera disponível."
        };
        status(entry,"error",messages[error?.name] || "Não foi possível abrir a câmera selecionada.");
        return false;
      }
    }

    function startSource(entry) {
      if (away || doc.hidden) return status(entry,"paused","Fonte pausada.");
      if (entry.kind === "iframe") startWidget(entry);
      else if (entry.kind === "image") startImage(entry);
      else if (entry.kind === "text") startText(entry);
      else if (entry.kind === "camera") status(entry,"idle","Prévia da câmera desligada.");
      else if (entry.kind === "screen") status(entry,"idle","Captura de tela Android · somente geometria, sem prévia de vídeo.");
      else status(entry,"idle","Fonte sem prévia no editor.");
    }

    /** @param {SceneSource} layer @param {HTMLElement} host */
    function mount(layer,host,{portrait=false}={}) {
      if (destroyed || !layer?.id || !host) return;
      if (layer.visible === false) return removeEntry(layer.id);
      const kind = layer.type === "web_source" ? "iframe" : layer.type;
      const key = kind + "|" + (kind === "camera" ? JSON.stringify(cameraSelection(layer)) :
        kind === "iframe" || kind === "image" ? (layer.src || "") : "");
      let entry = entries.get(layer.id);
      if (entry?.key === key) {
        entry.source = {...layer};
        entry.portrait = portrait;
        if (entry.host !== host) {
          entry.host = host;
          // Moving an iframe between hosts reloads its browsing context. Stable keyed
          // hosts keep media continuously mounted during selection and transformations.
          host.replaceChildren(entry.shell);
        }
        if (kind === "iframe") {
          if (entry.media) entry.media.title = layer.name || "Widget";
          fitWidget(entry);
        } else applyFit(entry);
        return;
      }
      removeEntry(layer.id);
      const shell = doc.createElement("div"), placeholder = doc.createElement("div");
      shell.className = "scene-source";
      shell.style.cssText = "position:absolute;inset:0;overflow:hidden;isolation:isolate;background:transparent;color-scheme:light;pointer-events:none";
      placeholder.className = "scene-source-status";
      placeholder.style.cssText = "position:absolute;inset:0;overflow:hidden;align-content:center;text-align:center;padding:4px;color:#b8c1ca;background:transparent;font:clamp(8px,1.6vw,13px)/1.22 system-ui;overflow-wrap:anywhere";
      placeholder.setAttribute("aria-hidden","true");
      placeholder.hidden = true;
      shell.append(placeholder);
      host.replaceChildren(shell);
      entry = {host,shell,placeholder,source:{...layer},kind,key,portrait,status:{state:"idle",message:""},
        media:null,stream:null,generation:0,timeout:0,observer:null};
      entries.set(layer.id,entry);
      startSource(entry);
    }

    function reconcile(activeIds) {
      const active = new Set(activeIds);
      for (const id of entries.keys()) if (!active.has(id)) removeEntry(id);
    }

    function suspend() {
      for (const entry of entries.values()) {
        if (entry.kind === "text") continue;
        detachMedia(entry);
        status(entry,entry.kind === "camera" ? "idle" : "paused",
          entry.kind === "camera" ? "Prévia da câmera desligada." : "Fonte pausada.");
      }
    }

    function resume() {
      if (destroyed || away || doc.hidden) return;
      for (const entry of entries.values()) {
        if (entry.status.state === "paused") startSource(entry);
      }
    }

    const handleVisibility = () => doc.hidden ? suspend() : resume();
    const handleHide = () => { away = true; suspend(); };
    const handleShow = () => { away = false; resume(); };
    const resize = () => { for (const entry of entries.values()) if (entry.kind === "iframe") fitWidget(entry); };
    doc.addEventListener("visibilitychange", handleVisibility);
    global.addEventListener("pagehide",handleHide);
    global.addEventListener("pageshow",handleShow);
    global.addEventListener("resize",resize);
    return Object.freeze({
      mount, reconcile, startCamera,
      previewFilters(id,profile){
        const entry=entries.get(id);
        if(entry?.kind==="camera"&&entry.filterBinding)entry.filterBinding.update(profile);
      },
      clearFilterPreview(id){
        const entry=entries.get(id);
        if(entry?.kind==="camera"&&entry.filterBinding)entry.filterBinding.update(entry.source.videoFilters);
      },
      stopCamera(id) { const entry = entries.get(id); if (entry?.kind === "camera") cameraIdle(entry); },
      reload(id) {
        const entry = entries.get(id);
        if (!entry || !["iframe","image"].includes(entry.kind)) return false;
        detachMedia(entry);
        startSource(entry);
        return true;
      },
      status(id) { const value = entries.get(id)?.status; return value && {...value}; },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        doc.removeEventListener("visibilitychange", handleVisibility);
        global.removeEventListener("pagehide",handleHide);
        global.removeEventListener("pageshow",handleShow);
        global.removeEventListener("resize",resize);
        reconcile([]);
      }
    });
  }

  global.BobLostSceneSources = Object.freeze({createManager, widgetViewport, httpsUrl, imageUrl, configureWidgetFrame, applyOwnedTransparency});
})(typeof window === "undefined" ? globalThis : window);
