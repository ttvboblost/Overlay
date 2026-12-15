import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
const querySchema = z.object({
  channelId: z.string().uuid(),
  limit: z.coerce.number().int().min(1).max(100).default(100),
  since: z.string().datetime({ offset: true }).optional(),
});
export const Route = createFileRoute('/api/studio/chat/messages')({ server: { handlers: {
  GET: async ({ request }) => {
    try {
      const { verifyStudioIntegrationToken } = await import('@/lib/mod-center/studio-integration.server');
      const { userId } = await verifyStudioIntegrationToken(request, 'chat:read');
      const url = new URL(request.url);
      const parsed = querySchema.safeParse({
        channelId: url.searchParams.get('channelId'),
        limit: url.searchParams.get('limit') ?? undefined,
        since: url.searchParams.get('since') ?? undefined,
      });
      if (!parsed.success) return Response.json({ error: 'invalid_query' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
      const { readStudioChannelMessages } = await import('@/lib/mod-center/studio-chat.server');
      const messages = await readStudioChannelMessages(userId, parsed.data.channelId, parsed.data.limit, parsed.data.since);
      return Response.json({ messages }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível carregar as mensagens.';
      const status = message.includes('Escopo') ? 403 : message.includes('Canal não encontrado') ? 404 : 401;
      return Response.json({ error: 'chat_read_failed', message }, { status, headers: { 'Cache-Control': 'no-store' } });
    }
  },
} } });
