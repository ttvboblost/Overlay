CREATE OR REPLACE FUNCTION public.reorder_user_channels(ordered_ids uuid[]) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE total integer;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_authorized() THEN RAISE EXCEPTION 'Unauthorized'; END IF;
 PERFORM id FROM public.user_channels WHERE user_id=auth.uid() FOR UPDATE;
 SELECT count(*) INTO total FROM public.user_channels WHERE user_id=auth.uid();
 IF cardinality(ordered_ids)<>total OR (SELECT count(DISTINCT value) FROM unnest(ordered_ids) value)<>total OR EXISTS(SELECT 1 FROM unnest(ordered_ids) value WHERE NOT EXISTS(SELECT 1 FROM public.user_channels c WHERE c.id=value AND c.user_id=auth.uid())) THEN RAISE EXCEPTION 'Invalid channel order'; END IF;
 UPDATE public.user_channels c SET position=o.ordinality-1,updated_at=now() FROM unnest(ordered_ids) WITH ORDINALITY AS o(id,ordinality) WHERE c.id=o.id AND c.user_id=auth.uid();
END; $$;
REVOKE ALL ON FUNCTION public.reorder_user_channels(uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.reorder_user_channels(uuid[]) TO authenticated,service_role;