# Kick no Deck / Chat

Integração web no Bob Lost Studio, sem novo APK. A primeira versão lê o chat do próprio canal conectado e abre o player oficial da Kick, no mudo, por toque. Não usa chave de transmissão e não envia nem modera mensagens na Kick.

1. Crie um app no [painel Developer da Kick](https://kick.com/settings/developer) com 2FA. No campo **Redirect URL**, use exatamente `https://bob-lost-studio.onrender.com/auth/platform/kick/callback`.
2. No Render do Studio, configure `KICK_CLIENT_ID`, `KICK_CLIENT_SECRET` e `STUDIO_KICK_DECK=1`. Não publique o segredo no GitHub, no chat ou no APK. Sem o sinalizador e as credenciais, a integração permanece desativada.
3. Depois de verificar a implantação, habilite webhooks e salve **Webhook URL**: `https://bob-lost-studio.onrender.com/api/webhooks/kick`. Um POST sem cabeçalhos direcionado ao endpoint deve receber 400 (sem autenticação falsa nem dados de usuário). Não desative verificação de assinatura.
4. Em **Conexões → Kick**, toque em **Conectar Kick**, autorize seu próprio canal e retorne ao Studio. Depois, selecione **Kick** na prévia do Deck. Abra o player apenas por toque. O suporte à reprodução no WebView do G42 e do A01 deve ser validado numa live real.
5. Envie desde a Kick uma mensagem de teste não sensível e verifique se aparece uma vez no Deck, ao lado das fontes de chat escolhidas. A janela recente tem até 80 mensagens por canal, por até 15 minutos, em memória na instância do Render; não importa o histórico e não guarda o conteúdo após reiniciar o processo. Uma implantação com múltiplas instâncias requer um armazenamento compartilhado antes de prometer entrega consistente.
6. **Desconectar Kick** revoga a autorização e remove a vinculação do Studio. Se a Kick revogar a assinatura do webhook, entre novamente para registrá-la. Para pausar toda a integração, desative `STUDIO_KICK_DECK`; as outras plataformas continuam intactas.

Referências: [OAuth](https://github.com/KickEngineering/KickDevDocs/blob/main/getting-started/generating-tokens-oauth2-flow.md), [eventos](https://github.com/KickEngineering/KickDevDocs/blob/main/events/event-types.md), [assinatura](https://github.com/KickEngineering/KickDevDocs/blob/main/events/webhook-security.md), [player oficial](https://help.kick.com/pt-BR/articles/8010826-como-fazer-embed-da-sua-livestream-da-kick).
