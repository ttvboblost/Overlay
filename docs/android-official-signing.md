# Primeiro APK oficial e distribuição pelo GitHub

Este fluxo prepara um **candidato**, sem publicar release ou ativar aviso de atualização. O APK oficial usa `com.boblost.studio`; a homologação usa `com.boblost.studio.homolog`. A migração da PWA para APK é uma primeira instalação, não uma atualização do APK de homologação.

## Configuração inicial, somente pelo responsável

1. Em uma máquina confiável, gere a chave de **assinatura de lançamento** no Android Studio. Teste a restauração de uma cópia do keystore e da senha em local privado sob controle do proprietário (por exemplo, arquivo protegido e senha no gerenciador de senhas). Não use o certificado de debug. Não envie arquivo ou senha em chat, e-mail, issue, PR, variável pública ou artefato. Se já existir um APK oficial, recupere a chave original antes de considerar uma nova.
2. Configure o ambiente [studio-android-signing](https://github.com/ttvboblost/Overlay/settings/environments) na aba Settings → Environments. Restrinja a branch a `main`, exija revisão do proprietário e desative bypass. Se essas proteções não puderem ser habilitadas, **não cadastre a chave** no GitHub; assine na máquina confiável.
3. Use exclusivamente **Environment secrets** para `STUDIO_ANDROID_KEYSTORE_BASE64`, `STUDIO_ANDROID_KEYSTORE_PASSWORD` e `STUDIO_ANDROID_KEY_PASSWORD`. Base64 não é criptografia. Não exiba o conteúdo ao preparar o secret. Use **Environment variables** para `STUDIO_ANDROID_KEY_ALIAS`, `STUDIO_ANDROID_CERT_SHA256` (impressão digital do certificado em hex, sem separadores), `STUDIO_ANDROID_APPROVED_SHA` (commit exato revisado da main) e `STUDIO_ANDROID_LAST_RELEASE_CODE` (0 apenas se nunca houve release oficial; caso contrário, o código do último APK distribuído).
4. Antes de aprovar o job, confirme o commit, a versão, a chave de lançamento e a procedência do pacote. Execute o workflow manual somente quando estiver autorizada a geração do candidato; os artefatos de Actions deste repositório público podem ser baixados por quem tem acesso ao workflow. Em caso de falha no job de assinatura, reexecute todos os jobs, não apenas o último. Para um candidato restrito à equipe, prefira assinar localmente e transferir pelo canal privado aprovado.

## Aceitação e publicação são separadas

- Compare `SHA256SUMS` e verifique `apksigner verify --verbose --print-certs BOB-LOST-STUDIO.apk` com a impressão digital obtida da chave de confiança, sem aceitar certificação de debug. Teste a instalação e a atualização com duas versões consecutivas assinadas pela mesma chave, e valide G42/A01, login e cenas, inclusive se o Live estiver desativado.
- Somente após aprovação explícita, anexe o APK e o checksum ao GitHub Release oficial `studio-v<VERSÃO>`. Confira o download, atualize o baseline de versão e só depois configure o aviso interno para esse release. Recomenda-se atualizar o baseline também quando um candidato assinado tiver sido instalado no piloto, para a próxima compilação sempre ter código superior.
- Este fluxo não cria tag, não publica Release, não altera o Render e não habilita o piloto. A publicação da PWA e a ativação de Live/aviso continuam controles separados.
