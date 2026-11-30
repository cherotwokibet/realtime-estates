import test from 'node:test';
import assert from 'node:assert/strict';
import { createCompanySupportService } from '../dist/company-support-service.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const command = { operatorId: id(80), durationSeconds: 60, reason: 'Synthetic support' };
const request = (body = command, extra = {}) =>
  new Request('http://synthetic.invalid/v1/company/support/' + id(100), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...extra,
  });
test('company support refuses off, invalid authority overrides, unsafe bodies and expired pre-write identity before database work', async () => {
  let transactions = 0,
    verified = 0;
  const options = {
    tenantId: id(1),
    verifyAuthorization: async () => {
      verified++;
      return { actorId: id(10), expiresAt: 200000 };
    },
    database: {
      transaction() {
        transactions++;
        throw Error('Must not connect');
      },
    },
    now: () => 100000,
  };
  assert.equal((await createCompanySupportService(options)(request())).status, 404);
  const handle = createCompanySupportService({
    ...options,
    mode: 'synthetic-platform-operations-v1',
  });
  for (const r of [
    request(command, { headers: { 'content-type': 'application/json', 'x-tenant-id': id(2) } }),
    request({ ...command, tenantId: id(2) }),
    request(command, { body: 'x'.repeat(4097) }),
    request(command, { method: 'PUT' }),
  ])
    assert.ok((await handle(r)).status >= 400);
  assert.equal(transactions, 0);
  let count = 0;
  const late = createCompanySupportService({
    ...options,
    mode: 'synthetic-platform-operations-v1',
    verifyAuthorization: async () => ({
      actorId: id(10),
      expiresAt: ++count === 1 ? 200000 : 99999,
    }),
  });
  assert.equal((await late(request())).status, 401);
  assert.equal(transactions, 0);
  assert.ok(verified > 0);
});
test('company support preserves uncertainty after a completed write but failed identity recheck', async () => {
  const state = {
    original: {
      grantId: id(100),
      tenantId: id(1),
      approverId: id(10),
      request: command,
      approvedAt: 100000,
      expiresAt: 160000,
    },
    current: { available: true, revokedAt: null, checkedAt: 100000 },
    audit: [],
    auditTruncated: false,
  };
  let calls = 0,
    writes = 0;
  const handle = createCompanySupportService({
    mode: 'synthetic-platform-operations-v1',
    tenantId: id(1),
    now: () => 100000,
    verifyAuthorization: async () => {
      if (++calls === 3) throw Error('provider detail');
      return { actorId: id(10), expiresAt: 200000 };
    },
    database: {
      transaction: async (ctx, fn) => {
        assert.equal(ctx.tenantId, id(1));
        return fn({
          query: async (sql) => {
            if (sql.includes('approve_')) {
              writes++;
              return { rows: [] };
            }
            return { rows: [{ value: state }] };
          },
        });
      },
    },
  });
  const r = await handle(request());
  assert.equal(r.status, 401);
  assert.equal(writes, 1);
  const text = await r.text();
  assert.match(text, /READ_ORIGINAL_BEFORE_RETRY/);
  assert.doesNotMatch(text, /provider detail|operatorId/);
});
