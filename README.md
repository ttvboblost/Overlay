# BOB LOST STUDIO

Estúdio web para montar uma composição de transmissão e controlá-la por outro celular, usando uma única URL de saída como item personalizado no Streamlabs Mobile.

## Rotas
- `/studio/:key` — painel de controle
- `/output/:key` — composição transparente para o Streamlabs
- `/health` — verificação de saúde

## Infraestrutura
- GitHub: `ttvboblost/Overlay`
- Render: servidor Node.js + WebSocket
- Supabase PostgreSQL: estado persistente das salas
- Supabase Edge Function `studio-sync`: leitura e gravação no schema privado

## Sincronização e persistência
Ao conectar, o servidor aguarda o carregamento do estado salvo no Supabase antes de enviar a composição inicial ao painel ou à saída. A primeira conexão cria o estado padrão da sala se ela ainda não existir. As alterações do painel são validadas, gravadas no Supabase em sequência por sala e só depois transmitidas aos clientes conectados. Se o banco não puder ser lido ou gravado, o servidor informa erro em vez de apresentar uma falsa confirmação de salvamento.

A chave da sala é armazenada no banco somente como hash SHA-256. A chave administrativa do Supabase fica nas variáveis internas da Edge Function e nunca é enviada ao navegador nem precisa ser configurada no Render.

## Desenvolvimento
```bash
npm install
npm start
```
O servidor usa a porta definida em `PORT` (padrão 10000).

## Recursos atuais
- Quatro cenas predefinidas, com criação, duplicação (incluindo camadas), renomeação, exclusão e troca em tempo real (limite de 20).
- Uma URL de saída por chave de sala, com fundo transparente e tela fixa 1920×1080 (16:9), escalada proporcionalmente ao tamanho da janela para manter o layout em celulares e computadores.
- Cadastro de camada de câmera no editor (a saída atual `/output` ainda não renderiza camadas do tipo `camera`).
- Imagens e GIFs por URL HTTPS ou enviados da galeria do celular.
- Biblioteca persistente de arquivos no Supabase Storage, com listagem, seleção e exclusão.
- Upload restrito a PNG, JPG, WEBP e GIF, com limite de 10 MB por arquivo, até 100 arquivos por sala e URL de upload temporária.
- Widgets externos por iframe, quando o provedor permitir incorporação.
- Texto simples.
- Pré-visualização da cena no painel, com reposicionamento e redimensionamento por toque/arraste.
- Edição, exclusão e ordenação das camadas (frente/trás), com limite de 80 elementos.
- Reconexão automática e retorno visual do estado de salvamento.
- Heartbeat WebSocket e limite de tamanho de mensagens para conexões mais resilientes.
- Validação no servidor de cenas, referências e URLs HTTPS.
- Persistência do estado no Supabase.

## Autenticação, privacidade e limites conhecidos
- O painel, a página inicial e as rotas privadas do Studio exigem sessão autenticada. O login usa Google OAuth com validação de state, cookie de sessão `HttpOnly`/`Secure`/`SameSite=Lax`, assinatura HMAC e validação da sessão no backend/Edge Function.
- A autorização de contas é feita pela tabela `studio_users`; contas inativas são recusadas e sessões podem ser revogadas. A associação inicial da identidade Google é validada pelo identificador estável `sub`, não apenas pelo endereço de e-mail.
- A saída `/output/:key` é intencionalmente pública para que o Streamlabs consiga capturar a composição sem login. Trate a chave de saída como um segredo de compartilhamento: quem a possui pode visualizar a cena publicada.
- A Edge Function usa `SUPABASE_SERVICE_ROLE_KEY` apenas no ambiente server-side. O backend encaminha a sessão validada; a chave administrativa do Supabase não é enviada ao navegador.
- Os arquivos de overlay ficam em bucket público para que a saída do Streamlabs consiga carregá-los. Qualquer pessoa que obtenha a URL direta de um arquivo poderá visualizá-lo; não envie conteúdo privado para essa biblioteca.
- A configuração de produção depende de `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET` e da configuração Supabase/Edge Function correspondente. Nunca coloque esses valores em arquivos versionados ou no frontend.
- A saída foi preparada para Streamlabs Mobile como item personalizado com URL e Streamlabs Desktop como Browser Source. A validação prática de transparência, áudio, câmera, iframes e mudanças de cena em Android/Streamlabs ainda é um gate de aceite; provedores externos podem bloquear incorporação.
