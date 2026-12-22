# Editor de Cenas v2

## O que foi substituído

A rota autenticada do editor agora carrega uma tela própria em
`public/scene-editor.html`, `scene-editor.css` e `scene-editor.js`. A composição
fica no palco; ajustes e fontes ficam numa gaveta recolhível. A tela não usa
mais o formulário inline do editor dedicado. A operação do Deck, os atalhos
do Studio e os dados já gravados não são migrados nem apagados.

| Responsabilidade | Código |
|---|---|
| Geometria com JSDoc, guias, pinça, crop e aspecto | `public/scene-transform-controller.js` |
| Fontes de imagem, câmera, widget e fontes já salvas | `public/scene-editor-sources.js` |
| Autosave, recuperação, debounce e recibo | `public/scene-editor-sync.js`, `server/scene-edit.js` |
| Saída do Studio | `public/scene-output-geometry.js`, seção de saída de `public/studio-app.js` |
| Sanitação e persistência para recarregar dados antigos e novos | `server/scene-layer-fields.js`, WS em `server.js`, projeções públicas Supabase |

O modelo em execução usa centros e dimensões em percentuais da resolução
lógica (1920×1080 ou 1080×1920); o palco é encaixado proporcionalmente no
visor. A estrutura salva continua em campos planos: `x`, `y`, `width`,
`height`, `type` (o valor de persistência para Web Widget é `iframe`),
`rotation` em graus, `scaleX/scaleY`, `crop` em frações 0–1,
`opacity` em fração, `locked`, `visible`, `keepAspectRatio` e configuração
tipada de cada fonte (`src`, `viewportWidth/Height`, `fit`, `facingMode`, etc.).
A ordem na lista de camadas representa Z. Campos novos opcionais só são
gravados quando usados. Ative Prévia para ocultar controles e guias.

O autosave substitui apenas a cena editada, usa a revisão conhecida no
WebSocket autenticado e espera recibo depois da persistência. Em conflito
ou falha, a versão da nuvem volta e a edição fica recuperável naquela tela.
O rascunho de recuperação fica em memória, não em armazenamento persistente;
a interface avisa na saída com mudanças sem confirmação. A revisão é
serializada no processo do Studio, não um protocolo distribuído entre
múltiplas réplicas.

## Transparência e câmera: limite real

O palco e a fonte têm recorte próprio e fundo transparente. Fontes
autorizadas de mesma origem podem receber a regra de fundo dos elementos
raiz; componentes internos como sombras e o branco do próprio QR não são
apagados. Um iframe externo é isolado. Se o provedor pintar um fundo opaco
dentro da página, bloquear embed ou exigir cookies/recursos indisponíveis,
o Studio não pode reescrever esses pixels/controles do provedor. Para saída
transparente nesse cenário, é necessária a URL transparente fornecida pelo
serviço ou uma fonte com canal alfa. Não se faz proxy genérico nem remoção
indiscriminada de pixels brancos.

A câmera do editor é local, sem microfone, e só é aberta após toque explícito.
A saída WebView usa a geometria de composição; no 1.0.13 a facecam nativa
Camera2 do G42 continua com posicionamento retangular, não com todos os
efeitos do editor (giro, crop, espelhamento, encaixe e opacidade dessa facecam
nativa exigem implementação e teste Android próprio). Acesso físico, vídeo
no encoder e widgets de terceiros devem ser testados no aparelho.

## Checklist manual

1. Abra o editor pela cena Gameplay no G42 na vertical e na horizontal.
   Confirme que o palco mantém a proporção e que as mesmas camadas voltam
   ao recarregar. Mudar a orientação do telefone não muda o formato da cena.
2. Adicione imagem com alfa e um widget de teste realmente transparente.
   Veja a imagem por trás nos quatro cantos; teste um QR contendo branco
   dentro da arte. Arraste e gire o widget contra as bordas: não deve vazar.
   Compare o resultado com a saída real do Studio, não só com a seleção.
3. Teste arraste, pinça, alças, crop, snap ao centro, borda, margens e outras
   camadas. Bloqueie uma fonte e confirme que ela não se move. Reordene,
   duplique, exclua e use desfazer/refazer. Os inputs exibem até 1 decimal.
4. Abra/feche a prévia da câmera. Negue a permissão e confirme a mensagem na
   faixa abaixo do palco, sem cobrir controles. Alterne frontal/traseira e
   saia da tela; o indicador do Android deve se apagar ao liberar a câmera.
5. Salve, reabra em outro aparelho e confira que só a cena editada mudou.
   Em duas sessões, edite a mesma cena e simule perda de rede; confira recibo,
   rollback e recuperação. Faça shutdown/reload em homologação para verificar
   a persistência depois de um cold start.

`npm test` executa os contratos Node. O ensaio
`scripts/qa/scene-editor-v2.cjs` usa Playwright e Chromium em viewport móvel,
com WebSocket de teste; não substitui homologação nos aparelhos físicos.

## Sequência de implantação

1. Aplicar as projeções Supabase correspondentes a staging e validar o
   round-trip de todos os campos e uma cena antiga com múltiplos tipos.
2. Em staging, publicar servidor e assets juntos; repetir checklist e confirmar
   que resolver conflito não altera cena corrente, áudio, Deck ou outros IDs.
3. Antes de publicar no Studio oficial, subir a projeção compatível do
   `studio-sync-v2` e validar o estado servido; só então liberar o Render.
   Não publicar os ativos novos sozinhos contra o protocolo anterior.
