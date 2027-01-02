# Homologação da retenção de sessões

Ensaio de QA, sem implantação, migração, cron ou limpeza em produção. Retoma a PR #84 com a main atual. Escopo estrito: `public.studio_sessions`. Não abrange contas, projetos, mídias, OAuth, Clips, histórico de suporte ou outros sistemas.

## Diagnóstico agregado, somente leitura

O arquivo `scripts/qa/ephemeral/session-retention-dry-run.sql` classifica sessões com relógio fixo, contabiliza elegíveis (expiradas ou revogadas até o instante de corte), atrasadas em 24 h e anomalias de revogação futura. O indicador de 24 h vem do roteiro original, não é promessa de prazo legal ou monitor operacional. A autenticação atual já rejeita qualquer `revoked_at` não nulo; um valor futuro é anomalia, deve ser investigado e não deve tornar uma sessão válida nem motivar exclusão antes da data registrada, salvo se já expirada. Não há impressão de PII, hashes ou tokens.

## Ensaio em stack isolada

```sh
# Em runner descartável com Docker local e Supabase CLI fixado:
STUDIO_QA_ALLOW_LOCAL=1 bash scripts/qa/ephemeral/run.sh retention
```

A CI usa stack nova e descartável, loopback, ambiente sem credenciais externas e migrações revisadas (sem seed do proprietário real). Cria oito sessões sintéticas e dois titulares, cenas, conexões e pedidos de privacidade fictícios. Confere classificação em leitura repetida, preservação dos dados e validação de sessão via Edge atual, inclusive revogação futura. Somente no banco descartável, ensaia DELETE com allowlist de hashes gerados para a própria fixture dentro de transação e rollback. Verifica 5 candidatas, 0 na segunda passagem da mesma transação, 2 válidas preservadas, restauração integral das sessões, autenticação de ambas as contas e projetos/solicitações intactos. A rotina aborta se detectar dados ou dependências inesperadas. Nenhuma SQL destrutiva executável em produção foi adicionada.

## Antes de ativar qualquer retenção real

- Confirmar política final e prazo por finalidade, exceções de preservação, atraso de relógio, dependências e responsáveis.
- Homologar o executor operacional em projeto realmente separado, nunca no staging compartilhado; validar bloqueio, indisponibilidade e retomada, lotes limitados, índice apropriado, auditoria agregada e alerta de atraso.
- Verificar o comportamento de cache de sessão no servidor e sessões simultâneas nos aparelhos, o isolamento de Clips, além de backups/fornecedores. A limpeza física de sessão encerrada não equivale à exclusão de conta ou revogação externa.
- Nenhum cron, DELETE real, migração, alteração de privilégios ou deploy deve ocorrer sem a aprovação da fase operacional. Não alegar conformidade jurídica ou prazo atendido com base apenas na CI.

A validação de contas da suíte anterior continua em job separado, sem alterar dados reais.
