import assert from 'node:assert/strict';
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
  const notices = [];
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
      client.on('notice', (n) => notices.push(n.message));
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
    await t.test(
      'lease expiry during a delayed audit withholds the summary and rolls back that access event',
      async () => {
        const id = (n) => '00000000-0000-4000-8000-' + String(n + 493000).padStart(12, '0');
        await runner('api_runtime', id(1), id(10), () =>
          db.query('SELECT app_api.approve_platform_support($1,$2,900,$3)', [
            id(103),
            id(80),
            'Synthetic late-expiry test',
          ]),
        );
        await owner.query(
          "CREATE FUNCTION platform_private.delay_test_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.kind='support_summary_read' THEN RAISE NOTICE 'synthetic delayed audit reached'; PERFORM pg_sleep(0.15); END IF; RETURN NEW; END $$; CREATE TRIGGER delay_test BEFORE INSERT ON platform_private.audit_events FOR EACH ROW EXECUTE FUNCTION platform_private.delay_test_audit()",
        );
        const before = (
          await owner.query(
            "SELECT count(*)::int AS n FROM platform_private.audit_events WHERE kind='support_summary_read'",
          )
        ).rows[0].n;
        try {
          await assert.rejects(
            runner('platform_runtime', null, id(80), async () => {
              await owner.query(
                "UPDATE platform_private.support_grants SET expires_at=clock_timestamp()+interval '100 milliseconds' WHERE id=$1",
                [id(103)],
              );
              return db.query('SELECT app_platform.support_summary($1)', [id(103)]);
            }),
            (e) => e.code === '42501',
          );
          assert.ok(
            notices.includes('synthetic delayed audit reached'),
            'Must enter the delayed audit before expiry, not merely reject an already expired grant.',
          );
          assert.equal(
            (
              await owner.query(
                "SELECT count(*)::int AS n FROM platform_private.audit_events WHERE kind='support_summary_read'",
              )
            ).rows[0].n,
            before,
          );
        } finally {
          await owner.query(
            'DROP TRIGGER delay_test ON platform_private.audit_events; DROP FUNCTION platform_private.delay_test_audit()',
          );
        }
      },
    );
  } finally {
    if (opsReady) await owner.query('ALTER ROLE staging_ci_platform_runtime NOLOGIN');
  }
}
