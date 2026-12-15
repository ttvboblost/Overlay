import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
const schema = z.object({ highlight_links: z.boolean(), highlight_caps: z.boolean(), notifications: z.boolean() }).strict();
export const Route = createFileRoute('/api/studio/preferences')({ server: { handlers: {
  POST: async ({ request }) => {
    try {
      const { verifyStudioIntegrationToken } = await import('@/lib/mod-center/studio-integration.server');
      const { userId } = await verifyStudioIntegrationToken(request, 'preferences:manage');
      const parsed = schema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return Response.json({ error: 'invalid_body' }, { status: 400 });
      const { saveStudioPreferences } = await import('@/lib/mod-center/studio-management.server');
      return Response.json(await saveStudioPreferences(userId, parsed.data), { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível salvar as preferências.';
      return Response.json({ error: 'preferences_save_failed', message }, { status: message.includes('Escopo') ? 403 : 400, headers: { 'Cache-Control': 'no-store' } });
    }
  },
} } });