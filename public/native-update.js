/* Android update notice in the existing Studio WebView; no automatic navigation. */
(() => {
  "use strict";
  const cap=window.Capacitor, packageId="com.boblost.studio", onLogin=location.pathname==="/login";
  if(location.origin!=="https://bob-lost-studio.onrender.com" ||
      (!onLogin&&!/^\/studio\/[a-zA-Z0-9_-]{4,80}$/.test(location.pathname)) ||
      !cap?.isNativePlatform?.() || cap.getPlatform?.()!=="android")return;
  const app=cap.Plugins?.App, updater=cap.isPluginAvailable?.("StudioAndroidUpdate")===false?
    null:cap.Plugins?.StudioAndroidUpdate;
  if(!app?.getInfo)return;

  const intervalMs=300000, play="https://play.google.com/store/apps/details?id="+packageId;
  let live=false, checking=false, lastCheckedAt=0, panel=null, displayedBuild=null;
  let currentPanel=null, actionInProgress=false;
  function mediaBusy(){
    try{return live||(!onLogin&&(typeof window.blsAndroidUpdateMediaActive!=="function"||window.blsAndroidUpdateMediaActive()));}
    catch{return true;}
  }
  function setBusy(active){
    live=active;
    if(panel){panel.hidden=active;panel.classList.toggle("hidden",active);}
  }
  window.addEventListener("bls-live-release-media",()=>setBusy(true));
  window.addEventListener("bls-live-restore-media",()=>setBusy(false));
  window.addEventListener("bls-native-live-active",event=>setBusy(event.detail===true));

  function render(release){
    const versionCode=release.versionCode??release.build,versionName=release.versionName??release.version;
    const url=release.apkUrl??release.url, sha256=release.sha256;
    if(panel&&displayedBuild===versionCode)return true;
    const home=document.getElementById(onLogin?"androidUpdateLoginHost":"page-overview");
    if(!home)return false;
    panel?.remove();
    displayedBuild=versionCode;
    panel=document.createElement("section");
    panel.className="panel studio-audio-summary";
    panel.id="nativeStudioUpdate";
    panel.hidden=live;
    panel.classList.toggle("hidden",live);
    panel.setAttribute("aria-label","Atualização do aplicativo Android");
    const details=document.createElement("p");
    details.textContent=onLogin?"Studio "+versionName+" está disponível com uma correção de login.":"Nova versão disponível: Studio "+versionName+". Atualize quando terminar de usar o Studio.";

    const direct=url!==play, digestOK=typeof sha256==="string"&&/^[a-f0-9]{64}$/.test(sha256);
    if(!direct||!updater?.prepare||!digestOK){
      const link=document.createElement("a");
      link.href=url;
      link.rel="noopener noreferrer";
      link.textContent=onLogin?"Baixar correção de login":"Ver atualização";
      link.addEventListener("click",event=>{if(live||(!onLogin&&window.blsAndroidUpdateMediaActive?.()))event.preventDefault();});
      panel.append(details,link);
      home.append(panel);
      currentPanel=null;
      return true;
    }

    const action=document.createElement("button"), cancel=document.createElement("button"), status=document.createElement("p");
    action.type=cancel.type="button";
    cancel.className="secondary";
    cancel.textContent="Cancelar download";
    status.setAttribute("role","status");
    status.setAttribute("aria-live","polite");
    let phase="idle", operation=0;
    function show(next,note=""){
      phase=next;
      action.textContent=next==="ready"?"Instalar atualização":next==="permission"?"Permitir instalação":next==="downloading"?"Baixando…":"Baixar atualização";
      action.disabled=next==="downloading";
      cancel.hidden=next!=="downloading";
      status.textContent=note;
    }
    async function restore(){
      try{
        const state=await updater.status();
        if(state?.state==="ready"&&state.versionCode===versionCode&&phase==="idle"&&!actionInProgress)
          show(state.canInstall?"ready":"permission");
      }catch{/* Leave the download button available. */}
    }
    action.addEventListener("click",async()=>{
      if(actionInProgress)return;
      if(mediaBusy()){
        status.textContent="Encerre a transmissão ou a captura de áudio e câmera antes de atualizar.";
        return;
      }
      const id=++operation;
      actionInProgress=true;
      action.disabled=true;
      try{
        if(phase==="permission"){
          const allowed=await updater.requestInstallPermission();
          show(allowed?.granted?"ready":"permission",allowed?.granted?"Permissão liberada. Toque em Instalar atualização.":"Permissão não concedida. A versão atual não foi alterada.");
        }else if(phase==="ready"){
          const result=await updater.install();
          show("ready",result?.state==="cancelled"?"Instalação cancelada.":"O instalador foi fechado. Se precisar, tente novamente.");
        }else{
          show("downloading","O Studio pode continuar aberto enquanto o APK é baixado.");
          const result=await updater.prepare({applicationId:packageId,versionCode,versionName,apkUrl:url,sha256});
          if(id!==operation)return;
          if(result?.state!=="ready"||result.versionCode!==versionCode)throw Error("UPDATE_FAILED");
          show(result.canInstall?"ready":"permission","Download verificado. A instalação ainda precisa da sua confirmação.");
        }
      }catch(error){
        if(id!==operation)return;
        switch(error?.code){
          case "INSTALL_PERMISSION":show("permission","O Android exige permissão para o Studio instalar esta atualização.");break;
          case "BUSY":show(phase==="downloading"?"idle":phase,"Encerre a live ou a gravação antes de atualizar.");break;
          case "NOT_FOREGROUND":show(phase==="downloading"?"idle":phase,"Volte ao Studio para continuar.");break;
          case "CANCELLED":show("idle","Download cancelado.");break;
          case "INVALID_RELEASE":show("idle","Pacote não verificado. Nada foi instalado.");break;
          default:show(phase==="ready"?"ready":"idle","Não foi possível concluir. Tente novamente; a versão atual continua instalada.");
        }
      }finally{
        if(id===operation){actionInProgress=false;action.disabled=phase==="downloading";}
      }
    });
    cancel.addEventListener("click",async()=>{
      if(phase!=="downloading")return;
      ++operation;
      cancel.disabled=true;
      try{await updater.cancel();show("idle","Download cancelado.");}
      catch{show("idle","Não foi possível confirmar o cancelamento. Tente novamente.");}
      finally{actionInProgress=false;cancel.disabled=false;}
    });
    show("idle");
    panel.append(details,action,cancel,status);
    home.append(panel);
    currentPanel={restore};
    void restore();
    return true;
  }

  async function check(){
    if(checking||actionInProgress||document.visibilityState==="hidden" ||
        (lastCheckedAt && Date.now()-lastCheckedAt<intervalMs))return;
    checking=true;
    const abort=new AbortController(), timeout=setTimeout(()=>abort.abort(),5000);
    try{
      const info=await app.getInfo();
      if(info?.id!==packageId||!/^\d{1,10}$/.test(String(info.build||"")))return;
      const response=await fetch(onLogin?"/api/android-update/login":"/api/android-update",{
        credentials:"same-origin",cache:"no-store",redirect:"error",signal:abort.signal
      });
      if(response.status===204){lastCheckedAt=Date.now();panel?.remove();panel=null;displayedBuild=null;currentPanel=null;return;}
      if(!response.ok)return;
      const release=await response.json(), versionCode=release?.versionCode??release?.build,
        versionName=release?.versionName??release?.version, url=release?.apkUrl??release?.url;
      const apkUrl="https://github.com/ttvboblost/Overlay/releases/download/studio-v"+versionName+"/BOB-LOST-STUDIO.apk";
      if(release?.applicationId!==packageId||!Number.isSafeInteger(versionCode)||
        versionCode<=Number(info.build)||versionCode>2100000000||
        !/^\d+\.\d+\.\d+$/.test(versionName||"")||versionName.length>24||
        (url!==play&&url!==apkUrl)){
        lastCheckedAt=Date.now();panel?.remove();panel=null;displayedBuild=null;currentPanel=null;return;
      }
      if(!actionInProgress&&render(release))lastCheckedAt=Date.now();
    }catch{/* Network failure does not block startup or interrupt an open session. */}
    finally{clearTimeout(timeout);checking=false;}
  }
  const onVisible=()=>{if(document.visibilityState!=="hidden"){void check();void currentPanel?.restore();}};
  document.addEventListener("visibilitychange",onVisible);
  window.addEventListener("pageshow",onVisible);
  window.setInterval?.(check,intervalMs);
  void check();
})();
