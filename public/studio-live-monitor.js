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
  window.BobLiveMonitor=Object.freeze({attach});
})();
