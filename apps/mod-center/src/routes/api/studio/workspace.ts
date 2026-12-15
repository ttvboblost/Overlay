import { createFileRoute } from '@tanstack/react-router';
export const Route = createFileRoute('/api/studio/workspace')({ server: { handlers: {
  GET: async ({ request }) => {
    try {
      const { verifyStudioIntegrationToken } = await import('@/lib/mod-center/studio-integration.server');
      const { userId } = await verifyStudioIntegrationToken(request, 'workspace:read');
      const { readStudioWorkspace } = await import('@/lib/mod-center/studio-management.server');
      return Response.json(await readStudioWorkspace(userId), { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível carregar o workspace.';
      return Response.json({ error: 'workspace_read_failed', message }, { status: message.includes('Escopo') ? 403 : 401, headers: { 'Cache-Control': 'no-store' } });
    }
  },
} } });