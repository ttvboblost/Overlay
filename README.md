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
- Uma URL de saída por chave de sala, com fundo transparente para composição em camadas.
- Câmera VDO.Ninja por link.
- Imagens e GIFs por URL HTTPS.
- Widgets externos por iframe, quando o provedor permitir incorporação.
- Texto simples.\n- Pré-visualização da cena no painel, com reposicionamento e redimensionamento por toque/arraste.\n- Edição, exclusão e ordenação das camadas (frente/trás), com limite de 80 elementos.\n- Reconexão automática e retorno visual do estado de salvamento.\n- Câmera VDO.Ninja preservada ao trocar de cena, evitando reiniciar o vídeo desnecessariamente.\n- Heartbeat WebSocket e limite de tamanho de mensagens para conexões mais resilientes.\n- Validação no servidor de cenas, referências e URLs HTTPS.
- Persistência do estado no Supabase.

## Limitações e segurança pendentes
- O painel e a saída ainda usam a mesma chave de sala; antes de uso público, separar credencial administrativa e chave somente de leitura da saída.
- A autenticação do painel ainda precisa ser implementada.
- A chave padrão de demonstração é previsível e deve ser trocada antes de qualquer uso fora de testes.
- O upload de arquivos para Supabase Storage ainda não foi implementado.
- A compatibilidade de transparência, câmera, áudio e iframes precisa ser validada no Streamlabs Mobile real.
