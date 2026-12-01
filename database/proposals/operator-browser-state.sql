-- Standalone synthetic proposal after browser-identity-state.sql; not normal migrations.
-- Owner installs only after review. Dedicated NOINHERIT LOGIN gets USAGE on identity
-- and SELECT/INSERT/UPDATE/DELETE on this table only. No company bindings or state,
-- original stores, app/platform schemas, runtime roles or binding enrollment rights.
CREATE TABLE identity.operator_browser_state (LIKE identity.browser_state INCLUDING ALL);
REVOKE ALL ON identity.operator_browser_state FROM PUBLIC;
