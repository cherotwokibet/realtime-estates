import assert from 'node:assert/strict';
import test from 'node:test';
import { openCompanySupportGatewayFixture } from './company-support-gateway-scenarios.mjs';
import { verifySupportAuditPages } from '../../../database/test-helpers/support-audit-page-cases.mjs';
import { T, ADMIN } from '../../../database/tests/public-media-fixtures.mjs';
import { validateCompanySupportBrowserAudit } from '@realtor/domain';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  grant = id(510001),
  other = id(510002),
  operator = id(80);
test('bounded audit pages preserve exact SQL ordering across timestamp ties and reject another grant cursor without writes', async () => {
  const f = await openCompanySupportGatewayFixture();
  try {
    const asCompany = (fn) => f.transaction({ tenantId: T, actorId: ADMIN }, fn);
    await verifySupportAuditPages({
      owner: f.business,
      asCompany,
      tenantId: T,
      operatorId: operator,
      grantId: grant,
      otherGrantId: other,
    });
    await f.role('agent');
    await assert.rejects(
      asCompany((q) => q.query('SELECT app_api.platform_support_audit_page($1,NULL)', [grant])),
      (e) => e.code === '42501',
    );
  } finally {
    await f.close();
  }
});

test('held audit pages are withheld after logout or current SQL admin removal while recovery remains intact', async () => {
  for (const action of ['logout', 'role']) {
    const f = await openCompanySupportGatewayFixture();
    try {
      const signed = await f.harness.client.signIn(
        'password',
        'synthetic@example.test',
        'synthetic-only',
      );
      const original = {
        operationId: grant,
        operatorId: operator,
        durationSeconds: 300,
        reason: 'Synthetic held audit',
      };
      assert.equal(
        (await f.harness.command('/company/support/api/approvals', original, signed.csrf)).status,
        200,
      );
      const hold = await f.holdAudit();
      const pending = f.harness.frontend(
        f.harness.request('/company/support/api/grants/' + grant + '/audit'),
      );
      await hold.reached;
      if (action === 'logout') await f.harness.client.logout(signed);
      else await f.role('agent');
      hold.release();
      const result = await pending;
      assert.equal(result.status, 403);
      assert.doesNotMatch(await result.text(), /eventId|occurredAt|Synthetic held/);
      assert.deepEqual(await f.originals.read({ tenantId: T, actorId: ADMIN }), original);
      assert.equal(f.sends(), 1);
      assert.equal(
        (await f.business.query('SELECT count(*)::int AS n FROM platform_private.audit_events'))
          .rows[0].n,
        1,
      );
    } finally {
      await f.close();
    }
  }
});
test('company audit gateway pins current session, company, grant and cursor and does not touch the original journal', async () => {
  const f = await openCompanySupportGatewayFixture();
  try {
    const signed = await f.harness.client.signIn(
      'password',
      'synthetic@example.test',
      'synthetic-only',
    );
    const command = {
      operationId: grant,
      operatorId: operator,
      durationSeconds: 300,
      reason: 'Synthetic history approval',
    };
    assert.equal(
      (await f.harness.command('/company/support/api/approvals', command, signed.csrf)).status,
      200,
    );
    const journal = await f.originals.read({ tenantId: T, actorId: ADMIN });
    const path = '/company/support/api/grants/' + grant + '/audit';
    const response = await f.harness.frontend(f.harness.request(path));
    assert.equal(response.status, 200);
    const page = validateCompanySupportBrowserAudit(
      await response.json(),
      T,
      grant,
      null,
      Date.now(),
    );
    assert.equal(page.page.items.length, 1);
    assert.equal(page.page.next, null);
    assert.deepEqual(await f.originals.read({ tenantId: T, actorId: ADMIN }), journal);
    assert.equal(f.sends(), 1);
    assert.equal((await f.harness.frontend(f.harness.request(path + '/' + id(999)))).status, 404);
    assert.equal(
      (
        await f.harness.frontend(
          f.harness.request(path, {
            method: 'POST',
            headers: {
              origin: 'http://127.0.0.1:3002',
              'x-csrf-token': signed.csrf,
              'content-type': 'application/json',
            },
            body: '{}',
          }),
        )
      ).status,
      405,
    );
    await f.role('agent');
    assert.equal((await f.harness.frontend(f.harness.request(path))).status, 403);
  } finally {
    await f.close();
  }
});
