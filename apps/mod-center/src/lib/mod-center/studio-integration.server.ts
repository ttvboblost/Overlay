import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';

const connectorId = 'bob-lost-studio';
const tokenLifetimeMs = 180 * 24 * 60 * 60 * 1000;
const scopes = ['channels:read', 'channels:manage', 'chat:read', 'chat:send', 'chat:moderate', 'live:read', 'workspace:read', 'preferences:manage', 'profile:manage', 'credentials:read'] as const;

export async function studioAdminClient() {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  return supabaseAdmin as unknown as SupabaseClient<Database>;
}

function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}
function base64Url(bytes: Uint8Array) {
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
async function signingKey() {
  const secret = process.env['APP_USER_CONNECTION_KEY_SECRET'];
  if (!secret) throw new Error('Armazenamento seguro não configurado.');
  const material = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('studio-token-signing:' + secret));
  return crypto.subtle.importKey('raw', material, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function sign(value: string) {
  return base64Url(new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey(), new TextEncoder().encode(value))));
}
async function verifySignature(value: string, signature: string) {
  try {
    const expected = await sign(value);
    const a = new TextEncoder().encode(expected);
    const b = new TextEncoder().encode(signature);
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
    return diff === 0;
  } catch { return false; }
}
async function tokenMatches(stored: string, supplied: string) {
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(stored)),
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(supplied)),
  ]);
  const left = new Uint8Array(a), right = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}
async function createToken(userId: string) {
  const nonce = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const payload = `bls_studio_v2_${userId}.${nonce}`;
  return `${payload}.${await sign(payload)}`;
}
async function loadSecretCrypto() {
  return import('./connection-crypto.server');
}
export async function createStudioIntegrationToken(userId: string, label = 'BOB LOST STUDIO') {
  const token = await createToken(userId);
  const { encryptConnectionKey } = await loadSecretCrypto();
  const encrypted = await encryptConnectionKey(token);
  const admin = await studioAdminClient();
  const now = new Date().toISOString();
  const { data, error } = await admin.from('app_user_connections').upsert({
    user_id: userId,
    connector_id: connectorId,
    connection_key_ciphertext: encrypted,
    created_at: now,
    updated_at: now,
  }, { onConflict: 'user_id,connector_id' })
    .select('id,created_at,updated_at')
    .single();
  if (error || !data) throw new Error('Não foi possível criar a conexão segura com o Studio.');
  return {
    id: data.id,
    label: label.trim().slice(0, 80) || 'BOB LOST STUDIO',
    token_prefix: token.slice(0, 24),
    scopes: token.startsWith('bls_studio_v2_') ? [...scopes] : [...legacyScopes],
    created_at: data.created_at,
    last_used_at: null,
    expires_at: new Date(Date.parse(data.created_at) + tokenLifetimeMs).toISOString(),
    expiresAt: new Date(Date.parse(data.created_at) + tokenLifetimeMs).toISOString(),
    token,
  };
}
export async function listStudioIntegrationTokens(userId: string) {
  const admin = await studioAdminClient();
  const { data, error } = await admin.from('app_user_connections')
    .select('id,connection_key_ciphertext,created_at,updated_at')
    .eq('user_id', userId)
    .eq('connector_id', connectorId)
    .maybeSingle();
  if (error) throw new Error('Não foi possível carregar as conexões do Studio.');
  if (!data) return [];
  const { decryptConnectionKey } = await loadSecretCrypto();
  let token = '';
  try { token = await decryptConnectionKey(data.connection_key_ciphertext); } catch { /* masked as unavailable */ }
  return [{
    id: data.id,
    label: 'BOB LOST STUDIO',
    token_prefix: token ? token.slice(0, 24) : 'Chave inválida',
    scopes: [...scopes],
    created_at: data.created_at,
    last_used_at: data.updated_at === data.created_at ? null : data.updated_at,
    expires_at: new Date(Date.parse(data.created_at) + tokenLifetimeMs).toISOString(),
    revoked_at: null,
  }];
}
export async function revokeStudioIntegrationToken(userId: string, id: string) {
  const admin = await studioAdminClient();
  const { data, error } = await admin.from('app_user_connections')
    .delete()
    .eq('id', id)
    .eq('user_id', userId)
    .eq('connector_id', connectorId)
    .select('id')
    .maybeSingle();
  if (error || !data) throw new Error('Conexão do Studio não encontrada ou já revogada.');
  return { revoked: true };
}
async function readSignedStudioToken(request: Request) {
  const authorization = request.headers.get('authorization') ?? '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
  const match = /^bls_studio_(v2_)?([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) throw new Error('Acesso não autorizado.');
  const versionPrefix = match[1] ?? '';
  const userId = match[2]!, nonce = match[3]!, signature = match[4]!;
  const payload = `bls_studio_${versionPrefix}${userId}.${nonce}`;
  if (!await verifySignature(payload, signature)) throw new Error('Acesso não autorizado.');
  return { userId, token };
}

export async function revokeCurrentStudioIntegration(request: Request) {
  const { userId, token } = await readSignedStudioToken(request);
  const admin = await studioAdminClient();
  const { data: existing, error: readError } = await admin.from('app_user_connections')
    .select('id,connection_key_ciphertext')
    .eq('user_id', userId)
    .eq('connector_id', connectorId)
    .maybeSingle();
  if (readError || !existing) throw new Error('Conexão do Studio não encontrada ou já revogada.');
  const { decryptConnectionKey } = await loadSecretCrypto();
  let stored = '';
  try { stored = await decryptConnectionKey(existing.connection_key_ciphertext); } catch { throw new Error('Acesso não autorizado.'); }
  if (!await tokenMatches(stored, token)) throw new Error('Acesso não autorizado.');
  const { data, error } = await admin.from('app_user_connections')
    .delete()
    .eq('id', existing.id)
    .eq('user_id', userId)
    .eq('connector_id', connectorId)
    .select('id')
    .maybeSingle();
  if (error || !data) throw new Error('Conexão do Studio não encontrada ou já revogada.');
  return { revoked: true };
}

export async function verifyStudioIntegrationToken(request: Request, requiredScope: string) {
  const { userId, token } = await readSignedStudioToken(request);
  const admin = await studioAdminClient();
  const { data, error } = await admin.from('app_user_connections')
    .select('id,connection_key_ciphertext,created_at,updated_at')
    .eq('user_id', userId)
    .eq('connector_id', connectorId)
    .maybeSingle();
  if (error || !data || Date.parse(data.created_at) + tokenLifetimeMs <= Date.now()) throw new Error('Acesso não autorizado.');
  const { decryptConnectionKey } = await loadSecretCrypto();
  let stored = '';
  try { stored = await decryptConnectionKey(data.connection_key_ciphertext); } catch { throw new Error('Acesso não autorizado.'); }
  if (!await tokenMatches(stored, token)) throw new Error('Acesso não autorizado.');
  const legacyScopes = ['channels:read', 'chat:read', 'chat:send', 'chat:moderate', 'live:read'] as const;
  const permittedScopes = token.startsWith('bls_studio_v2_') ? scopes : legacyScopes;
  if (!permittedScopes.includes(requiredScope as never)) throw new Error('Escopo adicional necessário. Reautorize o BOB LOST STUDIO em Conexões do MOD CENTER.');
  if (Date.now() - Date.parse(data.updated_at) > 60_000) {
    await admin.from('app_user_connections').update({ updated_at: new Date().toISOString() }).eq('id', data.id);
  }
  return { integrationId: data.id, userId, scopes: [...scopes] };
}
