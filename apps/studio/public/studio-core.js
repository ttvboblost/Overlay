(function installBobLostStudioCore(global) {
  "use strict";

  // Storage can be unavailable in embedded browsers and private contexts.
  // Keep these guards in a tiny synchronous module loaded before the app.
  function safeStorageGet(name) {
    try {
      return global.localStorage.getItem(name);
    } catch (error) {
      console.warn("[STORAGE] read unavailable:", name, error);
      return null;
    }
  }

  function safeStorageSet(name, value) {
    try {
      global.localStorage.setItem(name, value);
      return true;
    } catch (error) {
      console.warn("[STORAGE] write unavailable:", name, error);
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
      scale: Math.max(safeWidth / baseWidth, safeHeight / baseHeight)
    };
  }

  global.BobLostStudioCore = Object.freeze({
    safeStorageGet, safeStorageSet, esc, validHttps, validImageSource,
    isAnimatedGifSource, formatNativeCountdown, calculateOutputCanvasGeometry
  });
})(window);
