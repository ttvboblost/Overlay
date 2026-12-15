import { createFileRoute } from '@tanstack/react-router';
export const Route = createFileRoute('/api/studio/credentials')({ server: { handlers: {
  GET: async ({ request }) => {
    try {
      const { verifyStudioIntegrationToken } = await import('@/lib/mod-center/studio-integration.server');
      const { userId } = await verifyStudioIntegrationToken(request, 'credentials:read');
      const { readStudioCredentialsStatus } = await import('@/lib/mod-center/studio-management.server');
      return Response.json(await readStudioCredentialsStatus(userId), { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível consultar as credenciais.';
      return Response.json({ error: 'credentials_read_failed', message }, { status: message.includes('Escopo') ? 403 : message.includes('administradores') ? 403 : 401, headers: { 'Cache-Control': 'no-store' } });
    }
  },
} } });