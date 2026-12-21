# Live Stream — homologação com dois aparelhos

Status: código/APK da PR #104 apenas em rascunho. A validação física ainda não foi feita. Não habilitar em produção.

## Escopo

Moto G42: APK Android captura gameplay, compõe cenas e transmite uma única saída RTMPS a um destino configurável (por exemplo, Restream). Galaxy A01: Studio controla cenas, chat e comandos da transmissão na mesma conta. Preservar o funcionamento atual com Streamlabs e a URL da Web Source. Não implementar multistream direto nesta etapa.

## Controles no Deck + Chat

Preservar botões existentes. Acrescentar status real do transmissor, Encerrar live com confirmação e controles de microfone do transmissor claramente separados do microfone local. Reconectar deve ser habilitado apenas em estado compatível. Fechar a página do controle não encerra a transmissão. Permissões Android e consentimento de captura são realizados no G42; o A01 não pode contorná-los.

## Contrato remoto obrigatório

Vincular comandos ao usuário autenticado e à sessão específica do transmissor, com identificação única, validade curta, confirmação de execução e deduplicação. Rejeitar comandos entre contas, comandos expirados e comandos de uma sessão anterior. Não transportar chaves RTMP pelo canal de controle ou estado público da cena. Evitar dois controladores de áudio independentes sobre a mesma voz.

Encerrar solicitado não significa encerrado: mostrar pendência até confirmação do serviço Android. Uma sessão sem telemetria deve aparecer como estado desconhecido/desconectado, nunca como parada confirmada. Recuperação do backend não deve interromper envio RTMPS saudável nem repetir comandos antigos.

## Segurança visual e áudio

Não remover uma overlay opaca para liberar memória expondo a câmera. Sob pressão, manter composição segura ou parar a transmissão com erro explícito. O áudio nativo não herda filtros Web Audio automaticamente: identificar controles realmente implementados. Monitoramento da própria live desligado. Microfone e áudio interno precisam de estados distintos; não ativar o microfone do A01 implicitamente.

## Validação antes de usar em live

- Compilação Android, lint e testes automatizados dos comandos e permissões.
- APK instalado no G42; captura autorizada localmente; A01 autenticado na mesma conta.
- Envio RTMPS privado a um destino de teste configurado e conferência de áudio/vídeo no destino.
- Troca de cenas, mute remoto confirmado, encerramento confirmado e fechamento da página de controle sem encerrar live.
- Falha de rede, reconexão, reinício do backend, comandos repetidos/atrasados e isolamento entre usuários.
- Teste de 30–60 minutos com jogo e roteamento de áudio reais, medindo aquecimento, quadros perdidos e continuidade em segundo plano.

Não declarar aprovação física, prazo garantido ou APK disponível antes de obter as respectivas evidências.

## Homologação temporária separada, sem Google

- Usar somente `https://bob-lost-live-qa.onrender.com`, uma única instância Render, branch de rascunho #104. Não reconfigurar produção ou o staging antigo. O APK `com.boblost.studio.homolog` abre esse endereço e usa o mesmo host na tela offline. No A01, abrir o mesmo endereço no navegador.
- Projeto QA dedicado, sem importar cenas, contas ou credenciais de produção. Aplicar o bootstrap e as migrações autorizadas pelo harness `scripts/qa/ephemeral`, nunca o seed de proprietário real. Implantar `studio-sync-v2` nesse projeto com o gateway delegando as sessões ao Edge, como no harness.
- No bundle **somente do projeto QA**, substituir a constante `temporaryQaBinding` no módulo de mesmo nome por `{ projectRef: "<ref QA>", publicKey: "<chave pública Ed25519 SPKI DER em base64>" }`. Não enviar segredos ao Edge. Sem esse vínculo não existe emissão de sessões de QA.
- No Render QA: `STUDIO_STAGING=true`, `BLS_NATIVE_LIVE_ENABLED=1`, `BLS_QA_AUTH_MODE=temporary`, `STUDIO_STAGING_PROJECT_REF`, `SUPABASE_SYNC_URL=https://<ref QA>.supabase.co/functions/v1/studio-sync-v2` e um `SESSION_SECRET` exclusivo. Configurar `BLS_QA_SIGNING_KEY` com a chave **privada** correspondente (PKCS#8 DER em base64), `BLS_QA_INVITE_SHA256` com o SHA-256 em hex de um código randômico de 64 caracteres hex e `BLS_QA_INVITE_EXPIRES_AT` com o prazo ISO UTC de até 24 horas. Não incluir credenciais Google, chave de handoff remoto ou chave Clips. Nunca enviar a privada ou o código por URL, log, ambiente público ou APK.
- O mesmo código abre a mesma conta sintética e a mesma sala, mas cada aparelho recebe uma sessão própria. O código expira no prazo definido e as sessões em até quatro horas, nunca depois do convite. Para encerrar o ensaio antes do prazo, desligar o acesso do serviço QA; não usar chaves/canais públicos para testar. Use um destino RTMPS privado de teste e compare captura, áudio e controles nos aparelhos.

O teste em navegador e o APK compilado não equivalem a aceitar uma live real. Sem projeto isolado ou confirmação de vínculo do Edge, manter Live desabilitada.
