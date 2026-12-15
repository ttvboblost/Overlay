export async function runOAuth(start:()=>Promise<{authorizationUrl:string}>,complete:(code:string)=>Promise<unknown>,platform:string){
 const popup=window.open('','mod-center-oauth','width=600,height=720');if(!popup)throw new Error('Permita pop-ups para autorizar a conexão.');
 let remove=()=>{};
 try{
  const {authorizationUrl}=await start();
  const code=await new Promise<string>((resolve,reject)=>{
   const timeout=window.setTimeout(()=>{cleanup();popup.close();reject(new Error('O tempo para autorizar a conexão expirou.'));},300000);
   let poll:number|undefined;
   function cleanup(){window.removeEventListener('message',onMessage);window.clearTimeout(timeout);if(poll!==undefined)window.clearInterval(poll);}
   function onMessage(event:MessageEvent){if(event.origin!==window.location.origin||event.source!==popup||event.data?.connectorId!==platform)return;if(event.data?.type!=='modOAuthComplete'&&event.data?.type!=='modOAuthFailed')return;cleanup();if(event.data.type==='modOAuthComplete'&&typeof event.data.code==='string')resolve(event.data.code);else reject(new Error('A autorização não foi concluída.'));}
   window.addEventListener('message',onMessage);poll=window.setInterval(()=>{if(popup.closed){cleanup();reject(new Error('A janela foi fechada antes da autorização.'));}},500);remove=cleanup;popup.location.href=authorizationUrl;
  });await complete(code);
 }catch(error){popup.close();throw error;}finally{remove();}
}
