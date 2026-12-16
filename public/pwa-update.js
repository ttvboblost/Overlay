(() => {
  if (!("serviceWorker" in navigator) || location.protocol !== "https:" || /^\/(output|audio)\//.test(location.pathname)) return;

  const BUILD_VERSION = "20261216-26";
  let registration = null;
  let reloadingForUpdate = false;
  let oauthInProgress = false;
  let deferredControllerChange = false;

  function showMandatoryUpdate() {
    let gate = document.getElementById("pwaMandatoryUpdate");
    if (!gate) {
      gate = document.createElement("section");
      gate.id = "pwaMandatoryUpdate";
      gate.setAttribute("role", "alertdialog");
      gate.setAttribute("aria-modal", "true");
      gate.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:#071114;color:#fff;display:flex;align-items:center;justify-content:center;padding:24px;font:16px system-ui;text-align:center";
      gate.innerHTML = '<div style="max-width:360px"><div style="font-size:22px;font-weight:900;margin-bottom:12px">Atualizando o BOB LOST STUDIO</div><p style="opacity:.85">Uma atualização obrigatória está sendo instalada. Aguarde; o aplicativo será reaberto automaticamente.</p><div style="width:42px;height:42px;border:4px solid #345;border-top-color:#80f5d2;border-radius:50%;margin:22px auto;animation:blsUpdateSpin .8s linear infinite"></div></div><style>@keyframes blsUpdateSpin{to{transform:rotate(360deg)}}</style>';
      document.body.appendChild(gate);
    }
    gate.style.display = "flex";
  }

  function activateWaitingWorker(worker) {
    if (!worker) return;
    showMandatoryUpdate();
    worker.postMessage({ type: "SKIP_WAITING" });
  }

  function checkWaiting() {
    if (registration && registration.waiting && navigator.serviceWorker.controller) {
      activateWaitingWorker(registration.waiting);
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
            activateWaitingWorker(registration.waiting || installing);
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

  // Do not reload the Studio while an OAuth popup is being completed.
  window.addEventListener("message", event => {
    if (event.origin !== location.origin || !event.data || event.data.type !== "bob-lost-platform-oauth") return;
    oauthInProgress = false;
    if (deferredControllerChange) {
      deferredControllerChange = false;
      try { sessionStorage.setItem("bls_pwa_updated", BUILD_VERSION); } catch (_) {}
      // The worker is already active; leave the authenticated Studio session in place.
    }
  });
  window.addEventListener("bls-platform-oauth-start", () => { oauthInProgress = true; });
  window.addEventListener("bls-platform-oauth-cancel", () => { oauthInProgress = false; });
  window.addEventListener("focus", () => {
    if (oauthInProgress) {
      window.setTimeout(() => { oauthInProgress = false; }, 1500);
    }
  });

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloadingForUpdate) return;
    if (oauthInProgress) {
      deferredControllerChange = true;
      return;
    }
    reloadingForUpdate = true;
    try { sessionStorage.setItem("bls_pwa_updated", BUILD_VERSION); } catch (_) {}
    window.location.reload();
  });
})();