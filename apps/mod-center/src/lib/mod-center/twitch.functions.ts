import { createServerFn } from '@tanstack/react-start';
import { getRequest } from '@tanstack/react-start/server';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';
const gatewayBaseUrl='https://connector-gateway.lovable.dev';
const scopes=['user:read:email','user:write:chat','moderator:manage:chat_messages'];
export const startTwitchConnect=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).handler(async({context})=>{
 const {authorizeUser}=await import('./authorization.server');const {userId}=await authorizeUser(context.supabase);
 const clientAPIKey=process.env['TWITCH_APP_USER_CONNECTOR_CLIENT_API_KEY'];if(!clientAPIKey)throw new Error('Configure as credenciais Twitch antes de conectar.');
 const request=getRequest();const url=new URL(request.url);const host=url.hostname==='localhost'?request.headers.get('x-forwarded-host'):null;
 const {authorizeAppUserOAuth}=await import('@/integrations/lovable/appUserConnector');
 return authorizeAppUserOAuth({gatewayBaseUrl,connectorId:'twitch',appUserId:userId,clientAPIKey,returnUrl:new URL('/api/public/oauth/twitch/return',host?`https://${host}`:url.origin).toString(),credentialsConfiguration:{scopes}});
});
export const completeTwitchConnect=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(z.object({code:z.string().min(1).max(4096)})).handler(async({context,data})=>{
 const {authorizeUser}=await import('./authorization.server');const {userId}=await authorizeUser(context.supabase);
 const {exchangeAppUserOAuthCode,callAsAppUser}=await import('@/integrations/lovable/appUserConnector');
 const {connectionAPIKey,connectorId}=await exchangeAppUserOAuthCode(gatewayBaseUrl,data.code);if(connectorId!=='twitch')throw new Error('A plataforma retornada não corresponde à Twitch.');
 const response=await callAsAppUser({gatewayBaseUrl,connectionAPIKey,connectorId,path:'/users',requiredScopes:scopes});
 if(!response.ok)throw new Error(`A Twitch não confirmou a conta (${response.status}).`);
 const result=await response.json() as {data?:Array<{id:string;login:string;display_name:string}>};const account=result.data?.[0];if(!account)throw new Error('A Twitch não retornou a conta autorizada.');
 const {encryptConnectionKey}=await import('./connection-crypto.server');const encrypted=await encryptConnectionKey(connectionAPIKey);
 const {supabaseAdmin}=await import('@/integrations/supabase/client.server');
 const {error}=await supabaseAdmin.from('app_user_connections').upsert({user_id:userId,connector_id:'twitch',connection_key_ciphertext:encrypted,updated_at:new Date().toISOString()},{onConflict:'user_id,connector_id'});if(error)throw new Error('Não foi possível armazenar a conexão.');
 const {error:recordError}=await supabaseAdmin.from('platform_connections').upsert({user_id:userId,platform:'twitch',account_name:account.login,account_id:account.id,status:'connected',updated_at:new Date().toISOString()},{onConflict:'user_id,platform'});if(recordError)throw new Error('Não foi possível registrar a conta.');
 await supabaseAdmin.from('system_events').insert({user_id:userId,platform:'twitch',kind:'connection',description:'Conta Twitch conectada com autorização.'});return {connected:true};
});
export async function twitchContext(client:Parameters<typeof import('./authorization.server')['authorizeUser']>[0]){
 const {authorizeUser}=await import('./authorization.server');const {userId}=await authorizeUser(client);
 const {supabaseAdmin}=await import('@/integrations/supabase/client.server');
 const {data,error}=await supabaseAdmin.from('app_user_connections').select('connection_key_ciphertext').eq('user_id',userId).eq('connector_id','twitch').maybeSingle();if(error||!data)throw new Error('Conecte sua conta Twitch primeiro.');
 const {decryptConnectionKey}=await import('./connection-crypto.server');return {userId,supabaseAdmin,connectionAPIKey:await decryptConnectionKey(data.connection_key_ciphertext)};
}
export const disconnectTwitch=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).handler(async({context})=>{
 const details=await twitchContext(context.supabase);const {disconnectAppUser}=await import('@/integrations/lovable/appUserConnector');await disconnectAppUser({gatewayBaseUrl,connectionAPIKey:details.connectionAPIKey,connectorId:'twitch'});
 const {error}=await details.supabaseAdmin.from('app_user_connections').delete().eq('user_id',details.userId).eq('connector_id','twitch');if(error)throw new Error('Falha ao remover conexão local.');
 const {error:connectionError}=await details.supabaseAdmin.from('platform_connections').delete().eq('user_id',details.userId).eq('platform','twitch');if(connectionError)throw new Error('Falha ao atualizar o status da conexão.');
 await details.supabaseAdmin.from('system_events').insert({user_id:details.userId,platform:'twitch',kind:'connection',description:'Conta Twitch desconectada.'});return {disconnected:true};
});
export const testTwitch=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).handler(async({context})=>{
 const details=await twitchContext(context.supabase);const {callAsAppUser,appUserReconnectRequired}=await import('@/integrations/lovable/appUserConnector');const response=await callAsAppUser({gatewayBaseUrl,connectionAPIKey:details.connectionAPIKey,connectorId:'twitch',path:'/users',requiredScopes:scopes});
 if(await appUserReconnectRequired(response))throw new Error('Sua autorização Twitch expirou. Reconecte a conta.');if(!response.ok)throw new Error(`A Twitch recusou o teste (${response.status}).`);return {verified:true};
});
export const sendTwitchMessage=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(z.object({message:z.string().trim().min(1).max(500),channelId:z.string().uuid().optional()})).handler(async({context,data})=>{
 const details=await twitchContext(context.supabase);const {data:account}=await context.supabase.from('platform_connections').select('account_id').eq('user_id',details.userId).eq('platform','twitch').single();if(!account)throw new Error('Conta Twitch não conectada.');
 let broadcasterId=account.account_id;if(data.channelId){const {ownedChannel}=await import('./channels.server');const channel=await ownedChannel(context.supabase,details.userId,data.channelId);if(channel.platform!=='twitch')throw new Error('Plataforma incorreta.');broadcasterId=channel.provider_id;}
 const {callAsAppUser}=await import('@/integrations/lovable/appUserConnector');const response=await callAsAppUser({gatewayBaseUrl,connectionAPIKey:details.connectionAPIKey,connectorId:'twitch',path:'/chat/messages',requiredScopes:scopes,init:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({broadcaster_id:broadcasterId,sender_id:account.account_id,message:data.message})}});
 if(!response.ok)throw new Error(`A Twitch recusou a mensagem (${response.status}).`);const result=await response.json() as {data?:Array<{is_sent:boolean;drop_reason?:{message:string}}>};if(result.data?.[0]?.is_sent!==true)throw new Error(result.data?.[0]?.drop_reason?.message??'A Twitch não confirmou o envio.');return {sent:true};
});
export const deleteTwitchMessage=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(z.object({messageId:z.string().min(1).max(100),channelId:z.string().uuid().optional()})).handler(async({context,data})=>{
 const details=await twitchContext(context.supabase);const {data:account}=await context.supabase.from('platform_connections').select('account_id').eq('user_id',details.userId).eq('platform','twitch').single();if(!account)throw new Error('Conta Twitch não conectada.');
 let broadcasterId=account.account_id;if(data.channelId){const {ownedChannel}=await import('./channels.server');const channel=await ownedChannel(context.supabase,details.userId,data.channelId);if(channel.platform!=='twitch')throw new Error('Plataforma incorreta.');broadcasterId=channel.provider_id;}
 const {callAsAppUser}=await import('@/integrations/lovable/appUserConnector');const response=await callAsAppUser({gatewayBaseUrl,connectionAPIKey:details.connectionAPIKey,connectorId:'twitch',path:`/moderation/chat?broadcaster_id=${encodeURIComponent(broadcasterId)}&moderator_id=${encodeURIComponent(account.account_id)}&message_id=${encodeURIComponent(data.messageId)}`,requiredScopes:scopes,init:{method:'DELETE'}});if(!response.ok)throw new Error(`A Twitch não permitiu excluir a mensagem (${response.status}).`);
 await details.supabaseAdmin.from('system_events').insert({user_id:details.userId,platform:'twitch',kind:'moderation',description:'Mensagem excluída na Twitch.'});return {deleted:true};
});
