import { studioAdminClient } from './studio-integration.server';

const studioRateBuckets = new Map<string, number[]>();
function enforceStudioRate(key: string, limit: number) {
  const now = Date.now();
  const recent = (studioRateBuckets.get(key) ?? []).filter(timestamp => now - timestamp < 60_000);
  if (recent.length >= limit) throw new Error('Limite de solicitações atingido. Aguarde um minuto.');
  recent.push(now);
  studioRateBuckets.set(key, recent);
}

const gatewayBaseUrl = 'https://connector-gateway.lovable.dev';
const twitchScopes = ['user:read:email', 'user:write:chat', 'moderator:manage:chat_messages'];

async function ownedStudioChannel(userId: string, channelId: string) {
  const admin = await studioAdminClient();
  const { data, error } = await admin.from('user_channels')
    .select('id,platform,provider_id,login,display_name,custom_name,channel_url')
    .eq('id', channelId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) throw new Error('Canal não encontrado ou acesso não autorizado.');
  return data;
}

async function twitchConnection(userId: string) {
  const admin = await studioAdminClient();
  const [{ data: account }, { data: connection }] = await Promise.all([
    admin.from('platform_connections').select('account_id').eq('user_id', userId).eq('platform', 'twitch').maybeSingle(),
    admin.from('app_user_connections').select('connection_key_ciphertext').eq('user_id', userId).eq('connector_id', 'twitch').maybeSingle(),
  ]);
  if (!account || !connection) throw new Error('A conta Twitch não está conectada ao MOD CENTER.');
  const { decryptConnectionKey } = await import('./connection-crypto.server');
  return { accountId: account.account_id, connectionAPIKey: await decryptConnectionKey(connection.connection_key_ciphertext) };
}

async function callTwitch(userId: string, path: string, init?: RequestInit) {
  const connection = await twitchConnection(userId);
  const { callAsAppUser } = await import('@/integrations/lovable/appUserConnector');
  return callAsAppUser({
    gatewayBaseUrl,
    connectionAPIKey: connection.connectionAPIKey,
    connectorId: 'twitch',
    path,
    requiredScopes: twitchScopes,
    init,
  });
}

const youtubeBroadcastCache = new Map<string, { expiresAt: number; value: { videoId: string; title: string; chatId: string } | null }>();
async function activeYouTubeBroadcast(userId: string, providerId: string) {
  const cacheKey = userId + ':' + providerId;
  const cached = youtubeBroadcastCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const admin = await studioAdminClient();
  const { data: account } = await admin.from('platform_connections')
    .select('account_id')
    .eq('user_id', userId)
    .eq('platform', 'youtube')
    .maybeSingle();
  if (account?.account_id === providerId) {
    const { youtubeFetch } = await import('./youtube-vault.server');
    const response = await youtubeFetch(userId, 'liveBroadcasts?part=snippet&broadcastStatus=active&broadcastType=all');
    const result = await response.json() as { items?: Array<{ id: string; snippet: { title: string; liveChatId?: string } }> };
    const broadcast = result.items?.[0];
    const value = broadcast ? { videoId: broadcast.id, title: broadcast.snippet.title, chatId: broadcast.snippet.liveChatId ?? '' } : null;
    youtubeBroadcastCache.set(cacheKey, { expiresAt: Date.now() + 30_000, value });
    return value;
  }
  const { youtubeFetch } = await import('./youtube-vault.server');
  const searchResponse = await youtubeFetch(userId, `search?part=id&channelId=${encodeURIComponent(providerId)}&eventType=live&type=video&maxResults=5`);
  const search = await searchResponse.json() as { items?: Array<{ id: { videoId?: string } }> };
  const ids = (search.items ?? []).map(item => item.id.videoId).filter((id): id is string => Boolean(id));
  if (!ids.length) {
    youtubeBroadcastCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60_000, value: null });
    return null;
  }
  const videosResponse = await youtubeFetch(userId, `videos?part=snippet,liveStreamingDetails&id=${encodeURIComponent(ids.join(','))}`);
  const videos = await videosResponse.json() as { items?: Array<{ id: string; snippet: { title: string; liveBroadcastContent: string }; liveStreamingDetails?: { actualStartTime?: string; actualEndTime?: string; activeLiveChatId?: string } }> };
  const video = videos.items?.find(item => Boolean(item.liveStreamingDetails?.actualStartTime && !item.liveStreamingDetails.actualEndTime && item.snippet.liveBroadcastContent === 'live'));
  const value = video ? { videoId: video.id, title: video.snippet.title, chatId: video.liveStreamingDetails?.activeLiveChatId ?? '' } : null;
  youtubeBroadcastCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60_000, value });
  return value;
}

export async function listStudioChannels(userId: string) {
  const admin = await studioAdminClient();
  const { data, error } = await admin.from('user_channels')
    .select('id,platform,provider_id,login,display_name,custom_name,channel_url,avatar_url,favorite,position,last_accessed_at')
    .eq('user_id', userId)
    .order('position')
    .order('created_at');
  if (error) throw new Error('Não foi possível carregar os canais do MOD CENTER.');
  return data ?? [];
}

export async function readStudioChannelMessages(userId: string, channelId: string, limit = 100, since?: string) {
  const channel = await ownedStudioChannel(userId, channelId);
  const admin = await studioAdminClient();
  let query = admin.from('chat_messages')
    .select('id,platform,provider_message_id,author_name,content,received_at,kind,event_title,amount')
    .eq('user_id', userId)
    .eq('platform', channel.platform)
    .eq('channel_provider_id', channel.provider_id)
    .order('received_at', { ascending: false })
    .limit(Math.max(1, Math.min(100, limit)));
  if (since) query = query.gt('received_at', since);
  const { data, error } = await query;
  if (error) throw new Error('Não foi possível carregar as mensagens do canal.');
  return data ?? [];
}

export async function pollStudioYouTubeChat(userId: string, channelId: string, pageToken?: string) {
  const channel = await ownedStudioChannel(userId, channelId);
  if (channel.platform !== 'youtube') throw new Error('Este canal não é do YouTube.');
  const broadcast = await activeYouTubeBroadcast(userId, channel.provider_id);
  enforceStudioRate(userId + ':' + channelId + ':youtube-poll', 30);
  if (!broadcast?.chatId) return { live: false, messages: [], nextPageToken: '', pollingIntervalMillis: 15000 };
  const { youtubeFetch } = await import('./youtube-vault.server');
  const params = new URLSearchParams({ liveChatId: broadcast.chatId, part: 'snippet,authorDetails', maxResults: '200' });
  if (pageToken) params.set('pageToken', pageToken);
  const response = await youtubeFetch(userId, `liveChat/messages?${params.toString()}`);
  const result = await response.json() as {
    items?: Array<{ id: string; snippet: { type?: string; publishedAt: string; displayMessage?: string; superChatDetails?: { amountDisplayString?: string; userComment?: string }; superStickerDetails?: { amountDisplayString?: string; superStickerMetadata?: { altText?: string } }; newSponsorDetails?: { memberLevelName?: string }; memberMilestoneChatDetails?: { userComment?: string; memberMonth?: number } }; authorDetails: { displayName: string } }>;
    nextPageToken?: string;
    pollingIntervalMillis?: number;
  };
  const { parseYouTubeItem, toRow } = await import('./chat');
  const messages = (result.items ?? []).map(parseYouTubeItem).filter((item): item is NonNullable<typeof item> => Boolean(item));
  if (messages.length) {
    const admin = await studioAdminClient();
    const { error } = await admin.from('chat_messages').upsert(
      messages.map(message => ({ user_id: userId, platform: 'youtube', ...toRow(message), channel_provider_id: channel.provider_id })),
      { onConflict: 'user_id,platform,provider_message_id', ignoreDuplicates: true },
    );
    if (error) throw new Error('Não foi possível registrar as mensagens YouTube.');
  }
  return {
    live: true,
    messages,
    nextPageToken: result.nextPageToken ?? '',
    pollingIntervalMillis: Math.max(result.pollingIntervalMillis ?? 5000, 3000),
  };
}

export async function ingestStudioTwitchMessages(userId: string, channelId: string, messages: Array<{
  id: string; author: string; content: string; time: string;
  kind?: 'chat' | 'reward' | 'highlighted' | 'superchat' | 'supersticker' | 'subscription' | 'membership';
  eventTitle?: string | null; amount?: string | null;
}>) {
  const channel = await ownedStudioChannel(userId, channelId);
  if (channel.platform !== 'twitch') throw new Error('Este canal não é da Twitch.');
  if (!messages.length) return { recorded: 0 };
  enforceStudioRate(userId + ':ingest', 60);
  const { toRow } = await import('./chat');
  const admin = await studioAdminClient();
  const { error } = await admin.from('chat_messages').upsert(
    messages.map(message => ({
      user_id: userId,
      platform: 'twitch',
      ...toRow({
        id: message.id, platform: 'twitch', author: message.author,
        content: message.content, time: message.time, kind: message.kind,
        eventTitle: message.eventTitle, amount: message.amount,
      }),
      channel_provider_id: channel.provider_id,
    })),
    { onConflict: 'user_id,platform,provider_message_id', ignoreDuplicates: true },
  );
  if (error) throw new Error('Não foi possível registrar as mensagens Twitch.');
  return { recorded: messages.length };
}

export async function sendStudioChatMessage(userId: string, channelId: string, message: string) {
  const channel = await ownedStudioChannel(userId, channelId);
  const admin = await studioAdminClient();
  enforceStudioRate(userId + ':send', 12);
  if (channel.platform === 'youtube' && message.length > 200) throw new Error('O YouTube permite até 200 caracteres por mensagem.');
  if (channel.platform === 'twitch') {
    const connection = await twitchConnection(userId);
    const response = await callTwitch(userId, '/chat/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ broadcaster_id: channel.provider_id, sender_id: connection.accountId, message }),
    });
    if (!response.ok) throw new Error(`A Twitch recusou a mensagem (${response.status}).`);
    const result = await response.json() as { data?: Array<{ is_sent: boolean; drop_reason?: { message: string } }> };
    if (result.data?.[0]?.is_sent !== true) throw new Error(result.data?.[0]?.drop_reason?.message ?? 'A Twitch não confirmou o envio.');
  } else {
    const broadcast = await activeYouTubeBroadcast(userId, channel.provider_id);
    if (!broadcast?.chatId) throw new Error('O canal não possui uma transmissão YouTube com chat ativo.');
    const { youtubeFetch } = await import('./youtube-vault.server');
    await youtubeFetch(userId, 'liveChat/messages?part=snippet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ snippet: { liveChatId: broadcast.chatId, type: 'textMessageEvent', textMessageDetails: { messageText: message } } }),
    });
  }
  await admin.from('system_events').insert({ user_id: userId, platform: channel.platform, kind: 'chat', description: 'Mensagem enviada pelo BOB LOST STUDIO.' });
  return { sent: true };
}

export async function deleteStudioChatMessage(userId: string, channelId: string, messageId: string) {
  const channel = await ownedStudioChannel(userId, channelId);
  const admin = await studioAdminClient();
  enforceStudioRate(userId + ':moderate', 30);
  const { data: storedMessage, error: storedMessageError } = await admin.from('chat_messages')
    .select('id')
    .eq('user_id', userId)
    .eq('platform', channel.platform)
    .eq('channel_provider_id', channel.provider_id)
    .eq('provider_message_id', messageId)
    .maybeSingle();
  if (storedMessageError || !storedMessage) throw new Error('Mensagem não encontrada neste canal.');
  if (channel.platform === 'twitch') {
    const connection = await twitchConnection(userId);
    const path = `/moderation/chat?broadcaster_id=${encodeURIComponent(channel.provider_id)}&moderator_id=${encodeURIComponent(connection.accountId)}&message_id=${encodeURIComponent(messageId)}`;
    const response = await callTwitch(userId, path, { method: 'DELETE' });
    if (!response.ok) throw new Error(`A Twitch não permitiu excluir a mensagem (${response.status}).`);
  } else {
    const { youtubeFetch } = await import('./youtube-vault.server');
    await youtubeFetch(userId, `liveChat/messages?id=${encodeURIComponent(messageId)}`, { method: 'DELETE' });
  }
  await admin.from('system_events').insert({ user_id: userId, platform: channel.platform, kind: 'moderation', description: 'Mensagem excluída pelo BOB LOST STUDIO.' });
  return { deleted: true };
}

export async function getStudioLiveStatus(userId: string, channelId: string) {
  const channel = await ownedStudioChannel(userId, channelId);
  if (channel.platform === 'twitch') {
    const response = await callTwitch(userId, `/streams?user_id=${encodeURIComponent(channel.provider_id)}`);
    if (!response.ok) throw new Error('Não foi possível consultar a transmissão Twitch.');
    const result = await response.json() as { data?: Array<{ title: string; game_name: string }> };
    const stream = result.data?.[0];
    return { channel, status: stream ? 'live' : 'offline', title: stream?.title ?? '', category: stream?.game_name ?? '', videoId: '', chatId: '' };
  }
  const broadcast = await activeYouTubeBroadcast(userId, channel.provider_id);
  return { channel, status: broadcast ? 'live' : 'offline', title: broadcast?.title ?? '', category: '', videoId: broadcast?.videoId ?? '', chatId: broadcast?.chatId ?? '' };
}
