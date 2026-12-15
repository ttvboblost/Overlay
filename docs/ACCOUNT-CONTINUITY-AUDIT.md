# BOB LOST STUDIO — auditoria de continuidade de contas

Data: 2026-12-15

## Decisão de consolidação

A prioridade aprovada pelo proprietário é manter as mesmas contas e os dados operacionais associados. A preservação integral do histórico de commits Git não é requisito para a consolidação. Os três repositórios originais devem permanecer disponíveis como referência/rollback até a validação final.

**Não confundir histórico Git com histórico do produto.** Histórico de clips, mensagens, canais, eventos, preferências, conexões OAuth, sessões e chaves de bot são dados de produção e não podem ser descartados nem recriados.

## Identidade e fonte de verdade por módulo

### Studio
- Provedor de login: Google OAuth.
- Identidade persistente: e-mail normalizado em `studio_users.email`, associado ao identificador imutável `google_sub`.
- Autorização: `studio_users.is_active` e `role`.
- Sessões: `studio_sessions`, com hash do token, validade e revogação.
- Salas: `studio_rooms.owner_email`; conexões por usuário em `studio_connections`.
- Regra: preservar os registros, `google_sub`, sala/chave e associações existentes. Não recriar owner nem reatribuir salas durante a consolidação.

### MOD CENTER
- Provedor de login: Google OAuth através do Supabase/Lovable Auth.
- Identidade persistente: UUID do usuário Supabase Auth. Tabelas de workspace, canais, mensagens, eventos e preferências são isoladas por `user_id`.
- Conexões Twitch/YouTube são credenciais OAuth vinculadas ao UUID do usuário; tokens/credenciais são armazenados no vault/registro criptografado do projeto.
- Regra: manter o mesmo projeto Supabase, UUIDs, RLS, tabelas, conexões e histórico. Não criar um novo projeto Supabase nem importar os usuários como novos UUIDs.

### CLIPS
- Provedor de login: Twitch OAuth.
- Identidade persistente: `users.id` interno, vinculado a `twitch_accounts.twitch_user_id` (ID estável da Twitch).
- Histórico de clips e chaves API pertencem a `users.id`; sessões ficam no PostgreSQL.
- O fluxo atual tenta primeiro localizar a Twitch já vinculada. Para contas antigas sem vínculo Twitch, usa somente o e-mail verificado retornado pela Twitch para associar a conta antiga. Se o usuário já tiver outra Twitch vinculada, o fluxo bloqueia a associação para evitar mistura de dados.
- Regra: manter o PostgreSQL, IDs internos, IDs Twitch, clips, hashes de API keys e sessões existentes. Não recriar usuários nem emitir chaves novas durante o corte.

## O que "mesma conta" significa na arquitetura atual

Studio e MOD CENTER usam Google, mas pertencem a projetos/bancos distintos e têm IDs internos diferentes. CLIPS usa Twitch OAuth e possui seu próprio ID interno. Portanto, o mesmo e-mail não torna automaticamente esses três registros uma única identidade técnica.

A consolidação do código deve manter cada fonte de verdade e as associações já existentes. Uma camada futura de identidade unificada pode mapear as identidades Google/Twitch, mas só deve ser implementada com vínculo explícito e verificado; nunca por comparação de nomes de usuário ou por e-mail não verificado.

## Estratégia segura

1. Manter os três bancos/projetos de produção e suas contas como estão.
2. Integrar os módulos por APIs autenticadas, usando vínculo por usuário e escopos mínimos.
3. Não copiar dados para um banco novo enquanto não houver inventário, reconciliação por identificadores estáveis, contagens antes/depois e plano de rollback.
4. Preservar as chaves de bot já distribuídas; não rotacionar nem recriar chaves no processo.
5. Testar com a conta proprietária e contas de teste autorizadas, verificando que cada usuário só vê seus próprios dados.
6. Antes do corte, conferir contagens e amostras de clips, mensagens, canais, eventos, preferências, conexões e salas em cada fonte.
7. Manter os serviços antigos ativos até o aceite funcional e a confirmação de continuidade.

## Limites desta auditoria

Esta é uma auditoria de código e esquema. Não foi feita leitura de linhas de produção, contagem de usuários, migração de banco, alteração de OAuth, troca de segredo ou deploy. A continuidade dos registros só poderá ser declarada depois de comparar os dados reais nas fontes de produção e executar os testes autenticados.
