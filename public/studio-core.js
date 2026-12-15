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

  global.BobLostStudioCore = Object.freeze({ safeStorageGet, safeStorageSet });
})(window);
