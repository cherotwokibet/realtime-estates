import assert from 'node:assert/strict';
import { readFile, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  createCompanyOnboardingController,
  prepareCompanyOnboarding,
} from '../../apps/api/dist/company-onboarding.js';
import { createCompanyNamespaceRoot } from '../../apps/api/dist/company-namespace.js';
import { createFirebaseCompanyOwnerClaim } from '../../apps/api/dist/company-owner-firebase-bootstrap.js';
import {
  ownedFirebaseSigner,
  projectId,
  issuer,
} from '../../apps/api/tests/company-owner-firebase-fixture.mjs';
import { onboarding } from '../../apps/api/tests/company-onboarding-fixture.mjs';
/** Owned CI PG profiles + owned signatures/injected SDK policy; no live Google verification. */
export async function verifyFirebaseOwnerBootstrapPostgres(t, owner, provision, company) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.REALTOR_POSTGRES_TEST_POLICY, 'owned-disposable-ci-v1');
  assert.ok(
    (await owner.query("SELECT to_regclass('identity.firebase_actor_bindings') AS name")).rows[0]
      .name,
  );
  await owner.query(
    await readFile(
      new URL('../proposals/company-owner-firebase-bootstrap.sql', import.meta.url),
      'utf8',
    ),
  );
  const prepare = async (n) => {
    const parent = await realpath(
      await mkdtemp(path.join(tmpdir(), 'realtor-firebase-owner-test-')),
    );
    try {
      const request = onboarding(n),
        original = prepareCompanyOnboarding(request),
        secret = original.invitation.takeSecretOnce();
      const owned = await createCompanyNamespaceRoot(parent),
        flow = createCompanyOnboardingController({
          mode: 'synthetic-company-onboarding-v1',
          database: provision,
          issuer,
          namespace: owned.namespace,
          lookupTxt: async () => [
            `realtor-platform-verification=${request.tenantId}:${request.operationId}:${original.challenge}`,
          ],
        });
      await flow.register(original);
      await flow.prepareNamespace(request);
      await flow.verifyHostname(request);
      const signer = ownedFirebaseSigner(request.ownerEmail);
      return {
        request,
        secret,
        signer,
        make: (patch = {}) =>
          createFirebaseCompanyOwnerClaim({
            mode: 'synthetic-firebase-company-owner-v1',
            tenantId: request.tenantId,
            identity: { projectId },
            identityOptions: signer.identityOptions,
            provisioningDatabase: provision,
            companyDatabase: company,
            ...patch,
          }),
        async close() {
          const resolved = await realpath(parent);
          assert.equal(path.dirname(resolved), await realpath(tmpdir()));
          assert.ok(path.basename(resolved).startsWith('realtor-firebase-owner-test-'));
          await rm(resolved, { recursive: true, force: false });
        },
      };
    } catch (error) {
      const resolved = await realpath(parent);
      assert.equal(path.dirname(resolved), await realpath(tmpdir()));
      assert.ok(path.basename(resolved).startsWith('realtor-firebase-owner-test-'));
      await rm(resolved, { recursive: true, force: false });
      throw error;
    }
  };
  await t.test(
    'actual restricted Firebase owner UID bootstrap recovers both committed replies and never restores later removed identity or membership',
    async () => {
      const f = await prepare(9);
      try {
        let lostBinding = true,
          lostClaim = true;
        const patch = {
          provisioningDatabase: {
            transaction: async (fn) => {
              const value = await provision.transaction(fn);
              if (lostBinding) {
                lostBinding = false;
                throw Error('Synthetic lost binding reply');
              }
              return value;
            },
          },
          companyDatabase: {
            transaction: async (context, fn) => {
              const value = await company.transaction(context, fn);
              if (lostClaim) {
                lostClaim = false;
                throw Error('Synthetic lost claim reply');
              }
              return value;
            },
          },
        };
        const token = await f.signer.token('synthetic-network-owner-9');
        await assert.rejects(f.make(patch)(f.request, f.request.operationId, f.secret, token));
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1',
              [f.request.tenantId],
            )
          ).rows[0].n,
          0,
        );
        await assert.rejects(f.make(patch)(f.request, f.request.operationId, f.secret, token));
        const original = await f.make()(f.request, f.request.operationId, f.secret, token);
        assert.deepEqual(
          await f.make()(
            f.request,
            f.request.operationId,
            f.secret,
            await f.signer.token('synthetic-network-owner-9'),
          ),
          original,
        );
        await owner.query(
          'UPDATE app_private.memberships SET active=false,revoked_at=clock_timestamp() WHERE tenant_id=$1',
          [f.request.tenantId],
        );
        assert.deepEqual(
          await f.make()(f.request, f.request.operationId, f.secret, token),
          original,
        );
        assert.equal(
          (
            await owner.query('SELECT active FROM app_private.memberships WHERE tenant_id=$1', [
              f.request.tenantId,
            ])
          ).rows[0].active,
          false,
        );
        await owner.query(
          'UPDATE identity.firebase_actor_bindings SET active=false WHERE project_id=$1 AND firebase_uid=$2',
          [projectId, 'synthetic-network-owner-9'],
        );
        await assert.rejects(f.make()(f.request, f.request.operationId, f.secret, token));
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int n FROM app_private.company_owner_firebase_originals WHERE operation_id=$1',
              [f.request.operationId],
            )
          ).rows[0].n,
          1,
        );
      } finally {
        await f.close();
      }
    },
  );
  await t.test(
    'actual competing signed Firebase UIDs select one invitation actor original and only one owner membership',
    async () => {
      const f = await prepare(10);
      try {
        const [tokenA, tokenB] = await Promise.all([
          f.signer.token('synthetic-network-contender-a'),
          f.signer.token('synthetic-network-contender-b'),
        ]);
        const results = await Promise.allSettled([
          f.make()(f.request, f.request.operationId, f.secret, tokenA),
          f.make()(f.request, f.request.operationId, f.secret, tokenB),
        ]);
        assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
        assert.equal(results.find((x) => x.status === 'rejected').reason.code, '23505');
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1',
              [f.request.tenantId],
            )
          ).rows[0].n,
          1,
        );
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int n FROM app_private.company_owner_firebase_originals WHERE operation_id=$1',
              [f.request.operationId],
            )
          ).rows[0].n,
          1,
        );
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int n FROM identity.firebase_actor_bindings WHERE project_id=$1 AND firebase_uid IN($2,$3)',
              [projectId, 'synthetic-network-contender-a', 'synthetic-network-contender-b'],
            )
          ).rows[0].n,
          1,
        );
      } finally {
        await f.close();
      }
    },
  );
  await t.test(
    'actual committed Firebase binding revocation between provisioning and API claim refuses company activation',
    async () => {
      const f = await prepare(11);
      try {
        const companyDatabase = {
          transaction: async (context, fn) => {
            await owner.query(
              'UPDATE identity.firebase_actor_bindings SET active=false WHERE project_id=$1 AND firebase_uid=$2',
              [projectId, 'synthetic-network-revoked-11'],
            );
            return company.transaction(context, fn);
          },
        };
        await assert.rejects(
          f.make({ companyDatabase })(
            f.request,
            f.request.operationId,
            f.secret,
            await f.signer.token('synthetic-network-revoked-11'),
          ),
          (e) => e.code === '42501',
        );
        assert.equal(
          (
            await owner.query('SELECT enabled FROM app_private.tenants WHERE id=$1', [
              f.request.tenantId,
            ])
          ).rows[0].enabled,
          false,
        );
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1',
              [f.request.tenantId],
            )
          ).rows[0].n,
          0,
        );
        assert.equal(
          (
            await owner.query(
              'SELECT active FROM identity.firebase_actor_bindings WHERE project_id=$1 AND firebase_uid=$2',
              [projectId, 'synthetic-network-revoked-11'],
            )
          ).rows[0].active,
          false,
        );
      } finally {
        await f.close();
      }
    },
  );
}
