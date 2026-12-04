import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { onboardingFixture } from './company-onboarding-fixture.mjs';
import { verifyDurableCompanyOwnerFlow } from './company-owner-journal-scenarios.mjs';
test('durable owner orchestration journals before dispatch, survives lost registration/reissue replies and withholds a held result after closure', async () => {
  const f = await onboardingFixture(),
    parent = await realpath(await mkdtemp(path.join(tmpdir(), 'realtor-durable-onboarding-test-')));
  try {
    for (const name of ['company-owner-invitations.sql', 'company-owner-originals.sql'])
      await f.db.exec(
        await readFile(new URL('../../../database/proposals/' + name, import.meta.url), 'utf8'),
      );
    const result = await verifyDurableCompanyOwnerFlow({
      provisioningDatabase: { transaction: (fn) => f.asProvision(fn) },
      parent,
    });
    assert.equal(result.originalRecovery, true);
    assert.equal(
      (await f.db.query('SELECT count(*)::int AS n FROM app_private.company_owner_originals'))
        .rows[0].n,
      3,
    );
    assert.equal(
      (await f.db.query('SELECT enabled FROM app_private.tenants WHERE id=$1', [result.tenantId]))
        .rows[0].enabled,
      false,
    );
    assert.equal(
      (
        await f.db.query(
          'SELECT count(*)::int AS n FROM app_private.memberships WHERE tenant_id=$1',
          [result.tenantId],
        )
      ).rows[0].n,
      0,
    );
  } finally {
    await f.db.close();
    const resolved = await realpath(parent);
    assert.equal(path.dirname(resolved), await realpath(tmpdir()));
    assert.ok(path.basename(resolved).startsWith('realtor-durable-onboarding-test-'));
    await rm(resolved, { recursive: true, force: false });
  }
});
