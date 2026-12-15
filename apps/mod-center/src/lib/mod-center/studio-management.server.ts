import { studioAdminClient } from './studio-integration.server';
import { parseChannelInput } from './channels';

const gatewayBaseUrl = 'https://connector-gateway.lovable.dev';
const twitchReadScopes = ['user:read:email'];

async function twitchRead(userId: string, path: string) {
  const admin = await studioAdminClient();
  const [{ data: account }, { data: connection }] = await Promise.all([
    admin.from('platform_connections').select('account_id').eq('user_id', userId).eq('platform', 'twitch').maybeSingle(),
    admin.from('app_user_connections').select('connection_key_ciphertext').eq('user_id', userId).eq('connector_id', 'twitch').maybeSingle(),
  ]);
  if (!account || !connection) throw new Error('Conecte sua conta Twitch primeiro.');
  const { decryptConnectionKey } = await import('./connection-crypto.server');
  const { callAsAppUser } = await import('@/integrations/lovable/appUserConnector');
  const response = await callAsAppUser({
    gatewayBaseUrl,
    connectionAPIKey: await decryptConnectionKey(connection.connection_key_ciphertext),
    connectorId: 'twitch',
    path,
    requiredScopes: twitchReadScopes,
  });
  if (!response.ok) throw new Error(`A Twitch recusou a consulta (${response.status}).`);
  return response;
}

export async function readStudioWorkspace(userId: string) {
  const admin = await studioAdminClient();
  const [profile, connections, events, messages, count, preferences, channels, role] = await Promise.all([
    admin.from('profiles').select('display_name,avatar_url').eq('id', userId).maybeSingle(),
    admin.from('platform_connections').select('id,platform,account_name,account_id,status').eq('user_id', userId),
    admin.from('system_events').select('id,kind,description,platform,created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(100),
    admin.from('chat_messages').select('id,platform,provider_message_id,author_name,content,received_at,kind,event_title,amount').eq('user_id', userId).order('received_at', { ascending: false }).limit(100),
    admin.from('chat_messages').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    admin.from('moderation_preferences').select('highlight_links,highlight_caps,notifications').eq('user_id', userId).maybeSingle(),
    admin.from('user_channels').select('id,platform,provider_id,login,display_name,custom_name,channel_url,avatar_url,favorite,position,last_accessed_at').eq('user_id', userId).order('position').order('created_at'),
    admin.rpc('has_role', { _user_id: userId, _role: 'admin' }),
  ]);
  for (const result of [profile, connections, events, messages, count, preferences, channels, role]) {
    if (result.error) throw new Error('Não foi possível carregar os dados do MOD CENTER.');
  }
  return {
    profile: profile.data,
    isAdmin: role.data === true,
    connections: connections.data ?? [],
    events: events.data ?? [],
    messages: messages.data ?? [],
    messageCount: count.count ?? 0,
    preferences: preferences.data ?? { highlight_links: true, highlight_caps: true, notifications: true },
    channels: channels.data ?? [],
  };
}

export async function addStudioChannel(userId: string, input: string, platform: 'twitch' | 'youtube', customName: string) {
  const parsed = parseChannelInput(input, platform);
  let resolved: { platform: 'twitch' | 'youtube'; provider_id: string; login: string; display_name: string; avatar_url: string; channel_url: string };
  if (parsed.platform === 'twitch') {
    const result = await (await twitchRead(userId, `/users?login=${encodeURIComponent(parsed.value)}`)).json() as {
      data?: Array<{ id: string; login: string; display_name: string; profile_image_url?: string }>;
    };
    const account = result.data?.[0];
    if (!account) throw new Error('Canal Twitch não encontrado.');
    resolved = {
      platform: 'twitch', provider_id: account.id, login: account.login,
      display_name: account.display_name, avatar_url: account.profile_image_url ?? '',
      channel_url: `https://www.twitch.tv/${account.login}`,
    };
  } else {
    const { youtubeFetch } = await import('./youtube-vault.server');
    let id = parsed.value;
    if (parsed.kind === 'video') {
      const video = await (await youtubeFetch(userId, `videos?part=snippet&id=${encodeURIComponent(id)}`)).json() as { items?: Array<{ snippet: { channelId: string } }> };
      const channelId = video.items?.[0]?.snippet.channelId;
      if (!channelId) throw new Error('Vídeo ou canal YouTube não encontrado.');
      id = channelId;
    }
    let channel: { id: string; snippet: { title: string; customUrl?: string; thumbnails?: { default?: { url?: string } } } } | undefined;
    if (parsed.kind === 'query') {
      const search = await (await youtubeFetch(userId, `search?part=snippet&type=channel&maxResults=1&q=${encodeURIComponent(parsed.value)}`)).json() as {
        items?: Array<{ id: { channelId?: string }; snippet: { title: string; thumbnails?: { default?: { url?: string } } } }>;
      };
      const match = search.items?.[0];
      if (match?.id.channelId) {
        channel = { id: match.id.channelId, snippet: { title: match.snippet.title, thumbnails: match.snippet.thumbnails } };
      }
    } else {
      const key = parsed.kind === 'handle' ? 'forHandle' : 'id';
      const data = await (await youtubeFetch(userId, `channels?part=snippet&${key}=${encodeURIComponent(id)}`)).json() as {
        items?: Array<{ id: string; snippet: { title: string; customUrl?: string; thumbnails?: { default?: { url?: string } } } }>;
      };
      channel = data.items?.[0];
    }
    if (!channel) throw new Error('Canal YouTube não encontrado. Use o @handle ou a URL /channel/.');
    resolved = {
      platform: 'youtube', provider_id: channel.id, login: channel.snippet.customUrl ?? '',
      display_name: channel.snippet.title, avatar_url: channel.snippet.thumbnails?.default?.url ?? '',
      channel_url: `https://www.youtube.com/channel/${channel.id}`,
    };
  }
  const admin = await studioAdminClient();
  const { data: last, error: lastError } = await admin.from('user_channels').select('position').eq('user_id', userId).order('position', { ascending: false }).limit(1);
  if (lastError) throw new Error('Não foi possível organizar os canais.');
  const { data, error } = await admin.from('user_channels').insert({
    ...resolved, user_id: userId, custom_name: customName.trim(),
    position: (last?.[0]?.position ?? -1) + 1,
  }).select('id,platform,provider_id,login,display_name,custom_name,channel_url,avatar_url,favorite,position,last_accessed_at').single();
  if (error) throw new Error(error.code === '23505' ? 'Este canal já está cadastrado.' : 'Não foi possível adicionar o canal.');
  return data;
}

export async function updateStudioChannel(userId: string, id: string, patch: { custom_name?: string; favorite?: boolean; visit?: boolean }) {
  const admin = await studioAdminClient();
  const { data: owned, error: readError } = await admin.from('user_channels').select('id').eq('id', id).eq('user_id', userId).maybeSingle();
  if (readError || !owned) throw new Error('Canal não encontrado ou acesso não autorizado.');
  const { error } = await admin.from('user_channels').update({
    ...(patch.custom_name !== undefined ? { custom_name: patch.custom_name.trim() } : {}),
    ...(patch.favorite !== undefined ? { favorite: patch.favorite } : {}),
    ...(patch.visit ? { last_accessed_at: new Date().toISOString() } : {}),
    updated_at: new Date().toISOString(),
  }).eq('id', id).eq('user_id', userId);
  if (error) throw new Error('Não foi possível atualizar o canal.');
  return { saved: true };
}

export async function removeStudioChannel(userId: string, id: string) {
  const admin = await studioAdminClient();
  const { data, error } = await admin.from('user_channels').delete().eq('id', id).eq('user_id', userId).select('id').maybeSingle();
  if (error || !data) throw new Error('Canal não encontrado ou não foi possível removê-lo.');
  return { removed: true };
}

export async function reorderStudioChannels(userId: string, ids: string[]) {
  const admin = await studioAdminClient();
  const { data: rows, error } = await admin.from('user_channels').select('id').eq('user_id', userId);
  if (error || !rows || rows.length !== ids.length || new Set(ids).size !== rows.length || rows.some(row => !ids.includes(row.id))) {
    throw new Error('A lista de canais mudou. Atualize antes de reordenar.');
  }
  const temporaryBase = -Date.now();
  const staged = await Promise.all(ids.map((id, position) =>
    admin.from('user_channels').update({ position: temporaryBase - position }).eq('id', id).eq('user_id', userId),
  ));
  if (staged.some(result => result.error)) throw new Error('Não foi possível preparar a nova ordem dos canais.');
  const updatedAt = new Date().toISOString();
  const updates = await Promise.all(ids.map((id, position) =>
    admin.from('user_channels').update({ position, updated_at: updatedAt }).eq('id', id).eq('user_id', userId),
  ));
  if (updates.some(result => result.error)) throw new Error('Não foi possível salvar a ordem dos canais.');
  return { saved: true };
}

export async function saveStudioPreferences(userId: string, preferences: { highlight_links: boolean; highlight_caps: boolean; notifications: boolean }) {
  const admin = await studioAdminClient();
  const { error } = await admin.from('moderation_preferences').upsert({ ...preferences, user_id: userId, updated_at: new Date().toISOString() });
  if (error) throw new Error('Não foi possível salvar as preferências.');
  return { saved: true };
}

export async function saveStudioProfile(userId: string, displayName: string) {
  const admin = await studioAdminClient();
  const { error } = await admin.from('profiles').update({ display_name: displayName, updated_at: new Date().toISOString() }).eq('id', userId);
  if (error) throw new Error('Não foi possível atualizar o perfil.');
  return { saved: true };
}

export async function readStudioCredentialsStatus(userId: string) {
  const admin = await studioAdminClient();
  const { data: isAdmin, error } = await admin.rpc('has_role', { _user_id: userId, _role: 'admin' });
  if (error || isAdmin !== true) throw new Error('Acesso exclusivo de administradores.');
  return {
    twitchConfigured: Boolean(process.env['TWITCH_APP_USER_CONNECTOR_CLIENT_API_KEY']),
    youtubeConfigured: Boolean(process.env['YOUTUBE_CLIENT_ID'] && process.env['YOUTUBE_CLIENT_SECRET']),
    youtubeClientId: process.env['YOUTUBE_CLIENT_ID'] ?? '',
    twitchRedirect: 'https://connector-gateway.lovable.dev/api/v1/app-users/oauth2/callback',
    youtubeRedirect: 'https://boblostchats.lovable.app/api/public/oauth/youtube/return',
  };
}
