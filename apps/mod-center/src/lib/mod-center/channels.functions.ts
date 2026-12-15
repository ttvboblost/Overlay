import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';
export const listChannels=createServerFn({method:'GET'}).middleware([requireSupabaseAuth]).handler(async({context})=>{
 const {authorizeUser}=await import('./authorization.server');const {userId}=await authorizeUser(context.supabase);
 const {data,error}=await context.supabase.from('user_channels').select('*').eq('user_id',userId).order('position').order('created_at');if(error)throw new Error('Não foi possível carregar seus canais.');return data??[];
});
export const addChannel=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(z.object({input:z.string().trim().min(1).max(500),platform:z.enum(['twitch','youtube']),custom_name:z.string().trim().max(80)})).handler(async({context,data})=>{
 const {authorizeUser}=await import('./authorization.server');const {userId}=await authorizeUser(context.supabase);const {resolveChannel}=await import('./channels.server');
 const resolved=await resolveChannel(context.supabase,userId,data.input,data.platform);
 const {data:last,error:lastError}=await context.supabase.from('user_channels').select('position').eq('user_id',userId).order('position',{ascending:false}).limit(1);if(lastError)throw new Error('Não foi possível organizar o canal.');
 const {data:row,error}=await context.supabase.from('user_channels').insert({...resolved,user_id:userId,custom_name:data.custom_name,position:(last?.[0]?.position??-1)+1}).select('*').single();
 if(error)throw new Error(error.code==='23505'?'Este canal já está cadastrado.':'Não foi possível adicionar o canal.');return row;
});
export const updateChannel=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(z.object({id:z.string().uuid(),custom_name:z.string().trim().max(80).optional(),favorite:z.boolean().optional(),visit:z.boolean().optional()})).handler(async({context,data})=>{
 const {authorizeUser}=await import('./authorization.server');const {userId}=await authorizeUser(context.supabase);const {ownedChannel}=await import('./channels.server');await ownedChannel(context.supabase,userId,data.id);
 const {error}=await context.supabase.from('user_channels').update({...(data.custom_name!==undefined?{custom_name:data.custom_name}:{}),...(data.favorite!==undefined?{favorite:data.favorite}:{}),...(data.visit?{last_accessed_at:new Date().toISOString()}:{}),updated_at:new Date().toISOString()}).eq('id',data.id).eq('user_id',userId);if(error)throw new Error('Não foi possível atualizar o canal.');return {saved:true};
});
export const removeChannel=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(z.object({id:z.string().uuid()})).handler(async({context,data})=>{
 const {authorizeUser}=await import('./authorization.server');const {userId}=await authorizeUser(context.supabase);const {ownedChannel}=await import('./channels.server');await ownedChannel(context.supabase,userId,data.id);
 const {error}=await context.supabase.from('user_channels').delete().eq('id',data.id).eq('user_id',userId);if(error)throw new Error('Não foi possível remover o canal.');return {removed:true};
});
export const reorderChannels=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(z.object({ids:z.array(z.string().uuid()).max(500)})).handler(async({context,data})=>{
 const {authorizeUser}=await import('./authorization.server');const {userId}=await authorizeUser(context.supabase);
 const {data:rows,error}=await context.supabase.from('user_channels').select('id').eq('user_id',userId);if(error||!rows||rows.length!==data.ids.length||new Set(data.ids).size!==rows.length||rows.some(row=>!data.ids.includes(row.id)))throw new Error('A lista mudou. Atualize antes de reordenar.');
 const {error:saveError}=await context.supabase.rpc('reorder_user_channels',{ordered_ids:data.ids});if(saveError)throw new Error('Não foi possível salvar a ordem.');return {saved:true};
});
export const getChannelLive=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(z.object({id:z.string().uuid()})).handler(async({context,data})=>{
 const {authorizeUser}=await import('./authorization.server');const {userId}=await authorizeUser(context.supabase);const {ownedChannel,channelLive}=await import('./channels.server');const channel=await ownedChannel(context.supabase,userId,data.id);
 try{return {channel,live:await channelLive(context.supabase,userId,channel)};}catch(error){return {channel,live:{status:'unavailable' as const,title:'',category:'',videoId:'',chatId:'',url:channel.channel_url,checkedAt:new Date().toISOString(),error:error instanceof Error?error.message:'Não foi possível consultar a plataforma.'}};}
});
