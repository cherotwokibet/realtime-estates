-- Standalone synthetic owner-installed proposal after platform-operations.sql.
BEGIN;
SET LOCAL ROLE realtor_owner;
CREATE FUNCTION app_api.platform_support_audit_page(p_grant uuid,p_before uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g platform_private.support_grants; anchor platform_private.audit_events;
 events jsonb; next_id uuid; checked timestamptz;
BEGIN
 PERFORM app_private.assert_staff(ARRAY['admin']);
 PERFORM 1 FROM app_private.tenants WHERE id=app_private.context_tenant() FOR SHARE;
 PERFORM 1 FROM app_private.memberships WHERE tenant_id=app_private.context_tenant() AND user_id=app_private.context_actor() FOR SHARE;
 PERFORM app_private.assert_staff(ARRAY['admin']);
 SELECT * INTO g FROM platform_private.support_grants WHERE id=p_grant AND tenant_id=app_private.context_tenant() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Resource unavailable' USING ERRCODE='P0002'; END IF;
 IF p_before IS NOT NULL THEN
  SELECT * INTO anchor FROM platform_private.audit_events WHERE id=p_before AND tenant_id=g.tenant_id AND grant_id=g.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Resource unavailable' USING ERRCODE='P0002'; END IF;
 END IF;
 checked:=clock_timestamp();
 WITH bounded AS MATERIALIZED (
  SELECT id,actor_id,kind,occurred_at FROM platform_private.audit_events
  WHERE tenant_id=g.tenant_id AND grant_id=g.id
   AND (p_before IS NULL OR (occurred_at,id)<(anchor.occurred_at,anchor.id))
  ORDER BY occurred_at DESC,id DESC LIMIT 26
 ), page AS (SELECT * FROM bounded ORDER BY occurred_at DESC,id DESC LIMIT 25)
 SELECT coalesce((SELECT jsonb_agg(jsonb_build_object('eventId',id,'actorId',actor_id,'kind',kind,'occurredAt',floor(extract(epoch FROM occurred_at)*1000)::bigint) ORDER BY occurred_at DESC,id DESC) FROM page),'[]'::jsonb),
 CASE WHEN (SELECT count(*) FROM bounded)>25 THEN (SELECT id FROM page ORDER BY occurred_at,id LIMIT 1) ELSE NULL END
 INTO events,next_id;
 RETURN jsonb_build_object('policy','synthetic-company-support-audit-page-v1','tenantId',g.tenant_id,'grantId',g.id,
 'after',p_before,'next',next_id,'limit',25,'checkedAt',floor(extract(epoch FROM checked)*1000)::bigint,'items',events);
END $$;
REVOKE ALL ON FUNCTION app_api.platform_support_audit_page(uuid,uuid) FROM PUBLIC,platform_runtime,media_coordinator,media_maintenance;
GRANT EXECUTE ON FUNCTION app_api.platform_support_audit_page(uuid,uuid) TO api_runtime;
COMMIT;
