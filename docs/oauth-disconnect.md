# Desconexão OAuth do Studio (rascunho de homologação)

A desconexão individual de Twitch ou YouTube no Studio/MOD CENTER remove somente a conexão local do titular, no namespace atual, com a revisão já lida. Se ela mudou entre a leitura e a gravação, retorna HTTP 409 e não contata a plataforma; se a remoção não for confirmada, retorna falha e não contata a plataforma. Não afirma desconexão quando houve falha do banco.

* Twitch: após confirmar a remoção local, tenta revogar somente o token de acesso original, nunca o refresh token. Apenas HTTP 200 no endpoint oficial confirma essa revogação; rejeição, ausência de credenciais, timeout ou resposta diferente produzem aviso de revogação não confirmada, sem expor dados do provedor. A revogação de um token de acesso não é prova de remoção de toda a autorização do aplicativo. O usuário pode conferir as conexões nas configurações da Twitch.
* YouTube: desconexão **local**; não chama a revogação do Google. Revogar um token Google pode remover todos os escopos e tokens emitidos pelos clientes do mesmo projeto, inclusive os usados no login. Não temos evidência de projetos OAuth separados; o servidor permite fallback aos IDs do login. A interface explica que o usuário pode conferir as permissões da conta Google, com possibilidade de afetar também o login. Não reivindica revogação externa ou remoção de todas as permissões.
* Homologação Twitch: desconexão local apenas, sem chamada externa, porque a separação das credenciais do provedor não está demonstrada. Não pode afetar a autorização de produção.
* Conexão local ausente: resultado idempotente, sem tentativa externa. O contrato retorna `disconnected`, `providerRevoked` (booleano para tentativa Twitch, nulo quando não tentada) e `providerRevocation` (confirmed/unconfirmed/manual_required/not_attempted), além de mensagem sem credenciais.

O endpoint legado de remoção local conjunta não é alterado nesta etapa. Kick, Clips, login e escopos OAuth permanecem intactos. Não há agendamento nem configuração de ambiente. Testes de servidor usam provedores e armazenamento sintéticos; nenhum token real, chamada real ou implantação. Testes físicos e verificação de eventual separação dos projetos Google seguem pendentes.

Referências oficiais:
- [Twitch — Revoking Access Token](https://dev.twitch.tv/docs/authentication/revoke-tokens/)
- [Google — Token revocation](https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke)
