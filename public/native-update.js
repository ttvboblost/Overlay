/* The already-installed Android Studio WebView can show this web-served notice. */
(() => {
  "use strict";
  const cap=window.Capacitor;
  const packageId="com.boblost.studio";
  const onLogin=location.pathname==="/login";
  if (location.origin!=="https://bob-lost-studio.onrender.com" ||
      (!onLogin&&!/^\/studio\/[a-zA-Z0-9_-]{4,80}$/.test(location.pathname)) ||
      !cap?.isNativePlatform?.() || cap.getPlatform?.()!=="android") return;
  const app=cap.Plugins?.App;
  if (!app?.getInfo) return;

  let busy=false, started=false, checked=false, panel=null;
  const setBusy=value=>{busy=value;if(panel){panel.hidden=value;panel.classList.toggle("hidden",value);}};
  window.addEventListener("bls-live-release-media",()=>setBusy(true));
  window.addEventListener("bls-live-restore-media",()=>setBusy(false));
  window.addEventListener("bls-native-live-active",event=>setBusy(event.detail===true));
  // Do not start a native service merely to look up the installed version.
  const check=async()=>{
    if(started||checked||document.visibilityState==="hidden")return;
    started=true;
    const abort=new AbortController();
    const timeout=setTimeout(()=>abort.abort(),5000);
    try {
      const info=await app.getInfo();
      if(info?.id!==packageId || !/^\d{1,10}$/.test(String(info.build||"")))return;
      const result=await fetch(onLogin?"/api/android-update/login":"/api/android-update",{credentials:"same-origin",cache:"no-store",redirect:"error",signal:abort.signal});
      if(result.status===204){checked=true;return;}
      if(!result.ok)return;
      const release=await result.json();
      if(release?.applicationId!==packageId || !Number.isSafeInteger(release.build) ||
          release.build<=Number(info.build) || release.build>2100000000 ||
          !/^\d+\.\d+\.\d+$/.test(release.version||"") || release.version.length>24)return;
      const play="https://play.google.com/store/apps/details?id="+packageId;
      const apk="https://github.com/ttvboblost/Overlay/releases/download/studio-v"+release.version+"/BOB-LOST-STUDIO.apk";
      const privateLanding="https://bob-lost-studio.onrender.com/android-update";
      const isPrivate=release.private===true;
      if(isPrivate ? (onLogin || release.url!==privateLanding) : (release.url!==play&&release.url!==apk))return;
      const home=document.getElementById(onLogin?"androidUpdateLoginHost":"page-overview");
      if(!home)return;
      checked=true;
      panel=document.createElement("section");
      panel.className="panel studio-audio-summary";
      panel.id="nativeStudioUpdate";
      panel.hidden=busy;
      panel.classList.toggle("hidden",busy);
      panel.setAttribute("aria-label","Atualização do aplicativo Android");
      const details=document.createElement("p");
      details.textContent=onLogin?"Studio "+release.version+" está disponível com uma correção de login.":"Studio "+release.version+" está disponível. Você pode atualizar quando terminar de usar o Studio.";
      const link=document.createElement("a");
      link.href=release.url;
      link.rel="noopener noreferrer";
      link.textContent=onLogin?"Baixar correção de login":isPrivate?"Abrir atualização privada":"Ver atualização";
      if(isPrivate)link.target="_blank";
      link.addEventListener("click",event=>{
        if(busy){event.preventDefault();return;}
        if(isPrivate&&cap.Plugins?.Browser?.open){
          event.preventDefault();
          cap.Plugins.Browser.open({url:privateLanding}).catch(()=>{
            details.textContent="Não foi possível abrir. Use Abrir atualização privada novamente.";
          });
        }
      });
      panel.append(details,link);
      home.append(panel);
    } catch {
      // A network delay, old bridge, or a missing release must not interrupt Studio.
    } finally {clearTimeout(timeout);started=false;}
  };
  document.addEventListener("visibilitychange",check);
  window.addEventListener("pageshow",check);
  check();
})();
