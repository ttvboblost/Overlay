# Bob Lost Studio 2.0 — critérios de liberação

Candidato consolidado sobre `e625d30`, sem Premium/Stripe. Não é release pública. Não reproduzir branches antigas em bloco. Main e produção permanecem intactas até validar o candidato e o responsável aprovar publicação.

## Testar antes de integrar

- CI de segurança, Node, APIs, mobile Chrome, Android debug/unsigned (unit tests, lint, emulador) e Supabase descartável (contas, restore e retenção). Não usar produção para fixtures, apagar dados, emitir transmissão ou executar revogação real.
- GIF: importar o mesmo original acima de 500 KiB pelo Editor de Cenas e pela Biblioteca. Não aumentar teto de 50 MiB sem capacidade real de armazenamento e orçamento; arquivo pesado é aviso, não bloqueio abaixo do limite. Verificar URL, persistência, orientação, transparência e animação no resultado.
- Mixer: preservar BM-800/V8 e áudio Discord, seleção manual, mudo, desconectar/reconectar; outras interfaces compatíveis são opcionais e não exigem compras.
- Login G7 Plus (Android 10): abrir e entrar, usar o fallback dentro do app se necessário, retornar, fechar/reabrir, sessão persistente. O modo nativo combinado tela+facecam requer Android 11+; não confundir com capacidade de instalar ou câmera independente.
- G42 (Android 11+ confirmado no aparelho): gravar OFF live, câmera antes/depois, tela com geometria e rotação, repetir Stinger 5 s e conferir corte/áudio no MP4. Testar filtro de cada fonte separadamente. Se handcam VDO.Ninja for usada, fonte web independente; não duplicar áudio. Não abrir live pública para QA.
- Editor NLE: importar trecho de gravação existente, salto de timeline seguido de Play, pausa/retorno, fim, exportar amostra e verificar áudio/imagem. Validar saída MP4, não só preview.
- Deck + Chat somente leitura; MOD CENTER é local de envio, lateral em horizontal. Confirmação real de viewer Twitch depende de sessão do provedor, não só conexão OAuth. Validar com conteúdo/autorização do titular e sem enviar mensagens de teste a terceiros.
- Privacidade: protótipos de exclusão/retensão não são executor operacional. Exportação parcial desativada no servidor e na Edge por padrão. Homologação precisa projeto isolado e credenciais sintéticas; proibição de acessar Studio/Chatbot de produção, Clips e atualizador. Atendimento e canal público ainda precisam validação operacional antes de liberar fluxo LGPD. Não alegar conformidade total.
- Clips: validar PR independente no repositório publicado e health; não confundir a cópia histórica desta monorepo.

## Distribuição

Somente um APK final com versão 2.0 (identificador preservado `com.boblost.studio` e versionCode maior que qualquer release/versão instalada), assinatura oficial original e SHA-256 real do APK. Não substituir asset existente sem conferir assinatura e versão. Validar release/tag/URL e manifesto interno coerentes; não anunciar atualização antes de publicar e verificar. Nenhuma instalação, assinatura nova ou publicação é realizada por este checklist.
