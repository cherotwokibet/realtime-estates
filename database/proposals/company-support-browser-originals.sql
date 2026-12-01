-- Standalone owner-installed synthetic proposal after browser-identity-state.sql.
-- Dedicated company-support identity profile only; no ordinary API/operator access.
-- AES-GCM command payload, company/actor/operation AAD; no provider credentials.
CREATE TABLE identity.company_support_browser_originals (
 tenant_id uuid NOT NULL,
 actor_id uuid NOT NULL,
 operation_id uuid NOT NULL,
 sealed text NOT NULL CHECK(length(sealed) BETWEEN 39 AND 4096),
 recovery_missing boolean NOT NULL DEFAULT false,
 PRIMARY KEY(tenant_id,actor_id)
);
REVOKE ALL ON identity.company_support_browser_originals FROM PUBLIC;
