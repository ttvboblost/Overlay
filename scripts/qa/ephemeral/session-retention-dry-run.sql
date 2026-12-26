-- Aggregate-only, point-in-time classification. No mutation or identifiers.
WITH clock AS (
  SELECT :'as_of'::timestamptz AS as_of
), classified AS (
  SELECT least(expires_at, revoked_at) AS ended_at,
         (expires_at <= as_of OR revoked_at <= as_of) AS eligible,
         (revoked_at > as_of) AS future_revocation,
         as_of
  FROM public.studio_sessions CROSS JOIN clock
)
SELECT json_build_object(
  'eligible', count(*) FILTER (WHERE eligible),
  'overdue_24h', count(*) FILTER (WHERE eligible AND ended_at <= as_of - interval '24 hours'),
  'future_revocation_anomalies', count(*) FILTER (WHERE future_revocation)
) FROM classified;
