import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { onboardingFixture } from './company-onboarding-fixture.mjs';
import { verifyControlledCompanyOnboarding } from './company-onboarding-controller-scenarios.mjs';
test('owner invitation controller recovers a lost replacement decision across instances and only its original secret can claim the signed recipient', async () => {
  const f = await onboardingFixture(),
    parent = await realpath(
      await mkdtemp(path.join(tmpdir(), 'realtor-onboarding-controller-test-')),
    );
  try {
    await f.db.exec(
      await readFile(
        new URL('../../../database/proposals/company-owner-invitations.sql', import.meta.url),
        'utf8',
      ),
    );
    const result = await verifyControlledCompanyOnboarding({
      provisioningDatabase: { transaction: (fn) => f.asProvision(fn) },
      companyDatabase: { transaction: (ctx, fn) => f.asActor(ctx.tenantId, ctx.actorId, fn) },
      parent,
      recoverOwnerInvitation: true,
    });
    assert.equal(result.ownerInvitationRecovered, true);
  } finally {
    await f.db.close();
    const resolved = await realpath(parent);
    assert.equal(path.dirname(resolved), await realpath(tmpdir()));
    assert.ok(path.basename(resolved).startsWith('realtor-onboarding-controller-test-'));
    await rm(resolved, { recursive: true, force: false });
  }
});
