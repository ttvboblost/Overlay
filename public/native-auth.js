(() => {
  const cap = window.Capacitor;
  if (!cap?.isNativePlatform?.() || cap.getPlatform() !== "android") return;
  const {Browser,App,StudioAuthBrowser} = cap.Plugins;
  const post = async (path,body) => {
    const response = await fetch("/auth/native/"+path,{method:"POST",credentials:"same-origin",
      headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    if (!response.ok) throw new Error("Autorização expirada. Tente novamente.");
    return response.json();
  };
  const google = document.getElementById("googleLogin");
  const status = google ? document.createElement("p") : null;
  if (status) {
    status.className = "sub";
    status.setAttribute("role", "status");
    google.insertAdjacentElement("afterend", status);
  }
  let starting = false;
  window.startStudioNativeAuth = async platform => {
    if (starting) return;
    starting = true;
    try {
      if (platform === "google" && status) status.textContent = "Preparando o login do Google…";
      const {url} = await post("start",{platform});
      const next = new URL(url);
      if (next.origin !== location.origin || next.pathname !== "/auth/native/open") throw new Error("Origem inválida.");
      try {
        // Use the installed browser for Google login rather than requiring Custom Tabs.
        if(platform === "google" && cap.isPluginAvailable?.("StudioAuthBrowser")) await StudioAuthBrowser.open({url});
        else await Browser.open({url});
      } catch {
        if (platform === "google" && status) {
          status.textContent = "Não consegui abrir o navegador padrão. Confira se há um navegador ativo no Android e tente novamente.";
          return;
        }
        throw new Error("browser unavailable");
      }
      if (platform === "google" && status) status.textContent = "Conclua o login no navegador e volte ao Studio.";
    } catch {
      if (platform === "google" && status) status.textContent = "Não consegui preparar o login. Verifique a conexão e tente novamente.";
      else alert("Não foi possível iniciar a autorização. Verifique sua conexão e tente novamente.");
    } finally { starting = false; }
  };
  document.getElementById("googleLogin")?.addEventListener("click",event=>{
    event.preventDefault();
    window.startStudioNativeAuth("google");
  });
  const seen = new Set();
  async function receive(event) {
    const code = /^com\.boblost\.studio:\/\/oauth\/callback#([\w-]{43})$/.exec(event?.url || "")?.[1];
    if (!code || seen.has(code)) return;
    seen.add(code);
    try {
      const {platform,result} = await post("exchange",{code});
      if (platform === "google") {
        if (result === "connected") location.replace("/");
        return;
      }
      if (platform === "clips") return location.replace("/?clipsAuth="+encodeURIComponent(result));
      if (result !== "connected") alert("A autorização da plataforma não foi concluída.");
      window.dispatchEvent(new CustomEvent("bls-platform-oauth-result",{detail:{platform,result}}));
    } catch {
      alert("O retorno do login expirou. Abra uma nova autorização no Studio.");
    }
  }
  App.addListener("appUrlOpen", receive);
  App.getLaunchUrl().then(receive).catch(()=>{});
})();
