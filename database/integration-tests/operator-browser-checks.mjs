// Owned disposable PostgreSQL only. Provider SDK responses are injected, not live Google proof.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { PlatformRuntimeDatabase } from '../../apps/api/dist/platform-database.js';
import { createPlatformOperationsService } from '../../apps/api/dist/platform-service.js';
import { createFirebasePlatformSupportAuthorization } from '../../apps/api/dist/firebase-support-authorization.js';
import { verifyOperatorGateway } from '../../apps/api/tests/operator-gateway-scenarios.mjs';
import {
  assertSafeIdentityConnection,
  createIdentityDatabase,
} from '../../apps/api/dist/identity-database.js';
import { createFirebaseOperatorBrowserRuntime } from '../../apps/api/dist/firebase-operator-browser-runtime.js';
import { createFirebaseBrowserIdentity } from '../../apps/api/dist/firebase-browser-identity.js';
import { createPostgresBrowserIdentityStore } from '../../apps/api/dist/browser-identity-store.js';
import {
  createFirebaseTokenVerifier,
  createPostgresFirebaseActorResolver,
} from '../../apps/api/dist/firebase-identity.js';
import {
  config,
  projectId,
  tenantId,
  operatorId,
  actorId,
  verifyIsolation,
  request,
  begin,
} from '../../apps/api/tests/operator-browser-scenarios.mjs';
export async function verifyOperatorBrowserPostgres(t, owner, ownerUrl) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.REALTOR_POSTGRES_TEST_POLICY, 'owned-disposable-ci-v1');
  const user = 'staging_ci_operator_identity',
    pools = [];
  const poolFor = (name, password) => {
    const url = new URL(ownerUrl);
    url.username = name;
    url.password = password;
    const pool = new pg.Pool({
      connectionString: url.href,
      max: 1,
      connectionTimeoutMillis: 5000,
      statement_timeout: 10000,
    });
    pools.push(pool);
    return pool;
  };
  const configFor = (name) => ({
    kind: 'tls-url',
    connectionString:
      'postgres://' + name + ':synthetic-only@synthetic.invalid/app?sslmode=verify-full',
  });
  const before = (
    await owner.query(
      "SELECT rolcanlogin FROM pg_roles WHERE rolname='staging_ci_platform_runtime'",
    )
  ).rows[0];
  assert.equal(before.rolcanlogin, false);
  try {
    const proposal = await readFile(
      new URL('../proposals/operator-browser-state.sql', import.meta.url),
      'utf8',
    );
    await owner.query('BEGIN; SET LOCAL ROLE staging_ci_identity_owner;' + proposal + 'COMMIT;');
    await owner.query(`CREATE ROLE ${user} LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD 'synthetic-ci-operator-identity-only';
   GRANT USAGE ON SCHEMA identity TO ${user};GRANT SELECT,INSERT,UPDATE,DELETE ON identity.operator_browser_state TO ${user};
   ALTER ROLE staging_ci_platform_runtime LOGIN;`);
    const operatorPool = poolFor(user, 'synthetic-ci-operator-identity-only');
    const companyPool = poolFor('staging_ci_identity_auth', 'synthetic-ci-browser-only');
    const platformPool = poolFor('staging_ci_platform_runtime', 'synthetic-ci-platform-only');
    const platform = new PlatformRuntimeDatabase(platformPool);
    await t.test(
      'operator browser storage accepts only a separate attested login and denies company and platform database profiles',
      async () => {
        for (const [pool, profile, allowed] of [
          [operatorPool, 'platform-operator', true],
          [operatorPool, 'auth', false],
          [companyPool, 'platform-operator', false],
          [platformPool, 'platform-operator', false],
        ]) {
          const client = await pool.connect();
          try {
            if (allowed) await assertSafeIdentityConnection(client, profile, user);
            else await assert.rejects(assertSafeIdentityConnection(client, profile));
          } finally {
            client.release();
          }
        }
        for (const table of [
          'identity.browser_state',
          'identity.firebase_actor_bindings',
          'platform_private.firebase_operator_bindings',
        ])
          await assert.rejects(
            operatorPool.query('SELECT * FROM ' + table),
            (e) => e.code === '42501',
          );
        for (const privilege of [
          'SELECT ON identity.browser_state',
          'SELECT ON identity.firebase_actor_bindings',
          'USAGE ON SCHEMA app_platform',
        ]) {
          await owner.query('GRANT ' + privilege + ' TO ' + user);
          try {
            const client = await operatorPool.connect();
            try {
              await assert.rejects(assertSafeIdentityConnection(client, 'platform-operator', user));
            } finally {
              client.release();
            }
          } finally {
            await owner.query('REVOKE ' + privilege + ' FROM ' + user);
          }
        }
      },
    );
    await t.test(
      'operator browser protocol uses current separate Firebase bindings and keeps company cookies, state and logout independent',
      async () => {
        await owner.query('INSERT INTO platform_private.operators(user_id) VALUES($1)', [
          operatorId,
        ]);
        await owner.query(
          'INSERT INTO platform_private.firebase_operator_bindings(project_id,firebase_uid,operator_id) VALUES($1,$2,$3)',
          [projectId, 'operator507', operatorId],
        );
        await owner.query(
          'INSERT INTO identity.firebase_actor_bindings(project_id,firebase_uid,actor_id) VALUES($1,$2,$3)',
          [projectId, 'company507', actorId],
        );
        const issued = Math.floor(Date.now() / 1000);
        let failed = false;
        const options = {
          verifier: {
            async verifyIdToken(token, checkRevoked) {
              assert.equal(checkRevoked, true);
              if (failed) throw Error('private provider details');
              const uid = token.split('.')[0];
              return {
                uid,
                sub: uid,
                aud: projectId,
                iss: 'https://securetoken.google.com/' + projectId,
                iat: issued,
                auth_time: issued,
                exp: issued + 3600,
                email: 'synthetic@example.test',
                email_verified: true,
                firebase: { sign_in_provider: 'password' },
                role: 'platform_admin',
                tenant_id: tenantId,
              };
            },
          },
        };
        const operator = createFirebaseOperatorBrowserRuntime(
          config,
          { database: configFor(user), encryptionKeyHex: '03'.repeat(32) },
          platform,
          options,
          { pool: () => operatorPool },
        );
        const companyDb = createIdentityDatabase(configFor('staging_ci_identity_auth'), 'auth', {
          pool: () => companyPool,
        });
        const company = createFirebaseBrowserIdentity(
          { ...config, tenantId },
          createPostgresBrowserIdentityStore(companyDb, '04'.repeat(32)),
          createFirebaseTokenVerifier(
            config,
            createPostgresFirebaseActorResolver(companyDb),
            options,
          ),
        );
        const cookies = await verifyIsolation(operator, company, (value) =>
          owner.query(
            'UPDATE platform_private.firebase_operator_bindings SET active=$1 WHERE operator_id=$2',
            [value, operatorId],
          ),
        );
        // Company token/role claims cannot enroll a platform operator.
        const start = await begin(operator);
        assert.equal(
          (
            await operator.handle(
              request('/operator/auth/firebase', 'POST', start.cookie, {
                state: start.state,
                idToken: 'company507.payload.signature',
              }),
            )
          ).status,
          401,
        );
        failed = true;
        assert.equal(
          (await company.handle(request('/auth/session', 'GET', cookies.companyCookie))).status,
          401,
        );
        failed = false;
        assert.equal(
          (await company.handle(request('/auth/session', 'GET', cookies.companyCookie))).status,
          200,
        );
        const rows = (await owner.query('SELECT sealed FROM identity.operator_browser_state')).rows;
        assert.ok(rows.every((row) => !row.sealed.includes('payload.signature')));
      },
    );
    await t.test(
      'operator gateway HTTP keeps restricted SQL identity current and suppresses a held directory after logout',
      async () => {
        const issued = Math.floor(Date.now() / 1000);
        const options = {
          verifier: {
            async verifyIdToken(token, checkRevoked) {
              assert.equal(checkRevoked, true);
              assert.equal(token, 'operator507.payload.signature');
              return {
                uid: 'operator507',
                sub: 'operator507',
                aud: projectId,
                iss: 'https://securetoken.google.com/' + projectId,
                iat: issued,
                auth_time: issued,
                exp: issued + 3600,
                email: 'synthetic@example.test',
                email_verified: true,
                firebase: { sign_in_provider: 'password' },
              };
            },
          },
        };
        const operator = createFirebaseOperatorBrowserRuntime(
          {
            ...config,
            applicationOrigin: 'http://127.0.0.1:3001',
            allowLoopbackHttpForTests: true,
          },
          { database: configFor(user), encryptionKeyHex: '05'.repeat(32) },
          platform,
          options,
          { pool: () => operatorPool },
        );
        const service = createPlatformOperationsService({
          mode: 'synthetic-platform-operations-v1',
          database: platform,
          verifyAuthorization: createFirebasePlatformSupportAuthorization(
            { mode: 'synthetic-support-firebase-binding-v1', firebase: { projectId } },
            platform,
            options,
          ),
        });
        await verifyOperatorGateway({
          bridge: operator,
          operatorId,
          mutate: (value) =>
            owner.query(
              'UPDATE platform_private.firebase_operator_bindings SET active=$1 WHERE operator_id=$2',
              [value, operatorId],
            ),
          readDirectory: (identity) =>
            service(
              new Request('http://127.0.0.1/v1/platform/tenants?limit=25', {
                headers: { authorization: 'Bearer ' + identity.accessToken },
              }),
            ),
        });
      },
    );
  } finally {
    await Promise.allSettled(pools.map((pool) => pool.end()));
    await owner.query('ALTER ROLE staging_ci_platform_runtime NOLOGIN');
    await owner.query(
      "DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='staging_ci_operator_identity') THEN ALTER ROLE staging_ci_operator_identity NOLOGIN; END IF; END $$",
    );
  }
}
