// Fixed channels exposed by the external read-only API.
export const EXTERNAL_CHANNELS={twitch:{login:'ttv_boblost_',providerId:'824360017'},youtube:{login:'ttv_boblost',providerId:'UCdMC44Im9uuzfkvBouNQFdA'}} as const;
export function safeEqual(a:string,b:string){if(a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
export async function readExternalMessages(since:string|undefined,limit:number){
 const {supabaseAdmin}=await import('@/integrations/supabase/client.server');
 let q=supabaseAdmin.from('chat_messages').select('platform,provider_message_id,author_name,content,received_at,kind,event_title,amount').or(`and(platform.eq.twitch,channel_provider_id.eq.${EXTERNAL_CHANNELS.twitch.providerId}),and(platform.eq.youtube,channel_provider_id.eq.${EXTERNAL_CHANNELS.youtube.providerId})`);
 if(since)q=q.gt('received_at',since).order('received_at',{ascending:true});else q=q.order('received_at',{ascending:false});
 const {data,error}=await q.limit(limit);if(error)throw new Error('read failed');
 const rows=since?data:[...(data??[])].reverse();
 return (rows??[]).map(m=>({id:m.provider_message_id,platform:m.platform,author:m.author_name,content:m.content,time:m.received_at,type:m.kind,highlighted:m.kind!=='chat',event_title:m.event_title,amount:m.amount}));
}
