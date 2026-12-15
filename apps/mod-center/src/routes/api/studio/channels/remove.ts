import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
const schema = z.object({ id: z.string().uuid() }).strict();
export const Route = createFileRoute('/api/studio/channels/remove')({ server: { handlers: {
  POST: async ({ request }) => {
    try {
      const { verifyStudioIntegrationToken } = await import('@/lib/mod-center/studio-integration.server');
      const { userId } = await verifyStudioIntegrationToken(request, 'channels:manage');
      const parsed = schema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return Response.json({ error: 'invalid_body' }, { status: 400 });
      const { removeStudioChannel } = await import('@/lib/mod-center/studio-management.server');
      return Response.json(await removeStudioChannel(userId, parsed.data.id), { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível remover o canal.';
      return Response.json({ error: 'channel_remove_failed', message }, { status: message.includes('Escopo') ? 403 : 400, headers: { 'Cache-Control': 'no-store' } });
    }
  },
} } });