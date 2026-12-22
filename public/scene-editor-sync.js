(function(root,factory){
 "use strict";
 const api=factory(root);
 if(typeof module==="object"&&module.exports)module.exports=api;
 else root.BobLostSceneSync=api;
})(typeof globalThis!=="undefined"?globalThis:this,(root)=>{
 "use strict";
 /** @typedef {{id:string,name:string,orientation:"portrait"|"landscape",[key:string]:unknown}} Scene */
 /** @typedef {{id:string,sceneId:string,type:string,[key:string]:unknown}} Layer */
 /** @typedef {{currentScene:string|null,scenes:Scene[],layers:Layer[],[key:string]:unknown}} StudioState */
 /** @typedef {{state:string,message:string,sceneId?:string,canRetry?:boolean,conflict?:boolean}} SaveStatus */
 /** @typedef {{sceneId:string,scene:Scene,layers:Layer[],baseVersion:string}} Draft */
 const DRAFT_DEBOUNCE_MS=420;
 const ACK_TIMEOUT_MS=45000;
 const MIN_SEND_INTERVAL_MS=140;
 const MAX_SEND_BYTES=5*1024*1024-16384;
 const copy=value=>JSON.parse(JSON.stringify(value));
 const isSnapshot=value=>value&&Array.isArray(value.scenes)&&Array.isArray(value.layers);
 const getVersion=(versions,sceneId)=>Object.prototype.hasOwnProperty.call(versions,sceneId)&&typeof versions[sceneId]==="string"?versions[sceneId]:"";
 const errors={
  invalid_scene_edit:"O rascunho não é válido. Revise os campos e tente de novo.",
  invalid_scene_layer:"Uma das fontes não é válida. Revise o rascunho antes de reenviar.",
  scene_missing:"Esta cena não está mais na nuvem. Seu rascunho não foi enviado.",
  scene_conflict:"Esta cena mudou em outro dispositivo. A versão da nuvem foi restaurada; o rascunho está disponível para revisão.",
  scene_layer_limit:"O Studio atingiu o limite de 80 camadas. O rascunho foi preservado.",
  scene_payload_limit:"A cena é muito grande para salvar. Reduza os arquivos da galeria.",
  scene_save_failed:"Não foi possível salvar na nuvem. A versão anterior foi restaurada.",
 };
 /** Merge an editor draft only into its scene and keep unrelated/cloud app state current. */
 function overlay(state,draft){
  const {sceneId,scene,layers}=draft;
  if(!state.scenes.some(value=>value.id===sceneId))return state;
  const outside=state.layers.filter(layer=>layer.sceneId!==sceneId);
  const first=state.layers.findIndex(layer=>layer.sceneId===sceneId);
  return {...state,scenes:state.scenes.map(value=>value.id===sceneId?{...value,name:scene.name,orientation:scene.orientation}:value),
   layers:first<0?[...outside,...layers]:[...outside.slice(0,first),...layers,...outside.slice(first)]};
 }

 /**
  * @param {{room:string,onState?:(state:StudioState)=>void,onStatus?:(status:SaveStatus)=>void,
  *  WebSocket?:typeof WebSocket, location?:Location, debounceMs?:number, ackTimeoutMs?:number}} options
  */
 function create({room,onState=()=>{},onStatus=()=>{},WebSocket:Socket=root.WebSocket,location=root.location,
                  debounceMs=DRAFT_DEBOUNCE_MS,ackTimeoutMs=ACK_TIMEOUT_MS}){
  if(typeof room!=="string"||!/^[a-zA-Z0-9_-]{4,80}$/.test(room))throw Error("Sala inválida.");
  const scheme=location.protocol==="https:"?"wss:":"ws:";
  const url=scheme+"//"+location.host+"/ws/"+encodeURIComponent(room)+"?type=studio&editor=scene";
  let socket=null,serverState=null,versions=Object.create(null),ready=false,stopped=true;
  let debounce=0,reconnect=0,reconnectDelay=950,lastSendAt=0,counter=0,inflight=null;
  let lastStatus={state:"connecting",message:"Conectando…"};
  /** @type {Map<string,Draft>} */
  const pending=new Map();
  /** @type {Map<string,{draft:Draft,error:string}>} */
  const blocked=new Map();
  const ownRevisions=new Map();
  function latestOwnVersion(id,revision){
   const aliases=ownRevisions.get(id);
   if(!aliases)return revision;
   for(let index=0;index<aliases.size;index++){
    const next=aliases.get(revision);
    if(!next||next===revision)break;
    revision=next;
   }
   return revision;
  }
  function rememberRevision(id,previous,next){
   if(!next||next===previous)return;
   if(!ownRevisions.has(id))ownRevisions.set(id,new Map());
   const aliases=ownRevisions.get(id);
   aliases.set(previous,next);
   while(aliases.size>8)aliases.delete(aliases.keys().next().value);
  }

  function status(state,message,sceneId,extra){
   lastStatus={state,message,...(sceneId?{sceneId}:{}),...extra};
   onStatus({...lastStatus});
  }
  function emit(){
   if(!serverState)return;
   let state=serverState;
   for(const draft of pending.values())state=overlay(state,draft);
   // Consumers may mutate their editing view; never give them the authoritative baseline.
   onState(copy(state));
  }
  function accept(data){
   if(!isSnapshot(data.state))return false;
   const received=data.sceneVersions&&typeof data.sceneVersions==="object"?data.sceneVersions:Object.create(null);
   // A changed unsolicited snapshot is not a receipt for this editor. Old
   // aliases cannot vouch for revisions revisited by a different device.
   if(data.type==="state"){
    for(const id of ownRevisions.keys()){
     if(getVersion(versions,id)!==getVersion(received,id))ownRevisions.delete(id);
    }
   }
   serverState=data.state;
   versions=received;
   return true;
  }
  function schedule(wait=debounceMs){
   clearTimeout(debounce);
   if(stopped||!ready||inflight||!pending.size)return;
   debounce=setTimeout(trySend,Math.max(wait,MIN_SEND_INTERVAL_MS-(Date.now()-lastSendAt),0));
  }
  function park(sceneId,error){
   const draft=pending.get(sceneId);
   if(!draft)return;
   pending.delete(sceneId);
   blocked.set(sceneId,{draft,error});
   emit();
   const conflict=error==="scene_conflict";
   status(conflict?"conflict":"failed",errors[error]||"Sem confirmação de salvamento. O rascunho foi preservado nesta tela.",
    sceneId,{canRetry:error!=="scene_missing",conflict});
  }
  function clearFlight(){
   const flight=inflight;
   inflight=null;
   if(flight)clearTimeout(flight.timer);
   return flight;
  }
  function makeId(){
   if(typeof root.crypto?.randomUUID==="function")return root.crypto.randomUUID();
   return Date.now().toString(36)+"-"+(++counter).toString(36);
  }
  function trySend(){
   clearTimeout(debounce);
   if(stopped||!ready||inflight||!pending.size||socket?.readyState!==1)return false;
   if(Date.now()-lastSendAt<MIN_SEND_INTERVAL_MS){schedule(0);return true;}
   const draft=pending.values().next().value;
   // Do not turn retries into a blind overwrite, even if already connected to a fresh snapshot.
   const currentVersion=getVersion(versions,draft.sceneId);
   if(!currentVersion){park(draft.sceneId,"scene_missing");schedule();return false;}
   if(currentVersion!==draft.baseVersion){park(draft.sceneId,"scene_conflict");schedule();return false;}
   const requestId=makeId();
   const body=JSON.stringify({type:"scene-edit",requestId,...draft});
   if(new TextEncoder().encode(body).length>MAX_SEND_BYTES){park(draft.sceneId,"scene_payload_limit");schedule();return false;}
   const activeSocket=socket;
   lastSendAt=Date.now();
   inflight={requestId,draft,timer:setTimeout(()=>{
    if(inflight?.requestId!==requestId)return;
    clearFlight();ready=false;
    park(draft.sceneId,"scene_ack_timeout");
    activeSocket.close();
   },ackTimeoutMs)};
   status("saving","Salvando…",draft.sceneId);
   try{activeSocket.send(body);return true;}
   catch{clearFlight();ready=false;park(draft.sceneId,"scene_send_failed");activeSocket.close();return false;}
  }
  function handle(data){
   if(!data||typeof data!=="object")return;
   if(data.type==="state"&&accept(data)){
    const first=!ready;
    ready=true;
    emit();
    if(first&&!inflight){
     if(pending.size){status("dirty","Alterações aguardando salvamento.");schedule();}
     else if(!blocked.size)status("ready","Conectado");
    }
    return;
   }
   if(data.type!=="scene-edit-result"||!inflight||data.requestId!==inflight.requestId)return;
   const {draft}=clearFlight();
   if(!accept(data)){
    park(draft.sceneId,"scene_ack_invalid");schedule();return;
   }
   if(data.ok===true){
    rememberRevision(draft.sceneId,draft.baseVersion,getVersion(versions,draft.sceneId));
    if(pending.get(draft.sceneId)===draft)pending.delete(draft.sceneId);
    else if(pending.has(draft.sceneId)){
     // New input arrived while this save was in flight. Continue against the receipt's exact revision.
     const next=pending.get(draft.sceneId);
     pending.set(draft.sceneId,{...next,baseVersion:getVersion(versions,draft.sceneId)});
    }
    blocked.delete(draft.sceneId);
    emit();
    status(pending.size?"dirty":"saved",pending.size?"Alterações aguardando salvamento.":"Salvo na nuvem",draft.sceneId);
   }else if(data.error==="scene_rate_limited"){
    emit();schedule(500);return;
   }else park(draft.sceneId,data.error||"scene_save_failed");
   schedule();
  }
  function connect(){
   if(stopped)return;
   let candidate;
   try{candidate=new Socket(url);}
   catch{status("offline","Sem conexão. Reconectando…");scheduleReconnect();return;}
   socket=candidate;
   ready=false;
   candidate.onopen=()=>{
    if(stopped||socket!==candidate)return;
    reconnectDelay=950;
    if(!blocked.size)status("connecting","Sincronizando…");
   };
   candidate.onmessage=event=>{
    if(stopped||socket!==candidate)return;
    let data;try{data=JSON.parse(event.data);}catch{return;}
    handle(data);
   };
   candidate.onclose=()=>{
    if(stopped||socket!==candidate)return;
    ready=false;
    socket=null;
    const flight=clearFlight();
    if(flight)park(flight.draft.sceneId,"scene_save_unconfirmed");
    else if(!blocked.size)status("offline",pending.size?"Sem conexão. O rascunho será enviado ao reconectar.":"Sem conexão. Reconectando…");
    scheduleReconnect();
   };
   candidate.onerror=()=>{
    if(!stopped&&socket===candidate&&!inflight&&!blocked.size)status("offline","Sem conexão. Reconectando…");
   };
  }
  function scheduleReconnect(){
   clearTimeout(reconnect);
   if(stopped)return;
   reconnect=setTimeout(connect,reconnectDelay);
   reconnectDelay=Math.min(10000,reconnectDelay*2);
  }
  function getRecoverable(sceneId){
   const item=sceneId?blocked.get(sceneId):blocked.values().next().value;
   return item?copy(item):null;
  }
  return {
   start(){if(!stopped)return;stopped=false;status("connecting","Conectando…");connect();},
   change(sceneId,scene,layers,{expectedVersion}={}){
    if(stopped||!serverState?.scenes.some(item=>item.id===sceneId)||scene?.id!==sceneId||!Array.isArray(layers))return false;
    const currentVersion=getVersion(versions,sceneId);
    const gestureVersion=expectedVersion&&expectedVersion!==currentVersion?latestOwnVersion(sceneId,expectedVersion):currentVersion;
    const baseVersion=pending.get(sceneId)?.baseVersion||gestureVersion;
    if(!baseVersion){status("failed","O servidor ainda não permite salvar neste editor.",sceneId);return false;}
    pending.set(sceneId,{sceneId,scene:copy(scene),layers:copy(layers),baseVersion});
    blocked.delete(sceneId);
    emit();
    status(ready?"dirty":"offline",ready?"Alterações aguardando salvamento.":"Rascunho salvo nesta tela. Aguardando conexão.",sceneId);
    schedule();
    return true;
   },
   flush(){
    if(!pending.size||inflight)return !!inflight;
    if(!ready){status("offline","Sem conexão. O rascunho continua nesta tela.");return false;}
    return trySend();
   },
   recoverable:getRecoverable,
   retry(sceneId,{acceptConflict=false}={}){
    const item=sceneId?blocked.get(sceneId):blocked.values().next().value;
    if(!item||pending.has(item.draft.sceneId)||!ready)return false;
    const id=item.draft.sceneId,baseVersion=getVersion(versions,id);
    if(!baseVersion)return false;
    const conflicted=item.draft.baseVersion!==baseVersion;
    if(conflicted&&!acceptConflict){status("conflict",errors.scene_conflict,id,{canRetry:true,conflict:true});return false;}
    pending.set(id,{...item.draft,baseVersion});
    blocked.delete(id);
    emit();status("dirty","Rascunho restaurado. Salvando…",id);schedule(0);return true;
   },
   discard(sceneId){
    const id=sceneId||blocked.keys().next().value;
    if(!id||!blocked.delete(id))return false;
    emit();status(ready?"ready":"offline",ready?"Conectado":"Sem conexão");return true;
   },
   hasPending(){return !!inflight||pending.size>0||blocked.size>0;},
   status(){return {...lastStatus};},
   version(sceneId){return pending.get(sceneId)?.baseVersion||getVersion(versions,sceneId);},
   destroy(){
    stopped=true;ready=false;
    clearTimeout(debounce);clearTimeout(reconnect);clearFlight();
    const previous=socket;socket=null;
    previous?.close();
   }
  };
 }
 return {create};
});
