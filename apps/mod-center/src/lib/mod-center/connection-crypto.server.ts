// Web Crypto works in the server Worker and keeps all keys server-side.
function decode(value:string){return Uint8Array.from(atob(value),c=>c.charCodeAt(0));}
function encode(value:Uint8Array){return btoa(Array.from(value,b=>String.fromCharCode(b)).join(''));}
async function key(){const secret=process.env['APP_USER_CONNECTION_KEY_SECRET'];if(!secret)throw new Error('Armazenamento seguro não configurado.');return crypto.subtle.importKey('raw',decode(secret),{name:'AES-GCM'},false,['encrypt','decrypt']);}
export async function encryptConnectionKey(value:string){const iv=crypto.getRandomValues(new Uint8Array(12));const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},await key(),new TextEncoder().encode(value)));const output=new Uint8Array(iv.length+ciphertext.length);output.set(iv);output.set(ciphertext,iv.length);return encode(output);}
export async function decryptConnectionKey(value:string){const bytes=decode(value);if(bytes.length<29)throw new Error('Registro de conexão inválido.');return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},await key(),bytes.slice(12)));}
