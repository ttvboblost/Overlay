(function installBobLostStudioCore(global) {
  "use strict";

  // Storage can be unavailable in embedded browsers and private contexts.
  // Keep these guards in a tiny synchronous module loaded before the app.
  function safeStorageGet(name) {
    try {
      return global.localStorage.getItem(name);
    } catch (error) {
      console.warn("[STORAGE] read unavailable");
      return null;
    }
  }

  function safeStorageSet(name, value) {
    try {
      global.localStorage.setItem(name, value);
      return true;
    } catch (error) {
      console.warn("[STORAGE] write unavailable");
      return false;
    }
  }

  const esc = (value) => String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[character]));

  const validHttps = (value) => {
    try { return new global.URL(value).protocol === "https:"; }
    catch { return false; }
  };

  const validImageSource = (value) => validHttps(value) || (
    typeof value === "string" &&
    /^data:image\/(?:gif|png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value) &&
    value.length <= 700000
  );

  const isAnimatedGifSource = (url) =>
    /^data:image\/gif(?:;|,)/i.test(url) || /\.gif(?:[?#]|$)/i.test(url);

  function formatNativeCountdown(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    return hours > 0
      ? String(hours).padStart(2, "0") + ":" + String(minutes).padStart(2, "0") + ":" + String(secs).padStart(2, "0")
      : String(minutes).padStart(2, "0") + ":" + String(secs).padStart(2, "0");
  }

  function calculateOutputCanvasGeometry(width, height, portrait = false) {
    const baseWidth = portrait ? 1080 : 1920;
    const baseHeight = portrait ? 1920 : 1080;
    const safeWidth = Math.max(1, Number(width) || 1);
    const safeHeight = Math.max(1, Number(height) || 1);
    return {
      baseWidth,
      baseHeight,
      // The host defines the source rectangle. Map the whole logical canvas to it;
      // a single cover scale crops the scene when the host changes aspect ratio.
      scaleX: safeWidth / baseWidth,
      scaleY: safeHeight / baseHeight,
      scale: Math.max(safeWidth / baseWidth, safeHeight / baseHeight)
    };
  }

  // x/y remain the layer center, as in the saved state and browser-source renderer.
  // An active horizontal/vertical handle shifts the center by half its size change.
  function calculateLayerResize(initial, dx, dy, deltaX, deltaY, lockAspect) {
    const { x, y, width, height } = initial;
    const bound = (n, min, max) => Math.max(min, Math.min(max, n));
    const range = (center, size, direction, maxSize) => {
      if (!direction) return [Math.min(3, size), maxSize];
      // Match the persisted center bounds without jumping at an existing clipped edge.
      const shift = direction > 0 ? center : 100 - center;
      return [Math.max(Math.min(3, size), size - 2 * shift),
        Math.min(maxSize, size + 2 * (100 - shift))];
    };
    const [minW, maxW] = range(x, width, dx, 100);
    const [minH, maxH] = range(y, height, dy, 200);
    const dw = dx * deltaX, dh = dy * deltaY;
    if (!dw && !dh) return initial;
    let newWidth, newHeight;
    if (lockAspect) {
      const scaleW = dw / width, scaleH = dh / height;
      const relativeDelta = !dy || Math.abs(scaleW) >= Math.abs(scaleH) ? scaleW : scaleH;
      const scale = bound(1 + relativeDelta, Math.max(minW / width, minH / height),
        Math.min(maxW / width, maxH / height));
      newWidth = width * scale;
      newHeight = height * scale;
    } else {
      newWidth = dx ? bound(width + dw, minW, maxW) : width;
      newHeight = dy ? bound(height + dh, minH, maxH) : height;
    }
    return {
      x: x + dx * (newWidth - width) / 2,
      y: y + dy * (newHeight - height) / 2,
      width: newWidth,
      height: newHeight
    };
  }

  function startLayerResize(event, stage, element, direction, lockAspect, commit) {
    if (event.button !== 0 || !event.isPrimary) return;
    const frame = stage.getBoundingClientRect();
    if (!frame.width || !frame.height) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const id = event.pointerId, startX = event.clientX, startY = event.clientY;
    const dx = direction.includes("w") ? -1 : direction.includes("e") ? 1 : 0;
    const dy = direction.includes("n") ? -1 : direction.includes("s") ? 1 : 0;
    const style = element.style;
    const initial = { x: parseFloat(style.left), y: parseFloat(style.top),
      width: parseFloat(style.width), height: parseFloat(style.height) };
    if (!Object.values(initial).every(Number.isFinite) || initial.width <= 0 || initial.height <= 0) return;
    const geometryAt = pointer => calculateLayerResize(initial, dx, dy,
      (pointer.clientX - startX) * 100 / frame.width,
      (pointer.clientY - startY) * 100 / frame.height, lockAspect);
    const paint = ({ x, y, width, height }) => Object.assign(style, {
      left: x + "%", top: y + "%", width: width + "%", height: height + "%"
    });
    const move = pointer => { if (pointer.pointerId === id) paint(geometryAt(pointer)); };
    const finish = pointer => {
      if (pointer.pointerId !== id) return;
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", finish);
      handle.removeEventListener("pointercancel", finish);
      handle.removeEventListener("lostpointercapture", finish);
      if (!element.isConnected) return;
      const next = pointer.type === "pointerup" ? geometryAt(pointer) : initial;
      paint(next);
      if (Object.keys(next).some(key => next[key] !== initial[key])) commit(next);
    };
    handle.setPointerCapture(id);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
    handle.addEventListener("lostpointercapture", finish);
  }

  function isStreamlabsChatBox(source) {
    try {
      const url = new global.URL(source);
      return url.protocol === "https:" &&
          (url.hostname === "streamlabs.com" || url.hostname === "www.streamlabs.com") &&
          url.pathname.startsWith("/widgets/chat-box/");
    } catch { return false; }
  }

  function preserveStreamlabsChatTransparency(frame, source) {
    if (isStreamlabsChatBox(source)) {
      // A light/default child under a dark iframe inherits an opaque browser canvas.
      // This matches the chat document's scheme without changing its theme or sandbox.
      frame.style.colorScheme = "light";
    }
  }

  // Every Web Source uses the same logical viewport in the compact editor,
  // fullscreen editor and output. Resize the element, not the browser canvas.
  const widgetPreviewStages = new WeakMap();
  function resetChatPreviewFrames(stage) {
    widgetPreviewStages.get(stage)?.observer.disconnect();
    widgetPreviewStages.delete(stage);
  }

  function fitChatPreviewFrame(stage, layer, frame, portrait, source = {}) {
    const fit = (width, height) => {
      if (!width || !height || !layer.isConnected) return;
      const w = parseFloat(layer.style.width), h = parseFloat(layer.style.height);
      if (!(w > 0 && h > 0)) return;
      const {width:logicalW,height:logicalH} = global.BobLostSceneSources.widgetViewport(
        {...source,width:w,height:h},portrait);
      Object.assign(frame.style, {
        display: "block", position: "absolute", left: "0", top: "0",
        width: logicalW + "px", height: logicalH + "px",
        transformOrigin: "0 0", transform: "scale(" + width / logicalW + "," + height / logicalH + ")"
      });
    };
    if (typeof global.ResizeObserver !== "function") {
      fit(layer.clientWidth,layer.clientHeight);
      return;
    }
    let layout = widgetPreviewStages.get(stage);
    if (!layout) {
      const frames = new Map();
      const observer = new global.ResizeObserver(entries => {
        for (const entry of entries) frames.get(entry.target)?.(entry.contentRect.width,entry.contentRect.height);
      });
      layout = { frames, observer };
      widgetPreviewStages.set(stage, layout);
    }
    layout.frames.set(layer, fit);
    layout.observer.observe(layer);
    fit(layer.clientWidth,layer.clientHeight);
  }

  // Prefer a sharp 1080p scene source, without requiring a specific resolution.
  // Browsers can select a smaller mode when the chosen lens cannot supply it.
  function sceneCameraConstraints(selection) {
    return {...selection,width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:30,max:30}};
  }
  function cameraResolution(track) {
    const {width,height,frameRate}=track?.getSettings?.() || {};
    if (!(width>0 && height>0)) return "";
    return width+" × "+height+(frameRate>0?" · "+Math.round(frameRate)+" fps":"");
  }

  // The global camera is a single virtual render layer; authoring layers are
  // never duplicated or deleted. Its local permission/role is separate.
  function globalCameraLayer(state, sceneId) {
    const config=state?.settings?.globalCamera;
    if (!config || config.enabled!==true) return null;
    return {id:"@studio-global-camera",sceneId:String(sceneId||""),type:"camera",name:"Câmera frontal global",
      cameraStreamId:"camera",visible:true,mirror:config.mirror!==false,fit:"cover",
      x:config.x,y:config.y,width:config.width,height:config.height,...(Array.isArray(config.videoFilters)?{videoFilters:config.videoFilters}:{})};
  }
  function visibleCompositionLayers(state, sceneId) {
    const layers=(state?.layers||[]).filter(l=>String(l.sceneId)===String(sceneId||"")&&l.visible!==false);
    if(typeof state?.settings?.globalCamera?.enabled!=="boolean")return layers;
    const without=layers.filter(l=>l.type!=="camera"),camera=globalCameraLayer(state,sceneId);
    return camera?[...without,camera]:without;
  }

  global.BobLostStudioCore = Object.freeze({
    sceneCameraConstraints, cameraResolution, globalCameraLayer, visibleCompositionLayers,
    safeStorageGet, safeStorageSet, esc, validHttps, validImageSource,
    isAnimatedGifSource, formatNativeCountdown, calculateOutputCanvasGeometry, calculateLayerResize, startLayerResize, preserveStreamlabsChatTransparency, resetChatPreviewFrames, fitChatPreviewFrame
  });
})(window);
