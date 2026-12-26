# Atualização interna do Bob Lost Studio (APK direto)

## O que já é remoto

O APK é híbrido: Capacitor 8, atividade Java, engine Android Kotlin e interface HTML/CSS/JS servida pelo Render. O identificador continua `com.boblost.studio`. A WebView abre `https://bob-lost-studio.onrender.com/?bls_native=1` e tem o fallback offline empacotado. Cenas e ajustes salvos são sincronizados pelo Studio, não reinstalados. Interface, Deck e chat podem mudar no servidor e aparecem quando a página é reaberta. O fallback offline empacotado, permissões, encoder, áudio nativo e plugins exigem um APK.

A versão 1.0.11 não contém o novo plugin nativo. A primeira versão que o inclua precisa ser instalada pelo canal atual com o mesmo certificado; a partir dela o APK direto pode ser baixado por dentro do Studio. A correção de logo e alterações no atualizador do PWA não fazem parte daqui.

## Manifesto de atualização

A WebView consulta o JSON abaixo sem cache na abertura, a cada cinco minutos quando visível e ao voltar ao app (com limite para não repetir checagens recentes). Em Configurações → Atualização do aplicativo, a versão instalada e o build são lidos do Android. O botão Verificar atualizações faz uma consulta imediata, sem baixar ou instalar automaticamente. A mesma atualização anunciada no Início aparece ali, sem duplicar o download. `GET /api/android-update` exige sessão; `GET /api/android-update/status` é a verificação pública do mesmo manifesto. `GET /api/android-update/login` só é habilitado para uma correção de login aprovada. HTTP 204 significa que não existe uma versão anunciada. Exemplo ilustrativo (hash de exemplo, **não** usar para distribuição):

```json
{
  "applicationId": "com.boblost.studio",
  "versionCode": 13,
  "versionName": "1.0.12",
  "apkUrl": "https://github.com/ttvboblost/Overlay/releases/download/studio-v1.0.12/BOB-LOST-STUDIO.apk",
  "sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "build": 13,
  "version": "1.0.12",
  "url": "https://github.com/ttvboblost/Overlay/releases/download/studio-v1.0.12/BOB-LOST-STUDIO.apk"
}
```

Os três últimos campos são compatibilidade com APKs anteriores. No canal Play, `url` aponta para a Play Store e `apkUrl`/`sha256` são nulos. O downloader direto não é a variante a enviar à Play Store: para a distribuição Play, separe build/permissões e integre o Play In-App Updates (Flexible de preferência), conforme a [documentação do Android](https://developer.android.com/guide/playcore/in-app-updates) e a [política do Google Play](https://support.google.com/googleplay/android-developer/answer/12085295).

## Verificação de uma release direta

1. Incremente `versionCode` e escolha `versionName`. Gere o APK oficial na branch autorizada pelo workflow existente de assinatura, com a mesma keystore e pacote. Para a distribuição direta, informe `direct_update=true` no disparo oficial. Sem essa seleção o script rejeita a permissão do atualizador. O certificado, o SHA aprovado, a versão crescente e a revisão do proprietário continuam obrigatórios.
2. Extraia o APK assinado da CI. Execute `apksigner verify --verbose --print-certs BOB-LOST-STUDIO.apk`, `aapt dump badging BOB-LOST-STUDIO.apk` e `sha256sum BOB-LOST-STUDIO.apk`. Compare pacote, código, nome e certificado com os valores oficiais. O digest do arquivo e o do certificado são dois valores diferentes.
3. Publique **esse arquivo** como `BOB-LOST-STUDIO.apk` na release oficial `studio-v<versionName>` do GitHub. Baixe o APK do endereço final e compare novamente o SHA-256 com o APK assinado; não anuncie um ZIP do Actions nem um APK debug.
4. No serviço produção `bob-lost-studio` do Render, seção Environment, configure `BLS_STUDIO_ANDROID_RELEASE_BUILD`, `BLS_STUDIO_ANDROID_RELEASE_VERSION`, `BLS_STUDIO_ANDROID_RELEASE_URL`, `BLS_STUDIO_ANDROID_RELEASE_APK_SHA256` e `BLS_STUDIO_ANDROID_RELEASE_SIGNER_SHA256`. Só então habilite `BLS_STUDIO_ANDROID_RELEASE_VERIFIED=1`. Mantenha login notice desligado salvo se a release corrigir login. Para suspender um anúncio, remova a flag e faça o Render aplicar as variáveis.
5. Após o deploy, confira `curl -fsS https://bob-lost-studio.onrender.com/api/android-update/status` e compare os quatro valores com o artefato. Nenhuma chave ou senha deve ser publicada. Na distribuição direta, o app mantém o usuário dentro do Studio para baixar e abre o instalador do Android apenas após ação explícita.

## O que testar no G42 e no A01

- Sem rede e sem release nova: o app abre e continua no fluxo atual; a checagem falha sem travar a interface.
- Clique em **Baixar atualização** e cancele. Abra de novo e confirme que não há instalação automática. Tente baixar a versão correta, negar a permissão de instalação, concedê-la e cancelar no instalador. Na tentativa final, confirme **Atualizar** e confira o código/nome instalados.
- Com live, gravação, câmera ou microfone em uso, verifique que o Studio não inicia a instalação nem derruba a sessão. Faça o ensaio do Deck/Chat no A01 e áudio V8 no G42 em seguida.
- Mude o hash em um ambiente isolado e confirme que o APK não é enviado ao instalador. Faça o mesmo com assinatura não oficial, pacote diferente e versão igual/antiga. Nunca publique esses arquivos como release real.

A permissão **Instalar apps desconhecidos** é por aplicativo no Android 8+. Pode ser bloqueada por perfil gerenciado, fabricante ou política do aparelho. O usuário pode revogá-la após a atualização. O Play Protect pode verificar ou bloquear um arquivo mesmo com assinatura válida; mantenha-o habilitado. Uma instalação sobre o mesmo pacote/certificado normalmente mantém dados e cookies; limpar dados ou desinstalar pode apagar sessão e preferências locais. O Android pode concluir a atualização encerrando o processo antigo, então o Studio não assume que o usuário confirmou o instalador. Não há instalação silenciosa.
