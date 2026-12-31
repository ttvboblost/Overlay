/* Keep the login bootstrap compatible with older Android System WebView engines. */
(function () {
  var googleButton = document.getElementById("googleLogin");
  function android() {
    var cap = window.Capacitor;
    try {
      if (cap && ((typeof cap.isNativePlatform === "function" && cap.isNativePlatform() && cap.getPlatform() === "android") || cap.platform === "android")) return cap;
    } catch (ignore) {}
    return null;
  }
  var nativeHint = window.blsNativeLoginHint === true;
  if (!android() && !nativeHint) return;
  var starting = false, seen = Object.create(null), listenerApp = null, listenerReady = null, status = null;
  function tell(message) {
    if (status) status.textContent = message;
    else alert(message);
  }
  function request(path, body) {
    return new Promise(function(resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open("POST", path, true);
      xhr.timeout = 30000;
      xhr.setRequestHeader("Content-Type", "application/json");
      xhr.onload = function() {
        if (xhr.status < 200 || xhr.status >= 300) { reject(new Error("request_failed")); return; }
        try { resolve(JSON.parse(xhr.responseText)); } catch (ignore) { reject(new Error("request_failed")); }
      };
      xhr.onerror = xhr.ontimeout = function() { reject(new Error("request_failed")); };
      xhr.send(JSON.stringify(body));
    });
  }
  function post(path, body) { return request("/auth/native/" + path, body); }
  function plug(name) {
    var cap = android();
    if (!cap || !cap.Plugins) return null;
    try {
      if (typeof cap.isPluginAvailable === "function" && !cap.isPluginAvailable(name)) return null;
      return cap.Plugins[name] || null;
    } catch (ignore) { return null; }
  }
  var bridgeHelp = "O Android não conseguiu abrir o login do Studio. Atualize o Android System WebView e o Chrome pela Play Store, feche e abra o Studio e tente novamente.";
  function receive(event) {
    var match = /^com\.boblost\.studio:\/\/oauth\/callback#([\w-]{43})$/.exec(event && event.url || "");
    if (!match || seen[match[1]]) return;
    var code = match[1];
    seen[code] = true;
    post("exchange", {code:code}).then(function(data) {
      var platform = data.platform, result = data.result;
      if (platform === "google") {
        if (result === "connected") location.replace("/");
        else tell("Login cancelado. Você pode tentar novamente.");
        return;
      }
      if (platform === "clips") return location.replace("/?clipsAuth=" + encodeURIComponent(result));
      if (result !== "connected") alert("A autorização da plataforma não foi concluída.");
      window.dispatchEvent(new CustomEvent("bls-platform-oauth-result",{detail:{platform:platform,result:result}}));
    }).catch(function() { tell("O retorno do login expirou. Abra uma nova autorização no Studio."); });
  }
  function bindApp() {
    var app = plug("App");
    if (!app || typeof app.addListener !== "function" || typeof app.getLaunchUrl !== "function") return Promise.resolve(false);
    if (listenerApp === app && listenerReady) return listenerReady;
    try {
      var listener = app.addListener("appUrlOpen", receive);
      listenerApp = app;
      listenerReady = Promise.resolve(listener).then(function(){
        // Register the callback listener before opening provider authorization.
        Promise.resolve(app.getLaunchUrl()).then(receive).catch(function(){});
        return true;
      }).catch(function(){ listenerApp = null; listenerReady = null; return false; });
      return listenerReady;
    } catch (ignore) { listenerApp = null; listenerReady = null; return Promise.resolve(false); }
  }
  function external(platform, options) {
    if (starting) return Promise.resolve();
    var browser = plug("Browser");
    if (!browser || typeof browser.open !== "function") {
      tell(platform === "google" ? bridgeHelp : "Não foi possível iniciar a autorização no navegador.");
      return Promise.resolve();
    }
    starting = true;
    if (platform === "google") tell("Abrindo o navegador seguro. Depois de entrar, volte ao Studio.");
    var body = {platform:platform};
    if (platform === "twitch" && options && options.twitchBroadcast === true) body.twitchBroadcast = true;
    return bindApp().then(function(ready) {
      if (!ready) throw new Error("callback_unavailable");
      return post("start", body);
    }).then(function(data) {
      var url = data && data.url, prefix = location.origin + "/auth/native/open?id=";
      if (typeof url !== "string" || url.indexOf(prefix) !== 0 || !/^[A-Za-z0-9_-]{43}$/.test(url.slice(prefix.length))) throw new Error("Origem inválida.");
      return browser.open({url:url});
    }).catch(function(error) {
      tell(platform === "google" && error && error.message === "callback_unavailable" ? bridgeHelp : "Não foi possível iniciar a autorização. Verifique sua conexão e tente novamente.");
    }).then(function() { starting = false; });
  }
  window.startStudioNativeAuth = external;
  bindApp();
  if (!googleButton) return;
  // Always stop the link's ordinary OAuth navigation in a native launch, even
  // when the bridge is unavailable or being initialized on an old device.
  googleButton.href = "#";
  status = document.createElement("p");
  status.className = "sub";
  status.setAttribute("role", "status");
  googleButton.insertAdjacentElement("afterend", status);
  var fallback = document.createElement("button");
  fallback.type = "button";
  fallback.className = "btn";
  fallback.textContent = "Entrar pelo navegador";
  status.insertAdjacentElement("afterend", fallback);
  fallback.addEventListener("click", function() { external("google"); });
  if (!android()) tell(bridgeHelp);

  googleButton.addEventListener("click", function(event) {
    event.preventDefault();
    if (starting) return;
    var plugin = plug("StudioGoogleSignIn");
    if (!plugin || typeof plugin.signIn !== "function") { external("google"); return; }
    starting = true;
    tell("Abrindo o seletor de contas do Google…");
    request("/auth/android-google/start", {}).catch(function(){throw new Error("google_start_failed");})
      .then(function(data) { return plugin.signIn({nonce:data.nonce, clientId:data.clientId}); })
      .then(function(data) {
        if (!data || !data.idToken) throw new Error("google_session_failed");
        return request("/auth/android-google/exchange", {idToken:data.idToken}).catch(function(){throw new Error("google_session_failed");});
      }).then(function(result) {
        if (!result || !result.authenticated) throw new Error("google_session_failed");
        location.replace("/");
      }).catch(function(error) {
        var code = error && error.message || "";
        if (code === "google_cancelled") tell("Login cancelado.");
        else if (code === "google_no_account") tell("Nenhuma conta do Google disponível no Android. Use Entrar pelo navegador.");
        else if (code === "google_start_failed" || code === "google_session_failed") tell("Não consegui concluir o login no app. Use Entrar pelo navegador.");
        else tell("O Android não conseguiu abrir o Google no app. Use Entrar pelo navegador ou confira os Serviços do Google Play.");
      }).then(function() { starting = false; });
  });
})();
