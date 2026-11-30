# BOB LOST STUDIO

Estúdio web para montar uma composição de transmissão e controlá-la por outro celular, usando uma única URL como item personalizado no Streamlabs Mobile.

## Rotas

- `/studio/:key` — painel de controle
- `/output/:key` — composição transparente para o Streamlabs
- `/health` — verificação de saúde

## Desenvolvimento

```bash
npm install
npm start
```

O servidor usa a porta definida em `PORT` (padrão 10000).

## Estado atual do protótipo

- Troca remota de quatro cenas predefinidas via WebSocket.
- Uma única URL de saída por chave.
- Inclusão de link de câmera VDO.Ninja.
- Inclusão de imagens/GIFs por URL HTTPS.
- Inclusão de widgets externos por iframe, quando o provedor permitir incorporação.
- Inclusão de texto simples.

**Limitações desta primeira prova:** o estado fica em memória e é perdido quando o serviço reinicia; autenticação e armazenamento persistente serão implementados antes de uso público. Compatibilidade com Streamlabs Mobile, transparência, iframe de câmera e áudio precisam ser validados no dispositivo real.
