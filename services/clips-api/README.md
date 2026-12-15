# Bob Lost Clips

Plataforma multiusuário para criar clips da Twitch por comandos em bots. Cada conta conecta sua própria Twitch, usa chaves de API individuais e acessa somente seus próprios clips.

## Recursos
- Login exclusivo por Twitch OAuth, no fluxo de autorização oficial da Twitch.
- Criação automática de conta no primeiro acesso, sem cadastro por e-mail/senha.
- Migração automática de contas antigas pela Twitch já vinculada ou pelo e-mail verificado autorizado na Twitch.
- Sessões persistentes em PostgreSQL.
- Conexão Twitch independente por usuário.
- Tokens Twitch criptografados com AES-256-GCM no banco.
- Chaves de API individuais; somente o hash é armazenado.
- Histórico de clips isolado por usuário.
- Renovação automática dos tokens Twitch.
- Integrações HTTP para Nightbot, StreamElements, Wizebot e outros bots que aceitem chamadas HTTP.

## Variáveis obrigatórias no Render
- `DATABASE_URL`: URL do PostgreSQL.
- `SESSION_SECRET`: segredo aleatório com pelo menos 32 caracteres.
- `TOKEN_ENCRYPTION_KEY`: segredo aleatório diferente de SESSION_SECRET, com pelo menos 32 caracteres.
- `TWITCH_CLIENT_ID` e `TWITCH_CLIENT_SECRET`.
- `TWITCH_REDIRECT_URI=https://bob-lost-clip.onrender.com/auth/twitch/callback`.

Não publique nem compartilhe segredos. Guarde uma cópia segura de `TOKEN_ENCRYPTION_KEY`: trocá-la sem migrar os dados impede a descriptografia dos tokens Twitch já armazenados.

## Endpoints principais
| Método | Rota | Acesso |
|---|---|---|
| GET | /auth/twitch | Público; inicia Twitch OAuth e cria a conta automaticamente |
| GET | /auth/twitch/callback | OAuth; localiza ou cria o usuário |
| POST | /api/logout | Sessão Twitch |
| GET | /api/me | Sessão Twitch |
| GET | /api/auth/status | Sessão |
| DELETE | /api/auth/twitch | Sessão |
| POST | /api/keys | Sessão |
| GET | /api/keys | Sessão |
| DELETE | /api/keys/:id | Sessão |
| POST | /api/clips | API key Bearer |
| GET | /api/clips | Sessão ou API key Bearer |
| GET | /api/clips/:id | Sessão ou API key Bearer |
| GET | /api/clips/nightbot?key=... | API key na URL; rota exclusiva do Nightbot |
| GET | /api/clips/streamelements?key=... | API key na URL; rota exclusiva do StreamElements |
| GET | /api/clips/create?key=... | API key na URL; rota legada em texto e compatibilidade Wizebot |
| POST | /api/clips/create?key=... | API key na URL; resposta JSON para ação API call do WizeBot |

## Configurar um bot
1. Acesse o Bob Lost Clips e selecione **Entrar com Twitch**.
2. Autorize o acesso na página oficial da Twitch. Sua conta será criada automaticamente na primeira autorização.
3. Abra **Integrações** e gere uma chave exclusiva para o bot desejado.
4. Copie a URL ou o comando exibido no painel e cadastre-o no comando personalizado do bot.
5. Teste o comando durante uma transmissão ao vivo.

Cada bot possui uma rota independente. O painel gera o caminho correto e mantém a chave individual da integração:

- Nightbot: `https://bob-lost-clip.onrender.com/api/clips/nightbot?key=SUA_CHAVE`
- StreamElements: `https://bob-lost-clip.onrender.com/api/clips/streamelements?key=SUA_CHAVE`

Comandos correspondentes:
- Nightbot: `$(urlfetch https://bob-lost-clip.onrender.com/api/clips/nightbot?key=SUA_CHAVE)`
- StreamElements: `$(customapi https://bob-lost-clip.onrender.com/api/clips/streamelements?key=SUA_CHAVE)`

A identificação é fixa pela rota; um parâmetro `integration` na URL não altera qual bot está sendo atendido. O endpoint legado `/api/clips/create` permanece disponível para os comandos antigos e Wizebot.

O nome do comando (por exemplo `!clip`) é definido no painel do bot. A chave na URL é uma credencial: mantenha o comando restrito à configuração privada do bot, nunca a publique em mensagens ou overlays. Se a chave vazar, revogue-a em **Minha API** e gere outra.

A criação de clips é assíncrona na Twitch. A API retorna o endereço do clip assim que a Twitch fornece o identificador; a página pode levar alguns instantes para ficar disponível.

Para um comando de chat do WizeBot, copie o texto `$urlcall(URL_GERADA,0,0)` exibido no painel e cole-o na resposta do comando personalizado. O tag `$urlcall` executa a chamada e devolve o texto retornado pela API. Para ações do tipo **API call (URL)** que enviam POST, também existe o endpoint POST, que responde no formato WizeBot `{ "status": "OK", "text_to_return": "URL_DO_CLIP" }` ou `status: "KO"` quando não for possível criar o clip.

## API com cabeçalho
```http
POST /api/clips
Authorization: Bearer blc_SUA_CHAVE
Content-Type: application/json

{ "hasDelay": false }
```

## Desenvolvimento local
1. Node.js 20 ou superior.
2. Configure as variáveis de ambiente descritas acima.
3. Execute `npm install`, `npm run build` e `npm start`.
4. Abra o painel e conecte sua Twitch.

O GitHub armazena o código e o Render hospeda a aplicação. O workflow de CI compila o TypeScript e verifica o contrato de autenticação Twitch-only, as rotas de integração e o PWA. O monitor Keep Alive consulta `/health` periodicamente; a agenda do GitHub Actions pode sofrer atrasos, então ela não substitui um monitor externo de disponibilidade quando for necessária garantia mais rigorosa.

### Migração de login antigo
As contas existentes não são apagadas. No primeiro login pela Twitch, o sistema procura uma conexão Twitch já vinculada. Caso não exista, tenta localizar uma conta antiga usando somente o e-mail verificado fornecido pela Twitch com a permissão `user:read:email`. Quando houver correspondência, os clips e as chaves continuam associados ao mesmo usuário. Se a conta antiga já estiver vinculada a outra Twitch, o login é interrompido com um aviso para evitar sobrescrever ou misturar dados. O e-mail não é usado como credencial de login.
