import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';

export const getWorkspace = createServerFn({ method: 'GET' })
 .middleware([requireSupabaseAuth])
 .handler(async ({ context }) => {
  const { authorizeUser } = await import('./authorization.server');
  const access = await authorizeUser(context.supabase);
  const [profile, connections, events, messages, count, preferences] = await Promise.all([
    context.supabase.from('profiles').select('display_name,avatar_url').eq('id',access.userId).maybeSingle(),
    context.supabase.from('platform_connections').select('id,platform,account_name,account_id,status').eq('user_id',access.userId),
    context.supabase.from('system_events').select('id,kind,description,platform,created_at').eq('user_id',access.userId).order('created_at',{ascending:false}).limit(100),
    context.supabase.from('chat_messages').select('id,platform,provider_message_id,author_name,content,received_at,kind,event_title,amount').eq('user_id',access.userId).order('received_at',{ascending:false}).limit(100),
    context.supabase.from('chat_messages').select('id',{count:'exact',head:true}).eq('user_id',access.userId),
    context.supabase.from('moderation_preferences').select('highlight_links,highlight_caps,notifications').eq('user_id',access.userId).maybeSingle(),
  ]);
  for (const result of [profile,connections,events,messages,count,preferences]) if(result.error) throw new Error('Não foi possível carregar os dados do sistema.');
  return { isAdmin:access.isAdmin, profile:profile.data, connections:connections.data ?? [], events:events.data ?? [], messages:messages.data ?? [], messageCount:count.count ?? 0, preferences:preferences.data ?? {highlight_links:true,highlight_caps:true,notifications:true} };
 });

export const savePreferences = createServerFn({method:'POST'})
 .middleware([requireSupabaseAuth])
 .inputValidator(z.object({highlight_links:z.boolean(),highlight_caps:z.boolean(),notifications:z.boolean()}))
 .handler(async ({context,data})=>{
  const { authorizeUser } = await import('./authorization.server');
  const {userId}=await authorizeUser(context.supabase);
  const {error}=await context.supabase.from('moderation_preferences').upsert({...data,user_id:userId,updated_at:new Date().toISOString()});
  if(error) throw new Error('Não foi possível salvar suas preferências.');
  return {saved:true};
 });
export const saveProfile = createServerFn({method:'POST'})
 .middleware([requireSupabaseAuth])
 .inputValidator(z.object({display_name:z.string().trim().min(1).max(80)}))
 .handler(async({context,data})=>{
  const { authorizeUser } = await import('./authorization.server');
  const {userId}=await authorizeUser(context.supabase);
  const {error}=await context.supabase.from('profiles').update({...data,updated_at:new Date().toISOString()}).eq('id',userId);
  if(error) throw new Error('Não foi possível salvar o perfil.');
  return {saved:true};
 });
export const getCredentialsStatus = createServerFn({method:'GET'})
 .middleware([requireSupabaseAuth])
 .handler(async({context})=>{
  const { authorizeUser } = await import('./authorization.server');
  await authorizeUser(context.supabase,true);
  return {twitchConfigured: Boolean(process.env['TWITCH_APP_USER_CONNECTOR_CLIENT_API_KEY']), youtubeConfigured:Boolean(process.env['YOUTUBE_CLIENT_ID'] && process.env['YOUTUBE_CLIENT_SECRET']), youtubeClientId:process.env['YOUTUBE_CLIENT_ID'] ?? '', twitchRedirect:'https://connector-gateway.lovable.dev/api/v1/app-users/oauth2/callback', nativeSecretWrites:false};
 });
