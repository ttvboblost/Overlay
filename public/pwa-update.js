(() => {
  // Capacitor owns the native app lifecycle; keep the browser PWA updater out of its WebView.
  if (window.Capacitor?.isNativePlatform?.() || new URLSearchParams(window.location.search).get("bls_native") === "1") return;
  if (!("serviceWorker" in navigator) || location.protocol !== "https:" || /^\/(output|audio)\//.test(location.pathname)) return;
  const BUILD_VERSION = "20261216-38";
  let registration = null;
  let oauthInProgress = false;
  let updateRequested = false;
  let reloadingForUpdate = false;
  let oauthChannel = null;
  let oauthTimeout = null;
  let lastOAuthResultKey = "";
  let lastOAuthResultAt = 0;
  try { oauthChannel = new BroadcastChannel("bob-lost-studio-platform-oauth"); } catch (_) {}

  function placeUpdateButton(button) { const target=document.querySelector("#page-settings .dashboard-page, #page-settings"); if(target){ if(button.parentElement!==target)target.appendChild(button); button.hidden=false; } else { button.hidden=true; } }
  const updateButtonObserver=new MutationObserver(()=>{const button=document.getElementById("blsPwaUpdateButton");if(button)placeUpdateButton(button);});
  updateButtonObserver.observe(document.documentElement,{childList:true,subtree:true});
  function updateButton() {
    let button = document.getElementById("blsPwaUpdateButton");
    if (!button) {
      button = document.createElement("button");
      button.id = "blsPwaUpdateButton";
      button.type = "button";
      button.textContent = "↻ Verificar atualizações";
      button.style.cssText = "position:static;display:inline-flex;align-items:center;justify-content:center;max-width:100%;margin:12px 0;padding:9px 12px;border:1px solid var(--border-strong,#39434b);border-radius:9px;background:var(--surface-2,#202733);color:var(--text,#e8ecef);font:600 12px system-ui;box-shadow:none";
      button.addEventListener("click", async () => {
        button.disabled = true;
        button.textContent = "Verificando…";
        await checkForUpdate();
        if (registration && registration.waiting) {
          if (oauthInProgress) {
            updateRequested = true;
            button.textContent = "Atualização aguardando autorização";
          } else {
            updateRequested = true;
            activateWaitingWorker(registration.waiting);
          }
        } else {
          button.textContent = "Studio atualizado";
          setTimeout(() => { if (button.isConnected) { button.textContent = "↻ Verificar atualizações"; button.disabled = false; } }, 2200);
        }
        if (!registration?.waiting) button.disabled = false;
      });
      placeUpdateButton(button);
    }
    return button;
  }

  function activateWaitingWorker(worker) {
    if (!worker || oauthInProgress) return;
    const button = updateButton();
    button.disabled = true;
    button.textContent = "Instalando atualização…";
    updateRequested = true;
    worker.postMessage({ type: "SKIP_WAITING" });
  }

  function checkWaiting() {
    if (!registration || !registration.waiting) return;
    const button = updateButton();
    if (oauthInProgress) {
      button.textContent = "Atualização disponível (aguardando autorização)";
      return;
    }
    button.textContent = "↻ Atualização disponível";
    button.disabled = false;
  }

  async function checkForUpdate() {
    if (!registration) return;
    try {
      await registration.update();
      checkWaiting();
    } catch (error) { console.warn("PWA update check:", error); }
  }

  function finishOAuth() {
    oauthInProgress = false;
    if (oauthTimeout) window.clearTimeout(oauthTimeout);
    oauthTimeout = null;
    checkWaiting();
    if (registration && registration.waiting) activateWaitingWorker(registration.waiting);
    else void checkForUpdate();
  }

  window.addEventListener("load", async () => {
    updateButton();
    try {
      registration = await navigator.serviceWorker.register("/sw.js?build=" + BUILD_VERSION, { scope: "/", updateViaCache: "none" });
      if(registration.waiting&&!oauthInProgress)activateWaitingWorker(registration.waiting);
      registration.addEventListener("updatefound", () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          if (installing.state === "installed" && navigator.serviceWorker.controller) { if(oauthInProgress)checkWaiting(); else activateWaitingWorker(installing); }
        });
      });
      await checkForUpdate();
    } catch (error) { console.warn("PWA registration:", error); }
  });

  window.addEventListener("focus", () => { if (!oauthInProgress) void checkForUpdate(); });
  window.addEventListener("pageshow", () => { if (!oauthInProgress) void checkForUpdate(); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !oauthInProgress) void checkForUpdate();
  });
  window.setInterval(() => { if (!oauthInProgress) void checkForUpdate(); }, 180000);

  window.addEventListener("bls-platform-oauth-start", () => {
    oauthInProgress = true;
    if (oauthTimeout) window.clearTimeout(oauthTimeout);
    // The server-side OAuth state expires after ten minutes; never defer updates forever.
    oauthTimeout = window.setTimeout(finishOAuth, 600000);
  });
  window.addEventListener("bls-platform-oauth-cancel", finishOAuth);
  const receiveOAuth = event => {
    const result = event && event.data;
    if (!result || result.type !== "bob-lost-platform-oauth" || !["twitch", "youtube"].includes(result.platform)) return;
    const resultKey = [result.platform, result.result, result.reason || ""].join("|");
    const now = Date.now();
    if (resultKey === lastOAuthResultKey && now - lastOAuthResultAt < 5000) return;
    lastOAuthResultKey = resultKey;
    lastOAuthResultAt = now;
    finishOAuth();
    window.dispatchEvent(new CustomEvent("bls-platform-oauth-result", { detail: result }));
  };
  window.addEventListener("message", event => {
    if (event.origin === location.origin) receiveOAuth(event);
  });
  if (oauthChannel) oauthChannel.addEventListener("message", receiveOAuth);
  // Fallback for Android/PWA OAuth flows where the browser opens the callback
  // without preserving window.opener or a BroadcastChannel connection.
  window.addEventListener("storage", event => {
    if (event.key !== "bls-platform-oauth-result" || !event.newValue) return;
    try { receiveOAuth({ data: JSON.parse(event.newValue) }); }
    catch (_) { /* Ignore malformed or stale OAuth callback data. */ }
  });

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloadingForUpdate || !updateRequested) return;
    if (oauthInProgress) return;
    reloadingForUpdate = true;
    try { sessionStorage.setItem("bls_pwa_updated", BUILD_VERSION); } catch (_) {}
    location.reload();
  });
})();
