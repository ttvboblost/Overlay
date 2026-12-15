import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
const messageSchema = z.object({
  id: z.string().min(1).max(100),
  author: z.string().trim().min(1).max(100),
  content: z.string().min(1).max(1000),
  time: z.string().datetime(),
  kind: z.enum(['chat','reward','highlighted','superchat','supersticker','subscription','membership']).optional(),
  eventTitle: z.string().max(300).nullable().optional(),
  amount: z.string().max(50).nullable().optional(),
}).strict();
const bodySchema = z.object({ channelId: z.string().uuid(), messages: z.array(messageSchema).max(100) }).strict();
export const Route = createFileRoute('/api/studio/chat/ingest')({ server: { handlers: {
  POST: async ({ request }) => {
    try {
      const { verifyStudioIntegrationToken } = await import('@/lib/mod-center/studio-integration.server');
      const { userId } = await verifyStudioIntegrationToken(request, 'chat:read');
      const parsed = bodySchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return Response.json({ error: 'invalid_body' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
      const { ingestStudioTwitchMessages } = await import('@/lib/mod-center/studio-chat.server');
      return Response.json(await ingestStudioTwitchMessages(userId, parsed.data.channelId, parsed.data.messages), { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível registrar as mensagens.';
      const status = message.includes('Limite de solicitações') ? 429 : message.includes('Escopo') ? 403 : message.includes('Canal não encontrado') ? 404 : message.includes('Acesso não autorizado') ? 401 : 502;
      return Response.json({ error: 'chat_ingest_failed', message }, { status, headers: { 'Cache-Control': 'no-store' } });
    }
  },
} } });
