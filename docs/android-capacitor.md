# Empacotamento Android — Bob Lost Studio

## Identidade

- App ID / applicationId: `com.boblost.studio`
- Nome: `BOB LOST STUDIO`
- Versão inicial Android: `1.0.0` (versionCode `1`)
- Capacitor: linha `8.x`
- Conteúdo web: `public/`
- Origem online atual: `https://bob-lost-studio.onrender.com`

O Studio depende das rotas autenticadas e APIs do servidor Express. Por isso, a configuração inicial mantém a origem remota do Render em vez de tentar transformar `public/` numa cópia estática independente. O APK exige conexão com a internet nesta etapa.

## Redirects OAuth atualmente usados pelo servidor

Estes são os callbacks HTTPS que os provedores devem reconhecer. Eles permanecem no servidor; não devem ser substituídos pelo esquema Android:

- Google (login do Studio): `https://bob-lost-studio.onrender.com/auth/google/callback`
- Twitch (conexão de plataforma): `https://bob-lost-studio.onrender.com/auth/platform/twitch/callback`
- YouTube (conexão de plataforma): `https://bob-lost-studio.onrender.com/auth/platform/youtube/callback`

O Google usa `GOOGLE_REDIRECT_URI` (com o primeiro endereço como padrão). Twitch e YouTube usam `TWITCH_REDIRECT_URI` e `YOUTUBE_REDIRECT_URI`; na ausência dessas variáveis, o servidor deriva os dois endereços HTTPS acima a partir do host da requisição.

## Deep link Android reservado

- URI: `com.boblost.studio://oauth/callback`
- Intent filter: registrado no AndroidManifest gerado.
- Finalidade: receber a devolução do fluxo OAuth no app.

**Ainda não é um fluxo de login nativo concluído.** Os callbacks atuais do servidor validam cookies/sessões web e ainda não emitem um código temporário de uso único para o deep link. Antes de declarar Google/Twitch/YouTube funcionais no APK, será necessário implementar a troca segura do código de retorno por sessão no servidor e o listener `appUrlOpen` no app. Não se deve enviar tokens OAuth ou cookies para a URI customizada.

## Supabase

O fluxo atual do Studio usa os callbacks HTTPS do próprio servidor Express e chama as Edge Functions do Supabase para sincronização/provisionamento. Não há callback OAuth do Supabase Auth a cadastrar para esse fluxo. Não adicionar URI customizada Android às Redirect URLs do Supabase sem migrar explicitamente a autenticação para Supabase Auth.

## PWA

A atualização automática do Service Worker é desativada apenas quando o runtime detecta Capacitor nativo. O Service Worker e o atualizador continuam ativos no navegador/PWA.

## Build

O workflow `.github/workflows/android-apk.yml` gera a plataforma Android com Capacitor quando necessário, aplica o manifesto e cria o APK debug. A primeira geração do projeto nativo é persistida na branch dedicada. O artefato é publicado no GitHub Actions por 14 dias.
