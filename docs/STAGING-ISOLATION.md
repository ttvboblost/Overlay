# Homologação isolada (proposta, não publicar antes de provisionar)

## Evidência em 25/12/2026
- Há um único projeto Supabase acessível, `bob-lost-studio`. `studio-sync-v2` v12 e `studio-sync-staging` v5 usam o mesmo projeto e as mesmas tabelas de produção (usuários, sessões, salas, conexões e suporte). O legado `studio-sync` v20 está limitado a leitura pública.
- Render `bob-lost-studio-staging` usa `integration/unified-studio-mod-center-clips` com auto-deploy; `bob-lost-live-qa` usa outra branch e deploy manual. A branch ativa da homologação tem o trabalho Stripe de teste.
- A branch ativa permite fallback para a função staging no projeto de produção e para callback Google de produção. Rótulos [STAGING] não isolam sessões, salas, tabelas ou storage.
- O CI descartável usa Docker local, sem credenciais da nuvem, com duas contas sintéticas. Esse caminho é seguro para testar migrações e não replica dados pessoais.
- Ledger remoto: 11 migrações, com horários diferentes dos arquivos de Git. Não executar `db push` ou repair do histórico no projeto de produção.

## Gate desta PR
Preparado somente em branch isolada, sem merge/deploy. O servidor recusa subir no Render de QA sem `STUDIO_STAGING=true`, uma referência de projeto separado e URL HTTPS exata de `studio-sync-v2`. Callback Google deve voltar ao mesmo host QA. A configuração de produção continua intacta.

## Sequência de ativação (pendente aprovação e custo)
1. Criar projeto Supabase dedicado à homologação, sem copiar usuários, sessões, tokens, salas, arquivos, tickets ou dados reais. Não usar o projeto de produção nem dados de Stripe real. Confirmar organização e custo antes.
2. Recriar esquema a partir da lista revisada do CI descartável; não executar seed do proprietário real. Reconciliar migrações ausentes por inspeção de estrutura; validar RLS, permissões, buckets e duas contas sintéticas. Não aplicar migrations no banco de produção.
3. Deploy de `studio-sync-v2` revisada para o novo projeto, com o mesmo contrato de autenticação. Validar que a audiência Google corresponde ao cliente de teste e não à conta/configuração real; credenciais e segredo de sessão distintos. Configurar callback de teste, não alterar redirect de produção.
4. Em uma manutenção coordenada com a homologação Premium, configurar `STUDIO_STAGING=true`, `STUDIO_STAGING_SUPABASE_REF=<ref separado>`, `SUPABASE_SYNC_URL=https://<ref separado>.supabase.co/functions/v1/studio-sync-v2`, `GOOGLE_REDIRECT_URI=https://bob-lost-studio-staging.onrender.com/auth/google/callback`, segredo próprio, credenciais de teste. Não imprimir valores secretos.
5. Testar falha de configuração, 401 sem sessão, duas salas isoladas, OAuth Google e checkout/webhook Stripe em modo teste, sem live nem escrita no projeto de produção. Só então integrar esta proteção à branch ativa de homologação (não à main nesta etapa).
6. Quando o novo ambiente estiver validado e nenhum cliente depender da função antiga, avaliar desativação do staging compartilhado com autorização à parte. Nenhuma exclusão automática.
