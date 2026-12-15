# MOD CENTER
## Evolução autorizada — execução incremental
- [x] 1–2: Página pública, Dashboard preservada em /dashboard, scroll reveal e carrossel com captura real e espaços identificados.
- [x] 3: Canais pessoais, favoritos, ordem, edição, remoção e recentes com autorização e RLS.
- [x] 4–5: Detecção oficial de lives e reprodutores; Twitch usa o domínio real do navegador em parent.
- [x] 6: Chat isolado por canal, histórico vinculado, rolagem inteligente e moderação existente preservada.
- [x] Testes focados de rotas, endereços dos reprodutores, detecção de live e rolagem; prévia compilando.
- [x] Chat unificado Twitch + YouTube com envio "Ambas" e menu "Lives" (aba Chat ao vivo removida do menu).
- [ ] API externa de leitura do chat — adiada pelo usuário.
- [ ] Verificação visual autenticada de Dashboard, Canais e Moderação — bloqueada até haver uma sessão Google autorizada disponível; usuários temporários sem Google foram recusados corretamente e seus acessos temporários removidos.
## Preservação contínua
- Manter Dashboard, conexões, eventos, configurações, contas autorizadas, credenciais e dados existentes.
- Preservar integralmente Twitch IRC e o login Google; não simular conexões, mensagens, estatísticas ou resultados.
- Não publicar automaticamente; manter capturas futuras no carrossel somente depois de obtidas de telas reais.
