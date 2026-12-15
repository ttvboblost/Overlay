import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
const bodySchema = z.object({ channelId: z.string().uuid(), messageId: z.string().min(1).max(200) }).strict();
export const Route = createFileRoute('/api/studio/chat/delete')({ server: { handlers: {
  POST: async ({ request }) => {
    try {
      const { verifyStudioIntegrationToken } = await import('@/lib/mod-center/studio-integration.server');
      const { userId } = await verifyStudioIntegrationToken(request, 'chat:moderate');
      const parsed = bodySchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return Response.json({ error: 'invalid_body' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
      const { deleteStudioChatMessage } = await import('@/lib/mod-center/studio-chat.server');
      return Response.json(await deleteStudioChatMessage(userId, parsed.data.channelId, parsed.data.messageId), { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível moderar a mensagem.';
      const status = message.includes('Limite de solicitações') ? 429 : message.includes('Escopo') ? 403 : message.includes('Canal não encontrado') ? 404 : 401;
      return Response.json({ error: 'chat_moderation_failed', message }, { status, headers: { 'Cache-Control': 'no-store' } });
    }
  },
} } });
