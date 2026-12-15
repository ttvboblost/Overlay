import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
const querySchema = z.object({ channelId: z.string().uuid() });
export const Route = createFileRoute('/api/studio/live')({ server: { handlers: {
  GET: async ({ request }) => {
    try {
      const { verifyStudioIntegrationToken } = await import('@/lib/mod-center/studio-integration.server');
      const { userId } = await verifyStudioIntegrationToken(request, 'live:read');
      const parsed = querySchema.safeParse({ channelId: new URL(request.url).searchParams.get('channelId') });
      if (!parsed.success) return Response.json({ error: 'invalid_query' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
      const { getStudioLiveStatus } = await import('@/lib/mod-center/studio-chat.server');
      return Response.json(await getStudioLiveStatus(userId, parsed.data.channelId), { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível consultar a transmissão.';
      const status = message.includes('Escopo') ? 403 : message.includes('Canal não encontrado') ? 404 : 401;
      return Response.json({ error: 'live_status_failed', message }, { status, headers: { 'Cache-Control': 'no-store' } });
    }
  },
} } });
