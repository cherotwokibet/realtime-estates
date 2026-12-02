import { verifyPlatformSocketRelease } from './platform-socket-release-checks.mjs';
import { createServer } from 'node:http';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { createPlatformOperationsService } from '../../apps/api/dist/platform-service.js';
import { PlatformRuntimeDatabase } from '../../apps/api/dist/platform-database.js';
import { createIdentityVerifier, parseBearerHeader } from '../../apps/api/dist/auth.js';
import { createDevelopmentServer } from '../../apps/api/dist/http.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { verifySupportAuditPages } from '../test-helpers/support-audit-page-cases.mjs';
import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import { verifyPlatformOperationsCandidate } from '../test-helpers/platform-operations-cases.mjs';
import { verifyCompanySupportHttp } from '../test-helpers/company-support-http-cases.mjs';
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
    await owner.query(
      await readFile(
        new URL('../proposals/platform-support-audit-pages.sql', import.meta.url),
        'utf8',
      ),
    );
    await t.test(
      'actual restricted PostgreSQL support audit pages preserve timestamp ties, reject crossed cursors and append no read events',
      async () => {
        const id = (n) => '00000000-0000-4000-8000-' + String(n + 493000).padStart(12, '0');
        await verifySupportAuditPages({
          owner,
          asCompany: (fn) => runner('api_runtime', id(1), id(10), () => fn(db)),
          tenantId: id(1),
          operatorId: id(80),
          grantId: id(510100),
          otherGrantId: id(510101),
        });
      },
    );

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

    await t.test(
      'signed operator HTTP binds real isolated platform pool and rechecks consent after commit',
      async (signedTest) => {
        const id = (n) => '00000000-0000-4000-8000-' + String(n + 493000).padStart(12, '0');
        const servers = [];
        const url = new URL(ownerUrl);
        url.username = 'staging_ci_platform_runtime';
        url.password = 'synthetic-ci-platform-only';
        const pool = new pg.Pool({
          connectionString: url.href,
          max: 2,
          connectionTimeoutMillis: 5000,
          statement_timeout: 10000,
        });
        const runtime = new PlatformRuntimeDatabase(pool);
        const listen = (s) =>
          new Promise((resolve, reject) => {
            s.once('error', reject);
            s.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + s.address().port));
          });
        const close = (s) =>
          new Promise((resolve) => {
            s.closeAllConnections();
            s.close(resolve);
          });
        try {
          for (const grant of [104, 105])
            await runner('api_runtime', id(1), id(10), () =>
              db.query('SELECT app_api.approve_platform_support($1,$2,900,$3)', [
                id(grant),
                id(80),
                'Synthetic signed platform HTTP',
              ]),
            );
          const keys = await generateKeyPair('RS256'),
            jwk = {
              ...(await exportJWK(keys.publicKey)),
              alg: 'RS256',
              kid: 'platform494-network',
              use: 'sig',
            };
          const jwks = createServer((_req, res) => {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ keys: [jwk] }));
          });
          servers.push(jwks);
          const issuer = await listen(jwks);
          const verify = createIdentityVerifier({
            issuer,
            audience: 'synthetic-platform494-network',
            jwksUrl: issuer + '/jwks',
            allowLoopbackHttpForTests: true,
          });
          let revokeAfterCommit = false,
            captured = false;
          const service = createPlatformOperationsService({
            mode: 'synthetic-platform-operations-v1',
            verifyAuthorization: (r) =>
              verify(parseBearerHeader(r.headers.get('authorization') ?? undefined)),
            database: {
              transaction: async (ctx, fn) => {
                const result = await runtime.transaction(ctx, fn);
                if (revokeAfterCommit && !captured) {
                  captured = true;
                  await runner('api_runtime', id(1), id(10), () =>
                    db.query('SELECT app_api.revoke_platform_support($1)', [id(105)]),
                  );
                }
                return result;
              },
            },
          });
          const server = createDevelopmentServer(service);
          servers.push(server);
          const origin = await listen(server);
          const token = (subject = id(80), audience = 'synthetic-platform494-network') =>
            new SignJWT({ role: 'admin', tenantId: id(2), actorId: id(10) })
              .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
              .setIssuer(issuer)
              .setAudience(audience)
              .setSubject(subject)
              .setIssuedAt()
              .setExpirationTime('5m')
              .sign(keys.privateKey);
          const request = async (path, subject, audience) =>
            fetch(origin + path, {
              headers: { authorization: 'Bearer ' + (await token(subject, audience)) },
              redirect: 'error',
            });
          let r = await request('/v1/platform/tenants?after=' + id(0) + '&limit=1');
          assert.equal(r.status, 200);
          assert.equal((await r.json()).items[0].tenantId, id(1));
          r = await request('/v1/platform/support/' + id(104));
          assert.equal(r.status, 200);
          assert.equal((await r.json()).summary.listingCount, 2);
          assert.equal((await request('/v1/platform/tenants', id(10))).status, 403);
          assert.equal(
            (await request('/v1/platform/tenants', id(80), 'synthetic-company-audience')).status,
            401,
          );
          await signedTest.test(
            'pure signed support authority rechecks restricted SQL revocation without another access audit',
            async () => {
              const count = async () =>
                (
                  await owner.query(
                    "SELECT count(*)::int AS n FROM platform_private.audit_events WHERE grant_id=$1 AND kind='support_summary_read'",
                    [id(104)],
                  )
                ).rows[0].n;
              const before = await count();
              const allowed = await request('/v1/platform/support/' + id(104) + '/authority');
              assert.equal(allowed.status, 200);
              const observation = await allowed.json();
              assert.equal(observation.policy, 'synthetic-platform-support-authority-v1');
              assert.equal(observation.tenantId, id(1));
              assert.equal(observation.grantId, id(104));
              assert.ok(observation.observedUntil > observation.checkedAt);
              assert.ok(observation.observedUntil - observation.checkedAt <= 15000);
              assert.ok(observation.observedUntil <= observation.validUntil);
              assert.equal(await count(), before);
              await runner('api_runtime', id(1), id(10), () =>
                db.query('SELECT app_api.revoke_platform_support($1)', [id(104)]),
              );
              const denied = await request('/v1/platform/support/' + id(104) + '/authority');
              assert.equal(denied.status, 403);
              assert.doesNotMatch(await denied.text(), /tenantId|validUntil|listingCount/);
              assert.equal(await count(), before);
            },
          );
          revokeAfterCommit = true;
          r = await request('/v1/platform/support/' + id(105));
          assert.equal(r.status, 403);
          assert.ok(!(await r.text()).includes('listingCount'));
          await verifyPlatformSocketRelease(signedTest, {
            owner,
            ownerUrl,
            runtime,
            runner,
            db,
            id,
            verify: (r) => verify(parseBearerHeader(r.headers.get('authorization') ?? undefined)),
            token,
            listen,
            close,
          });
          const apiUrl = new URL(ownerUrl);
          apiUrl.username = 'staging_ci_runtime';
          apiUrl.password = 'synthetic-ci-runtime-only';
          const apiPool = new pg.Pool({
            connectionString: apiUrl.href,
            max: 1,
            connectionTimeoutMillis: 5000,
          });
          try {
            await assert.rejects(
              new PlatformRuntimeDatabase(apiPool).transaction(
                { operatorId: id(80), correlationId: id(999) },
                (q) => q.query('SELECT app_platform.tenant_statuses(NULL,1)'),
              ),
              (e) => e.code === 'UNSAFE_PLATFORM_DATABASE_ROLE',
            );
          } finally {
            await apiPool.end();
          }
        } finally {
          for (const server of servers.reverse()) await close(server);
          await pool.end();
        }
      },
    );
    await t.test(
      'signed company approval recovery and audit remain stable after operator access and revocation on restricted PostgreSQL logins',
      async () => {
        const id = (n) => '00000000-0000-4000-8000-' + String(n + 493000).padStart(12, '0');
        await verifyCompanySupportHttp({
          tenant: id(1),
          otherTenant: id(2),
          admin: id(10),
          agent: id(11),
          operator: id(80),
          grant: id(106),
          companyDatabase: {
            transaction: (ctx, fn) =>
              runner('api_runtime', ctx.tenantId, ctx.actorId, () => fn(db)),
          },
          operatorDatabase: {
            transaction: (ctx, fn) =>
              runner('platform_runtime', null, ctx.operatorId, () => fn(db)),
          },
        });
      },
    );
  } finally {
    if (opsReady) await owner.query('ALTER ROLE staging_ci_platform_runtime NOLOGIN');
  }
}
