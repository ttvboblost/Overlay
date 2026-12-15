import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';

export const createStudioIntegration = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ label: z.string().trim().min(1).max(80).default('BOB LOST STUDIO') }))
  .handler(async ({ context, data }) => {
    const { authorizeUser } = await import('./authorization.server');
    const { userId } = await authorizeUser(context.supabase);
    const { createStudioIntegrationToken } = await import('./studio-integration.server');
    return createStudioIntegrationToken(userId, data.label);
  });

export const listStudioIntegrations = createServerFn({ method: 'GET' })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { authorizeUser } = await import('./authorization.server');
    const { userId } = await authorizeUser(context.supabase);
    const { listStudioIntegrationTokens } = await import('./studio-integration.server');
    return listStudioIntegrationTokens(userId);
  });

export const revokeStudioIntegration = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ id: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    const { authorizeUser } = await import('./authorization.server');
    const { userId } = await authorizeUser(context.supabase);
    const { revokeStudioIntegrationToken } = await import('./studio-integration.server');
    return revokeStudioIntegrationToken(userId, data.id);
  });
