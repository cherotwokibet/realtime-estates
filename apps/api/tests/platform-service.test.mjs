import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlatformOperationsService } from '../dist/platform-service.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const subject = id(80),
  grant = id(100),
  tenant = id(1),
  start = 100000;
const principal = () => ({ actorId: subject, expiresAt: start + 60000 });
const authority = () => ({
  tenantId: tenant,
  grantId: grant,
  operatorId: subject,
  validUntil: start + 30000,
});
const payload = () => ({
  tenantId: tenant,
  grantId: grant,
  auditId: id(200),
  listingCount: 2,
  pendingReviewCount: 1,
});
const options = {
  mode: 'synthetic-platform-operations-v1',
  verifyAuthorization: async () => principal(),
  now: () => start,
};
const request = (path = '/v1/platform/support/' + grant, extra = {}) =>
  new Request('https://synthetic.invalid' + path, {
    headers: { authorization: 'Bearer synthetic.header.signature' },
    ...extra,
  });
function setup({
  read = () => payload(),
  lease = () => authority(),
  directory = () => [
    { tenantId: tenant, slug: 'synthetic-a', displayName: 'Synthetic A', enabled: true },
  ],
  verify = async () => principal(),
  committed = () => {},
  clock = () => start,
} = {}) {
  const queries = [];
  let transactions = 0;
  const service = createPlatformOperationsService({
    ...options,
    verifyAuthorization: verify,
    now: clock,
    database: {
      transaction: async (context, fn) => {
        assert.deepEqual(Object.keys(context).sort(), ['correlationId', 'operatorId']);
        assert.equal(context.operatorId, subject);
        assert.match(context.correlationId, /^[0-9a-f-]{36}$/);
        transactions++;
        const value = await fn({
          query: async (sql, args) => {
            queries.push({ sql, args });
            return {
              rows: [
                {
                  value: sql.includes('support_summary')
                    ? read()
                    : sql.includes('support_authority')
                      ? lease()
                      : sql.includes('operator_authority')
                        ? subject
                        : directory(),
                },
              ],
            };
          },
        });
        await committed(transactions);
        return value;
      },
    },
  });
  return {
    service,
    queries,
    get transactions() {
      return transactions;
    },
  };
}
test('platform service is default-off and refuses production, method, query and authority overrides before identity or SQL', async () => {
  let calls = 0;
  const cfg = {
    ...options,
    verifyAuthorization: async () => {
      calls++;
      return principal();
    },
    database: {
      transaction: async () => {
        calls++;
        throw Error('unexpected');
      },
    },
  };
  const { mode, ...off } = cfg;
  assert.equal((await createPlatformOperationsService(off)(request())).status, 404);
  const s = createPlatformOperationsService(cfg);
  for (const path of [
    '/v1/platform/tenants?tenantId=' + tenant,
    '/v1/platform/tenants?limit=1&limit=1',
    '/v1/platform/tenants?limit=01',
    '/v1/platform/tenants?limit=101',
    '/v1/platform/tenants?after=bad',
    '/v1/platform/support/' + grant + '?actorId=' + subject,
  ])
    assert.equal((await s(request(path))).status, 400, path);
  for (const name of [
    'x-actor-id',
    'x-tenant-id',
    'x-company-id',
    'x-role',
    'cookie',
    'range',
    'content-type',
  ])
    assert.equal(
      (
        await s(
          request(undefined, {
            headers: { authorization: 'Bearer synthetic.header.signature', [name]: 'untrusted' },
          }),
        )
      ).status,
      400,
      name,
    );
  assert.equal((await s(request(undefined, { method: 'POST' }))).status, 405);
  const prior = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.throws(() => createPlatformOperationsService(cfg));
    assert.equal((await s(request())).status, 404);
  } finally {
    if (prior === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prior;
  }
  assert.equal(calls, 0);
});
test('directory uses a separate verified operator context, bounded sorted projection and post-commit authority', async () => {
  const f = setup();
  const r = await f.service(request('/v1/platform/tenants?limit=1'));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await r.json(), {
    policy: 'synthetic-platform-directory-lease-v1',
    checkedAt: start,
    validUntil: start + 15000,
    items: [{ tenantId: tenant, slug: 'synthetic-a', displayName: 'Synthetic A', enabled: true }],
    limit: 1,
    after: null,
  });
  assert.equal(f.transactions, 2);
  assert.deepEqual(f.queries[0].args, [null, 1]);
  assert.match(f.queries.at(-1).sql, /operator_authority/);
  for (const identity of [
    { actorId: subject },
    { actorId: subject, expiresAt: start },
    { actorId: 'not-a-uuid', expiresAt: start + 1000 },
    { ...principal(), role: 'admin' },
  ]) {
    const x = setup({ verify: async () => identity });
    assert.equal((await x.service(request())).status, 401);
    assert.equal(x.queries.length, 0);
  }
});
test('directory lifetime is capped by the signed operator and refuses a slow response after its observation budget', async () => {
  const short = setup({ verify: async () => ({ actorId: subject, expiresAt: start + 1000 }) });
  const response = await short.service(request('/v1/platform/tenants'));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).validUntil, start + 1000);
  let now = start;
  const slow = setup({
    clock: () => now,
    committed: (n) => {
      if (n === 2) now = start + 15000;
    },
  });
  const denied = await slow.service(request('/v1/platform/tenants'));
  assert.equal(denied.status, 403);
  assert.doesNotMatch(await denied.text(), /Synthetic A|tenantId/);
});

test('support summaries bind exact grant/company and commit an audit before fresh identity and SQL release checks', async () => {
  const f = setup();
  const r = await f.service(request());
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), {
    policy: 'synthetic-platform-support-v1',
    summary: payload(),
    validUntil: start + 30000,
  });
  assert.equal(f.transactions, 2);
  assert.deepEqual(
    f.queries.map((x) => x.args),
    [[grant], [grant], [grant]],
  );
});
test('revocation, changed provider identity, elapsed lease and backwards clock after the SQL commit suppress captured facts', async () => {
  let revoked = false;
  const a = setup({
    lease: () => {
      if (revoked) throw Object.assign(Error('PRIVATE SQL'), { code: '42501' });
      return authority();
    },
    committed: () => {
      revoked = true;
    },
  });
  assert.equal((await a.service(request())).status, 403);
  assert.equal(a.transactions, 2);
  let checks = 0;
  const b = setup({
    verify: async () =>
      ++checks === 1 ? principal() : { actorId: id(81), expiresAt: start + 60000 },
  });
  assert.equal((await b.service(request())).status, 401);
  assert.equal(b.transactions, 1);
  let time = start;
  const c = setup({
    committed: (n) => {
      if (n === 2) time = start + 30000;
    },
    clock: () => time,
  });
  const expired = await c.service(request());
  assert.equal(expired.status, 403);
  assert.ok(!(await expired.text()).includes('listingCount'));
  time = start;
  const d = setup({
    committed: (n) => {
      if (n === 2) time = start - 1;
    },
    clock: () => time,
  });
  assert.equal((await d.service(request())).status, 403);
});
test('malformed, crossed, oversized and private database projections fail closed without disclosing their values', async () => {
  for (const raw of [
    { ...payload(), tenantId: id(2) },
    { ...payload(), grantId: id(101) },
    { ...payload(), listingCount: Number.MAX_SAFE_INTEGER + 1 },
    { ...payload(), privateAddress: 'DO_NOT_DISCLOSE' },
    Object.defineProperty({ ...payload() }, 'listingCount', {
      get() {
        throw Error('DO_NOT_DISCLOSE');
      },
    }),
  ]) {
    const f = setup({ read: () => raw });
    const r = await f.service(request());
    assert.equal(r.status, 502);
    assert.ok(!(await r.text()).includes('DO_NOT_DISCLOSE'));
  }
  for (const raw of [
    { ...authority(), operatorId: id(81) },
    { ...authority(), grantId: id(101) },
    { ...authority(), validUntil: Infinity },
  ])
    assert.equal((await setup({ lease: () => raw }).service(request())).status, 502);
  const repeated = {
    tenantId: tenant,
    slug: 'synthetic-a',
    displayName: 'Synthetic A',
    enabled: true,
  };
  for (const rows of [
    [repeated, repeated],
    Array(101).fill(repeated),
    [{ ...repeated, token: 'DO_NOT_DISCLOSE' }],
  ])
    assert.equal(
      (await setup({ directory: () => rows }).service(request('/v1/platform/tenants'))).status,
      502,
    );
});

test('pure support authority endpoint rechecks current consent without a summary query or access audit and keeps original deadline', async () => {
  const f = setup();
  const result = await f.service(request('/v1/platform/support/' + grant + '/authority'));
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), {
    policy: 'synthetic-platform-support-authority-v1',
    tenantId: tenant,
    grantId: grant,
    validUntil: start + 30000,
    checkedAt: start,
    observedUntil: start + 15000,
  });
  assert.equal(f.queries.length, 2);
  assert.ok(f.queries.every((q) => q.sql.includes('support_authority')));
  const { releasePrivateResponse } = await import('../dist/private-response-release.js');
  let enqueued = false;
  await releasePrivateResponse(result, () => {
    enqueued = true;
  });
  assert.equal(enqueued, true);
  assert.equal(f.queries.length, 3);
  assert.ok(f.queries.every((q) => !q.sql.includes('support_summary')));
});

test('pure support authority refuses revocation committed during its first read without disclosing captured authority', async () => {
  let revoked = false;
  const f = setup({
    lease: () => {
      if (revoked) throw Object.assign(Error(), { code: '42501' });
      return authority();
    },
    committed: () => {
      revoked = true;
    },
  });
  const result = await f.service(request('/v1/platform/support/' + grant + '/authority'));
  assert.equal(result.status, 403);
  assert.doesNotMatch(await result.text(), /tenantId|validUntil|operatorId/);
  assert.ok(f.queries.every((q) => !q.sql.includes('support_summary')));
});
