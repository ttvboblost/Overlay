# Bob Lost Studio — integração da interface aprovada

Referência: pacote `Bob_Lost_Studio_Frontend(1).zip` (SHA-256 `fde2ab20cf2f5e67241ecdf5966b9aeaf7977638e8524de82812932f9ddb007f`), protótipo v2. O ZIP é referência de apresentação; não é uma implementação autenticada.

## O que foi integrado

- Paleta do protótipo: cinza/verde no escuro e branco/verde no claro, fonte Manrope local com licença OFL, painéis e controles arredondados, seleção ativa verde, contraste de texto e campos.
- Navegação inferior autenticada: Início, Cenas, Deck, MOD e Menu. O botão Menu abre uma folha inferior com as rotas reais agrupadas; não há hambúrguer superior duplicado. O menu usa o mesmo mecanismo de navegação, foco, retorno e submenu MOD CENTER.
- Atalho de aparência do cabeçalho usa o controle de tema original; o tema salvo é lido no editor, login, suporte, política de privacidade e carregamento.
- Início, Cenas, Editor, Overlays, Biblioteca, Áudio, Transições, Conexões, CLIPS, MOD CENTER, Deck + Chat, Configurações, Suporte, Sobre e tutoriais usam os componentes reais. Atalhos de Biblioteca e Transições apontam para suas seções reais, Editor abre a rota existente, Privacidade abre a política existente, sem fabricar funcionalidades.
- Login em retrato e paisagem; carregamento permanece autocontido para não esperar CSS externo durante o cold start. Nenhuma mudança em autenticação.
- MOD CENTER mantém o layout #181, envio e moderação. Deck mantém comandos, mixer e chat somente leitura; integração do ajuste de telas compactas #177, com rolagem interna sem diminuir as teclas.
- Correção #182 para Web Sources incluída: mesma dimensão lógica nos editores e na saída, preservação do iframe, transparência e tamanho explícito.

## Não integrado

`prototipo/app.js`, HTML de demonstração, dados de exemplo, localStorage do protótipo, ações simuladas, imagem de cena fictícia e biblioteca Lucide completa não são importados no runtime real. Não se altera o estado de cenas, storage, OAuth, rotas de saída, motor de captura, assinatura do APK ou Premium. A Central de Privacidade com operações de exportação/exclusão ainda não publicadas não é substituída por botões fictícios.

## Validação e reversão

- Testes Node e fixtures de navegador (sem canais reais), regressão visual dos dois temas 360×800 e 800×360, layouts, navegação e Web Source transparente, redimensionamento e chat com teclado reduzido.
- Testes de Deck também em 320×592 e 592×320, aceitação do aviso Twitch sintético e retry, 60px por tecla, controles e rolagens independentes.
- Em aparelho real, confirmar login OAuth, retorno nativo, câmera, V8/BM800, Web Sources dos provedores e teclado durante envio. Alguns provedores não permitem incorporação; não indicar sucesso sem testar o endereço autorizado.
- O tema é carregado só no documento de Studio autenticado e nas páginas explicitamente opt-in. A saída de vídeo e áudio não recebe o tema.
- Cache: `studio-app.js?v=82`, `studio-core.js?v=6`, `studio-experience.js?v=12`, Deck CSS v8, MOD CSS v2/JS v48, SW v138. Revalidar revisões se outras branches forem combinadas.
- Para reverter a mudança, reverter o commit da integração, preservando o código e dados reais. Não apagar armazenamento nem desconectar serviços.
