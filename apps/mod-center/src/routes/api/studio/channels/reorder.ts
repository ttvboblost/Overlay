import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
const schema = z.object({ ids: z.array(z.string().uuid()).max(500) }).strict();
export const Route = createFileRoute('/api/studio/channels/reorder')({ server: { handlers: {
  POST: async ({ request }) => {
    try {
      const { verifyStudioIntegrationToken } = await import('@/lib/mod-center/studio-integration.server');
      const { userId } = await verifyStudioIntegrationToken(request, 'channels:manage');
      const parsed = schema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return Response.json({ error: 'invalid_body' }, { status: 400 });
      const { reorderStudioChannels } = await import('@/lib/mod-center/studio-management.server');
      return Response.json(await reorderStudioChannels(userId, parsed.data.ids), { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível reordenar os canais.';
      return Response.json({ error: 'channel_reorder_failed', message }, { status: message.includes('Escopo') ? 403 : 400, headers: { 'Cache-Control': 'no-store' } });
    }
  },
} } });