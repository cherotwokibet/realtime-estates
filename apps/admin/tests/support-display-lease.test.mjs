import test from 'node:test';
import assert from 'node:assert/strict';
import { supportDisplayLeaseRequest } from '../dist/tests/lib/support-display-lease-server.js';
import {
  readSupportDisplayLease,
  validateObservedSupportDisplayLease,
} from '../dist/tests/lib/support-display-lease-client.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  scope = { instanceId: id(99), tenantId: id(1), actorId: id(10) };
const env = {
  NODE_ENV: 'development',
  SUPPORT_PREVIEW_MODE: 'synthetic',
  SUPPORT_PREVIEW_INSTANCE: scope.instanceId,
  SUPPORT_COMPANY_ORIGIN: 'http://127.0.0.1:49000',
  SUPPORT_COMPANY_TOKEN: 'private.company.signature',
};
const req = (
  headers = {},
  url = 'http://127.0.0.1:3001/api/support-preview/company/lease',
  signal,
) =>
  new Request(url, {
    headers: { host: '127.0.0.1:3001', 'x-preview-instance': scope.instanceId, ...headers },
    signal,
  });
const observation = () => ({
  policy: 'synthetic-company-support-session-v1',
  tenantId: scope.tenantId,
  actorId: scope.actorId,
  checkedAt: Date.now(),
  expiresAt: Date.now() + 14000,
});
test('support display lease derives only current server-bound admin scope and refuses browser identity/headers without upstream reads', async () => {
  let reads = 0;
  const transport = async (url, o) => {
    reads++;
    assert.equal(url, env.SUPPORT_COMPANY_ORIGIN + '/v1/company/support-session');
    assert.equal(o.headers.authorization, 'Bearer ' + env.SUPPORT_COMPANY_TOKEN);
    return Response.json(observation());
  };
  const r = await supportDisplayLeaseRequest(req(), env, transport);
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).scope, scope);
  assert.match(r.headers.get('cache-control'), /no-store/);
  for (const headers of [
    { 'x-actor-id': id(11) },
    { 'x-tenant-id': id(2) },
    { cookie: 'private' },
    { authorization: 'browser.signature' },
    { range: 'bytes=0-9' },
    { 'content-type': 'application/json' },
  ])
    assert.equal((await supportDisplayLeaseRequest(req(headers), env, transport)).status, 403);
  assert.equal(
    (
      await supportDisplayLeaseRequest(
        req({}, 'http://127.0.0.1:3001/api/support-preview/company/lease?actor=' + id(11)),
        env,
        transport,
      )
    ).status,
    403,
  );
  assert.equal(reads, 1);
  assert.equal(
    (await supportDisplayLeaseRequest(req(), { ...env, NODE_ENV: 'production' }, transport)).status,
    403,
  );
  assert.equal(reads, 1);
});
test('support display observations fail closed for role denial, expired identity and aborted observation without returning private fields', async () => {
  for (const mode of ['denied', 'expired', 'aborted']) {
    const controller = new AbortController();
    const r = await supportDisplayLeaseRequest(
      req({}, undefined, controller.signal),
      env,
      async () => {
        if (mode === 'aborted') controller.abort();
        return mode === 'denied'
          ? Response.json({ reason: 'PRIVATE_AUTHORITY_CANARY' }, { status: 403 })
          : Response.json({
              ...observation(),
              ...(mode === 'expired'
                ? { checkedAt: Date.now() - 100, expiresAt: Date.now() - 1 }
                : {}),
            });
      },
    );
    assert.equal(r.status, 403);
    assert.doesNotMatch(await r.text(), /PRIVATE_|signature|actorId|expiresAt/);
  }
});
test('support display browser reader validates bounded current observations and passes abort and no-cookie policy', async () => {
  const now = Date.now(),
    body = { policy: 'support-company-display-v1', scope, checkedAt: now, expiresAt: now + 14000 };
  let calls = 0;
  const lease = await readSupportDisplayLease(
    scope.instanceId,
    new AbortController().signal,
    async (path, o) => {
      calls++;
      assert.equal(path, '/api/support-preview/company/lease');
      assert.equal(o.credentials, 'omit');
      assert.equal(o.redirect, 'error');
      assert.equal(o.cache, 'no-store');
      assert.equal(o.headers['x-preview-instance'], scope.instanceId);
      return Response.json(body);
    },
  );
  assert.equal(calls, 1);
  assert.deepEqual(validateObservedSupportDisplayLease(lease, now), lease);
  for (const bad of [
    { ...body, expiresAt: now },
    { ...body, expiresAt: now + 15001 },
    { ...body, checkedAt: now + 1000 },
    { ...body, scope: { ...scope, instanceId: 'bad' } },
    { ...body, extra: 'PRIVATE_CANARY' },
  ])
    await assert.rejects(
      readSupportDisplayLease(scope.instanceId, new AbortController().signal, async () =>
        Response.json(bad),
      ),
    );
  await assert.rejects(
    readSupportDisplayLease(
      scope.instanceId,
      new AbortController().signal,
      async () => new Response('PRIVATE_CANARY', { status: 403 }),
    ),
  );
  assert.throws(() => validateObservedSupportDisplayLease({ ...lease, expiresAt: 'invalid' }, now));
});
