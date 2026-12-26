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

## Retenção de sessão (ensaio #84)

Job independente: `bash scripts/qa/ephemeral/run.sh retention`. O relógio da classificação é fixo; a Edge Function atual valida as sessões reais da fixture.
O DELETE ensaiado fica entre BEGIN e ROLLBACK e restringe os hashes a oito
sessões sintéticas conhecidas. Verifica ausência de dependências inesperadas,
preserva as duas contas e seus projetos, conexões e solicitações, e confirma
a restauração das sessões e a idempotência. Não é executor de limpeza, não
instala um agendamento e não lê/apaga dados do projeto hospedado. Consulte
`docs/session-retention-rehearsal.md` para o limite do teste e as etapas futuras.

## Cobertura recuperada da PR #103

O modo accounts preserva os testes atuais e agrega tentativas negativas de salas, mídia, conexões e administração entre duas contas, sessão expirada, conta inativa, revogação e projeção de campos privados persistidos.

O modo restore inicia outro ambiente descartável, em job separado. Usa pg_dump apenas de quatro tabelas com duas contas fictícias, apaga somente essas fixtures e restaura o snapshot em memória. Na mesma transação, revoga todas as sessões restauradas e cria novas sessões fictícias antes de testar leituras: uma revogação posterior ao snapshot não pode ressuscitar acesso. Não executa TRUNCATE, não lê credenciais, não guarda o backup nem usa dados hospedados. É um ensaio de ida e volta do banco local, não um procedimento de recuperação real: não inclui Storage, Clips, anexos, logs, nem replay de exclusões posteriores. Para recuperação real, reconciliar revogações e exclusões antes de liberar acesso e testar os objetos do Storage em separado.

Para executar o segundo modo localmente em host explicitamente descartável:
```sh
STUDIO_QA_ALLOW_LOCAL=1 STUDIO_QA_MODE=restore bash scripts/qa/ephemeral/run.sh
```
