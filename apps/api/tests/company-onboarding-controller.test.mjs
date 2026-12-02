import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { onboardingFixture } from './company-onboarding-fixture.mjs';
import { verifyControlledCompanyOnboarding } from './company-onboarding-controller-scenarios.mjs';
test('controlled onboarding recovers a lost registration, verifies an empty namespace/DNS challenge and claims the same original with a signed invited recipient', async () => {
  const f = await onboardingFixture(),
    parent = await realpath(
      await mkdtemp(path.join(tmpdir(), 'realtor-onboarding-controller-test-')),
    );
  try {
    await verifyControlledCompanyOnboarding({
      provisioningDatabase: { transaction: (fn) => f.asProvision(fn) },
      companyDatabase: { transaction: (ctx, fn) => f.asActor(ctx.tenantId, ctx.actorId, fn) },
      parent,
    });
  } finally {
    await f.db.close();
    const resolved = await realpath(parent);
    assert.equal(path.dirname(resolved), await realpath(tmpdir()));
    assert.ok(path.basename(resolved).startsWith('realtor-onboarding-controller-test-'));
    await rm(resolved, { recursive: true, force: false });
  }
});
