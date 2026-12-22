# Faixas de áudio por destino — integração em preparação

Os seguintes componentes já têm testes isolados: mixagem PCM em duas saídas, formatação do corpo Enhanced RTMP para AAC na faixa secundária, e comando autenticado do Deck que corta só música. Nenhum deles habilita entrega multifaixa sozinho. A interface só mostra o controle remoto quando o transmissor confirma o barramento durante o heartbeat. A captura e publicação atuais continuam sendo o caminho legado.

| Saída | Mix |
| --- | --- |
| Twitch ao vivo (faixa principal) | Voz externa + jogo + call P2 + fonte dedicada de música, se habilitada |
| Twitch VOD (faixa secundária) | Voz externa + jogo + call P2 |
| YouTube ao vivo e gravação limpa | Mesmo PCM da faixa VOD, sem música |

## Requisitos antes de habilitar

- O app não pode remover música que já chegou misturada na entrada P2 ou no áudio do jogo. A fonte dedicada deve alimentar só o barramento musical, sem retornar pelo P2, pelo mic ou pela captura do Android. O modo legado captura, entre outros, `USAGE_MEDIA`; um modo com garantia de áudio limpo deve isolar a captura do jogo por fonte/aplicativo ou não anunciar essa garantia. Se uma música estiver dentro do próprio jogo, desligue-a nas configurações do jogo.
- Confirmar USB e P2 como duas rotas simultâneas independentes no G42. P2 só pode indicar ATIVA com entrada de call selecionada e encaminhada de fato. Não tentar capturar a saída interna do Discord como se fosse uma entrada P2, nem mudar o modo de comunicação. Mantenha a checagem da rota USB em cada bloco; se a entrada call cair, não use o mic interno, e se USB cair a voz não pode migrar para o P2 reservado à call.
- Preservar o vídeo único e duas codificações AAC sincronizadas: limpa para YouTube/VOD/gravação, completa para Twitch. O cliente RTMP do RootEncoder 2.8.2 expõe só `sendAudio(ByteBuffer, BufferInfo)` e usa um único packetizador AAC por conexão. Ele não aceita bytes FLV já muxados, não tem ID de faixa público e não pode receber uma segunda publicação para a mesma chave em substituição. Não usar reflexão ou relaxar a validação TLS. Uma adaptação de transporte precisa despachar as faixas em uma única conexão Twitch, reemitir configurações AAC após reconectar e manter a fila limitada.
- Validar captura, mux e reconexão com sinais de teste distintos em voz/call/música, sem expor chaves. Provar que a música aparece só na live autorizada da Twitch, não no VOD, YouTube nem gravação limpa; testar os clipes separadamente. Cortar só a música no Deck não altera áudio que já saiu nem clipes já gerados. A faixa VOD não substitui licença de transmissão da música.
- Validar retirada da V8 e do P2 separadamente, sem mudança na voz, jogo, chamada ou retorno local que não corresponda ao dispositivo retirado. Conferir live + jogo no G42, comando pelo A01, falha isolada de um destino e reenvio dos cabeçalhos ao reconectar.

## Ligação confirmada para a próxima verificação

O A01 envia Discord e Spotify pelo mesmo P2 para a V8, e o G42 recebe a mistura física por um único
USB. Não verificar duas entradas simultâneas no G42 neste setup. O log `BobLostAudio` confirma USB,
mas não confirma presença de uma call independente nem ausência de música analógica. A interface
exige declaração explícita de que esse sinal não traz música antes de habilitar o modo limpo.
Música local de monitoramento e o WAV autorizado do Studio são diferentes: o botão corta só o WAV
no público, não o Spotify do usuário nem qualquer áudio que já esteja no P2. Um app de Android não
consegue redirecionar arbitrariamente o áudio de outros aplicativos, e a captura do sistema não
capta voz de chamadas. Para a primeira verificação em aparelho use voz/call sem Spotify no USB e
uma fonte musical de teste separada; depois confirme que o botão não mexe na call.
