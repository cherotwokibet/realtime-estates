import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDurableCompanyOnboarding } from '../../apps/api/dist/durable-company-onboarding.js';
import { createCompanyNamespaceRoot } from '../../apps/api/dist/company-namespace.js';
import { createCompanyOwnerRecipientEntry } from '../../apps/api/dist/company-owner-recipient-entry.js';
import {
  ownedFirebaseSigner,
  projectId,
  issuer,
} from '../../apps/api/tests/company-owner-firebase-fixture.mjs';
import { onboarding } from '../../apps/api/tests/company-onboarding-fixture.mjs';
/** Actual isolated CI profiles + owned signatures/injected SDK policy, not real Google enrollment. */
export async function verifyCompanyOwnerRecipientPostgres(t, owner, provision, company) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.REALTOR_POSTGRES_TEST_POLICY, 'owned-disposable-ci-v1');
  const prepare = async (n) => {
    const parent = await realpath(
      await mkdtemp(path.join(tmpdir(), 'realtor-owner-recipient-test-')),
    );
    let flow;
    try {
      const request = onboarding(n),
        encryptionKeyHex = randomBytes(32).toString('hex'),
        owned = await createCompanyNamespaceRoot(parent);
      let challenge;
      flow = createDurableCompanyOnboarding({
        mode: 'synthetic-durable-company-onboarding-v1',
        database: provision,
        encryptionKeyHex,
        issuer,
        namespace: owned.namespace,
        lookupTxt: async () => [
          `realtor-platform-verification=${request.tenantId}:${request.operationId}:${challenge}`,
        ],
      });
      challenge = (await flow.register(request)).challenge;
      await flow.prepareNamespace(request);
      await flow.verifyHostname(request);
      const signer = ownedFirebaseSigner(request.ownerEmail);
      return {
        request,
        encryptionKeyHex,
        signer,
        make: (patch = {}) =>
          createCompanyOwnerRecipientEntry({
            mode: 'synthetic-owner-recipient-original-v1',
            request,
            encryptionKeyHex,
            identity: { projectId },
            identityOptions: signer.identityOptions,
            provisioningDatabase: provision,
            companyDatabase: company,
            ...patch,
          }),
        async close() {
          flow.close();
          const resolved = await realpath(parent);
          assert.equal(path.dirname(resolved), await realpath(tmpdir()));
          assert.ok(path.basename(resolved).startsWith('realtor-owner-recipient-test-'));
          await rm(resolved, { recursive: true, force: false });
        },
      };
    } catch (error) {
      flow?.close();
      const resolved = await realpath(parent);
      assert.equal(path.dirname(resolved), await realpath(tmpdir()));
      assert.ok(path.basename(resolved).startsWith('realtor-owner-recipient-test-'));
      await rm(resolved, { recursive: true, force: false });
      throw error;
    }
  };
  await t.test(
    'actual recipient entry verifies identity before read-only encrypted recovery and reconstructs the same claim after a lost committed reply',
    async () => {
      const f = await prepare(12),
        trace = [];
      let one, two;
      try {
        let lost = true;
        const provisioningDatabase = {
          transaction: (fn) =>
            provision.transaction((q) =>
              fn({
                query: (sql, values) => {
                  trace.push({ sql, values });
                  return q.query(sql, values);
                },
              }),
            ),
        };
        one = f.make({
          provisioningDatabase,
          companyDatabase: {
            transaction: async (context, fn) => {
              const value = await company.transaction(context, fn);
              if (lost) {
                lost = false;
                throw Error('Synthetic lost recipient claim reply');
              }
              return value;
            },
          },
        });
        await assert.rejects(
          one.claim(
            await f.signer.token('network-recipient-12', { email: 'other@example.invalid' }),
          ),
        );
        assert.equal(trace.length, 0);
        const token = await f.signer.token('network-recipient-12');
        await assert.rejects(one.claim(token));
        const committed = (
          await owner.query(
            'SELECT owner_claimed_by FROM app_private.company_onboarding WHERE operation_id=$1',
            [f.request.operationId],
          )
        ).rows[0].owner_claimed_by;
        one.close();
        two = f.make({ provisioningDatabase });
        const receipt = await two.claim(await f.signer.token('network-recipient-12'));
        assert.equal(receipt.ownerClaimedBy, committed);
        assert.equal(
          trace.filter((x) => x.sql.includes('reserve_company_owner_original')).length,
          0,
        );
        assert.ok(trace.some((x) => x.sql.includes('read_company_owner_original')));
        for (const hidden of [f.encryptionKeyHex, token]) {
          assert.equal(JSON.stringify(trace).includes(hidden), false);
          assert.equal(JSON.stringify(receipt).includes(hidden), false);
        }
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int n FROM app_private.company_owner_originals WHERE tenant_id=$1',
              [f.request.tenantId],
            )
          ).rows[0].n,
          1,
        );
      } finally {
        one?.close();
        two?.close();
        await f.close();
      }
    },
  );
  await t.test(
    'actual recipient closure rolls back a held API membership write and a fresh entry reuses its original enrolled actor',
    async () => {
      const f = await prepare(13);
      let release, seen, rejectSeen, one, two;
      const held = new Promise((resolve) => (release = resolve)),
        captured = new Promise((resolve, reject) => {
          seen = resolve;
          rejectSeen = reject;
        });
      try {
        one = f.make({
          companyDatabase: {
            transaction: (context, fn) =>
              company.transaction(context, (q) =>
                fn({
                  query: async (sql, values) => {
                    const value = await q.query(sql, values);
                    seen();
                    await held;
                    return value;
                  },
                }),
              ),
          },
        });
        const pending = one.claim(await f.signer.token('network-recipient-13'));
        pending.catch(rejectSeen);
        await captured;
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1',
              [f.request.tenantId],
            )
          ).rows[0].n,
          0,
        );
        one.close();
        release();
        await assert.rejects(pending);
        assert.equal(
          (
            await owner.query('SELECT enabled FROM app_private.tenants WHERE id=$1', [
              f.request.tenantId,
            ])
          ).rows[0].enabled,
          false,
        );
        const actor = (
          await owner.query(
            'SELECT actor_id FROM identity.firebase_actor_bindings WHERE project_id=$1 AND firebase_uid=$2',
            [projectId, 'network-recipient-13'],
          )
        ).rows[0].actor_id;
        two = f.make();
        assert.equal(
          (await two.claim(await f.signer.token('network-recipient-13'))).ownerClaimedBy,
          actor,
        );
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1',
              [f.request.tenantId],
            )
          ).rows[0].n,
          1,
        );
      } finally {
        release();
        one?.close();
        two?.close();
        await f.close();
      }
    },
  );
}
