import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';

export async function authorizeUser(client: SupabaseClient<Database>, adminOnly = false) {
  const { data: identity, error: identityError } = await client.auth.getUser();
  if (identityError || !identity.user?.email_confirmed_at) throw new Error('Acesso não autorizado.');
  const { data: allowed, error } = await client.rpc('is_authorized');
  if (error || allowed !== true) throw new Error('Esta conta não tem acesso ao MOD CENTER.');
  const { data: isAdmin, error: roleError } = await client.rpc('has_role', { _user_id: identity.user.id, _role: 'admin' });
  if (roleError) throw new Error('Não foi possível verificar suas permissões.');
  if (adminOnly && !isAdmin) throw new Error('Acesso exclusivo de administradores.');
  return { userId: identity.user.id, isAdmin: isAdmin === true };
}
