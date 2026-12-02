-- Explicit owner-installed candidate only. No migration/startup/cloud activation.
BEGIN;
CREATE ROLE provisioner_runtime NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE SCHEMA app_provision AUTHORIZATION realtor_owner;
SET LOCAL ROLE realtor_owner;
REVOKE ALL ON SCHEMA app_provision FROM PUBLIC,api_runtime;
GRANT USAGE ON SCHEMA app_provision TO provisioner_runtime;
CREATE TABLE app_private.company_onboarding (
 operation_id uuid PRIMARY KEY,tenant_id uuid NOT NULL UNIQUE REFERENCES app_private.tenants(id),
 hostname text NOT NULL UNIQUE,request jsonb NOT NULL,owner_email text NOT NULL,owner_issuer text NOT NULL,
 invitation_digest text NOT NULL CHECK(invitation_digest ~ '^[a-f0-9]{64}$'),
 challenge text NOT NULL CHECK(challenge ~ '^[A-Za-z0-9_-]{43}$'),
 created_at timestamptz NOT NULL,invitation_expires_at timestamptz NOT NULL,
 storage_ready_at timestamptz,storage_root_id uuid,hostname_verified_at timestamptz,owner_claimed_by uuid,
 CHECK(invitation_expires_at=created_at+interval '24 hours'), CHECK((storage_ready_at IS NULL)=(storage_root_id IS NULL))
);
CREATE TABLE app_private.company_quotas (
 tenant_id uuid PRIMARY KEY REFERENCES app_private.tenants(id),
 max_listings integer NOT NULL CHECK(max_listings BETWEEN 1 AND 100000),
 max_staff integer NOT NULL CHECK(max_staff BETWEEN 1 AND 10000),
 max_media_registrations integer NOT NULL CHECK(max_media_registrations BETWEEN 1 AND 1000000)
);
ALTER TABLE app_private.company_onboarding ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.company_onboarding FORCE ROW LEVEL SECURITY;
ALTER TABLE app_private.company_quotas ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.company_quotas FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON app_private.company_onboarding TO realtor_owner USING(true) WITH CHECK(true);
CREATE POLICY owner_only ON app_private.company_quotas TO realtor_owner USING(true) WITH CHECK(true);
REVOKE ALL ON app_private.company_onboarding,app_private.company_quotas FROM PUBLIC,api_runtime,provisioner_runtime;

CREATE FUNCTION app_private.guard_onboarding_original() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF (NEW.operation_id,NEW.tenant_id,NEW.hostname,NEW.request,NEW.owner_email,NEW.owner_issuer,NEW.invitation_digest,NEW.challenge,NEW.created_at,NEW.invitation_expires_at)
 IS DISTINCT FROM (OLD.operation_id,OLD.tenant_id,OLD.hostname,OLD.request,OLD.owner_email,OLD.owner_issuer,OLD.invitation_digest,OLD.challenge,OLD.created_at,OLD.invitation_expires_at)
 OR (OLD.storage_root_id IS NOT NULL AND NEW.storage_root_id IS DISTINCT FROM OLD.storage_root_id)
 OR (OLD.storage_ready_at IS NOT NULL AND NEW.storage_ready_at IS DISTINCT FROM OLD.storage_ready_at)
 OR (OLD.hostname_verified_at IS NOT NULL AND NEW.hostname_verified_at IS DISTINCT FROM OLD.hostname_verified_at)
 OR (OLD.owner_claimed_by IS NOT NULL AND NEW.owner_claimed_by IS DISTINCT FROM OLD.owner_claimed_by)
 THEN RAISE EXCEPTION 'Original onboarding is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER immutable_onboarding_original BEFORE UPDATE ON app_private.company_onboarding FOR EACH ROW EXECUTE FUNCTION app_private.guard_onboarding_original();

CREATE FUNCTION app_private.onboarding_receipt(r app_private.company_onboarding) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('policy','company-onboarding-receipt-v1','operationId',r.operation_id,'tenantId',r.tenant_id,
 'request',r.request,'storageNamespace',r.tenant_id,'storageRootId',r.storage_root_id,'challenge',r.challenge,
 'createdAt',floor(extract(epoch FROM r.created_at)*1000)::bigint,
 'invitationExpiresAt',floor(extract(epoch FROM r.invitation_expires_at)*1000)::bigint,
 'storageReadyAt',CASE WHEN r.storage_ready_at IS NULL THEN NULL ELSE floor(extract(epoch FROM r.storage_ready_at)*1000)::bigint END,
 'hostnameVerifiedAt',CASE WHEN r.hostname_verified_at IS NULL THEN NULL ELSE floor(extract(epoch FROM r.hostname_verified_at)*1000)::bigint END,
 'ownerClaimedBy',r.owner_claimed_by)
$$;

CREATE FUNCTION app_provision.register_company(p_request jsonb,p_issuer text,p_digest text,p_challenge text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r app_private.company_onboarding; tenant uuid; op uuid; slug text; name text; hostname text; email text;
 q jsonb; listing_limit integer;staff_limit integer;media_limit integer;created timestamptz:=statement_timestamp();
BEGIN
 IF p_request IS NULL OR jsonb_typeof(p_request)<>'object' OR (SELECT count(*) FROM jsonb_object_keys(p_request))<>7
 OR NOT p_request ?& ARRAY['policy','operationId','tenantId','brand','hostname','ownerEmail','quotas']
 THEN RAISE EXCEPTION 'Invalid onboarding' USING ERRCODE='23514'; END IF;
 -- Exact seven command fields; policy is not an extra authority/role field.
 IF (SELECT count(*) FROM jsonb_object_keys(p_request))<>7 OR p_request->>'policy'<>'company-onboarding-v1'
 OR p_request->>'tenantId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
 OR p_request->>'operationId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
 OR p_digest IS NULL OR p_digest !~ '^[a-f0-9]{64}$' OR p_challenge IS NULL OR p_challenge !~ '^[A-Za-z0-9_-]{43}$'
 OR p_issuer IS NULL OR length(p_issuer)>300 OR (p_issuer !~ '^https://[a-z0-9.-]+(/[A-Za-z0-9_/-]+)?$' AND p_issuer !~ '^http://127\.0\.0\.1:[1-9][0-9]{0,4}$')
 THEN RAISE EXCEPTION 'Invalid onboarding' USING ERRCODE='23514'; END IF;
 tenant:=(p_request->>'tenantId')::uuid;op:=(p_request->>'operationId')::uuid;
 slug:=p_request->'brand'->>'slug';name:=p_request->'brand'->>'companyName';hostname:=p_request->>'hostname';email:=p_request->>'ownerEmail';q:=p_request->'quotas';
 IF tenant=op OR jsonb_typeof(p_request->'brand')<>'object' OR p_request->'brand'->>'tenantId' IS DISTINCT FROM tenant::text
 OR slug IS NULL OR length(slug)>63 OR slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
 OR name IS NULL OR name<>btrim(name) OR length(name) NOT BETWEEN 1 AND 160
 OR hostname IS NULL OR length(hostname)>253 OR hostname<>lower(hostname)
 OR hostname !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'
 OR email IS NULL OR length(email)>254 OR email<>lower(btrim(email)) OR email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
 OR jsonb_typeof(q)<>'object' OR (SELECT count(*) FROM jsonb_object_keys(q))<>3 OR NOT q ?& ARRAY['maxListings','maxStaff','maxMediaRegistrations']
 OR q->>'maxListings' !~ '^[1-9][0-9]{0,6}$' OR q->>'maxStaff' !~ '^[1-9][0-9]{0,6}$' OR q->>'maxMediaRegistrations' !~ '^[1-9][0-9]{0,6}$'
 THEN RAISE EXCEPTION 'Invalid onboarding' USING ERRCODE='23514'; END IF;
 listing_limit:=(q->>'maxListings')::integer;staff_limit:=(q->>'maxStaff')::integer;media_limit:=(q->>'maxMediaRegistrations')::integer;
 IF listing_limit>100000 OR staff_limit>10000 OR media_limit>1000000 THEN RAISE EXCEPTION 'Invalid capacity' USING ERRCODE='23514'; END IF;
 -- Serialize reservation without permitting concurrent retries to create different companies.
 PERFORM pg_advisory_xact_lock(hashtextextended('onboard-operation:'||op::text,0));
 SELECT * INTO r FROM app_private.company_onboarding WHERE operation_id=op FOR UPDATE;
 IF FOUND THEN
  IF r.request<>p_request OR r.owner_issuer<>p_issuer OR r.invitation_digest<>p_digest OR r.challenge<>p_challenge
  THEN RAISE EXCEPTION 'Original onboarding changed' USING ERRCODE='23505'; END IF;
  RETURN app_private.onboarding_receipt(r);
 END IF;
 INSERT INTO app_private.tenants(id,slug,display_name,enabled) VALUES(tenant,slug,name,false);
 INSERT INTO app_private.company_quotas VALUES(tenant,listing_limit,staff_limit,media_limit);
 INSERT INTO app_private.company_onboarding(operation_id,tenant_id,hostname,request,owner_email,owner_issuer,invitation_digest,challenge,created_at,invitation_expires_at)
 VALUES(op,tenant,hostname,p_request,email,p_issuer,p_digest,p_challenge,created,created+interval '24 hours') RETURNING * INTO r;
 RETURN app_private.onboarding_receipt(r);
END $$;

CREATE FUNCTION app_provision.read_company_onboarding(p_operation uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r app_private.company_onboarding;
BEGIN
 SELECT * INTO r FROM app_private.company_onboarding WHERE operation_id=p_operation;
 IF NOT FOUND THEN RAISE EXCEPTION 'Resource unavailable' USING ERRCODE='P0002'; END IF;
 RETURN app_private.onboarding_receipt(r);
END $$;

CREATE FUNCTION app_provision.confirm_company_namespace(p_operation uuid,p_root uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r app_private.company_onboarding;
BEGIN
 SELECT * INTO r FROM app_private.company_onboarding WHERE operation_id=p_operation FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Resource unavailable' USING ERRCODE='P0002'; END IF;
 IF p_root IS NULL OR (r.storage_root_id IS NOT NULL AND r.storage_root_id<>p_root) THEN RAISE EXCEPTION 'Namespace root mismatch' USING ERRCODE='23514'; END IF;
 IF r.storage_ready_at IS NULL THEN
  IF EXISTS(SELECT 1 FROM app_private.listings WHERE tenant_id=r.tenant_id) OR EXISTS(SELECT 1 FROM app_private.media_jobs WHERE tenant_id=r.tenant_id)
  OR EXISTS(SELECT 1 FROM app_private.memberships WHERE tenant_id=r.tenant_id)
  THEN RAISE EXCEPTION 'New namespace is not empty' USING ERRCODE='23514'; END IF;
  UPDATE app_private.company_onboarding SET storage_ready_at=clock_timestamp(),storage_root_id=p_root WHERE operation_id=p_operation RETURNING * INTO r;
 END IF;
 RETURN app_private.onboarding_receipt(r);
END $$;

CREATE FUNCTION app_provision.confirm_company_hostname(p_operation uuid,p_hostname text,p_challenge text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r app_private.company_onboarding;
BEGIN
 SELECT * INTO r FROM app_private.company_onboarding WHERE operation_id=p_operation FOR UPDATE;
 IF NOT FOUND OR r.hostname<>p_hostname OR r.challenge<>p_challenge THEN RAISE EXCEPTION 'Resource unavailable' USING ERRCODE='P0002'; END IF;
 IF r.hostname_verified_at IS NULL THEN
  UPDATE app_private.company_onboarding SET hostname_verified_at=clock_timestamp() WHERE operation_id=p_operation RETURNING * INTO r;
 END IF;
 RETURN app_private.onboarding_receipt(r);
END $$;

CREATE FUNCTION app_api.claim_company_owner(p_operation uuid,p_issuer text,p_email text,p_digest text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r app_private.company_onboarding; actor uuid:=app_private.context_actor();tenant uuid:=app_private.context_tenant();
BEGIN
 SELECT * INTO r FROM app_private.company_onboarding WHERE operation_id=p_operation AND tenant_id=tenant FOR UPDATE;
 IF NOT FOUND OR actor IS NULL OR p_issuer IS DISTINCT FROM r.owner_issuer OR p_email IS DISTINCT FROM r.owner_email
 OR p_digest IS DISTINCT FROM r.invitation_digest THEN RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE='P0002'; END IF;
 IF r.owner_claimed_by IS NOT NULL THEN
  IF r.owner_claimed_by<>actor THEN RAISE EXCEPTION 'Invitation consumed' USING ERRCODE='23505'; END IF;
  RETURN app_private.onboarding_receipt(r);
 END IF;
 IF clock_timestamp()>=r.invitation_expires_at OR r.storage_ready_at IS NULL OR r.hostname_verified_at IS NULL
 THEN RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM app_private.tenants WHERE id=tenant AND NOT enabled FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM app_private.memberships WHERE tenant_id=tenant)
 THEN RAISE EXCEPTION 'Company is not an empty onboarding target' USING ERRCODE='23505'; END IF;
 INSERT INTO app_private.memberships(tenant_id,user_id,role,active) VALUES(tenant,actor,'admin',true);
 UPDATE app_private.tenants SET enabled=true WHERE id=tenant;
 PERFORM app_private.audit('company.owner_claimed','company',tenant,NULL,jsonb_build_object('onboardingOperationId',p_operation));
 UPDATE app_private.company_onboarding SET owner_claimed_by=actor WHERE operation_id=p_operation RETURNING * INTO r;
 RETURN app_private.onboarding_receipt(r);
END $$;

CREATE FUNCTION app_private.enforce_company_capacity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE q app_private.company_quotas; used bigint;
BEGIN
 SELECT * INTO q FROM app_private.company_quotas WHERE tenant_id=NEW.tenant_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='memberships' THEN
  IF NOT NEW.active OR NEW.role='customer' THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND OLD.tenant_id=NEW.tenant_id AND OLD.user_id=NEW.user_id AND OLD.active AND OLD.role IN ('agent','admin') THEN RETURN NEW; END IF;
  SELECT count(*) INTO used FROM app_private.memberships WHERE tenant_id=NEW.tenant_id AND active AND role IN ('agent','admin');
  IF used>=q.max_staff THEN RAISE EXCEPTION 'Company staff capacity reached' USING ERRCODE='23514'; END IF;
 ELSIF TG_TABLE_NAME='listings' THEN
  SELECT count(*) INTO used FROM app_private.listings WHERE tenant_id=NEW.tenant_id;
  IF used>=q.max_listings THEN RAISE EXCEPTION 'Company listing capacity reached' USING ERRCODE='23514'; END IF;
 ELSIF TG_TABLE_NAME='media_jobs' THEN
  SELECT count(*) INTO used FROM app_private.media_jobs WHERE tenant_id=NEW.tenant_id;
  IF used>=q.max_media_registrations THEN RAISE EXCEPTION 'Company media registration capacity reached' USING ERRCODE='23514'; END IF;
 ELSE RAISE EXCEPTION 'Unsupported quota target' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER company_staff_capacity BEFORE INSERT OR UPDATE ON app_private.memberships FOR EACH ROW EXECUTE FUNCTION app_private.enforce_company_capacity();
CREATE TRIGGER company_listing_capacity BEFORE INSERT ON app_private.listings FOR EACH ROW EXECUTE FUNCTION app_private.enforce_company_capacity();
CREATE TRIGGER company_media_capacity BEFORE INSERT ON app_private.media_jobs FOR EACH ROW EXECUTE FUNCTION app_private.enforce_company_capacity();
REVOKE ALL ON FUNCTION app_private.onboarding_receipt(app_private.company_onboarding),app_private.enforce_company_capacity() FROM PUBLIC,api_runtime,provisioner_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app_provision FROM PUBLIC,api_runtime;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app_provision TO provisioner_runtime;
REVOKE ALL ON FUNCTION app_api.claim_company_owner(uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_api.claim_company_owner(uuid,text,text,text) TO api_runtime;
COMMIT;
