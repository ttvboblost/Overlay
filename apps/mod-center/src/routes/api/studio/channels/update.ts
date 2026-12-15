import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
const schema = z.object({ id: z.string().uuid(), custom_name: z.string().trim().max(80).optional(), favorite: z.boolean().optional(), visit: z.boolean().optional() }).strict();
export const Route = createFileRoute('/api/studio/channels/update')({ server: { handlers: {
  POST: async ({ request }) => {
    try {
      const { verifyStudioIntegrationToken } = await import('@/lib/mod-center/studio-integration.server');
      const { userId } = await verifyStudioIntegrationToken(request, 'channels:manage');
      const parsed = schema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return Response.json({ error: 'invalid_body' }, { status: 400 });
      const { id, ...patch } = parsed.data;
      const { updateStudioChannel } = await import('@/lib/mod-center/studio-management.server');
      return Response.json(await updateStudioChannel(userId, id, patch), { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível atualizar o canal.';
      return Response.json({ error: 'channel_update_failed', message }, { status: message.includes('Escopo') ? 403 : 400, headers: { 'Cache-Control': 'no-store' } });
    }
  },
} } });