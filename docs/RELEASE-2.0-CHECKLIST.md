# Bob Lost Studio 2.0 — critérios de liberação

Candidato consolidado sobre `e625d30`, sem Premium/Stripe. Não é release pública. Não reproduzir branches antigas em bloco. Main e produção permanecem intactas até validar o candidato e o responsável aprovar publicação.

## Testar antes de integrar

- CI de segurança, Node, APIs, mobile Chrome, Android debug/unsigned (unit tests, lint, emulador) e Supabase descartável (contas, restore e retenção). Não usar produção para fixtures, apagar dados, emitir transmissão ou executar revogação real.
- GIF: importar o mesmo original acima de 500 KiB pelo Editor de Cenas e pela Biblioteca. Não aumentar teto de 50 MiB sem capacidade real de armazenamento e orçamento; arquivo pesado é aviso, não bloqueio abaixo do limite. Verificar URL, persistência, orientação, transparência e animação no resultado.
- Mixer: preservar BM-800/V8 e áudio Discord, seleção manual, mudo, desconectar/reconectar; outras interfaces compatíveis são opcionais e não exigem compras.
- Login G7 Plus (Android 10): abrir e entrar, usar o fallback dentro do app se necessário, retornar, fechar/reabrir, sessão persistente. A capacidade do compositor tela+facecam agora é avaliada a partir de Android 10 (API 29): promoção real de serviço em primeiro plano e permissão CAMERA; o tipo foreground CAMERA é exigido a partir de API 30. Isso não comprova o G7 Plus físico: ensaiar gravação offline, início em cena sem câmera, mudança para cena com câmera, rotação, Deck off/on e liberação ao final.
- G42 e A01 (validar versão e capacidade real no aparelho): gravar OFF live, câmera antes/depois, tela com geometria e rotação, repetir Stinger 5 s e conferir corte/áudio no MP4. Testar filtro de cada fonte separadamente. Se handcam VDO.Ninja for usada, fonte web independente; não duplicar áudio. Não abrir live pública para QA.
- Editor NLE: importar trecho de gravação existente, salto de timeline seguido de Play, pausa/retorno, fim, exportar amostra e verificar áudio/imagem. Validar saída MP4, não só preview.
- Deck + Chat somente leitura; MOD CENTER é local de envio, lateral em horizontal. Confirmação real de viewer Twitch depende de sessão do provedor, não só conexão OAuth. Validar com conteúdo/autorização do titular e sem enviar mensagens de teste a terceiros.
- Privacidade: protótipos de exclusão/retensão não são executor operacional. Exportação parcial desativada no servidor e na Edge por padrão. Homologação precisa projeto isolado e credenciais sintéticas; proibição de acessar Studio/Chatbot de produção, Clips e atualizador. Atendimento e canal público ainda precisam validação operacional antes de liberar fluxo LGPD. Não alegar conformidade total.
- Clips: validar PR independente no repositório publicado e health; não confundir a cópia histórica desta monorepo.

## Distribuição

Somente um APK final com versão 2.0 (identificador preservado `com.boblost.studio` e versionCode maior que qualquer release/versão instalada), assinatura oficial original e SHA-256 real do APK. Não substituir asset existente sem conferir assinatura e versão. Validar release/tag/URL e manifesto interno coerentes; não anunciar atualização antes de publicar e verificar. Nenhuma instalação, assinatura nova ou publicação é realizada por este checklist.

### Câmera nativa por sessão

- A produção de vídeo de tela com overlays (fora do modo competitivo) mantém
  uma câmera Camera2 no transmissor/gravador autorizado, inclusive ao iniciar
  em cena sem camada de câmera. A prévia real usa a saída do encoder.
- A lente explícita mais recente (frontal/traseira) prevalece sobre escolha
  frontal anterior; câmera USB desconhecida não é substituída silenciosamente.
- Cenas alteram apenas posição, espelho e visibilidade do filtro; não abrem
  outro produtor. Desligar a captura no Deck libera a câmera; um Deck remoto
  só pode reativar a captura se a sessão nativa já foi armada localmente.
  Permissão negada/revogada ou falha do hardware exige ação local.
- Sem overlays, no modo competitivo ou com a câmera escolhida como fonte
  principal (não a facecam sobre a tela), a composição descrita não se aplica.
  Os fluxos externos e a câmera principal mantêm seus controles existentes.
- A validação de troca repetida, retrato/paisagem, live+gravação e imagem real
  precisa ser física em dispositivos compatíveis, inclusive G7 Plus API 29.
