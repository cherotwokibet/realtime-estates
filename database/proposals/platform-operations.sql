-- Explicitly installed synthetic candidate; absent from normal migrations and production startup.
BEGIN;
CREATE ROLE platform_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE SCHEMA platform_private AUTHORIZATION realtor_owner;
CREATE SCHEMA app_platform AUTHORIZATION realtor_owner;
SET LOCAL ROLE realtor_owner;
REVOKE ALL ON SCHEMA platform_private,app_platform FROM PUBLIC,api_runtime,media_coordinator,media_maintenance;
GRANT USAGE ON SCHEMA app_platform TO platform_runtime;
CREATE TABLE platform_private.operators (
 user_id uuid PRIMARY KEY,active boolean NOT NULL DEFAULT true
);
CREATE TABLE platform_private.support_grants (
 id uuid PRIMARY KEY,tenant_id uuid NOT NULL REFERENCES app_private.tenants(id),operator_id uuid NOT NULL REFERENCES platform_private.operators(user_id),
 approver_id uuid NOT NULL,duration_seconds integer NOT NULL CHECK(duration_seconds BETWEEN 60 AND 3600),reason text NOT NULL,
 approved_at timestamptz NOT NULL,expires_at timestamptz NOT NULL,revoked_at timestamptz,
 FOREIGN KEY(tenant_id,approver_id) REFERENCES app_private.memberships(tenant_id,user_id),
 CHECK(expires_at>approved_at)
);
CREATE TABLE platform_private.audit_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL REFERENCES app_private.tenants(id),
 grant_id uuid REFERENCES platform_private.support_grants(id),actor_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('approved','revoked','support_summary_read')),
 occurred_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE TRIGGER immutable_platform_audit BEFORE UPDATE OR DELETE ON platform_private.audit_events FOR EACH ROW EXECUTE FUNCTION app_private.immutable_audit();
CREATE INDEX support_audit_recent ON platform_private.audit_events(tenant_id,grant_id,occurred_at DESC,id DESC);
ALTER TABLE platform_private.operators ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.operators FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.support_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.support_grants FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_private.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON platform_private.operators TO realtor_owner USING(true) WITH CHECK(true);
CREATE POLICY owner_only ON platform_private.support_grants TO realtor_owner USING(true) WITH CHECK(true);
CREATE POLICY owner_only ON platform_private.audit_events TO realtor_owner USING(true) WITH CHECK(true);
REVOKE ALL ON ALL TABLES IN SCHEMA platform_private FROM PUBLIC,api_runtime,platform_runtime,media_coordinator,media_maintenance;

CREATE FUNCTION platform_private.assert_operator() RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid;
BEGIN
 actor:=nullif(current_setting('realtor.platform_actor_id',true),'')::uuid;
 PERFORM 1 FROM platform_private.operators WHERE user_id=actor AND active FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN actor;
END $$;
-- No private listing/contact facts, counts, infrastructure identifiers or credentials in this directory.
CREATE FUNCTION app_platform.tenant_statuses(p_after uuid,p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM platform_private.assert_operator();
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='23514'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('tenantId',id,'slug',slug,'displayName',display_name,'enabled',enabled) ORDER BY id)
 FROM (SELECT id,slug,display_name,enabled FROM app_private.tenants WHERE p_after IS NULL OR id>p_after ORDER BY id LIMIT p_limit) t),'[]'::jsonb);
END $$;
CREATE FUNCTION app_api.approve_platform_support(p_grant uuid,p_operator uuid,p_seconds integer,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prior platform_private.support_grants; approved timestamptz:=statement_timestamp();
BEGIN
 PERFORM app_private.assert_staff(ARRAY['admin']);
 IF p_grant IS NULL OR p_operator IS NULL OR p_seconds IS NULL OR p_seconds NOT BETWEEN 60 AND 3600
 OR p_reason IS NULL OR p_reason<>btrim(p_reason) OR char_length(p_reason) NOT BETWEEN 1 AND 500
 OR p_reason<>normalize(p_reason,NFC) OR p_reason ~ '[[:cntrl:]<>]' OR p_reason ~ U&'[\202A-\202E\2066-\2069]'
 THEN RAISE EXCEPTION 'Invalid support approval' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM app_private.tenants WHERE id=app_private.context_tenant() FOR UPDATE;
 PERFORM 1 FROM app_private.memberships WHERE tenant_id=app_private.context_tenant() AND user_id=app_private.context_actor() FOR SHARE;
 PERFORM app_private.assert_staff(ARRAY['admin']);
 PERFORM 1 FROM platform_private.operators WHERE user_id=p_operator AND active FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Resource unavailable' USING ERRCODE='P0002'; END IF;
 -- Serialize the globally unique original across companies without revealing a foreign grant.
 PERFORM pg_advisory_xact_lock(hashtextextended('platform-support:'||p_grant::text,0));
 SELECT * INTO prior FROM platform_private.support_grants WHERE id=p_grant;
 IF FOUND THEN
  IF prior.tenant_id<>app_private.context_tenant() OR prior.approver_id<>app_private.context_actor()
  THEN RAISE EXCEPTION 'Resource unavailable' USING ERRCODE='P0002'; END IF;
  IF ROW(prior.operator_id,prior.duration_seconds,prior.reason) IS DISTINCT FROM ROW(p_operator,p_seconds,p_reason)
  THEN RAISE EXCEPTION 'Original conflict' USING ERRCODE='23505'; END IF;
 ELSE
  INSERT INTO platform_private.support_grants(id,tenant_id,operator_id,approver_id,duration_seconds,reason,approved_at,expires_at)
  VALUES(p_grant,app_private.context_tenant(),p_operator,app_private.context_actor(),p_seconds,p_reason,approved,approved+make_interval(secs=>p_seconds)) RETURNING * INTO prior;
  INSERT INTO platform_private.audit_events(tenant_id,grant_id,actor_id,kind) VALUES(prior.tenant_id,prior.id,prior.approver_id,'approved');
 END IF;
 RETURN jsonb_build_object('grantId',prior.id,'tenantId',prior.tenant_id,'operatorId',prior.operator_id,'approverId',prior.approver_id,'approvedAt',prior.approved_at,'expiresAt',prior.expires_at,'revokedAt',prior.revoked_at);
END $$;
CREATE FUNCTION app_api.revoke_platform_support(p_grant uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prior platform_private.support_grants;
BEGIN
 PERFORM app_private.assert_staff(ARRAY['admin']);
 PERFORM 1 FROM app_private.tenants WHERE id=app_private.context_tenant() FOR UPDATE;
 PERFORM 1 FROM app_private.memberships WHERE tenant_id=app_private.context_tenant() AND user_id=app_private.context_actor() FOR SHARE;
 PERFORM app_private.assert_staff(ARRAY['admin']);
 SELECT * INTO prior FROM platform_private.support_grants WHERE id=p_grant AND tenant_id=app_private.context_tenant() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Resource unavailable' USING ERRCODE='P0002'; END IF;
 IF prior.revoked_at IS NULL THEN
  UPDATE platform_private.support_grants SET revoked_at=statement_timestamp() WHERE id=p_grant;
  INSERT INTO platform_private.audit_events(tenant_id,grant_id,actor_id,kind) VALUES(prior.tenant_id,prior.id,app_private.context_actor(),'revoked');
 END IF;
END $$;
CREATE FUNCTION platform_private.authorized_support_grant(p_grant uuid) RETURNS platform_private.support_grants
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid;g platform_private.support_grants;tenant uuid;
BEGIN
 actor:=platform_private.assert_operator();
 -- Find only a candidate owned by this operator, then use the same tenant-first lock order as approval/revocation.
 SELECT tenant_id INTO tenant FROM platform_private.support_grants WHERE id=p_grant AND operator_id=actor;
 IF NOT FOUND THEN RAISE EXCEPTION 'Resource unavailable' USING ERRCODE='P0002'; END IF;
 PERFORM 1 FROM app_private.tenants WHERE id=tenant AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO g FROM platform_private.support_grants WHERE id=p_grant AND operator_id=actor FOR SHARE;
 PERFORM 1 FROM app_private.memberships WHERE tenant_id=tenant AND user_id=g.approver_id AND active AND role='admin' FOR SHARE;
 IF NOT FOUND OR g.revoked_at IS NOT NULL OR g.expires_at<=clock_timestamp()
 THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN g;
END $$;
CREATE FUNCTION app_platform.operator_authority() RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT platform_private.assert_operator() $$;
CREATE FUNCTION app_platform.support_authority(p_grant uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g platform_private.support_grants;
BEGIN
 g:=platform_private.authorized_support_grant(p_grant);
 RETURN jsonb_build_object('tenantId',g.tenant_id,'grantId',g.id,'operatorId',g.operator_id,'validUntil',floor(extract(epoch FROM g.expires_at)*1000)::bigint);
END $$;
CREATE FUNCTION app_platform.support_summary(p_grant uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid;g platform_private.support_grants;tenant uuid;event_id uuid;result jsonb;
BEGIN
 g:=platform_private.authorized_support_grant(p_grant);
 actor:=g.operator_id;tenant:=g.tenant_id;
 -- A successful read never escapes before its append-only access audit commits.
 INSERT INTO platform_private.audit_events(tenant_id,grant_id,actor_id,kind) VALUES(tenant,g.id,actor,'support_summary_read') RETURNING id INTO event_id;
 result:=jsonb_build_object('tenantId',tenant,'grantId',g.id,'auditId',event_id,
 'listingCount',(SELECT count(*) FROM app_private.listings WHERE tenant_id=tenant),
 'pendingReviewCount',(SELECT count(*) FROM app_private.listing_revisions WHERE tenant_id=tenant AND state='pending'));
 IF g.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform_private,app_platform FROM PUBLIC,api_runtime,platform_runtime,media_coordinator,media_maintenance;
-- Company-owned original facts never include mutable revocation status. Reads are admin-only.
CREATE FUNCTION app_api.platform_support_admin_authority() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM app_private.assert_staff(ARRAY['admin']);
 PERFORM 1 FROM app_private.tenants WHERE id=app_private.context_tenant() FOR SHARE;
 PERFORM 1 FROM app_private.memberships WHERE tenant_id=app_private.context_tenant() AND user_id=app_private.context_actor() FOR SHARE;
 PERFORM app_private.assert_staff(ARRAY['admin']);
 RETURN jsonb_build_object('tenantId',app_private.context_tenant(),'actorId',app_private.context_actor());
END $$;
REVOKE ALL ON FUNCTION app_api.platform_support_admin_authority() FROM PUBLIC,platform_runtime,media_coordinator,media_maintenance;
GRANT EXECUTE ON FUNCTION app_api.platform_support_admin_authority() TO api_runtime;
CREATE FUNCTION app_api.platform_support_state(p_grant uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g platform_private.support_grants; checked timestamptz; available boolean; events jsonb; total integer;
BEGIN
 PERFORM app_private.assert_staff(ARRAY['admin']);
 PERFORM 1 FROM app_private.tenants WHERE id=app_private.context_tenant() FOR SHARE;
 PERFORM 1 FROM app_private.memberships WHERE tenant_id=app_private.context_tenant() AND user_id=app_private.context_actor() FOR SHARE;
 PERFORM app_private.assert_staff(ARRAY['admin']);
 SELECT * INTO g FROM platform_private.support_grants WHERE id=p_grant AND tenant_id=app_private.context_tenant() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Resource unavailable' USING ERRCODE='P0002'; END IF;
 checked:=clock_timestamp();
 available:=g.revoked_at IS NULL AND g.expires_at>checked
 AND EXISTS(SELECT 1 FROM platform_private.operators WHERE user_id=g.operator_id AND active)
 AND EXISTS(SELECT 1 FROM app_private.memberships WHERE tenant_id=g.tenant_id AND user_id=g.approver_id AND active AND role='admin');
 SELECT count(*) INTO total FROM (SELECT 1 FROM platform_private.audit_events WHERE tenant_id=g.tenant_id AND grant_id=g.id LIMIT 51) bounded;
 SELECT coalesce(jsonb_agg(jsonb_build_object('eventId',id,'actorId',actor_id,'kind',kind,'occurredAt',floor(extract(epoch FROM occurred_at)*1000)::bigint) ORDER BY occurred_at DESC,id DESC),'[]'::jsonb)
 INTO events FROM (SELECT id,actor_id,kind,occurred_at FROM platform_private.audit_events WHERE tenant_id=g.tenant_id AND grant_id=g.id ORDER BY occurred_at DESC,id DESC LIMIT 50) recent;
 RETURN jsonb_build_object('original',jsonb_build_object('grantId',g.id,'tenantId',g.tenant_id,'approverId',g.approver_id,
 'request',jsonb_build_object('operatorId',g.operator_id,'durationSeconds',g.duration_seconds,'reason',g.reason),
 'approvedAt',floor(extract(epoch FROM g.approved_at)*1000)::bigint,'expiresAt',floor(extract(epoch FROM g.expires_at)*1000)::bigint),
 'current',jsonb_build_object('available',available,'revokedAt',CASE WHEN g.revoked_at IS NULL THEN NULL ELSE floor(extract(epoch FROM g.revoked_at)*1000)::bigint END,'checkedAt',floor(extract(epoch FROM checked)*1000)::bigint),
 'audit',events,'auditTruncated',total>50);
END $$;
REVOKE ALL ON FUNCTION app_api.platform_support_state(uuid) FROM PUBLIC,platform_runtime,media_coordinator,media_maintenance;
GRANT EXECUTE ON FUNCTION app_api.platform_support_state(uuid) TO api_runtime;
REVOKE ALL ON FUNCTION app_api.approve_platform_support(uuid,uuid,integer,text),app_api.revoke_platform_support(uuid) FROM PUBLIC,platform_runtime,media_coordinator,media_maintenance;
GRANT EXECUTE ON FUNCTION app_api.approve_platform_support(uuid,uuid,integer,text),app_api.revoke_platform_support(uuid) TO api_runtime;
GRANT EXECUTE ON FUNCTION app_platform.tenant_statuses(uuid,integer),app_platform.support_summary(uuid),app_platform.operator_authority(),app_platform.support_authority(uuid) TO platform_runtime;
COMMIT;
