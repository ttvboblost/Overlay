# Live Stream — homologação com dois aparelhos

Status: planejamento aprovado pelo usuário; implementação e testes ainda pendentes. Não habilitar em produção.

## Escopo

Moto G42: APK Android captura gameplay, compõe cenas e transmite uma única saída RTMPS ao Restream. Galaxy A01: Studio controla cenas, chat e comandos da transmissão na mesma conta. Preservar o funcionamento atual com Streamlabs e a URL da Web Source. Não implementar multistream direto nesta etapa.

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
- Envio RTMPS privado ao Restream e conferência de áudio/vídeo no destino.
- Troca de cenas, mute remoto confirmado, encerramento confirmado e fechamento da página de controle sem encerrar live.
- Falha de rede, reconexão, reinício do backend, comandos repetidos/atrasados e isolamento entre usuários.
- Teste de 30–60 minutos com jogo e roteamento de áudio reais, medindo aquecimento, quadros perdidos e continuidade em segundo plano.

Não declarar aprovação física, prazo garantido ou APK disponível antes de obter as respectivas evidências.
