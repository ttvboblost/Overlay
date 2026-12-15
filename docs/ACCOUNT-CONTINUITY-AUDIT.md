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


## Verificação somente leitura dos ambientes — 2026-12-15

### Studio / Supabase

O projeto Supabase de produção acessível está ativo e saudável. O schema público apresenta RLS habilitado nas tabelas consultadas. Contagens observadas (somente agregadas, sem leitura de conteúdo pessoal):

| Tabela | Registros |
|---|---:|
| studio_users | 1 |
| studio_rooms | 1 |
| studio_sessions | 11 |
| studio_connections | 2 |
| studio_support_tickets | 0 |
| studio_support_messages | 0 |

A checagem de segurança do Supabase retornou status completo e nenhum finding com severidade warning ou superior. Essas contagens são uma fotografia do momento; não provam sozinhas que todas as associações estão corretas. Não foram alterados dados.

### CLIPS / Render PostgreSQL

O workspace Render expõe uma instância disponível chamada `Bob-lost-clip-db`. Uma consulta read-only à instância retornou as tabelas de sistema, mas nenhuma tabela de aplicação no schema `public`. Ao mesmo tempo, os logs recentes do serviço CLIPS registram inicialização normal e um evento de criação de clip bem-sucedida associado a um usuário interno.

Isso é uma divergência que precisa ser resolvida antes de declarar continuidade de dados: o serviço pode estar apontando para outro PostgreSQL via `DATABASE_URL`, ou a instância consultada pode não ser a fonte de dados atualmente usada. A conexão do serviço está configurada por variável de ambiente; a integração Render disponibiliza apenas os nomes das variáveis, não seus valores. Não foi lido nem alterado qualquer segredo. **Não concluir que o histórico CLIPS está vazio.**

### MOD CENTER

O repositório confirma o uso de Supabase Auth e tabelas com escopo por UUID, mas o projeto de banco do MOD CENTER não apareceu na lista de projetos Supabase acessível nesta sessão. A continuidade real de UUIDs, mensagens, canais e vault ainda não pôde ser conferida diretamente no banco de produção.

### Conclusão da verificação

- Studio: fonte de dados identificada e contagens básicas confirmadas.
- CLIPS: instância PostgreSQL visível não corresponde, até prova em contrário, ao banco com dados usados pelo serviço; identificar a fonte real é gate obrigatório.
- MOD CENTER: banco de produção não está visível na conexão Supabase atual; precisa ser auditado pela integração/projeto Lovable correspondente.
- Nenhuma migração, escrita em banco, troca de segredo, alteração OAuth ou deploy foi executado.


## Política de acesso público com autenticação — decisão do proprietário

O produto é aberto para cadastro público, mas o painel não é anônimo. Qualquer pessoa pode iniciar o acesso com Google; no primeiro login, uma conta individual é provisionada automaticamente após validação do ID token, audiência, emissor, e-mail verificado e identificador Google estável. Novos usuários recebem o papel `user` e uma sala privada própria. A conta proprietária existente mantém seu papel e seus vínculos. Contas desativadas continuam bloqueadas e o vínculo de um Google subject existente não pode ser substituído por outro.

A autenticação protege o painel, as APIs e os dados de cada usuário. Somente a projeção pública de saída de cada sala continua sem login para o OBS/Streamlabs. O acesso público ao cadastro não concede acesso a salas, conexões, assets ou credenciais de terceiros.


### Confirmação adicional de propriedade — 2026-12-15

Consultas agregadas somente leitura confirmaram que a única conta existente está ativa e tem papel `owner`; a única sala existente tem proprietário associado e há um único proprietário distinto. Nenhum endereço de e-mail ou conteúdo de sala foi retornado na consulta. Isso confirma a base atual do proprietário sem alterar seus registros.

A configuração Render do CLIPS contém a variável `DATABASE_URL` (o valor não foi lido). O código executa `initializeDatabase()` e só inicia o servidor após a inicialização do PostgreSQL concluir com sucesso; essa inicialização cria as tabelas `users`, `twitch_accounts`, `api_keys`, `clips` e a tabela de sessões. Como a instância Render visível consultada não apresenta essas tabelas, ela não corresponde ao destino efetivo de `DATABASE_URL`, ou há uma divergência de instância/destino. O valor da URL e credenciais não foram acessados. A identificação exata do destino continua pendente antes de qualquer movimentação de dados.
