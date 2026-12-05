-- Explicit owner-installed follow-on to Firebase owner bootstrap. No automatic deployment/migration.
BEGIN;
SET LOCAL ROLE realtor_owner;
CREATE FUNCTION app_provision.read_company_owner_runtime_binding(p_operation uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('policy','company-owner-runtime-binding-v1','operationId',o.operation_id,
  'tenantId',o.tenant_id,'projectId',f.project_id,'authTenantId',f.auth_tenant_id)
 FROM app_private.company_onboarding o
 JOIN app_private.company_owner_claim_originals c ON c.operation_id=o.operation_id AND c.actor_id=o.owner_claimed_by
 JOIN app_private.company_owner_firebase_originals f ON f.operation_id=o.operation_id
  AND f.invitation_id=c.invitation_id AND f.invitation_digest=c.invitation_digest
  AND f.actor_id=c.actor_id AND f.tenant_id=o.tenant_id
 JOIN app_private.tenants t ON t.id=o.tenant_id AND t.enabled
 JOIN identity.firebase_actor_bindings b ON b.project_id=f.project_id AND b.auth_tenant_id=f.auth_tenant_id
  AND b.firebase_uid=f.firebase_uid AND b.actor_id=f.actor_id AND b.active
 WHERE o.operation_id=p_operation AND o.storage_ready_at IS NOT NULL AND o.hostname_verified_at IS NOT NULL
  AND o.owner_issuer='https://securetoken.google.com/'||f.project_id
  AND EXISTS(SELECT 1 FROM app_private.memberships m WHERE m.tenant_id=o.tenant_id AND m.user_id=f.actor_id
   AND m.role='admin' AND m.active AND m.revoked_at IS NULL)
$$;
REVOKE ALL ON FUNCTION app_provision.read_company_owner_runtime_binding(uuid) FROM PUBLIC,api_runtime;
GRANT EXECUTE ON FUNCTION app_provision.read_company_owner_runtime_binding(uuid) TO provisioner_runtime;
COMMIT;
