import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Allow-Headers':'x-api-key, content-type','Cache-Control':'no-store'};
const query=z.object({since:z.string().datetime({offset:true}).optional(),limit:z.coerce.number().int().min(1).max(200).default(50)});
export const Route=createFileRoute('/api/public/external/chat/messages')({server:{handlers:{
 OPTIONS:async()=>new Response(null,{status:204,headers:cors}),
 GET:async({request})=>{
  const {safeEqual,readExternalMessages,EXTERNAL_CHANNELS}=await import('@/lib/mod-center/external-chat.server');
  const expected=process.env['EXTERNAL_CHAT_API_KEY'];const given=request.headers.get('x-api-key')??'';
  if(!expected||!safeEqual(given,expected))return Response.json({error:'unauthorized'},{status:401,headers:cors});
  const url=new URL(request.url);const parsed=query.safeParse({since:url.searchParams.get('since')??undefined,limit:url.searchParams.get('limit')??undefined});
  if(!parsed.success)return Response.json({error:'invalid_query'},{status:400,headers:cors});
  try{const messages=await readExternalMessages(parsed.data.since,parsed.data.limit);return Response.json({channels:{twitch:EXTERNAL_CHANNELS.twitch.login,youtube:EXTERNAL_CHANNELS.youtube.login},messages},{headers:cors});}
  catch{return Response.json({error:'unavailable'},{status:500,headers:cors});}
 }}}});
