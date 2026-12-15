import { z } from 'zod';
const tokenSchema=z.object({access_token:z.string(),refresh_token:z.string().optional(),expires_at:z.number()});
export type YouTubeToken=z.infer<typeof tokenSchema>;
async function key(purpose:string,algorithm:'AES-GCM'|'HMAC'){
 const secret=process.env['YOUTUBE_VAULT_SECRET'];if(!secret)throw new Error('Armazenamento seguro do YouTube não configurado.');
 const raw=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(`${purpose}:${secret}`));
 return crypto.subtle.importKey('raw',raw,algorithm==='HMAC'?{name:'HMAC',hash:'SHA-256'}:{name:'AES-GCM'},false,algorithm==='HMAC'?['sign','verify']:['encrypt','decrypt']);
}
function encode(bytes:Uint8Array){return btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
function decode(value:string){return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));}
export async function makeState(){const nonce=encode(crypto.getRandomValues(new Uint8Array(32)));const signature=encode(new Uint8Array(await crypto.subtle.sign('HMAC',await key('oauth-state','HMAC'),new TextEncoder().encode(nonce))));return `${nonce}.${signature}`;}
export async function validateState(state:string){const [nonce,signature,...rest]=state.split('.');if(!nonce||!signature||rest.length||nonce.length!==43)return false;try{return await crypto.subtle.verify('HMAC',await key('oauth-state','HMAC'),decode(signature),new TextEncoder().encode(nonce));}catch{return false;}}
export async function hashState(state:string){return encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(state))));}
export async function writeTokens(userId:string,tokens:YouTubeToken){
 const iv=crypto.getRandomValues(new Uint8Array(12));const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},await key('tokens','AES-GCM'),new TextEncoder().encode(JSON.stringify(tokens))));const bytes=new Uint8Array(iv.length+encrypted.length);bytes.set(iv);bytes.set(encrypted,iv.length);
 const {supabaseAdmin}=await import('@/integrations/supabase/client.server');const {error}=await supabaseAdmin.storage.from('oauth-vault').upload(`${userId}/youtube.bin`,bytes,{contentType:'application/octet-stream',upsert:true});if(error)throw new Error('Não foi possível proteger a autorização YouTube.');
}
export async function loadTokens(userId:string){
 const {supabaseAdmin}=await import('@/integrations/supabase/client.server');const {data,error}=await supabaseAdmin.storage.from('oauth-vault').download(`${userId}/youtube.bin`);if(error||!data)throw new Error('Conecte sua conta YouTube primeiro.');const bytes=new Uint8Array(await data.arrayBuffer());const json=new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},await key('tokens','AES-GCM'),bytes.slice(12)));return tokenSchema.parse(JSON.parse(json));
}
export async function youtubeFetch(userId:string,path:string,init:RequestInit={}){
 let tokens=await loadTokens(userId);
 if(tokens.expires_at<=Date.now()+60000){if(!tokens.refresh_token)throw new Error('Reconecte o YouTube para renovar a autorização.');const clientId=process.env['YOUTUBE_CLIENT_ID'];const clientSecret=process.env['YOUTUBE_CLIENT_SECRET'];if(!clientId||!clientSecret)throw new Error('Credenciais Google não configuradas.');const response=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,grant_type:'refresh_token',refresh_token:tokens.refresh_token})});if(!response.ok)throw new Error(`Não foi possível renovar a autorização Google (${response.status}).`);const fresh=await response.json() as {access_token?:string;expires_in?:number};if(!fresh.access_token)throw new Error('O Google não renovou a autorização.');tokens={...tokens,access_token:fresh.access_token,expires_at:Date.now()+(fresh.expires_in??3600)*1000};await writeTokens(userId,tokens);}
 const headers=new Headers(init.headers);headers.set('Authorization',`Bearer ${tokens.access_token}`);const response=await fetch(`https://www.googleapis.com/youtube/v3/${path}`,{...init,headers});if(!response.ok){const error=await response.json().catch(()=>null) as {error?:{message?:string;errors?:Array<{reason?:string}>}}|null;const reason=error?.error?.errors?.[0]?.reason??'request_failed';throw new Error(`YouTube (${response.status}): ${reason}. ${error?.error?.message??'A operação foi recusada.'}`);}return response;
}
