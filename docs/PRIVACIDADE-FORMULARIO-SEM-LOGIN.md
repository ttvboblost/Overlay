# Central de Privacidade — formulário sem login (protótipo local)

A escolha registrada na PR #47 era manter **ambos** os caminhos públicos (formulário sem login **e** contato de privacidade dedicado), além do suporte autenticado. O formulário não substitui o e-mail nem os pedidos completos de acesso aos dados. A PR #169 prepara a central e o contato, mas ainda não oferece este formulário. O código desta etapa **não é registrado em server.js** e não está conectado a banco ou serviço de e-mail. Não altera o Studio hospedado.

## Ensaio isolado

`server/privacy-public-intake.js` registra a rota `/privacy/request` apenas com opt-in explícito, origem HTTP literal em 127.0.0.1 com porta, socket loopback e um coletor sintético injetado. Sem configuração explícita, a rota não existe. A configuração recusa origens públicas, não consulta sessão ou conta e não confia em cabeçalhos de proxy. Nenhuma mensagem real sai do processo.

- GET apresenta formulário de acesso público sem login, com e-mail de contato (não necessariamente e-mail da conta), tipo de pedido e descrição, sem anexos ou credenciais. O aviso pede que o titular não envie documentos, segredos ou dados de terceiros.
- POST requer origem exata, rejeita origem ausente/estrangeira e conteúdo diferente de formulário codificado, campos extras, duplicados e limites de tamanho/quantidade excedidos. Não aceita identificadores de conta no caminho ou formulário.
- Há limites locais de janela, cliente e volume global, com memória limitada. IP é apenas uma chave efêmera do limitador, não parte do registro. Atributos de rede não são evidência de identidade.
- A resposta 202 confirma apenas que o coletor de teste recebeu a solicitação; é igual independentemente de endereço de contato, não ecoa dados e não confirma que uma conta existe. Uma falha do coletor devolve erro genérico sem falso comprovante.
- O registro contém apenas UUID aleatório, instante, estado **não verificado**, endereço de contato, categoria e descrição. A categoria “exclusão” é um pedido, não uma ordem executada. Não há código de exclusão, associação a usuário, recuperação de conta, consulta de dados pessoais ou autorização de acesso.
- Sem cache ou recursos de terceiros no formulário. Nenhum token, mensagem, contato ou erro detalhado é gravado em logs pela implementação.

Execução: `node --test tests/privacy-public-intake.test.mjs`. Os testes usam Express em porta local aleatória, coletor em memória e dados fictícios. Verificam recebimento sem login, abertura, ausência de vinculação/ação, igualdade de comprovantes, falsos encaminhamentos, entradas malformadas, limites, falhas e configuração desativada. Não validam e-mail real, canal de operação, WebView físico nem homologação hospedada.

## Portões obrigatórios antes de integrar e publicar

1. Validar com o responsável a identidade do controlador, endereço dedicado monitorado e atendimento real. Manter na central #169 os três caminhos (formulário, e-mail e suporte autenticado), sem divulgar endereço pessoal. Verificar texto de privacidade e procedimento para pedidos completos; não prometer prazo específico, conformidade jurídica ou atendimento que não existe.
2. Definir um coletor durável independente e privado em ambiente isolado, revisar capacidade/custo e política de retenção. Um eventual esquema de fila de solicitações sem login deve **separar pedidos não verificados de contas, sessões e tickets autenticados**, não conceder acesso público ao banco, exigir autorização e isolamento dos operadores, registrar somente os dados mínimos, prevenir duplicação em retry e permitir comprovação de recebimento após persistência. Não criar agora tabela/migração, segredo, caixa de e-mail ou serviço.
3. Definir limites distribuídos e postura contra abuse/bots para o ambiente hospedado, com origem HTTPS fixa, configuração de proxies explicitamente verificada, limites de corpo e filas, identificação de IP confiável ou mecanismo equivalente, tratamento de erros/retries sem persistência ambígua e nenhuma PII em telemetria. O limitador da fixture não é adequado a instâncias múltiplas nem produção.
4. Procedimento humano: verificar identidade por canal apropriado antes de confirmar existência de conta, entregar dados, vincular o pedido a um titular ou alterar/excluir qualquer informação. O e-mail de contato não prova identidade. Aprovação específica e escopo são necessários para exclusão; preservar contas inativas, projetos e dados sujeitos a revisão/exceções. Sem ações automáticas decorrentes da idade de uma conta ou do texto submetido.
5. Homologar do navegador e Android na mesma origem, com pedido de usuário fictício sem sessão, recebimento durável, operador habilitado, validação de identidade e fluxo completo sem exposição de outro titular. Confirmar canal de e-mail separado sem enviar mensagens reais não autorizadas. Não conectar à central pública antes desses portões.

Referência de contexto: [ANPD — direitos do titular](https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados/direito-dos-titulares). Este roteiro técnico não é parecer jurídico.
