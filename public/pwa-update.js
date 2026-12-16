(() => {
  if (!("serviceWorker" in navigator) || location.protocol !== "https:" || /^\/(output|audio)\//.test(location.pathname)) return;

  const BUILD_VERSION = "20261216-16";
  let registration = null;
  let waitingWorker = null;
  let reloadingForUpdate = false;
  let userRequestedUpdate = false;

  function showPwaUpdate() {
    let banner = document.getElementById("pwaUpdateNotice");
    if (!banner) {
      banner = document.createElement("section");
      banner.id = "pwaUpdateNotice";
      banner.setAttribute("role", "status");
      banner.style.cssText = "position:fixed;z-index:2147483647;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));padding:16px;background:#14243a;color:#fff;border:1px solid #46d7e8;border-radius:16px;box-shadow:0 8px 32px #0009;font:14px system-ui;display:flex;gap:12px;align-items:center;justify-content:space-between";
      banner.innerHTML = '<div style="flex:1"><strong style="display:block;font-size:15px">Atualização disponível</strong><span style="opacity:.85">Toque em ATUALIZAR para instalar a nova versão do Studio.</span></div><button id="pwaUpdateNow" type="button" style="border:0;border-radius:10px;padding:12px 14px;background:#3388ff;color:white;font-weight:800;white-space:nowrap">ATUALIZAR</button>';
      document.body.appendChild(banner);
      banner.querySelector("#pwaUpdateNow").addEventListener("click", () => {
        if (!waitingWorker) return;
        const button = banner.querySelector("#pwaUpdateNow");
        userRequestedUpdate = true;
        button.textContent = "INSTALANDO…";
        button.disabled = true;
        button.style.opacity = ".8";
        waitingWorker.postMessage({ type: "SKIP_WAITING" });
      });
    }
    banner.style.display = "flex";
  }

  function checkWaiting() {
    if (registration?.waiting && navigator.serviceWorker.controller) {
      waitingWorker = registration.waiting;
      showPwaUpdate();
    }
  }

  async function checkForUpdate() {
    if (!registration) return;
    try {
      await registration.update();
      checkWaiting();
    } catch (error) {
      console.warn("PWA update check:", error);
    }
  }

  window.addEventListener("load", async () => {
    try {
      registration = await navigator.serviceWorker.register("/sw.js?build=" + BUILD_VERSION, {
        scope: "/",
        updateViaCache: "none"
      });
      checkWaiting();
      registration.addEventListener("updatefound", () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          if (installing.state === "installed" && navigator.serviceWorker.controller) {
            waitingWorker = registration.waiting || installing;
            showPwaUpdate();
          }
        });
      });
      await checkForUpdate();
      checkWaiting();
    } catch (error) {
      console.warn("PWA registration:", error);
    }
  });

  window.addEventListener("focus", checkForUpdate);
  window.addEventListener("pageshow", checkForUpdate);
  window.setInterval(checkForUpdate, 60000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkForUpdate();
  });

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!userRequestedUpdate || reloadingForUpdate) return;
    reloadingForUpdate = true;
    try { sessionStorage.setItem("bls_pwa_updated", BUILD_VERSION); } catch (_) {}
    window.location.reload();
  });
})();