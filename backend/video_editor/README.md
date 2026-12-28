# Cortes com IA

O Android envia somente a primeira faixa AAC do intervalo selecionado por HTTPS, após confirmação. A resposta contém sugestões e legendas relativas ao início de cada corte. Salve o SRT antes de aplicar o corte. A escolha de duração não altera a proporção do vídeo.

## Integração pendente no servidor

Registrar antes das rotas genéricas do Express, onde app e readStudioSession estão disponíveis.

```js
app.post("/api/video-editor/analyze", require("./backend/video_editor/route")(readStudioSession));
```

O serviço precisa de Python 3.11+, FFmpeg e ffprobe no PATH, dependências de requirements.txt e variáveis OPENAI_API_KEY e BLS_EDITOR_MODEL no servidor. Use um modelo com suporte à saída estruturada. Sem as variáveis, a rota retorna 503. O limite de quatro análises por conta por hora e dois trabalhos simultâneos vale por processo. Antes de escalar horizontalmente, centralize as cotas. Para testes locais sem cobranças, execute na raiz do repositório:

```sh
python3 -m unittest backend.video_editor.test_highlights backend.video_editor.test_transcribe backend.video_editor.test_worker
node --test tests/editor-route.test.mjs
```
