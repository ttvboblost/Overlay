import { createFileRoute } from '@tanstack/react-router';
export const Route = createFileRoute('/api/studio/channels')({ server: { handlers: {
  GET: async ({ request }) => {
    try {
      const { verifyStudioIntegrationToken } = await import('@/lib/mod-center/studio-integration.server');
      const { userId } = await verifyStudioIntegrationToken(request, 'channels:read');
      const { listStudioChannels } = await import('@/lib/mod-center/studio-chat.server');
      const channels = await listStudioChannels(userId);
      return Response.json({ channels }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível carregar os canais.';
      const status = message.includes('Escopo') ? 403 : 401;
      return Response.json({ error: 'unauthorized', message }, { status, headers: { 'Cache-Control': 'no-store' } });
    }
  },
} } });
