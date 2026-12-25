# Studio Live Stream: implantação controlada

A aba Live Stream é opcional. Sem a variável de rollout, não aparece na Home nem no Deck, a API não monta e o Android não inicia câmera, microfone, projeção, encoder ou serviço da live. A navegação regular, Google OAuth, Mixer/V8, Clips, Deck e links do Streamlabs continuam no fluxo atual. O teste separado da #104 permanece separado e não tem convite, credenciais, schema ou backend reaproveitados aqui.

## Habilitação (não executada)

- Só no Studio canônico em HTTPS, com `RENDER_EXTERNAL_URL=https://bob-lost-studio.onrender.com` e Edge Studio v2 canônico. Não usar no staging.
- Configurar `BLS_STUDIO_NATIVE_LIVE_ROLLOUT=1` e `BLS_STUDIO_NATIVE_LIVE_SUBJECTS` com subjects Google verificados das contas piloto, separados por vírgula. Ausência de ambiente correto ou de piloto mantém desligado. Não publicar identificadores da conta.
- Autenticação utiliza a sessão do Studio existente; servidor valida sessão/conta para Live, com validação compartilhada de no máximo 5 segundos. O Deck do segundo aparelho não abre captura.
- Apenas uma saída **RTMPS** por transmissão; sem multistream ou fallback ao transporte sem proteção. RTMPS verifica cadeia e hostname. Continuam disponíveis destinos RTMPS personalizados, inclusive via intermediário compatível.
- Este é o mesmo ID de aplicativo Studio. O APK debug de CI não substitui um APK instalado com assinatura diferente. Não gerar chave nova; um teste de atualização em dispositivo exige a assinatura já autorizada e versionamento compatível.
- Antes de abrir ao piloto: testar o APK e servidor alinhados no Moto G42 e A01 com destino privado, cenas, áudio, mute, encerramento e reconexão; manter Streamlabs como rota de retorno. Medir desempenho além do ensaio histórico de 20–25 minutos, inclusive calor/uso real. V8/Mixer não são tratados como filtros do encoder nativo.
- A prévia da aba mostra a composição estática e não prova a saída ao vivo: câmera e widgets são representados por marcadores; não há som, captura nem WebView secundária. Fora da aba ela é removida do DOM.
- Desabilitar o rollout remove a porta de entrada e controles remotos; não é botão de emergência para parar encoder em execução. Encerrar localmente no transmissor antes de reconfigurar o servidor. Se houver perda de telemetria o Deck mostra estado desconhecido.

## Aviso de atualização para APKs que já estão instalados

O próprio Studio consulta a versão instalada pelo plugin App já existente no Android. Em conta autenticada, o aviso só aparece na página inicial se houver uma versão mais nova, com ação voluntária. Não instala nada, não pede permissão de instalação, não força recarga e se oculta quando a live nativa assume os dispositivos. Não afeta o aviso do PWA.

Só habilitar a configuração depois de uma release realmente distribuída pelo canal oficial, verificada com o mesmo certificado do APK instalado para `com.boblost.studio` e `versionCode` maior. `BLS_STUDIO_ANDROID_RELEASE_VERIFIED=1` é uma confirmação do operador **após** verificar com `apksigner` os dois APKs, não é verificação criptográfica automática do binário no servidor. Informar `BLS_STUDIO_ANDROID_RELEASE_BUILD` (código numérico), `BLS_STUDIO_ANDROID_RELEASE_VERSION` (x.y.z), `BLS_STUDIO_ANDROID_RELEASE_SIGNER_SHA256` e `BLS_STUDIO_ANDROID_RELEASE_URL`. URLs permitidas: ficha exata desse pacote no Google Play ou o APK assinado da release `studio-vx.y.z` do repositório oficial. Artefatos debug, AAB sem assinatura e links de Actions não disparam aviso. Sem configuração completa e verificada, o aviso fica desligado. Se a assinatura anterior não estiver disponível, não publique como atualização.

## Piloto: Modo competitivo no Moto G42

O modo é opcional, fica desligado por padrão e só aparece no Android que anuncia suporte ao selecionar **Tela**. Usa 480p30 e o codificador H.264 por hardware, sem fallback de vídeo por software. O app não carrega o WebView de overlay nem mantém aberta a câmera web do G42; o jogo e o microfone continuam selecionáveis e o Deck do A01 mantém mudo e encerramento. Não altera cenas, links ou a transmissão padrão. Não inclui câmera, widgets, QR ou alertas visuais durante a captura competitiva. Se o encoder de hardware recusar, não inicia o modo em software. Não muda a resolução nem os controles do jogo.

Primeiro teste no G42: feche os apps extras, deixe o A01 no Deck e compare (1) Valorant sem live, (2) Studio no modo competitivo e (3) Streamlabs/Studio normal com o mesmo jogo, gráfico, rede, brilho e condições térmicas. Use 480p30 nos dois transmissores para comparar custo; compare com o padrão 720p30 somente como segundo teste, quando a estabilidade a 480p30 estiver comprovada. Em cada transmissão jogue 25–30 minutos. Observe a fluidez local separadamente das quedas de quadro no vídeo, aviso de RAM/calor, qualidade do áudio e tempo para encerrar pelo A01. Não declare ganho de desempenho sem medições no aparelho.
