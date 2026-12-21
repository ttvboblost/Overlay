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
  window.startStudioNativeAuth = async (platform, options = {}) => {
    if (starting) return;
    starting = true;
    try {
      const {url} = await post("start",{platform,...(platform === "twitch" && options.twitchBroadcast === true ? {twitchBroadcast:true} : {})});
      if (new URL(url).origin !== location.origin) throw new Error("Origem inválida.");
      await Browser.open({url});
    } catch {
      alert("Não foi possível iniciar a autorização. Verifique sua conexão e tente novamente.");
    } finally { starting = false; }
  };
  const googleButton=document.getElementById("googleLogin");
  if(googleButton&&cap.isPluginAvailable?.("StudioGoogleSignIn")){
    const status=document.createElement("p");
    status.className="sub";
    status.setAttribute("role","status");
    googleButton.insertAdjacentElement("afterend",status);
    const request=async (path,body)=>{
      const r=await fetch("/auth/android-google/"+path,{method:"POST",credentials:"same-origin",
        headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      if(!r.ok)throw new Error(path==="start"?"google_start_failed":"google_session_failed");
      return r.json();
    };
    googleButton.addEventListener("click",async event=>{
      event.preventDefault();
      if(starting)return;
      starting=true;
      status.textContent="Abrindo o seletor de contas do Google…";
      try{
        const {nonce,clientId}=await request("start",{});
        const {idToken}=await cap.Plugins.StudioGoogleSignIn.signIn({nonce,clientId});
        const result=await request("exchange",{idToken});
        if(!result?.authenticated)throw new Error("google_session_failed");
        location.replace("/");
      }catch(error){
        const code=error?.message||"";
        status.textContent=code==="google_cancelled"?"Login cancelado.":
          code==="google_no_account"?"Nenhuma conta do Google disponível no Android.":
          code==="google_start_failed"?"Não consegui iniciar o login no app. Tente novamente.":
          code==="google_session_failed"?"Não consegui validar sua conta do Studio. Tente novamente.":
          "O Android não conseguiu abrir o Google no app. Confira os Serviços do Google Play e tente novamente.";
      }finally{ starting=false; }
    });
  }else{
    googleButton?.addEventListener("click",event=>{
      event.preventDefault();
      window.startStudioNativeAuth("google");
    });
  }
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
