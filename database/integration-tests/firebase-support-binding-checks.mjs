// Owned CI PostgreSQL only. Firebase Admin SDK policy responses are injected; no live provider proof.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { PlatformRuntimeDatabase } from '../../apps/api/dist/platform-database.js';
import { PostgresTransactionDatabase } from '../../apps/api/dist/database.js';
import {
  createFirebasePlatformSupportAuthorization,
  createFirebaseCompanySupportAuthorization,
} from '../../apps/api/dist/firebase-support-authorization.js';
import { createPlatformOperationsService } from '../../apps/api/dist/platform-service.js';
import { createCompanySupportService } from '../../apps/api/dist/company-support-service.js';
import { createDevelopmentServer } from '../../apps/api/dist/http.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n + 493000).padStart(12, '0');
const projectId = 'realtor-synthetic-staging';
export async function verifyFirebaseSupportBindingsPostgres(t, owner, ownerUrl) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.REALTOR_POSTGRES_TEST_POLICY, 'owned-disposable-ci-v1');
  const before = (
    await owner.query(
      "SELECT rolcanlogin FROM pg_roles WHERE rolname='staging_ci_platform_runtime'",
    )
  ).rows[0];
  assert.equal(before.rolcanlogin, false);
  await owner.query('ALTER ROLE staging_ci_platform_runtime LOGIN');
  const platformUrl = new URL(ownerUrl);
  platformUrl.username = 'staging_ci_platform_runtime';
  platformUrl.password = 'synthetic-ci-platform-only';
  const companyUrl = new URL(ownerUrl);
  companyUrl.username = 'staging_ci_runtime';
  companyUrl.password = 'synthetic-ci-runtime-only';
  const platformPool = new pg.Pool({
    connectionString: platformUrl.href,
    max: 1,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  const companyPool = new pg.Pool({
    connectionString: companyUrl.href,
    max: 2,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  const runtime = new PlatformRuntimeDatabase(platformPool),
    companyDb = new PostgresTransactionDatabase(companyPool),
    servers = [];
  try {
    await owner.query(
      await readFile(
        new URL('../proposals/platform-firebase-bindings.sql', import.meta.url),
        'utf8',
      ),
    );
    await owner.query(
      'INSERT INTO platform_private.firebase_operator_bindings(project_id,firebase_uid,operator_id) VALUES($1,$2,$3)',
      [projectId, 'operator506', id(80)],
    );
    await owner.query(
      'INSERT INTO identity.firebase_actor_bindings(project_id,firebase_uid,actor_id) VALUES($1,$2,$3)',
      [projectId, 'company506', id(10)],
    );
    await owner.query(
      'INSERT INTO identity.firebase_actor_bindings(project_id,firebase_uid,actor_id) VALUES($1,$2,$3)',
      [projectId, 'agent506', id(11)],
    );
    const subject = { projectId, authTenantId: null, uid: 'operator506' };
    await t.test(
      'Firebase operator tuple lookup uses an attested isolated login and denies company/raw-table profiles',
      async () => {
        assert.equal(await runtime.resolveFirebaseOperator(subject), id(80));
        for (const s of [
          { ...subject, uid: 'company506' },
          { ...subject, projectId: 'other-synthetic-project' },
          { ...subject, authTenantId: 'foreign' },
        ])
          assert.equal(await runtime.resolveFirebaseOperator(s), null);
        await assert.rejects(
          new PlatformRuntimeDatabase(companyPool).resolveFirebaseOperator(subject),
          (e) => e.code === 'UNSAFE_PLATFORM_DATABASE_ROLE',
        );
        await assert.rejects(
          runtime.transaction({ operatorId: id(80), correlationId: id(998) }, (q) =>
            q.query('SELECT * FROM platform_private.firebase_operator_bindings'),
          ),
          (e) => e.code === '42501',
        );
        await assert.rejects(
          companyDb.transaction({ tenantId: id(1), actorId: null, correlationId: id(997) }, (q) =>
            q.query('SELECT app_platform.resolve_firebase_operator($1,NULL,$2)', [
              projectId,
              'operator506',
            ]),
          ),
          (e) => e.code === '42501',
        );
      },
    );
    await t.test(
      'Firebase-policy support HTTP separates company/operator identities and withholds a captured read after binding revocation',
      async () => {
        let disabled = false,
          bindingCalls = 0,
          arm = false,
          captured = false;
        const issued = Math.floor(Date.now() / 1000);
        const verifier = {
          async verifyIdToken(token, checkRevoked) {
            assert.equal(checkRevoked, true);
            if (disabled) throw Error('Synthetic provider revoked');
            const uid = token.split('.')[0];
            return {
              iss: 'https://securetoken.google.com/' + projectId,
              aud: projectId,
              uid,
              sub: uid,
              iat: issued - 10,
              exp: issued + 300,
              auth_time: issued - 10,
              email: 'synthetic@example.test',
              email_verified: true,
              firebase: { sign_in_provider: 'password' },
              role: 'platform-operator',
              actorId: id(80),
              tenantId: id(2),
            };
          },
        };
        const config = { mode: 'synthetic-support-firebase-binding-v1', firebase: { projectId } };
        const operatorAuth = createFirebasePlatformSupportAuthorization(
          config,
          {
            resolveFirebaseOperator: (s) => {
              bindingCalls++;
              return runtime.resolveFirebaseOperator(s);
            },
          },
          { verifier },
        );
        const companyAuth = createFirebaseCompanySupportAuthorization(
          { ...config, tenantId: id(1) },
          companyDb,
          { verifier },
        );
        const operator = createPlatformOperationsService({
          mode: 'synthetic-platform-operations-v1',
          verifyAuthorization: operatorAuth,
          database: runtime,
        });
        const company = createCompanySupportService({
          mode: 'synthetic-platform-operations-v1',
          tenantId: id(1),
          verifyAuthorization: companyAuth,
          database: companyDb,
        });
        const server = createDevelopmentServer(async (request) => {
          const path = new URL(request.url).pathname;
          const response = await (path.startsWith('/v1/company/')
            ? company(request)
            : operator(request));
          if (arm && response.status === 200 && path === '/v1/platform/support/' + id(150)) {
            arm = false;
            captured = true;
            await owner.query(
              'UPDATE platform_private.firebase_operator_bindings SET active=false WHERE project_id=$1 AND firebase_uid=$2',
              [projectId, 'operator506'],
            );
          }
          return response;
        });
        servers.push(server);
        await new Promise((resolve, reject) => {
          server.once('error', reject);
          server.listen(0, '127.0.0.1', resolve);
        });
        const origin = 'http://127.0.0.1:' + server.address().port;
        const request = (path, uid = 'operator506', options = {}) =>
          fetch(origin + path, {
            ...options,
            headers: { authorization: 'Bearer ' + uid + '.payload.signature', ...options.headers },
            redirect: 'error',
          });
        const simultaneous = await Promise.all([
          request('/v1/platform/tenants'),
          request('/v1/platform/tenants'),
        ]);
        for (const response of simultaneous) {
          assert.equal(
            response.status,
            200,
            'single-connection platform pool must not deadlock concurrent requests',
          );
          await response.body.cancel();
        }
        let r = await request('/v1/platform/tenants');
        assert.equal(r.status, 200);
        await r.body.cancel();
        r = await request('/v1/platform/tenants', 'company506');
        assert.equal(r.status, 401);
        await r.body.cancel();
        r = await request('/v1/company/support-session', 'operator506');
        assert.equal(r.status, 401);
        await r.body.cancel();
        r = await request('/v1/company/support-session', 'agent506');
        assert.equal(
          r.status,
          403,
          'JWT claims cannot turn a current agent into a company administrator',
        );
        await r.body.cancel();
        r = await request('/v1/company/support/' + id(150), 'company506', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            operatorId: id(80),
            durationSeconds: 900,
            reason: 'Synthetic Firebase-bound support',
          }),
        });
        assert.equal(r.status, 200);
        const original = (await r.json()).state.original;
        r = await request('/v1/platform/support/' + id(150) + '/authority');
        assert.equal(r.status, 200);
        await r.body.cancel();
        arm = true;
        r = await request('/v1/platform/support/' + id(150));
        assert.equal(r.status, 403);
        assert.equal(captured, true);
        assert.doesNotMatch(await r.text(), /listingCount|tenantId|auditId/);
        const beforeDisabled = bindingCalls;
        disabled = true;
        r = await request('/v1/platform/tenants');
        assert.equal(r.status, 401);
        await r.body.cancel();
        assert.equal(bindingCalls, beforeDisabled, 'provider refusal occurs before SQL mapping');
        disabled = false;
        r = await request('/v1/company/support/' + id(150), 'company506');
        assert.equal(r.status, 200);
        assert.deepEqual((await r.json()).state.original, original);
        await owner.query(
          'UPDATE app_private.memberships SET active=false,revoked_at=clock_timestamp() WHERE tenant_id=$1 AND user_id=$2',
          [id(1), id(10)],
        );
        r = await request('/v1/company/support/' + id(150), 'company506');
        assert.equal(r.status, 401);
        await r.body.cancel();
        await owner.query(
          'UPDATE app_private.memberships SET active=true,revoked_at=NULL WHERE tenant_id=$1 AND user_id=$2',
          [id(1), id(10)],
        );
        const audits = (
          await owner.query(
            'SELECT kind,count(*)::int AS count FROM platform_private.audit_events WHERE grant_id=$1 GROUP BY kind ORDER BY kind',
            [id(150)],
          )
        ).rows;
        assert.deepEqual(audits, [
          { kind: 'approved', count: 1 },
          { kind: 'support_summary_read', count: 1 },
        ]);
        await owner.query(
          'UPDATE platform_private.firebase_operator_bindings SET active=true WHERE project_id=$1 AND firebase_uid=$2',
          [projectId, 'operator506'],
        );
        await owner.query('UPDATE platform_private.operators SET active=false WHERE user_id=$1', [
          id(80),
        ]);
        r = await request('/v1/platform/tenants');
        assert.equal(r.status, 401);
        await r.body.cancel();
        await owner.query('UPDATE platform_private.operators SET active=true WHERE user_id=$1', [
          id(80),
        ]);
      },
    );
  } finally {
    for (const server of servers.reverse()) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await Promise.allSettled([platformPool.end(), companyPool.end()]);
    await owner.query('ALTER ROLE staging_ci_platform_runtime NOLOGIN');
  }
}
