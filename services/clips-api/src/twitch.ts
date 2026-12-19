import crypto from "node:crypto";
import { config } from "./config.js";
import { pool } from "./db.js";

const HELIX = "https://api.twitch.tv/helix";
const OAUTH = "https://id.twitch.tv/oauth2";
const SCOPE = "clips:edit";
const EMAIL_SCOPE = "user:read:email";
const encryptionKey = crypto.createHash("sha256").update(config.TOKEN_ENCRYPTION_KEY).digest();

function seal(value: string) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv.toString("base64"), cipher.getAuthTag().toString("base64"), encrypted.toString("base64")].join(".");
}
function unseal(value: string) {
  const [iv, tag, data] = value.split(".");
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey, Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}
function credentials() {
  if (!config.TWITCH_CLIENT_ID || !config.TWITCH_CLIENT_SECRET) throw new Error("Configure TWITCH_CLIENT_ID e TWITCH_CLIENT_SECRET.");
  return { clientId: config.TWITCH_CLIENT_ID, clientSecret: config.TWITCH_CLIENT_SECRET };
}
async function request<T>(url: string, init: RequestInit = {}, timeoutMs = 8_000): Promise<T> {
  try {
    const response = await fetch(url, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(timeoutMs)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = (body as { message?: string }).message ?? `Twitch HTTP ${response.status}`;
      const rateLimit = {
        limit: response.headers.get("Ratelimit-Limit"),
        remaining: response.headers.get("Ratelimit-Remaining"),
        reset: response.headers.get("Ratelimit-Reset")
      };
      throw Object.assign(new Error(message), {
        status: response.status,
        code: `TWITCH_HTTP_${response.status}`,
        twitchMessage: message,
        rateLimit
      });
    }
    return body as T;
  } catch (error) {
    const cause = error as { name?: string; message?: string };
    if (cause.name === "TimeoutError" || cause.name === "AbortError") {
      throw Object.assign(new Error("A Twitch demorou para responder à solicitação."), {
        status: 504,
        code: "TWITCH_TIMEOUT"
      });
    }
    throw error;
  }
}

export function authorizationUrl(state: string) {
  const { clientId } = credentials();
  const query = new URLSearchParams({ client_id: clientId, redirect_uri: config.TWITCH_REDIRECT_URI, response_type: "code", scope: `${SCOPE} ${EMAIL_SCOPE}`, state });
  return `${OAUTH}/authorize?${query.toString()}`;
}

export async function authorize(code: string) {
  const { clientId, clientSecret } = credentials();
  const form = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, grant_type: "authorization_code", redirect_uri: config.TWITCH_REDIRECT_URI });
  const token = await request<{access_token:string;refresh_token:string;expires_in:number;scope:string[]}>(`${OAUTH}/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form
  });
  if (!token.scope.includes(SCOPE)) throw Object.assign(new Error(`Permissão ${SCOPE} não concedida.`), { status: 403 });

  const identity = await request<{user_id:string;login?:string}>(`${OAUTH}/validate`, {
    headers: { Authorization: `OAuth ${token.access_token}` }
  });

  // The verified Twitch email lets existing email/password accounts retain
  // their clips and API keys when they migrate to Twitch-only sign-in.
  let verifiedEmail: string | null = null;
  if (token.scope.includes(EMAIL_SCOPE)) {
    try {
      const profile = await request<{data:Array<{id:string;login:string;email?:string}>}>(`${HELIX}/users`, {
        headers: { "Client-Id": clientId, Authorization: `Bearer ${token.access_token}` }
      });
      const twitchProfile = profile.data.find(item => item.id === identity.user_id);
      if (twitchProfile?.email) verifiedEmail = twitchProfile.email.trim().toLowerCase();
    } catch (error) {
      // Email lookup is only needed for legacy-account matching. A valid Twitch
      // identity can still sign in when this optional lookup is unavailable.
      console.warn("Twitch verified-email lookup unavailable; using Twitch ID mapping.");
    }
  }

  const client = await pool.connect();
  let userId: number;
  try {
    await client.query("BEGIN");
    // Serialize concurrent first logins for the same Twitch account.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`bob-lost-clips:twitch:${identity.user_id}`]);

    const linked = await client.query<{user_id:string}>(
      "SELECT user_id FROM twitch_accounts WHERE twitch_user_id=$1 FOR UPDATE",
      [identity.user_id]
    );

    if (linked.rowCount) {
      userId = Number(linked.rows[0].user_id);
    } else {
      let matchedUser: {id:string} | undefined;
      if (verifiedEmail) {
        const match = await client.query<{id:string}>(
          "SELECT id FROM users WHERE lower(email)=lower($1) ORDER BY id LIMIT 1 FOR UPDATE",
          [verifiedEmail]
        );
        matchedUser = match.rows[0];
      }

      if (matchedUser) {
        userId = Number(matchedUser.id);
        const otherConnection = await client.query<{twitch_user_id:string}>(
          "SELECT twitch_user_id FROM twitch_accounts WHERE user_id=$1 FOR UPDATE",
          [userId]
        );
        if (otherConnection.rowCount && otherConnection.rows[0].twitch_user_id !== identity.user_id) {
          throw Object.assign(
            new Error("Este e-mail pertence a uma conta já vinculada a outra Twitch. Entre com a Twitch originalmente conectada para preservar os dados."),
            { status: 409, code: "LEGACY_ACCOUNT_LINK_CONFLICT" }
          );
        }
      } else {
        const created = await client.query<{id:string}>(
          "INSERT INTO users(email,password_hash) VALUES($1,NULL) RETURNING id",
          [verifiedEmail]
        );
        userId = Number(created.rows[0].id);
      }
    }

    await client.query(`
      INSERT INTO twitch_accounts(user_id,twitch_user_id,login,access_token,refresh_token,expires_at)
      VALUES($1,$2,$3,$4,$5,NOW()+($6 * INTERVAL '1 second'))
      ON CONFLICT(user_id) DO UPDATE SET twitch_user_id=EXCLUDED.twitch_user_id,login=EXCLUDED.login,
        access_token=EXCLUDED.access_token,refresh_token=EXCLUDED.refresh_token,expires_at=EXCLUDED.expires_at,updated_at=NOW()
    `, [userId,identity.user_id,identity.login ?? null,seal(token.access_token),seal(token.refresh_token),token.expires_in]);

    await client.query("COMMIT");
    return { userId, twitchUserId: identity.user_id, login: identity.login ?? null };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
type Account = { twitch_user_id:string; login:string|null; access_token:string; refresh_token:string; expires_at:Date };
async function loadAccount(userId: number): Promise<Account> {
  const found = await pool.query<Account>("SELECT * FROM twitch_accounts WHERE user_id=$1", [userId]);
  if (!found.rowCount) throw Object.assign(new Error("Conecte sua Twitch primeiro."), { status: 401 });
  const account = found.rows[0];
  if (new Date(account.expires_at).getTime() - Date.now() > 60_000) return { ...account, access_token:unseal(account.access_token), refresh_token:unseal(account.refresh_token) };
  const { clientId, clientSecret } = credentials();
  const form = new URLSearchParams({ grant_type:"refresh_token",refresh_token:unseal(account.refresh_token),client_id:clientId,client_secret:clientSecret });
  // A renovação compartilhada tem orçamento próprio e não herda o prazo
  // da primeira rota que chegar. Cada bot aplica seu prazo individual ao aguardar.
  const refreshBudgetMs = 3_500;
  const token = await request<{access_token:string;refresh_token:string;expires_in:number}>(`${OAUTH}/token`, {
    method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:form
  },refreshBudgetMs);
  // A response arriving after disconnect, reconnect or another worker's rotation
  // must not overwrite the current Twitch grant or authorize a clip.
  const refreshToken=token.refresh_token||unseal(account.refresh_token);
  const saved=await pool.query(
    "UPDATE twitch_accounts SET access_token=$1,refresh_token=$2,expires_at=NOW()+($3 * INTERVAL '1 second'),updated_at=NOW() WHERE user_id=$4 AND twitch_user_id=$5 AND refresh_token=$6 AND access_token=$7",
    [seal(token.access_token),seal(refreshToken),token.expires_in,userId,account.twitch_user_id,account.refresh_token,account.access_token]);
  if(saved.rowCount!==1)throw Object.assign(new Error("Conexão Twitch alterada. Verifique a conta antes de tentar novamente."),{status:409});
  return { ...account,access_token:token.access_token,refresh_token:refreshToken,expires_at:new Date(Date.now()+token.expires_in*1000) };
}

 
// Compartilha uma única renovação OAuth por usuário. A Twitch pode rotacionar
// o refresh_token a cada renovação; chamadas simultâneas não devem reutilizar
// o token antigo nem sobrescrever a credencial recém-emitida.
const accountRefreshes = new Map<number, Promise<Account>>();
function twitchTimeoutError(){
  return Object.assign(new Error("A Twitch demorou para responder à solicitação."),{
    status:504,code:"TWITCH_TIMEOUT"
  });
}
async function validAccount(userId: number, deadline = Number.POSITIVE_INFINITY): Promise<Account> {
  // Uma só renovação por usuário evita que refresh_tokens rotacionados se
  // sobrescrevam. O trabalho compartilhado não pertence a nenhuma rota.
  let refresh=accountRefreshes.get(userId);
  if(!refresh){
    refresh=loadAccount(userId);
    accountRefreshes.set(userId,refresh);
    void refresh.then(
      ()=>{if(accountRefreshes.get(userId)===refresh)accountRefreshes.delete(userId);},
      ()=>{if(accountRefreshes.get(userId)===refresh)accountRefreshes.delete(userId);}
    );
  }
  if(!Number.isFinite(deadline)) return refresh;

  // Cada chamada aguarda a mesma renovação com seu próprio prazo; quando
  // Nightbot expira, ele não cancela nem encurta a espera do StreamElements.
  const remainingMs=Math.floor(deadline-Date.now());
  if(remainingMs<250) throw twitchTimeoutError();
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    return await Promise.race([
      refresh,
      new Promise<Account>((_resolve,reject)=>{
        timer=setTimeout(()=>reject(twitchTimeoutError()),remainingMs);
      })
    ]);
  }finally{
    if(timer)clearTimeout(timer);
  }
}

export async function connectionStatus(userId: number) {
  const result = await pool.query("SELECT twitch_user_id,login FROM twitch_accounts WHERE user_id=$1",[userId]);
  return result.rowCount ? { connected:true,broadcasterId:result.rows[0].twitch_user_id,login:result.rows[0].login } : { connected:false };
}
export async function disconnectTwitch(userId:number) {
  await pool.query("DELETE FROM twitch_accounts WHERE user_id=$1",[userId]);
}
async function createClipOnce(userId:number,hasDelay=false,displayName?:string,timeoutMs=10_000) {
  // Apply one deadline to token refresh + clip creation. Nightbot and
  // StreamElements measure the complete URL fetch against their own proxy limits.
  const deadline=Date.now()+timeoutMs;
  const current=await validAccount(userId,deadline);
  const headers={"Client-Id":config.TWITCH_CLIENT_ID!,Authorization:`Bearer ${current.access_token}`};
  const savedName=displayName?.trim().split(String.fromCharCode(13)).join(" ").split(String.fromCharCode(10)).join(" ").trim().slice(0,100) || "Clip da live";
  const query=new URLSearchParams({
    broadcaster_id:current.twitch_user_id,
    has_delay:String(hasDelay)
  });
  // Keep the remaining part of the shared deadline for the Helix request.
  const remainingMs=Math.floor(deadline-Date.now());
  if(remainingMs<250) {
    throw Object.assign(new Error("A Twitch demorou para responder à solicitação."),{
      status:504,code:"TWITCH_TIMEOUT"
    });
  }
  const result=await request<{data:Array<{id:string;edit_url:string}>}>(`${HELIX}/clips?${query}`,{
    method:"POST",headers
  },remainingMs);
  const clip=result.data[0];
  if(clip) {
    // O histórico não pode impedir o envio do link ao bot depois que a Twitch já criou o clip.
    void pool.query("INSERT INTO clips(user_id,twitch_clip_id,edit_url,display_name) VALUES($1,$2,$3,$4)",[userId,clip.id,clip.edit_url,savedName])
      .catch(error=>console.error("[clip-command] history save failed"));
  }
  return {...result,data:result.data.map(item=>({...item,display_name:savedName}))};
}

type ClipCreationResult = Awaited<ReturnType<typeof createClipOnce>>;
const recentClipCreations = new Map<number,{promise:Promise<ClipCreationResult>;expiresAt:number}>();

// Nightbot, StreamElements e Wizebot podem disparar o mesmo comando quase juntos.
// Compartilhar a mesma criação evita que a Twitch aceite um bot e bloqueie os demais
// com o limite específico do endpoint Create Clip.
export function createClip(userId:number,hasDelay=false,displayName?:string,timeoutMs=10_000):Promise<ClipCreationResult> {
  const now=Date.now();
  const recent=recentClipCreations.get(userId);
  if(recent && recent.expiresAt>now) return recent.promise;

  const entry:{promise:Promise<ClipCreationResult>;expiresAt:number}={
    promise:Promise.resolve(null as unknown as ClipCreationResult),
    expiresAt:Number.POSITIVE_INFINITY
  };
  entry.promise=createClipOnce(userId,hasDelay,displayName,timeoutMs);
  recentClipCreations.set(userId,entry);
  void entry.promise.then(
    ()=>{entry.expiresAt=Date.now()+10_000;},
    ()=>{if(recentClipCreations.get(userId)===entry) recentClipCreations.delete(userId);}
  );
  return entry.promise;
}

export async function findClip(userId:number,id:string) {
  const owned=await pool.query("SELECT 1 FROM clips WHERE user_id=$1 AND twitch_clip_id=$2",[userId,id]);
  if(!owned.rowCount) throw Object.assign(new Error("Clip não encontrado nesta conta."),{status:404});
  const current=await validAccount(userId);
  return request<{data:Array<Record<string,unknown>>}>(`${HELIX}/clips?id=${encodeURIComponent(id)}`,{
    headers:{"Client-Id":config.TWITCH_CLIENT_ID!,Authorization:`Bearer ${current.access_token}`}
  });
}
