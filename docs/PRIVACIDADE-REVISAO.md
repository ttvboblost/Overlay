# Inventário para revisão de privacidade do Bob Lost Studio

Rascunho interno de 18/12/2026. Os limites abaixo descrevem comportamentos do código. A equipe responsável ainda precisa definir e validar os prazos de conservação e os procedimentos de exclusão.

| Fluxo e finalidade | Dados e destino | Limite observado | Conferência antes de publicar |
|---|---|---|---|
| Acesso Google | Identidade, e-mail, papel de acesso, hash da sessão no Supabase | Sessão válida por sete dias, revogável antes | Confirmar descarte de sessões vencidas, conta inativa, solicitações sem login e autenticação do solicitante |
| Cenas e preferências | Chave da sala e estado no navegador, estado no servidor, configurações da conta | O cache local pode continuar no aparelho após o fim da sessão | Testar alternância de contas no mesmo navegador, remoção seletiva e cópias de segurança |
| Twitch e YouTube | Identificadores, canais, escopos e credenciais de autorização no servidor | Reconexão e remoção da conexão selecionada | Conferir revogação no provedor e destino dos dados derivados após desvincular |
| MOD CENTER | Mensagens, autores, identificadores, emblemas e eventos | Histórico persistido de até 500 mensagens por canal e rotina de rotação de eventos em torno de 100 por contexto | Definir expiração por tempo, tratamento de mensagens removidas e direitos dos participantes do chat |
| Chamados | E-mail, texto, dados do navegador, rota, dispositivo e capturas no Supabase | Até três imagens de 3 MB por chamado. URL assinada por 3.600 segundos | A expiração da URL mantém o objeto armazenado. Definir limpeza de anexos sem chamado, encerrados e cópias |
| Clips | Identidade Twitch, histórico e ligação com a API de Clips | Serviço e armazenamento próprios | Incluir o serviço na exportação, correção e eliminação por titular. Validar dependências de bots |
| Câmera, voz e saída | Captura no aparelho, transporte de áudio para o receptor e mídia de cena | O tempo de uma sessão não determina a retenção pelo receptor | Documentar destinatários, gravação externa e exposição por compartilhamento do endereço de saída |
| Infraestrutura | Metadados de requisições e falhas no Render e Supabase | Redação de erros em trechos auditados | Conferir prazos configurados em cada serviço, regiões, subcontratados, transferências e permissões de leitura |

## Decisões abertas

- Confirmar a identidade do responsável e a denominação Bob Lost Setup Pro usada no rascunho. Definir canal público para quem perdeu acesso.
- Registrar finalidade, fundamento, prazo, operador, localização e procedimento de exclusão de cada grupo. Alinhar os textos com as práticas confirmadas.
- Testar com duas contas de homologação e dados descartáveis. Verificar os dados remanescentes após desconexão, logout e pedido de exclusão. Preservar os registros de outras contas.
- Conferir a publicação das duas páginas, links de revogação e acessibilidade somente após a revisão. Não registrar tokens ou dados pessoais nos comprovantes.

## Referências técnicas

- server.js, funções persistNativeChatUnlocked, recordNativeEvent e rotas de conexão.
- supabase/functions/studio-sync-v2/index.ts, sessões, suporte e anexos.
- public/studio-app.js, armazenamento por sala e áudio.
- [LGPD](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm), [ANPD](https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados), [política de dados das APIs Google](https://developers.google.com/terms/api-services-user-data-policy) e [políticas do YouTube](https://developers.google.com/youtube/terms/developer-policies).
