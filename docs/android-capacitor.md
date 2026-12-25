# Bob Lost Studio para Android

O projeto Capacitor 8 usa o identificador `com.boblost.studio` e carrega o Studio de https://bob-lost-studio.onrender.com. É necessária conexão com a internet. O atualizador PWA continua ativo no navegador e fica desativado no aplicativo.

## Compilar

Use Node 22 ou superior, Java 21 e Android SDK 36. Na raiz do repositório, execute os comandos abaixo. Use a main revisada ou o ZIP de um commit aprovado; a branch histórica `feat/android-capacitor` não acompanha automaticamente a main. A compilação e assinatura final são feitas no Android Studio.

```sh
npm ci --ignore-scripts
npm test
node scripts/android/prepare-android.mjs
npx cap sync android
cd android
./gradlew --no-daemon assembleDebug
```

Abra a pasta android no Android Studio. O GitHub Actions guarda o APK de depuração por 14 dias. Para uma distribuição permanente, use uma chave de assinatura de lançamento controlada pelo responsável pelo aplicativo.

## Login e conexões

O navegador abre a autorização. Os provedores continuam enviando o retorno aos endereços HTTPS do Studio.

- https://bob-lost-studio.onrender.com/auth/google/callback
- https://bob-lost-studio.onrender.com/auth/platform/twitch/callback
- https://bob-lost-studio.onrender.com/auth/platform/youtube/callback
- https://bob-lost-studio.onrender.com/auth/clips/callback

O app recebe um código aleatório pelo fragmento de `com.boblost.studio://oauth/callback`. O servidor exige o cookie HttpOnly da WebView que iniciou a operação. Cada código vale por 60 segundos e pode ser usado uma única vez. A autorização inicial do Google e a operação Android expiram em 15 minutos. Twitch, YouTube e Clips mantêm seus próprios prazos. Depois de abrir o navegador, um cookie HttpOnly criptografado permite retomar a autorização após reinício do servidor enquanto SESSION_SECRET permanecer estável. O Render assina as solicitações à função studio-native-handoff com a chave Ed25519 STUDIO_HANDOFF_SIGNING_KEY (PKCS#8 em base64). A função usa a chave pública correspondente. Aplique a migração native_handoffs antes de ativar essa integração. O banco recebe apenas hashes e conteúdo criptografado, valida o prazo e consome o código atomicamente. Registros vencidos são removidos na operação seguinte. Uma falha do serviço compartilhado interrompe a tentativa sem recorrer ao armazenamento local. Sem a chave configurada, o modo local de desenvolvimento usa memória e não sobrevive a reinícios. A inicialização registra o resultado de uma verificação com dados aleatórios.
 
## Validação no aparelho

1. Entre com Google, volte ao Studio e confira a sala da sua conta após fechar e reabrir o app.
2. Em Conexões, autorize Twitch, YouTube e Clips com a mesma conta Google do Studio. Verifique também o cancelamento.
3. Com uma live ativa, compare Deck e MOD CENTER por mais de 30 segundos. Confirme que a reprodução continua e que o chat corresponde ao canal selecionado.

## Versão e assinatura de distribuição

Antes de executar `node scripts/android/prepare-android.mjs`, defina `BLS_VERSION_CODE` e `BLS_VERSION_NAME` no ambiente do build para substituir os valores do projeto. Em uma atualização, informe também `BLS_PREVIOUS_VERSION_CODE` com o código da última versão distribuída. O preparo rejeita um código igual ou inferior ao informado. Exemplo fictício para uma atualização de 7 para 8 em Bash

```bash
BLS_PREVIOUS_VERSION_CODE=7 BLS_VERSION_CODE=8 BLS_VERSION_NAME=1.2.3 node scripts/android/prepare-android.mjs
```

Sem essas variáveis o preparo mantém a versão existente. Em 25/12/2026, a release pública confirmada era 1.0.14 (versionCode 15); o projeto foi preparado com 1.0.15 (versionCode 16), não publicado. Antes de assinar, confirme o build real instalado em cada aparelho, inclusive candidatos privados. Se qualquer build já for 16 ou maior, ajuste para um código superior e escolha a versão correspondente. O ZIP exportado inclui build-info.json com versão e commit fonte; o CI compara a versão do APK debug com esse manifesto. O GitHub Actions continua gerando um APK de depuração e um AAB sem assinatura de distribuição.

Para assinar, use o assistente Generate Signed Bundle / APK do Android Studio na máquina de confiança. Confirme a identidade com.boblost.studio, o canal de instalação e o certificado de assinatura ou upload aplicável antes de prosseguir. Mantenha a chave, as senhas e as respectivas cópias de segurança fora do projeto e do ZIP. A verificação de exportação cobre nomes e padrões conhecidos e não substitui a revisão do pacote. Para distribuição por APK, verifique o certificado do APK com apksigner e compare com a versão anterior. Para AAB, verifique a assinatura com jarsigner e o certificado de upload esperado. Guarde os hashes SHA-256 dos pacotes verificados.

## Verificação antes de atualizar sem desinstalar

No Android Studio: Build → Generate Signed Bundle / APK → APK → release. Selecione a chave original de distribuição. Não crie outra para atualizar o mesmo aplicativo. Nunca envie chaves ou senhas em chat.

Use o utilitário `validacao/verify-update.py` no ZIP (ou `scripts/android/verify-update.py` no repositório). Informe os dois APKs e a pasta dos Build Tools 36: 

```sh
python validacao/verify-update.py anterior.apk candidato.apk --build-tools CAMINHO_DO_SDK/build-tools/36.0.0
```

O utilitário verifica assinatura dos dois APKs, identidade e versão crescente, compara a impressão digital com o certificado oficial de distribuição e imprime o SHA-256 do candidato. Para testar a atualização sobre uma instalação, o APK anterior deve ser o APK realmente instalado (ou uma cópia cuja versão e assinatura tenham sido confirmadas no dispositivo). Se o dispositivo estiver em versão privada superior, usar um APK público mais antigo como baseline não é suficiente. O script não instala, não altera dados e não distribui. Uma prévia/assinatura aprovada não substitui teste no aparelho: preservação da sessão, cenas, conexões, câmera, gravação, captura e retorno local; testar fora de live. Consulte [controle de versões](https://developer.android.com/studio/publish/versioning) e [assinatura](https://developer.android.com/studio/publish/app-signing).
