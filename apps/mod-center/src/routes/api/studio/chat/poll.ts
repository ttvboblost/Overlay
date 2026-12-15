import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
const querySchema = z.object({ channelId: z.string().uuid(), pageToken: z.string().max(4096).optional() });
export const Route = createFileRoute('/api/studio/chat/poll')({ server: { handlers: {
  GET: async ({ request }) => {
    try {
      const { verifyStudioIntegrationToken } = await import('@/lib/mod-center/studio-integration.server');
      const { userId } = await verifyStudioIntegrationToken(request, 'chat:read');
      const url = new URL(request.url);
      const parsed = querySchema.safeParse({ channelId: url.searchParams.get('channelId'), pageToken: url.searchParams.get('pageToken') ?? undefined });
      if (!parsed.success) return Response.json({ error: 'invalid_query' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
      const { pollStudioYouTubeChat } = await import('@/lib/mod-center/studio-chat.server');
      return Response.json(await pollStudioYouTubeChat(userId, parsed.data.channelId, parsed.data.pageToken), { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível atualizar o chat.';
      const status = message.includes('Limite de solicitações') ? 429 : message.includes('Escopo') ? 403 : message.includes('Canal não encontrado') ? 404 : message.includes('Acesso não autorizado') ? 401 : 502;
      return Response.json({ error: 'chat_poll_failed', message }, { status, headers: { 'Cache-Control': 'no-store' } });
    }
  },
} } });
