(() => {
  if (!("serviceWorker" in navigator) || location.protocol !== "https:" || /^\/(output|audio)\//.test(location.pathname)) return;
  let registration = null;
  let waitingWorker = null;
  let requested = false;
  let reloading = false;

  const makeButton = () => {
    let button = document.getElementById("pwaCheckUpdate");
    if (button) return button;
    button = document.createElement("button");
    button.id = "pwaCheckUpdate";
    button.type = "button";
    button.textContent = "ATUALIZAR APP";
    button.style.cssText = "position:fixed;z-index:999990;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));padding:10px 13px;border:1px solid #46d7e8;border-radius:999px;background:#14243a;color:#fff;font:700 11px system-ui;box-shadow:0 5px 20px #0008";
    button.addEventListener("click", async () => {
      button.disabled = true;
      button.textContent = "VERIFICANDO…";
      try {
        if (registration) await registration.update();
        checkWaiting();
        if (!waitingWorker) {
          button.textContent = "APP ATUALIZADO";
          setTimeout(() => { button.textContent = "ATUALIZAR APP"; button.disabled = false; }, 2200);
        }
      } catch {
        button.textContent = "TENTAR NOVAMENTE";
        button.disabled = false;
      }
    });
    document.body.appendChild(button);
    return button;
  };

  function showMandatoryUpdate() {
    let overlay = document.getElementById("pwaMandatoryUpdate");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "pwaMandatoryUpdate";
      overlay.setAttribute("role", "alertdialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.style.cssText = "position:fixed;z-index:2147483647;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(5,8,14,.97);color:#fff;font-family:system-ui";
      const panel = document.createElement("section");
      panel.style.cssText = "width:min(100%,420px);padding:24px;border:1px solid #46d7e8;border-radius:18px;background:#14243a;text-align:center;box-shadow:0 12px 45px #0009";
      const title = document.createElement("h2");
      title.textContent = "ATUALIZAÇÃO OBRIGATÓRIA";
      title.style.cssText = "margin:0 0 10px;font-size:20px";
      const message = document.createElement("p");
      message.textContent = "Uma nova versão do BOB LOST STUDIO está pronta. Atualize para continuar usando o aplicativo.";
      message.style.cssText = "margin:0 0 20px;color:#c4d3e7;font-size:14px;line-height:1.5";
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "ATUALIZAR AGORA";
      button.style.cssText = "width:100%;padding:14px;border:0;border-radius:11px;background:#3388ff;color:#fff;font-weight:900;font-size:14px";
      button.addEventListener("click", () => {
        if (!waitingWorker) return;
        requested = true;
        button.disabled = true;
        button.textContent = "INSTALANDO ATUALIZAÇÃO…";
        waitingWorker.postMessage({ type: "SKIP_WAITING" });
      });
      panel.append(title, message, button);
      overlay.appendChild(panel);
      document.body.appendChild(overlay);
    }
    overlay.style.display = "flex";
    const checkButton = document.getElementById("pwaCheckUpdate");
    if (checkButton) checkButton.style.display = "none";
  }

  function checkWaiting() {
    if (registration?.waiting && navigator.serviceWorker.controller) {
      waitingWorker = registration.waiting;
      showMandatoryUpdate();
    }
  }

  window.addEventListener("load", async () => {
    makeButton();
    try {
      registration = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
      checkWaiting();
      registration.addEventListener("updatefound", () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          if (installing.state === "installed" && navigator.serviceWorker.controller) {
            waitingWorker = installing;
            showMandatoryUpdate();
          }
        });
      });
      const check = () => registration.update().then(checkWaiting).catch(() => {});
      check();
      setInterval(check, 60 * 1000);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") check();
      });
    } catch (error) {
      console.warn("PWA update check:", error);
    }
  });

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!requested || reloading) return;
    reloading = true;
    location.reload();
  });
})();