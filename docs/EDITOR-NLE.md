# Editor NLE nativo — Bob Lost Studio

## Diagnóstico da referência
O vídeo enviado mostra o editor 1.0.18 após importar aproximadamente 918,36 s: a prévia permanece preta, o contador fica em 00:00 e, ao alterar o recorte, o total chega a 00:00. A timeline antiga representa cada vídeo por um chip de largura fixa, não pelo tempo real, e a tela toda é rolável (controles superior/inferior cortados). O código anterior reabria a playlist em 0 ao mudar a seleção ou o corte; além disso chamava a cadeia de efeitos de vídeo até quando neutra. O erro exato de decodificador no aparelho não foi observado; a nova arquitetura elimina esses gatilhos e exibe falhas de preview em vez de um preto silencioso.

## Modelo único
NleProject: vídeo V1 sequencial/ripple, áudio original ligado A1, áudio extra A2 posicionado no projeto, texto/overlay T1 com títulos e SRT importado (ancorado ao vídeo). Cada item tem ID estável, URI local, duração do original, In/Out, velocidade percentual, volume, posição e metadados. NleTime usa milissegundos inteiros, mapeia fonte/timeline e calcula timecode de quadro. A faixa de vídeo define o fim; áudio/texto podem ter lacunas, não sobrepor itens na mesma trilha. Um corte que reduz o vídeo limita o fim das trilhas secundárias sem apagar os originais.

NleHistory guarda projeto, seleção, playhead e opções de saída em snapshots limitados. Cada edição confirmada produz uma revisão; gestos temporários, seleção, busca e reprodução não criam histórico. Undo/Redo recuperam o estado anterior e limitam o cursor ao total. CutModel é o único ViewModel, persiste rascunho local e migra clipes da versão anterior; importação e exportação usam permissões SAF, sem upload.

## Componentes
- Toolbar fixa: voltar, desfazer, refazer, adicionar vídeo/áudio/texto/SRT, resolução/FPS e exportar.
- Monitor de altura limitada e controles próprios, PlayerView com SurfaceView compatível com CompositionPlayer, cache de quadro via PixelCopy, aviso de buffer/erro e tentativa de recuperação. ExoPlayer sem efeitos para vídeo neutro; CompositionPlayer quando há efeitos, velocidade, áudio independente ou texto. A mesma fábrica de Composition alimenta exportação e prévia complexa.
- Timeline Canvas virtualizada: escala proporcional ao tempo, régua adaptativa segundo/quadro, playhead dourado, clipes com thumbnails e envelope PCM real (amostragem limitada em mídias longas), áreas fora do trim escurecidas e alças. A2 e T1 são editáveis; A1 acompanha V1.
- Inspector de altura estável com scroll apenas interno: Trim/Split (10/100/1000 ms), velocidade, volume, duplicação/exclusão/movimento e texto. Resolução/cor em diálogo independente. Safe drawing insets em ambas orientações; em horizontal o monitor fica à esquerda da área de edição para preservar altura utilizável das quatro trilhas.

## Gestos e sincronia
Toque seleciona/posiciona; arrastar régua/espaço vazio faz scrub, bordas alteram In/Out com visual de referência, corpo move (V1 reordena/ripple; A2/T1 deslocam com snap para bordas/cursor/quadro). Pinça ancora zoom no ponto entre dedos e permite pan com dois dedos. A confirmação acontece ao soltar; zoom e scrub não alteram a composição. Uma revisão de mídia recompõe o pipeline com cursor preservado. Solicitações de busca obsoletas são canceladas/debounced; callbacks são vinculados ao player atual. O cursor durante reprodução deriva do codec/player, nunca de relógio artificial. O último quadro válido ou frame de apoio local permanece com indicador explícito até a nova prévia. Cache de thumbnails 16 MiB, áudio PCM em janela limitada, nunca onda aleatória. Exporta novo arquivo, não altera original.

## Validação
NleTimelineTest: 918 s, limites In/Out, split, speed/volume, trilhas e gaps, histórico, 200 seeks preservando revisão, snap/timecode. EditorExportTest: Activity real, primeiro frame, playhead saindo de 00:00, scrub, trim/split/undo/redo e MP4 H.264/AAC decodificável; depois composição áudio independente + texto + velocidade com duração verificada e segundo MP4. CI Android 13 usa fixture sintético, sem vídeo privado, conta, upload ou transmissão. Verificação física em Moto G42 permanece indispensável (codec e recursos do aparelho).

## Escopo móvel
V1 é sequencial; A1 acompanha o vídeo, A2 é independente e pode conter vários clipes sem sobreposição; T1 admite títulos e SRT. Não há múltiplas faixas simultâneas de vídeo/PIP, crossfade ou IA nesta etapa: composição multivídeo em tempo real ainda tem limitações do Media3 e pode exceder os recursos de celulares antigos. Não prometer ausência absoluta de bugs. A interface e o modelo permitem extensão controlada.

A QA Android também injeta gestos reais na régua, pinça, alça IN, Split e Undo, além de verificar os pulsos audiovisuais sintéticos em exportações normal e 2× (tolerância de 100 ms).


## Transições (em desenvolvimento, validar em CI antes de integrar)
Cortes adjacentes recebem uma transição por par de IDs estáveis. Dissolução,
fade preto, deslize e zoom usam a sobreposição dos dois clipes, não uma tela
opaca falsa. Duração de 100 a 2000 ms, limitada à metade de cada clipe para
não gerar três decodificadores simultâneos. A duração do projeto considera a
sobreposição. Preview e export usam a mesma composição com duas sequências
intercaladas, ganhos lineares de áudio e máscaras transparentes nos gaps.
Sem transição, preserva-se a composição simples. A resolução de exportação
é limitada a 1080p mesmo em Original, preservando a proporção sem upscale.
Testar vídeo vermelho/azul e audio sintético, duração, cor do quadro
intermediário, seleção do corte, undo/redo e restauração do rascunho.
A aprovação de CI não substitui testes de desempenho real no G42/A01.

## Ferramentas manuais por clipe
A faixa principal aceita fotos JPEG/PNG/WebP (duração inicial de 3 s, ajustável)
e vídeos. Fotos usam o mesmo modelo sem trilha de áudio e a pipeline de
composição, com thumbnails decodificadas em tamanho reduzido. Rotação de 90°,
espelhamento e brilho/contraste/saturação são estados não destrutivos por clipe;
o usuário pode aplicar os ajustes a todos. O projeto mantém os arquivos originais.
O SRT de projeto e a legenda queimada usam a mesma função que considera trim,
velocidade e sobreposição, sem reintroduzir IA. O SRT do clipe continua disponível.
Validação física: Moto G42, Galaxy A01 e Moto G7 Plus (não assumir desempenho/codec).

## Áudio manual multifaixa
Além da trilha original A1, três faixas extras (A2–A4) acomodam áudio simultâneo.
Importação seleciona a primeira faixa sem colisão; o usuário pode mover um item
para outra faixa. Extração reaproveita a fonte, trim, velocidade e nível; silencia
o original sem modificar arquivos e é um passo de undo. Fade in/out em tempo
final é limitado à metade do clipe, combinado com fades de transição.
Preview e export compartilham a mistura. Teste espectral de dois tons confirma
ganho, ausência de duplicação da voz e fades nos dois extremos.

### Interface aprovada (protótipo de 02/01)

- Somente o editor local: cabeçalho com voltar/desfazer/refazer/exportar, prévia real com formato e ampliação, timeline real com zoom/importação e faixa inferior contextual (Cortar, Áudio, Texto, Imagem, Efeitos, Mais). Toque novamente na ferramenta ativa para recolher o painel e ganhar espaço na timeline.
- Retrato: prévia acima da timeline. Paisagem: mesma interface e funções, monitor à esquerda, edição à direita. Os controles acessíveis de transporte, corte e zoom continuam operando o `CutModel`, sem lógica de demonstração. Exportar abre as opções reais e então o seletor de arquivo MP4.
- Resolução 480/720/1080, proporções 16:9, 9:16, 1:1, 4:5 ou original dentro do teto. Dimensões pares para os encoders. A gravação/live não é alterada.
- Ensaios Android: limites reais de monitor/timeline/toolbar em ambas orientações, recolhimento e troca dos painéis, scrub/pinça/corte/undo e reprodução/exportação MP4. Confirmação em aparelhos físicos é uma etapa separada.

- Em telas de pouca altura, as ferramentas contextuais abrem em diálogo sob demanda, preservando a área útil da timeline. Em telas maiores, o painel permanece embutido e pode ser recolhido.
