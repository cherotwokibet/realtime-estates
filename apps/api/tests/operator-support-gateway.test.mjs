import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createFirebaseOperatorBrowserIdentity } from '../dist/firebase-browser-identity.js';
import { createPostgresOperatorBrowserIdentityStore } from '../dist/browser-identity-store.js';
import { validateOperatorBrowserSupportRead } from '@realtor/domain';
import { openOperatorGatewayHarness } from './operator-gateway-scenarios.mjs';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  grant = id(100),
  operatorId = id(80);
async function fixture() {
  const db = new PGlite();
  for (const file of ['browser-identity-state.sql', 'operator-browser-state.sql'])
    await db.exec(
      await readFile(new URL('../../../database/proposals/' + file, import.meta.url), 'utf8'),
    );
  let active = true,
    revoked = false,
    reads = 0,
    authorities = 0,
    hold = null,
    changed = {};
  const validUntil = Date.now() + 600000;
  const bridge = createFirebaseOperatorBrowserIdentity(
    {
      mode: 'synthetic-operator-browser-v1',
      projectId: 'realtor-synthetic-staging',
      applicationOrigin: 'http://127.0.0.1:3001',
      allowLoopbackHttpForTests: true,
    },
    createPostgresOperatorBrowserIdentityStore(db, '03'.repeat(32)),
    async () => {
      if (!active) throw Error();
      return { actorId: operatorId, expiresAt: validUntil };
    },
  );
  const harness = await openOperatorGatewayHarness({
    bridge,
    directory: async () => Response.json({ error: 'unused' }, { status: 404 }),
    support: {
      read: async (identity, reference) => {
        assert.equal(identity.operatorId, operatorId);
        if (reference !== grant || revoked)
          return Response.json({ error: 'denied' }, { status: 403 });
        reads++;
        const response = Response.json({
          policy: 'synthetic-platform-support-v1',
          summary: {
            tenantId: id(1),
            grantId: grant,
            auditId: id(1000 + reads),
            listingCount: 9,
            pendingReviewCount: 3,
          },
          validUntil,
        });
        if (hold) {
          hold.arrive();
          await hold.promise;
          hold = null;
        }
        return response;
      },
      authority: async (identity, reference) => {
        assert.equal(identity.operatorId, operatorId);
        authorities++;
        if (reference !== grant || revoked)
          return Response.json({ error: 'denied' }, { status: 403 });
        const checkedAt = Date.now();
        return Response.json({
          policy: 'synthetic-platform-support-authority-v1',
          tenantId: id(1),
          grantId: grant,
          validUntil,
          checkedAt,
          observedUntil: checkedAt + 15000,
          ...changed,
        });
      },
    },
  });
  return {
    ...harness,
    grant,
    validUntil,
    setActive: (value) => {
      active = value;
    },
    revoke: () => {
      revoked = true;
    },
    setChanged: (value) => {
      changed = value;
    },
    counts: () => ({ reads, authorities }),
    async hold() {
      let release, arrive;
      const reached = new Promise((r) => {
        arrive = r;
      });
      hold = {
        promise: new Promise((r) => {
          release = r;
        }),
        arrive,
      };
      return { reached, release };
    },
    async close() {
      await harness.close();
      await db.close();
    },
  };
}
test('operator support gateway requires the opaque session, bounds the browser observation and makes one audited read', async () => {
  const f = await fixture();
  try {
    assert.equal((await f.frontend(f.request('/operator/api/support/' + grant))).status, 401);
    assert.equal(f.counts().reads, 0);
    await f.client.signIn('password', 'synthetic@example.test', 'synthetic-only');
    assert.equal(
      (await f.frontend(f.request('/operator/internal/support/' + grant + '/authority'))).status,
      400,
    );
    const response = await f.frontend(f.request('/operator/api/support/' + grant));
    assert.equal(response.status, 200);
    const body = await response.json(),
      value = validateOperatorBrowserSupportRead(body, grant, Date.now());
    assert.equal(value.summary.listingCount, 9);
    assert.equal(value.summary.auditId, id(1001));
    assert.equal(value.validUntil, f.validUntil);
    assert.equal(f.counts().reads, 1);
    assert.equal(f.counts().authorities, 1);
    assert.equal('accessToken' in body, false);
    assert.equal((await f.frontend(f.request('/operator/api/support/' + id(999)))).status, 403);
    assert.equal(f.counts().reads, 1);
  } finally {
    await f.close();
  }
});
test('committed revocation and logout after a captured support read withhold counts while keeping one audit attempt', async () => {
  for (const action of ['revoke', 'logout']) {
    const f = await fixture();
    try {
      const signed = await f.client.signIn('password', 'synthetic@example.test', 'synthetic-only');
      const hold = await f.hold();
      const pending = f.frontend(f.request('/operator/api/support/' + grant));
      await hold.reached;
      if (action === 'revoke') f.revoke();
      else await f.client.logout(signed);
      hold.release();
      const r = await pending;
      assert.equal(r.status, 403);
      assert.ok(!(await r.text()).includes('listingCount'));
      assert.equal(f.counts().reads, 1);
    } finally {
      await f.close();
    }
  }
});
test('authority cannot cross company/grant, change the original deadline or extend a stale observation', async () => {
  const f = await fixture();
  try {
    await f.client.signIn('password', 'synthetic@example.test', 'synthetic-only');
    for (const changed of [
      { tenantId: id(2) },
      { grantId: id(999) },
      { validUntil: f.validUntil + 1 },
      { observedUntil: 1 },
      { checkedAt: Date.now() + 60000 },
      { privateRecord: 'unexpected' },
    ]) {
      f.setChanged(changed);
      const response = await f.frontend(f.request('/operator/api/support/' + grant));
      assert.equal(response.status, 502);
      assert.ok(!(await response.text()).includes('listingCount'));
    }
  } finally {
    await f.close();
  }
});
