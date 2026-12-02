import assert from 'node:assert/strict';
import { readFile, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import {
  RestrictedProvisioningDatabase,
  assertSafeProvisioningConnection,
} from '../../apps/api/dist/provisioning-database.js';
import {
  PostgresTransactionDatabase,
  assertSafeRuntimeConnection,
} from '../../apps/api/dist/database.js';
import { verifyControlledCompanyOnboarding } from '../../apps/api/tests/company-onboarding-controller-scenarios.mjs';
import { onboarding, id } from '../../apps/api/tests/company-onboarding-fixture.mjs';
/** Called only inside the existing fresh owned/disposable PostgreSQL CI runner. */
export async function verifyCompanyOnboardingPostgres(t, owner, ownerUrl) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.REALTOR_POSTGRES_TEST_POLICY, 'owned-disposable-ci-v1');
  await owner.query(
    await readFile(new URL('../proposals/company-onboarding.sql', import.meta.url), 'utf8'),
  );
  await owner.query(
    "CREATE ROLE staging_ci_provisioner LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD 'synthetic-ci-provisioner-only'; GRANT provisioner_runtime TO staging_ci_provisioner",
  );
  const provisionUrl = new URL(ownerUrl),
    companyUrl = new URL(ownerUrl);
  provisionUrl.username = 'staging_ci_provisioner';
  provisionUrl.password = 'synthetic-ci-provisioner-only';
  companyUrl.username = 'staging_ci_runtime';
  companyUrl.password = 'synthetic-ci-runtime-only';
  const provisionPool = new pg.Pool({
    connectionString: provisionUrl.href,
    max: 2,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  const companyPool = new pg.Pool({
    connectionString: companyUrl.href,
    max: 3,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  const provision = new RestrictedProvisioningDatabase(provisionPool),
    company = new PostgresTransactionDatabase(companyPool);
  try {
    await t.test(
      'actual provisioning login is isolated from company data and refuses cross-profile grants before installing context',
      async () => {
        const c = await provisionPool.connect();
        try {
          await assertSafeProvisioningConnection(c);
          await assert.rejects(assertSafeRuntimeConnection(c));
          await assert.rejects(
            c.query('SELECT * FROM app_private.tenants'),
            (e) => e.code === '42501',
          );
          await assert.rejects(
            c.query('SELECT app_api.claim_company_owner(NULL,NULL,NULL,NULL)'),
            (e) => e.code === '42501',
          );
        } finally {
          c.release();
        }
        const api = await companyPool.connect();
        try {
          await assert.rejects(assertSafeProvisioningConnection(api));
          await assertSafeRuntimeConnection(api);
        } finally {
          api.release();
        }
        await owner.query('GRANT USAGE ON SCHEMA app_provision TO staging_ci_runtime');
        try {
          const api = await companyPool.connect();
          try {
            await assert.rejects(assertSafeRuntimeConnection(api));
          } finally {
            api.release();
          }
        } finally {
          await owner.query('REVOKE USAGE ON SCHEMA app_provision FROM staging_ci_runtime');
        }
      },
    );
    await t.test(
      'actual PostgreSQL onboarding recovers its committed original and claims a verified signed owner after owned namespace and DNS checks',
      async () => {
        const parent = await realpath(
          await mkdtemp(path.join(tmpdir(), 'realtor-onboarding-controller-test-')),
        );
        try {
          const result = await verifyControlledCompanyOnboarding({
            provisioningDatabase: provision,
            companyDatabase: company,
            parent,
          });
          const member = (
            await owner.query(
              'SELECT role,active FROM app_private.memberships WHERE tenant_id=$1 AND user_id=$2',
              [result.tenantId, result.actorId],
            )
          ).rows;
          assert.deepEqual(member, [{ role: 'admin', active: true }]);
          assert.equal(
            (
              await owner.query(
                'SELECT count(*)::int AS n FROM app_private.listings WHERE tenant_id=$1',
                [result.tenantId],
              )
            ).rows[0].n,
            0,
          );
        } finally {
          const resolved = await realpath(parent);
          assert.equal(path.dirname(resolved), await realpath(tmpdir()));
          assert.ok(path.basename(resolved).startsWith('realtor-onboarding-controller-test-'));
          await rm(resolved, { recursive: true, force: false });
        }
      },
    );
    await t.test(
      'actual concurrent writes serialize company listing/staff capacities and normal media registration cannot bypass its quota',
      async () => {
        const request = onboarding(2),
          issuer = 'https://synthetic-onboarding.example.invalid',
          digest = 'ef'.repeat(32),
          challenge = 'z'.repeat(43),
          actor = id(518001);
        await provision.transaction((q) =>
          q.query('SELECT app_provision.register_company($1,$2,$3,$4)', [
            request,
            issuer,
            digest,
            challenge,
          ]),
        );
        await provision.transaction((q) =>
          q.query('SELECT app_provision.confirm_company_namespace($1,$2)', [
            request.operationId,
            id(516000),
          ]),
        );
        await provision.transaction((q) =>
          q.query('SELECT app_provision.confirm_company_hostname($1,$2,$3)', [
            request.operationId,
            request.hostname,
            challenge,
          ]),
        );
        const context = {
          tenantId: request.tenantId,
          actorId: actor,
          correlationId: request.operationId,
        };
        await company.transaction(context, (q) =>
          q.query('SELECT app_api.claim_company_owner($1,$2,$3,$4)', [
            request.operationId,
            issuer,
            request.ownerEmail,
            digest,
          ]),
        );
        const insert = async (sql, values) => {
          const c = new pg.Client({ connectionString: ownerUrl.href, statement_timeout: 10000 });
          try {
            await c.connect();
            await c.query('BEGIN; SET LOCAL ROLE realtor_owner');
            const r = await c.query(sql, values);
            await c.query('COMMIT');
            return r;
          } catch (error) {
            await c.query('ROLLBACK').catch(() => {});
            throw error;
          } finally {
            await c.end();
          }
        };
        const assertOne = (results) => {
          assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
          assert.equal(
            results.filter((r) => r.status === 'rejected' && r.reason.code === '23514').length,
            1,
          );
        };
        assertOne(
          await Promise.allSettled(
            [1, 2].map((n) =>
              insert(
                'INSERT INTO app_private.listings(tenant_id,id,slug,created_by_id,assigned_agent_id) VALUES($1,$2,$3,$4,$4)',
                [request.tenantId, id(519000 + n), 'concurrent-' + n, actor],
              ),
            ),
          ),
        );
        assertOne(
          await Promise.allSettled(
            [1, 2].map((n) =>
              insert(
                "INSERT INTO app_private.memberships(tenant_id,user_id,role) VALUES($1,$2,'agent')",
                [request.tenantId, id(518010 + n)],
              ),
            ),
          ),
        );
        const listing = (
          await owner.query('SELECT id FROM app_private.listings WHERE tenant_id=$1', [
            request.tenantId,
          ])
        ).rows[0].id;
        await owner.query(
          'INSERT INTO app_private.listing_revisions(tenant_id,listing_id,revision_no) VALUES($1,$2,1)',
          [request.tenantId, listing],
        );
        assertOne(
          await Promise.allSettled(
            [1, 2].map((n) =>
              company.transaction(context, (q) =>
                q.query('SELECT app_api.register_media_upload($1,1,1,$2,$3)', [
                  listing,
                  id(519010 + n),
                  'Synthetic concurrent quota',
                ]),
              ),
            ),
          ),
        );
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int AS n FROM app_private.media_jobs WHERE tenant_id=$1',
              [request.tenantId],
            )
          ).rows[0].n,
          1,
        );
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int AS n FROM app_private.media_operations WHERE tenant_id=$1',
              [request.tenantId],
            )
          ).rows[0].n,
          1,
        );
      },
    );
    await owner.query(
      await readFile(
        new URL('../proposals/company-owner-invitations.sql', import.meta.url),
        'utf8',
      ),
    );
    await t.test(
      'actual restricted owner invitation controller recovers a lost explicit replacement and only its signed recipient and original secret can claim',
      async () => {
        const parent = await realpath(
          await mkdtemp(path.join(tmpdir(), 'realtor-onboarding-controller-test-')),
        );
        try {
          const result = await verifyControlledCompanyOnboarding({
            provisioningDatabase: provision,
            companyDatabase: company,
            parent,
            recoverOwnerInvitation: true,
            companyNumber: 3,
            actorNumber: 517003,
          });
          assert.equal(result.ownerInvitationRecovered, true);
          assert.equal(
            (
              await owner.query(
                'SELECT count(*)::int AS n FROM app_private.company_owner_claim_originals WHERE operation_id=$1 AND actor_id=$2',
                [onboarding(3).operationId, result.actorId],
              )
            ).rows[0].n,
            1,
          );
        } finally {
          const resolved = await realpath(parent);
          assert.equal(path.dirname(resolved), await realpath(tmpdir()));
          assert.ok(path.basename(resolved).startsWith('realtor-onboarding-controller-test-'));
          await rm(resolved, { recursive: true, force: false });
        }
      },
    );
    await t.test(
      'actual competing explicit owner invitation decisions serialize against one expected head and revoked or replaced originals cannot claim',
      async () => {
        const request = onboarding(4),
          issuer = 'https://synthetic-onboarding.example.invalid',
          digest = 'ab'.repeat(32),
          challenge = 'x'.repeat(43);
        await provision.transaction((q) =>
          q.query('SELECT app_provision.register_company($1,$2,$3,$4)', [
            request,
            issuer,
            digest,
            challenge,
          ]),
        );
        await provision.transaction((q) =>
          q.query('SELECT app_provision.confirm_company_namespace($1,$2)', [
            request.operationId,
            id(516004),
          ]),
        );
        await provision.transaction((q) =>
          q.query('SELECT app_provision.confirm_company_hostname($1,$2,$3)', [
            request.operationId,
            request.hostname,
            challenge,
          ]),
        );
        const results = await Promise.allSettled(
          [1, 2].map((n) =>
            provision.transaction((q) =>
              q.query(
                'SELECT app_provision.change_company_owner_invitation($1,$2,$3,$4,$5) AS value',
                [
                  request.operationId,
                  id(520100 + n),
                  request.operationId,
                  'reissue',
                  (n === 1 ? 'cd' : 'ef').repeat(32),
                ],
              ),
            ),
          ),
        );
        assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
        assert.equal(
          results.filter((r) => r.status === 'rejected' && r.reason.code === '23505').length,
          1,
        );
        const current = (
          await provision.transaction((q) =>
            q.query('SELECT app_provision.read_company_owner_invitation($1) AS value', [
              request.operationId,
            ]),
          )
        ).rows[0].value;
        assert.notEqual(current.headId, request.operationId);
        await provision.transaction((q) =>
          q.query('SELECT app_provision.change_company_owner_invitation($1,$2,$3,$4,$5)', [
            request.operationId,
            id(520103),
            current.headId,
            'revoke',
            null,
          ]),
        );
        const state = (
          await provision.transaction((q) =>
            q.query('SELECT app_provision.read_company_owner_invitation($1) AS value', [
              request.operationId,
            ]),
          )
        ).rows[0].value;
        assert.equal(state.invitationId, null);
        await assert.rejects(
          company.transaction(
            { tenantId: request.tenantId, actorId: id(517004), correlationId: request.operationId },
            (q) =>
              q.query('SELECT app_api.claim_company_owner($1,$2,$3,$4)', [
                request.operationId,
                issuer,
                request.ownerEmail,
                digest,
              ]),
          ),
          (e) => e.code === '42501',
        );
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int AS n FROM app_private.memberships WHERE tenant_id=$1',
              [request.tenantId],
            )
          ).rows[0].n,
          0,
        );
      },
    );
  } finally {
    await Promise.allSettled([provisionPool.end(), companyPool.end()]);
    await owner.query('ALTER ROLE staging_ci_provisioner NOLOGIN');
  }
}
