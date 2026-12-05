(() => {
  if (!("serviceWorker" in navigator) || location.protocol !== "https:" || /^\/(output|audio)\//.test(location.pathname)) return;

  let registration = null;
  let updateInProgress = false;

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
          button.textContent = "APP ATUALIZADO";
          setTimeout(() => {
            button.textContent = "ATUALIZAR APP";
            button.disabled = false;
            updateInProgress = false;
          }, 2200);
          return;
        }
        button.textContent = "INSTALANDO…";
        const reloadAfterActivation = () => {
          if (navigator.serviceWorker.controller) location.reload();
        };
        navigator.serviceWorker.addEventListener("controllerchange", reloadAfterActivation, { once: true });
        worker.postMessage({ type: "SKIP_WAITING" });
        setTimeout(() => {
          if (button.isConnected) {
            button.textContent = "ATUALIZAR APP";
            button.disabled = false;
            updateInProgress = false;
          }
        }, 15000);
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
    } catch (error) {
      console.warn("PWA registration:", error);
    }
  });
})();
