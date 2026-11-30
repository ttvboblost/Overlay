# BOB LOST STUDIO

Estúdio web para montar uma composição de transmissão e controlá-la por outro celular, usando uma única URL como item personalizado no Streamlabs Mobile.

## Rotas

- `/studio/:key` — painel de controle
- `/output/:key` — composição transparente para o Streamlabs
- `/health` — verificação de saúde

## Infraestrutura

- GitHub: `ttvboblost/Overlay`
- Render: servidor Node.js + WebSocket
- Supabase PostgreSQL: estado persistente das salas
- Supabase Edge Function `studio-sync`: leitura e gravação segura no schema privado

## Persistência

O servidor carrega o estado da sala do Supabase ao conectar um painel ou uma saída. Cada alteração feita no painel é enviada ao servidor via WebSocket e gravada no banco. A chave da sala é armazenada no banco somente como hash SHA-256. A chave administrativa do Supabase nunca é enviada ao navegador nem armazenada no Render.

A Edge Function usa as variáveis gerenciadas pelo próprio Supabase (`SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`). O servidor Render chama somente a URL pública da função.

## Desenvolvimento

```bash
npm install
npm start
```

O servidor usa a porta definida em `PORT` (padrão 10000).

## Recursos atuais

- Quatro cenas predefinidas com troca em tempo real.
- Uma URL única de saída por chave.
- Câmera VDO.Ninja por link.
- Imagens e GIFs por URL HTTPS.
- Widgets externos por iframe, quando o provedor permitir incorporação.
- Texto simples.
- Persistência das configurações no Supabase.

## Limitações e segurança pendentes

- O painel e a saída ainda usam a mesma chave de sala; antes de uso público, separar credencial administrativa e chave somente de leitura da saída.
- A autenticação do painel ainda precisa ser implementada.
- O upload de arquivos para Supabase Storage ainda não foi implementado.
- A compatibilidade de transparência, câmera, áudio e iframes precisa ser validada no Streamlabs Mobile real.
