-- Explicit owner-installed synthetic candidate, after company-onboarding.sql. No automatic activation.
BEGIN;
SET LOCAL ROLE realtor_owner;
CREATE TABLE app_private.company_owner_originals (
 entry_id uuid PRIMARY KEY, tenant_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN('registration','invitation-change')),
 request_hash text NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 key_id text NOT NULL CHECK(key_id ~ '^[a-f0-9]{64}$'),
 sealed text NOT NULL CHECK(length(sealed) BETWEEN 40 AND 131072 AND sealed ~ '^[A-Za-z0-9_-]+$'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE app_private.company_owner_originals ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.company_owner_originals FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON app_private.company_owner_originals TO realtor_owner USING(true) WITH CHECK(true);
REVOKE ALL ON app_private.company_owner_originals FROM PUBLIC,api_runtime,provisioner_runtime;
CREATE FUNCTION app_private.guard_company_owner_original() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'Owner original is immutable' USING ERRCODE='23514'; END $$;
CREATE TRIGGER immutable_company_owner_original BEFORE UPDATE OR DELETE ON app_private.company_owner_originals FOR EACH ROW EXECUTE FUNCTION app_private.guard_company_owner_original();
CREATE FUNCTION app_provision.read_company_owner_original(p_tenant uuid,p_entry uuid,p_kind text,p_hash text,p_key text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r app_private.company_owner_originals;
BEGIN
 IF p_tenant IS NULL OR p_entry IS NULL OR p_kind IS NULL OR p_kind NOT IN('registration','invitation-change') OR p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' OR p_key IS NULL OR p_key !~ '^[a-f0-9]{64}$'
 THEN RAISE EXCEPTION 'Invalid owner original scope' USING ERRCODE='23514'; END IF;
 SELECT * INTO r FROM app_private.company_owner_originals WHERE entry_id=p_entry;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF (r.tenant_id,r.kind,r.request_hash,r.key_id) IS DISTINCT FROM (p_tenant,p_kind,p_hash,p_key)
 THEN RAISE EXCEPTION 'Owner original scope conflict' USING ERRCODE='23505'; END IF;
 RETURN r.sealed;
END $$;
CREATE FUNCTION app_provision.reserve_company_owner_original(p_tenant uuid,p_entry uuid,p_kind text,p_hash text,p_key text,p_sealed text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_tenant IS NULL OR p_entry IS NULL OR p_kind IS NULL OR p_kind NOT IN('registration','invitation-change') OR p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' OR p_key IS NULL OR p_key !~ '^[a-f0-9]{64}$'
 OR p_sealed IS NULL OR length(p_sealed) NOT BETWEEN 40 AND 131072 OR p_sealed !~ '^[A-Za-z0-9_-]+$'
 THEN RAISE EXCEPTION 'Invalid owner original' USING ERRCODE='23514'; END IF;
 INSERT INTO app_private.company_owner_originals(entry_id,tenant_id,kind,request_hash,key_id,sealed) VALUES(p_entry,p_tenant,p_kind,p_hash,p_key,p_sealed)
 ON CONFLICT(entry_id) DO NOTHING;
 RETURN app_provision.read_company_owner_original(p_tenant,p_entry,p_kind,p_hash,p_key);
END $$;
REVOKE ALL ON FUNCTION app_private.guard_company_owner_original() FROM PUBLIC,api_runtime,provisioner_runtime;
REVOKE ALL ON FUNCTION app_provision.read_company_owner_original(uuid,uuid,text,text,text),app_provision.reserve_company_owner_original(uuid,uuid,text,text,text,text) FROM PUBLIC,api_runtime;
GRANT EXECUTE ON FUNCTION app_provision.read_company_owner_original(uuid,uuid,text,text,text),app_provision.reserve_company_owner_original(uuid,uuid,text,text,text,text) TO provisioner_runtime;
COMMIT;
