(async () => {
  const pathParts = location.pathname.split("/").filter(Boolean);
  const mode = pathParts[0] === "audio" ? "audio" : pathParts[0] === "output" ? "output" : "studio";
  const key = pathParts[1] || (()=>{try{return localStorage.getItem("blsStudioRoomKey")||"boblost-demo";}catch{return "boblost-demo";}})();
  if(mode==="studio"&&pathParts[1]){try{localStorage.setItem("blsStudioRoomKey",key);}catch{}}
  // Shared helpers are provided by studio-core.js, loaded synchronously before this app.
  const studioCore = window.BobLostStudioCore;
  if (!studioCore) throw new Error("Módulo central do Studio não foi carregado.");
  const { safeStorageSet, esc, validHttps, validImageSource, isAnimatedGifSource, formatNativeCountdown, calculateOutputCanvasGeometry, startLayerResize, preserveStreamlabsChatTransparency, resetChatPreviewFrames, fitChatPreviewFrame } = studioCore;
  const nativeLiveEnabled=Boolean(document.querySelector('meta[name="bls-studio-native-live"][content="1"]'));
  const studio = document.getElementById("studio");
  const output = document.getElementById("output");
  const outputCanvas = document.createElement("div");
  outputCanvas.className = "output-canvas";
  let state = mode==="output"&&window.__BOB_LOST_OUTPUT_BOOT__&&typeof window.__BOB_LOST_OUTPUT_BOOT__==="object"?window.__BOB_LOST_OUTPUT_BOOT__:null;
  let renderVisualSceneGallery=()=>{};
  let studioStateFromCache=false;
  let studioStateIsPlaceholder=false;
  if(mode==="studio"){
    try{
      const cached=JSON.parse(localStorage.getItem("blsStudioState:"+key)||"null");
      if(cached&&Array.isArray(cached.scenes)&&Array.isArray(cached.layers)){
        state=cached;studioStateFromCache=true;
      }
    }catch(_){/* Cache local inválido: o estado remoto continua sendo a fonte oficial. */}
    if(!state){state={scenes:[],layers:[],deck:[],settings:{},currentScene:null};studioStateIsPlaceholder=true;}
  }
  if (mode === "output" || mode === "audio") { document.documentElement.classList.add("output-mode"); document.body.classList.add("output-mode"); document.documentElement.style.cssText += ";background:transparent!important"; document.body.style.cssText += ";background:transparent!important;margin:0;padding:0;overflow:hidden"; output.style.cssText += ";display:block!important;visibility:visible!important;background:transparent!important"; output.appendChild(outputCanvas); }
  function fitOutputCanvas() {
    if ((mode !== "output" && mode !== "audio") || !outputCanvas) return;
    // Mede a área efetiva do elemento de saída, não apenas a janela do navegador.
    // Em Browser Sources móveis, o viewport interno pode mudar sem window.innerWidth
    // refletir imediatamente o novo tamanho.
    const bounds = output.getBoundingClientRect();
    // Do not install a bogus 1px layout while a host temporarily hides its source.
    if (!(bounds.width > 0 && bounds.height > 0)) return;
    const width = bounds.width;
    const height = bounds.height;
    const scene = mode === "output" && state?.scenes?.find(item => String(item.id) === String(state.currentScene));
    const portrait = scene?.orientation === "portrait";
    // Preenche exatamente o retângulo da fonte, sem cortar nenhuma borda da cena.
    const { baseWidth, baseHeight, scaleX, scaleY } = calculateOutputCanvasGeometry(width, height, portrait);
    outputCanvas.style.width = baseWidth + "px";
    outputCanvas.style.height = baseHeight + "px";
    outputCanvas.style.left = "0";
    outputCanvas.style.top = "0";
    outputCanvas.style.transform = "scale(" + scaleX + "," + scaleY + ")";
    outputCanvas.style.transformOrigin = "0 0";
  }
  if (mode === "output" || mode === "audio") {
    fitOutputCanvas();
    window.addEventListener("resize", fitOutputCanvas, {passive:true});
    window.addEventListener("orientationchange", fitOutputCanvas, {passive:true});
    // Embedded hosts may restore a WebView without a window resize event.
    const refitRestoredOutput = () => {
      if (document.hidden) return;
      fitOutputCanvas();
      requestAnimationFrame(fitOutputCanvas);
    };
    window.addEventListener("pageshow", refitRestoredOutput, {passive:true});
    document.addEventListener("visibilitychange", refitRestoredOutput);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", fitOutputCanvas, {passive:true});
    if ("ResizeObserver" in window) {
      const outputSizeObserver = new ResizeObserver(() => fitOutputCanvas());
      outputSizeObserver.observe(output);
    }
  }
  const wsProtocol = location.protocol === "https:" ? "wss:" : "ws:";
  let ws = null;
  let selectedLayerId = null;
  let editorEntrySnapshot = null, editorAspectLocked = false, editorPreviewClean = false;
  let reconnectDelay = 1000;
  let reconnectTimer = null;
  let initialStateTimer = null;
  let pendingSave = false;
  let awaitingInitialState = false;
  let lastOutputSignature = "";
  let cameraFrame = null;

  let cameraFrameUrl = "";
  let micStream=null,micAnalyser=null,micAudioContext=null,micSourceNode=null,micPcmProcessor=null,micSilentGain=null,micDevices=[],audioListenerCount=0,audioBytesSent=0,audioStatsTimer=null,micMeterRaf=null,micInputGain=1;
  let micMutedByUser=false, micOpening=false, micNeedsSelection=false, micRevision=0, micRefreshId=0;
  const micPref=name=>"studio.mic."+key+"."+name;
  function readMicPref(name){
    try{return localStorage.getItem(micPref(name));}catch{return null;}
  }
  const externalMic=()=>document.getElementById("micExternal")?.checked===true;
  const gainPref=()=>externalMic()?"externalGain":"gain";
  function restoreMicGain(){
    const saved=Number(readMicPref(gainPref()));
    micInputGain=saved>=0.5&&saved<=4?saved:1;
  }
  let micSkipped=0,rxUnderruns=0;
  let micCutEnabled=false,micCutGraph=null,micCutButton=null;
  function renderMicCut(){
    if(!micCutButton)return;
    const unavailable=!!micAudioContext&&!micCutGraph;
    micCutButton.disabled=unavailable;
    micCutButton.setAttribute("aria-pressed",String(!unavailable&&micCutEnabled));
    micCutButton.textContent="Corte de graves · "+(unavailable?"Indisponível":micCutEnabled?"80 Hz":"Desligado");
  }
  function setMicCut(enabled){
    micCutEnabled=enabled;
    if(micCutGraph){
      const {dry,wet,ctx}=micCutGraph,now=ctx.currentTime;
      // Complementary envelopes share a clock and continue from their current values.
      dry.gain.setTargetAtTime(enabled?0:1,now,0.008);
      wet.gain.setTargetAtTime(enabled?1:0,now,0.008);
    }
    renderMicCut();
  }
  function micVoicePath(ctx,source){
    micCutGraph=null;
    let filter,dry,wet,sum;
    try{
      filter=ctx.createBiquadFilter();
      filter.type="highpass";
      filter.frequency.value=80;
      filter.Q.value=20*Math.log10(Math.SQRT1_2); // Web Audio highpass Q in dB, Butterworth response.
      dry=ctx.createGain();wet=ctx.createGain();sum=ctx.createGain();
      dry.gain.value=micCutEnabled?0:1;
      wet.gain.value=micCutEnabled?1:0;
      dry.connect(sum);filter.connect(wet);wet.connect(sum);
      source.connect(filter);source.connect(dry);
      micCutGraph={ctx,dry,wet};
    }catch{
      for(const node of [filter,dry,wet,sum])try{node?.disconnect();}catch{}
    }
    renderMicCut();
    return micCutGraph?sum:source;
  }
  let audioRxContext=null,audioRxGain=null,audioRxNextTime=0,audioRxBytes=0,audioRxPackets=0;
  const AUDIO_PCM_RATE=24000;
  const isExternalAudioInput=device=>/bluetooth|\bbt\b|hands.?free|headset|v8|usb|external|wired|line.?in/i.test(device?.label||"");
  // Gain reduction follows the 24 kHz output clock, including across PCM blocks.
  const compressorAttack=Math.exp(-1/(AUDIO_PCM_RATE*0.005));
  const compressorRelease=Math.exp(-1/(AUDIO_PCM_RATE*0.150));
  const limiterRelease=Math.exp(-1/(AUDIO_PCM_RATE*0.080));
  const voiceThreshold=10**(-18/20);
  const peakCeiling=10**(-1/20);
  let compressVoice=false,limitPeaks=true,voiceGain=1,peakGain=1;
  function resetDynamics(){voiceGain=1;peakGain=1;}
  function processMicSample(sample){
    if(!Number.isFinite(sample))return 0;
    if(compressVoice){
      const level=Math.abs(sample);
      const target=level>voiceThreshold?(voiceThreshold/level)**(2/3):1;
      voiceGain=target+(voiceGain-target)*(target<voiceGain?compressorAttack:compressorRelease);
      sample*=voiceGain;
    }
    if(limitPeaks){
      // Immediate attenuation with gradual recovery. No lookahead or added queue.
      peakGain=Math.min(1+(peakGain-1)*limiterRelease,peakCeiling/Math.max(Math.abs(sample),peakCeiling));
      sample*=peakGain;
    }
    return Math.max(-1,Math.min(1,sample));
  }
  function stopMicPcmTransport(){
    resetDynamics();
    const reduction=document.getElementById("micReduction");if(reduction)reduction.textContent="Redução de ganho 0,0 dB";
    if(micMeterRaf!==null){cancelAnimationFrame(micMeterRaf);micMeterRaf=null;}
    if(audioStatsTimer){clearInterval(audioStatsTimer);audioStatsTimer=null;}
    if(micPcmProcessor){micPcmProcessor.onaudioprocess=null;try{micPcmProcessor.disconnect();}catch{}micPcmProcessor=null;}
    if(micSourceNode){try{micSourceNode.disconnect();}catch{}micSourceNode=null;}
    if(micAnalyser){try{micAnalyser.disconnect();}catch{}micAnalyser=null;}
    if(micSilentGain){try{micSilentGain.disconnect();}catch{}micSilentGain=null;}
    if(micAudioContext){const old=micAudioContext;micAudioContext=null;try{old.close().catch(()=>{});}catch{}}
    micCutGraph=null;renderMicCut();
  }
  function pcm16FromFloat(input,inputRate){
    const ratio=inputRate/AUDIO_PCM_RATE;
    const length=Math.max(0,Math.floor(input.length/ratio));
    const pcm=new Int16Array(length);
    for(let i=0;i<length;i++){
      const position=i*ratio,index=Math.floor(position),fraction=position-index;
      const a=input[Math.min(index,input.length-1)]||0;
      const b=input[Math.min(index+1,input.length-1)]||a;
      const sample=processMicSample((a+(b-a)*fraction)*micInputGain);
      pcm[i]=sample<0?Math.round(sample*32768):Math.round(sample*32767);
    }
    return pcm;
  }
  function updateMicAudioStatus(){
    const status=document.getElementById("micStatus");if(!status||!micStream)return;
    const track=micStream.getAudioTracks()[0];
    const actual=micDevices.find(d=>d.deviceId===track?.getSettings?.().deviceId);
    const name=actual?.label||track?.label||"entrada selecionada";
    const listenerText=audioListenerCount>0?audioListenerCount+" receptor(es) de áudio conectado(s)":"aguardando o receptor de áudio do Streamlabs";
    const socketText=ws?.readyState===WebSocket.OPEN?"servidor WSS conectado":"servidor reconectando";
    const reduction=document.getElementById("micReduction");
    if(reduction)reduction.textContent="Redução de ganho "+Math.max(0,-20*Math.log10(voiceGain*peakGain)).toFixed(1).replace(".",",")+" dB";
    const transport=track?.enabled===false?"MUTADO":
      !ws||ws.readyState!==WebSocket.OPEN?"envio pausado":
      ws.bufferedAmount>48*1024?"envio pausado por congestionamento":
      audioBytesSent===0?"aguardando o primeiro pacote":"PCM 24 kHz";
    const settings=track?.getSettings?.()||{};
    const filters=[["Eco",settings.echoCancellation],["Ruído",settings.noiseSuppression]]
      .filter(([,value])=>typeof value==="boolean")
      .map(([name,value])=>name+": "+(value?"filtro ligado":"filtro desligado"));
    status.textContent= "MIC: "+name+" • GANHO "+Math.round(micInputGain*100)+"% • "+transport+" • "+(audioBytesSent/1024).toFixed(1)+" KB enviados • "+micSkipped+" blocos não enviados • "+listenerText+" • "+socketText+(filters.length?" • "+filters.join(" • "):"");
  }
  function startMicPcmTransport(){
    if(!micStream)throw new Error("A entrada de áudio não está ativa.");
    const AudioContextClass=window.AudioContext||window.webkitAudioContext;
    if(!AudioContextClass)throw new Error("Este navegador não oferece Web Audio para transmitir o áudio.");
    micAudioContext=new AudioContextClass({latencyHint:"interactive"});
    const resume=micAudioContext.resume();
    micSourceNode=micAudioContext.createMediaStreamSource(micStream);
    micAnalyser=micAudioContext.createAnalyser();micAnalyser.fftSize=256;
    const voice=micVoicePath(micAudioContext,micSourceNode);
    voice.connect(micAnalyser);
    if(typeof micAudioContext.createScriptProcessor!=="function")throw new Error("O navegador não oferece o processador de áudio necessário.");
    micPcmProcessor=micAudioContext.createScriptProcessor(2048,1,1);
    micSilentGain=micAudioContext.createGain();micSilentGain.gain.value=0;
    voice.connect(micPcmProcessor);
    micPcmProcessor.connect(micSilentGain);micSilentGain.connect(micAudioContext.destination);
    const sourceStream=micStream;
    micPcmProcessor.onaudioprocess=event=>{
      if(micStream!==sourceStream||!sourceStream.getAudioTracks()[0]?.enabled)return;
      if(!micStream||!ws||ws.readyState!==WebSocket.OPEN||ws.bufferedAmount>48*1024){micSkipped++;return;}
      const input=event.inputBuffer.getChannelData(0);
      const pcm=pcm16FromFloat(input,micAudioContext.sampleRate);
      if(!pcm.length)return;
      try{ws.send(pcm.buffer);audioBytesSent+=pcm.byteLength;}catch{micSkipped++;}
    };
    return resume;
  }
  async function refreshMicrophoneDevices(requestPermission=false){
    const select=document.getElementById("micDevice");if(!select||!navigator.mediaDevices?.enumerateDevices)return;
    const status=document.getElementById("micStatus");
    const refreshId=++micRefreshId;
    try{
      if(requestPermission===true&&!micStream&&!micOpening){
        micOpening=true;
        try{
        status.textContent="Autorizando a identificação das entradas de áudio…";
        const permissionStream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
        permissionStream.getTracks().forEach(track=>track.stop());
        }finally{micOpening=false;}
      }
      const devices=await navigator.mediaDevices.enumerateDevices();
      if(refreshId!==micRefreshId)return;
      micDevices=devices.filter(d=>d.kind==="audioinput"&&d.label?.trim()&&!/^(speakerphone|headset earpiece)$/i.test(d.label.trim()));
      const previous=select.value;
      select.replaceChildren();
      const placeholder=document.createElement("option");placeholder.value="";placeholder.textContent="Selecione a entrada de áudio";select.appendChild(placeholder);
      micDevices.forEach(device=>{
        const option=document.createElement("option");option.value=device.deviceId;
        option.textContent=(isExternalAudioInput(device)?"🎧 ":"")+device.label;
        option.dataset.external=isExternalAudioInput(device)?"true":"false";select.appendChild(option);
      });
      if(previous&&micDevices.some(d=>d.deviceId===previous))select.value=previous;
      else if(previous){
        micNeedsSelection=true;
        stopStudioMicrophone("Entrada removida. Selecione outra entrada antes de ativar.");
        return;
      }else if(!micNeedsSelection&&!externalMic()&&micDevices.length)select.value=micDevices[0].deviceId;
      if(micNeedsSelection||micStream)return;
      if(status)status.textContent=micDevices.length
        ? micDevices.length+" entrada(s) de áudio disponíveis. Selecione manualmente a que deseja usar."
        : "Nenhuma entrada de áudio disponível. Conecte um microfone e atualize as entradas.";
    }catch(error){
      if(status)status.textContent="Não foi possível atualizar as entradas: "+(error.name==="NotAllowedError"?"permissão de microfone negada. Autorize o microfone para este site nas permissões do Chrome.":error.message);
    }
  }
  let deckTransmitterPeak=null;
  globalThis.window?.addEventListener?.("bls-deck-transmitter-peak",event=>{
    const level=Number.isInteger(event.detail)?Math.max(0,Math.min(100,event.detail)):null;
    if(level===null&&deckTransmitterPeak===null)return;
    deckTransmitterPeak=level;
    const bar=document.getElementById("micMeter"),text=document.getElementById("micLevelText");
    const label=level===null?"MIC LOCAL":("ÁUDIO DO TRANSMISSOR • "+level+"%");
    if(bar){bar.style.width=(level??0)+"%";bar.parentElement?.classList.toggle("mic-clipping",level!==null&&level>=98);bar.parentElement?.setAttribute("aria-label",label);bar.parentElement?.setAttribute("title",label);}
    if(text)text.textContent=label;
  });
  function stopStudioMicrophone(message="Microfone desconectado."){micRevision++;const status=document.getElementById("micStatus"),start=document.getElementById("micStart"),mute=document.getElementById("micMute"),stop=document.getElementById("micStop");if(micStream){micStream.getTracks().forEach(track=>track.stop());micStream=null;}stopMicPcmTransport();if(start){start.disabled=false;start.textContent="ATIVAR MIC";start.setAttribute("aria-pressed","false");}if(mute){mute.disabled=true;mute.textContent="MUTAR";mute.setAttribute("aria-pressed","false");}if(stop)stop.disabled=true;(deckTransmitterPeak===null?["micMeter","deckMicMeter"]:[]).forEach(id=>{const bar=document.getElementById(id);if(bar){bar.style.width="0%";bar.parentElement?.classList?.remove("mic-clipping");bar.parentElement?.setAttribute?.("aria-label","Sem sinal");}});(deckTransmitterPeak===null?["micLevelText","deckMicLevelText"]:[]).forEach(id=>{const el=document.getElementById(id);if(el)el.textContent="SEM SINAL • "+message;});if(status)status.textContent=message;}
  async function startStudioMicrophone(){
    const status=document.getElementById("micStatus"),start=document.getElementById("micStart"),mute=document.getElementById("micMute"),stop=document.getElementById("micStop"),select=document.getElementById("micDevice");
    if(micOpening)return;
    if(window.Capacitor?.getPlatform?.()==="android"&&window.Capacitor?.Plugins?.BobLive){
      // Re-check at the entry point: visibility of the browser relay is not the safety gate.
      try{
        const caps=await window.Capacitor.Plugins.BobLive.getCapabilities();
        if(caps?.externalMicOnly===true){
          status.textContent="No APK, use a entrada externa do Mixer nativo. O envio de microfone pelo navegador fica separado.";
          return;
        }
      }catch{
        status.textContent="Não foi possível confirmar a entrada de áudio do APK.";
        return;
      }
    }
    if(micStream?.active){stopStudioMicrophone("Microfone desativado pelo controle do mixer.");return;}
    if(!navigator.mediaDevices?.getUserMedia){status.textContent="Captura de áudio indisponível. Abra o Studio em HTTPS no Chrome.";return;}
    const chosen=select?.value||"";
    if((micNeedsSelection&&!chosen)||(externalMic()&&(!chosen||chosen==="default"))){
      status.textContent="Em Entrada, atualize e escolha o microfone da mesa ou outra entrada específica.";
      if(document.getElementById("micInputs")?.closest?.("#page-audio"))select.focus();
      else document.getElementById("micSettings").showModal();
      return;
    }
    const revision=++micRevision;
    micOpening=true;
    try{
      start.disabled=true;status.textContent="Solicitando acesso ao microfone do Android…";
      const echoControl=document.getElementById("micEchoCancellation");const antiEcho=echoControl?echoControl.checked:true;const noiseControl=document.getElementById("micNoiseSuppression");const noiseSuppression=noiseControl?noiseControl.checked:true;const audio={echoCancellation:antiEcho,noiseSuppression,autoGainControl:false,channelCount:1};
      if(chosen&&chosen!=="default")audio.deviceId={exact:chosen};
      let stream;
      try{stream=await navigator.mediaDevices.getUserMedia({audio,video:false});}
      catch(deviceError){if(!audio.deviceId)throw deviceError;throw new Error("Não foi possível abrir a entrada selecionada. Reconecte a mesa ou selecione outra entrada manualmente. "+(deviceError.message||""));}
      if(revision!==micRevision){stream.getTracks().forEach(track=>track.stop());return;}
      micStream=stream;
      const activeTrack=stream.getAudioTracks()[0];
      const actualId=activeTrack?.getSettings?.().deviceId;
      if(!activeTrack||activeTrack.readyState==="ended"||(audio.deviceId&&actualId&&actualId!==chosen)){
        throw new Error("A entrada selecionada não está disponível.");
      }
      // Apply the user's mute before attaching the replacement input to Web Audio.
      if(micMutedByUser)activeTrack.enabled=false;
      activeTrack.addEventListener("ended",()=>{
        if(stream===micStream)stopStudioMicrophone("A entrada de áudio foi desconectada pelo Android.");
      },{once:true});
      await refreshMicrophoneDevices();
      if(revision!==micRevision)return;
      audioBytesSent=0;micSkipped=0;
      await startMicPcmTransport();
      if(revision!==micRevision)return;
      const data=new Uint8Array(micAnalyser.frequencyBinCount);
      const meter=()=>{
        if(!micAnalyser||!micStream?.active){micMeterRaf=null;return;}
        micAnalyser.getByteTimeDomainData(data);let sum=0;
        for(const value of data){const n=(value-128)/128;sum+=n*n;}
        const rms=Math.sqrt(sum/data.length)*micInputGain;let peak=0;for(const value of data)peak=Math.max(peak,Math.abs((value-128)/128)*micInputGain);const level=Math.max(rms,peak*.72);const percent=Math.min(100,Math.round(level*100));const label=peak>=.98?"PICO / CLIP":level<.06?"SINAL BAIXO":level<.45?"NÍVEL BOM":level<.75?"ALTO — REDUZA":"MUITO ALTO";(deckTransmitterPeak===null?["micMeter","deckMicMeter"]:[]).forEach(id=>{const bar=document.getElementById(id);if(bar){
          bar.style.width=percent+"%";
          bar.parentElement?.classList?.toggle("mic-clipping",peak>=.98);
          bar.parentElement?.setAttribute?.("aria-label",label+" "+percent+"%");
        }});(deckTransmitterPeak===null?["micLevelText","deckMicLevelText"]:[]).forEach(id=>{const el=document.getElementById(id);if(el)el.textContent=label+" • "+Math.round(percent)+"%";});
        micMeterRaf=requestAnimationFrame(meter);
      };
      meter();
      start.disabled=false;start.textContent="DESATIVAR MIC";start.setAttribute("aria-pressed","true");mute.disabled=false;mute.textContent=activeTrack.enabled?"MUTAR":"DESMUTAR";mute.setAttribute("aria-pressed",String(!activeTrack.enabled));if(stop)stop.disabled=false;
      status.textContent="Microfone ativo.";
      if(audioStatsTimer)clearInterval(audioStatsTimer);
      audioStatsTimer=setInterval(updateMicAudioStatus,800);
      updateMicAudioStatus();
    }catch(error){
      if(revision!==micRevision)return;
      stopStudioMicrophone();
      start.disabled=false;start.textContent="ATIVAR MIC";if(stop)stop.disabled=true;
      status.textContent="Falha ao iniciar áudio ("+(error.name||"erro")+"): "+(error.message||"erro desconhecido");
    }finally{micOpening=false;}
  }
  function toggleStudioMute(){
    if(!micStream)return;
    const track=micStream.getAudioTracks()[0];if(!track)return;
    track.enabled=!track.enabled;micMutedByUser=!track.enabled;resetDynamics();
    const button=document.getElementById("micMute");
    button.textContent=track.enabled?"MUTAR":"DESMUTAR";
    button.setAttribute("aria-pressed",String(!track.enabled));
    updateMicAudioStatus();
  }
  async function ensureAudioReceiverRunning(){
    const AudioContextClass=window.AudioContext||window.webkitAudioContext;
    if(!AudioContextClass)throw new Error("Este navegador não oferece reprodução Web Audio.");
    if(!audioRxContext||audioRxContext.state==="closed"){
      audioRxContext=new AudioContextClass({latencyHint:"interactive"});
      audioRxGain=audioRxContext.createGain();audioRxGain.gain.value=0.92;audioRxGain.connect(audioRxContext.destination);
      audioRxNextTime=0;
    }
    if(audioRxContext.state==="suspended")await audioRxContext.resume();
    if(audioRxContext.state!=="running")throw new Error("A reprodução automática está bloqueada. Toque em ATIVAR ÁUDIO na fonte do Streamlabs.");
    return true;
  }
  let audioRxLastArrival=0,audioRxLastFrameMs=0,audioRxJitterMs=0,audioRxTargetMs=100;
  const audioRxSources=new Set();
  function resetAudioRxBuffer(stopQueued=true){
    if(stopQueued){for(const source of audioRxSources){try{source.stop();}catch{}try{source.disconnect();}catch{}}audioRxSources.clear();}
    audioRxNextTime=0;audioRxLastArrival=0;audioRxLastFrameMs=0;audioRxJitterMs=0;audioRxTargetMs=100;
  }
  async function receivePcmAudioFrame(data){
    let buffer=data;
    if(typeof Blob!=="undefined"&&data instanceof Blob)buffer=await data.arrayBuffer();
    if(!(buffer instanceof ArrayBuffer)||buffer.byteLength<2)return;
    audioRxBytes+=buffer.byteLength;audioRxPackets++;
    if(!audioRxContext||audioRxContext.state!=="running"||!audioRxGain){
      const status=document.getElementById("audioOutputStatus");
      if(status)status.textContent="O áudio chegou do servidor ("+(audioRxBytes/1024).toFixed(1)+" KB), mas a reprodução está bloqueada. Toque em ATIVAR ÁUDIO.";
      return;
    }
    const count=Math.floor(buffer.byteLength/2),view=new DataView(buffer),samples=new Float32Array(count);
    for(let i=0;i<count;i++)samples[i]=view.getInt16(i*2,true)/32768;
    const audioBuffer=audioRxContext.createBuffer(1,count,AUDIO_PCM_RATE);
    audioBuffer.copyToChannel(samples,0);
    const source=audioRxContext.createBufferSource();source.buffer=audioBuffer;source.connect(audioRxGain);
    const arrival=performance.now(),frameMs=audioBuffer.duration*1000;
    const gapMs=audioRxLastArrival?arrival-audioRxLastArrival:0;
    if(audioRxLastArrival){
      if(gapMs>Math.max(250,frameMs*2.5))resetAudioRxBuffer(true);
      else{
        const variation=Math.abs(gapMs-audioRxLastFrameMs);
        audioRxJitterMs+=(variation-audioRxJitterMs)/16;
        audioRxTargetMs=Math.max(100,Math.min(260,100+audioRxJitterMs*4));
      }
    }
    audioRxLastArrival=arrival;audioRxLastFrameMs=frameMs;
    const now=audioRxContext.currentTime,targetSeconds=audioRxTargetMs/1000;
    if(audioRxNextTime>0&&audioRxNextTime<now)rxUnderruns++;
    if(!audioRxNextTime||audioRxNextTime<now+0.015||audioRxNextTime>now+targetSeconds+0.30){
      resetAudioRxBuffer(true);
      audioRxNextTime=now+targetSeconds;
    }
    audioRxSources.add(source);
    source.addEventListener("ended",()=>{audioRxSources.delete(source);try{source.disconnect();}catch{}},{once:true});
    source.start(audioRxNextTime);audioRxNextTime+=audioBuffer.duration;
    if(audioRxPackets===1||audioRxPackets%12===0){
      const status=document.getElementById("audioOutputStatus");
      if(status)status.textContent="ÁUDIO AO VIVO • "+(audioRxBytes/1024).toFixed(1)+" KB recebidos pelo servidor • reprodução ativa • "+rxUnderruns+" lacunas de reprodução.";
    }
  }


  // HTML escaping and source validation live in studio-core.js.
  let stateSaveTimer=null;const send = () => { if (!state||studioStateIsPlaceholder) return; pendingSave = true; const c = document.getElementById("connection"); if (c) c.textContent = ws && ws.readyState === WebSocket.OPEN ? "Preparando salvamento…" : "Alterações aguardando conexão…"; clearTimeout(stateSaveTimer); stateSaveTimer=setTimeout(()=>{stateSaveTimer=null;if(ws&&ws.readyState===WebSocket.OPEN){try{ws.send(JSON.stringify({type:"update",state}));}catch(error){if(c)c.textContent="Falha ao enviar • aguardando reconexão";}}},150); }; const sendTimerState=()=>{if(!state)return;clearTimeout(stateSaveTimer);stateSaveTimer=null;if(!ws||ws.readyState!==WebSocket.OPEN){send();return;}pendingSave=true;const c=document.getElementById("connection");if(c)c.textContent="Salvando cronômetro…";try{ws.send(JSON.stringify({type:"update",state}));}catch(error){if(c)c.textContent="Falha ao salvar cronômetro • aguardando reconexão";send();}};
  const outputUrl = location.origin + "/output/" + key;

  const audioUrl = location.origin + "/audio/" + key;
    const assetPublicBase = "https://wxhmdvbsktdtdtzeweru.supabase.co/storage/v1/object/public/studio-assets/";


  let stingerAudioBuffer=null,stingerAudioUrl="",stingerImageUrl="",sceneTransitionBusy=false,queuedSceneSwitch=null,unsentSceneSwitch=null;
  const stingerShape=document.querySelector("#sceneTransitionOverlay .stinger-shape");
  if(stingerImageUrl&&stingerShape)stingerShape.style.backgroundImage="url("+JSON.stringify(stingerImageUrl)+")";
  async function uploadStingerAsset(file){if(!file)throw new Error("Arquivo não selecionado.");const signed=await assetApi("create-upload",{name:file.name,mime:file.type,size:file.size});const safePath=signed.path.split("/").map(encodeURIComponent).join("/");const uploadUrl=signed.projectUrl+"/storage/v1/object/upload/sign/"+encodeURIComponent(signed.bucket)+"/"+safePath+"?token="+encodeURIComponent(signed.token);const response=await fetch(uploadUrl,{method:"PUT",headers:{"Content-Type":file.type,"x-upsert":"false"},body:file});if(!response.ok)throw new Error("Falha no envio do arquivo (HTTP "+response.status+").");return assetPublicBase+safePath;}
  async function uploadStingerImage(file){if(!file||!["image/png","image/jpeg","image/webp","image/gif"].includes(file.type))throw new Error("Escolha PNG, JPG, WEBP ou GIF.");if(file.size>50*1024*1024)throw new Error("A imagem/GIF deve ter até 50 MB.");return uploadStingerAsset(file);}
  function stingerConfig(){const saved=state?.settings?.stinger||{};const holdMs=Math.max(1000,Math.min(10000,document.getElementById("stingerHold")?.value ? Math.round(Number(document.getElementById("stingerHold").value)*1000)-1700 : Number(saved.holdMs)||2500));const entryMs=850,exitMs=850;return{type:document.getElementById("stingerType")?.value||saved.type||"slide",entryMs,holdMs,exitMs,duration:entryMs+holdMs+exitMs,cut:Math.max(10,Math.min(90,Number(document.getElementById("stingerCut")?.value)||Number(saved.cut)||50)),volume:Math.max(0,Math.min(1,Number(document.getElementById("stingerVolume")?.value??saved.volume??.7))),imageUrl:stingerImageUrl||saved.imageUrl||"",audioUrl:stingerAudioUrl||saved.audioUrl||""};}
  function applySharedSettings(){if(!state)return;const cfg=state.settings?.stinger||{};const type=document.getElementById("stingerType"),hold=document.getElementById("stingerHold"),cut=document.getElementById("stingerCut"),volume=document.getElementById("stingerVolume");if(type)type.value=cfg.type||"slide";if(hold)hold.value=String(((Number(cfg.holdMs)||2500)+1700)/1000);if(cut)cut.value=String(cfg.cut||50);if(volume)volume.value=String(cfg.volume??.7);stingerImageUrl=cfg.imageUrl||"";stingerAudioUrl=cfg.audioUrl||"";const shape=document.querySelector("#sceneTransitionOverlay .stinger-shape");if(shape)shape.style.backgroundImage=stingerImageUrl?"url("+JSON.stringify(stingerImageUrl)+")":"";}
  function persistSharedSettings(){if(!state)return;state.settings=state.settings||{};const cfg=stingerConfig();state.settings.stinger={type:cfg.type,duration:cfg.duration,entryMs:cfg.entryMs,holdMs:cfg.holdMs,exitMs:cfg.exitMs,cut:cfg.cut,volume:cfg.volume,imageUrl:stingerImageUrl||"",audioUrl:stingerAudioUrl||""};send();}
  ["stingerType","stingerHold","stingerCut","stingerVolume"].forEach(id=>{const el=document.getElementById(id);el?.addEventListener("change",persistSharedSettings);el?.addEventListener("input",()=>{if(id==="stingerVolume")persistSharedSettings();});});
  function playStingerSound(){const cfg=stingerConfig();if(stingerAudioUrl){const a=new Audio(stingerAudioUrl);a.volume=cfg.volume;a.play().catch(()=>{});return;}try{const C=window.AudioContext||window.webkitAudioContext;if(!C)return;const ctx=new C(),osc=ctx.createOscillator(),gain=ctx.createGain();osc.type="sawtooth";osc.frequency.setValueAtTime(620,ctx.currentTime);osc.frequency.exponentialRampToValueAtTime(95,ctx.currentTime+.42);gain.gain.setValueAtTime(.0001,ctx.currentTime);gain.gain.linearRampToValueAtTime(.22*cfg.volume,ctx.currentTime+.025);gain.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+.48);osc.connect(gain);gain.connect(ctx.destination);osc.start();osc.stop(ctx.currentTime+.5);osc.onended=()=>ctx.close();}catch(e){console.warn("Stinger audio unavailable");}}
  function animateStingerOverlay(cfg,imageUrl){const overlay=document.getElementById("sceneTransitionOverlay");if(!overlay)return;overlay.className="";void overlay.offsetWidth;overlay.classList.add("run",cfg.type||"slide");const entry=Math.max(250,Math.min(3000,Number(cfg.entryMs)||850)),hold=Math.max(1000,Math.min(10000,Number(cfg.holdMs)||2500)),exit=Math.max(250,Math.min(3000,Number(cfg.exitMs)||850)),total=entry+hold+exit;overlay.style.setProperty("--stinger-duration",total+"ms");const shape=overlay.querySelector(".stinger-shape");if(shape){shape.style.backgroundImage=imageUrl?"url("+JSON.stringify(imageUrl)+")":"";shape.style.transform=cfg.type==="wipe"?"none":"";shape.style.animationDelay="";}let dyn=document.getElementById("stingerDynamicKeyframes");if(!dyn){dyn=document.createElement("style");dyn.id="stingerDynamicKeyframes";document.head.append(dyn);}const enterPct=entry/total*100,holdPct=(entry+hold)/total*100;dyn.textContent="@keyframes stingerSlide{0%{transform:translateX(-110%)}"+enterPct+"%{transform:translateX(0)}"+holdPct+"%{transform:translateX(0)}100%{transform:translateX(110%)}}@keyframes stingerWipe{0%{clip-path:inset(0 100% 0 0)}"+enterPct+"%{clip-path:inset(0)}"+holdPct+"%{clip-path:inset(0)}100%{clip-path:inset(0 0 0 100%)}}@keyframes stingerFlash{0%{opacity:0;transform:scale(.3)}"+enterPct+"%{opacity:1;transform:scale(1)}"+holdPct+"%{opacity:1;transform:scale(1)}100%{opacity:0;transform:scale(3)}}"}
  function flushSceneSwitch(){
    if(!unsentSceneSwitch||ws?.readyState!==WebSocket.OPEN)return false;
    try{ws.send(JSON.stringify(unsentSceneSwitch));unsentSceneSwitch=null;return true;}catch{return false;}
  }
  function runStinger(nextSceneId,commitScene=true){
    if(!nextSceneId||(commitScene&&nextSceneId===state.currentScene))return;
    if(sceneTransitionBusy){queuedSceneSwitch={nextSceneId,commitScene};return;}
    sceneTransitionBusy=true;
    const cfg=stingerConfig();
    if(commitScene)state.currentScene=nextSceneId;
    clearTimeout(stateSaveTimer);stateSaveTimer=null;
    pendingSave=true;
    unsentSceneSwitch={type:"scene-switch",nextSceneId,state:JSON.parse(JSON.stringify(state)),config:cfg,imageUrl:cfg.imageUrl,audioUrl:cfg.audioUrl};
    flushSceneSwitch(); // A rendering failure must not prevent the transmission command.
    setTimeout(()=>{
      sceneTransitionBusy=false;
      const queued=queuedSceneSwitch;queuedSceneSwitch=null;
      if(queued)runStinger(queued.nextSceneId,queued.commitScene);
    },Math.max(1350,Math.min(16000,Number(cfg.duration)||4200))+100);
    if(commitScene)renderStudio();
  }
  function switchSceneWithTransition(id){if(!state.scenes.some(x=>x.id===id))return;runStinger(id,true);}
  document.getElementById("stingerAudio")?.addEventListener("change",async e=>{const file=e.target.files?.[0];if(!file)return;const status=document.getElementById("stingerStatus"),input=e.target;try{if(!["audio/mpeg","audio/wav","audio/ogg","audio/mp4","audio/x-wav","audio/x-m4a","audio/aac","audio/webm"].includes(file.type)&&!/\.(mp3|wav|ogg|m4a|aac|webm)$/i.test(file.name))throw new Error("Use MP3, WAV, OGG, M4A, AAC ou WEBM.");if(file.size>10*1024*1024)throw new Error("O áudio deve ter até 10 MB.");status.textContent="Enviando áudio para a nuvem…";input.disabled=true;stingerAudioUrl=await uploadStingerAsset(file);persistSharedSettings();status.textContent="Áudio salvo na nuvem e sincronizado: "+file.name;}catch(err){status.textContent="Falha ao enviar áudio: "+err.message;alert(err.message);}finally{input.disabled=false;input.value="";}});
  document.getElementById("stingerImage")?.addEventListener("change",async e=>{
    const file=e.target.files?.[0];if(!file)return;const status=document.getElementById("stingerStatus"),input=e.target;
    status.textContent="Enviando imagem/GIF da transição…";input.disabled=true;
    try{stingerImageUrl=await uploadStingerImage(file);const shape=document.querySelector("#sceneTransitionOverlay .stinger-shape");if(shape)shape.style.backgroundImage="url("+JSON.stringify(stingerImageUrl)+")";persistSharedSettings();status.textContent="Imagem/GIF da transição salva na nuvem: "+file.name+" • estilo selecionado mantido.";}
    catch(err){status.textContent="Falha ao carregar imagem: "+err.message;alert(err.message);}
    finally{input.disabled=false;input.value="";}
  });
  document.getElementById("testStinger")?.addEventListener("click",()=>runStinger(state.currentScene,false));
  function isStreamlabsChatUrl(value){try{const host=new URL(value,location.href).hostname.toLowerCase();return host==="streamlabs.com"||host.endsWith(".streamlabs.com");}catch{return false;}}
  const studioPreviewWidgetObservers=new WeakMap();
  const studioPreviewFilterBindings=new WeakMap();
  function renderStudioPreview(stage=document.getElementById("studioLivePreview"),label=document.getElementById("studioPreviewLabel"),compositionOnly=false){
    if(!stage||!state)return;
    const scene=state.scenes.find(item=>String(item.id)===String(state.currentScene));
    studioPreviewWidgetObservers.get(stage)?.disconnect();
    studioPreviewWidgetObservers.delete(stage);
    for(const binding of studioPreviewFilterBindings.get(stage)||[])binding.dispose();
    const cameraFilters=[];studioPreviewFilterBindings.set(stage,cameraFilters);
    stage.replaceChildren();
    if(!scene){if(label)label.textContent="Crie ou selecione uma cena para visualizar.";return;}
    if(label)label.textContent="PRÉVIA • "+scene.name+" • "+(scene.orientation==="portrait"?"VERTICAL":"HORIZONTAL");
    stage.classList.toggle("portrait",scene.orientation==="portrait");
    const layers=studioCore.visibleCompositionLayers(state,scene.id);
    // The captured texture lives in the native encoder. The idle layout
    // shows its authored rectangle, never a simulated gameplay image.
    layers.sort((a,b)=>Number(b.type==="screen")-Number(a.type==="screen"));
    if(!layers.length){const empty=document.createElement("div");empty.className="studio-preview-empty";empty.textContent="Esta cena ainda não tem elementos.";stage.append(empty);return;}
    const visuals=window.BobLostSceneOutput;
    const portrait=scene.orientation==="portrait";
    const resizeHandlers=new Map();
    const observer=typeof ResizeObserver==="function"?new ResizeObserver(entries=>{
      for(const entry of entries)resizeHandlers.get(entry.target)?.(entry.contentRect.width,entry.contentRect.height);
    }):null;
    layers.forEach((layer,index)=>{
      const item=document.createElement("div");item.className="studio-preview-layer";
      const t=visuals.applyFrame(item,layer,index);
      if(layer.type==="screen"){const placeholder=document.createElement("span");placeholder.className="studio-preview-empty";placeholder.textContent="Captura de tela · aguardando retorno real";item.style.background="#0c121b";item.style.border="1px dashed #5b738c";item.append(placeholder);}
      else if(layer.type==="image"&&validImageSource(layer.src)){
        const img=document.createElement("img");img.alt="";img.loading="lazy";img.decoding="async";
        if(t.edited)img.src=layer.src;
        else prepareSceneImage(img,layer);
        visuals.applyMediaFit(img,layer,t);
        item.append(img);
      }
      else if(compositionOnly&&(layer.type==="iframe"||(layer.type==="camera"&&!nativeCameraStream?.getVideoTracks().some(track=>track.readyState==="live")))){const placeholder=document.createElement("span");placeholder.className="studio-preview-empty";placeholder.textContent=layer.type==="camera"?"Câmera (não capturada)":compositionOnly==="home"?"Widget · visível no retorno real":"Widget (não carregado)";item.append(placeholder);}
      else if(layer.type==="iframe"&&validHttps(layer.src)){
        const widget=window.BobLostSceneSources;
        const frame=document.createElement("iframe");
        const url=widget.configureWidgetFrame(frame,layer.src);
        if(!url)return;
        frame.title="Prévia do widget";frame.loading="eager";
        const {width,height}=widget.widgetViewport(layer,portrait);
        Object.assign(frame.style,{position:"absolute",left:"0",top:"0",width:width+"px",height:height+"px",transformOrigin:"0 0"});
        const resize=(w,h)=>{if(w>0&&h>0)frame.style.transform="scale("+w/width+","+h/height+")";};
        resizeHandlers.set(item,resize);
        frame.addEventListener("load",()=>widget.applyOwnedTransparency(frame,url));
        frame.src=url.href;
        item.append(frame);
      }
      else if(layer.type==="text"){const text=document.createElement("span");text.textContent=layer.text||"";text.style.color=layer.color||"#fff";text.style.fontSize=Math.max(4,stage.clientWidth*Math.max(8,Math.min(240,Number(layer.fontSize)||56))/(portrait?1080:1920))+"px";text.style.textShadow="0 2px 8px #000";item.append(text);}
      else if(layer.type==="countdown"){const timer=document.createElement("div");timer.className="native-countdown";timer.dataset.status=layer.timerStatus||"idle";timer.dataset.endsAt=layer.endsAt||"";timer.dataset.remaining=layer.remainingSeconds??(Number(layer.durationMinutes||5)*60);timer.dataset.finishedAt=layer.finishedAt||"";timer.dataset.fontSize=layer.fontSize||110;timer.textContent=layer.timerStatus==="finished"?"PREPARANDO TRANSMISSÃO...":"05:00";timer.style.cssText="width:100%;height:100%;display:grid;place-items:center;overflow:hidden;box-sizing:border-box;background:transparent;color:"+(layer.color||"#ffffff")+";font-weight:900;font-size:"+Math.max(12,Number(layer.fontSize)||110)*Math.max(.08,stage.clientWidth/1920)+"px;border:0;border-radius:0;text-shadow:0 2px 8px #000";item.append(timer);}
      else if(layer.type==="camera"){const camera=document.createElement("video");camera.className="studio-preview-camera";camera.autoplay=true;camera.muted=true;camera.playsInline=true;camera.style.width="100%";camera.style.height="100%";camera.srcObject=nativeCameraStream||null;visuals.applyMediaFit(camera,layer,t);item.append(camera);if(window.BobSourceVideoFilterRenderer)cameraFilters.push(window.BobSourceVideoFilterRenderer.attach(camera,layer.videoFilters));}
      stage.append(item);
      if(resizeHandlers.has(item)){
        resizeHandlers.get(item)(item.clientWidth,item.clientHeight);
        observer?.observe(item);
      }
    });
    if(observer&&resizeHandlers.size)studioPreviewWidgetObservers.set(stage,observer);
  }

  let localLiveMonitor=null;
  function updateNativeLivePreview(){
    const stage=document.getElementById("liveCompositionPreview"),page=document.getElementById("page-live");
    if(!stage||!page)return;
    void localLiveMonitor?.sync();
    if(page.classList.contains("hidden")){if(stage.hasChildNodes())stage.replaceChildren();return;}
    renderStudioPreview(stage,document.getElementById("liveCompositionLabel"),true);
  }

  let homePreviewSignature="",homeLiveMonitor=null;
  function updateHomeCompositionPreview(){
    const stage=document.getElementById("carbonHomePreview"),page=document.getElementById("page-overview");
    if(!stage||!page||!state)return;
    homeLiveMonitor?.sync();
    if(page.classList.contains("hidden")){
      if(stage.hasChildNodes())stage.replaceChildren();
      homePreviewSignature="";
      return;
    }
    const scene=state.scenes?.find(item=>String(item.id)===String(state.currentScene));
    const layers=studioCore.visibleCompositionLayers(state,state.currentScene);
    const signature=JSON.stringify([scene?.id,scene?.name,scene?.orientation,layers,state.settings?.globalCamera,nativeCameraStream?.getVideoTracks().map(track=>[track.id,track.readyState])||"off"]);
    if(signature===homePreviewSignature)return;
    homePreviewSignature=signature;
    renderStudioPreview(stage,document.getElementById("carbonHomeSceneLabel"),"home");
  }

  function renderStudio() {
    releaseOrphanCamera();
    // Libera o shell assim que o estado inicial chega. O overlay não pode ficar preso
    // caso alguma rotina de renderização secundária falhe.
    studio.classList.remove("hidden");
    document.getElementById("studioLayout").classList.remove("hidden");
    document.getElementById("bootMessage").classList.add("hidden");
    const startupScreen=document.getElementById("studioStartupScreen");if(startupScreen)startupScreen.classList.add("hidden");
    if(!state||typeof state!=="object")state={};
    if(!Array.isArray(state.scenes))state.scenes=[];
    if(!Array.isArray(state.layers))state.layers=[];
    if(!Array.isArray(state.deck))state.deck=[];
    if(!state.settings||typeof state.settings!=="object")state.settings={};
    if(mode==="studio"&&!studioStateIsPlaceholder){
      try{
        const snapshot=JSON.stringify(state);
        if(snapshot.length<=1800000)localStorage.setItem("blsStudioState:"+key,snapshot);
      }catch(error){console.warn("[STUDIO] cache local indisponível");}
    }
    if(state.scenes.length&&!state.scenes.some(scene=>scene.id===state.currentScene)){state.currentScene=state.scenes[0].id;if(!studioStateFromCache)send();}
    scheduleIntentionalSceneCamera();
    syncGlobalCamera();
    applySharedSettings();
    document.getElementById("outputUrl").textContent = outputUrl;
    const audioUrlNode=document.getElementById("audioOutputUrl");if(audioUrlNode)audioUrlNode.textContent=audioUrl;
    const scenes = document.getElementById("scenes");
    scenes.innerHTML = "";
    if (!state.scenes.length) {
      const empty = document.createElement("div");
      empty.className = "scene-empty";
      empty.textContent = "Nenhuma cena criada. Toque em ＋ Nova cena para começar.";
      scenes.appendChild(empty);
    }
    state.scenes.forEach(scene => {
      const button = document.createElement("button");
      button.className = "scene" + (state.currentScene === scene.id ? " active" : "");
      button.textContent = scene.name;
      button.onclick = () => switchSceneWithTransition(scene.id);
      scenes.appendChild(button);
    });
    ["duplicateScene","renameScene","deleteScene","addCurrentToDeck"].forEach(id => {
      const control=document.getElementById(id); if(control)control.disabled=!state.currentScene;
    });
    renderChatDeck();
    renderVisualSceneGallery();
    if(!studioStateIsPlaceholder)window.BLSInterface?.scenes(state);
    const deckButtons=document.getElementById("deckButtons");
    deckButtons.innerHTML="";
    const deck=(Array.isArray(state.deck)?state.deck:[]).filter(id=>state.scenes.some(scene=>scene.id===id));
    state.deck=deck;
    deck.forEach((sceneId,index)=>{
      const scene=state.scenes.find(item=>item.id===sceneId);
      const wrap=document.createElement("div");wrap.className="deck-button"+(state.currentScene===sceneId?" active":"");
      const activate=document.createElement("button");activate.className="deck-main";activate.textContent=scene.name;activate.onclick=()=>switchSceneWithTransition(sceneId);
      const up=document.createElement("button");up.className="secondary deck-action";up.textContent="↑";up.title="Mover no Deck para cima";up.disabled=index===0;
      up.onclick=()=>{[state.deck[index-1],state.deck[index]]=[state.deck[index],state.deck[index-1]];send();renderStudio();};
      const down=document.createElement("button");down.className="secondary deck-action";down.textContent="↓";down.title="Mover no Deck para baixo";down.disabled=index===deck.length-1;
      down.onclick=()=>{[state.deck[index+1],state.deck[index]]=[state.deck[index],state.deck[index+1]];send();renderStudio();};
      const remove=document.createElement("button");remove.className="danger deck-action";remove.textContent="×";remove.title="Remover do Deck (não apaga a cena)";
      remove.onclick=()=>{state.deck=state.deck.filter(id=>id!==sceneId);send();renderStudio();};
      wrap.append(activate,up,down,remove);deckButtons.appendChild(wrap);
    });
    document.getElementById("deckStatus").textContent=deck.length?deck.length+" cena(s) no Deck. A ordem dos botões é a ordem definida por você.":"Nenhuma cena adicionada ao Deck.";
    const sceneSelect = document.getElementById("layerScene");
    const previous = sceneSelect.value;
    sceneSelect.innerHTML = state.scenes.map(s => '<option value="' + esc(s.id) + '">' + esc(s.name) + '</option>').join("");
    const editorScenePicker=document.getElementById("editorScenePicker");
    if(editorScenePicker){editorScenePicker.innerHTML=state.scenes.map(s=>'<option value="'+esc(s.id)+'">'+esc(s.name)+'</option>').join("");editorScenePicker.disabled=!state.scenes.length;if(state.currentScene)editorScenePicker.value=state.currentScene;}
    sceneSelect.disabled=!state.scenes.length;
    if (state.scenes.some(s => s.id === previous)) sceneSelect.value = previous;
    else if(state.currentScene)sceneSelect.value=state.currentScene;
    if(state.currentScene&&state.scenes.some(s=>s.id===state.currentScene))sceneSelect.value=state.currentScene;
    const addLayerButton=document.getElementById("addLayer");if(addLayerButton)addLayerButton.disabled=!state.currentScene;
    renderEditorStage();
    const layers = document.getElementById("layers");
    layers.innerHTML = "";
    state.layers.forEach(layer => {
      const item = document.createElement("div");
      item.className = "layer";
      const title = layer.type === "text" ? layer.text : layer.type==="countdown" ? "Cronômetro • "+(layer.durationMinutes||5)+" min" : layer.src;
      item.innerHTML = '<div><strong>' + esc(layer.type.toUpperCase()) + '</strong><div class="small">' + esc(layer.sceneId) + ' • ' + esc(title).slice(0,100) + '</div></div>';
      const actions = document.createElement("div"); actions.className = "row"; actions.style.maxWidth = "100%"; actions.style.flexWrap = "wrap";
      const up = document.createElement("button"); up.className = "secondary"; up.textContent = "↑"; up.title = "Trazer para frente";
      const down = document.createElement("button"); down.className = "secondary"; down.textContent = "↓"; down.title = "Enviar para trás";
      const sameScene = state.layers.map((x,i) => ({x,i})).filter(entry => entry.x.sceneId === layer.sceneId);
      const position = sameScene.findIndex(entry => entry.x.id === layer.id);
      up.disabled = position === sameScene.length - 1;
      down.disabled = position <= 0;
      up.onclick = () => { const a = sameScene[position].i, b = sameScene[position + 1].i; [state.layers[a],state.layers[b]] = [state.layers[b],state.layers[a]]; send(); renderStudio(); };
      down.onclick = () => { const a = sameScene[position].i, b = sameScene[position - 1].i; [state.layers[a],state.layers[b]] = [state.layers[b],state.layers[a]]; send(); renderStudio(); };
      const edit = document.createElement("button"); edit.className = "secondary"; edit.textContent = "Editar";
      edit.onclick = () => { selectedLayerId = layer.id; document.getElementById("layerType").value = layer.type; document.getElementById("layerValue").value = layer.type === "text" ? layer.text : layer.type==="countdown" ? String(layer.durationMinutes||5) : layer.src; document.getElementById("layerScene").value = layer.sceneId; document.getElementById("layerX").value = layer.x; document.getElementById("layerY").value = layer.y; document.getElementById("layerW").value = layer.width; document.getElementById("layerH").value = layer.height; document.getElementById("countdownFontSize").value = layer.type==="countdown"?(layer.fontSize||110):110; document.getElementById("addLayer").textContent = "Salvar alterações"; document.getElementById("layerValue").focus(); };
      const remove = document.createElement("button"); remove.className = "danger"; remove.textContent = "Excluir";
      remove.onclick = () => { state.layers = state.layers.filter(x => x.id !== layer.id); if (selectedLayerId === layer.id) selectedLayerId = null; send(); renderStudio(); };
      actions.append(up,down,edit,remove); item.appendChild(actions); layers.appendChild(item);
    });
    updateSceneCountdownControls();
    renderStudioPreview();
    updateNativeLivePreview();
    updateHomeCompositionPreview();
  }

  let selectedSceneCountdownId="";
  function getSceneCountdowns(){return (Array.isArray(state?.layers)?state.layers:[]).filter(layer=>layer.type==="countdown"&&String(layer.sceneId)===String(state?.currentScene||""));}
  function sceneCountdownRemaining(layer){if(!layer)return 0;if(layer.timerStatus==="running")return Math.max(0,Math.ceil((Number(layer.endsAt)-Date.now())/1000));return Math.max(0,Number(layer.remainingSeconds??(Number(layer.durationMinutes||5)*60))||0);}
  function updateSceneCountdownControls(){
    const select=document.getElementById("sceneCountdownSelect"),display=document.getElementById("sceneCountdownDisplay"),status=document.getElementById("sceneCountdownStatus");if(!select||!display||!status)return;
    const timers=getSceneCountdowns(),previous=selectedSceneCountdownId||select.value;select.replaceChildren();
    timers.forEach((layer,index)=>select.add(new Option("Cronômetro "+(index+1)+" • "+(Number(layer.durationMinutes)||5)+" min",String(layer.id))));
    selectedSceneCountdownId=timers.some(layer=>String(layer.id)===String(previous))?String(previous):String(timers[0]?.id||"");select.value=selectedSceneCountdownId;
    const layer=timers.find(item=>String(item.id)===selectedSceneCountdownId);const start=document.getElementById("sceneCountdownStart"),pause=document.getElementById("sceneCountdownPause"),stop=document.getElementById("sceneCountdownStop"),colorInput=document.getElementById("sceneCountdownColor");
    if(!layer){display.textContent="--:--";status.textContent="Adicione um cronômetro à cena para controlar.";start.disabled=true;pause.disabled=true;stop.disabled=true;if(colorInput)colorInput.disabled=true;return;}if(colorInput){colorInput.disabled=false;colorInput.value=/^#[0-9a-f]{6}$/i.test(layer.color||"")?layer.color:"#ffffff";}
    display.textContent=formatNativeCountdown(sceneCountdownRemaining(layer));status.textContent=layer.timerStatus==="running"?"EM CONTAGEM":layer.timerStatus==="paused"?"PAUSADO":layer.timerStatus==="finished"?"FINALIZADO":"PRONTO • "+(Number(layer.durationMinutes)||5)+" MIN";
    start.disabled=layer.timerStatus==="running";start.textContent=layer.timerStatus==="paused"?"▶ CONTINUAR":"▶ INICIAR";pause.disabled=layer.timerStatus!=="running";stop.disabled=layer.timerStatus==="idle";
  }
  function controlSceneCountdown(action){
    const layer=getSceneCountdowns().find(item=>String(item.id)===String(selectedSceneCountdownId));if(!layer)return;
    if(action==="start"){const seconds=layer.timerStatus==="paused"?Math.max(1,sceneCountdownRemaining(layer)):Math.max(60,Math.min(86400,Number(layer.durationMinutes||5)*60));layer.timerStatus="running";layer.remainingSeconds=seconds;layer.endsAt=Date.now()+seconds*1000;layer.finishedAt=null;}
    else if(action==="pause"){layer.remainingSeconds=sceneCountdownRemaining(layer);layer.timerStatus="paused";layer.endsAt=null;}
    else if(action==="stop"){layer.timerStatus="idle";layer.remainingSeconds=Math.max(60,Math.min(86400,Number(layer.durationMinutes||5)*60));layer.endsAt=null;layer.finishedAt=null;}
    sendTimerState();renderStudio();
  }
  document.getElementById("sceneCountdownSelect")?.addEventListener("change",event=>{selectedSceneCountdownId=event.target.value;updateSceneCountdownControls();});
  document.getElementById("sceneCountdownColor")?.addEventListener("input",event=>{const layer=getSceneCountdowns().find(item=>String(item.id)===String(selectedSceneCountdownId));if(!layer)return;layer.color=event.target.value;sendTimerState();renderStudio();});
  document.getElementById("sceneCountdownStart")?.addEventListener("click",()=>controlSceneCountdown("start"));
  document.getElementById("sceneCountdownPause")?.addEventListener("click",()=>controlSceneCountdown("pause"));
  document.getElementById("sceneCountdownStop")?.addEventListener("click",()=>controlSceneCountdown("stop"));
  setInterval(updateSceneCountdownControls,250);

  // Clipping is a momentary action, separate from the selected scene.
  let deckClipPending=false;
  function syncDeckClipButton(button){
    if(!button)return;
    button.disabled=deckClipPending;
    if(deckClipPending)button.setAttribute("aria-busy","true");
    else button.removeAttribute("aria-busy");
  }
  async function createLiveClip(){
    if(deckClipPending)return;
    deckClipPending=true;
    const status=document.getElementById("chatDeckStatus");
    const currentButton=()=>document.querySelector("#chatDeckButtons [data-deck-action=clip]");
    syncDeckClipButton(currentButton());
    if(status)status.textContent="Solicitando um clipe pela API configurada…";
    try{
      const response=await fetch("/api/clip",{method:"POST",headers:{"Accept":"application/json"}});
      const data=await response.json().catch(()=>({}));
      if(!response.ok||!data.ok)throw new Error(data.message||"Não foi possível criar o clipe.");
      if(status){status.textContent=(data.status==="processing"?"✓ Clip solicitado: ":"✓ Clip criado: ")+data.clipUrl;const link=document.createElement("a");link.href=data.clipUrl;link.target="_blank";link.rel="noopener noreferrer";link.textContent=" Abrir clip";link.style.marginLeft="8px";status.appendChild(link);}
    }catch(error){if(status)status.textContent="Falha ao criar clip: "+(error.message||"erro desconhecido");}
    finally{
      deckClipPending=false;
      syncDeckClipButton(currentButton());
    }
  }

  const carbonDeck = mode==="studio"&&document.documentElement.dataset.studioSkin==="carbon";
  function carbonSceneIcon(label) {
    const name=String(label).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
    if(/game|jogo/.test(name))return "game";
    if(/volto|pausa|intervalo|brb/.test(name))return "pause";
    if(/chat|conversa/.test(name))return "chat";
    if(/fim|encerr|offline/.test(name))return "end";
    if(/camera|cam\b/.test(name))return "camera";
    if(/inicio|inici|intro|start/.test(name))return "start";
    return "scene";
  }
  let pendingDeckFacecam=null;
  function finishDeckFacecam(requestId,ok){
    if(pendingDeckFacecam?.requestId!==requestId)return;
    const pending=pendingDeckFacecam;
    clearTimeout(pending.timer);
    pendingDeckFacecam=null;
    const status=document.getElementById("chatDeckStatus");
    if(status&&!ok)status.textContent="Não foi possível mudar a facecam. Confira a conexão.";
    pending.resolve?.(ok);
    renderChatDeck();
  }
  function setGlobalCameraVisibility(visible,videoFilters){
    const status=document.getElementById("chatDeckStatus");
    if(pendingDeckFacecam||ws?.readyState!==WebSocket.OPEN||pendingSave){
      if(status)status.textContent="Aguarde a sincronização antes de mudar a facecam.";
      return Promise.resolve(false);
    }
    const requestId=crypto.randomUUID?.()||String(Date.now());
    return new Promise(resolve=>{
      pendingDeckFacecam={requestId,resolve,timer:setTimeout(()=>finishDeckFacecam(requestId,false),8000)};
      try{
        ws.send(JSON.stringify({type:"deck-facecam",requestId,...(Array.isArray(videoFilters)?{scope:"global-filters",videoFilters}:{scope:"global",visible})}));
        renderChatDeck();
      }catch{finishDeckFacecam(requestId,false);}
    });
  }
  function renderChatDeck() {
    const host=document.getElementById("chatDeckButtons"); if(!host||!state)return;
    // Rebuild only scene keys; permanent audio/remote controls keep their nodes and listeners.
    host.querySelectorAll(":scope > [data-deck-scene-content]").forEach(node=>node.remove());
    const keys=document.createDocumentFragment();
    const deck=(Array.isArray(state.deck)?state.deck:[]).filter(id=>state.scenes.some(scene=>scene.id===id));
    if(!deck.length){const empty=document.createElement("p");empty.className="chatdeck-note";empty.textContent="Adicione cenas ao Deck para criar seus botões de troca.";keys.appendChild(empty);}
    deck.forEach(sceneId=>{
      const scene=state.scenes.find(item=>item.id===sceneId);if(!scene)return;
      const button=document.createElement("button");button.className="chatdeck-key"+(state.currentScene===sceneId?" active":"");button.textContent=scene.name;button.title="Ativar cena "+scene.name;
      if(carbonDeck){button.dataset.sceneIcon=carbonSceneIcon(scene.name);button.setAttribute("aria-pressed",String(state.currentScene===sceneId));}
      button.onclick=()=>switchSceneWithTransition(sceneId);keys.appendChild(button);
    });
    const clip=document.createElement("button");
    clip.type="button";
    clip.className="chatdeck-key clip";
    clip.dataset.deckAction="clip";
    clip.textContent=carbonDeck?"CLIPAR LIVE":"✂ CLIPAR LIVE";
    clip.title="Criar um clipe usando Bob Lost Clips";
    clip.addEventListener("click",createLiveClip);
    syncDeckClipButton(clip);
    keys.appendChild(clip);

    if(carbonDeck){
      const configured=state.settings?.globalCamera;
      const layer=state.layers.find(l=>l.sceneId===state.currentScene&&l.type==="camera");
      const on=typeof configured?.enabled==="boolean"?configured.enabled:Boolean(layer&&layer.visible!==false);
      const facecam=document.createElement("button");
      facecam.type="button";
      facecam.className="chatdeck-key deck-facecam";
      facecam.dataset.deckAction="facecam";
      facecam.textContent=on?"Desligar facecam":"Ligar facecam";
      facecam.title="Mostra ou oculta a câmera frontal global em todas as cenas. Para capturar neste celular, use Câmera frontal no Início.";
      facecam.setAttribute("aria-pressed",String(on));
      facecam.disabled=Boolean(pendingDeckFacecam);
      facecam.addEventListener("click",()=>void setGlobalCameraVisibility(!on));
      keys.appendChild(facecam);
    }
    for(const node of keys.children)node.dataset.deckSceneContent="";
    host.prepend(keys);
  }


  let nativeCameraStream=null,nativeCameraDeviceList=[],cameraPeer=null,cameraPendingCandidates=[];
  function sendCameraSignal(signal){if(ws?.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type:"rtc",signal}));}
  function createCameraPeer(){
    if(cameraPeer)return cameraPeer;
    const pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"}]});cameraPeer=pc;
    pc.onicecandidate=e=>{if(e.candidate)sendCameraSignal({candidate:e.candidate});};
    pc.ontrack=e=>{if(mode!=="output")return;const stream=e.streams?.[0]||new MediaStream([e.track]);outputCameraStreams.set("camera",stream);lastOutputSignature="";if(state)renderOutput();};
    pc.onnegotiationneeded=async()=>{if(mode!=="studio")return;try{const offer=await pc.createOffer();await pc.setLocalDescription(offer);sendCameraSignal({description:pc.localDescription});}catch(error){console.warn("[CAMERA] Falha ao negociar câmera");}};
    if(mode==="studio"&&nativeCameraStream)nativeCameraStream.getTracks().forEach(track=>pc.addTrack(track,nativeCameraStream));
    return pc;
  }
  async function handleCameraSignal(message){
    if(mode==="studio"&&!nativeCameraStream?.getVideoTracks().some(track=>track.readyState==="live"))return;
    if(message.type==="rtc-ready"&&mode==="studio"){if(cameraPeer){try{cameraPeer.close();}catch{}cameraPeer=null;cameraPendingCandidates=[];}createCameraPeer();return;}
    if(message.type!=="rtc"||!message.signal)return;
    const pc=createCameraPeer(),signal=message.signal;
    try{
      if(signal.description){
        await pc.setRemoteDescription(signal.description);
        for(const candidate of cameraPendingCandidates.splice(0)){try{await pc.addIceCandidate(candidate);}catch{}}
        if(signal.description.type==="offer"){const answer=await pc.createAnswer();await pc.setLocalDescription(answer);sendCameraSignal({description:pc.localDescription});}
      }else if(signal.candidate){
        if(pc.remoteDescription)await pc.addIceCandidate(signal.candidate);else cameraPendingCandidates.push(signal.candidate);
      }
    }catch(error){console.warn("[CAMERA] Sinalização WebRTC falhou");}
  }
  // Device-local opt-in: stored only on the chosen Android installation,
  // scoped to this room. No camera permission/role belongs in shared state.
  let cameraRoomAuthorized=false,globalLocalActive=false,globalRestoreAttempted=false,globalCameraClaim=null;
  let globalCameraClaimSocket=null,globalCameraEpoch=0;
  const isAndroidCameraDevice=()=>window.Capacitor?.isNativePlatform?.()===true&&window.Capacitor.getPlatform?.()==="android";
  const globalCameraPreferenceKey="bls.frontCamera.v1:"+key;
  const optedIn=()=>isAndroidCameraDevice()&&studioCore.safeStorageGet(globalCameraPreferenceKey)==="1";
  function setCameraNote(message){
    const note=document.getElementById("globalCameraStatus");if(note)note.textContent=message;
  }
  function refreshGlobalCameraControl(){
    const button=document.getElementById("globalCameraLocalToggle");if(!button)return;
    button.disabled=cameraOpening||!cameraRoomAuthorized||cameraBlockedByNative;
    button.textContent=globalLocalActive||optedIn()?"Desativar câmera neste aparelho":"Ativar câmera frontal neste aparelho";
    button.setAttribute("aria-pressed",String(globalLocalActive));
    const start=document.getElementById("globalCameraRetry");if(start)start.hidden=globalLocalActive||!optedIn();
  }
  function settleCameraClaim(requestId,ok){
    if(globalCameraClaim?.requestId!==requestId)return;
    const request=globalCameraClaim;globalCameraClaim=null;clearTimeout(request.timer);
    if(ok&&request.socket===ws)globalCameraClaimSocket=request.socket;
    request.resolve(ok&&request.socket===ws);
  }
  function releaseCameraPublisher(){
    if(globalCameraClaim)settleCameraClaim(globalCameraClaim.requestId,false);
    if(ws?.readyState===WebSocket.OPEN)try{ws.send(JSON.stringify({type:"camera-publisher-release"}));}catch{}
    globalCameraClaimSocket=null;
  }
  function claimCameraPublisher(){
    if(!cameraRoomAuthorized||ws?.readyState!==WebSocket.OPEN||globalCameraClaim)return Promise.resolve(false);
    if(globalCameraClaimSocket===ws)return Promise.resolve(true);
    const requestId=crypto.randomUUID?.()||String(Date.now()),socket=ws;
    return new Promise(resolve=>{
      globalCameraClaim={requestId,socket,resolve,timer:setTimeout(()=>{settleCameraClaim(requestId,false);releaseCameraPublisher();},5000)};
      try{socket.send(JSON.stringify({type:"camera-publisher-claim",requestId}));}catch{settleCameraClaim(requestId,false);}
    });
  }
  function stopGlobalLocalCamera(forget=false){
    ++globalCameraEpoch;
    if(forget)studioCore.safeStorageSet(globalCameraPreferenceKey,"0");
    if(globalLocalActive||globalCameraClaimSocket||globalCameraClaim){
      globalLocalActive=false;intentionalCamera=null;
      nativeCameraStream?.getTracks().forEach(track=>track.stop());nativeCameraStream=null;
      if(cameraPeer){try{cameraPeer.close();}catch{}cameraPeer=null;cameraPendingCandidates=[];}
      releaseCameraPublisher();
    }
    refreshGlobalCameraControl();
  }
  async function grantedCameraPermission(){
    try{if((await navigator.permissions?.query({name:"camera"}))?.state==="granted")return true;}catch{}
    // New native APK exposes a read-only Android permission state. This
    // check never invokes a permission prompt or starts native capture.
    try{return (await window.Capacitor?.Plugins?.BobLive?.getCapabilities?.())?.cameraPermissionGranted===true;}catch{return false;}
  }
  async function requestGlobalFront(automatic=false){
    if(cameraOpening||cameraBlockedByNative||!cameraRoomAuthorized||!navigator.mediaDevices?.getUserMedia||
       (automatic&&(!optedIn()||state?.settings?.globalCamera?.enabled!==true||document.hidden)))return false;
    const epoch=++globalCameraEpoch,socket=ws,eligible=()=>epoch===globalCameraEpoch&&socket===ws&&cameraRoomAuthorized&&!cameraBlockedByNative&&(!automatic||state?.settings?.globalCamera?.enabled===true);
    cameraOpening=true;refreshGlobalCameraControl();let stream=null;
    try{
      if(isAndroidCameraDevice()&&window.Capacitor?.Plugins?.BobLive?.getStatus){
        const nativeStatus=await window.Capacitor.Plugins.BobLive.getStatus();
        if(nativeStatus?.state!=="idle"){setCameraNote("A câmera está reservada pela sessão nativa deste aparelho.");return false;}
      }
      if(automatic&&!await grantedCameraPermission()){setCameraNote("Permissão da câmera precisa ser confirmada neste aparelho.");return false;}
      if(!eligible()||!await claimCameraPublisher())throw Error("camera_role_busy");
      if(!eligible())throw Error("camera_role_changed");
      // Never open another producer while the previous lens is running.
      const previous=nativeCameraStream,track=previous?.getVideoTracks().find(t=>t.readyState==="live");
      if(track&&(globalLocalActive||track.getSettings?.().facingMode==="user"))stream=previous;
      else{
        previous?.getTracks().forEach(t=>t.stop());nativeCameraStream=null;
        stream=await navigator.mediaDevices.getUserMedia({video:studioCore.sceneCameraConstraints({facingMode:{exact:"user"}}),audio:false});
      }
      const front=stream?.getVideoTracks()[0];
      if(!front||front.readyState!=="live"||(front.getSettings?.().facingMode&&front.getSettings().facingMode!=="user")||!eligible())throw Error("camera_role_changed");
      nativeCameraStream=stream;globalLocalActive=true;intentionalCamera=null;
      const peer=createCameraPeer(),sender=peer.getSenders().find(s=>s.track?.kind==="video");
      if(sender&&sender.track!==front)await sender.replaceTrack(front);
      else if(!sender)peer.addTrack(front,stream);
      if(!eligible())throw Error("camera_role_changed");
      if(state?.settings?.globalCamera?.enabled!==true&&!await setGlobalCameraVisibility(true))throw Error("camera_room_update_failed");
      if(!eligible())throw Error("camera_role_changed");
      if(isAndroidCameraDevice())studioCore.safeStorageSet(globalCameraPreferenceKey,"1");
      setCameraNote("Câmera frontal ativa neste aparelho • global em todas as cenas.");
      front.addEventListener?.("ended",()=>{if(nativeCameraStream===stream){stopGlobalLocalCamera();setCameraNote("Câmera desconectada. Reative neste aparelho.");renderStudio();}},{once:true});
      renderStudio();return true;
    }catch(error){
      if(stream&&stream!==nativeCameraStream)stream.getTracks().forEach(t=>t.stop());
      if(epoch===globalCameraEpoch){
        stopGlobalLocalCamera();
        setCameraNote(error.message==="camera_role_busy"?"Outro aparelho já fornece a câmera, ou o servidor ainda não confirmou esta conexão.":
          error.name==="NotAllowedError"?"Autorize a câmera frontal neste aparelho.":"Não foi possível ativar a câmera frontal. Confira a permissão e a conexão.");
      }
      return false;
    }finally{cameraOpening=false;refreshGlobalCameraControl();}
  }
  function syncGlobalCamera(){
    refreshGlobalCameraControl();
    if(state?.settings?.globalCamera?.enabled!==true){
      // Do not cancel an explicit first activation while its shared update is
      // in flight or forget the device's local consent on a remote hide.
      if(globalLocalActive&&!cameraOpening)stopGlobalLocalCamera();
      globalRestoreAttempted=false;
      return;
    }
    if(!cameraRoomAuthorized||cameraBlockedByNative||globalLocalActive||cameraOpening||globalRestoreAttempted||!optedIn()||document.hidden)return;
    globalRestoreAttempted=true;void requestGlobalFront(true);
  }
  function mountGlobalCameraControl(page){
    const panel=document.createElement("section");panel.className="panel studio-audio-summary";
    const body=document.createElement("div"),title=document.createElement("strong");title.textContent="CÂMERA FRONTAL • GLOBAL";
    const note=document.createElement("p");note.id="globalCameraStatus";note.setAttribute("role","status");
    note.textContent=optedIn()?"Este aparelho foi escolhido para a câmera frontal. Aguardando conexão…":"Escolha este aparelho para a câmera. O outro celular pode continuar só como controle.";
    body.append(title,note);
    const button=document.createElement("button");button.id="globalCameraLocalToggle";button.type="button";button.className="secondary";
    button.addEventListener("click",()=>{if(globalLocalActive||optedIn()){
      stopGlobalLocalCamera(true);setCameraNote("Câmera desligada neste aparelho.");renderStudio();
    }else void requestGlobalFront(false);});
    const retry=document.createElement("button");retry.id="globalCameraRetry";retry.type="button";retry.className="secondary";retry.textContent="Reativar câmera";
    retry.addEventListener("click",()=>void requestGlobalFront(false));
    const filters=document.createElement("button");filters.type="button";filters.className="secondary";filters.textContent="Filtros da câmera";
    filters.addEventListener("click",()=>{
      if(typeof state?.settings?.globalCamera?.enabled!=="boolean"){setCameraNote("Ative/configure a câmera global primeiro.");return;}
      const dialog=document.createElement("dialog");dialog.className="source-filter-dialog";
      const close=document.createElement("button");close.type="button";close.textContent="Fechar";close.addEventListener("click",()=>dialog.close());dialog.append(close);
      let binding=null;
      const local=nativeCameraStream?.getVideoTracks().some(track=>track.readyState==="live");
      if(local){
        const frame=document.createElement("div");frame.className="source-filter-local-preview";
        const media=document.createElement("video");media.muted=true;media.autoplay=true;media.playsInline=true;media.srcObject=nativeCameraStream;
        media.style.cssText="width:100%;height:100%;object-fit:cover";frame.append(media);dialog.append(frame);
        binding=window.BobSourceVideoFilterRenderer.attach(media,state.settings.globalCamera.videoFilters);
      }
      window.BobSourceVideoFilterControls.mount(dialog,state.settings.globalCamera.videoFilters,{
        title:"Filtros · câmera global",notice:local?"Prévia neste aparelho. Estes ajustes não alteram a captura de tela.":"Estes ajustes não alteram a captura de tela. Veja a prévia no aparelho da câmera ou no retorno do encoder.",
        onPreview:profile=>binding?.update(profile),
        onSave:profile=>setGlobalCameraVisibility(undefined,profile)
      });
      dialog.addEventListener("close",()=>{binding?.dispose();const preview=dialog.querySelector("video");if(preview)preview.srcObject=null;dialog.remove();},{once:true});
      document.body.append(dialog);dialog.showModal();
    });
    panel.append(body,button,retry,filters);page.prepend(panel);refreshGlobalCameraControl();
  }
  if(mode==="studio"){
    window.BobStudioGlobalCamera=Object.freeze({isLocalEnabled:()=>Boolean(optedIn()&&state?.settings?.globalCamera?.enabled===true)});
    document.addEventListener("visibilitychange",()=>{if(!document.hidden){globalRestoreAttempted=false;syncGlobalCamera();}});
    window.addEventListener("pagehide",()=>{stopGlobalLocalCamera();});
  }
  async function refreshNativeCameraDevices(requestPermission=false){
    const sel=document.getElementById("nativeCameraDevice"),status=document.getElementById("nativeCameraStatus");
    if(!sel||!status||!navigator.mediaDevices?.enumerateDevices)return;
    const revision=++cameraRefresh;
    try{
      if(requestPermission){
        if(cameraOpening)return;
        const saved=state?.layers?.find(l=>l.type==="camera"&&l.sceneId===state.currentScene);
        if(!await requestCamera(saved||null,false))return;
      }
      const inputs=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==="videoinput");
      if(revision!==cameraRefresh)return;
      nativeCameraDeviceList=inputs;
      const previous=sel.value;
      sel.replaceChildren(new Option("Câmera padrão",""));
      inputs.forEach((d,i)=>sel.add(new Option(d.label||("Câmera "+(i+1)),d.deviceId)));
      if(previous&&!inputs.some(d=>d.deviceId===previous))sel.add(new Option("Câmera desconectada",previous));
      sel.value=previous;
      if(!nativeCameraStream&&!cameraOpening)status.textContent=inputs.length?inputs.length+" câmera(s) encontrada(s). Selecione uma para adicionar à cena.":"Nenhuma câmera encontrada.";
    }catch{status.textContent="Não foi possível listar as câmeras.";}
  }
  let cameraOpening=false,cameraRefresh=0,cameraPickerUsed=false;
  // Read-only guard for an intentional update; never stop tracks to install an APK.
  if(mode==="studio")window.blsAndroidUpdateMediaActive=()=>Boolean(
    micOpening||cameraOpening||micStream?.active||nativeCameraStream?.active
  );
  // The current page is a camera publisher only after an explicit action succeeds.
  // Persisted room layers alone must not turn either phone into a camera.
  let intentionalCamera=null,cameraBlockedByNative=false,cameraResumeAttempt="";
  function sceneCameraPreference(value){
    if(typeof isAndroidCameraDevice!=="function"||!isAndroidCameraDevice()||typeof key==="undefined")return null;
    const pref="bls.sceneCamera.v1:"+key;
    if(value!==undefined){studioCore.safeStorageSet(pref,JSON.stringify(value));return value;}
    try{const saved=JSON.parse(studioCore.safeStorageGet(pref)||"null");return saved&&typeof saved.device==="string"?saved:null;}catch{return null;}
  }
  const visibleSceneCamera=()=>window.BobLostStudioCore.visibleCompositionLayers(state,state?.currentScene).find(l=>l.type==="camera");
  const authoredSceneCamera=()=>state?.layers?.find(l=>l.type==="camera"&&String(l.sceneId)===String(state.currentScene)&&l.visible!==false);
  function localCameraFacing(track,layer,device){
    const actual=track?.getSettings?.().facingMode;
    if(actual==="user"||actual==="environment")return actual==="user"?"front":"back";
    const desc=nativeCameraDeviceList.find(item=>item.deviceId===device)?.label||track?.label||"";
    if(/(?:\bfront\b|frontal|dianteira)/i.test(desc))return "front";
    if(/(?:\bback\b|rear|traseira|environment)/i.test(desc))return "back";
    if(layer?.facingMode==="user"||layer?.facingMode==="environment")return layer.facingMode==="user"?"front":"back";
    return null;
  }
  function sceneCameraPlacement(layer){
    return window.BobLostSceneOutput?.compatibleNativeFacecamPlacement(layer)||null;
  }
  function localSceneCameraIntent(){
    if(globalLocalActive||state?.settings?.globalCamera?.enabled===true)return null;
    const layers=(state?.layers||[]).filter(l=>l.type==="camera");
    const track=nativeCameraStream?.getVideoTracks().find(t=>t.readyState==="live");
    const current=authoredSceneCamera();
    const compatible=l=>!intentionalCamera||!l.cameraDeviceId||l.cameraDeviceId==="default"||l.cameraDeviceId===intentionalCamera.device;
    const layer=(current&&compatible(current)?current:layers.find(compatible));
    if(!layer)return null;
    // Starting live/recording is an explicit local action. A saved native lens
    // can be handed to Android even when the browser track is not open yet.
    // Never silently substitute an unknown external/USB camera.
    const facing=localCameraFacing(track,layer,intentionalCamera?.device||layer.cameraDeviceId);
    return facing?{facing,placement:current===layer?sceneCameraPlacement(layer):null}:null;
  }
  if(mode==="studio")window.BobStudioLocalSceneCamera=Object.freeze({intent:localSceneCameraIntent});
  // An explicit Overlays selection during a native screen capture belongs to
  // the existing Android compositor, not a second getUserMedia publisher.
  async function activateNativeSceneCamera(saved,add){
    if(!nativeLiveEnabled||!isAndroidCameraDevice())return null;
    const bridge=window.Capacitor?.Plugins?.BobLive;
    if(!bridge?.getStatus||!bridge?.getCapabilities)return null;
    const status=await bridge.getStatus();
    if(!status||status.state==="idle")return null;
    if(!["live","recording","reconnecting","adjusting"].includes(status.state)||status.source!=="screen"||status.competitive===true){
      throw Error("Encerre a captura atual ou use Tela com overlays para ativar a câmera da cena.");
    }
    if(status.overlayEnabled===false)throw Error("Ative as overlays da transmissão para usar a câmera da cena.");
    const caps=await bridge.getCapabilities();
    if(caps?.nativeSceneCamera!==true){
      if(cameraBlockedByNative)throw Error("Atualize o APK para ativar a câmera da cena durante a captura.");
      return null; // keep the legacy WebRTC path on older APKs
    }
    const scene=state?.currentScene;
    const selected=document.getElementById("nativeCameraDevice")?.value||saved?.cameraDeviceId||"";
    let layer=saved||authoredSceneCamera();
    if(!layer&&add)layer={id:crypto.randomUUID(),type:"camera",sceneId:scene,name:"Câmera",cameraStreamId:"camera",visible:true,x:68,y:65,width:28,height:30,mirror:document.getElementById("nativeCameraMirror")?.checked===true};
    if(!layer)throw Error("Adicione uma camada de câmera à cena primeiro.");
    const selectedTrack=nativeCameraStream?.getVideoTracks().find(t=>t.readyState==="live"&&(!selected||t.getSettings?.().deviceId===selected));
    const facing=localCameraFacing(selectedTrack,(!selected||selected===layer.cameraDeviceId)?layer:null,selected);
    if(!facing)throw Error("Não foi possível identificar se a câmera selecionada é frontal ou traseira. Escolha o dispositivo correspondente antes de iniciar.");
    const permission=await bridge.requestFacecamPermission();
    if(permission?.granted!==true)throw Error("Autorize a câmera neste aparelho.");
    if(state?.currentScene!==scene)throw Error("A cena mudou. Ative a câmera novamente.");
    // Preserve source intent after the Web producer releases the hardware.
    window.dispatchEvent(new Event("bls-native-facecam-release-web"));
    await new Promise(resolve=>setTimeout(resolve,400));
    const placement=sceneCameraPlacement(layer);
    const result=await bridge.setFacecamConfig({enabled:true,facing,sceneCamera:true,...(placement?{placement}:{})});
    if(result?.facecamState==="unavailable")throw Error("O Android não conseguiu abrir a câmera da cena.");
    layer.cameraDeviceId=selected;layer.cameraStreamId="camera";layer.facingMode=facing==="front"?"user":"environment";
    if(add&&!state.layers.some(l=>l.id===layer.id)){state.layers.push(layer);selectedLayerId=layer.id;}
    intentionalCamera={device:selected};sceneCameraPreference(intentionalCamera);
    send();renderStudio();
    return result?.facecamState==="active"?"Câmera da cena ativa no encoder.":"Abrindo câmera da cena no encoder…";
  }
  const outputTrackAlive=(stream)=>Boolean(stream?.getVideoTracks().some(track=>track.readyState==="live"));
  function scheduleIntentionalSceneCamera(){
    if(!intentionalCamera&&!cameraBlockedByNative&&(typeof globalLocalActive==="undefined"||!globalLocalActive)&&typeof cameraRoomAuthorized!=="undefined"&&cameraRoomAuthorized){
      intentionalCamera=sceneCameraPreference();
    }
    const intent=intentionalCamera,layer=intent?authoredSceneCamera():visibleSceneCamera();
    if(!layer||!intent||cameraBlockedByNative){
      cameraResumeAttempt="";
      return;
    }
    const selected=layer.cameraDeviceId;
    if(selected&&selected!=="default"&&selected!==intent.device)return;
    const stamp=String(state.currentScene)+"/"+layer.id;
    if(outputTrackAlive(nativeCameraStream)){
      cameraResumeAttempt="";
      return;
    }
    if(cameraOpening||stamp===cameraResumeAttempt||!navigator.permissions?.query)return;
    cameraResumeAttempt=stamp;
    const eligible=()=>intentionalCamera===intent&&!cameraBlockedByNative&&
      String(state?.currentScene)+"/"+authoredSceneCamera()?.id===stamp;
    void Promise.resolve().then(async()=>{
      // Do not initiate a camera permission prompt on a scene switch.
      const permission=await navigator.permissions.query({name:"camera"});
      if(permission?.state==="granted"&&eligible()&&!outputTrackAlive(nativeCameraStream)){
        const bridge=window.Capacitor?.Plugins?.BobLive;
        if(bridge?.getStatus){
          const status=await bridge.getStatus();
          if(status?.state!=="idle"||!eligible())return;
        }
        await requestCamera(layer,false,{eligible,device:intent.device});
      }
    }).catch(()=>{});
  }
  function releaseOrphanCamera(){
    if(state?.settings?.globalCamera?.enabled===true||!Array.isArray(state?.layers)||state.layers.some(l=>l.type==="camera"))return;
    intentionalCamera=null;
    if(typeof studioStateIsPlaceholder!=="undefined"&&!studioStateIsPlaceholder&&!studioStateFromCache)sceneCameraPreference(null);
    if(!nativeCameraStream)return;
    nativeCameraStream.getTracks().forEach(t=>t.stop());
    nativeCameraStream=null;
    if(typeof releaseCameraPublisher==="function")releaseCameraPublisher();
    const status=document.getElementById("nativeCameraStatus");
    if(status)status.textContent="Câmera desligada.";
  }
  if(nativeLiveEnabled)window.addEventListener("bls-native-facecam-release-web",()=>{
    intentionalCamera=null;
    cameraBlockedByNative=true;
    if(typeof stopGlobalLocalCamera==="function")stopGlobalLocalCamera();
    nativeCameraStream?.getTracks().forEach(t=>t.stop());
    nativeCameraStream=null;
    if(cameraPeer){cameraPeer.close();cameraPeer=null;cameraPendingCandidates=[];}
    if(typeof releaseCameraPublisher==="function")releaseCameraPublisher();
  });
  if(nativeLiveEnabled)window.addEventListener("bls-live-check-screen-composition",event=>{
    if(!event.detail)return;
    // A fullscreen screen layer produces exactly the original MediaProjection
    // output, even on old APKs. Only require the new compositor for a scene
    // with actual custom placement. Consider all authored scenes because the
    // Deck may switch between them while streaming.
    const model=window.BobSourceVideoFilters;
    event.detail.hasVideoFilters=Boolean(model&&[
      state?.settings?.globalCamera?.videoFilters,
      ...(state?.layers||[]).filter(l=>l.type==="screen"||l.type==="camera").map(l=>l.videoFilters)
    ].some(list=>model.activeStack(list).length>0));
    event.detail.hasScreenLayer=(state?.scenes||[]).some(scene=>{
      if(!state?.layers?.some(layer=>layer.type==="screen"&&String(layer.sceneId)===String(scene.id)))return false;
      const placement=window.BobLostSceneOutput?.nativeScreenPlacement?.(state.layers,scene.id);
      return !placement||Math.fround(placement.x)!==50||Math.fround(placement.y)!==50||
        Math.fround(placement.width)!==100||Math.fround(placement.height)!==100;
    });
  });
  // BOB LIVE: a live nativa assume câmera e microfone; ao terminar, a câmera da cena volta.
  if(nativeLiveEnabled){window.addEventListener("bls-live-release-media",event=>{const detail=event.detail||{};detail.hasCameraLayer=Boolean(visibleSceneCamera());stopStudioMicrophone("Microfone em uso pela live do app.");cameraBlockedByNative=!detail.keepCamera;cameraResumeAttempt="";if(cameraBlockedByNative&&typeof stopGlobalLocalCamera==="function")stopGlobalLocalCamera();if(cameraBlockedByNative&&nativeCameraStream){nativeCameraStream.getTracks().forEach(t=>t.stop());nativeCameraStream=null;if(cameraPeer){try{cameraPeer.close();}catch{}cameraPeer=null;cameraPendingCandidates=[];}if(typeof releaseCameraPublisher==="function")releaseCameraPublisher();const s=document.getElementById("nativeCameraStatus");if(s)s.textContent="Câmera em uso pela live do app.";}});
  window.addEventListener("bls-native-facecam-status",event=>{const s=document.getElementById("nativeCameraStatus");if(!s||!cameraBlockedByNative)return;const label={armed:"Câmera autorizada, aguardando início.",opening:"Abrindo câmera no Android…",active:"Câmera ativa no encoder.",unavailable:"Câmera indisponível no Android; a captura continua.",off:"Câmera desligada."};if(label[event.detail])s.textContent=label[event.detail];});
  window.addEventListener("bls-live-restore-media",()=>{cameraBlockedByNative=false;cameraResumeAttempt="";if(typeof syncGlobalCamera==="function"){globalRestoreAttempted=false;syncGlobalCamera();}scheduleIntentionalSceneCamera();const s=document.getElementById("micStatus");if(s)s.textContent="Live encerrada. Ative o microfone de novo quando quiser.";});}
  async function addNativeCameraLayer(){return requestCamera(null,true);}
  async function requestCamera(saved,add,automatic=null){
    if(cameraOpening||(automatic&&!automatic.eligible()))return false;
    const status=document.getElementById("nativeCameraStatus");
    if(!automatic&&typeof nativeLiveEnabled!=="undefined"&&nativeLiveEnabled&&window.Capacitor?.isNativePlatform?.()===true){
      cameraOpening=true;
      if(status)status.textContent="Verificando a captura e a câmera…";
      try{
        const native=await activateNativeSceneCamera(saved,add);
        if(native!==null){if(status)status.textContent=native;return true;}
      }catch(error){if(status)status.textContent=error.message||"Não foi possível ativar a câmera da cena.";return false;}
      finally{cameraOpening=false;}
    }
    if(cameraBlockedByNative||(typeof globalLocalActive!=="undefined"&&globalLocalActive)){
      if(status&&!automatic)status.textContent="A câmera deste aparelho está reservada por outra captura.";
      return false;
    }
    if(!navigator.mediaDevices?.getUserMedia){status.textContent="Captura de câmera indisponível.";return false;}
    const scene=state?.currentScene;
    const chosen=document.getElementById("nativeCameraDevice")?.value;
    const device=automatic?automatic.device:(cameraPickerUsed?(chosen||""):(chosen||saved?.cameraDeviceId||""));
    const exact=device&&device!=="default";
    const previous=nativeCameraStream;
    let stream;
    cameraOpening=true;
    status.textContent="Aguardando a câmera…";
    try{
      if(!saved&&!add&&previous?.getVideoTracks().some(t=>t.readyState==="live")){
        status.textContent="Câmera ativa em outra cena.";
        return true;
      }
      const video=window.BobLostStudioCore.sceneCameraConstraints(
        exact?{deviceId:{exact:device}}:{facingMode:{ideal:"user"}});
      const activeTrack=previous?.getVideoTracks().find(track=>track.readyState==="live");
      stream=activeTrack&&(!exact||activeTrack.getSettings().deviceId===device)?
        previous:await navigator.mediaDevices.getUserMedia({video,audio:false});
      const track=stream.getVideoTracks()[0];
      const actual=track?.getSettings().deviceId;
      if(!track||track.readyState!=="live"||(exact&&actual&&actual!==device))throw Error("camera_unavailable");
      if(!saved&&!add)return true;
      const current=()=>!cameraBlockedByNative&&(!automatic||automatic.eligible())&&state?.currentScene===scene&&
        (!saved||state.layers.some(l=>l.id===saved.id&&l.type==="camera"&&l.sceneId===scene));
      if(!current())throw Error("scene_changed");
      const peer=createCameraPeer();
      const sender=peer.getSenders().find(item=>item.track?.kind==="video");
      if(sender)await sender.replaceTrack(track);
      else peer.addTrack(track,stream);
      if(!current()){
        if(sender)await sender.replaceTrack(previous?.getVideoTracks()[0]||null);
        throw Error("scene_changed");
      }
      nativeCameraStream=stream;
      if(previous&&previous!==stream)previous.getTracks().forEach(t=>t.stop());
      const layer=saved?state.layers.find(l=>l.id===saved.id):{
        id:crypto.randomUUID?crypto.randomUUID():String(Date.now()),type:"camera",sceneId:scene,src:"",
        mirror:document.getElementById("nativeCameraMirror").checked,x:68,y:65,width:28,height:30,visible:true};
      if(!automatic){
        intentionalCamera={device:actual||device||""};sceneCameraPreference(intentionalCamera);
        layer.cameraDeviceId=actual||device;
        layer.cameraStreamId="camera";
        const facing=localCameraFacing(track,(!device||device===saved?.cameraDeviceId)?saved:null,actual||device);
        if(facing)layer.facingMode=facing==="front"?"user":"environment";
        if(add){state.layers.push(layer);selectedLayerId=layer.id;}
      }
      const resolution=window.BobLostStudioCore.cameraResolution(track);
      status.textContent="Câmera ativa: "+(track.label||"dispositivo conectado")+(resolution?" · "+resolution:"");
      renderStudio();
      if(!automatic)send();
      return true;
    }catch(e){
      status.textContent=e.name==="NotAllowedError"?"Permita o acesso à câmera no aplicativo ou navegador.":
        e.message==="scene_changed"?"A cena mudou. Ative a câmera na cena desejada.":
        (e.name==="OverconstrainedError"||e.name==="NotFoundError")?"Câmera selecionada indisponível. Escolha Câmera padrão ou outra câmera.":
        (e.name==="NotReadableError"||e.name==="AbortError")?"O celular não conseguiu abrir a câmera. Ela pode estar em uso por outra função ou aplicativo.":
        "Não foi possível ativar a câmera. Confira o dispositivo selecionado.";
      return false;
    }finally{
      if(stream&&stream!==nativeCameraStream)stream.getTracks().forEach(t=>t.stop());
      cameraOpening=false;
      if(automatic)scheduleIntentionalSceneCamera();
    }
  }
  document.getElementById("nativeCameraDevice")?.addEventListener("change",()=>{cameraPickerUsed=true;});
  document.getElementById("refreshNativeCameras")?.addEventListener("click",()=>refreshNativeCameraDevices(true));
  document.getElementById("addNativeCamera")?.addEventListener("click",addNativeCameraLayer);
  refreshNativeCameraDevices();
  function deleteSceneLayer(id){
    if(!id||!state?.currentScene)return false;
    const target=state.layers.find(x=>x.sceneId===state.currentScene&&x.id===id);
    if(!target)return false;
    if(target.locked){alert("Desbloqueie a camada na lista de camadas antes de excluir.");return false;}
    if(!confirm("Excluir este item da cena?"))return false;
    state.layers=state.layers.filter(x=>x!==target);
    if(selectedLayerId===id)selectedLayerId=null;
    send();
    renderStudio();
    return true;
  }
  const editorWidgetNodes=new Map();
  function renderEditorStage(){
    const stage=document.getElementById("editorStage");if(!stage||!state)return;resetChatPreviewFrames?.(stage);
    const previousWidgets=new Map(editorWidgetNodes);editorWidgetNodes.clear();
    const widgetIdentity=layer=>JSON.stringify([layer.sceneId,layer.id,layer.src]);
    const visibleKeys=new Set(state.layers.filter(l=>l.sceneId===state.currentScene&&l.visible!==false&&l.type==="iframe"&&window.BobLostSceneSources.httpsUrl(l.src)).map(widgetIdentity));
    const retainedNodes=new Set([...previousWidgets].filter(([key])=>visibleKeys.has(key)).map(([,item])=>item));
    for(const node of Array.from(stage.children))if(!retainedNodes.has(node))node.remove();const timerPanel=document.getElementById("editorTimerColorPanel");if(timerPanel){timerPanel.innerHTML="";timerPanel.style.display="none";}const deleteButton=document.getElementById("deleteSelectedLayer");if(deleteButton){const selected=state.layers.find(x=>x.id===selectedLayerId);deleteButton.disabled=!selected||!!selected.locked;}
    const scene=state.scenes.find(x=>x.id===state.currentScene),portrait=scene?.orientation==="portrait";stage.classList.toggle("vertical",portrait);
    const label=document.getElementById("editorAspectLabel");if(label)label.textContent=portrait?"Cena vertical • 9:16":"Cena horizontal • 16:9";
    const toggle=document.getElementById("toggleOrientation");if(toggle)toggle.textContent=portrait?"↕ 9:16 vertical":"↔ 16:9 horizontal";
    if(!scene){const e=document.createElement("div");e.className="preview-label";e.textContent="Crie uma cena para começar";stage.append(e);return;}
    const layers=state.layers.filter(x=>x.sceneId===state.currentScene&&x.visible!==false);
    if(!layers.length){const e=document.createElement("div");e.className="preview-label";e.textContent="Adicione camadas para montar esta cena";stage.append(e);}
    layers.forEach((layer,layerIndex)=>{
      const widgetKey=layer.type==="iframe"&&window.BobLostSceneSources.httpsUrl(layer.src)?widgetIdentity(layer):"";
      const retained=widgetKey&&previousWidgets.get(widgetKey);
      const item=retained||document.createElement("div");
      if(retained)for(const child of Array.from(item.children))if(child.tagName!=="IFRAME")child.remove();
      item.className="editor-layer"+(selectedLayerId===layer.id?" selected":"");item.style.zIndex=String(layerIndex+1);item.style.left=layer.x+"%";item.style.top=layer.y+"%";item.style.width=layer.width+"%";item.style.height=layer.height+"%";
      if(layer.type==="countdown"){const t=document.createElement("div");t.className="native-countdown";t.dataset.status=layer.timerStatus||"idle";t.dataset.endsAt=layer.endsAt||"";t.dataset.remaining=layer.remainingSeconds??(Number(layer.durationMinutes||5)*60);t.dataset.finishedAt=layer.finishedAt||"";t.dataset.fontSize=layer.fontSize||110;t.style.cssText="width:100%;height:100%;display:grid;place-items:center;overflow:hidden;box-sizing:border-box;background:transparent;color:"+(layer.color||"#ffffff")+";font-weight:900;font-size:"+Math.max(12,Number(layer.fontSize)||110)*Math.max(.08,stage.clientWidth/1920)+"px;border:0;border-radius:0;text-shadow:0 2px 8px #000";t.textContent=layer.timerStatus==="finished"?"PREPARANDO TRANSMISSÃO...":"05:00";item.append(t);}
      else if(layer.type==="camera"){item.classList.toggle("camera-mirror",!!layer.mirror);if(nativeCameraStream){const video=document.createElement("video");video.autoplay=true;video.muted=true;video.playsInline=true;video.srcObject=nativeCameraStream;item.append(video);}else{const t=document.createElement("span");t.className="placeholder";t.textContent="CÂMERA NATIVA • reabra para autorizar";item.append(t);}}
      else if(layer.type==="image"&&validImageSource(layer.src)){const img=document.createElement("img");img.alt="Prévia";img.draggable=false;img.decoding="async";prepareSceneImage(img,layer);item.append(img);}
      else if(widgetKey){
        const frame=retained?.querySelector("iframe")||document.createElement("iframe");
        if(!retained){
          frame.title=layer.name||"Widget externo";frame.loading="eager";
          frame.referrerPolicy=isStreamlabsChatUrl(layer.src)?"no-referrer":"strict-origin-when-cross-origin";
          frame.allow="autoplay; fullscreen; picture-in-picture; clipboard-read; clipboard-write";frame.allowFullscreen=true;
          if(!isStreamlabsChatUrl(layer.src))frame.sandbox="allow-scripts allow-same-origin allow-forms allow-popups";
          frame.style.cssText="width:100%;height:100%;border:0;pointer-events:none;background:transparent;color-scheme:light";
          frame.src=layer.src;item.append(frame);
        }
        editorWidgetNodes.set(widgetKey,item);
        fitChatPreviewFrame?.(stage,item,frame,portrait,layer);
      }
      else{const t=document.createElement("span");t.className="placeholder";t.textContent=layer.type==="text"?layer.text:layer.type==="screen"?"CAPTURA NATIVA • retângulo de composição":"WIDGET";item.append(t);}
      item.onpointerdown=e=>{if(layer.locked||e.target.classList.contains("resize-handle")||e.target.classList.contains("layer-more"))return;e.preventDefault();selectedLayerId=layer.id;const r=stage.getBoundingClientRect(),sx=e.clientX,sy=e.clientY,ix=+layer.x,iy=+layer.y;item.setPointerCapture(e.pointerId);const move=p=>{item.style.left=Math.max(0,Math.min(100,ix+(p.clientX-sx)/r.width*100))+"%";item.style.top=Math.max(0,Math.min(100,iy+(p.clientY-sy)/r.height*100))+"%";};const finish=p=>{item.removeEventListener("pointermove",move);item.removeEventListener("pointerup",finish);item.removeEventListener("pointercancel",finish);layer.x=Math.max(0,Math.min(100,Math.round(ix+(p.clientX-sx)/r.width*100)));layer.y=Math.max(0,Math.min(100,Math.round(iy+(p.clientY-sy)/r.height*100)));renderEditorStage();if(p.clientX!==sx||p.clientY!==sy)send();};item.addEventListener("pointermove",move);item.addEventListener("pointerup",finish);item.addEventListener("pointercancel",finish);};
      item.onclick=e=>{if(e.target.classList.contains("layer-more"))return;selectedLayerId=layer.id;renderEditorStage();};
      if(selectedLayerId===layer.id&&!layer.locked){
        if(layer.type==="countdown"){
          const colorTools=document.createElement("div");
          colorTools.className="timer-color-tools";
          colorTools.style.cssText="position:static;display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:12px;border:1px solid rgba(255,255,255,.16);border-radius:12px;background:#171b24;color:#fff;font:600 13px system-ui;box-sizing:border-box;width:100%;box-shadow:0 4px 14px rgba(0,0,0,.18)";
          const colorLabel=document.createElement("label");
          colorLabel.textContent="Cor dos números";
          const colorPicker=document.createElement("input");
          colorPicker.type="color";
          colorPicker.value=/^#[0-9a-f]{6}$/i.test(layer.color||"")?layer.color:"#ffffff";
          colorPicker.setAttribute("aria-label","Cor dos números do cronômetro");
          colorPicker.style.cssText="width:34px;height:28px;padding:1px;border:0;border-radius:6px;background:transparent;cursor:pointer";
          colorPicker.addEventListener("pointerdown",event=>event.stopPropagation());
          colorPicker.addEventListener("click",event=>event.stopPropagation());
          colorPicker.addEventListener("input",event=>{
            layer.color=event.target.value;
            hexInput.value=layer.color.toUpperCase();
            const timer=item.querySelector(".native-countdown");
            if(timer)timer.style.color=layer.color;
            send();
          });
          const hexInput=document.createElement("input");
          hexInput.type="text";
          hexInput.value=colorPicker.value.toUpperCase();
          hexInput.placeholder="#FFFFFF";
          hexInput.maxLength=7;
          hexInput.inputMode="text";
          hexInput.autocomplete="off";
          hexInput.spellcheck=false;
          hexInput.setAttribute("aria-label","Código hexadecimal da cor do cronômetro");
          hexInput.style.cssText="width:86px;height:28px;padding:4px 6px;border:1px solid #566174;border-radius:6px;background:#0b1220;color:#fff;font:600 11px ui-monospace,monospace;text-transform:uppercase";
          hexInput.addEventListener("pointerdown",event=>event.stopPropagation());
          hexInput.addEventListener("click",event=>event.stopPropagation());
          hexInput.addEventListener("input",event=>{
            const value=event.target.value.trim();
            if(/^#[0-9a-f]{6}$/i.test(value)){
              layer.color=value.toUpperCase();
              colorPicker.value=layer.color;
              const timer=item.querySelector(".native-countdown");
              if(timer)timer.style.color=layer.color;
              send();
            }
          });
          colorTools.append(colorLabel,colorPicker,hexInput);
          if(timerPanel){timerPanel.style.display="block";timerPanel.append(colorTools);}
        }
        const del=document.createElement("button");del.type="button";del.className="layer-delete";del.textContent="✕ Excluir";del.title="Excluir este item";del.addEventListener("pointerdown",e=>e.stopPropagation());del.onclick=e=>{e.stopPropagation();deleteSceneLayer(layer.id);};item.append(del);
        const more=document.createElement("button");more.type="button";more.className="layer-more";more.textContent="⋮";more.title="Opções";more.addEventListener("pointerdown",e=>e.stopPropagation());more.onclick=e=>{e.stopPropagation();const a=prompt("Opções:\n1 editar conteúdo\n2 duplicar\n3 excluir","1");if(a==="1"){const v=prompt(layer.type==="text"?"Editar texto:":"Editar URL HTTPS:",layer.type==="text"?layer.text:layer.src);if(v===null||!v.trim())return;if(layer.type!=="text"&&!validHttps(v.trim()))return alert("Use URL HTTPS válida.");if(layer.type==="text")layer.text=v.trim();else layer.src=v.trim();send();renderStudio();}else if(a==="2"){if(state.layers.length>=80)return alert("Limite de 80 camadas.");const c={...layer,id:crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random(),x:Math.min(95,+layer.x+4),y:Math.min(95,+layer.y+4)};state.layers.push(c);selectedLayerId=c.id;send();renderStudio();}else if(a==="3"&&confirm("Excluir camada?")){state.layers=state.layers.filter(x=>x.id!==layer.id);selectedLayerId=null;send();renderStudio();}};item.append(more);
        ["nw","n","ne","e","se","s","sw","w"].forEach(corner=>{
          const handle=document.createElement("div");
          handle.className="resize-handle resize-"+corner;
          handle.title="Arraste para redimensionar";
          handle.addEventListener("pointerdown", event =>
            startLayerResize(event, stage, item, corner, editorAspectLocked, next => {
              Object.assign(layer, next);
              renderEditorStage();
              send();
            }));
          item.append(handle);
        });
      }if(!item.isConnected)stage.append(item);
    });stage.classList.toggle("clean",editorPreviewClean);
  }

  function createLayerDirect(type,value){
    if(!state?.currentScene||!state.scenes.some(scene=>scene.id===state.currentScene)){alert("Crie ou selecione uma cena antes de adicionar elementos.");return false;}
    if(type!=="text"&&!validHttps(value)){alert("Por segurança, use um link HTTPS válido.");return false;}
    if(state.layers.length>=80){alert("O limite é de 80 elementos. Exclua algum antes de adicionar outro.");return false;}
    const layer={id:(crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random()),type,sceneId:state.currentScene,src:type==="text"?"":value,text:type==="text"?value:"",x:50,y:50,width:type==="text"?30:40,height:type==="text"?15:35};
    state.layers.push(layer);selectedLayerId=layer.id;sendTimerState();renderStudio();
    const panel=document.getElementById("previewPanel");
    if(!panel.classList.contains("editor-workspace-active")){panel.classList.add("editor-workspace-active");document.body.style.overflow="hidden";document.getElementById("focusEditor").textContent="✕ Sair da visualização";}
    return true;
  }

  async function assetApi(action, extra = {}) {
    const response = await fetch("/api/studio-sync", { method:"POST", credentials:"same-origin", headers:{"Content-Type":"application/json"}, body:JSON.stringify({action,roomKey:key,...extra}) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const messages = { asset_limit_reached:"Você atingiu o limite de 100 arquivos nesta sala.", invalid_file:"Formato ou tamanho inválido. Use PNG, JPG, WEBP ou GIF de até 50 MB.", invalid_asset_path:"Este arquivo não pertence a esta sala.", room_not_found:"A sala ainda não foi inicializada. Atualize a biblioteca em instantes." };
      throw new Error(messages[data.error] || data.error || "Falha na biblioteca");
    }
    return data;
  }

  // Only the library page needs its metadata and image previews. Keep the
  // last successful list for the session; manual refresh and mutations still
  // request the latest list. A late response must not replace a newer one.
  let assetLibraryLoaded=false, assetLibraryLoading=false, assetRefreshGeneration=0;
  async function refreshAssets() {
    const list = document.getElementById("assetList");
    if (!list) return;
    const generation=++assetRefreshGeneration;
    assetLibraryLoading=true;
    assetLibraryLoaded=false;
    list.innerHTML = '<p class="small">Carregando arquivos…</p>';
    try {
      // list-assets already validates this session and room ownership.
      // Loading the entire scene state here was redundant.
      const data = await assetApi("list-assets");
      if(generation!==assetRefreshGeneration)return;
      list.innerHTML = "";
      assetLibraryLoaded=true;
      if (!data.assets || !data.assets.length) {
        list.innerHTML = '<p class="small">Nenhum arquivo enviado ainda.</p>';
        return;
      }
      data.assets.forEach(asset => {
        const row = document.createElement("div");
        row.className = "asset";
        const audioAsset=/^audio\//i.test(asset.mime||"")||/\.(?:mp3|wav|ogg|m4a|aac|webm)$/i.test(asset.name||"");
        let preview;
        if(audioAsset){
          // Audio from the transition library is not an image. A local icon
          // avoids downloading it merely to make a failed image preview.
          preview=document.createElement("span");
          preview.textContent="♪";
          preview.setAttribute("role","img");
          preview.setAttribute("aria-label","Arquivo de áudio");
          preview.style.cssText="width:76px;height:56px;flex:0 0 auto;display:grid;place-items:center;background:#080d16;border-radius:8px";
        }else{
          preview=document.createElement("img");
          preview.loading="lazy";
          preview.decoding="async";
          preview.width=76;
          preview.height=56;
          preview.alt=asset.name;
          preview.src=asset.url;
        }
        const info = document.createElement("div"); info.className = "asset-info";
        const title = document.createElement("strong"); title.textContent = asset.name;
        const meta = document.createElement("div"); meta.className = "small"; meta.textContent = asset.size ? (Math.round(asset.size/1024) + " KB") : "Imagem/GIF";
        info.append(title,meta);
        const actions = document.createElement("div"); actions.className = "asset-actions";
        const use = document.createElement("button"); use.textContent = "Usar";
        use.onclick = () => {
          createLayerDirect("image",asset.url);
          document.getElementById("assetStatus").textContent = "Imagem adicionada diretamente à cena ativa.";
        };
        const remove = document.createElement("button"); remove.className = "danger"; remove.textContent = "Excluir";
        remove.onclick = async () => {
          const linked = state.layers.filter(layer => layer.src === asset.url);
          const warning = linked.length ? " Este arquivo está sendo usado em " + linked.length + " elemento(s); eles também serão removidos das cenas." : "";
          if (!confirm("Excluir " + asset.name + " da biblioteca?" + warning)) return;
          remove.disabled = true;
          try {
            await assetApi("delete-asset",{path:asset.path});
            if (linked.length) { state.layers = state.layers.filter(layer => layer.src !== asset.url); selectedLayerId = null; send(); renderStudio(); }
            await refreshAssets(); document.getElementById("assetStatus").textContent = "Arquivo excluído.";
          } catch (error) { remove.disabled = false; alert(error.message); }
        };
        actions.append(use,remove); row.append(preview,info,actions); list.appendChild(row);
      });
    } catch (error) {
      if(generation===assetRefreshGeneration){
        assetLibraryLoaded=false;
        list.innerHTML = '<p class="small">Não foi possível carregar a biblioteca: ' + esc(error.message) + '</p>';
      }
    }finally{
      if(generation===assetRefreshGeneration)assetLibraryLoading=false;
    }
  }

  async function uploadAsset() {
    const input = document.getElementById("assetFile");
    const files = Array.from(input.files || []);
    const status = document.getElementById("assetStatus");
    const button = document.getElementById("uploadAsset");
    if (!files.length) return alert("Selecione uma ou mais imagens/GIFs na galeria.");
    try { for(const file of files) await window.BobStudioAssetUpload.validate(file); } catch(error) { return alert(error.message); }
    button.disabled = true;
    let uploaded = 0;
    const failures = [];
    try {
      for (const file of files) {
        try {
          await window.BobStudioAssetUpload.upload(file,key,message=>{status.textContent=message;});
          uploaded++;
        } catch (error) { failures.push(file.name + ": " + error.message); }
      }
      input.value = "";
      await refreshAssets();
      status.textContent = uploaded + " de " + files.length + " arquivo(s) enviado(s)." + (failures.length ? " Falhas: " + failures.join(" • ") : "");
      if (failures.length) alert("Alguns arquivos não foram enviados:\n" + failures.join("\n"));
    } catch (error) {
      status.textContent = "Falha ao atualizar a biblioteca: " + error.message;
      alert("Não foi possível concluir o envio: " + error.message);
    } finally { button.disabled = false; }
  }

  function renderAudioOutput(){
    output.classList.remove("hidden");
    if(document.getElementById("activateStudioAudio"))return;
    const panel=document.createElement("div");
    panel.style.cssText="position:fixed;inset:0;display:grid;place-items:center;background:#090d16;color:#f3f6fc;font:700 16px system-ui;text-align:center;padding:24px;z-index:10000";
    const content=document.createElement("div");
    const heading=document.createElement("div");
    heading.innerHTML="BOB LOST STUDIO<br><span style='color:#46d7e8'>ÁUDIO AO VIVO • SERVIDOR SEGURO</span>";
    const button=document.createElement("button");
    button.id="activateStudioAudio";button.textContent="ATIVAR ÁUDIO";
    button.style.cssText="margin-top:18px;padding:14px 22px;border:0;border-radius:12px;background:#3388ff;color:white;font-weight:800";
    const status=document.createElement("p");
    status.id="audioOutputStatus";status.textContent="Conectando ao servidor e aguardando o áudio do Studio…";
    status.style.cssText="font-size:12px;color:#91a2bb;line-height:1.5;max-width:330px";
    button.onclick=async()=>{
      try{
        await ensureAudioReceiverRunning();
        button.textContent="ÁUDIO ATIVO";
        status.textContent=audioRxPackets?"Reprodução ativa • "+(audioRxBytes/1024).toFixed(1)+" KB recebidos.":"Reprodução liberada. Aguardando o áudio do Studio…";
      }catch(error){status.textContent=error.message;}
    };
    content.append(heading,button,status);panel.appendChild(content);output.appendChild(panel);
    ensureAudioReceiverRunning().then(()=>{
      if(!audioRxPackets)status.textContent="Reprodução automática liberada. Aguardando o áudio do Studio…";
      button.textContent="ÁUDIO ATIVO";
    }).catch(()=>{status.textContent="Servidor conectado. Toque em ATIVAR ÁUDIO uma vez para liberar a reprodução nesta fonte.";});
  }

  const outputCameraStreams=new Map();
  let outputCameraBindings=[];
  const outputParams=new URLSearchParams(location.search);
  const a01CameraOutput=mode==="output"&&outputParams.get("native")==="1"&&outputParams.get("facecam")==="a01";
  let remoteRecordingCam=null, remoteFacecamKey="", remoteFacecamReceiver=null, remoteFacecamAnswer=null;
  if(a01CameraOutput){
    const clear=()=>{
      remoteFacecamKey="";remoteFacecamAnswer=null;
      remoteFacecamReceiver?.dispose();remoteFacecamReceiver=null;remoteRecordingCam=null;
      lastOutputSignature="";renderOutput();
    };
    window.BobNativeRecordingFacecam=Object.freeze({
      state(signal) {
        if(!signal?.offer||signal.offer.type!=="offer"||typeof signal.offer.sdp!=="string"||signal.offer.sdp.length>12000 ||
           !/^[A-Za-z0-9_-]{8,64}$/.test(signal.epoch||"")||!/^[A-Za-z0-9_-]{8,64}$/.test(signal.publisherId||"")){
          if(remoteFacecamKey)clear();
          return null;
        }
        const key=signal.epoch+":"+signal.publisherId;
        if(key===remoteFacecamKey)return remoteFacecamAnswer;
        if(!window.BobLiveFacecam)return null;
        if(remoteFacecamKey)clear();
        remoteFacecamKey=key;
        const receiver=window.BobLiveFacecam.createReceiver({onStream:stream=>{
          if(remoteFacecamKey!==key)return;
          remoteRecordingCam=stream; lastOutputSignature="";renderOutput();
        }});
        remoteFacecamReceiver=receiver;
        void receiver.applyOffer(signal.offer).then(answer=>{
          if(remoteFacecamReceiver===receiver&&remoteFacecamKey===key){
            remoteFacecamAnswer={epoch:signal.epoch,publisherId:signal.publisherId,answer};
          }
        }).catch(()=>{if(remoteFacecamReceiver===receiver)clear();});
        return null;
      },
    });
    window.addEventListener("pagehide",clear);
  }
  function prepareOutputCamera(video,stream,suppress=false){
    // The Android WebView draws its own Play glyph on a video with no frames.
    // It is an overlay layer, not a player; keep it transparent until it is playing.
    video.autoplay=true;
    video.defaultMuted=true;
    video.muted=true;
    video.playsInline=true;
    video.controls=false;
    video.style.visibility="hidden";
    const track=stream?.getVideoTracks().find(item=>item.readyState==="live");
    if(suppress||!track)return ()=>{};
    const controller=new AbortController(),options={signal:controller.signal};
    const hide=()=>{video.style.visibility="hidden";};
    const reveal=()=>{
      if(!controller.signal.aborted&&video.isConnected&&!video.paused&&video.readyState>=2&&
        video.videoWidth>0&&track.readyState==="live"&&!track.muted)video.style.visibility="visible";
    };
    const play=()=>{if(!controller.signal.aborted)video.play()?.then(reveal).catch(hide);};
    for(const event of ["loadeddata","playing"])video.addEventListener(event,reveal,options);
    for(const event of ["pause","emptied","error"])video.addEventListener(event,hide,options);
    track.addEventListener("mute",hide,options);
    track.addEventListener("ended",hide,options);
    track.addEventListener("unmute",play,options);
    video.srcObject=stream;
    queueMicrotask(play); // renderOutput appends the element before playback starts
    return ()=>{controller.abort();video.srcObject=null;};
  }
  const outputImageCache=new Map();
  let outputStingerAudio=null;
  let outputTransitionCleanup=null,lastOutputTransitionId=null;
  function receiveOutputTransition(message){
    if(message.id&&message.id===lastOutputTransitionId)return;
    const cfg=message.config||{type:"slide",duration:5000,cut:50};
    const duration=Math.max(250,Math.min(16000,Number(cfg.duration)||5000));
    const elapsed=Math.max(0,Number(message.elapsedMs)||0);
    if(elapsed>=duration)return;
    if(message.id)lastOutputTransitionId=message.id;
    const overlay=document.getElementById("sceneTransitionOverlay");
    if(!overlay)return;
    animateStingerOverlay(cfg,message.imageUrl||"");
    const shape=overlay.querySelector(".stinger-shape");
    if(shape)shape.style.animationDelay=(-elapsed)+"ms";
    window.BobNativeStingerActive=true;
    clearTimeout(outputTransitionCleanup);
    outputTransitionCleanup=setTimeout(()=>{
      overlay.className="";overlay.style.removeProperty("--stinger-duration");
      if(shape)shape.style.animationDelay="";
      window.BobNativeStingerActive=false;
    },duration-elapsed+80);
    // The native output has no separate /audio Browser Source. Play the saved
    // sound here so Android playback capture can include it when configured.
    if(outputParams.get("native")==="1"&&message.audioUrl&&Number(cfg.volume)>0){
      const audio=outputStingerAudio?.src===message.audioUrl?outputStingerAudio:new Audio(message.audioUrl);
      outputStingerAudio=audio;
      audio.volume=Math.max(0,Math.min(1,Number(cfg.volume)));
      try{audio.currentTime=elapsed/1000;}catch{}
      audio.play().catch(()=>{});
    }
  }
  const transitionAudioBuffers=new Map();
  async function playTransitionOnAudioOutput(url,volume){
    try{
      if(!audioRxContext||audioRxContext.state!=="running"||!audioRxGain){
        const status=document.getElementById("audioOutputStatus");
        if(status)status.textContent="Transição recebida. Ative o áudio nesta fonte para ouvir o som na live.";
        return;
      }
      const transitionVolume=Math.max(0,Math.min(1,Number(volume??0.7)));
      if(!url){
        const ctx=audioRxContext,osc=ctx.createOscillator(),gain=ctx.createGain();
        osc.type="sawtooth";osc.frequency.setValueAtTime(620,ctx.currentTime);osc.frequency.exponentialRampToValueAtTime(95,ctx.currentTime+.42);
        gain.gain.setValueAtTime(.0001,ctx.currentTime);gain.gain.linearRampToValueAtTime(.22*transitionVolume,ctx.currentTime+.025);gain.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+.48);
        osc.connect(gain);gain.connect(audioRxGain);osc.start();osc.stop(ctx.currentTime+.5);osc.onended=()=>{try{osc.disconnect();gain.disconnect();}catch{}};
        return;
      }
      let decoded=transitionAudioBuffers.get(url);
      if(!decoded){
        const response=await fetch(url,{cache:"force-cache"});
        if(!response.ok)throw new Error("HTTP "+response.status);
        decoded=await audioRxContext.decodeAudioData(await response.arrayBuffer());
        transitionAudioBuffers.set(url,decoded);
      }
      if(audioRxContext.state!=="running")await audioRxContext.resume();
      const source=audioRxContext.createBufferSource();
      const gain=audioRxContext.createGain();
      gain.gain.value=transitionVolume;
      source.buffer=decoded;source.connect(gain);gain.connect(audioRxGain);source.start(0);
    }catch(error){
      const status=document.getElementById("audioOutputStatus");
      if(status)status.textContent="Não foi possível tocar o áudio da transição: "+error.message;
      console.warn("Transition audio output failed");
    }
  }
  function trimTransparentImage(img){
    if(!img||img.dataset.bobTrimmed==="1"||!img.naturalWidth||!img.naturalHeight)return;
    img.dataset.bobTrimmed="1";
    try{
      const w=img.naturalWidth,h=img.naturalHeight;
      const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;
      const ctx=canvas.getContext("2d",{willReadFrequently:true});if(!ctx)return;
      ctx.drawImage(img,0,0,w,h);
      const pixels=ctx.getImageData(0,0,w,h).data;
      let left=w,top=h,right=-1,bottom=-1;
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        if(pixels[(y*w+x)*4+3]>0){if(x<left)left=x;if(x>right)right=x;if(y<top)top=y;if(y>bottom)bottom=y;}
      }
      if(right<left||bottom<top)return;
      const cw=right-left+1,ch=bottom-top+1;
      if(cw===w&&ch===h)return;
      const cropped=document.createElement("canvas");cropped.width=cw;cropped.height=ch;
      const cctx=cropped.getContext("2d");if(!cctx)return;
      cctx.drawImage(canvas,left,top,cw,ch,0,0,cw,ch);
      img.src=cropped.toDataURL("image/png");
    }catch(error){console.warn("[IMAGE] Não foi possível recortar margens transparentes");}
  }
  function prepareSceneImage(img,layer){
    const fullFrame=Number(layer.width||0)>=95&&Number(layer.height||0)>=95&&Math.abs(Number(layer.x??0)-50)<=2&&Math.abs(Number(layer.y??0)-50)<=2;
    img.style.objectFit=fullFrame?"fill":"contain";
    if(!isAnimatedGifSource(layer.src))img.addEventListener("load",()=>trimTransparentImage(img),{once:true});
    img.src=layer.src;
  }
  function preloadOutputAssets(nextState){
    if(!nextState)return;
    // Pré-carrega apenas imagens estáticas da cena atual. GIFs de cenas ocultas
    // não devem ficar decodificando/animando em segundo plano no celular.
    const activeSceneId=String(nextState.currentScene||"");
    const urls=new Set((nextState.layers||[])
      .filter(layer=>String(layer.sceneId)===activeSceneId&&layer.visible!==false&&layer.type==="image"&&validImageSource(layer.src)&&!isAnimatedGifSource(layer.src))
      .map(layer=>layer.src));
    const stinger=nextState.settings?.stinger||{};
    if(validImageSource(stinger.imageUrl)&&!isAnimatedGifSource(stinger.imageUrl))urls.add(stinger.imageUrl);
    urls.forEach(url=>{
      if(outputImageCache.has(url))return;
      const img=new Image();
      img.decoding="async";
      img.fetchPriority="high";
      img.src=url;
      outputImageCache.set(url,img);
      if(typeof img.decode==="function")img.decode().catch(()=>{});
    });
    if(stinger.audioUrl){
      if(!outputStingerAudio||outputStingerAudio.src!==stinger.audioUrl){
        outputStingerAudio=new Audio();
        outputStingerAudio.preload="auto";
        outputStingerAudio.src=stinger.audioUrl;
        outputStingerAudio.load();
      }
    }
  }
  function updateNativeCountdowns(){
    const now=Date.now();
    // A conclusão é gravada no estado da cena uma única vez; a camada permanece salva
    // para poder ser iniciada novamente sem adicionar o widget ou redefinir a duração.
    if(mode==="studio"&&Array.isArray(state?.layers)){
      let changed=false;
      state.layers.forEach(layer=>{
        if(layer.type==="countdown"&&layer.timerStatus==="running"&&Number(layer.endsAt)>0&&Number(layer.endsAt)<=now){
          layer.timerStatus="finished";
          layer.remainingSeconds=0;
          layer.endsAt=null;
          layer.finishedAt=now;
          changed=true;
        }
      });
      if(changed){sendTimerState();renderStudio();}
    }
    document.querySelectorAll(".native-countdown").forEach(el=>{
      const status=el.dataset.status||"idle";
      let left=Math.max(0,Number(el.dataset.remaining)||300);
      if(status==="running"){
        left=Math.max(0,Math.ceil((Number(el.dataset.endsAt)-now)/1000));
        if(left===0){
          el.dataset.status="finished";
          el.dataset.remaining="0";
          el.dataset.finishedAt=String(Number(el.dataset.endsAt)||now);
        }
      }
      el.style.display="grid";
      // Ao concluir, mantém a camada visível e troca o contador pela mensagem de início.
      el.textContent=el.dataset.status==="finished"?"PREPARANDO TRANSMISSÃO...":formatNativeCountdown(left);
      const configuredMax=Number(el.dataset.fontSize)||110;
      const max=Math.max(configuredMax,el.clientHeight*.72);
      const chars=el.textContent.length||5;
      const fit=Math.min(max,el.clientWidth/(chars*.64),el.clientHeight*.72);
      el.style.fontSize=Math.max(10,fit)+"px";
    });
  }
  setInterval(updateNativeCountdowns,250);

  let outputWidgetNodes=new Map();
  function layoutOutputWidget(frame,layer,t,portrait){
    const {width,height}=window.BobLostSceneSources.widgetViewport(layer,portrait);
    const baseWidth=(portrait?1080:1920)*t.width/100;
    const baseHeight=(portrait?1920:1080)*t.height/100;
    Object.assign(frame.style,{
      position:"absolute",left:"0",top:"0",
      width:width+"px",height:height+"px",
      transformOrigin:"0 0",
      transform:"scale("+baseWidth/width+","+baseHeight/height+")"
    });
  }
  let nativeSceneCameraOutput=mode==="output"&&outputParams.get("native")==="1"&&outputParams.get("sceneCamera")==="1";
  if(mode==="output"&&outputParams.get("native")==="1")window.BobNativeSceneCamera=Object.freeze({setActive(active){
    const next=active===true;
    if(next!==nativeSceneCameraOutput){nativeSceneCameraOutput=next;lastOutputSignature="";if(state)renderOutput();}
    return next;
  }});
  let nativeFilterSignature=null,nativeFilterSequence=0;
  const nativeFilterSession=typeof crypto.randomUUID==="function"?crypto.randomUUID():String(Date.now());
  function renderOutput() {
    output.classList.remove("hidden");
    if(mode==="audio"){renderAudioOutput();return;}
    if(!state||!Array.isArray(state.scenes)||!Array.isArray(state.layers))return;
    preloadOutputAssets(state);
    const scene=state.scenes.find(item=>String(item.id)===String(state.currentScene))||null;
    const sceneId=scene?String(scene.id):"";
    let sceneLayers=sceneId?studioCore.visibleCompositionLayers(state,sceneId):[];
    const authoredCamera=sceneId?state.layers.find(l=>l.type==="camera"&&String(l.sceneId)===sceneId&&l.visible!==false):null;
    if(a01CameraOutput&&typeof state.settings?.globalCamera?.enabled!=="boolean"){
      const firstCamera=sceneLayers.findIndex(layer=>layer.type==="camera");
      if(firstCamera<0)sceneLayers=[...sceneLayers,{type:"camera",x:82,y:80,width:24,height:30,mirror:true}];
      else sceneLayers=sceneLayers.filter((layer,index)=>layer.type!=="camera"||index===firstCamera);
    }
    const visuals=window.BobLostSceneOutput;
    if(outputParams.get("native")==="1"){
      window.BobNativeScreenPlacement=visuals.nativeScreenPlacement(state.layers,sceneId);
      const sourceFilters=window.BobSourceVideoFilters;
      if(sourceFilters){
        const screen=state.layers.find(l=>l.type==="screen"&&String(l.sceneId)===sceneId)?.videoFilters||[];
        const camera=nativeSceneCameraOutput?(authoredCamera?.videoFilters||[]):(state.settings?.globalCamera?.videoFilters??sceneLayers.find(l=>l.type==="camera")?.videoFilters??[]);
        const placement=window.BobNativeScreenPlacement;
        const signature=JSON.stringify({screen,camera,placement});
        if(signature!==nativeFilterSignature){nativeFilterSignature=signature;window.BobNativeSourceFilterError=false;
          window.BobNativeSourceFilters={revision:nativeFilterSession+":"+(++nativeFilterSequence),screen,camera,placement};
        }
      }
    }
    // MediaProjection is a native GPU input behind HTML overlays. Never create
    // a browser screen-capture element or paint a fake screen in the output.
    sceneLayers=sceneLayers.filter(layer=>layer.type!=="screen");
    if(mode==="output"&&outputParams.get("native")==="1"&&(nativeSceneCameraOutput||outputParams.get("facecam")==="g42")){
      const camera=nativeSceneCameraOutput?authoredCamera:sceneLayers.find(layer=>layer.type==="camera");
      window.BobNativeFacecamPlacement=visuals.compatibleNativeFacecamPlacement(camera);
      const configured=state.settings?.globalCamera;
      window.BobNativeFacecamVisible=nativeSceneCameraOutput?Boolean(camera):(typeof configured?.enabled==="boolean"?configured.enabled:null);
      window.BobNativeFacecamMirror=camera?camera.mirror===true:true;
    }
    if(nativeSceneCameraOutput)sceneLayers=sceneLayers.filter(layer=>layer.type!=="camera");
    const portrait=scene?.orientation==="portrait";
    outputCanvas.style.width=(portrait?1080:1920)+"px";
    outputCanvas.style.height=(portrait?1920:1080)+"px";
    fitOutputCanvas();
    const signature=JSON.stringify({currentScene:sceneId,orientation:scene?.orientation,layers:sceneLayers});
    if(signature===lastOutputSignature&&outputCanvas.childElementCount===sceneLayers.length)return;
    lastOutputSignature=signature;
    for(const dispose of outputCameraBindings)dispose();
    outputCameraBindings=[];
    // Keep a widget document alive while its geometry, order, or a different layer changes.
    // A removed/hidden widget is destroyed so it stops executing and playing audio.
    const previousWidgets=outputWidgetNodes;
    outputWidgetNodes=new Map();
    const widgetIdentity=item=>JSON.stringify([sceneId,item.id,item.src]);
    const visibleWidgetKeys=new Set(sceneLayers.filter(item=>item.type==="iframe").map(widgetIdentity));
    const retainedWidgetNodes=new Set();
    for(const [key,item] of previousWidgets){
      if(visibleWidgetKeys.has(key)&&item.media.isConnected)retainedWidgetNodes.add(item.frame);
      else item.cancel();
    }
    for(const child of [...outputCanvas.children])if(!retainedWidgetNodes.has(child))child.remove();
    const query=new URLSearchParams(location.search);
    const hideOutputCamera=query.get("native")==="1"&&query.get("hideCamera")==="1";
    sceneLayers.forEach((layer,layerIndex)=>{
      const widgetKey=layer.type==="iframe" ? widgetIdentity(layer) : "";
      const retained=widgetKey&&previousWidgets.get(widgetKey);
      if(retained&&retained.media.isConnected){
        const t=visuals.applyFrame(retained.frame,layer,layerIndex);
        layoutOutputWidget(retained.media,layer,t,portrait);
        outputWidgetNodes.set(widgetKey,retained);
        return;
      }
      let el;
      if(layer.type==="countdown"||layer.type==="text")el=document.createElement("div");
      else if(layer.type==="camera")el=document.createElement("video");
      else if(layer.type==="iframe")el=document.createElement("iframe");
      else if(layer.type==="image")el=document.createElement("img");
      else return;
      const frame=document.createElement("div");
      frame.className="layer-out";
      const t=visuals.applyFrame(frame,layer,layerIndex);
      el.className="layer-media"+(layer.type==="text"?" text-out":"")+(layer.type==="camera"?" camera-out":"");
      Object.assign(el.style,{display:"block",width:"100%",height:"100%",backgroundColor:"transparent"});
      if(layer.type==="countdown"){el.className="layer-media native-countdown";el.dataset.status=layer.timerStatus||"idle";el.dataset.endsAt=layer.endsAt||"";el.dataset.remaining=layer.remainingSeconds??(Number(layer.durationMinutes||5)*60);el.dataset.finishedAt=layer.finishedAt||"";el.dataset.fontSize=layer.fontSize||110;el.style.display="grid";el.style.placeItems="center";el.style.overflow="hidden";el.style.boxSizing="border-box";el.style.background="transparent";el.style.color=layer.color||"#ffffff";el.style.fontWeight="900";el.style.fontSize=Math.max(12,Number(layer.fontSize)||110)+"px";el.style.border="0";el.style.borderRadius="0";el.style.textShadow="0 3px 12px #000";el.textContent=layer.timerStatus==="finished"?"PREPARANDO TRANSMISSÃO...":"05:00";}
      else if(layer.type==="text"){
        el.textContent=layer.text||"";
        Object.assign(el.style,{display:"grid",placeItems:"center",whiteSpace:"pre-wrap",overflowWrap:"anywhere",textAlign:"center",
          color:layer.color||"#ffffff",fontSize:Math.max(8,Math.min(240,Number(layer.fontSize)||56))+"px"});
      }
      else if(layer.type==="camera"){
        outputCameraBindings.push(prepareOutputCamera(el,a01CameraOutput?remoteRecordingCam:outputCameraStreams.get(layer.cameraStreamId||"camera"),hideOutputCamera));
        visuals.applyMediaFit(el,layer,t);
      }
      else if(layer.type==="image"&&validImageSource(layer.src)){
        el.alt=layer.name||"Imagem/GIF";
        el.loading="eager";
        el.decoding="async";
        el.fetchPriority="high";
        el.draggable=false;
        el.style.imageRendering="auto";
        el.addEventListener("error",()=>console.warn("Falha ao carregar camada de imagem/GIF na saída"),{once:true});
        // Legacy output preserves auto-trim. Explicit editor transforms are literal.
        if(t.edited)el.src=layer.src;
        else prepareSceneImage(el,layer);
        visuals.applyMediaFit(el,layer,t);
      }else if(layer.type==="iframe"&&validHttps(layer.src)){
        let url;try{url=new URL(layer.src);if(url.username||url.password)return;}catch{return;}
        el.title=layer.name||"Widget externo";el.loading="eager";el.tabIndex=-1;
        el.referrerPolicy=isStreamlabsChatUrl(layer.src)?"no-referrer":"strict-origin-when-cross-origin";
        el.allow="autoplay; camera 'none'; microphone 'none'; geolocation 'none'";
        el.setAttribute("allowtransparency","true");
        Object.assign(el.style,{visibility:"hidden",colorScheme:"light",border:"0",pointerEvents:"none"});
        let closed=false;
        const cancel=()=>{closed=true;clearTimeout(timer);};
        const fail=()=>{cancel();el.remove();};
        const timer=setTimeout(fail,12000);
        el.addEventListener("error",fail,{once:true});
        el.addEventListener("load",()=>{
          if(closed)return;
          clearTimeout(timer);
          // Same-origin roots only: never inspect or transform foreign content.
          window.BobLostSceneSources.applyOwnedTransparency(el,url);
          el.style.visibility="visible";
        });
        layoutOutputWidget(el,layer,t,portrait);
        outputWidgetNodes.set(widgetKey,{frame,media:el,cancel});
        el.src=url.href;
      }else return;
      frame.append(el);
      if(layer.type==="camera"&&!hideOutputCamera&&window.BobSourceVideoFilterRenderer){
        const binding=window.BobSourceVideoFilterRenderer.attach(el,layer.videoFilters,{onError:()=>{window.BobNativeSourceFilterError=true;console.warn("Filtro da câmera indisponível na GPU.");}});
        outputCameraBindings.push(()=>binding.dispose());
      }
      outputCanvas.append(frame);
    });
    output.setAttribute("aria-label",scene?.name||"Overlay");
  }

  let studioHttpFallbackBusy=false;
  async function recoverStudioStateViaHttp(force=false){
    if(mode!=="studio"||(!force&&state)||studioHttpFallbackBusy)return false;
    studioHttpFallbackBusy=true;
    try{
      const response=await fetch("/api/state/"+encodeURIComponent(key),{cache:"no-store",headers:{Accept:"application/json"}});
      if(!response.ok)throw new Error("HTTP "+response.status);
      const payload=await response.json();
      const recovered=payload?.state;
      if(!recovered||!Array.isArray(recovered.scenes)||!Array.isArray(recovered.layers))throw new Error("Resposta de estado inválida");
      state=recovered;
      studioStateFromCache=false;
      studioStateIsPlaceholder=false;
      awaitingInitialState=false;
      if(initialStateTimer){clearTimeout(initialStateTimer);initialStateTimer=null;}
      renderStudio();
      const status=document.getElementById("studioStartupStatus");
      if(status)status.textContent="Sala recuperada • painel carregado.";
      return true;
    }catch(error){
      console.error("[STUDIO] recuperação HTTP do estado falhou");
      const status=document.getElementById("studioStartupStatus");
      if(status)status.textContent="Carregando…";
  const startupRetry=document.getElementById("studioStartupRetry");if(startupRetry)startupRetry.style.display="inline-flex";

      return false;
    }finally{studioHttpFallbackBusy=false;}
  }

  async function connect() {
    if(mode==="studio"){
      document.getElementById("connection").textContent=studioStateIsPlaceholder?"Conectando ao servidor e recuperando sua sala…":(studioStateFromCache?"Studio local • sincronizando…":"Conectando…");
      if(!studioStateIsPlaceholder){
        studio.classList.remove("hidden");
        document.getElementById("studioLayout")?.classList.remove("hidden");
        document.getElementById("bootMessage")?.classList.add("hidden");
        try{renderStudio();}catch(error){console.error("[STUDIO] render local inicial falhou");}
      }else{
        const startup=document.getElementById("studioStartupScreen");
        const status=document.getElementById("studioStartupStatus");
        if(startup)startup.classList.remove("hidden");
        if(status)status.textContent="Carregando…";
      }
    }
    if(initialStateTimer){clearTimeout(initialStateTimer);initialStateTimer=null;}
    ws = new WebSocket(wsProtocol + "//" + location.host + "/ws/" + encodeURIComponent(key) + "?type=" + mode);
    ws.binaryType="arraybuffer";
    // Busca o estado HTTP em paralelo com o WebSocket: não espera o timeout de sincronização para liberar a interface.
    if(mode==="studio"&&(studioStateIsPlaceholder||studioStateFromCache))void recoverStudioStateViaHttp(true);
    if(mode==="studio"&&!state){initialStateTimer=setTimeout(()=>{initialStateTimer=null;if(!state){const status=document.getElementById("studioStartupStatus");if(status)status.textContent="Carregando…";const retry=document.getElementById("studioStartupRetry");if(retry)retry.style.display="inline-flex"; }},15000);}
    ws.addEventListener("open", () => { reconnectDelay = 1000; awaitingInitialState = true; if(initialStateTimer)clearTimeout(initialStateTimer); if(mode==="studio"&&!state){initialStateTimer=setTimeout(()=>{initialStateTimer=null;if(!state&&!studioHttpFallbackBusy){void recoverStudioStateViaHttp();const status=document.getElementById("studioStartupStatus");if(status)status.textContent="Carregando…";const retry=document.getElementById("studioStartupRetry");if(retry)retry.style.display="inline-flex";}},12000);} if(mode==="output")ws.send(JSON.stringify({type:"rtc-ready"})); if(mode==="audio")resetAudioRxBuffer(true); if(mode==="studio"&&micAudioContext?.state==="suspended")micAudioContext.resume().catch(()=>{}); const c = document.getElementById("connection"); if (c) c.textContent = pendingSave ? "Reconectado • sincronizando…" : "Conectado"; const audioStatus=document.getElementById("audioOutputStatus"); if(mode==="audio"&&audioStatus)audioStatus.textContent="Conectado ao servidor seguro. Aguardando o áudio do Studio…"; if(mode==="studio"){const startupStatus=document.getElementById("studioStartupStatus");if(startupStatus)startupStatus.textContent="Carregando…";updateMicAudioStatus();} });
    ws.addEventListener("close", () => { if(mode==="studio"){cameraRoomAuthorized=false;if(globalLocalActive||globalCameraClaimSocket||globalCameraClaim)stopGlobalLocalCamera();globalRestoreAttempted=false;refreshGlobalCameraControl();} if(initialStateTimer){clearTimeout(initialStateTimer);initialStateTimer=null;} if(mode==="studio"&&studioStateIsPlaceholder){const status=document.getElementById("studioStartupStatus");if(status)status.textContent="Carregando…";setTimeout(()=>recoverStudioStateViaHttp(true),900);} const c = document.getElementById("connection"); if (c) c.textContent = "Conexão perdida • reconectando em segundo plano…"; clearTimeout(reconnectTimer); reconnectTimer = setTimeout(connect, reconnectDelay); reconnectDelay = Math.min(reconnectDelay * 2, 30000); });
    ws.addEventListener("error", () => { const c = document.getElementById("connection"); if (c) c.textContent = "Instabilidade na conexão…"; const status=document.getElementById("studioStartupStatus");if(mode==="studio"&&status&&studioStateIsPlaceholder)status.textContent="Carregando…"; });
    ws.addEventListener("message", event => {
      if(event.data instanceof ArrayBuffer || (typeof Blob!=="undefined"&&event.data instanceof Blob)){if(mode==="audio")receivePcmAudioFrame(event.data).catch(error=>{const status=document.getElementById("audioOutputStatus");if(status)status.textContent="Falha ao reproduzir o áudio enviado pelo Studio: "+error.message;});return;}
      try { const message = JSON.parse(event.data);
        if(message.type==="rtc"||message.type==="rtc-ready"){handleCameraSignal(message);return;}
        if(message.type==="audio-listeners"&&mode==="studio"){audioListenerCount=Math.max(0,Number(message.count)||0);updateMicAudioStatus();return;}
        if(message.type==="audio-transport"&&mode==="audio"){const status=document.getElementById("audioOutputStatus");if(status)status.textContent="Servidor seguro conectado • aguardando áudio do Studio…";return;}
        if(message.type==="transition"&&mode==="audio"){const cfg=message.config||{};playTransitionOnAudioOutput(message.audioUrl,cfg.volume);return;}
        if(message.type==="transition"&&mode==="output"){receiveOutputTransition(message);return;}
        if(mode==="studio"&&message.type==="camera-publisher-result"){settleCameraClaim(message.requestId,message.ok===true);return;}
        if(mode==="studio"&&message.type==="deck-facecam-result"){finishDeckFacecam(message.requestId,message.ok===true);return;}
        if (message.type === "state") { if(mode==="studio")cameraRoomAuthorized=true; if(mode==="output")outputRevision++; if(initialStateTimer){clearTimeout(initialStateTimer);initialStateTimer=null;} if (pendingSave && mode === "studio"&&!studioStateIsPlaceholder) { if (awaitingInitialState) { awaitingInitialState = false; if(!flushSceneSwitch())send(); } return; } awaitingInitialState = false; state = message.state; studioStateFromCache=false; studioStateIsPlaceholder=false; if(mode==="output"||mode==="audio")preloadOutputAssets(state); if (mode === "output" || mode === "audio") renderOutput(); else renderStudio(); }
        else if (message.type === "chat" && mode === "studio") {
          if(message.event==="message"){
            const box=document.getElementById("chatDeckMessages"),row=document.createElement("div");row.className="chat-message";
            const name=document.createElement("strong");name.textContent=message.message?.user||"usuário";
            if(message.message?.color&&/^#[0-9a-f]{6}$/i.test(message.message.color))name.style.color=message.message.color;
            const body=document.createElement("span");body.textContent=message.message?.text||"";row.append(name,body);box?.appendChild(row);
            while(box&&box.children.length>150)box.firstElementChild.remove();if(box)box.scrollTop=box.scrollHeight;
          }
          else if(message.event==="status"){const label={connecting:"Conectando ao chat…",connected:"Chat Twitch conectado • #"+(message.channel||""),disconnected:"Chat desconectado",error:message.message||"Erro na conexão com a Twitch"};const status=document.getElementById("chatDeckStatus");if(status)status.textContent=label[message.status]||message.message||"Status atualizado";}
        }
        else if (message.type === "saved") { pendingSave = false; const c = document.getElementById("connection"); if (c) c.textContent = "Conectado • alterações salvas"; const saveButton=document.getElementById("saveEditorNow");if(saveButton)saveButton.textContent="Salvo ✓"; }
        else if (message.type === "error") { const c = document.getElementById("connection"); if (c) c.textContent = "Falha ao sincronizar • tentando novamente em segundo plano"; if (mode === "studio" && state&&!studioStateIsPlaceholder) { pendingSave = true; setTimeout(() => { if (ws && ws.readyState === WebSocket.OPEN) send(); }, 1800); } }
      } catch (error) {
        console.error("[STUDIO] Falha ao processar mensagem do servidor");
        if(mode==="studio"&&state){
          document.getElementById("studio")?.classList.remove("hidden");
          document.getElementById("studioLayout")?.classList.remove("hidden");
          document.getElementById("studioStartupScreen")?.classList.add("hidden");
          const boot=document.getElementById("bootMessage");
          if(boot){boot.classList.remove("hidden");boot.innerHTML="<strong>O Studio se conectou, mas encontrou um erro ao montar um painel.</strong> A área principal foi liberada. Atualize a página se algum controle não aparecer.";}
        }
      }
    });
  }
  // Resgate HTTP independente do WebSocket: evita saída preta quando o Browser Source perde um broadcast.
  let outputStatePollBusy=false;
  // A socket update is newer than any in-flight HTTP snapshot.
  let outputRevision=0;
  async function refreshOutputState(){
    if(mode!=="output"||outputStatePollBusy)return;
    const requestedRevision=outputRevision;
    outputStatePollBusy=true;
    try{
      const response=await fetch("/api/state/"+encodeURIComponent(key),{cache:"no-store",headers:{Accept:"application/json"}});
      if(!response.ok)throw new Error("HTTP "+response.status);
      const payload=await response.json();
      const next=payload?.state;
      if(requestedRevision!==outputRevision)return;
      if(payload?.transition)receiveOutputTransition(payload.transition);
      if(!next||!Array.isArray(next.scenes)||!Array.isArray(next.layers))return;
      const currentSignature=state?JSON.stringify(state):"";
      const nextSignature=JSON.stringify(next);
      if(nextSignature!==currentSignature||!lastOutputSignature){
        state=next;
        lastOutputSignature="";
        preloadOutputAssets(state);
        renderOutput();
      }else renderOutput(); // Verify the actual projected layer count without forcing a rebuild.
    }catch(error){console.warn("Falha ao atualizar cenas do output");}
    finally{outputStatePollBusy=false;}
  }
  if(mode==="output"){
    // Browser Sources do Streamlabs podem manter a página em estado "hidden";
    // a sincronização HTTP precisa continuar ativa mesmo sem foco da janela.
    refreshOutputState();
    setInterval(refreshOutputState,1500);
    document.addEventListener("visibilitychange",()=>refreshOutputState());
    window.addEventListener("pageshow",()=>refreshOutputState());
    window.addEventListener("focus",()=>refreshOutputState());
  }
  // A conexão deve iniciar antes de qualquer renderização: um erro visual não pode impedir o WebSocket.
  connect();
  // O Android pode suspender o WebSocket enquanto o PWA fica em segundo plano.
  // Ao voltar, força uma nova tentativa em vez de deixar o overlay preso no estado inicial.
  function recoverStudioConnection(){
    if(mode!=="studio"||(!studioStateIsPlaceholder&&state)||document.visibilityState==="hidden")return;
    if(reconnectTimer){clearTimeout(reconnectTimer);reconnectTimer=null;}
    if(ws&&(ws.readyState===WebSocket.CONNECTING||ws.readyState===WebSocket.OPEN)){
      try{ws.close(4001,"resume startup recovery");}catch{}
      return;
    }
    if(!ws||ws.readyState===WebSocket.CLOSED)connect();
  }
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")recoverStudioConnection();});
  window.addEventListener("pageshow",recoverStudioConnection);

  if(mode==="output"&&state){try{renderOutput();}catch(error){console.error("[OUTPUT] initial render failed");}}

  if (mode === "studio") {
    const chatDeckView=document.getElementById("chatDeckView");
    const studioLayout=document.getElementById("studioLayout");
    // O Deck precisa ser filho direto do Studio: no modo tela cheia o layout principal é ocultado.
    // Mantê-lo dentro de #studioLayout escondia o próprio chat junto com o restante do painel.
    if(chatDeckView && chatDeckView.parentElement!==studio) studio.appendChild(chatDeckView);

    // Organiza os painéis existentes em uma dashboard por áreas, sem recriar os controles.
    const directPanels=Array.from(studioLayout.children).filter(node=>node.classList.contains("panel"));
    const panelContaining=selector=>directPanels.find(panel=>panel.matches(selector)||panel.querySelector(selector));
    const scenePanel=panelContaining("#scenes");
    const deckPanel=panelContaining("#deckButtons");
    const nativeCameraPanel=panelContaining("#nativeCameraPanel");
    const addLayerPanel=panelContaining("#addLayer");
    const libraryPanel=panelContaining("#assetList");
    const previewCardPanel=panelContaining("#previewPanel");
    const layersPanel=panelContaining("#registeredLayersPanel");
    const mappedPanels=[scenePanel,deckPanel,nativeCameraPanel,addLayerPanel,libraryPanel,previewCardPanel,layersPanel];
    if(mappedPanels.some(panel=>!panel)){console.error("Falha ao organizar os painéis do estúdio: um painel esperado não foi encontrado.");}
    const dashboardNav=document.createElement("nav");dashboardNav.className="dashboard-nav";dashboardNav.setAttribute("aria-label","Seções do estúdio");
    const pageRoot=document.createElement("div");pageRoot.id="dashboardPages";
    const makePage=(id,title,description)=>{const page=document.createElement("section");page.className="dashboard-page"+(id==="overview"?"":" hidden");page.id="page-"+id;const heading=document.createElement("div");heading.className="dashboard-heading";heading.innerHTML="<h2>"+title+"</h2><p>"+description+"</p>";page.appendChild(heading);pageRoot.appendChild(page);return page;};
    const clipsModule=window.BobLostStudioClips;
    if(!clipsModule)throw new Error("Módulo CLIPS não foi carregado.");
    const clipsWorkspace=clipsModule.createWorkspace(makePage);
    const modCenterModule=window.BobLostStudioModCenter;
    if(!modCenterModule)throw new Error("Módulo MOD CENTER não foi carregado.");
    const modCenterWorkspace=modCenterModule.createWorkspace(makePage);
    const newVisualUI=document.documentElement.dataset.blVisual==="studio"&&document.documentElement.dataset.studioSkin==="carbon";
    const pages={
      overview:makePage("overview","Visão geral","Acesse cada parte da sua central de transmissão."),
      scenes:makePage("scenes","Cenas e editor","Crie cenas e monte a composição visual da live."),
      overlays:makePage("overlays","Overlays e camadas","Imagens, GIFs, widgets, textos, câmera e biblioteca."),
      audio:makePage("audio","Áudio","Entrada nativa para gravar e transmitir, e envio separado ao Streamlabs."),
      ...(nativeLiveEnabled?{live:makePage("live",newVisualUI?"Transmissão e gravação":"Live Stream","Transmita no Android e controle pelo Deck em outro aparelho.")}:{}),
      links:makePage("links","Conexões","Endereços de saída e integrações particulares desta conta."),
      clips:clipsWorkspace.page,
      modcenter:modCenterWorkspace.page,
      deck:makePage("deck","Deck e chat","Atalhos manuais e chat ao vivo."),
      settings:makePage("settings","Configurações","Estado da conexão e informações de funcionamento."),
      tutorials:makePage("tutorials","Central de Ajuda","Encontre guias de configuração, produção e solução de problemas."),
      about:makePage("about","Sobre o Bob Lost Studio","Conheça a proposta, os módulos integrados e os cuidados de segurança da plataforma."),
      ...(newVisualUI?{library:makePage("library","Biblioteca","Arquivos de mídia reais da sua conta."),
        transitions:makePage("transitions","Transições","Ajuste o stinger, áudio e ponto de corte.")}:{}),

    };
    // A navegação principal já contém os atalhos; não duplicar os mesmos módulos na página inicial.
    // O chat e o Deck permanecem juntos exclusivamente na aba Deck + Chat.
    const deckChatControlPane=chatDeckView.querySelector(".chatdeck-pane");
    const mainChatPane=chatDeckView.querySelectorAll(".chatdeck-pane")[1];
    const studioPreviewCard=document.createElement("section");
    studioPreviewCard.className="studio-preview-card";
    studioPreviewCard.innerHTML='<div id="studioModCenterPreviewHost"></div>';
    const workspaceTopbar=document.createElement("header");workspaceTopbar.className="studio-workspace-topbar";
    workspaceTopbar.innerHTML='<div class="workspace-brand"><span class="workspace-crown">♛</span><span>BOB LOST <b>STUDIO</b></span></div>';
    const studioPreviewPane=document.createElement("section");studioPreviewPane.className="chatdeck-pane studio-preview-pane";studioPreviewPane.appendChild(studioPreviewCard);
    const studioModCenterPreviewHost=studioPreviewCard.querySelector("#studioModCenterPreviewHost");
    const modCenterPreviewHost=pages.modcenter.querySelector('[data-mod-panel="live"]');
    modCenterWorkspace.mountDeckPreview(studioModCenterPreviewHost);
    const studioMixerPane=document.createElement("section");studioMixerPane.id="studioMixerPane";studioMixerPane.className="chatdeck-pane studio-mixer-pane";studioMixerPane.innerHTML="<h2>MIXER DE ÁUDIO</h2>";
    const studioMonitorColumn=document.createElement("div");studioMonitorColumn.id="studioMonitorColumn";studioMonitorColumn.className="studio-monitor-column";studioMonitorColumn.append(studioPreviewPane,studioMixerPane);

    if(deckChatControlPane)deckChatControlPane.querySelector("h2").textContent="STREAM DECK";
    chatDeckView.prepend(workspaceTopbar);chatDeckView.append(studioMonitorColumn);
    // Mantém os comandos do microfone ligados diretamente aos botões após mover o Mixer de lugar.
    const micStartButton=document.getElementById("micStart"),micRefreshButton=document.getElementById("refreshMicDevices"),micMuteButton=document.getElementById("micMute");
    if(micStartButton){micStartButton.onclick=null;}
    if(micRefreshButton){micRefreshButton.onclick=null;}
    if(micMuteButton){micMuteButton.onclick=null;}

    if(mainChatPane){
      mainChatPane.classList.add("studio-main-chat-pane");
      const chatHeading=mainChatPane.querySelector("h2");
      if(chatHeading)chatHeading.textContent="CHAT DO SEU CANAL";
      modCenterWorkspace.mountChat(mainChatPane,{readOnly:true,scope:"deck"});
      modCenterWorkspace.mountChat(modCenterWorkspace.chatHost);
    }
    if(carbonDeck){
      const title=(panel,text)=>{
        const heading=panel.querySelector("h2")||document.createElement("h2");
        heading.textContent=text;
        if(!heading.parentNode)panel.prepend(heading);
        return heading;
      };
      title(deckChatControlPane,"Deck de transmissão");
      title(studioPreviewPane,"Prévia");
      title(studioMixerPane,"Microfone");
      const clipStatus=document.getElementById("chatDeckStatus");
      if(clipStatus){
        clipStatus.textContent="";
        clipStatus.setAttribute("role","status");
        deckChatControlPane.appendChild(clipStatus);
      }
      if(mainChatPane){
        title(mainChatPane,"Chat do canal");
        const modLink=document.createElement("button");
        modLink.type="button";
        modLink.className="secondary carbon-deck-mod-link";
        modLink.textContent="Abrir controles do chat";
        modLink.addEventListener("click",()=>navigateDashboard("modcenter"));
        mainChatPane.appendChild(modLink);
      }
      const viewLabel=document.createElement("span");
      viewLabel.className="carbon-deck-view-label";
      viewLabel.textContent="Deck / Chat";
      workspaceTopbar.appendChild(viewLabel);
      // Match visual order and keyboard traversal without remounting players or audio controls.
      workspaceTopbar.after(studioPreviewPane);
      chatDeckView.appendChild(studioMixerPane);
      studioMonitorColumn.remove();
    }
    const audioSummary=document.createElement("section");
    audioSummary.className="panel studio-audio-summary";
    audioSummary.innerHTML='<div><strong>ÁUDIO • V8 / BM800</strong><p id="studioAudioSummaryStatus">Verificando entrada de áudio…</p></div><button type="button" class="secondary">ABRIR CONFIGURAÇÕES</button>';
    audioSummary.querySelector("button").addEventListener("click",()=>navigateDashboard("audio"));
    pages.overview.appendChild(audioSummary);
    mountGlobalCameraControl(pages.overview);
    const updateAudioSummary=()=>{
      const target=document.getElementById("studioAudioSummaryStatus"),source=document.getElementById("micStatus");
      if(target)target.textContent=source?.textContent||"Entrada de áudio ainda não conectada.";
    };
    const carbonLayout=document.documentElement.dataset.studioSkin==="carbon";
    const openVisualSceneEditor=scene=>{
      const url=new URL("/scene-editor.html",location.origin);
      url.searchParams.set("room",key);
      if(scene)url.searchParams.set("scene",scene);
      location.assign(url.href);
    };
    let homeGallery,sceneGallery,homeGallerySignature="",sceneGallerySignature="";
    let consoleActions=null;
    if(carbonLayout){
      const monitor=document.createElement("section");
      monitor.className="carbon-home-monitor";
      monitor.innerHTML='<div class="carbon-section-title"><h2>Prévia da cena</h2><span>MONITOR</span></div><div id="carbonHomePreview" class="studio-live-preview" aria-label="Prévia silenciosa da composição da cena"></div><div class="carbon-scene-row"><span id="carbonHomeSceneLabel">Aguardando suas cenas…</span><button class="secondary" type="button" data-console-scenes>Editar cena</button></div><div class="carbon-home-actions"></div>';
      const homeStage=monitor.querySelector("#carbonHomePreview");
      if(nativeLiveEnabled&&window.BobLiveMonitor?.attachHome){
        const homeFrame=document.createElement("img");
        homeFrame.hidden=true;homeFrame.alt="Imagem atual da composição do encoder";
        homeFrame.className="home-encoder-frame";
        homeFrame.style.cssText="width:100%;height:auto;max-height:60vh;object-fit:contain;background:#050b0d";
        const returnStatus=document.createElement("p");returnStatus.className="small";returnStatus.setAttribute("role","status");
        const returnButton=document.createElement("button");returnButton.type="button";returnButton.className="secondary";
        homeStage.after(homeFrame,returnStatus,returnButton);
        const prefKey="bls.home.remote-return:"+key;
        let remotePreference=false;try{remotePreference=localStorage.getItem(prefKey)==="1";}catch{}
        homeLiveMonitor=window.BobLiveMonitor.attachHome({stage:homeStage,image:homeFrame,status:returnStatus,remoteButton:returnButton,
          plugin:window.Capacitor?.Plugins?.BobLive,remotePreference,saveRemotePreference:enabled=>{try{localStorage.setItem(prefKey,enabled?"1":"0");}catch{}},
          isVisible:()=>!document.hidden&&!pages.overview.classList.contains("hidden")&&!studioStateIsPlaceholder&&!studioStateFromCache,
          fetchRemote:async(kind,signal)=>{const result=await fetch("/api/live/"+(kind==="recording"?"recording/status":"status")+"?preview=1",{credentials:"same-origin",cache:"no-store",signal});if(!result.ok)throw Error("return_unavailable");return result.json();}
        });
        document.addEventListener("visibilitychange",()=>homeLiveMonitor?.sync());
        window.addEventListener("pagehide",()=>homeLiveMonitor?.stop());
        window.addEventListener("pageshow",()=>homeLiveMonitor?.sync());
      }
      consoleActions=monitor.querySelector(".carbon-home-actions");
      const openDeck=document.createElement("button");
      openDeck.type="button";openDeck.className="secondary";openDeck.textContent="Abrir Deck";
      openDeck.addEventListener("click",()=>document.getElementById("openChatDeck")?.click());
      const openMod=document.createElement("button");
      openMod.type="button";openMod.className="secondary";openMod.textContent="Mod Center";
      openMod.addEventListener("click",()=>navigateDashboard("modcenter"));
      consoleActions.append(openDeck,openMod);
      if(newVisualUI&&!nativeLiveEnabled){
        const unavailable=document.createElement("button");unavailable.type="button";unavailable.className="secondary";
        unavailable.textContent="Transmissão e gravação";unavailable.title="Disponibilidade depende da conta e do Android";
        unavailable.onclick=()=>alert("O módulo nativo não está habilitado nesta sessão. Abra o Studio no Android e verifique sua conta.");
        consoleActions.prepend(unavailable);
      }
      if(document.documentElement.dataset.blVisual==="studio"){
        const createScene=document.createElement("button");createScene.type="button";createScene.id="blHomeNewScene";createScene.className="carbon-primary";
        createScene.textContent="+ Nova cena";
        createScene.addEventListener("click",()=>{navigateDashboard("scenes");document.getElementById("newScene")?.click();});
        const intro=document.createElement("section");intro.className="bl-home-intro";
        const copy=document.createElement("div");copy.innerHTML="<small>Seu estúdio</small><h2>Controle sua produção</h2>";
        intro.append(copy,createScene);pages.overview.prepend(intro);
        const quickHeading=document.createElement("h2");quickHeading.className="bl-section-heading";quickHeading.textContent="Acesso rápido";
        const gallerySection=document.createElement("section");gallerySection.className="bl-scene-gallery";
        const row=document.createElement("div");row.className="bl-gallery-heading";
        const title=document.createElement("h2");title.textContent="Minhas cenas";
        const viewAll=document.createElement("button");viewAll.type="button";viewAll.className="secondary";viewAll.textContent="Ver todas";
        viewAll.onclick=()=>navigateDashboard("scenes");row.append(title,viewAll);
        homeGallery=document.createElement("div");homeGallery.className="bl-scene-grid";gallerySection.append(row,homeGallery);
        pages.overview.prepend(intro,monitor,quickHeading,consoleActions,gallerySection);
        const fullGallery=document.createElement("section");fullGallery.className="bl-scene-gallery";
        const fullTitle=document.createElement("h2");fullTitle.textContent="Editar sem trocar a cena ao vivo";
        sceneGallery=document.createElement("div");sceneGallery.className="bl-scene-grid";fullGallery.append(fullTitle,sceneGallery);
        pages.scenes.querySelector(".dashboard-heading")?.after(fullGallery);
        renderVisualSceneGallery=()=>{
          if(!state?.scenes||studioStateIsPlaceholder)return;
          const onHome=!pages.overview.classList.contains("hidden"),onScenes=!pages.scenes.classList.contains("hidden");
          if(!onHome&&!onScenes)return;
          const target=onHome?homeGallery:sceneGallery;
          const items=state.scenes.slice(0,onHome?4:20).map(s=>[s,studioCore.visibleCompositionLayers(state,s.id).slice(0,12)]);
          const signature=JSON.stringify([state.currentScene,items]);
          if((onHome?homeGallerySignature:sceneGallerySignature)===signature)return;
          if(onHome)homeGallerySignature=signature;else sceneGallerySignature=signature;
          target.replaceChildren();
          if(!items.length){const p=document.createElement("p");p.textContent="Crie sua primeira cena.";target.append(p);return;}
          for(const [scene,layers] of items){
            const button=document.createElement("button");button.type="button";button.className="bl-scene-thumb";
            button.dataset.sceneCard=scene.id;button.setAttribute("aria-label","Editar "+scene.name+" sem trocar a cena ao vivo");
            const active=scene.id===state.currentScene;button.classList.toggle("selected",active);
            const thumb=document.createElement("div");thumb.className="bl-thumb-canvas"+(scene.orientation==="portrait"?" portrait":"");
            const label=document.createElement("strong");label.textContent=scene.name;
            const meta=document.createElement("small");meta.textContent=(active?"Em exibição · ":"")+(scene.orientation==="portrait"?"9:16":"16:9")+" · "+layers.length+" fontes";
            // Thumbnails never start camera, capture, iframe or audio. The main
            // Home monitor remains the real encoder return. Only explicit Cenas
            // navigation loads still-image thumbnails; Home never preloads GIFs.
            for(const [index,layer] of layers.entries()){
              const frame=document.createElement("div");frame.className="bl-thumb-layer";
              const t=window.BobLostSceneOutput.applyFrame(frame,layer,index);
              if(layer.type==="text"){
                const text=document.createElement("span");text.textContent=layer.text||"";text.style.color=layer.color||"#fff";frame.append(text);
              }else if(!onHome&&layer.type==="image"&&validImageSource(layer.src)&&!isAnimatedGifSource(layer.src)){
                const img=document.createElement("img");img.alt="";img.loading="lazy";img.decoding="async";img.referrerPolicy="no-referrer";img.src=layer.src;
                window.BobLostSceneOutput.applyMediaFit(img,layer,t);frame.append(img);
              }else{
                const typeNames={image:"Imagem / GIF",camera:"Câmera",iframe:"Web Source",screen:"Captura de tela",countdown:"Contador"};
                const hint=document.createElement("span");hint.textContent=typeNames[layer.type]||"Fonte";frame.classList.add("placeholder-source");frame.append(hint);
              }
              thumb.append(frame);
            }
            button.append(thumb,label,meta);button.onclick=()=>openVisualSceneEditor(scene.id);target.append(button);
          }
        };
      } else pages.overview.prepend(consoleActions,monitor);

      monitor.querySelector("[data-console-scenes]").addEventListener("click",()=>newVisualUI?openVisualSceneEditor():navigateDashboard("scenes"));
    }
    if(nativeLiveEnabled){
    const homeLive=document.createElement("section");homeLive.className="panel studio-audio-summary";
    const hint=document.createElement("p");hint.textContent=window.Capacitor?.isNativePlatform?.()&&window.Capacitor.getPlatform?.()==="android"?"Prepare uma transmissão nativa ou controle o outro aparelho.":"Acompanhe e controle a transmissão que roda no Android.";
    const open=document.createElement("button");open.type="button";open.id="openNativeLive";open.textContent=newVisualUI?"Transmissão e gravação":"Live Stream";
    open.addEventListener("click",()=>{navigateDashboard("live");document.getElementById("liveCompositionLabel")?.focus();});
    if(consoleActions){
      open.className="carbon-primary";
      consoleActions.prepend(open);
    }else{
      homeLive.append(open,hint);pages.overview.insertBefore(homeLive,audioSummary);
    }
    const preview=document.createElement("section");preview.className="panel";
    const previewLabel=document.createElement("h3");previewLabel.id="liveCompositionLabel";previewLabel.tabIndex=-1;previewLabel.textContent="Prévia da cena";
    const previewHint=document.createElement("p");previewHint.textContent="Prévia silenciosa da composição. Não é o vídeo da transmissão: não captura a tela, câmera ou microfone e não abre widgets.";
    const previewStage=document.createElement("div");previewStage.className="studio-live-preview";previewStage.id="liveCompositionPreview";
    previewStage.style.maxHeight="none";
    preview.append(previewLabel,previewHint,previewStage);pages.live.appendChild(preview);
    const nativePlugin=window.Capacitor?.Plugins?.BobLive;
    if(nativePlugin&&window.BobLiveMonitor){
      const monitor=document.createElement("section");monitor.className="panel";
      const heading=document.createElement("h3");heading.textContent="Retorno da transmissão";
      const note=document.createElement("p");note.className="small";note.textContent="Amostras locais e silenciosas, tiradas do vídeo transmitido por este celular.";
      const monitorStatus=document.createElement("p");monitorStatus.className="small";monitorStatus.setAttribute("role","status");
      const button=document.createElement("button");button.type="button";button.className="secondary";
      const image=document.createElement("img");image.hidden=true;image.alt="Imagem atual da transmissão";
      image.style.cssText="width:100%;max-height:60vh;object-fit:contain;margin:8px 0";
      monitor.append(heading,note,button,monitorStatus,image);
      pages.live.insertBefore(monitor,preview);
      localLiveMonitor=window.BobLiveMonitor.attach({button,image,status:monitorStatus,plugin:nativePlugin,
        isVisible:()=>!document.hidden&&!pages.live.classList.contains("hidden")});
      document.addEventListener("visibilitychange",()=>void localLiveMonitor?.sync());
      window.addEventListener("pagehide",()=>localLiveMonitor?.stop());
    }
    const liveRemoteControls=document.createElement("section");liveRemoteControls.id="liveRemoteControls";pages.live.appendChild(liveRemoteControls);
    const nativeLiveSetup=document.createElement("section");nativeLiveSetup.id="nativeLiveSetup";pages.live.insertBefore(nativeLiveSetup,preview);
    const liveHead=document.createElement("section");liveHead.className="studio-live-page-intro";
    liveHead.innerHTML='<div><span>ESTÚDIO DE TRANSMISSÃO</span><h2>Transmita ou grave</h2><p>Entre ao vivo ou salve seu vídeo na galeria sem transmitir.</p></div><span aria-hidden="true" class="studio-live-page-badge">LIVE</span>';
    if(window.Capacitor?.isNativePlatform?.()&&window.Capacitor.getPlatform?.()==="android"){
      pages.live.insertBefore(liveHead,nativeLiveSetup);
    }
    const deckLiveControls=document.createElement("section");deckLiveControls.id="deckLiveControls";document.getElementById("chatDeckButtons").after(deckLiveControls);
    }
    const navGroups=[
      ["Ao vivo",[["overview","⌂ Início"],...(nativeLiveEnabled?[["live","● Live Stream"]]:[]),["deck","▦ Deck + Chat"],["modcenter","◉ MOD CENTER"]]],
      ["Produção",[["scenes","🎬 Cenas"],["overlays","▧ Overlays"],["audio","🎙 Áudio"],["clips","✂ CLIPS"]]],
      ["Preferências",[["links","🔗 Conexões"],["settings","⚙ Ajustes"],["tutorials","? Central de Ajuda"],["about","ⓘ Sobre"]]],
    ];
    const navItems=navGroups.flatMap(([,items])=>items);

    navItems.forEach(([id,label])=>{const b=document.createElement("button");b.type="button";b.textContent=label;b.dataset.page=id;b.className=id==="overview"?"active":"";b.addEventListener("click",event=>{
      if(id==="modcenter"&&modCenterNav&&document.body.classList.contains("studio-menu-open")){
        event.stopPropagation();
        setModMenuOpen(modCenterNav.hidden);
        return;
      }
      navigateDashboard(id);
    });dashboardNav.appendChild(b);});
    if(carbonLayout){
      const collections=document.createElement("div");
      collections.className="carbon-home-collections";
      for(const [group,items] of navGroups.slice(1)){
        const section=document.createElement("section");
        const title=document.createElement("h2");
        title.textContent=group;
        const itemsGrid=document.createElement("div");
        itemsGrid.className="carbon-home-link-grid";
        for(const [id] of items){
          const button=document.createElement("button");
          button.type="button";
          button.className="secondary";
          button.textContent=pages[id].querySelector("h2")?.textContent || dashboardNav.querySelector('[data-page="'+id+'"]')?.textContent;
          button.addEventListener("click",()=>navigateDashboard(id));
          itemsGrid.appendChild(button);
        }
        section.append(title,itemsGrid);collections.appendChild(section);
      }
      pages.overview.appendChild(collections);
    }
    const aboutContent=document.createElement("div");
    aboutContent.className="studio-about-content";
    aboutContent.innerHTML=`
      <section class="studio-about-card studio-about-intro">
        <span class="studio-about-kicker">BOB LOST SETUP PRO</span>
        <h3>Uma central de produção feita para o celular.</h3>
        <p>O Bob Lost Studio reúne em um só ambiente as ferramentas para preparar, controlar e acompanhar uma transmissão ao vivo, sem depender de várias telas ou painéis separados.</p>
      </section>
      <div class="studio-about-grid">
        <section class="studio-about-card">
          <span class="studio-about-number">01</span><h3>Bob Lost Studio</h3>
          <p>Gerencie cenas, overlays, imagens, GIFs, widgets, câmera, áudio e microfone. A central também reúne conexões Twitch e YouTube, Deck + Chat e Stream Deck com teclas de acesso rápido em estilo LCD, inspiradas nos controles Elgato.</p>
          <p>O Deck + Chat exibe somente os canais próprios da sessão ativa e mantém o chat em modo de leitura. As configurações e os dados da conta são sincronizados com o Supabase. O Studio funciona como site e PWA instalável.</p>
        </section>
        <section class="studio-about-card">
          <span class="studio-about-number">02</span><h3>MOD CENTER integrado</h3>
          <p>As ferramentas de conexão Twitch e YouTube, canais próprios e moderados, pacotes personalizados, prévia, chat, eventos, moderação e configurações ficam reunidas na área MOD CENTER do Studio.</p>
          <p>Os canais moderados e os pacotes do MOD CENTER permanecem separados dos canais próprios usados no Deck + Chat. O objetivo é operar a moderação dentro do mesmo ambiente, sem abrir um painel externo em outra aba.</p>
        </section>
        <section class="studio-about-card">
          <span class="studio-about-number">03</span><h3>Bob Lost Clips API</h3>
          <p>O módulo CLIPS concentra o gerenciamento da integração, a API para chatbots, os comandos de criação de clipes, o histórico e os controles operacionais disponíveis para o serviço.</p>
          <p>A proposta é configurar, acompanhar e controlar os recursos do Bob Lost Clips no próprio Studio, sem alternar para outro aplicativo.</p>
        </section>
        <section class="studio-about-card">
          <span class="studio-about-number">04</span><h3>Segurança e privacidade</h3>
          <p>As informações são organizadas por conta e sessão. Canais próprios, canais moderados e pacotes personalizados têm finalidades e escopos separados. O Supabase é usado para persistência dos dados do Studio.</p>
          <p>Credenciais e tokens de integração devem permanecer protegidos no servidor, sem exposição de segredos no navegador. Conteúdo externo exibido em chats e overlays deve ser tratado como não confiável e validado antes de ser apresentado.</p>
        </section>
      </div>
      <footer class="studio-about-footer">© 2026 Bob Lost Setup Pro — Todos os direitos reservados.</footer>
    `;
    pages.about.appendChild(aboutContent);
    // Help is informational only: no platform calls, permission requests or editor mutations.
    const guides=[
      ["Primeira transmissão","Começar","live RTMP transmissão gravação","Prepare uma cena em Cenas e confirme o destino em Conexões.","Abra Live Stream / Transmissão e gravação no Android, escolha a fonte de vídeo, a entrada de áudio e uma qualidade adequada ao aparelho.","Faça primeiro uma gravação curta fora da live; confira imagem, som e transições no arquivo salvo.","Para transmitir, confira os destinos selecionados e toque em INICIAR LIVE. Se não iniciar, verifique permissões, destino, conexão e a mensagem de erro."],
      ["Login e acesso","Começar","Google Android G7 Plus Android 10 WebView","Entre com a sua conta Google e conclua a autorização.","Se o login no APK não abrir corretamente, use Entrar pelo navegador quando a opção estiver disponível e volte ao Studio após autorizar.","Feche e reabra o app para confirmar a sessão. Se ainda falhar, anote a versão do app e do Android; não compartilhe códigos ou tokens."],
      ["Cenas e composição","Produção","camadas editor de cenas orientação 16:9 9:16","Em Cenas, escolha uma cena para editar; use o Editor de cenas para alterar sua composição sem trocar a cena ao vivo.","Adicione fontes, selecione uma camada e ajuste sua posição, tamanho e ordem; trabalhe na orientação pretendida.","Salve e confira a prévia da cena. Para testar uma alteração de captura de tela, grave alguns segundos fora da live e confira o MP4."],
      ["Imagens, GIFs e Biblioteca","Produção","upload galeria overlays GIF tamanho 500 KB MiB","No Editor de cenas, use Imagem da galeria; ou em Overlays/Biblioteca, envie o GIF e toque em Usar para adicionar à cena.","GIFs podem ser enviados com até 50 MiB por arquivo nos dois caminhos nesta versão. Arquivos pesados ainda exigem mais memória e podem demorar para carregar.","Prefira animações leves em aparelhos fracos (por exemplo, até 5 MiB, 720p e 15–20 FPS). Confirme a animação, transparência e posição antes da live."],
      ["Câmera e captura de tela","Produção","facecam Android nativa jogo G42 tela câmera frontal","Para sobrepor a câmera do mesmo aparelho à captura de tela, use um Android 11 ou superior e confira se a opção nativa aparece.","Ative e ajuste a câmera na cena ou nos controles de câmera disponíveis; autorize a câmera e a captura de tela quando solicitado.","Se não aparecer, confira permissões e se escolheu o aparelho correto. A compatibilidade também depende do hardware; valide com uma gravação offline."],
      ["Filtros de vídeo","Produção","cor contraste saturação matiz LUT chroma câmera captura","No Editor de cenas, selecione a camada de captura de tela e abra os Filtros nas propriedades.","Para a câmera global, abra Filtros da câmera nos controles disponíveis do Studio.","Aplique o ajuste ou preset e compare o resultado com uma gravação curta: os filtros da captura e da câmera são independentes."],
      ["Fontes Web","Produção","Web Source URL iframe widget overlay VDO.Ninja","No Editor de cenas, adicione a fonte web com uma URL confiável do widget, e ajuste o tamanho e a posição da camada.","Confira a prévia e o resultado da gravação. Alguns serviços impedem abertura em iframe ou exigem sessão própria.","Se ficar branco, teste o mesmo endereço no navegador e confira se o fornecedor autoriza incorporação; preservar a fonte não garante compatibilidade com todo site."],
      ["Áudio e mixer","Produção","microfone volume mutar ganho medidor retorno eco","Em Áudio, ou no mixer do Deck + Chat, atualize a lista de entradas e escolha o microfone desejado.","Toque em Ativar mic nos controles disponíveis e observe o medidor enquanto fala. Reduza o ganho se o nível atingir o pico.","Use Mutar para silenciar a entrada. Grave um trecho para verificar se o áudio saiu na composição, não apenas no medidor."],
      ["Mesa ou interface externa","Produção","V8 BM800 USB P2 interface de áudio","Conecte o BM-800 à mesa V8 ou use uma interface compatível com o Android; conecte a saída adequada ao aparelho.","Atualize as entradas de áudio e selecione o dispositivo detectado. A disponibilidade depende da interface, conexão e permissões do Android.","Escute a gravação de teste. Se mudar ou desconectar a entrada, confira a seleção antes de reativar o microfone."],
      ["Stinger e transições","Produção","GIF MP3 transição corte","Em Configurações ou Transições, escolha a transição e defina duração e ponto de corte.","Adicione a imagem/GIF e, se desejar, o áudio em seu campo separado; ajuste o volume e teste a transição.","Repita a troca de cenas em uma gravação curta. Confira no arquivo salvo tanto o corte visual quanto o som."],
      ["Deck + Chat","Acompanhar","prévia chat Twitch YouTube Kick leitura mixer","Abra Deck + Chat e escolha a prévia e os chats das plataformas conectadas.","Use o Stream Deck para controlar a cena e acompanhe as mensagens; este chat é somente leitura.","Para enviar mensagens e moderar, use MOD CENTER. Se uma prévia pedir autenticação, siga as instruções oficiais do player."],
      ["MOD CENTER","Acompanhar","moderação enviar mensagem chat prévia canais eventos","Em Conexões, autorize as plataformas necessárias; depois confira seus canais no MOD CENTER.","Abra Prévia / Chat para acompanhar a live e enviar mensagens onde permitido. Use as opções de moderação disponíveis para a plataforma.","Se aparecer OFFLINE ou ERRO, confira canal, conexão e estado real da transmissão. Não presuma que um erro de API significa que a live terminou."],
      ["Conexões e Clips","Acompanhar","OAuth login Twitch YouTube Kick Streamlabs clip bot","Abra Conexões para vincular as plataformas e revisar seu status. A autorização do Studio não equivale a uma sessão de espectador no player.","Para integrar uma ferramenta externa, use apenas os links e permissões apropriados. Mantenha chaves e links privados em segredo.","Em CLIPS, confira a integração e a conta Twitch; use o link de comando configurado no bot e consulte o histórico."],
      ["Editor de vídeo","Produção","NLE timeline importação mídia exportação","No Android, abra o Editor de vídeo pela opção disponível na interface do Studio.","Importe um arquivo local, selecione um trecho na timeline e confira o corte no monitor.","Antes de exportar um projeto longo, faça uma amostra curta e verifique sincronização, qualidade e espaço livre no aparelho."],
      ["Atualizações e suporte","Resolver","erro bug versão APK atualização espaço","Em Configurações, toque em Verificar atualizações, se disponível. Siga o fluxo indicado para instalar o APK oficial sobre a versão existente.","Se houver uma falha, abra Reportar bugs ou Central de suporte; informe a versão, o aparelho, a aba, o resultado esperado e o comportamento observado.","Não envie senhas, tokens, chaves, URLs privadas ou conteúdo de terceiros nas capturas. Evite desinstalar ou limpar dados sem confirmar a recuperação do projeto."]
    ];
    const help=document.createElement("section");help.className="studio-help";
    const controls=document.createElement("div");controls.className="studio-help-controls";
    const label=document.createElement("label");label.htmlFor="studioHelpSearch";label.textContent="Buscar na Central de Ajuda";
    const search=document.createElement("input");search.id="studioHelpSearch";search.type="search";search.placeholder="Ex.: GIF, áudio, login…";search.autocomplete="off";
    const reset=document.createElement("button");reset.type="button";reset.className="secondary";reset.textContent="Limpar busca";
    const status=document.createElement("p");status.className="studio-help-count";status.setAttribute("role","status");status.setAttribute("aria-live","polite");
    const grid=document.createElement("div");grid.className="studio-help-grid";
    const normalize=value=>String(value).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
    const entries=[];
    for(const [title,category,keywords,...steps] of guides){
      const guide=document.createElement("details");
      const summary=document.createElement("summary");const tag=document.createElement("span");tag.className="studio-help-category";tag.textContent=category;
      const name=document.createElement("span");name.textContent=title;
      summary.append(tag,name);
      const list=document.createElement("ol");
      for(const step of steps){const item=document.createElement("li");item.textContent=step;list.appendChild(item);}
      guide.append(summary,list);grid.appendChild(guide);
      entries.push({guide,haystack:normalize([title,category,keywords,...steps].join(" "))});
    }
    const filterHelp=()=>{
      const terms=normalize(search.value).trim().split(/\s+/).filter(Boolean);
      let count=0;
      for(const {guide,haystack} of entries){const show=terms.every(term=>haystack.includes(term));guide.hidden=!show;if(show)count++;}
      status.textContent=count===0?"Nenhum guia encontrado. Tente outro termo.":count+" "+(count===1?"guia encontrado":"guias encontrados");
      reset.disabled=!search.value;
    };
    search.addEventListener("input",filterHelp);
    reset.addEventListener("click",()=>{search.value="";filterHelp();search.focus();});
    controls.append(label,search,reset);help.append(controls,status,grid);pages.tutorials.appendChild(help);filterHelp();
    const reportBugTab=document.createElement("button");reportBugTab.type="button";reportBugTab.textContent="🐞 Reportar Bugs";reportBugTab.addEventListener("click",()=>location.href=newVisualUI?"/support#report":"/support");dashboardNav.appendChild(reportBugTab);
    if(carbonLayout&&document.documentElement.dataset.blVisual==="studio"){
      for(const [id,label,action] of [
        ["editor","Editor de cenas",()=>openVisualSceneEditor()],
        ["library","Biblioteca",()=>navigateDashboard("library")],
        ["transitions","Transições",()=>navigateDashboard("transitions")],
        ["privacy","Privacidade",()=>location.assign("/privacy")],
        ["support","Central de suporte",()=>location.assign("/support")]
      ]){
        const button=document.createElement("button");button.type="button";button.dataset.blShortcut=id;button.textContent=label;
        button.addEventListener("click",action);dashboardNav.appendChild(button);
      }
    }
    // Navegação global em menu hambúrguer, acessível inclusive no Deck + Chat.
    const menuButton=document.createElement("button");menuButton.type="button";menuButton.id="studioHamburgerButton";menuButton.className="studio-hamburger-button";menuButton.setAttribute("aria-label","Abrir menu do Studio");menuButton.setAttribute("aria-controls","studioMenuDrawer");menuButton.setAttribute("aria-expanded","false");menuButton.title="Menu principal";menuButton.innerHTML='<span></span><span></span><span></span>';
    const menuBackdrop=document.createElement("button");menuBackdrop.type="button";menuBackdrop.className="studio-menu-backdrop";menuBackdrop.setAttribute("aria-label","Fechar menu");
    const menuDrawer=document.createElement("aside");menuDrawer.id="studioMenuDrawer";menuDrawer.className="studio-menu-drawer";menuDrawer.setAttribute("aria-label","Todas as áreas do Studio");menuDrawer.inert=true;
    const menuHeading=document.createElement("div");menuHeading.className="studio-menu-heading";menuHeading.innerHTML='<div class="studio-menu-heading-copy"><strong>BOB LOST STUDIO</strong><span>MENU PRINCIPAL</span></div>';
    const menuClose=document.createElement("button");menuClose.type="button";menuClose.className="studio-menu-close";menuClose.setAttribute("aria-label","Fechar menu do Studio");menuClose.textContent="×";menuHeading.appendChild(menuClose);
    const modCenterNav=modCenterWorkspace.page?.querySelector(".module-sidebar-nav");
    const modButton=dashboardNav.querySelector('[data-page="modcenter"]');
    const liveModPanel=modCenterWorkspace.page.querySelector('[data-mod-panel="live"]');
    const modModule=modCenterWorkspace.page.querySelector(".modcenter-module");
    let syncVisualModTabs=()=>{};
    if(newVisualUI&&liveModPanel&&modModule){
      const tabs=document.createElement("nav");tabs.className="bl-mod-tabs";tabs.setAttribute("aria-label","Seções do MOD CENTER");
      for(const [id,label] of [["live","Prévia / Chat"],["chat","Chat"],["channels","Canais"],["events","Eventos"],["moderation","Moderação"],["settings","Configurações"],["connections","Conexões"],["about","Sobre"]]){
        const button=document.createElement("button");button.type="button";button.className="secondary";button.dataset.blModTab=id;button.textContent=label;
        button.onclick=()=>{
          liveModPanel.classList.remove("bl-chat-only");
          modCenterWorkspace.activateView?.(id==="chat"?"live":id,false);
          liveModPanel.classList.toggle("bl-chat-only",id==="chat");
          syncVisualModTabs();
        };tabs.append(button);
      }
      modModule.querySelector(".module-main-header")?.append(tabs);
      syncVisualModTabs=()=>{
        const active=liveModPanel.classList.contains("bl-chat-only")?"chat":modCenterWorkspace.getActiveView?.()||"live";
        for(const button of tabs.querySelectorAll("[data-bl-mod-tab]"))button.setAttribute("aria-pressed",String(button.dataset.blModTab===active));
      };
      new MutationObserver(()=>{
        if(liveModPanel.hidden)liveModPanel.classList.remove("bl-chat-only");
        syncVisualModTabs();
      }).observe(modModule,{attributes:true,attributeFilter:["data-active-mod-view"]});
      syncVisualModTabs();
    }

    function setModMenuOpen(open){
      if(!modCenterNav)return;
      modCenterNav.hidden=!open;
      modButton.setAttribute("aria-expanded",String(open));
    }
    menuDrawer.append(menuHeading,dashboardNav);
    if(modCenterNav){
      modCenterNav.id="studioModSections";
      modCenterNav.classList.add("studio-menu-modcenter-nav");
      modCenterNav.setAttribute("aria-label","Seções do MOD CENTER");
      modButton.setAttribute("aria-controls",modCenterNav.id);
      modButton.after(modCenterNav);
      setModMenuOpen(false);
    }
    const bottomNavEnabled=carbonLayout&&document.documentElement.dataset.blVisual==="studio";
    let bottomNav=null;
    const quickNavButtons=new Map();
    if(bottomNavEnabled){
      bottomNav=document.createElement("nav");bottomNav.id="studioBottomNav";bottomNav.setAttribute("aria-label","Navegação rápida do Studio");
      const icons={
        overview:'<path d="m3 10 9-7 9 7v10H5V10"/><path d="M10 20v-6h4v6"/>',
        scenes:'<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/>',
        deck:'<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><rect x="13" y="13" width="8" height="8" rx="1.5"/>',
        modcenter:'<path d="M12 3 4 6v6c0 4 3 7 8 9 5-2 8-5 8-9V6l-8-3Z"/><path d="m9 12 2 2 4-4"/>',
        menu:'<circle cx="5" cy="6" r="1"/><circle cx="5" cy="12" r="1"/><circle cx="5" cy="18" r="1"/><path d="M10 6h10M10 12h10M10 18h10"/>'
      };
      const icon=id=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[id]+'</svg>';
      for(const [id,label] of [["overview","Início"],["scenes","Cenas"],["deck","Deck"],["modcenter","MOD"]]){
        const button=document.createElement("button");button.type="button";button.dataset.blNav=id;button.innerHTML=icon(id)+"<span>"+label+"</span>";
        button.setAttribute("aria-current",id==="overview"?"page":"false");
        button.addEventListener("click",()=>{
          closeStudioMenu();
          if(id==="modcenter"){liveModPanel?.classList.remove("bl-chat-only");navigateDashboard("modcenter");modCenterWorkspace.activateView?.("live",false);syncVisualModTabs();}
          else navigateDashboard(id);
          if(id!=="deck"&&id!=="modcenter")window.scrollTo(0,0);
        });
        quickNavButtons.set(id,button);bottomNav.append(button);
      }
      menuButton.classList.remove("studio-hamburger-button");menuButton.dataset.blNav="menu";
      menuButton.innerHTML=icon("menu")+"<span>Menu</span>";
      menuButton.title="Mais áreas do Studio";
      bottomNav.append(menuButton);
      studio.append(menuBackdrop,menuDrawer,bottomNav);
    }else studio.append(menuBackdrop,menuDrawer,menuButton);
    const syncBottomNav=id=>{
      for(const [key,button] of quickNavButtons)button.setAttribute("aria-current",key===id?"page":"false");
      if(bottomNav)menuButton.setAttribute("aria-current",quickNavButtons.has(id)?"false":"page");
    };
    studioLayout.appendChild(pageRoot);
    const closeStudioMenu=()=>{
      const wasOpen=document.body.classList.contains("studio-menu-open");
      setModMenuOpen(false);document.body.classList.remove("studio-menu-open");menuDrawer.inert=true;
      menuButton.setAttribute("aria-expanded","false");
      if(bottomNav)bottomNav.inert=false;
      if(wasOpen)menuButton.focus({preventScroll:true});
    };
    menuButton.addEventListener("click",()=>{
      setModMenuOpen(false);menuDrawer.inert=false;menuDrawer.scrollTop=0;
      document.body.classList.add("studio-menu-open");menuButton.setAttribute("aria-expanded","true");if(bottomNav)bottomNav.inert=true;
      requestAnimationFrame(()=>{if(!menuDrawer.inert)menuClose.focus({preventScroll:true});});
    });
    menuClose.addEventListener("click",closeStudioMenu);
    menuBackdrop.addEventListener("click",closeStudioMenu);
    dashboardNav.addEventListener("click",event=>{const button=event.target.closest("button");if(button)closeStudioMenu();});
    if(modCenterNav)modCenterNav.addEventListener("click",event=>{if(event.target.closest("[data-mod-view]"))closeStudioMenu();},true);
    document.addEventListener("keydown",event=>{if(event.key==="Escape")closeStudioMenu();});
    const linkFields=Array.from(scenePanel.querySelectorAll(".field")).filter(field=>/LINK GERAL|LINK EXCLUSIVO/.test(field.querySelector("label")?.textContent||""));
    linkFields.forEach(field=>pages.links.appendChild(field));
    
     const linkHelp=scenePanel.querySelector("p.small");if(linkHelp)pages.links.appendChild(linkHelp);
     const connectionPanel=document.createElement("section");connectionPanel.className="panel";
     connectionPanel.innerHTML='<div class="row" style="justify-content:space-between;align-items:center"><h2>Conexões</h2><button type="button" class="secondary" id="refreshConnections">↻ Atualizar status</button></div><p class="small">Gerencie aqui as autorizações únicas de Twitch, YouTube e Kick usadas pelo Studio, MOD CENTER e Deck + Chat.</p><div style="display:grid;gap:16px;margin-top:14px"><section class="panel" style="margin:0"><h3>TWITCH</h3><p class="small">Autorize seu canal Twitch para consultar canais, usar chat e ferramentas de moderação. A autorização da API não substitui a sessão de espectador nem o consentimento exigido pelo player oficial da Twitch.</p><div class="row"><button type="button" id="connectNativeTwitch">Autorizar Twitch</button><button type="button" class="secondary" id="disconnectNativeTwitch">Desconectar</button></div><p class="small" id="nativeTwitchStatus" aria-live="polite">Verificando autorização…</p></section><section class="panel" style="margin:0"><h3>YOUTUBE</h3><p class="small">Autorize seu canal YouTube para conectar chat ao vivo, envio de mensagens e ferramentas de moderação.</p><div class="row"><button type="button" id="connectNativeYouTube">Autorizar YouTube</button><button type="button" class="secondary" id="disconnectNativeYouTube">Desconectar</button></div><p class="small" id="nativeYouTubeStatus" aria-live="polite">Verificando autorização…</p></section><section class="panel" style="margin:0"><h3>BOB LOST CLIPS • integração com o Studio</h3><p class="small">A aba CLIPS mantém o gerenciamento completo. Aqui você configura a credencial que permite ao Studio acionar a API pelo Deck e consultar os registros.</p><form id="clipConnectionForm" style="display:grid;gap:9px"><label>URL da API (opcional)<input id="clipApiEndpoint" type="url" maxlength="2048" placeholder="Vazio = Bob Lost Clips padrão"></label><label>Chave pessoal da API (opcional)<input id="clipApiSecret" type="password" maxlength="4096" autocomplete="new-password" placeholder="Cole sua chave do Bob Lost Clips"></label><p class="small">A chave é criptografada no servidor. Se deixar o campo vazio, a chave já salva será mantida.</p><div class="row"><button type="submit" id="saveClipConnection">Salvar URL da API</button><button type="button" class="secondary" id="clearClipConnection">Usar padrão</button></div><p class="small" id="clipConnectionStatus" aria-live="polite"></p></form></section><section class="panel" style="margin:0"><h3>DECK + CHAT • CONTAS CONECTADAS</h3><p class="small">Escolha a prévia e o chat em MOD CENTER → Configurações.</p><div id="deckChatChannelOptions" style="display:grid;gap:8px;margin:10px 0"><p class="small">Carregando canais cadastrados…</p></div><button type="button" id="saveDeckChatChannels">Configurar Deck + Chat</button><p class="small" id="deckChatChannelStatus" aria-live="polite"></p></section><section class="panel" style="margin:0"><h3>LOGIN DO BOB LOST CLIPS</h3><p class="small">A conta Twitch do CLIPS mantém sua autorização própria e independente da autorização Twitch usada pelo Studio.</p><button type="button" class="secondary" id="connectClipsTwitch">Conectar Twitch ao CLIPS</button><p class="small" id="platformLoginStatus" aria-live="polite">Autorização do CLIPS em janela segura.</p></section></div>';
     // The optional broadcast scope belongs to this same account, but is a
     // separate explicit permission. Never request it just for preview/chat.
     if(typeof window.startStudioNativeAuth==="function"){
       const twitchBroadcastButton=document.createElement("button");
       twitchBroadcastButton.type="button";twitchBroadcastButton.id="connectNativeTwitchBroadcast";
       twitchBroadcastButton.className="secondary";twitchBroadcastButton.textContent="Autorizar também transmissão Twitch";
       twitchBroadcastButton.title="Permissão adicional para usar a chave de transmissão da mesma conta Twitch.";
       connectionPanel.querySelector("#connectNativeTwitch").parentNode.append(twitchBroadcastButton);
       twitchBroadcastButton.addEventListener("click",()=>window.startStudioNativeAuth("twitch",{twitchBroadcast:true}));
     }
     const kickConnection=document.createElement("section");
     kickConnection.className="panel";
     kickConnection.style.margin="0";
     kickConnection.hidden=true;
     kickConnection.innerHTML='<h3>KICK</h3><p class="small">Conecte chat, envio, prévia e moderação do seu canal Kick.</p><div class="row"><button id="connectNativeKick" type="button">Autorizar Kick</button><button id="disconnectNativeKick" type="button" class="secondary" hidden>Desconectar</button><button id="repairNativeKick" type="button" class="secondary" hidden>Reparar recepção do chat</button></div><p class="small" id="nativeKickStatus" role="status"></p>';
     connectionPanel.querySelector("#nativeYouTubeStatus").closest("section.panel")?.after(kickConnection);
     if(!kickConnection.parentNode)connectionPanel.append(kickConnection);
     pages.links.appendChild(connectionPanel);
     const connectionRequest=async(url,options={})=>{const response=await fetch(url,{credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json",...(options.headers||{})},...options});const data=await response.json().catch(()=>({}));if(!response.ok){const error=new Error(data.message||data.error||"Falha na conexão");error.status=response.status;throw error;}return data;};
     let savedClipConnection=null;
      const clipStatus=connectionPanel.querySelector("#clipConnectionStatus"),platformLoginStatus=connectionPanel.querySelector("#platformLoginStatus");
      const twitchStatus=connectionPanel.querySelector("#nativeTwitchStatus"),youtubeStatus=connectionPanel.querySelector("#nativeYouTubeStatus");
      const deckChatChannelOptions=connectionPanel.querySelector("#deckChatChannelOptions"),deckChatChannelStatus=connectionPanel.querySelector("#deckChatChannelStatus");
      const saveConnection=async(body)=>connectionRequest("/api/connections",{method:"POST",body:JSON.stringify(body)});
      function renderDeckChatChannelOptions(){
        if(!deckChatChannelOptions)return;
        const channels=modCenterWorkspace.getDeckChannels();
        deckChatChannelOptions.replaceChildren();
        if(!channels.length){const empty=document.createElement("p");empty.className="small";empty.textContent="Conecte sua própria conta Twitch, YouTube ou Kick para exibir exclusivamente o chat do seu canal no Deck + Chat.";deckChatChannelOptions.appendChild(empty);}
        else{channels.forEach(channel=>{const label=document.createElement("div");label.className="small";label.style.cssText="padding:9px 10px;border:1px solid var(--border,#344);border-radius:9px;margin:5px 0";label.textContent=(channel.platform==="kick"?"KICK • ":channel.platform==="twitch"?"TWITCH • ":"YOUTUBE • ")+(channel.display_name||channel.login||"Seu canal");deckChatChannelOptions.appendChild(label);});}
        if(deckChatChannelStatus)deckChatChannelStatus.textContent="Somente canais das suas contas conectadas ficam disponíveis.";
      }
      connectionPanel.querySelector("#saveDeckChatChannels").addEventListener("click",()=>{
        modCenterWorkspace.activateView("settings");
        document.getElementById("deckPreferences")?.scrollIntoView({block:"nearest"});
      });
      const kickStatus=kickConnection.querySelector("#nativeKickStatus");
      const kickConnect=kickConnection.querySelector("#connectNativeKick");
      const kickDisconnect=kickConnection.querySelector("#disconnectNativeKick"),kickRepair=kickConnection.querySelector("#repairNativeKick");
      kickRepair.addEventListener("click",async()=>{
        if(!window.confirm("Recriar a inscrição de mensagens do seu canal Kick?"))return;
        kickRepair.disabled=true;kickStatus.textContent="Reconstruindo recebimento…";
        try{const repair=await connectionRequest("/api/kick/repair-chat",{method:"POST",body:JSON.stringify({rebuild:true})});kickStatus.textContent=repair.subscription==="confirmed"?"Inscrição renovada e confirmada pela Kick. Envie uma mensagem para testar.":repair.subscription==="missing"?"A Kick aceitou a criação, mas não encontrou a inscrição na consulta. Não confirme entrega.":"Não foi possível verificar a inscrição após renovar.";await modCenterWorkspace.load();}
        catch(error){kickStatus.textContent=error.message;}finally{kickRepair.disabled=false;}
      });
      async function refreshKickStatus(){
        const status=await connectionRequest("/api/kick/status").catch(()=>null);
        kickConnection.hidden=status?.configured!==true;
        kickDisconnect.hidden=status?.connected!==true;
        kickRepair.hidden=status?.connected!==true||status?.chatWrite!==true;
        kickStatus.textContent=status?.connected?"Conectado • "+status.channel+(status.chatWrite?" · envio autorizado":" · autorize novamente para enviar"):"Não conectado.";
        if(status?.connected)void connectionRequest("/api/kick/status?check=1").then(check=>{
          if(check?.connected!==true||check.channel!==status.channel)return;
          const message=check.subscription==="missing"?"Inscrição do chat não encontrada. Autorize Kick novamente.":check.subscription==="confirmed"?(check.lastDelivery?"Chat recebeu mensagens neste servidor.":"Chat inscrito · aguardando mensagem da Kick."):"Não foi possível confirmar a inscrição do chat.";
          kickStatus.textContent="Conectado • "+status.channel+" · "+message+(check.chatWrite&&check.modBan&&check.modDelete?"":" Autorize Kick novamente para liberar envio e moderação.");
        }).catch(()=>{});

      }
      kickConnect.addEventListener("click",()=>{
        kickStatus.textContent="Abrindo autorização segura…";
        if(window.startStudioNativeAuth)return window.startStudioNativeAuth("kick");
        window.dispatchEvent(new Event("bls-platform-oauth-start"));
        const popup=window.open("/auth/platform/kick","bobLostStudioKickOAuth","popup,width=520,height=720");
        if(!popup){window.dispatchEvent(new Event("bls-platform-oauth-cancel"));kickStatus.textContent="Permita pop-ups para conectar a Kick.";}
      });
      kickDisconnect.addEventListener("click",async()=>{
        kickDisconnect.disabled=true;
        try {
          await connectionRequest("/api/kick/connection",{method:"DELETE"});
          await refreshKickStatus();await modCenterWorkspace.load();renderDeckChatChannelOptions();
        } catch { kickStatus.textContent="A Kick não confirmou a desconexão. Tente novamente."; }
        finally { kickDisconnect.disabled=false; }
      });
      window.addEventListener("bls-platform-oauth-result",async event=>{
        if(event.detail?.platform!=="kick")return;
        await refreshKickStatus();await modCenterWorkspace.load();renderDeckChatChannelOptions();
        if(event.detail.result!=="connected")kickStatus.textContent=event.detail.reason||"Autorização Kick não concluída.";
      });
      async function refreshNativePlatformStatus(){
        const [data]=await Promise.all([connectionRequest("/api/platform-connections"),refreshKickStatus()]);
        for(const [platform,status] of [["twitch",twitchStatus],["youtube",youtubeStatus]]){const item=(data.connections||[]).find(row=>row.platform===platform);status.textContent=item?.connected?("Conectado • "+(item.accountName||item.accountId)):"Não conectado.";}
      }
      for(const [platform,connectId,disconnectId,status] of [["twitch","connectNativeTwitch","disconnectNativeTwitch",twitchStatus],["youtube","connectNativeYouTube","disconnectNativeYouTube",youtubeStatus]]){
        connectionPanel.querySelector("#"+connectId).addEventListener("click",()=>{status.textContent="Abrindo autorização segura…";if(window.startStudioNativeAuth)return window.startStudioNativeAuth(platform);window.dispatchEvent(new Event("bls-platform-oauth-start"));const popup=window.open("/auth/platform/"+platform,"bobLostStudio"+platform+"OAuth","popup,width=520,height=720");if(!popup){window.dispatchEvent(new Event("bls-platform-oauth-cancel"));status.textContent="O navegador bloqueou a janela de autorização. Permita pop-ups para o Bob Lost Studio e tente novamente.";return;}try{popup.focus();}catch{}});
        connectionPanel.querySelector("#"+disconnectId).addEventListener("click",async event=>{
          const warning=platform==="youtube"?"Desconectar YouTube somente do Studio? Chat, prévia e moderação podem ser interrompidos. A autorização na conta Google não será revogada automaticamente, para proteger o login.":"Desconectar Twitch do Studio e solicitar a revogação do token de acesso, quando aplicável? Isso pode interromper chat, prévia e moderação.";
          if(!confirm(warning))return;
          const button=event.currentTarget;button.disabled=true;status.textContent="Desconectando…";
          try{
            const result=await connectionRequest("/api/platform-connections/"+platform,{method:"DELETE"});
            let refreshFailed=false;
            try{await refreshNativePlatformStatus();await modCenterWorkspace.load();renderDeckChatChannelOptions();}catch{refreshFailed=true;}
            status.textContent=(result.message||"Atualize o status e confira as permissões na plataforma.")+(refreshFailed?" Não foi possível atualizar a tela; atualize manualmente.":"");
          }catch(error){status.textContent="Falha ao desconectar: "+error.message;}finally{button.disabled=false;}
        });
      }
      const authParams=new URLSearchParams(location.search),authPlatform=authParams.get("platformAuth"),authResult=authParams.get("result");
      window.addEventListener("bls-platform-oauth-result",async event=>{
        const result=event.detail;if(!result||!["twitch","youtube"].includes(result.platform))return;
        const target=result.platform==="twitch"?twitchStatus:youtubeStatus;
        try{await refreshNativePlatformStatus();await modCenterWorkspace.load();renderDeckChatChannelOptions();
          if(result.result!=="connected")target.textContent+=(result.reason?" • "+result.reason:" • Autorização não concluída.");
        }catch(error){target.textContent="Não foi possível atualizar o estado da autorização. Atualize o status.";}
      });
      if(authPlatform&&["twitch","youtube","kick"].includes(authPlatform)){
        // The redirect may load a new page. Navigate only after the dashboard,
        // modal controls and the responsive shell are fully initialized.
        queueMicrotask(()=>{
          window.BobLostStudioOpenConnections?.();
          const status=authPlatform==="twitch"?twitchStatus:authPlatform==="youtube"?youtubeStatus:kickStatus;
          if(authResult!=="connected")status.textContent=authResult==="cancelled"?"Autorização cancelada.":"Falha na autorização. Atualize o status.";
          else void refreshNativePlatformStatus().catch(()=>{status.textContent="Autorização concluída. Atualize o status.";});
        });
        authParams.delete("platformAuth");authParams.delete("result");authParams.delete("reason");
        history.replaceState({},document.title,location.pathname+(authParams.toString()?"?"+authParams.toString():"")+location.hash);
      }
      const clipsAuth=authParams.get("clipsAuth");if(clipsAuth){platformLoginStatus.textContent=clipsAuth==="connected"?"Bob Lost Clips conectado diretamente ao Studio.":clipsAuth==="cancelled"?"Autorização do CLIPS cancelada.":"Não foi possível concluir a autorização do CLIPS.";history.replaceState({},document.title,location.pathname+location.hash);}
      window.BobLostStudioConnectClips=()=>{platformLoginStatus.textContent="Abrindo autorização segura do Bob Lost Clips…";if(window.startStudioNativeAuth)return window.startStudioNativeAuth("clips");location.href="/auth/clips";};
      connectionPanel.querySelector("#connectClipsTwitch").addEventListener("click",()=>window.BobLostStudioConnectClips());
      const refreshClipConnectionStatus=async()=>{try{const response=await connectionRequest("/api/clip/status");if(response.configured){const extra=savedClipConnection?.secretConfigured?" • chave individual protegida":" • credencial padrão do servidor";clipStatus.textContent="Bob Lost Clips disponível para o Studio"+extra+".";}else{clipStatus.textContent="A aba CLIPS pode estar autenticada, mas o Studio ainda não tem uma chave de API vinculada. Gere uma chave em CLIPS > APIs e bots e cole-a aqui.";}}catch(error){clipStatus.textContent="Não foi possível verificar a API de clips: "+error.message;}};
     const loadConnections=async()=>{try{const data=await connectionRequest("/api/connections");savedClipConnection=(data.connections||[]).find(item=>item.kind==="clips")||null;
       const label=location.hostname.includes("staging")?"Canais exibidos no Deck + Chat [STAGING]":"Canais exibidos no Deck + Chat";
       const legacy=(data.connections||[]).find(item=>item.kind==="chat"&&item.label===label);
       modCenterWorkspace.setLegacyDeckSelection(legacy?.public_value);
       await refreshNativePlatformStatus();const healthy=await modCenterWorkspace.load();renderDeckChatChannelOptions();if(!healthy)console.warn("Não foi possível atualizar o MOD CENTER. O estado de autorização é independente.");if(savedClipConnection)connectionPanel.querySelector("#clipApiEndpoint").value=savedClipConnection.endpoint||"";await refreshClipConnectionStatus();}catch(error){twitchStatus.textContent="Não foi possível carregar as conexões: "+error.message;youtubeStatus.textContent=error.message;clipStatus.textContent=error.message;}};
      connectionPanel.querySelector("#clipConnectionForm").addEventListener("submit",async event=>{event.preventDefault();const button=connectionPanel.querySelector("#saveClipConnection");let endpoint=connectionPanel.querySelector("#clipApiEndpoint").value.trim();let secret=connectionPanel.querySelector("#clipApiSecret").value.trim();try{if(endpoint){const parsed=new URL(endpoint);const legacyKey=parsed.searchParams.get("key")||"";if(legacyKey){if(!secret)secret=legacyKey;parsed.searchParams.delete("key");endpoint=parsed.toString();}}}catch{}connectionPanel.querySelector("#clipApiEndpoint").value=endpoint;button.disabled=true;clipStatus.textContent="Salvando conexão segura…";try{if(endpoint&&!/^https:\/\//i.test(endpoint))throw new Error("Use uma URL HTTPS válida.");const payload={id:savedClipConnection?.id||"",kind:"clips",label:"API de clips",endpoint,publicValue:"",notes:"Endpoint personalizado de clips."};if(secret)payload.secret=secret;const result=await saveConnection(payload);savedClipConnection={...(savedClipConnection||{}),id:result.id||savedClipConnection?.id,kind:"clips",endpoint,secretConfigured:Boolean(secret)||Boolean(savedClipConnection?.secretConfigured),secretMasked:secret?"••••"+secret.slice(-4):savedClipConnection?.secretMasked||""};connectionPanel.querySelector("#clipApiSecret").value="";clipStatus.textContent=endpoint?"URL salva nesta conta. "+(savedClipConnection.secretConfigured?"Chave protegida no servidor.":"Sem chave individual; confirme se o endpoint não exige chave."):"Bob Lost Clips padrão ativado."; }catch(error){clipStatus.textContent="Falha ao salvar: "+error.message;}finally{button.disabled=false;}});
     connectionPanel.querySelector("#clearClipConnection").addEventListener("click",async()=>{const button=connectionPanel.querySelector("#clearClipConnection");button.disabled=true;try{if(savedClipConnection?.public_value==="studio-oauth"){try{await connectionRequest("/api/clip/management/revoke",{method:"POST",body:"{}"});}catch(error){if(error.status!==401&&error.status!==403)throw error;}}if(savedClipConnection?.id)await connectionRequest("/api/connections/"+encodeURIComponent(savedClipConnection.id),{method:"DELETE"});savedClipConnection=null;connectionPanel.querySelector("#clipApiEndpoint").value="";connectionPanel.querySelector("#clipApiSecret").value="";clipStatus.textContent="Conexão dedicada do Bob Lost Clips revogada e removida do Studio."; }catch(error){clipStatus.textContent=error.message;}finally{button.disabled=false;}});
     connectionPanel.querySelector("#refreshConnections").addEventListener("click",async()=>{const button=connectionPanel.querySelector("#refreshConnections");button.disabled=true;button.textContent="Atualizando…";try{await loadConnections();}finally{button.disabled=false;button.textContent="↻ Atualizar status";}});
     loadConnections();

    pages.scenes.appendChild(scenePanel);pages.scenes.appendChild(deckPanel);pages.scenes.appendChild(previewCardPanel);pages.scenes.appendChild(addLayerPanel);
    pages.overlays.append(nativeCameraPanel,libraryPanel,layersPanel);
    const libraryAnchor=document.createComment("Biblioteca original");
    if(newVisualUI&&libraryPanel)libraryPanel.before(libraryAnchor);
    const audioControl=document.querySelector("#chatDeckView .audio-control");
    if(audioControl){audioControl.removeAttribute("hidden");audioControl.style.setProperty("visibility","visible","important");studioMixerPane.appendChild(audioControl);const startButton=audioControl.querySelector("#micStart"),refreshButton=document.querySelector("#refreshMicDevices"),muteButton=audioControl.querySelector("#micMute"),stopButton=audioControl.querySelector("#micStop");[startButton,refreshButton,muteButton,stopButton].forEach(button=>{if(button)button.onclick=null;});if(startButton)startButton.addEventListener("click",async()=>{if(micStream?.active){stopStudioMicrophone("Microfone desativado pelo controle do mixer.");return;}startButton.disabled=true;try{await startStudioMicrophone();}finally{if(!micStream?.active)startButton.disabled=false;}});
    if(refreshButton)refreshButton.addEventListener("click",()=>refreshMicrophoneDevices(true));
    if(muteButton)muteButton.addEventListener("click",toggleStudioMute);
    if(stopButton)stopButton.addEventListener("click",()=>stopStudioMicrophone("Microfone desconectado."));
    const settings=document.getElementById("micSettings");
    const device=document.getElementById("micDevice");
    const note=document.getElementById("micDeviceNote");
    const micStatus=document.getElementById("micStatus");
    const syncNote=()=>{note.textContent=micStatus.textContent;};
    new MutationObserver(syncNote).observe(micStatus,{childList:true});
    syncNote();
    for(const id of ["micCompressor","micLimiter"]){
      const control=document.getElementById(id);
      const saved=readMicPref(id);
      if(saved!==null)control.checked=saved==="true";
      const apply=()=>{
        if(id==="micCompressor"){compressVoice=control.checked;voiceGain=1;}
        else{limitPeaks=control.checked;peakGain=1;}
      };
      apply();
      control.addEventListener("change",()=>{
        apply();
        safeStorageSet(micPref(id),String(control.checked));
      });
    }
    for(const id of ["micExternal","micNoiseSuppression","micEchoCancellation"]){
      const control=document.getElementById(id);
      const stored=readMicPref(id);
      if(stored!==null)control.checked=stored==="true";
      control.addEventListener("change",()=>{
        safeStorageSet(micPref(id),String(control.checked));
        if(micStream||micOpening)stopStudioMicrophone("Configuração alterada. Ative o microfone novamente.");
        if(id==="micExternal"){
          device.value="";
          micNeedsSelection=true;
          restoreMicGain();
          slider.value=String(Math.round(micInputGain*100));
          slider.oninput();
          micStatus.textContent="Atualize e escolha a entrada antes de ativar.";
        }
      });
    }
    restoreMicGain();
    const gain=document.createElement("div");gain.className="audio-device";gain.innerHTML='<label for="micGain" style="font-size:10px;color:#91a2bb">GANHO <span id="micGainValue"></span></label><input id="micGain" type="range" min="50" max="400" step="5" value="100" style="padding:0;height:20px"><p class="small">O medidor mostra o nível antes do compressor e do limitador. Se atingir o vermelho, reduza o ganho.</p>';audioControl.appendChild(gain);const slider=gain.querySelector("#micGain");slider.value=String(Math.round(micInputGain*100));gain.querySelector("#micGainValue").textContent=slider.value+"%";slider.oninput=()=>{micInputGain=Number(slider.value)/100;safeStorageSet(micPref(gainPref()),String(micInputGain));document.getElementById("micGainValue").textContent=slider.value+"%";const deck=document.getElementById("deckMicGain");if(deck)deck.value=slider.value;const deckValue=document.getElementById("deckMicGainValue");if(deckValue)deckValue.textContent=slider.value+"%";};
    const settingsButton=document.createElement("button");
    settingsButton.type="button";
    settingsButton.textContent="ENTRADA";
    settingsButton.id="micSettingsButton";
    settingsButton.style.cssText="width:auto;min-height:24px;height:24px;font-size:10px;padding:0 5px";
    settingsButton.onclick=()=>settings.showModal();
    gain.appendChild(settingsButton);
    micCutButton=document.createElement("button");
    micCutButton.type="button";
    micCutButton.id="micLowCut";
    micCutButton.onclick=()=>setMicCut(!micCutEnabled);
    renderMicCut();
    audioControl.appendChild(micCutButton);
    }
    const deckPane=document.querySelector("#chatDeckView .chatdeck-pane");
    const transitionSettings=document.getElementById("transitionSettings");
    if(transitionSettings)pages.settings.appendChild(transitionSettings);
    const transitionAnchor=document.createComment("Transições originais");
    if(newVisualUI&&transitionSettings)transitionSettings.before(transitionAnchor);
    function placeVisualPanels(id){
      if(!newVisualUI)return;
      for(const [route,node,anchor] of [["library",libraryPanel,libraryAnchor],["transitions",transitionSettings,transitionAnchor]]){
        if(!node||!anchor.parentNode)continue;
        if(id===route)pages[route].appendChild(node);
        else if(node.parentNode===pages[route])anchor.after(node);
      }
    }
    if(newVisualUI){
      for(const [parent,route,label] of [["overlays","library","Abrir biblioteca"],["settings","transitions","Abrir transições"]]){
        const shortcut=document.createElement("button");shortcut.type="button";shortcut.className="secondary bl-inline";
        shortcut.textContent=label;shortcut.onclick=()=>navigateDashboard(route);pages[parent].querySelector(".dashboard-heading").after(shortcut);
      }
    }
    const audioWorkspace=document.createElement("section");
    audioWorkspace.className="panel audio-workspace";
    pages.audio.appendChild(audioWorkspace);
    const nativeAudioHost=document.createElement("div");
    audioWorkspace.append(nativeAudioHost);
    const browserRelay=document.createElement("details");
    const browserRelayTitle=document.createElement("summary");
    browserRelayTitle.textContent="Envio ao Streamlabs • modo navegador";
    browserRelay.append(browserRelayTitle);
    let separateBrowserRelay=false;
    window.mountStudioAudioInputs?.(nativeAudioHost).then(supported=>{
      if(!supported)return;
      separateBrowserRelay=true;
      audioWorkspace.append(browserRelay);
      Promise.resolve(window.Capacitor?.Plugins?.BobLive?.getCapabilities?.()).then(caps=>{
        if(caps?.externalMicOnly!==true)return;
        browserRelay.hidden=true;
        const micStart=document.getElementById("micStart");
        if(micStart){micStart.disabled=true;micStart.hidden=true;}
      }).catch(()=>{});
      if(document.getElementById("micInputs").parentNode===audioWorkspace)placeMixer("audio");
    });
    const deckGrid=document.getElementById("chatDeckButtons");
    const deckMicKeys=carbonDeck?null:document.createElement("div");
    if(deckMicKeys){deckMicKeys.id="deckMicKeys";deckGrid.after(deckMicKeys);}
    const micActions=audioControl.querySelector(".audio-actions");
    const inputKey=document.getElementById("micSettingsButton");
    const gainGroup=document.getElementById("micGain").parentElement;
    const recordSlot=carbonDeck&&nativeLiveEnabled;
    if(recordSlot)inputKey.remove();
    if(carbonDeck){
      const localKeys=[[micMuteButton,"mute"],[micStartButton,"mic"],[inputKey,"input"]];
      for(const [key,icon] of localKeys){key.classList.add("chatdeck-key");key.dataset.sceneIcon=icon;}
      micMuteButton.title="Mutar ou desmutar o microfone deste aparelho";
      micStartButton.setAttribute("aria-pressed","false");
      micMuteButton.setAttribute("aria-pressed","false");
    }
    function placeMixer(id){
      if(id==="deck"){
        if(carbonDeck){
          deckGrid.append(micMuteButton,micStartButton);
          if(recordSlot){
            const rec=document.getElementById("deckLiveRecord");
            if(rec)deckGrid.append(rec);
          }else deckGrid.append(inputKey);
          micActions.hidden=true;
        }else{
          deckMicKeys.append(micMuteButton);
          workspaceTopbar.append(inputKey);
        }
      }
      else if(carbonDeck){
        micActions.prepend(micStartButton,micMuteButton);
        micActions.hidden=false;
        if(!recordSlot)gainGroup.append(inputKey);
      }
      else if(deckMicKeys.childElementCount){
        micStartButton.after(micMuteButton);
        if(!recordSlot)gainGroup.append(inputKey);
      }
      const inputs=document.getElementById("micInputs");
      const dialog=document.getElementById("micSettings");
      if(id==="audio"){
        if(dialog.open)dialog.close();
        (separateBrowserRelay?browserRelay:audioWorkspace).append(inputs,audioControl);
      }else if(inputs.parentNode===audioWorkspace||inputs.parentNode===browserRelay){
        dialog.prepend(inputs);
        studioMixerPane.appendChild(audioControl);
      }
    }
    const audioStatusNode=document.getElementById("micStatus");if(audioStatusNode)new MutationObserver(updateAudioSummary).observe(audioStatusNode,{childList:true,subtree:true,characterData:true});updateAudioSummary();
    // A conexão do chat permanece no painel Deck + Chat, acima do iframe, para configurar e reconectar sem sair da tela.
    // chatDeckView permanece como filho direto de #studio para permitir isolamento total em tela cheia.
    const linkIntro=document.createElement("p");linkIntro.className="small";linkIntro.textContent="Use o link geral como fonte visual no Streamlabs e o link exclusivo de áudio como uma fonte separada. O áudio não está embutido na saída visual.";pages.links.appendChild(linkIntro);
    // O chat é integrado diretamente pelo MOD CENTER; não há URL externa de chat nas Conexões.
    const settingsPanel=document.createElement("section");settingsPanel.className="panel";settingsPanel.innerHTML='<h2>Estado do estúdio</h2><p class="small">A conexão e a sincronização aparecem no indicador do cabeçalho. As cenas, camadas e configurações desta sala são sincronizadas com o servidor.</p><div class="field"><label>ESTADO DA CONEXÃO</label><div id="dashboardConnection" class="url">Aguardando conexão…</div></div><div class="field"><label>API BOB LOST CLIPS</label><div id="clipApiStatus" class="url">Verificando integração…</div><p class="small">A URL configurada em Conexões será usada ao criar um clipe; sem URL, o Bob Lost Clips padrão será utilizado.</p></div><div class="field"><label>IDENTIFICADOR DA SALA</label><div class="url" id="dashboardRoomKey"></div></div>';pages.settings.appendChild(settingsPanel);
    fetch("/api/clip/status",{cache:"no-store",credentials:"same-origin"}).then(response=>response.json()).then(data=>{const target=document.getElementById("clipApiStatus");if(target)target.textContent=data.configured?(data.source==="custom"?"Configurada • URL personalizada":"Configurada • Bob Lost Clips padrão"):"Pendente • verifique a configuração do serviço padrão";}).catch(()=>{const target=document.getElementById("clipApiStatus");if(target)target.textContent="Não foi possível verificar a integração.";});
    document.getElementById("dashboardRoomKey").textContent=key;
    const connectionObserver=new MutationObserver(()=>{const value=document.getElementById("connection")?.textContent||"Aguardando conexão…";const target=document.getElementById("dashboardConnection");if(target)target.textContent=value;const workspace=document.getElementById("workspaceConnection");if(workspace)workspace.textContent=value;});connectionObserver.observe(document.getElementById("connection"),{childList:true,subtree:true,characterData:true});
    function navigateDashboard(id){if(!pages[id])return;window.BLSInterface?.enter(id);if(id!=="modcenter"){liveModPanel?.classList.remove("bl-chat-only");syncVisualModTabs();}syncBottomNav(id);placeVisualPanels(id);placeMixer(id);menuDrawer.classList.toggle("studio-menu-modcenter-active",id==="modcenter");if(id!=="modcenter"&&modCenterNav)modCenterNav.querySelectorAll("[data-mod-view]").forEach(button=>{button.classList.remove("active");button.setAttribute("aria-current","false");});else if(id==="modcenter"&&modCenterWorkspace.activateView)modCenterWorkspace.activateView(modCenterWorkspace.getActiveView?.()||"live",false);const wasDeck=chatDeckView.classList.contains("active");if(id==="deck"&&!wasDeck)history.pushState({bobLostDeckGuard:true},"",location.href);if(id!=="deck"&&wasDeck){deckBackPressedAt=0;history.replaceState({bobLostStudioGuard:true},"",location.href);}Object.entries(pages).forEach(([key,page])=>page.classList.toggle("hidden",key!==id));dashboardNav.querySelectorAll("button[data-page],button[data-bl-shortcut]").forEach(button=>button.classList.toggle("active",(button.dataset.page||button.dataset.blShortcut)===id));chatDeckView.classList.toggle("active",id==="deck");modCenterWorkspace.setDeckVisible(id==="deck");document.body.classList.toggle("deck-chat-fullscreen",id==="deck");document.getElementById("openChatDeck").textContent=id==="deck"?"VOLTAR AO STUDIO":"CHAT / DECK";if(id==="deck"){renderChatDeck();}else if(id==="modcenter"){modCenterWorkspace.mountPreview(modCenterPreviewHost);}if(id==="audio")refreshMicrophoneDevices();if(id==="overlays"||id==="library")loadVisibleAssetLibrary();if(id==="clips")clipsWorkspace.loadHistory();if(carbonLayout)updateHomeCompositionPreview();renderVisualSceneGallery();if(!studioStateIsPlaceholder)window.BLSInterface?.scenes(state);if(nativeLiveEnabled){updateNativeLivePreview();window.dispatchEvent(new Event("bls-live-panel-changed"));}}
    window.BobLostStudioOpenConnections=function(options={}){
      closeStudioMenu();navigateDashboard("links");
      if(options.twitchBroadcast===true){
        const button=document.getElementById("connectNativeTwitchBroadcast");
        button?.scrollIntoView?.({block:"center"});button?.focus?.({preventScroll:true});
      }else window.scrollTo(0,0);
    };
    // Android/PWA: um único toque em Voltar sai do Deck + Chat e retorna ao Studio.
    let deckBackPressedAt=0;
    window.addEventListener("popstate",()=>{
      if(document.body.classList.contains("studio-menu-open")){closeStudioMenu();history.pushState({bobLostStudioGuard:true},"",location.href);return;}
      if(!document.body.classList.contains("deck-chat-fullscreen"))return;
      deckBackPressedAt=0;
      navigateDashboard("overview");
      history.pushState({bobLostStudioGuard:true},"",location.href);
      navigator.vibrate?.(25);
    });
    // Chat do Deck é fornecido exclusivamente pelo MOD CENTER; nenhuma URL ou camada externa é criada aqui.
    document.getElementById("micDevice").onchange=event=>{
      micNeedsSelection=!event.target.value;
      if(micStream||micOpening)stopStudioMicrophone("Entrada alterada. Ative o microfone novamente.");
    };
    navigator.mediaDevices?.addEventListener?.("devicechange",()=>refreshMicrophoneDevices(false));
    document.getElementById("openChatDeck").onclick=()=>navigateDashboard(chatDeckView.classList.contains("active")?"overview":"deck");
    document.getElementById("uploadAsset").onclick = uploadAsset;
    document.getElementById("refreshAssets").onclick = refreshAssets;
    const previewPanel=document.getElementById("previewPanel");
    const exitEditorView=()=>{previewPanel.classList.remove("editor-workspace-active");document.body.style.overflow="";document.getElementById("focusEditor").textContent="⛶ Visualizar";};
    document.getElementById("focusEditor").onclick=()=>{location.href="/scene-editor.html?room="+encodeURIComponent(key);};
    
    function cloneEditorState(){return JSON.parse(JSON.stringify(state));}
    function openSceneEditor(){if(!state?.currentScene)return alert("Crie ou selecione uma cena.");const scene=state.scenes.find(x=>x.id===state.currentScene);if(scene&&!Array.isArray(scene.defaultLayers)){scene.defaultLayers=state.layers.filter(x=>x.sceneId===scene.id).map(x=>({...x}));send();}if(!editorEntrySnapshot)editorEntrySnapshot=cloneEditorState();previewPanel.classList.add("editor-workspace-active");document.body.style.overflow="hidden";document.getElementById("focusEditor").textContent="✕ Sair";renderStudio();}
    function cancelSceneEditor(){if(editorEntrySnapshot){state=JSON.parse(JSON.stringify(editorEntrySnapshot));send();editorEntrySnapshot=null;selectedLayerId=null;}exitEditorView();document.getElementById("layersDrawer").classList.add("hidden");editorPreviewClean=false;previewPanel.classList.remove("preview-clean");renderStudio();}
    function resetSceneLayout(){const scene=state?.scenes?.find(x=>x.id===state.currentScene);if(!scene)return;if(!Array.isArray(scene.defaultLayers))scene.defaultLayers=state.layers.filter(x=>x.sceneId===scene.id).map(x=>({...x}));const base=scene.defaultLayers.map(x=>({...x}));state.layers=state.layers.filter(x=>x.sceneId!==scene.id).concat(base);selectedLayerId=null;renderStudio();send();}
    function renderEditorLayerList(){
      const host=document.getElementById("editorLayerList");
      if(!host||!state)return;
      host.innerHTML="";
      const list=state.layers.filter(x=>x.sceneId===state.currentScene).reverse();
      if(!list.length){host.textContent="Esta cena ainda não tem camadas.";return;}
      list.forEach(layer=>{
        const row=document.createElement("div");
        row.className="editor-layer-row"+(selectedLayerId===layer.id?" active":"");
        const pick=document.createElement("button");
        pick.className="layer-select";
        pick.textContent=(layer.name||(layer.type==="text"?layer.text:layer.type==="iframe"?"Widget externo":layer.type==="countdown"?"Cronômetro":layer.type==="camera"?"Câmera":"Imagem / GIF")).slice(0,44)||"Camada";
        pick.onclick=()=>{selectedLayerId=layer.id;document.getElementById("layersDrawer").classList.add("hidden");renderEditorStage();};
        const vis=document.createElement("button");
        vis.className="secondary";
        vis.textContent=layer.visible===false?"Mostrar":"Ocultar";
        vis.onclick=()=>{layer.visible=layer.visible===false;send();renderStudio();renderEditorLayerList();};
        const up=document.createElement("button");
        up.className="secondary";
        up.textContent="↑ Frente";
        up.title="Colocar esta camada acima da próxima";
        up.disabled=!!layer.locked;
        up.onclick=()=>{
          const a=state.layers.map((x,i)=>({x,i})).filter(v=>v.x.sceneId===layer.sceneId),p=a.findIndex(v=>v.x.id===layer.id);
          if(p<a.length-1){const i=a[p].i,j=a[p+1].i;[state.layers[i],state.layers[j]]=[state.layers[j],state.layers[i]];send();renderStudio();renderEditorLayerList();}
        };
        const down=document.createElement("button");
        down.className="secondary";
        down.textContent="↓ Fundo";
        down.title="Colocar esta camada abaixo da anterior";
        down.disabled=!!layer.locked;
        down.onclick=()=>{
          const a=state.layers.map((x,i)=>({x,i})).filter(v=>v.x.sceneId===layer.sceneId),p=a.findIndex(v=>v.x.id===layer.id);
          if(p>0){const i=a[p].i,j=a[p-1].i;[state.layers[i],state.layers[j]]=[state.layers[j],state.layers[i]];send();renderStudio();renderEditorLayerList();}
        };
        const lock=document.createElement("button");
        lock.className="secondary";
        lock.textContent=layer.locked?"🔒":"🔓";
        lock.title=layer.locked?"Desbloquear camada":"Bloquear camada";
        lock.setAttribute("aria-label",lock.title);
        lock.onclick=()=>{layer.locked=!layer.locked;send();renderStudio();renderEditorLayerList();};
        const del=document.createElement("button");
        del.className="danger";
        del.textContent="Excluir";
        del.disabled=!!layer.locked;
        del.onclick=()=>{if(deleteSceneLayer(layer.id))renderEditorLayerList();};
        row.append(pick,vis,up,down,lock,del);
        host.append(row);
      });
    }

    document.getElementById("closeEditor").onclick=()=>{if(previewPanel.classList.contains("editor-workspace-active")){cancelSceneEditor();}else{const roomKey=encodeURIComponent(key||"boblost-demo");location.href="/scene-editor.html?room="+roomKey;}};
    document.getElementById("editorScenePicker").onchange=event=>{if(state.scenes.some(scene=>scene.id===event.target.value)){state.currentScene=event.target.value;selectedLayerId=null;send();renderStudio();}};
    document.getElementById("saveEditorNow").onclick=()=>{send();document.getElementById("saveEditorNow").textContent="Salvando…";editorEntrySnapshot=cloneEditorState();};
    document.getElementById("deleteSelectedLayer").onclick=()=>deleteSceneLayer(selectedLayerId);
    document.getElementById("openAddTools").onclick=()=>document.getElementById("layerDrawer").classList.remove("hidden");
    const closeLayerDrawer=()=>document.getElementById("layerDrawer").classList.add("hidden");
    document.getElementById("closeLayerDrawer").onclick=closeLayerDrawer;
    document.getElementById("dismissLayerDrawer").onclick=closeLayerDrawer;
    document.querySelectorAll("[data-layer-action]").forEach(button=>button.addEventListener("click",async()=>{
      const action=button.dataset.layerAction;closeLayerDrawer();
      if(action==="asset"){document.getElementById("assetFile").click();return;}
      if(action==="camera"){
        await addNativeCameraLayer();return;
      }
      const prompts={image:"Cole o link HTTPS da imagem ou GIF:",iframe:"Cole o link HTTPS do widget externo (ex.: Streamlabs Chat Box):",text:"Digite o texto que deseja colocar na cena:"};
      const value=prompt(prompts[action]||"Informe o conteúdo da camada:");
      if(value===null||!value.trim())return;
      createLayerDirect(action,value.trim());
    }));
    document.getElementById("toggleOrientation").onclick=()=>{const scene=state.scenes.find(x=>x.id===state.currentScene);if(!scene)return;scene.orientation=scene.orientation==="portrait"?"landscape":"portrait";renderStudio();send();};
    document.getElementById("resetEditor").onclick=resetSceneLayout;
    document.getElementById("previewEditor").onclick=()=>{editorPreviewClean=!editorPreviewClean;document.getElementById("editorStage").classList.toggle("clean",editorPreviewClean);previewPanel.classList.toggle("preview-clean",editorPreviewClean);document.getElementById("previewEditor").textContent=editorPreviewClean?"Editar":"Visualizar";};
    document.getElementById("resizeMode").onclick=()=>{editorAspectLocked=!editorAspectLocked;document.getElementById("resizeMode").textContent=editorAspectLocked?"Proporção: fixa":"Proporção: livre";};
    document.getElementById("cancelEditor").onclick=cancelSceneEditor;
    document.getElementById("closeLayersDrawer").onclick=()=>document.getElementById("layersDrawer").classList.add("hidden");document.getElementById("dismissLayersDrawer").onclick=()=>document.getElementById("layersDrawer").classList.add("hidden");
    document.getElementById("openLayers").onclick=()=>{renderEditorLayerList();document.getElementById("layersDrawer").classList.remove("hidden");};
    document.addEventListener("keydown",event=>{if(event.key==="Escape"){if(document.body.classList.contains("deck-chat-fullscreen")){navigateDashboard("overview");return;}exitEditorView();closeLayerDrawer();}});

    refreshMicrophoneDevices();
    // The dashboard calls this when navigating to Overlays. Also check the
    // opening page, in case initial navigation has already made it visible.
    function loadVisibleAssetLibrary(){
      if((!pages.overlays.classList.contains("hidden")||(pages.library&&!pages.library.classList.contains("hidden")))&&!assetLibraryLoaded&&!assetLibraryLoading)void refreshAssets();
    }
    loadVisibleAssetLibrary();
    window.BLSInterface?.mount({pages,makePage,modCenterWorkspace,navigateDashboard,closeStudioMenu,libraryPanel,transitionSettings,refreshLibrary:()=>{if(!assetLibraryLoaded&&!assetLibraryLoading)void refreshAssets()},key,getState:()=>studioStateIsPlaceholder?null:state,updateHomeCompositionPreview,validImageSource,isAnimatedGifSource});
    document.getElementById("addCurrentToDeck").onclick=()=>{
      if(!state.currentScene)return alert("Crie uma cena antes de adicioná-la ao Deck.");
      if(!state.deck)state.deck=[];
      if(state.deck.includes(state.currentScene))return alert("Esta cena já está no Deck.");
      if(state.deck.length>=20)return alert("O Deck atingiu o limite de 20 cenas.");
      state.deck.push(state.currentScene);send();renderStudio();
    };
    document.getElementById("newScene").onclick = () => { const name = prompt("Nome da nova cena:"); if (!name || !name.trim()) return; if (state.scenes.length >= 20) return alert("O limite é de 20 cenas."); const id = "scene-" + (crypto.randomUUID ? crypto.randomUUID().replace(/-/g,"").slice(0,32) : Date.now().toString(36) + Math.random().toString(36).slice(2,10)); state.scenes.push({id,name:name.trim().slice(0,40)}); state.currentScene = id; send(); renderStudio(); };
    document.getElementById("duplicateScene").onclick = () => { const source = state.scenes.find(s => s.id === state.currentScene); if (!source) return; if (state.scenes.length >= 20) return alert("O limite é de 20 cenas."); const id = "scene-" + (crypto.randomUUID ? crypto.randomUUID().replace(/-/g,"").slice(0,32) : Date.now().toString(36) + Math.random().toString(36).slice(2,10)); state.scenes.push({id,name:(source.name + " cópia").slice(0,40)}); const copies = state.layers.filter(layer => layer.sceneId === source.id).map(layer => ({...layer,id:(crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()),sceneId:id})); if (state.layers.length + copies.length > 80) { state.scenes.pop(); return alert("Não há espaço para duplicar todas as camadas desta cena. Exclua elementos antes."); } state.layers.push(...copies); state.currentScene = id; selectedLayerId = null; send(); renderStudio(); };
    document.getElementById("renameScene").onclick = () => { const scene = state.scenes.find(s => s.id === state.currentScene); if (!scene) return; const name = prompt("Novo nome da cena:",scene.name); if (!name || !name.trim()) return; scene.name = name.trim().slice(0,40); send(); renderStudio(); };
    document.getElementById("deleteScene").onclick = () => { const scene = state.scenes.find(s => s.id === state.currentScene); if (!scene || !confirm("Excluir a cena " + scene.name + " e seus elementos?")) return; state.scenes = state.scenes.filter(s => s.id !== scene.id); state.layers = state.layers.filter(l => l.sceneId !== scene.id); state.deck = (state.deck||[]).filter(id => id !== scene.id); state.currentScene = state.scenes[0]?.id || null; selectedLayerId = null; send(); renderStudio(); };
    document.getElementById("copyUrl").onclick = async () => { try { await navigator.clipboard.writeText(outputUrl); document.getElementById("copyUrl").textContent = "URL copiada!"; } catch { prompt("Copie a URL:", outputUrl); } };
    document.getElementById("copyAudioUrl").onclick = async () => { try { await navigator.clipboard.writeText(audioUrl); document.getElementById("copyAudioUrl").textContent = "URL copiada!"; } catch { prompt("Copie a URL de áudio:", audioUrl); } };
    const layerValueInput=document.getElementById("layerValue");
    const layerTypeSelect=document.getElementById("layerType");
    const isMidfielderAlert=value=>{try{const u=new URL(value);return u.protocol==="https:"&&u.hostname==="midfielder.tv.br"&&u.pathname.startsWith("/alertbox/");}catch{return false;}};
    const isStreamlabsChatWidget=value=>{try{const u=new URL(String(value||"").trim());return u.protocol==="https:"&&(u.hostname==="streamlabs.com"||u.hostname.endsWith(".streamlabs.com"))&&/^\/widgets\/chat-box\/(?:v1\/)?[^/]+\/?$/i.test(u.pathname);}catch{return false;}};
    const isExternalWidget=value=>isMidfielderAlert(value)||isStreamlabsChatWidget(value);
    // URLs reconhecidas como widgets são automaticamente tratadas como iframe, nunca como imagem.
    const detectWidgetUrl=()=>{const value=layerValueInput.value.trim();if(isExternalWidget(value)){layerTypeSelect.value="iframe";layerValueInput.placeholder=isStreamlabsChatWidget(value)?"Chat Box Streamlabs detectado • widget incorporado":"Widget MidFielder detectado • página incorporada";if(+document.getElementById("layerW").value===30&&+document.getElementById("layerH").value===20){document.getElementById("layerW").value=100;document.getElementById("layerH").value=100;}}};
    layerValueInput.addEventListener("input",detectWidgetUrl);layerValueInput.addEventListener("change",detectWidgetUrl);layerValueInput.addEventListener("paste",()=>setTimeout(detectWidgetUrl,0));
    document.getElementById("addLayer").onclick = () => {
      if(!state.currentScene||!state.scenes.some(scene=>scene.id===state.currentScene))return alert("Crie uma cena antes de adicionar camadas.");
      const value = document.getElementById("layerValue").value.trim();
      const type = isExternalWidget(value)?"iframe":document.getElementById("layerType").value;
      if(type!=="countdown"&&!value)return alert("Informe um link ou texto.");
      if(type!=="text"&&type!=="countdown"&&!validHttps(value))return alert("Por segurança, use links HTTPS.");
      if (!selectedLayerId && state.layers.length >= 80) return alert("O limite é de 80 elementos. Exclua algum antes de adicionar outro.");
      const number = id => { const value = Number(document.getElementById(id).value); return Number.isFinite(value) ? value : 50; };
      const requestedScene=document.getElementById("layerScene").value;
      const targetSceneId=state.scenes.some(scene=>scene.id===requestedScene)?requestedScene:state.currentScene;
      if(!state.scenes.some(scene=>scene.id===targetSceneId))return alert("Selecione ou crie uma cena antes de adicionar elementos.");
      const layerData = { type, sceneId: targetSceneId, src: type === "text"||type==="countdown" ? "" : value, text: type === "text" ? value : "", durationMinutes:type==="countdown"?Math.max(1,Math.min(1440,Number(value)||5)):undefined,timerStatus:type==="countdown"?"idle":undefined,remainingSeconds:type==="countdown"?Math.max(1,Math.min(1440,Number(value)||5))*60:undefined,endsAt:null,finishedAt:null,x: Math.max(0,Math.min(100,number("layerX"))), y: Math.max(0,Math.min(100,number("layerY"))), width: Math.max(5,Math.min(100,number("layerW"))), height: Math.max(5,Math.min(200,number("layerH"))),fontSize:type==="countdown"?Math.max(12,Math.min(300,Number(document.getElementById("countdownFontSize").value)||110)):undefined };
      if (selectedLayerId) { const existing = state.layers.find(x => x.id === selectedLayerId); if (existing) Object.assign(existing,layerData); selectedLayerId = null; document.getElementById("addLayer").textContent = "Adicionar elemento"; }
      else state.layers.push({id:(crypto.randomUUID ? crypto.randomUUID() : String(Date.now())),...layerData});
      document.getElementById("layerValue").value = ""; send(); renderStudio();
    };
    document.getElementById("addNativeCountdown").onclick=()=>{if(!state.currentScene||!state.scenes.some(scene=>String(scene.id)===String(state.currentScene)))return alert("Crie ou selecione uma cena antes de adicionar o cronômetro.");if(state.layers.length>=80)return alert("O limite é de 80 elementos. Exclua algum antes de adicionar outro.");const duration=Math.max(1,Math.min(1440,Math.floor(Number(document.getElementById("nativeCountdownMinutes")?.value)||5)));const targetSceneId=document.getElementById("layerScene").value;const sceneId=state.scenes.some(scene=>String(scene.id)===String(targetSceneId))?targetSceneId:state.currentScene;const layer={id:(crypto.randomUUID?crypto.randomUUID():String(Date.now())),type:"countdown",sceneId,src:"",text:"",durationMinutes:duration,timerStatus:"idle",remainingSeconds:duration*60,endsAt:null,finishedAt:null,color:"#ffffff",x:50,y:50,width:35,height:18};state.layers.push(layer);selectedLayerId=layer.id;send();renderStudio();const editor=document.getElementById("previewPanel");if(editor&&!editor.classList.contains("hidden"))renderEditorStage();};
    document.getElementById("layerType").onchange = event => { document.getElementById("layerValue").placeholder = event.target.value === "text" ? "Digite o texto" : event.target.value==="countdown" ? "Duração em minutos (ex.: 5)" : "Cole um link HTTPS"; };
    // Se já existe uma cópia local, exibe o painel imediatamente enquanto o servidor sincroniza.
    if(state&&studioStateFromCache)renderStudio();
  }
})().catch(error=>{
  console.error("[STUDIO STARTUP]");
  const startupScreen=document.getElementById("studioStartupScreen");
  const status=document.getElementById("studioStartupStatus");
  const retry=document.getElementById("studioStartupRetry");
  if (startupScreen && status && retry) {
    startupScreen.classList.remove("hidden");
    status.textContent="Não foi possível carregar agora.";
    retry.style.display="inline-flex";
  }
});
