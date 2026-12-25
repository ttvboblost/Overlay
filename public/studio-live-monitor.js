/* Local, opt-in snapshots from the live encoder; never opens a capture or embeds the app. */
(function () {
  "use strict";
  const RATE_MS = 3000;
  const JPEG = /^(?:[A-Za-z0-9+/]{4})+(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
  function attach({button, image, status, isVisible, plugin, schedule=setTimeout, cancel=clearTimeout}) {
    let enabled=false, epoch=0, timer=null, pending=false, checked=false;
    button.disabled=true;
    const note=text=>{if(status.textContent!==text)status.textContent=text;};
    const paint=()=>{
      button.textContent=enabled?"Ocultar retorno":"Mostrar retorno";
      button.setAttribute("aria-pressed",String(enabled));
    };
    function clearImage(){
      image.hidden=true;
      image.removeAttribute("src");
    }
    function stop(message="Prévia local desligada."){
      enabled=false;
      ++epoch;
      if(timer!==null){cancel(timer);timer=null;}
      clearImage();
      note(message);
      paint();
    }
    async function sample(){
      if(!enabled||pending)return;
      if(!isVisible()){stop();return;}
      const generation=epoch;
      pending=true;
      try{
        const frame=await plugin.sampleLivePreview();
        if(!enabled||epoch!==generation)return;
        if(!isVisible()||frame?.status==="hidden"){stop();return;}
        if(frame?.status==="idle"){stop("Inicie a transmissão neste aparelho para ver o retorno.");return;}
        if(frame?.status==="pressure"){
          clearImage();
          note("Retorno pausado para preservar a transmissão.");
        }else if(frame?.status==="ready"&&typeof frame.jpeg==="string"&&frame.jpeg.length<=12000&&JPEG.test(frame.jpeg)){
          image.src="data:image/jpeg;base64,"+frame.jpeg;
          image.hidden=false;
          note("Imagem real do encoder · sem áudio · atualiza a cada 3 s");
        }else{
          clearImage();
          note("Aguardando imagem do encoder…");
        }
      }catch{
        if(epoch===generation)stop("Não foi possível receber a imagem. Tente abrir o retorno novamente.");
      }finally{
        pending=false;
        if(enabled&&timer===null)timer=schedule(()=>{timer=null;void sample();},RATE_MS);
      }
    }
    button.onclick=()=>{
      if(enabled){stop();return;}
      if(button.disabled||!isVisible())return;
      enabled=true;
      ++epoch;
      paint();
      note("Buscando a imagem do encoder…");
      void sample();
    };
    async function sync(){
      if(!isVisible()){
        if(enabled)stop();
        return;
      }
      if(checked)return;
      checked=true;
      try{
        const caps=await plugin.getCapabilities();
        button.disabled=caps?.localLivePreview!==true;
        if(button.disabled)note("O retorno do encoder exige a versão do Android que inclui esse recurso.");
      }catch{
        checked=false;
        note("Não foi possível consultar o encoder deste aparelho.");
      }
    }
    paint();
    return {sync, stop};
  }
  // Home gives priority to the real, silent encoder image. An optional
  // same-account remote preview uses the existing live/recording sessions;
  // no new camera, MediaProjection, audio track, or WebView is started.
  function attachHome({stage,image,status,remoteButton,isVisible,plugin,fetchRemote,remotePreference,saveRemotePreference=()=>{},schedule=setTimeout,cancel=clearTimeout}){
    let enabled=Boolean(remotePreference),epoch=0,timer=null,pending=false,running=false,controller=null,remoteKind="",localSupported;
    const note=text=>{if(status.textContent!==text)status.textContent=text;};
    function clear(message){
      image.hidden=true;image.removeAttribute("src");stage.classList.remove("hidden");stage.style?.removeProperty("display");
      note(message);
    }
    function show(jpeg,label){
      if(typeof jpeg!=="string"||jpeg.length>12000||!jpeg.startsWith("/9j/")||!JPEG.test(jpeg)){clear("Aguardando imagem real do encoder…");return;}
      image.src="data:image/jpeg;base64,"+jpeg;image.hidden=false;stage.classList.add("hidden");stage.style?.setProperty("display","none","important");note(label);
    }
    function paint(){
      if(!remoteButton)return;
      remoteButton.hidden=!fetchRemote;
      remoteButton.textContent=enabled?"Desligar retorno remoto":"Ver retorno de outro celular";
      remoteButton.setAttribute("aria-pressed",String(enabled));
    }
    function stop(){
      running=false;epoch++;if(timer!==null){cancel(timer);timer=null;}
      controller?.abort();controller=null;remoteKind="";
      clear("Composição da cena · sem retorno do encoder.");
    }
    function sync(){
      if(!isVisible()){stop();return;}
      if(running)return;
      running=true;
      if(!pending)void sample();
    }
    async function sample(){
      if(!running||!isVisible()||pending)return;
      const generation=epoch;
      pending=true;let delay=3000;
      const current=()=>running&&generation===epoch&&isVisible();
      try{
        if(plugin&&localSupported===undefined){
          try{localSupported=(await plugin.getCapabilities())?.localLivePreview===true;}catch{localSupported=undefined;}
          if(!current())return;
        }
        if(localSupported&&plugin){
          const local=await plugin.getStatus().catch(()=>null);
          if(!current())return;
          if(["live","recording"].includes(local?.state)){
            const frame=await plugin.sampleLivePreview();
            if(!current())return;
            if(frame?.status==="ready")show(frame.jpeg,"Imagem real do encoder deste celular · sem áudio");
            else clear(frame?.status==="pressure"?"Retorno pausado para preservar a captura.":"Aguardando imagem real do encoder deste celular…");
            return;
          }
          if(["starting","adjusting","reconnecting","stopping"].includes(local?.state)){
            clear("Encoder local preparando ou encerrando a captura…");return;
          }
        }
        if(enabled&&fetchRemote){
          delay=5000;
          controller=new AbortController();
          const request=async kind=>fetchRemote(kind,controller.signal);
          // Once a recording is confirmed, reuse that status endpoint until it ends.
          let result=remoteKind==="recording"?await request("recording"):await request("live");
          if(!current())return;
          if(remoteKind==="recording"&&result?.state==="recording"){
            show(result.frame,"Imagem real da gravação no outro celular · sem áudio");return;
          }
          if(remoteKind==="recording")result=await request("live");
          if(!current())return;
          if(result?.live===true&&result?.state==="live"){
            remoteKind="live";
            if(result.previewAvailable!==true)clear("Transmissão remota ativa · retorno exige APK compatível.");
            else show(result.frame,"Imagem real da transmissão no outro celular · sem áudio");
            return;
          }
          result=await request("recording");
          if(!current())return;
          if(result?.state==="recording"){
            remoteKind="recording";show(result.frame,"Imagem real da gravação no outro celular · sem áudio");return;
          }
          remoteKind="";delay=15000;
          clear("Aguardando transmissão ou gravação no outro celular…");
        }else{
          delay=10000;
          clear("Composição da cena · captura de tela ainda não iniciada neste aparelho.");
        }
      }catch{
        if(current()){delay=15000;clear("Retorno indisponível · confira a conexão ou o encoder.");}
      }finally{
        pending=false;controller=null;
        if(running&&isVisible()&&timer===null){
          const next=generation===epoch?delay:0;
          timer=schedule(()=>{timer=null;void sample();},next);
        }
      }
    }
    image.onerror=()=>{if(running&&isVisible()&&!image.hidden)clear("Não foi possível exibir a imagem do encoder.");};
    if(remoteButton)remoteButton.onclick=()=>{
      enabled=!enabled;saveRemotePreference(enabled);paint();stop();sync();
    };
    paint();
    return {sync,stop};
  }
  window.BobLiveMonitor=Object.freeze({attach,attachHome});
})();
