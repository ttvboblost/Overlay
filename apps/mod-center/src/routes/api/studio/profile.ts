import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
const schema = z.object({ display_name: z.string().trim().min(1).max(80) }).strict();
export const Route = createFileRoute('/api/studio/profile')({ server: { handlers: {
  POST: async ({ request }) => {
    try {
      const { verifyStudioIntegrationToken } = await import('@/lib/mod-center/studio-integration.server');
      const { userId } = await verifyStudioIntegrationToken(request, 'profile:manage');
      const parsed = schema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return Response.json({ error: 'invalid_body' }, { status: 400 });
      const { saveStudioProfile } = await import('@/lib/mod-center/studio-management.server');
      return Response.json(await saveStudioProfile(userId, parsed.data.display_name), { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível atualizar o perfil.';
      return Response.json({ error: 'profile_save_failed', message }, { status: message.includes('Escopo') ? 403 : 400, headers: { 'Cache-Control': 'no-store' } });
    }
  },
} } });