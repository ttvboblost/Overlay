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

## Pré-requisitos para abrir o APK de teste nos dois aparelhos

1. **Infraestrutura exclusivamente de QA:** projeto Supabase novo/descartável, sem cópia de banco, usuários, chaves, cenas ou mídia de produção e sem reutilizar o projeto Clips. Inicializar o schema com `scripts/qa/ephemeral/bootstrap.sql` e a lista explícita de migrações do `run.sh`; não aplicar o seed do proprietário de produção. Implantar apenas `studio-sync-v2` da mesma revisão da PR no projeto QA; a função usa suas sessões próprias (configuração de gateway equivalente à do harness QA).
2. **Login exclusivo de QA:** cliente Google OAuth separado, modo de teste e somente e-mails de teste autorizados, com callback exato `https://bob-lost-studio-staging.onrender.com/auth/google/callback`. No Edge QA configurar `BOB_LIVE_QA_PROJECT_REF`, `BOB_LIVE_QA_GOOGLE_CLIENT_ID` e `BOB_LIVE_QA_TEST_EMAILS` (uma lista de 1 a 10 e-mails, separada por vírgulas). Não copiar segredos. A função confirma o próprio projeto e audiência sem expor os e-mails.
3. **Render staging (sem alterar produção):** revisão exata da #104, uma instância, host de staging acima, `STUDIO_STAGING=true`, `STUDIO_STAGING_PROJECT_REF` igual ao projeto QA, `SUPABASE_SYNC_URL=https://<projeto-qa>.supabase.co/functions/v1/studio-sync-v2`, `GOOGLE_REDIRECT_URI` com o callback exato, `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` somente de QA e `SESSION_SECRET` novo e exclusivo com pelo menos 32 caracteres. Não configurar `STUDIO_HANDOFF_SIGNING_KEY` ou `BOB_LOST_CLIPS_API_KEY`. O handoff de QA é local à instância; se o processo reiniciar durante o login, inicie um login novo.
4. **Habilitação:** só então usar `BLS_NATIVE_LIVE_ENABLED=1` no staging. O servidor recusa iniciar com configuração incompleta, projeto reservado, ou se a função Edge não confirmar o projeto e o cliente de QA. O APK debug assinado `com.boblost.studio.homolog` e sua tela offline usam apenas o host QA; o retorno Google usa o esquema desse APK, não o app de produção. No A01, abrir o mesmo staging no navegador com a mesma conta de QA. Não copiar conexões do Studio de produção.
5. **Ensaio real:** usar chave de um destino RTMPS de teste (um por sessão, sem destinos nem canais públicos vinculados). No G42 iniciar com consentimento local; no A01 confirmar cena, mute, confirmação de término e voltar da desconexão. Encerrar e medir imagem, voz e estabilidade. A API e o APK compilado não provam captura, latência, temperatura, compatibilidade do A01 ou transmissão estável.

Se não houver um projeto QA dedicado, manter a função desligada. Os testes descartáveis de CI e o modo sem rede não equivalem a um ambiente de aceite para dois aparelhos.
