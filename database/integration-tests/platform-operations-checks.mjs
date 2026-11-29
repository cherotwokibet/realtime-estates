import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import { verifyPlatformOperationsCandidate } from '../test-helpers/platform-operations-cases.mjs';
// Called only after the existing runner's owned/disposable CI target and schema checks.
export async function verifyPlatformOperationsPostgres(t, owner, ownerUrl) {
  const current = new AsyncLocalStorage();
  const db = {
    query: (...args) => (current.getStore() ?? owner).query(...args),
    exec: (sql) => (current.getStore() ?? owner).query(sql),
  };
  let opsReady = false;
  const runner = async (role, tenant, actor, fn) => {
    if (role === 'platform_runtime' && !opsReady) {
      await owner.query(
        "CREATE ROLE staging_ci_platform_runtime LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD 'synthetic-ci-platform-only'; GRANT platform_runtime TO staging_ci_platform_runtime",
      );
      opsReady = true;
    }
    const url = new URL(ownerUrl);
    url.username =
      role === 'platform_runtime' ? 'staging_ci_platform_runtime' : 'staging_ci_runtime';
    url.password =
      role === 'platform_runtime' ? 'synthetic-ci-platform-only' : 'synthetic-ci-runtime-only';
    const client = new pg.Client({
      connectionString: url.href,
      connectionTimeoutMillis: 5000,
      statement_timeout: 10000,
    });
    try {
      await client.connect();
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE ' + role);
      await client.query(
        "SELECT set_config('realtor.tenant_id',$1,true),set_config('realtor.actor_id',$2,true),set_config('realtor.platform_actor_id',$3,true)",
        [tenant ?? '', actor ?? '', actor ?? ''],
      );
      const result = await current.run(client, fn);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      await client.end();
    }
  };
  try {
    await verifyPlatformOperationsCandidate(t, db, { migrate: false, runner, realRoles: true });
  } finally {
    if (opsReady) await owner.query('ALTER ROLE staging_ci_platform_runtime NOLOGIN');
  }
}
