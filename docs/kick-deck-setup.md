# Kick no Deck / Chat

Integração web no Bob Lost Studio, sem novo APK. A integração lê e envia mensagens do próprio canal conectado, abre a prévia no mudo e oferece exclusão, timeout, ban e desbanimento com autorização explícita. Não usa chave de transmissão.

1. Crie um app no [painel Developer da Kick](https://kick.com/settings/developer) com 2FA. No campo **Redirect URL**, use exatamente `https://bob-lost-studio.onrender.com/auth/platform/kick/callback`.
2. No Render do Studio, configure `KICK_CLIENT_ID`, `KICK_CLIENT_SECRET` e `STUDIO_KICK_DECK=1`. Não publique o segredo no GitHub, no chat ou no APK. Sem o sinalizador e as credenciais, a integração permanece desativada.
3. Depois de verificar a implantação, habilite webhooks e salve **Webhook URL**: `https://bob-lost-studio.onrender.com/api/webhooks/kick`. Um POST sem cabeçalhos direcionado ao endpoint deve receber 400 (sem autenticação falsa nem dados de usuário). Não desative verificação de assinatura.
4. Em **Conexões → Kick**, toque em **Autorizar Kick**, aceite os escopos de chat e moderação para seu próprio canal e retorne ao Studio. Depois, selecione **Kick** na prévia do Deck. Abra o player apenas por toque. O suporte à reprodução no WebView do G42 e do A01 deve ser validado numa live real.
5. Envie desde a Kick uma mensagem de teste não sensível e verifique se aparece uma vez no Deck, ao lado das fontes de chat escolhidas. A janela recente tem até 80 mensagens por canal, por até 15 minutos, em memória na instância do Render; não importa o histórico e não guarda o conteúdo após reiniciar o processo. Uma implantação com múltiplas instâncias requer um armazenamento compartilhado antes de prometer entrega consistente.
6. No MOD CENTER → Canais, cadastre seu canal pelo nome/link, organize, favorite ou renomeie. Outros canais Kick podem ser salvos para prévia pública, mas o chat e a moderação deste release são limitados ao canal próprio autorizado. A API pública não fornece importação de canais moderados nem limpeza integral do chat da Kick.
7. **Desconectar Kick** revoga a autorização e remove a vinculação do Studio. Se a Kick revogar a assinatura do webhook, entre novamente para registrá-la. Para pausar toda a integração, desative `STUDIO_KICK_DECK`; as outras plataformas continuam intactas.

Referências: [OAuth](https://github.com/KickEngineering/KickDevDocs/blob/main/getting-started/generating-tokens-oauth2-flow.md), [eventos](https://github.com/KickEngineering/KickDevDocs/blob/main/events/event-types.md), [assinatura](https://github.com/KickEngineering/KickDevDocs/blob/main/events/webhook-security.md), [player oficial](https://help.kick.com/pt-BR/articles/8010826-como-fazer-embed-da-sua-livestream-da-kick).

## Rota alternativa de recepção

Se a Kick confirmar a inscrição mas nenhum POST alcançar o Render, a função Edge `kick-webhook-relay` no Supabase do Studio pode ser usada como URL de webhook. Ela não acessa banco ou tokens: verifica assinatura e idade do evento, limita o corpo, e encaminha os bytes e cabeçalhos intactos ao Render (que verifica novamente). A função usa `verify_jwt=false` exclusivamente porque autentica com a assinatura Kick. URL: `https://wxhmdvbsktdtdtzeweru.supabase.co/functions/v1/kick-webhook-relay`. Não altere o OAuth Redirect URL. A confirmação real depende de receber um evento da Kick.

## Entrega em tempo real e diagnóstico

Kick → webhook assinado → histórico temporário no Render → SSE autenticado no mesmo domínio do Studio → estado compartilhado do Deck e MOD CENTER. A API pública da Kick documenta o webhook de chat; não depende de Pusher ou WebSocket não documentado. O SSE tem heartbeat, reabre com revalidação da sessão em até 90 s, limita conexões simultâneas e cai para consulta periodicizada quando indisponível. Não inclui tokens ou corpos brutos no log. Procure os marcadores `[BobLostKick] request_received`, `chat_delivered`, `stream_open`, `stream_closed` no servidor e `message_rendered` no console do Studio. A interface distingue conexão ao Studio de chegada de mensagens da Kick; só o recebimento de evento real confirma o trajeto todo.
