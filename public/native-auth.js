(() => {
  const cap = window.Capacitor;
  if (!cap?.isNativePlatform?.() || cap.getPlatform() !== "android") return;
  const {Browser,App} = cap.Plugins;
  const post = async (path,body) => {
    const response = await fetch("/auth/native/"+path,{method:"POST",credentials:"same-origin",
      headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    if (!response.ok) throw new Error("Autorização expirada. Tente novamente.");
    return response.json();
  };
  let starting = false;
  window.startStudioNativeAuth = async platform => {
    if (starting) return;
    starting = true;
    try {
      const {url} = await post("start",{platform});
      if (new URL(url).origin !== location.origin) throw new Error("Origem inválida.");
      await Browser.open({url});
    } catch {
      alert("Não foi possível iniciar a autorização. Verifique sua conexão e tente novamente.");
    } finally { starting = false; }
  };
  document.getElementById("googleLogin")?.addEventListener("click",event=>{
    event.preventDefault();
    window.startStudioNativeAuth("google");
  });
  const seen = new Set();
  async function receive(event) {
    const expectedScheme = location.origin === "https://bob-lost-studio-staging.onrender.com" ? "com.boblost.studio.homolog" : "com.boblost.studio";
    const callback = /^([a-z.]+):\/\/oauth\/callback#([\w-]{43})$/.exec(event?.url || "");
    const code = callback?.[1] === expectedScheme ? callback[2] : null;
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
