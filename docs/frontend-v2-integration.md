# Bob Lost Studio — integração da interface aprovada

Referência: pacote `Bob_Lost_Studio_Frontend(1).zip` (SHA-256 `fde2ab20cf2f5e67241ecdf5966b9aeaf7977638e8524de82812932f9ddb007f`), protótipo v2, complementado pelo pacote `Bob_Lost_Studio_Integrado(1).zip` (SHA-256 `da7cb1651afe670170ec1064b80545206a226f799286fba1e0f31a584f9bda0a`). O segundo contém implementação baseada no Studio da revisão `8b947cd`; seus componentes foram portados seletivamente para preservar as correções posteriores.

## O que foi integrado

- Paleta do protótipo: cinza/verde no escuro e branco/verde no claro, fonte Manrope local com licença OFL, painéis e controles arredondados, seleção ativa verde, contraste de texto e campos.
- Navegação inferior autenticada: Início, Cenas, Deck, MOD e Menu. O botão Menu abre uma folha inferior com as rotas reais agrupadas; não há hambúrguer superior duplicado. O menu usa o mesmo mecanismo de navegação, foco, retorno e submenu MOD CENTER.
- Atalho de aparência do cabeçalho usa o controle de tema original; o tema salvo é lido no editor, login, suporte, política de privacidade e carregamento.
- Início, Cenas, Editor, Overlays, Biblioteca, Áudio, Transições, Conexões, CLIPS, MOD CENTER, Deck + Chat, Configurações, Suporte, Sobre e tutoriais usam os componentes reais. Biblioteca e Transições possuem abas próprias, que reutilizam os painéis reais sem duplicar IDs, eventos ou requisições. No 2.0, Início mostra apenas o estado real, conexões e atalhos, sem miniaturas, câmera ou retorno. Cenas mantém miniaturas estruturais das cenas reais; imagens estáticas são carregadas sob demanda em Cenas, sem reiniciar widgets, GIFs ou câmera. A prévia ativa existente permanece intacta. O Editor abre a cena selecionada sem trocar a cena em transmissão. Privacidade abre a política existente.
- Login em retrato e paisagem com arte vetorial fornecida no segundo ZIP; carregamento permanece autocontido para não esperar CSS externo durante o cold start. Nenhuma mudança em autenticação.
- MOD CENTER mantém o layout #181, abas de prévia/chat e foco em chat, canais, eventos e moderação. Envio de mensagens exclusivamente no MOD CENTER. Deck mantém comandos, mixer e chat somente leitura; integração do ajuste de telas compactas #177, com rolagem interna sem diminuir as teclas.
- Transmissão e gravação na mesma aba, com os controles originais sujeitos à habilitação e capacidade do aparelho; sem envio de vídeo em testes. Suporte e Reportar Bugs reutilizam a central e formulário reais.
- Correção #182 para Web Sources incluída: mesma dimensão lógica nos editores e na saída, preservação do iframe, transparência e tamanho explícito.

## Não integrado

`prototipo/app.js`, HTML de demonstração, dados de exemplo, localStorage do protótipo, ações simuladas, imagem de cena fictícia e biblioteca Lucide completa não são importados no runtime real. Não se altera o estado de cenas, storage, OAuth, rotas de saída, motor de captura, assinatura do APK ou Premium. A Central de Privacidade com operações de exportação/exclusão ainda não publicadas não é substituída por botões fictícios.

## Validação e reversão

- Testes Node e fixtures de navegador (sem canais reais), regressão visual dos dois temas 360×800 e 800×360, layouts, navegação e Web Source transparente, redimensionamento e chat com teclado reduzido.
- Testes de Deck também em 320×592 e 592×320, aceitação do aviso Twitch sintético e retry, 60px por tecla, controles e rolagens independentes.
- Em aparelho real, confirmar login OAuth, retorno nativo, câmera, V8/BM800, Web Sources dos provedores e teclado durante envio. Alguns provedores não permitem incorporação; não indicar sucesso sem testar o endereço autorizado.
- O tema é carregado só no documento de Studio autenticado e nas páginas explicitamente opt-in. A saída de vídeo e áudio não recebe o tema.
- Cache: `studio-app.js?v=83`, `studio-core.js?v=6`, `studio-experience.js?v=13`, Deck CSS v8, MOD CSS v2/JS v48, SW v139, editor v3, visual v2. Revalidar revisões se outras branches forem combinadas.
- Para reverter a mudança, reverter o commit da integração, preservando o código e dados reais. Não apagar armazenamento nem desconectar serviços.

## Revisão: frontend efetivamente fornecido no segundo ZIP

A pedido de Bob, a interface deixa de ser uma adaptação de `bl-visual` e carrega diretamente os arquivos `bl-ui/theme.css`, `layout.css`, `icons.js`, `font.woff2` e `mountain.svg` do pacote Integrado. São byte a byte idênticos aos do ZIP e protegidos por teste de hash. O shell original do ZIP é a fonte do cabeçalho, cartões, miniaturas, diálogo do menu, login, abas MOD e atalhos. As únicas correções do shell são integrações com os controles existentes, comportamento de navegação, carregamento de mídias sob demanda, suporte, acesso administrativo autorizado e o menu inferior solicitado: Início, Deck, Live Stream, MOD, Menu (Cenas disponível no Menu e no Início). `integration.css` contém ajustes de compatibilidade de viewport, permissão, captura, prévia e chat para que o layout do ZIP não reintroduza falhas anteriores. A saída transparente e os documentos de áudio não carregam os estilos nem o shell.

Cache revisado: Studio app v84, service worker v140, assets bl-ui v20, editor v3 e core v6. A habilitação da transmissão e gravação continua dependendo da sessão e do plugin nativo. Sem testes de transmissão real ou alteração de credenciais/assinatura, sem Premium.

## Dashboard 2.0
A rota pública de entrada continua em /login: visitante pode explorar áreas informativas e abrir a janela do login Google existente, mas não executa controles privados. A instalação aparece apenas no navegador comum. Início autenticado mostra cena ativa, troca de cenas, atalhos, autorização das contas centralizada em Conexões e estado confirmado de transmissão/gravação. Sem player, iframe de fonte, quadro do encoder ou aquisição de mídia no Início. O retorno local e remoto opt-in fica em Live Stream, separadamente de Deck + Chat e MOD Center. Todos os controles e opções nativas são reutilizados, sem alteração de captura, encoding, armazenamento ou autenticação. O estado da sessão no Início é consultado sem preview, somente enquanto visível, e campos indisponíveis são identificados como não confirmados.
