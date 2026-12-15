import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
const bodySchema = z.object({ channelId: z.string().uuid(), message: z.string().trim().min(1).max(500) }).strict();
export const Route = createFileRoute('/api/studio/chat/send')({ server: { handlers: {
  POST: async ({ request }) => {
    try {
      const { verifyStudioIntegrationToken } = await import('@/lib/mod-center/studio-integration.server');
      const { userId } = await verifyStudioIntegrationToken(request, 'chat:send');
      const parsed = bodySchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return Response.json({ error: 'invalid_body' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
      const { sendStudioChatMessage } = await import('@/lib/mod-center/studio-chat.server');
      return Response.json(await sendStudioChatMessage(userId, parsed.data.channelId, parsed.data.message), { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível enviar a mensagem.';
      const status = message.includes('Limite de solicitações') ? 429 : message.includes('Escopo') ? 403 : message.includes('Canal não encontrado') ? 404 : 401;
      return Response.json({ error: 'chat_send_failed', message }, { status, headers: { 'Cache-Control': 'no-store' } });
    }
  },
} } });
