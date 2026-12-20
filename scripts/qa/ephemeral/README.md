# Homologação efêmera do Studio (P0)

Porta apenas o conceito de banco descartável da PR #87 para o Studio atual. Não
instala APK, não usa o staging antigo nem altera o código de produção. A suíte
usa a Edge Function atual `studio-sync-v2` e um conjunto explícito das migrações
do repositório, sem a migração que cadastra o proprietário real.

O teste cria duas sessões sintéticas de usuário comum no banco inicialmente
vazio, sem Google OAuth. A e B criam suas próprias salas e conexões pelos
endpoints usuais. Cada um grava e relê sua cena e sua ordem de Deck; o teste
também confere a projeção normal da Web Source. Uma segunda gravação de A
não altera a leitura de B. Revogar A não derruba B. Verificações iniciais de
banco cobrem RLS, privilégios diretos e buckets esperados.

As verificações negativas tentam ler e alterar a sala, mídia e conexões de B
usando A, e vice-versa; conferem bloqueios administrativos e ausência de sessão.
Uma edição com ID de conexão de outro usuário só pode criar uma conexão própria,
conforme o contrato atual de recuperação, sem alterar a conexão original.
Também são verificadas sessões expiradas, conta inativa, gravação após revogação
e a remoção de campos privados da projeção pública.

O ensaio de restauração faz `pg_dump` somente das quatro tabelas de fixtures,
mantém o SQL em memória, esvazia essas tabelas no banco local descartável e restaura
com `psql`. Depois relê sessões, cenas e conexões pela Edge Function. Não exporta
artefatos e não representa um backup recuperável do banco de produção ou das mídias.

A execução automática é apenas em pull requests pertinentes para `main`,
em runner hospedado do GitHub, com token de leitura, checkout sem credenciais
persistidas, sem segredos e sem deploy. Use **[skip preview]** no título ao
abrir o PR de QA para não solicitar preview do Render. Não use staging antigo
como evidência de aceite. O script exige socket Docker local, constrói um
projeto de nome aleatório num diretório temporário com ambiente limpo, chama
a API apenas no loopback e destrói o banco descartável ao sair.

Para um host **descartável** com Docker local, Node 22 e Supabase CLI 3.7.0:
```sh
STUDIO_QA_ALLOW_LOCAL=1 bash scripts/qa/ephemeral/run.sh
```
Não usa login do Supabase nem aceita URL de banco. Se Docker local não estiver
disponível, rode somente a checagem de sintaxe:
```sh
bash -n scripts/qa/ephemeral/run.sh
node --check scripts/qa/ephemeral/accounts.mjs
```

Um resultado verde não representa login Google real, OAuth Twitch/YouTube,
pareamento com dois aparelhos, Streamlabs/V8, bots autenticados, backup do
banco existente nem deploy de homologação persistente.

