# Validação: câmera e retorno da transmissão no Android

- **Composição da cena** é uma representação dos elementos, não o vídeo publicado.
- **Retorno da transmissão** é uma amostra silenciosa da saída do encoder deste aparelho. É opcional, fica somente no aparelho e não abre outra câmera, gravação, conexão ou encoder. Não prova a chegada ao destino. Para validar a entrega, use o player do destino.
- Em **Tela inteira**, o Android compartilha o que estiver visível, inclusive a interface do Studio. A amostragem não muda o modo de captura.

## Teste no G42 e no A01

1. No Moto G42, escolha **Tela → Facecam da live → Deste celular · frontal**. Autorize a câmera pelo Android e selecione a captura de tela. Em um destino de teste que você controla, confira o jogo com a câmera visível, inclusive após trocar de cena no A01. Repita com a traseira.
2. Em uma live de teste nativa no G42, volte à aba **Live Stream** e toque **Mostrar retorno**. Confira que o quadro mostra a saída atual, sem tocar áudio. Saia da aba, confirme que a amostragem para e que a live continua. Ao voltar, a prévia deve permanecer desligada até outro toque.
3. Confirme que negar a permissão não liga a câmera, que **Desligar facecam** não interrompe a live e que pressão de memória não inicia outro encoder.
4. No Deck, teste cada player com uma live realmente ativa e que permita incorporação: Twitch e YouTube, um de cada vez, no A01 e G42. Confira se o botão Play funciona, se começa sem retorno de áudio e se uma recusa do provedor aparece como erro de player, não como canal offline.
5. Encerre a live e confirme que os players saem do estado de live e que o retorno local não guarda o último quadro.
