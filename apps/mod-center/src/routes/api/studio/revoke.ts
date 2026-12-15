import { createFileRoute } from '@tanstack/react-router';
export const Route = createFileRoute('/api/studio/revoke')({ server: { handlers: {
  POST: async ({ request }) => {
    try {
      const { revokeCurrentStudioIntegration } = await import('@/lib/mod-center/studio-integration.server');
      return Response.json(await revokeCurrentStudioIntegration(request), { headers: { 'Cache-Control': 'no-store' } });
    } catch {
      return Response.json({ error: 'revoke_failed', message: 'Não foi possível revogar a conexão.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
    }
  },
} } });
