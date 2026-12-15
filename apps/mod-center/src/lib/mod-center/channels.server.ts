import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
import { parseChannelInput, isActiveYouTubeLive, type Platform, type LiveDetails } from './channels';
export type UserChannel = Database['public']['Tables']['user_channels']['Row'];
export async function ownedChannel(client:SupabaseClient<Database>, userId:string, id:string) {
 const {data,error}=await client.from('user_channels').select('*').eq('id',id).eq('user_id',userId).single();
 if(error||!data)throw new Error('Canal não encontrado ou acesso não autorizado.');return data;
}
export async function twitchRead(client:SupabaseClient<Database>,path:string) {
 const {twitchContext}=await import('./twitch.functions');const details=await twitchContext(client);
 const {callAsAppUser}=await import('@/integrations/lovable/appUserConnector');
 const response=await callAsAppUser({gatewayBaseUrl:'https://connector-gateway.lovable.dev',connectionAPIKey:details.connectionAPIKey,connectorId:'twitch',path,requiredScopes:[]});
 if(!response.ok)throw new Error(`A Twitch não respondeu à consulta (${response.status}).`);return response;
}
export async function resolveChannel(client:SupabaseClient<Database>,userId:string,input:string,platform:Platform) {
 const parsed=parseChannelInput(input,platform);
 if(parsed.platform==='twitch') {
  const result=await (await twitchRead(client,`/users?login=${encodeURIComponent(parsed.value)}`)).json() as {data?:Array<{id:string;login:string;display_name:string;profile_image_url:string}>};
  const account=result.data?.[0];if(!account)throw new Error('Canal Twitch não encontrado.');
  return {platform:'twitch' as const,provider_id:account.id,login:account.login,display_name:account.display_name,avatar_url:account.profile_image_url,channel_url:`https://www.twitch.tv/${account.login}`};
 }
 const {youtubeFetch}=await import('./youtube-vault.server');let id=parsed.value;
 if(parsed.kind==='video') {
  const result=await (await youtubeFetch(userId,`videos?part=snippet&id=${encodeURIComponent(id)}`)).json() as {items?:Array<{snippet:{channelId:string}}>};
  const channel=result.items?.[0]?.snippet.channelId;if(!channel)throw new Error('Vídeo ou canal YouTube não encontrado.');id=channel;
 }
 const param=parsed.kind==='handle'?'forHandle':'id';
 const result=await (await youtubeFetch(userId,`channels?part=snippet&${param}=${encodeURIComponent(id)}`)).json() as {items?:Array<{id:string;snippet:{title:string;customUrl?:string;thumbnails?:{default?:{url:string}}}}>};
 const account=result.items?.[0];if(!account)throw new Error('Canal YouTube não encontrado. Use o @handle ou a URL /channel/.');
 return {platform:'youtube' as const,provider_id:account.id,login:account.snippet.customUrl??'',display_name:account.snippet.title,avatar_url:account.snippet.thumbnails?.default?.url??'',channel_url:`https://www.youtube.com/channel/${account.id}`};
}
export async function channelLive(client:SupabaseClient<Database>,userId:string,channel:UserChannel):Promise<LiveDetails> {
 const base={title:'',category:'',videoId:'',chatId:'',url:channel.channel_url,checkedAt:new Date().toISOString()};
 if(channel.platform==='twitch') {
  const result=await (await twitchRead(client,`/streams?user_id=${encodeURIComponent(channel.provider_id)}`)).json() as {data?:Array<{title:string;game_name:string}>};
  const stream=result.data?.[0];return {...base,status:stream?'live':'offline',title:stream?.title??'',category:stream?.game_name??''};
 }
 // An explicit user selection/refresh spends search quota. No background search polling.
 const {youtubeFetch}=await import('./youtube-vault.server');
 const search=await (await youtubeFetch(userId,`search?part=id&channelId=${encodeURIComponent(channel.provider_id)}&eventType=live&type=video&maxResults=5`)).json() as {items?:Array<{id:{videoId?:string}}>};
 const ids=(search.items??[]).map(v=>v.id.videoId).filter((id):id is string=>Boolean(id));if(!ids.length)return {...base,status:'offline'};
 const videos=await (await youtubeFetch(userId,`videos?part=snippet,liveStreamingDetails&id=${encodeURIComponent(ids.join(','))}`)).json() as {items?:Array<{id:string;snippet:{title:string;liveBroadcastContent:string};liveStreamingDetails?:{actualStartTime?:string;actualEndTime?:string;activeLiveChatId?:string}}>};
 const video=videos.items?.find(v=>isActiveYouTubeLive(v.liveStreamingDetails??{},v.snippet.liveBroadcastContent));
 if(!video)return {...base,status:'offline'};
 return {...base,status:'live',title:video.snippet.title,videoId:video.id,chatId:video.liveStreamingDetails?.activeLiveChatId??'',url:`https://www.youtube.com/watch?v=${video.id}`};
}
export async function selectedYouTubeChat(client:SupabaseClient<Database>,userId:string,id:string) {
 const channel=await ownedChannel(client,userId,id);if(channel.platform!=='youtube')throw new Error('Plataforma incorreta.');
 const live=await channelLive(client,userId,channel);return {channel,live};
}
export async function verifyYouTubeVideoChat(client:SupabaseClient<Database>,userId:string,channelId:string,videoId:string) {
 const channel=await ownedChannel(client,userId,channelId);if(channel.platform!=='youtube')throw new Error('Plataforma incorreta.');
 const {youtubeFetch}=await import('./youtube-vault.server');
 const result=await (await youtubeFetch(userId,`videos?part=snippet,liveStreamingDetails&id=${encodeURIComponent(videoId)}`)).json() as {items?:Array<{snippet:{channelId:string;liveBroadcastContent:string};liveStreamingDetails?:{actualStartTime?:string;actualEndTime?:string;activeLiveChatId?:string}}>};
 const video=result.items?.[0];if(!video || video.snippet.channelId!==channel.provider_id)throw new Error('A transmissão não pertence ao canal selecionado.');
 return {channel,chatId:isActiveYouTubeLive(video.liveStreamingDetails??{},video.snippet.liveBroadcastContent)?video.liveStreamingDetails?.activeLiveChatId??'':''};
}
