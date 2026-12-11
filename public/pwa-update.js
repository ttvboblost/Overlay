(() => {
  if (!("serviceWorker" in navigator) || location.protocol !== "https:" || /^\/(output|audio)\//.test(location.pathname)) return;

  const BUILD_VERSION = "20261211-3";
  let registration = null;
  let reloading = false;

  const activateWaitingWorker = () => {
    const waiting = registration?.waiting;
    if (waiting) waiting.postMessage({ type: "SKIP_WAITING" });
  };

  const reloadForController = () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  };

  navigator.serviceWorker.addEventListener("controllerchange", reloadForController);

  const checkForUpdate = async () => {
    if (!registration) return;
    try {
      await registration.update();
      activateWaitingWorker();
    } catch (error) {
      console.warn("PWA update check:", error);
    }
  };

  window.addEventListener("load", async () => {
    try {
      registration = await navigator.serviceWorker.register("/sw.js?build=20261211-3", {
        scope: "/",
        updateViaCache: "none"
      });
      registration.addEventListener("updatefound", () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          if (installing.state === "installed" && navigator.serviceWorker.controller) {
            installing.postMessage({ type: "SKIP_WAITING" });
          }
        });
      });
      await checkForUpdate();
      activateWaitingWorker();
    } catch (error) {
      console.warn("PWA registration:", error);
    }
  });

  window.addEventListener("focus", checkForUpdate);
  window.addEventListener("pageshow", checkForUpdate);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkForUpdate();
  });
})();