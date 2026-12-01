import test from 'node:test';
import assert from 'node:assert/strict';
import { createCompanySupportClient } from '../dist/tests/lib/company-support-client.js';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signal = () => new AbortController().signal;
function scope() {
  const now = Date.now();
  return {
    csrf: 'x'.repeat(43),
    authority: {
      policy: 'synthetic-company-support-session-v1',
      tenantId: id(1),
      actorId: id(2),
      checkedAt: now,
      expiresAt: now + 15000,
    },
  };
}
const original = () => ({
  operationId: id(3),
  operatorId: id(4),
  durationSeconds: 300,
  reason: 'Synthetic support review.',
});
const view = (access, extra = {}) => ({
  policy: 'synthetic-company-browser-support-v1',
  authority: access.authority,
  original: null,
  resolution: 'empty',
  state: null,
  ...extra,
});
test('company support client uses bounded same-origin CSRF transport and pins company/actor', async () => {
  const access = scope(),
    calls = [];
  let reply = view(access);
  const client = createCompanySupportClient(async (url, init) => {
    calls.push({ url, init });
    return Response.json(reply);
  });
  assert.equal((await client.original(access, signal())).resolution, 'empty');
  assert.equal(calls[0].init.credentials, 'same-origin');
  assert.equal(calls[0].init.cache, 'no-store');
  assert.equal(calls[0].init.redirect, 'error');
  reply = view(access, { original: original(), resolution: 'pending' });
  await client.submit(access, original(), signal());
  assert.equal(calls[1].init.headers['x-csrf-token'], access.csrf);
  assert.deepEqual(JSON.parse(calls[1].init.body), original());
  assert.equal(calls[1].init.headers.authorization, undefined);
  reply = view(access, { authority: { ...access.authority, actorId: id(9) } });
  await assert.rejects(client.original(access, signal()), (e) => e.kind === 'access');
  reply = view(access, { authority: { ...access.authority, tenantId: id(9) } });
  await assert.rejects(client.original(access, signal()));
});
test('lost, malformed and crossed write replies remain uncertain and never automatically resend', async () => {
  for (const response of [
    () => {
      throw Error('lost');
    },
    () => Response.json({ bad: true }),
    () => new Response('', { status: 403 }),
    () => new Response('{"policy":', { headers: { 'content-type': 'application/json' } }),
  ]) {
    let calls = 0;
    const client = createCompanySupportClient(async () => {
      calls++;
      return response();
    });
    await assert.rejects(
      client.submit(scope(), original(), signal()),
      (e) => e.kind === 'uncertain',
    );
    assert.equal(calls, 1);
  }
});
test('company client blocks concurrent writes and rejects expired, aborted or invalid inputs before dispatch', async () => {
  const access = scope();
  let calls = 0,
    release;
  const client = createCompanySupportClient(async () => {
    calls++;
    await new Promise((r) => {
      release = r;
    });
    return Response.json(view(access, { original: original(), resolution: 'pending' }));
  });
  const pending = client.submit(access, original(), signal());
  await assert.rejects(client.submit(access, original(), signal()), (e) => e.kind === 'busy');
  assert.equal(calls, 1);
  release();
  await pending;
  const expired = { ...access, authority: { ...access.authority, expiresAt: Date.now() - 1 } };
  await assert.rejects(client.submit(expired, original(), signal()), (e) => e.kind === 'access');
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(client.submit(access, original(), aborted.signal));
  assert.throws(() => client.read(access, '../other', signal()));
  assert.throws(() => client.submit(access, { ...original(), tenantId: id(9) }, signal()));
  assert.equal(calls, 1);
});
