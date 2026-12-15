import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
const schema = z.object({ input: z.string().trim().min(1).max(500), platform: z.enum(['twitch','youtube']), custom_name: z.string().trim().max(80).default('') }).strict();
export const Route = createFileRoute('/api/studio/channels/add')({ server: { handlers: {
  POST: async ({ request }) => {
    try {
      const { verifyStudioIntegrationToken } = await import('@/lib/mod-center/studio-integration.server');
      const { userId } = await verifyStudioIntegrationToken(request, 'channels:manage');
      const parsed = schema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return Response.json({ error: 'invalid_body' }, { status: 400 });
      const { addStudioChannel } = await import('@/lib/mod-center/studio-management.server');
      return Response.json({ channel: await addStudioChannel(userId, parsed.data.input, parsed.data.platform, parsed.data.custom_name) }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível adicionar o canal.';
      return Response.json({ error: 'channel_add_failed', message }, { status: message.includes('Escopo') ? 403 : 400, headers: { 'Cache-Control': 'no-store' } });
    }
  },
} } });