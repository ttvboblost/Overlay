# Homologação da retenção de sessões

Rascunho sem implantação. Não executar a limpeza no projeto compartilhado. Este roteiro cobre apenas public.studio_sessions do Studio. Não alcança contas, projetos, mídias, OAuth ou sessões de outros sistemas.

## Diagnóstico agregado (somente leitura)

```sql
WITH eligible AS (
  SELECT least(expires_at, revoked_at) AS ended_at
  FROM public.studio_sessions
  WHERE expires_at <= current_timestamp OR revoked_at <= current_timestamp
)
SELECT count(*) AS ended,
       count(*) FILTER (WHERE ended_at <= current_timestamp - interval '24 hours') AS overdue
FROM eligible;
```

## Ensaio exclusivo em banco separado

Antes de executar, confirmar a referência isolada, verificar dependências, gatilhos e chaves estrangeiras que apontam para sessões. Não copiar dados de produção. Usar contas de teste legítimas. Registrar contagens de sessões válidas, encerradas e de projetos. O limite de 24 h é um prazo máximo, portanto a tarefa horária deve selecionar sessões já encerradas, sem aguardar outras 24 h.

```sql
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
WITH removed AS (
  DELETE FROM public.studio_sessions
  WHERE expires_at <= current_timestamp OR revoked_at <= current_timestamp
  RETURNING 1
)
SELECT count(*) AS removed_count FROM removed;
-- Conferir contagens dentro da transação antes de reverter.
SELECT count(*) AS valid_count FROM public.studio_sessions
WHERE expires_at > current_timestamp AND revoked_at IS NULL;
ROLLBACK;
```

Conferir restauração integral após rollback. Em homologação, verificar que sessões válidas continuam funcionando nos dois aparelhos, que as revogadas não recuperam acesso e que a execução repetida é idempotente. Confirmar isolamento por projeto e testar indisponibilidade e retomada. Não registrar identificadores, cookies ou tokens.

Agendamento e ativação de produção ficam pendentes de homologação e aprovação de privacidade. Monitorar atraso da última execução e contagem de registros vencidos sem dados pessoais.
