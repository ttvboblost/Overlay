(() => {
  if (!("serviceWorker" in navigator) || location.protocol !== "https:" || /^\/(output|audio)\//.test(location.pathname)) return;

  const BUILD_VERSION = "20261211-2";
  let registration = null;
  let updateInProgress = false;

  const reloadOnceForThisBuild = () => {
    try {
      if (sessionStorage.getItem("bobStudioReloadedBuild") === BUILD_VERSION) return;
      sessionStorage.setItem("bobStudioReloadedBuild", BUILD_VERSION);
    } catch (_) {}
    location.reload();
  };

  // When a new worker activates, reload the open Studio automatically.
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (navigator.serviceWorker.controller) reloadOnceForThisBuild();
  });

  const makeButton = () => {
    let button = document.getElementById("pwaCheckUpdate");
    if (button) return button;
    button = document.createElement("button");
    button.id = "pwaCheckUpdate";
    button.type = "button";
    button.textContent = "ATUALIZAR APP";
    button.style.cssText = "position:fixed;z-index:999990;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));padding:10px 13px;border:1px solid #46d7e8;border-radius:999px;background:#14243a;color:#fff;font:700 11px system-ui;box-shadow:0 5px 20px #0008";
    button.addEventListener("click", async () => {
      if (updateInProgress) return;
      updateInProgress = true;
      button.disabled = true;
      button.textContent = "VERIFICANDO…";
      try {
        if (registration) await registration.update();
        const worker = registration?.waiting || registration?.installing;
        if (!worker) {
          button.textContent = "RECARREGANDO…";
          location.reload();
          return;
        }
        button.textContent = "INSTALANDO…";
        worker.postMessage({ type: "SKIP_WAITING" });
      } catch (error) {
        console.warn("PWA update:", error);
        button.textContent = "TENTAR NOVAMENTE";
        button.disabled = false;
        updateInProgress = false;
      }
    });
    document.body.appendChild(button);
    return button;
  };

  window.addEventListener("load", async () => {
    makeButton();
    try {
      registration = await navigator.serviceWorker.register("/sw.js", {
        scope: "/",
        updateViaCache: "none"
      });
      await registration.update().catch(() => {});
      if (registration.waiting) registration.waiting.postMessage({ type: "SKIP_WAITING" });
    } catch (error) {
      console.warn("PWA registration:", error);
    }
  });
})();