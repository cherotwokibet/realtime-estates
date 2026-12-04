-- Explicit synthetic owner-installed candidate, after owner invitations and identity actor bindings.
-- No ordinary migration, provider enrollment, caller-selected actor UUID or binding reactivation.
BEGIN;
GRANT USAGE ON SCHEMA identity TO realtor_owner;
-- Column UPDATE permits row locking inside these owner functions; no runtime gets raw UPDATE.
GRANT SELECT,INSERT,UPDATE(active) ON identity.firebase_actor_bindings TO realtor_owner;
SET LOCAL ROLE realtor_owner;
CREATE TABLE app_private.company_owner_firebase_originals (
 invitation_id uuid PRIMARY KEY, operation_id uuid NOT NULL REFERENCES app_private.company_onboarding(operation_id),
 tenant_id uuid NOT NULL, project_id text NOT NULL, auth_tenant_id text NOT NULL,
 firebase_uid text NOT NULL, recipient_email text NOT NULL, invitation_digest text NOT NULL,
 actor_id uuid NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE app_private.company_owner_firebase_originals ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.company_owner_firebase_originals FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON app_private.company_owner_firebase_originals TO realtor_owner USING(true) WITH CHECK(true);
REVOKE ALL ON app_private.company_owner_firebase_originals FROM PUBLIC,api_runtime,provisioner_runtime;
CREATE TRIGGER immutable_owner_firebase_original BEFORE UPDATE OR DELETE ON app_private.company_owner_firebase_originals
 FOR EACH ROW EXECUTE FUNCTION app_private.guard_owner_invitation_history();
CREATE FUNCTION app_provision.reserve_company_owner_firebase_actor(p_operation uuid,p_invitation uuid,p_project text,p_auth_tenant text,p_uid text,p_email text,p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r app_private.company_onboarding; c record; o app_private.company_owner_firebase_originals; b identity.firebase_actor_bindings; actor uuid;
BEGIN
 IF p_operation IS NULL OR p_invitation IS NULL OR p_project IS NULL OR p_project !~ '^[a-z][a-z0-9-]{4,28}[a-z0-9]$'
 OR p_auth_tenant IS NULL OR p_auth_tenant !~ '^[A-Za-z0-9_-]{0,128}$' OR p_uid IS NULL OR length(p_uid) NOT BETWEEN 1 AND 128 OR p_uid ~ '[[:cntrl:][:space:]]'
 OR p_email IS NULL OR length(p_email)>254 OR p_digest IS NULL OR p_digest !~ '^[a-f0-9]{64}$'
 THEN RAISE EXCEPTION 'Invalid owner recipient scope' USING ERRCODE='23514'; END IF;
 SELECT * INTO r FROM app_private.company_onboarding WHERE operation_id=p_operation FOR UPDATE;
 IF NOT FOUND OR r.owner_issuer IS DISTINCT FROM 'https://securetoken.google.com/'||p_project OR r.owner_email IS DISTINCT FROM p_email
 OR r.storage_ready_at IS NULL OR r.hostname_verified_at IS NULL
 THEN RAISE EXCEPTION 'Owner invitation unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM app_private.current_owner_invitation(p_operation);
 IF c.invitation_id IS NULL OR c.invitation_id IS DISTINCT FROM p_invitation OR c.digest IS DISTINCT FROM p_digest
 OR (r.owner_claimed_by IS NULL AND (c.expires_at IS NULL OR clock_timestamp()>=c.expires_at))
 THEN RAISE EXCEPTION 'Current owner invitation unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO o FROM app_private.company_owner_firebase_originals WHERE invitation_id=p_invitation;
 IF FOUND THEN
  IF (o.operation_id,o.tenant_id,o.project_id,o.auth_tenant_id,o.firebase_uid,o.recipient_email,o.invitation_digest)
    IS DISTINCT FROM (p_operation,r.tenant_id,p_project,p_auth_tenant,p_uid,p_email,p_digest)
  THEN RAISE EXCEPTION 'Owner recipient original conflict' USING ERRCODE='23505'; END IF;
  SELECT * INTO b FROM identity.firebase_actor_bindings WHERE project_id=p_project AND auth_tenant_id=p_auth_tenant AND firebase_uid=p_uid FOR UPDATE;
  IF NOT FOUND OR NOT b.active OR b.actor_id IS DISTINCT FROM o.actor_id
  THEN RAISE EXCEPTION 'Owner identity binding unavailable' USING ERRCODE='42501'; END IF;
  actor:=o.actor_id;
 ELSE
  IF r.owner_claimed_by IS NOT NULL THEN RAISE EXCEPTION 'Owner invitation consumed' USING ERRCODE='23505'; END IF;
  INSERT INTO identity.firebase_actor_bindings(project_id,auth_tenant_id,firebase_uid,actor_id,active)
   VALUES(p_project,p_auth_tenant,p_uid,gen_random_uuid(),true) ON CONFLICT DO NOTHING;
  SELECT * INTO b FROM identity.firebase_actor_bindings WHERE project_id=p_project AND auth_tenant_id=p_auth_tenant AND firebase_uid=p_uid FOR UPDATE;
  IF NOT FOUND OR NOT b.active THEN RAISE EXCEPTION 'Owner identity binding unavailable' USING ERRCODE='42501'; END IF;
  actor:=b.actor_id;
  INSERT INTO app_private.company_owner_firebase_originals(invitation_id,operation_id,tenant_id,project_id,auth_tenant_id,firebase_uid,recipient_email,invitation_digest,actor_id)
   VALUES(p_invitation,p_operation,r.tenant_id,p_project,p_auth_tenant,p_uid,p_email,p_digest,actor);
 END IF;
 IF r.owner_claimed_by IS NOT NULL AND r.owner_claimed_by IS DISTINCT FROM actor
 THEN RAISE EXCEPTION 'Owner identity original conflict' USING ERRCODE='23505'; END IF;
 RETURN jsonb_build_object('policy','company-owner-firebase-actor-v1','operationId',p_operation,'invitationId',p_invitation,'tenantId',r.tenant_id,'actorId',actor);
END $$;
REVOKE ALL ON FUNCTION app_provision.reserve_company_owner_firebase_actor(uuid,uuid,text,text,text,text,text) FROM PUBLIC,api_runtime;
GRANT EXECUTE ON FUNCTION app_provision.reserve_company_owner_firebase_actor(uuid,uuid,text,text,text,text,text) TO provisioner_runtime;
-- Recheck and lock the same active UID binding inside the membership transaction, so a
-- revocation committed between the two profiles wins before any company authority is granted.
CREATE FUNCTION app_api.claim_company_owner_firebase(p_operation uuid,p_invitation uuid,p_project text,p_auth_tenant text,p_uid text,p_email text,p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r app_private.company_onboarding; o app_private.company_owner_firebase_originals; b identity.firebase_actor_bindings;
BEGIN
 SELECT * INTO r FROM app_private.company_onboarding WHERE operation_id=p_operation AND tenant_id=app_private.context_tenant() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Owner invitation unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO o FROM app_private.company_owner_firebase_originals WHERE invitation_id=p_invitation;
 IF NOT FOUND OR (o.operation_id,o.tenant_id,o.project_id,o.auth_tenant_id,o.firebase_uid,o.recipient_email,o.invitation_digest,o.actor_id)
   IS DISTINCT FROM (p_operation,r.tenant_id,p_project,p_auth_tenant,p_uid,p_email,p_digest,app_private.context_actor())
 THEN RAISE EXCEPTION 'Owner identity original unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM identity.firebase_actor_bindings WHERE project_id=p_project AND auth_tenant_id=p_auth_tenant AND firebase_uid=p_uid FOR UPDATE;
 IF NOT FOUND OR NOT b.active OR b.actor_id IS DISTINCT FROM o.actor_id
 THEN RAISE EXCEPTION 'Owner identity binding unavailable' USING ERRCODE='42501'; END IF;
 RETURN app_api.claim_company_owner_current(p_operation,p_invitation,r.owner_issuer,p_email,p_digest);
END $$;
REVOKE ALL ON FUNCTION app_api.claim_company_owner_firebase(uuid,uuid,text,text,text,text,text) FROM PUBLIC,provisioner_runtime;
GRANT EXECUTE ON FUNCTION app_api.claim_company_owner_firebase(uuid,uuid,text,text,text,text,text) TO api_runtime;
COMMIT;
