# Áudio e multistream no Studio Android

O seletor do APK compatível permite combinar YouTube, Twitch, Kick e todos os perfis RTMP
disponíveis. Com mais de um destino, o Android compartilha vídeo H.264 e áudio AAC limpo
entre conexões com estado, fila e reconexão independentes. Cada conexão aumenta o upload
total aproximadamente pelo bitrate da transmissão, além da sobrecarga da rede. Não há
um limite de dois destinos; continua valendo o limite de cadastro de 16 perfis
personalizados. RTMP sem TLS exige consentimento no início da live.

A configuração de áudio não depende do destino escolhido. Habilite o modo limpo apenas
depois de confirmar que o USB da V8 não traz música já misturada. A call do A01 chega
pelo P2 da V8 e segue no mesmo sinal USB que o microfone; não existe uma segunda rota
P2 para conferir no G42.

| Destino | Em modo limpo ou faixa VOD separada |
| --- | --- |
| Twitch direta compatível | Faixa primária com jogo, USB e WAV dedicado quando ativado, mais AAC secundário sem WAV no modo VOD |
| YouTube | Uma faixa de áudio sem o WAV |
| RTMP personalizado de retransmissão | Uma faixa de áudio sem o WAV, mesmo quando o serviço distribui para Twitch e YouTube |

Um perfil personalizado que aponta para um endpoint Twitch direto conhecido via RTMPS
pode usar o mesmo tratamento da Twitch. Para um retransmissor genérico, o Studio não
presume como o serviço usa faixas adicionais. A saída fica sem o WAV do Studio. Com
um WAV dedicado, **Sem música (manter call)** afeta só o WAV das faixas principais
compatíveis, não a call, o microfone nem o headset. A faixa VOD não substitui licença.

## Validação em aparelhos e plataformas

- No G42, conferir `adb logcat -v time -s BobLostAudio`, rota USB solicitada/real e
  `usbVoiceConfirmed=true`. O log não comprova call separada nem ausência de
  música já misturada pela V8.
- Comparar ao vivo na Twitch, VOD, clipe e YouTube usando voz/call e WAV distinguíveis.
  Pausar música que entra pelo P2 antes do teste. Escutar a call após cortar o WAV.
- Confirmar RTMP de retransmissão sem WAV em ambas as plataformas; derrubar um
  destino de teste e conferir que os outros continuam enviando, sem trocar captura
  ou rota. Testar também o upload agregado durante a partida.
