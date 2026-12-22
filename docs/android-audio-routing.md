# Verificar a entrada de áudio no Android
A mesma seleção atende a gravação e à live neste aparelho. **Som do celular** é outra
fonte, capturada só quando selecionada e autorizada. O P2 pode aparecer como headset:
o Android reconhece a entrada, não o modelo analógico da mesa. A lista não usa
nomes retornados pelo Chromium. O envio independente ao Streamlabs fica na seção
**Envio ao Streamlabs • modo navegador** e não altera a rota nativa.

Com ADB já conectado ao Android, rode estes comandos antes de abrir o Studio:
```sh
adb shell setprop log.tag.BobLostAudio DEBUG
adb logcat -v time -s BobLostAudio:D
```
O Android usa a tag `BobLostAudio` sem colchetes no filtro. Os endereços de
dispositivos aparecem apenas no Logcat com esse nível habilitado. Não publique
endereços Bluetooth ao compartilhar logs. Ao terminar, volte para
`adb shell setprop log.tag.BobLostAudio INFO`.

Faça o teste no G42 com o BM800 ligado à V8:
1. Sem V8 ou microfone externo, abra **Áudio**. O microfone interno não é uma opção. Confira que só aparecem entradas ativas, sem alto-falante
   ou auricular. O log `GET_DEVICES_INPUTS` lista ID, tipo, nome, endereço e rótulo.
2. Plugue o USB ou TRRS sem fechar a tela. Observe a lista e
   `onAudioDevicesAdded`. Ligue **Selecionar automaticamente entrada USB ou P2** e confira USB
   antes de P2. Em Bluetooth, selecione a entrada manualmente.
3. Grave 15 segundos em **Só microfone**. Fale e mexa só no ganho da V8:
   a voz gravada deve acompanhar a mesa. Compare `preferredDevice.id` e
   `routedDevice.id` no log `recording` após a rota estabilizar.
4. Com a entrada externa indisponível, teste iniciar a gravação sem selecionar
   o interno: o vídeo deve gravar, mas o microfone fica silencioso até conectar
   uma entrada confirmada. Uma live sem uma entrada pedida disponível não inicia
   automaticamente sem microfone. Retire a V8 no meio da gravação. O log deve informar a remoção. Sem outra
   entrada cabeada, o microfone fica em silêncio até reconectar ou você escolher
   outra entrada. O microfone interno não aparece no seletor e nunca é usado.
5. Repita a troca em uma live de teste e confirme os mesmos IDs em `live`.
   Se escolher **Microfone + som do celular**, desligar a entrada externa não
   deve interromper o áudio de jogo já autorizado. Compare sempre a gravação
   ou a saída da live, não apenas o retorno no headset.

### Controles nativos do microfone

No Mixer, abra **Controles do microfone • Live e Gravação** para ganho, corte
de graves de 80 Hz, compressor e limitador. O medidor indica o microfone antes
do compressor e limitador, não o jogo. Os controles não precisam do Streamlabs.
Os filtros são opcionais e aplicados somente ao PCM da entrada confirmada,
antes da mixagem com o jogo. Cancelamento de eco e supressão de ruído só
ficam ativos se o Android os habilitar para a sessão de áudio; o painel informa
quando não há suporte ou quando a sessão não os ativou.
