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
  let settingsPage=null, settingsHost=null, settingsCheck=null, settingsVersion=null, settingsStatus=null;
  let installedVersion="Versão instalada: verificando…", lastResult="Buscando atualizações…";

  function refreshSettings(){
    if(!settingsCheck)return;
    settingsVersion.textContent=installedVersion;
    settingsStatus.textContent=lastResult+(live&&displayedBuild!==null?" Encerre a live ou a gravação para atualizar.":"");
    settingsCheck.disabled=checking||actionInProgress;
    settingsCheck.textContent=checking?"Verificando…":"Verificar atualizações";
  }
  function placeRelease(){
    if(!panel)return;
    const target=settingsHost&&!settingsPage.classList.contains("hidden")?settingsHost:
      document.getElementById(onLogin?"androidUpdateLoginHost":"page-overview");
    if(target&&panel.parentElement!==target)target.append(panel);
  }
  function mountSettings(){
    if(onLogin||settingsHost)return;
    settingsPage=document.getElementById("page-settings");
    if(!settingsPage)return;
    const card=document.createElement("section"),title=document.createElement("h2"),row=document.createElement("div");
    card.className="panel";
    card.id="nativeStudioUpdateSettings";
    title.textContent="Atualização do aplicativo";
    settingsVersion=document.createElement("p");
    settingsVersion.className="small";
    settingsStatus=document.createElement("p");
    settingsStatus.className="small";
    settingsStatus.setAttribute("role","status");
    settingsStatus.setAttribute("aria-live","polite");
    row.className="row";
    settingsCheck=document.createElement("button");
    settingsCheck.type="button";
    settingsCheck.className="secondary";
    settingsCheck.id="nativeStudioCheckUpdate";
    settingsCheck.addEventListener("click",()=>check(true));
    settingsHost=document.createElement("div");
    row.append(settingsCheck);
    card.append(title,settingsVersion,row,settingsStatus,settingsHost);
    settingsPage.append(card);
    if(typeof MutationObserver==="function"){
      new MutationObserver(placeRelease).observe(settingsPage,{attributes:true,attributeFilter:["class"]});
    }
    refreshSettings();
    placeRelease();
  }
  function clearRelease(){
    panel?.remove();panel=null;displayedBuild=null;currentPanel=null;
  }
  function mediaBusy(){
    try{return live||(!onLogin&&(typeof window.blsAndroidUpdateMediaActive!=="function"||window.blsAndroidUpdateMediaActive()));}
    catch{return true;}
  }
  function setBusy(active){
    live=active;
    if(panel){panel.hidden=active;panel.classList.toggle("hidden",active);}
    refreshSettings();
  }
  window.addEventListener("bls-live-release-media",()=>setBusy(true));
  window.addEventListener("bls-live-restore-media",()=>setBusy(false));
  window.addEventListener("bls-native-live-active",event=>setBusy(event.detail===true));

  function render(release){
    const versionCode=release.versionCode??release.build,versionName=release.versionName??release.version;
    const url=release.apkUrl??release.url, sha256=release.sha256;
    if(panel&&displayedBuild===versionCode){placeRelease();return true;}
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
      link.addEventListener("click",event=>{if(checking||mediaBusy())event.preventDefault();});
      panel.append(details,link);
      home.append(panel);
      placeRelease();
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
      if(checking||actionInProgress)return;
      if(mediaBusy()){
        status.textContent="Encerre a transmissão ou a captura de áudio e câmera antes de atualizar.";
        return;
      }
      const id=++operation;
      actionInProgress=true;
      refreshSettings();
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
        if(id===operation){actionInProgress=false;action.disabled=phase==="downloading";refreshSettings();}
      }
    });
    cancel.addEventListener("click",async()=>{
      if(phase!=="downloading")return;
      ++operation;
      cancel.disabled=true;
      try{await updater.cancel();show("idle","Download cancelado.");}
      catch{show("idle","Não foi possível confirmar o cancelamento. Tente novamente.");}
      finally{actionInProgress=false;cancel.disabled=false;refreshSettings();}
    });
    show("idle");
    panel.append(details,action,cancel,status);
    home.append(panel);
    placeRelease();
    currentPanel={restore};
    void restore();
    return true;
  }

  async function check(force=false){
    mountSettings();
    if(checking||actionInProgress||document.visibilityState==="hidden" ||
        (!force && lastCheckedAt && Date.now()-lastCheckedAt<intervalMs))return;
    checking=true;
    refreshSettings();
    const abort=new AbortController(), timeout=setTimeout(()=>abort.abort(),5000);
    try{
      const info=await app.getInfo();
      if(info?.id!==packageId||!/^\d{1,10}$/.test(String(info.build||""))){
        lastResult="Não foi possível confirmar a versão instalada.";return;
      }
      const currentName=String(info.version||"");
      installedVersion="Versão instalada: "+(/^\d+\.\d+\.\d+$/.test(currentName)&&currentName.length<=24?currentName+" (build "+info.build+")":"build "+info.build);
      const response=await fetch(onLogin?"/api/android-update/login":"/api/android-update",{
        credentials:"same-origin",cache:"no-store",redirect:"error",signal:abort.signal
      });
      if(response.status===204){
        lastCheckedAt=Date.now();clearRelease();lastResult="Nenhuma atualização disponível.";return;
      }
      if(!response.ok){lastResult="Não foi possível verificar atualizações. Tente novamente.";return;}
      const release=await response.json(), versionCode=release?.versionCode??release?.build,
        versionName=release?.versionName??release?.version, url=release?.apkUrl??release?.url;
      const apkUrl="https://github.com/ttvboblost/Overlay/releases/download/studio-v"+versionName+"/BOB-LOST-STUDIO.apk";
      if(release?.applicationId!==packageId||!Number.isSafeInteger(versionCode)||
        versionCode<1||versionCode>2100000000||
        !/^\d+\.\d+\.\d+$/.test(versionName||"")||versionName.length>24||
        (url!==play&&url!==apkUrl)){
        clearRelease();lastResult="Não foi possível verificar a atualização disponível.";return;
      }
      if(versionCode<=Number(info.build)){
        lastCheckedAt=Date.now();clearRelease();lastResult="O aplicativo está atualizado.";return;
      }
      if(!actionInProgress&&render(release)){
        lastCheckedAt=Date.now();lastResult="Versão "+versionName+" disponível.";
      }
    }catch{lastResult="Não foi possível verificar atualizações. Tente novamente.";}
    finally{clearTimeout(timeout);checking=false;refreshSettings();}
  }
  if(!onLogin){
    mountSettings();
    if(!settingsHost&&typeof MutationObserver==="function"){
      const observer=new MutationObserver(()=>{mountSettings();if(settingsHost){observer.disconnect();if(!panel&&!lastCheckedAt)void check();}});
      observer.observe(document.documentElement,{childList:true,subtree:true});
    }
  }
  const onVisible=()=>{if(document.visibilityState!=="hidden"){void check();void currentPanel?.restore();}};
  document.addEventListener("visibilitychange",onVisible);
  window.addEventListener("pageshow",onVisible);
  window.setInterval?.(check,intervalMs);
  void check();
})();
