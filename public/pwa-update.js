(() => {
  if (!("serviceWorker" in navigator) || location.protocol !== "https:" || /^\/(output|audio)\//.test(location.pathname)) return;

  const BUILD_VERSION = "20261211-4";
  let registration = null;
  let reloading = false;

  const showUpdateNotice = () => {
    const notice = document.createElement("div");
    notice.textContent = "Bob Lost Studio atualizado automaticamente · " + BUILD_VERSION;
    Object.assign(notice.style, {
      position: "fixed",
      left: "50%",
      bottom: "22px",
      transform: "translateX(-50%)",
      zIndex: "2147483647",
      width: "max-content",
      maxWidth: "calc(100vw - 32px)",
      padding: "13px 18px",
      borderRadius: "12px",
      background: "#102c28",
      color: "#80f5d2",
      border: "1px solid #80f5d2",
      boxShadow: "0 8px 30px rgba(0,0,0,.4)",
      font: "600 14px system-ui, sans-serif",
      textAlign: "center"
    });
    document.body.appendChild(notice);
    window.setTimeout(() => notice.remove(), 6500);
  };

  const activateWaitingWorker = () => {
    const waiting = registration?.waiting;
    if (waiting) waiting.postMessage({ type: "SKIP_WAITING" });
  };

  const reloadForController = () => {
    if (reloading) return;
    reloading = true;
    try { sessionStorage.setItem("bls_pwa_updated", BUILD_VERSION); } catch (_) {}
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
      if (sessionStorage.getItem("bls_pwa_updated") === BUILD_VERSION) {
        sessionStorage.removeItem("bls_pwa_updated");
        showUpdateNotice();
      }
    } catch (_) {}

    try {
      registration = await navigator.serviceWorker.register("/sw.js?build=" + BUILD_VERSION, {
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