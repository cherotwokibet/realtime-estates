-- Explicit owner-installed follow-on to company-onboarding.sql; no automatic migration/activation.
BEGIN;
SET LOCAL ROLE realtor_owner;
CREATE TABLE app_private.company_owner_invitation_decisions (
 decision_id uuid PRIMARY KEY,operation_id uuid NOT NULL REFERENCES app_private.company_onboarding(operation_id),
 revision bigint NOT NULL CHECK(revision>0),kind text NOT NULL CHECK(kind IN('reissue','revoke')),
 expected_head_id uuid NOT NULL,invitation_digest text,created_at timestamptz NOT NULL,expires_at timestamptz,
 UNIQUE(operation_id,revision),CHECK(decision_id<>operation_id),
 CHECK((kind='revoke' AND invitation_digest IS NULL AND expires_at IS NULL) OR
 (kind='reissue' AND expires_at IS NOT NULL AND invitation_digest IS NOT NULL AND invitation_digest ~ '^[a-f0-9]{64}$' AND expires_at=created_at+interval '24 hours'))
);
CREATE TABLE app_private.company_owner_claim_originals (
 operation_id uuid PRIMARY KEY REFERENCES app_private.company_onboarding(operation_id),
 invitation_id uuid NOT NULL,invitation_digest text NOT NULL CHECK(invitation_digest ~ '^[a-f0-9]{64}$'),actor_id uuid NOT NULL
);
INSERT INTO app_private.company_owner_claim_originals SELECT operation_id,operation_id,invitation_digest,owner_claimed_by
 FROM app_private.company_onboarding WHERE owner_claimed_by IS NOT NULL;
ALTER TABLE app_private.company_owner_invitation_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.company_owner_invitation_decisions FORCE ROW LEVEL SECURITY;
ALTER TABLE app_private.company_owner_claim_originals ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.company_owner_claim_originals FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON app_private.company_owner_invitation_decisions TO realtor_owner USING(true) WITH CHECK(true);
CREATE POLICY owner_only ON app_private.company_owner_claim_originals TO realtor_owner USING(true) WITH CHECK(true);
REVOKE ALL ON app_private.company_owner_invitation_decisions,app_private.company_owner_claim_originals FROM PUBLIC,api_runtime,provisioner_runtime;
CREATE FUNCTION app_private.guard_owner_invitation_history() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'Owner invitation history is append-only' USING ERRCODE='23514'; END $$;
CREATE TRIGGER immutable_owner_invitation_decision BEFORE UPDATE OR DELETE ON app_private.company_owner_invitation_decisions FOR EACH ROW EXECUTE FUNCTION app_private.guard_owner_invitation_history();
CREATE TRIGGER immutable_owner_claim_original BEFORE UPDATE OR DELETE ON app_private.company_owner_claim_originals FOR EACH ROW EXECUTE FUNCTION app_private.guard_owner_invitation_history();

CREATE FUNCTION app_private.current_owner_invitation(p_operation uuid)
RETURNS TABLE(head_id uuid,invitation_id uuid,digest text,created_at timestamptz,expires_at timestamptz)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 WITH latest AS (SELECT * FROM app_private.company_owner_invitation_decisions WHERE operation_id=p_operation ORDER BY revision DESC LIMIT 1)
 SELECT d.decision_id,CASE WHEN d.kind='reissue' THEN d.decision_id ELSE NULL END,d.invitation_digest,d.created_at,d.expires_at FROM latest d
 UNION ALL
 SELECT r.operation_id,r.operation_id,r.invitation_digest,r.created_at,r.invitation_expires_at FROM app_private.company_onboarding r
 WHERE r.operation_id=p_operation AND NOT EXISTS(SELECT 1 FROM latest)
$$;
CREATE FUNCTION app_private.owner_invitation_decision_receipt(d app_private.company_owner_invitation_decisions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('policy','company-owner-invitation-decision-v1','decisionId',d.decision_id,'operationId',d.operation_id,
 'expectedHeadId',d.expected_head_id,'kind',d.kind,'createdAt',floor(extract(epoch FROM d.created_at)*1000)::bigint,
 'expiresAt',CASE WHEN d.expires_at IS NULL THEN NULL ELSE floor(extract(epoch FROM d.expires_at)*1000)::bigint END)
$$;
CREATE FUNCTION app_provision.read_company_owner_invitation(p_operation uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r app_private.company_onboarding; c record;
BEGIN
 SELECT * INTO r FROM app_private.company_onboarding WHERE operation_id=p_operation;
 IF NOT FOUND THEN RAISE EXCEPTION 'Resource unavailable' USING ERRCODE='P0002'; END IF;
 SELECT * INTO c FROM app_private.current_owner_invitation(p_operation);
 RETURN jsonb_build_object('policy','company-owner-invitation-status-v1','operationId',p_operation,'headId',c.head_id,
 'invitationId',c.invitation_id,'createdAt',floor(extract(epoch FROM c.created_at)*1000)::bigint,
 'expiresAt',CASE WHEN c.expires_at IS NULL THEN NULL ELSE floor(extract(epoch FROM c.expires_at)*1000)::bigint END,'ownerClaimedBy',r.owner_claimed_by);
END $$;
CREATE FUNCTION app_provision.change_company_owner_invitation(p_operation uuid,p_decision uuid,p_expected uuid,p_kind text,p_digest text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r app_private.company_onboarding;d app_private.company_owner_invitation_decisions;c record;created timestamptz:=statement_timestamp();v bigint;
BEGIN
 IF p_operation IS NULL OR p_decision IS NULL OR p_expected IS NULL OR p_decision=p_operation OR p_kind IS NULL OR p_kind NOT IN('reissue','revoke')
 OR (p_kind='reissue' AND (p_digest IS NULL OR p_digest !~ '^[a-f0-9]{64}$')) OR (p_kind='revoke' AND p_digest IS NOT NULL)
 THEN RAISE EXCEPTION 'Invalid explicit invitation decision' USING ERRCODE='23514'; END IF;
 SELECT * INTO r FROM app_private.company_onboarding WHERE operation_id=p_operation FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Resource unavailable' USING ERRCODE='P0002'; END IF;
 SELECT * INTO d FROM app_private.company_owner_invitation_decisions WHERE decision_id=p_decision;
 IF FOUND THEN
  IF (d.operation_id,d.expected_head_id,d.kind,d.invitation_digest) IS DISTINCT FROM (p_operation,p_expected,p_kind,p_digest)
  THEN RAISE EXCEPTION 'Original invitation decision conflict' USING ERRCODE='23505'; END IF;
  RETURN app_private.owner_invitation_decision_receipt(d);
 END IF;
 IF r.owner_claimed_by IS NOT NULL THEN RAISE EXCEPTION 'Owner already claimed' USING ERRCODE='23505'; END IF;
 SELECT * INTO c FROM app_private.current_owner_invitation(p_operation);
 IF c.head_id IS DISTINCT FROM p_expected OR (p_kind='revoke' AND c.invitation_id IS NULL)
 THEN RAISE EXCEPTION 'Current invitation changed' USING ERRCODE='23505'; END IF;
 IF p_kind='reissue' AND (p_digest=r.invitation_digest OR EXISTS(SELECT 1 FROM app_private.company_owner_invitation_decisions WHERE operation_id=p_operation AND invitation_digest=p_digest))
 THEN RAISE EXCEPTION 'Reissue requires a new secret' USING ERRCODE='23514'; END IF;
 SELECT coalesce(max(revision),0)+1 INTO v FROM app_private.company_owner_invitation_decisions WHERE operation_id=p_operation;
 INSERT INTO app_private.company_owner_invitation_decisions VALUES(p_decision,p_operation,v,p_kind,p_expected,p_digest,created,
 CASE WHEN p_kind='reissue' THEN created+interval '24 hours' ELSE NULL END) RETURNING * INTO d;
 RETURN app_private.owner_invitation_decision_receipt(d);
END $$;
CREATE FUNCTION app_api.claim_company_owner_current(p_operation uuid,p_invitation uuid,p_issuer text,p_email text,p_digest text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r app_private.company_onboarding;c record;o app_private.company_owner_claim_originals;actor uuid:=app_private.context_actor();tenant uuid:=app_private.context_tenant();
BEGIN
 SELECT * INTO r FROM app_private.company_onboarding WHERE operation_id=p_operation AND tenant_id=tenant FOR UPDATE;
 IF NOT FOUND OR actor IS NULL OR p_issuer IS DISTINCT FROM r.owner_issuer OR p_email IS DISTINCT FROM r.owner_email
 THEN RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE='P0002'; END IF;
 IF r.owner_claimed_by IS NOT NULL THEN
  SELECT * INTO o FROM app_private.company_owner_claim_originals WHERE operation_id=p_operation;
  IF NOT FOUND OR (o.actor_id,o.invitation_id,o.invitation_digest) IS DISTINCT FROM (actor,p_invitation,p_digest)
  THEN RAISE EXCEPTION 'Invitation consumed' USING ERRCODE='23505'; END IF;
  RETURN app_private.onboarding_receipt(r);
 END IF;
 SELECT * INTO c FROM app_private.current_owner_invitation(p_operation);
 IF c.invitation_id IS NULL OR c.invitation_id IS DISTINCT FROM p_invitation OR c.digest IS DISTINCT FROM p_digest
 OR c.expires_at IS NULL OR clock_timestamp()>=c.expires_at OR r.storage_ready_at IS NULL OR r.hostname_verified_at IS NULL
 THEN RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM app_private.tenants WHERE id=tenant AND NOT enabled FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM app_private.memberships WHERE tenant_id=tenant)
 THEN RAISE EXCEPTION 'Company is not an empty onboarding target' USING ERRCODE='23505'; END IF;
 INSERT INTO app_private.memberships(tenant_id,user_id,role,active) VALUES(tenant,actor,'admin',true);
 UPDATE app_private.tenants SET enabled=true WHERE id=tenant;
 PERFORM app_private.audit('company.owner_claimed','company',tenant,NULL,jsonb_build_object('onboardingOperationId',p_operation,'invitationId',p_invitation));
 INSERT INTO app_private.company_owner_claim_originals VALUES(p_operation,p_invitation,p_digest,actor);
 UPDATE app_private.company_onboarding SET owner_claimed_by=actor WHERE operation_id=p_operation RETURNING * INTO r;
 RETURN app_private.onboarding_receipt(r);
END $$;
-- Legacy original claim remains compatible but cannot bypass a replacement or revocation.
CREATE OR REPLACE FUNCTION app_api.claim_company_owner(p_operation uuid,p_issuer text,p_email text,p_digest text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT app_api.claim_company_owner_current(p_operation,p_operation,p_issuer,p_email,p_digest)
$$;
REVOKE ALL ON FUNCTION app_private.guard_owner_invitation_history(),app_private.current_owner_invitation(uuid),app_private.owner_invitation_decision_receipt(app_private.company_owner_invitation_decisions) FROM PUBLIC,api_runtime,provisioner_runtime;
REVOKE ALL ON FUNCTION app_provision.read_company_owner_invitation(uuid),app_provision.change_company_owner_invitation(uuid,uuid,uuid,text,text) FROM PUBLIC,api_runtime;
GRANT EXECUTE ON FUNCTION app_provision.read_company_owner_invitation(uuid),app_provision.change_company_owner_invitation(uuid,uuid,uuid,text,text) TO provisioner_runtime;
REVOKE ALL ON FUNCTION app_api.claim_company_owner_current(uuid,uuid,text,text,text),app_api.claim_company_owner(uuid,text,text,text) FROM PUBLIC,provisioner_runtime;
GRANT EXECUTE ON FUNCTION app_api.claim_company_owner_current(uuid,uuid,text,text,text),app_api.claim_company_owner(uuid,text,text,text) TO api_runtime;
COMMIT;
