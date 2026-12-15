(()=>{"use strict";
const expectedOrigin="https://bob-lost-studio.onrender.com";
const params=new URLSearchParams(location.search);
const origin=params.get("origin")||"",nonce=params.get("nonce")||"";
const $=id=>document.getElementById(id);
const status=$("status"),account=$("account"),connect=$("connect"),authorize=$("authorize"),reject=$("reject"),fallback=$("fallback"),keyField=$("key");
let authenticated=false,connected=false;
function say(message){status.textContent=message;}
async function api(path,options={}){
 const response=await fetch(path,{credentials:"same-origin",cache:"no-store",...options,headers:{"Accept":"application/json",...(options.body?{"Content-Type":"application/json"}:{}),...(options.headers||{})}});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(data.message||data.error||"Não foi possível concluir a operação.");
 return data;
}
function validRequest(){return origin===expectedOrigin&&/^[A-Za-z0-9_-]{20,80}$/.test(nonce);}
async function inspectSession(){
 if(!validRequest()){say("Solicitação inválida. Abra a autorização pelo botão Conectar CLIPS no Studio.");connect.disabled=true;authorize.disabled=true;return;}
 if(params.get("error")==="denied"){say("A autorização da Twitch foi cancelada. Nenhuma conexão foi criada.");connect.classList.remove("hidden");return;}
 try{
  const me=await api("/api/me");
  authenticated=true;
  const login=me.user?.twitch_login||"Twitch conectada";
  account.textContent="Conta autenticada: @"+login;
  try{const state=await api("/api/auth/status");connected=Boolean(state.connected);}catch{connected=false;}
  if(connected){authorize.classList.remove("hidden");connect.classList.add("hidden");say("Sua conta está pronta. Autorize o acesso do Studio para continuar.");}
  else{connect.classList.remove("hidden");say("Sua sessão está ativa, mas a Twitch precisa ser conectada ou reconectada.");}
 }catch{
  account.textContent="Você precisa entrar na sua conta Bob Lost Clips.";
  connect.classList.remove("hidden");say("Entre com Twitch para autorizar o Studio. Depois você retornará automaticamente a esta tela.");
 }
}
connect.addEventListener("click",()=>{
 if(!validRequest())return;
 const query=new URLSearchParams({studio_origin:origin,nonce});
 location.href="/auth/twitch?"+query.toString();
});
async function sendCredential(raw){
 if(window.opener){
  const acknowledged=await new Promise(resolve=>{
   const timer=setTimeout(()=>{window.removeEventListener("message",onAck);resolve(false);},5000);
   function onAck(event){
    if(event.origin!==expectedOrigin||event.source!==window.opener||event.data?.type!=="BOB_LOST_CLIPS_INTEGRATION_ACK"||event.data?.nonce!==nonce)return;
    clearTimeout(timer);window.removeEventListener("message",onAck);resolve(true);
   }
   window.addEventListener("message",onAck);
   window.opener.postMessage({type:"BOB_LOST_CLIPS_INTEGRATION",nonce,key:raw},expectedOrigin);
  });
  if(acknowledged){say("Bob Lost Studio conectado. Esta janela será fechada.");setTimeout(()=>window.close(),350);return;}
 }
 keyField.value=raw;fallback.classList.remove("hidden");say("Copie a chave de uso único e cole no Studio para concluir.");
}
authorize.addEventListener("click",async()=>{
 if(!authenticated||!connected||!validRequest())return;
 authorize.disabled=true;say("Criando uma credencial exclusiva para o Studio…");
 try{
  const result=await api("/api/studio/authorize",{method:"POST",body:"{}"});
  if(typeof result.key!=="string"||!/^blc_[a-f0-9]{64}$/.test(result.key))throw new Error("O servidor retornou uma credencial inválida.");
  await sendCredential(result.key);
 }catch(error){say(error.message||"Não foi possível autorizar o Studio.");authorize.disabled=false;}
});
reject.addEventListener("click",()=>{
 try{window.opener?.postMessage({type:"BOB_LOST_CLIPS_INTEGRATION_REJECTED",nonce},expectedOrigin);}catch{}
 window.close();
});
$("copy").addEventListener("click",async()=>{
 try{await navigator.clipboard.writeText(keyField.value);say("Chave copiada. Volte ao Studio para concluir.");}
 catch{keyField.focus();keyField.select();say("Selecione e copie a chave acima.");}
});
inspectSession();
})();