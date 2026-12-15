export type Platform = 'twitch' | 'youtube';
export type ChannelInput = { platform: Platform; kind: 'login' | 'id' | 'handle' | 'video' | 'query'; value: string };
export function parseChannelInput(input: string, fallback: Platform): ChannelInput {
 const raw = input.trim();
 if (!raw) throw new Error('Informe um canal.');
 if (/^https?:\/\//i.test(raw)) {
  const url = new URL(raw); const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  if (host === 'twitch.tv' || host === 'm.twitch.tv') {
   const login = parts[0]; if (!login || !/^[a-z0-9_]{1,25}$/i.test(login) || ['videos','directory','downloads'].includes(login)) throw new Error('Use a URL de um canal Twitch.');
   return { platform: 'twitch', kind: 'login', value: login.toLowerCase() };
  }
  if (host === 'youtu.be') { const video = parts[0]; if (video && /^[\w-]{11}$/.test(video)) return { platform:'youtube',kind:'video',value:video }; }
  if (host === 'youtube.com' || host === 'm.youtube.com') {
   const first=parts[0]; const second=parts[1];
   if (first==='channel' && second && /^UC[\w-]{22}$/.test(second)) return {platform:'youtube',kind:'id',value:second};
   if (first?.startsWith('@')) return {platform:'youtube',kind:'handle',value:first};
   const video=first==='watch'?url.searchParams.get('v'):(first==='live'||first==='shorts'?second:null);
   if(video && /^[\w-]{11}$/.test(video)) return {platform:'youtube',kind:'video',value:video};
  }
  throw new Error('Use um endereço de canal Twitch, @handle ou /channel/ do YouTube.');
 }
 if (/^UC[\w-]{22}$/.test(raw)) return {platform:'youtube',kind:'id',value:raw};
 if (raw.startsWith('@')) return {platform:'youtube',kind:'handle',value:raw};
 if (fallback==='twitch' && /^[a-z0-9_]{1,25}$/i.test(raw)) return {platform:'twitch',kind:'login',value:raw.toLowerCase()};
 if (fallback==='youtube' && /^[\p{L}\p{N}][\p{L}\p{N} ._'-]{1,79}$/u.test(raw)) return {platform:'youtube',kind:'query',value:raw};
 throw new Error('Identificador de canal inválido.');
}
export type LiveDetails = { status:'live'|'offline'|'unavailable'; title:string; category:string; videoId:string; chatId:string; url:string; checkedAt:string; error?:string };
export function isActiveYouTubeLive(details: { actualStartTime?:string; actualEndTime?:string }, liveContent: string) {
 return Boolean(details.actualStartTime && !details.actualEndTime && liveContent==='live');
}
export function playerUrl(platform:Platform, channel:string, videoId:string, hostname:string) {
 if(platform==='twitch') {const url=new URL('https://player.twitch.tv/');url.search=new URLSearchParams({channel,parent:hostname,autoplay:'false'}).toString();return url.toString();}
 if(!videoId)return '';return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=0`;
}
export function isAtChatEnd(scrollTop:number,clientHeight:number,scrollHeight:number){return scrollHeight-scrollTop-clientHeight<=48;}
