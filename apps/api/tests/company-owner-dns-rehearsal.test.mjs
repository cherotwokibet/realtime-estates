import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  runCompanyOwnerCommand,
  validateCompanyOwnerCommand,
} from '../dist/company-owner-automation.js';
import { openCompanyNamespaceRoot } from '../dist/company-namespace.js';
import { firebaseOwnerFixture, issuer } from './company-owner-firebase-fixture.mjs';

test('explicit owned TXT rehearsal completes durable command readiness without claiming real DNS and refuses wrong originals or evidence mixing', async () => {
  const encryptionKeyHex = randomBytes(32).toString('hex'),
    f = await firebaseOwnerFixture({
      journalKey: encryptionKeyHex,
      ready: false,
      companyNumber: 27,
    });
  try {
    const current = await f.flow.read(f.request),
      marker = JSON.parse(
        await readFile(
          path.join(f.namespaceRootDirectory, '.realtor-company-namespace.json'),
          'utf8',
        ),
      );
    const namespace = await openCompanyNamespaceRoot(f.namespaceRootDirectory, marker.rootId);
    const options = {
      mode: 'synthetic-durable-company-onboarding-v1',
      database: f.provisioningDatabase,
      encryptionKeyHex,
      issuer,
      namespace,
    };
    const command = (action) => ({
      policy: 'synthetic-company-owner-command-v1',
      action,
      request: f.request,
      decision: null,
    });
    const dnsEvidence = {
      policy: 'owned-synthetic-txt-rehearsal-v1',
      queryName: '_realtor-platform.' + f.request.hostname,
      records: [
        `realtor-platform-verification=${f.request.tenantId}:${f.request.operationId}:${current.challenge}`,
      ],
    };
    const input = { ...command('verify-hostname-owned-rehearsal'), dnsEvidence };
    for (const patch of [
      { queryName: '_realtor-platform.other.example.invalid' },
      { records: [...dnsEvidence.records, ...dnsEvidence.records] },
      { provider: 'caller' },
      { policy: 'real-dns-verified' },
    ])
      assert.throws(() =>
        validateCompanyOwnerCommand({ ...input, dnsEvidence: { ...dnsEvidence, ...patch } }),
      );
    assert.throws(() =>
      validateCompanyOwnerCommand({ ...command('verify-hostname'), dnsEvidence }),
    );
    assert.throws(() => validateCompanyOwnerCommand(command('verify-hostname-owned-rehearsal')));
    const normalized = validateCompanyOwnerCommand(input);
    assert.deepEqual(validateCompanyOwnerCommand(normalized), normalized);
    dnsEvidence.records[0] = dnsEvidence.records[0].replace(current.challenge, 'x'.repeat(43));
    await assert.rejects(runCompanyOwnerCommand(input, options));
    assert.equal((await f.flow.read(f.request)).hostnameVerifiedAt, null);
    const prepared = await runCompanyOwnerCommand(command('prepare-namespace'), options);
    assert.equal(prepared.storageRootId, marker.rootId);
    const receipt = await runCompanyOwnerCommand(normalized, {
      ...options,
      lookupTxt: async () => {
        throw Error('Ordinary resolver must not be used for owned rehearsal');
      },
    });
    assert.equal(receipt.policy, 'owned-synthetic-hostname-receipt-v1');
    assert.equal(receipt.realDnsOwnershipVerified, false);
    assert.ok(receipt.onboarding.hostnameVerifiedAt);
    assert.equal(receipt.onboarding.ownerClaimedBy, null);
    assert.deepEqual(await runCompanyOwnerCommand(normalized, options), receipt);
    await assert.rejects(runCompanyOwnerCommand(input, options));
    assert.equal(
      (
        await f.db.query('SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1', [
          f.request.tenantId,
        ])
      ).rows[0].n,
      0,
    );
  } finally {
    await f.close();
  }
});
