-- Explicit independent support identity candidate. Not a normal migration or production bootstrap.
-- Apply only after platform-operations.sql. Enrollment/revocation stays with a reviewed owner process.
-- Company Firebase bindings and JWT role/company claims never confer platform operator access.
BEGIN;
SET LOCAL ROLE realtor_owner;
CREATE TABLE platform_private.firebase_operator_bindings (
 project_id text NOT NULL CHECK(project_id ~ '^[a-z][a-z0-9-]{4,28}[a-z0-9]$'),
 auth_tenant_id text NOT NULL DEFAULT '' CHECK(auth_tenant_id ~ '^[A-Za-z0-9_-]{0,128}$'),
 firebase_uid text NOT NULL CHECK(char_length(firebase_uid) BETWEEN 1 AND 128 AND firebase_uid !~ '[[:cntrl:][:space:]]'),
 operator_id uuid NOT NULL REFERENCES platform_private.operators(user_id),
 active boolean NOT NULL DEFAULT true,
 PRIMARY KEY(project_id,auth_tenant_id,firebase_uid)
);
ALTER TABLE platform_private.firebase_operator_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_private.firebase_operator_bindings FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON platform_private.firebase_operator_bindings TO realtor_owner USING(true) WITH CHECK(true);
REVOKE ALL ON platform_private.firebase_operator_bindings FROM PUBLIC,api_runtime,platform_runtime,media_coordinator,media_maintenance;
CREATE FUNCTION app_platform.resolve_firebase_operator(p_project text,p_auth_tenant text,p_uid text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE resolved uuid;
BEGIN
 IF p_project IS NULL OR p_project !~ '^[a-z][a-z0-9-]{4,28}[a-z0-9]$'
 OR coalesce(p_auth_tenant,'') !~ '^[A-Za-z0-9_-]{0,128}$'
 OR p_uid IS NULL OR char_length(p_uid) NOT BETWEEN 1 AND 128 OR p_uid ~ '[[:cntrl:][:space:]]'
 THEN RETURN NULL; END IF;
 SELECT b.operator_id INTO resolved FROM platform_private.firebase_operator_bindings b
 JOIN platform_private.operators o ON o.user_id=b.operator_id
 WHERE b.project_id=p_project AND b.auth_tenant_id=coalesce(p_auth_tenant,'') AND b.firebase_uid=p_uid
 AND b.active AND o.active FOR SHARE OF b,o;
 RETURN resolved;
END $$;
REVOKE ALL ON FUNCTION app_platform.resolve_firebase_operator(text,text,text) FROM PUBLIC,api_runtime,media_coordinator,media_maintenance;
GRANT EXECUTE ON FUNCTION app_platform.resolve_firebase_operator(text,text,text) TO platform_runtime;
COMMIT;
