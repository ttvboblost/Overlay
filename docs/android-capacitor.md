# Bob Lost Studio para Android

O projeto Capacitor 8 usa o identificador `com.boblost.studio` e carrega o Studio de https://bob-lost-studio.onrender.com. É necessária conexão com a internet. O atualizador PWA continua ativo no navegador e fica desativado no aplicativo.

## Compilar

Use Node 22 ou superior, Java 21 e Android SDK 36. Na raiz do repositório, execute os comandos abaixo.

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

O app recebe um código aleatório pelo fragmento de `com.boblost.studio://oauth/callback`. O servidor exige o cookie HttpOnly da WebView que iniciou a operação. Cada código vale por 60 segundos e pode ser usado uma única vez. A autorização inicial do Google e a operação Android expiram em 15 minutos. Twitch, YouTube e Clips mantêm seus próprios prazos. Depois de abrir o navegador, um cookie HttpOnly criptografado permite retomar a autorização após reinício do servidor enquanto SESSION_SECRET permanecer estável. Os códigos de abertura e de troca final continuam em memória em uma única instância. Se houver reinício antes da abertura ou entre o retorno e a troca final, inicie uma nova autorização. Antes de aumentar o número de instâncias, migre essas operações para armazenamento compartilhado com consumo atômico e expiração.

## Validação no aparelho

1. Entre com Google, volte ao Studio e confira a sala da sua conta após fechar e reabrir o app.
2. Em Conexões, autorize Twitch, YouTube e Clips com a mesma conta Google do Studio. Verifique também o cancelamento.
3. Com uma live ativa, compare Deck e MOD CENTER por mais de 30 segundos. Confirme que a reprodução continua e que o chat corresponde ao canal selecionado.
