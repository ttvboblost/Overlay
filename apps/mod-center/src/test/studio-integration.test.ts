import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';

const source = (path: string) => readFile(new URL(path, import.meta.url), 'utf8');

describe('contrato seguro da integração Studio', () => {
  it('assina tokens por usuário, valida a assinatura e compara o segredo armazenado', async () => {
    const code = await source('../lib/mod-center/studio-integration.server.ts');
    expect(code).toContain('APP_USER_CONNECTION_KEY_SECRET');
    expect(code).toContain('HMAC');
    expect(code).toContain('studio-token-signing:');
    expect(code).toContain('tokenMatches(stored, token)');
    expect(code).toContain('tokenLifetimeMs');
    expect(code).toContain('180 * 24 * 60 * 60 * 1000');
    expect(code).toContain("connectorId = 'bob-lost-studio'");
    expect(code).toContain("connector_id: connectorId");
  });

  it('preserva o retorno ao pareamento após o login Google', async () => {
    const auth = await source('../components/mod-center/auth.tsx');
    const route = await source('../routes/_authenticated/route.tsx');
    expect(route).toContain("sessionStorage.setItem('mod-center-studio-return'");
    expect(auth).toContain("sessionStorage.getItem('mod-center-studio-return')");
    expect(auth).toContain('window.location.replace(pending.target)');
    expect(auth).toContain('15*60_000');
  });

  it('revoga somente o token atual, inclusive depois de expirado', async () => {
    const code = await source('../lib/mod-center/studio-integration.server.ts');
    const start = code.indexOf('export async function revokeCurrentStudioIntegration');
    const end = code.indexOf('export async function verifyStudioIntegrationToken', start);
    const revoke = code.slice(start, end);
    expect(revoke).toContain('readSignedStudioToken(request)');
    expect(revoke).toContain('tokenMatches(stored, token)');
    expect(revoke).not.toContain('tokenLifetimeMs');
    expect(revoke).toContain(".delete()");
  });

  it('isola canais e mensagens pelo proprietário e canal selecionado', async () => {
    const code = await source('../lib/mod-center/studio-chat.server.ts');
    expect(code).toContain(".eq('user_id', userId)");
    expect(code).toContain(".eq('channel_provider_id', channel.provider_id)");
    expect(code).toContain("enforceStudioRate(userId + ':send', 12)");
    expect(code).toContain("enforceStudioRate(userId + ':moderate', 30)");
    expect(code).toContain("enforceStudioRate(userId + ':ingest', 60)");
    expect(code).toContain("enforceStudioRate(userId + ':' + channelId + ':youtube-poll', 30)");
  });

  it('mantém a entrega do token limitada ao popup autorizado e oferece cópia manual', async () => {
    const code = await source('../components/mod-center/connections.tsx');
    expect(code).toContain("studioTargetOrigin!==allowedStudioOrigin");
    expect(code).toContain("https://bob-lost-studio-staging.onrender.com");
    expect(code).toContain("event.origin!==allowedStudioOrigin");
    expect(code).toContain("event.data?.type!=='BOB_LOST_STUDIO_INTEGRATION_ACK'");
    expect(code).toContain('setStudioOneTimeToken(result.token)');
    expect(code).toContain('navigator.clipboard.writeText(studioOneTimeToken)');
  });
  it('abre a autorização Twitch/YouTube em uma tela dedicada e retorna ao Studio', async () => {
    const auth = await source('../components/mod-center/auth.tsx');
    const guard = await source('../routes/_authenticated/route.tsx');
    const route = await source('../routes/_authenticated/conexoes.tsx');
    const connections = await source('../components/mod-center/connections.tsx');
    expect(guard).toContain("params.get('studioPlatforms')==='1'");
    expect(auth).toContain("pending.target.includes('studioPlatforms=1')");
    expect(route).toContain("search.studioPlatforms==='1'");
    expect(connections).toContain('Conectar plataformas');
    expect(connections).toContain('BOB_LOST_STUDIO_PLATFORMS_CONNECTED');
    expect(connections).toContain('BOB_LOST_STUDIO_PLATFORMS_ACK');
  });

});
