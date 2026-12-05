import test from 'node:test';
import assert from 'node:assert/strict';
import { createOwnerBrowserPreview } from '../dist/owner-browser-preview.js';
const config = {
  policy: 'owned-loopback-owner-browser-v1',
  applicationOrigin: 'http://127.0.0.1:38001',
  upstreamOrigin: 'http://127.0.0.1:38002',
  invitationId: '00000000-0000-4000-8000-000000524001',
  tenantId: '00000000-0000-4000-8000-000000524002',
  transportToken: 'ab'.repeat(32),
};
const request = (path, patch = {}) =>
  new Request(config.applicationOrigin + path, {
    method: 'POST',
    headers: {
      origin: config.applicationOrigin,
      'content-type': 'application/json',
      authorization: 'Bearer owned.payload.signature',
    },
    body: '{}',
    ...patch,
  });
test('owned owner preview pins both loopback hops and refuses caller authority or malformed bodies before transport', async () => {
  let calls = 0;
  const gateway = createOwnerBrowserPreview(config, async () => {
    calls++;
    throw Error('not reached');
  });
  for (const patch of [
    { applicationOrigin: 'https://public.example.invalid' },
    { upstreamOrigin: config.applicationOrigin },
    { transportToken: 'bad' },
    { policy: undefined },
    { role: 'owner' },
  ])
    assert.throws(() => createOwnerBrowserPreview({ ...config, ...patch }));
  for (const patch of [
    { body: '{"role":"owner"}' },
    { body: '{"x":1,"x":2}' },
    { headers: { origin: 'http://127.0.0.1:39000' } },
    { headers: { origin: config.applicationOrigin, 'x-role': 'owner' } },
  ])
    assert.notEqual(
      (await gateway.handle(request('/owner-invitation/' + config.invitationId, patch))).status,
      200,
    );
  assert.equal((await gateway.handle(request('/auth/firebase'))).status, 403);
  assert.equal(
    (await gateway.handle(request('/owner-invitation/' + config.invitationId + '?other=company')))
      .status,
    404,
  );
  assert.equal(calls, 0);
  assert.equal(JSON.stringify(gateway.binding).includes(config.transportToken), false);
  assert.equal(JSON.stringify(gateway.binding).includes(config.upstreamOrigin), false);
});
test('owned owner preview forwards only scoped headers, keeps private diagnostics out and validates exact activation receipts', async () => {
  const calls = [];
  let bad = false;
  const gateway = createOwnerBrowserPreview(config, async (url, options) => {
    calls.push({ url, options });
    assert.equal(options.headers.get('X-Owner-Preview-Token'), config.transportToken);
    assert.equal(options.headers.get('X-Owner-Application-Origin'), config.applicationOrigin);
    assert.equal(options.headers.get('cookie'), null);
    assert.equal(options.redirect, 'error');
    return bad
      ? Response.json({ private: 'owned-private-diagnostic' })
      : Response.json({
          receipt: {
            policy: 'company-owner-http-receipt-v1',
            tenantId: config.tenantId,
            invitationId: config.invitationId,
            ownerActivated: true,
          },
        });
  });
  const path = '/owner-invitation/' + config.invitationId;
  const good = await gateway.handle(request(path));
  assert.equal(good.status, 200);
  assert.equal(good.headers.get('cache-control'), 'private, no-store');
  assert.equal(calls[0].url, config.upstreamOrigin + path);
  bad = true;
  const failed = await gateway.handle(request(path));
  assert.equal(failed.status, 503);
  assert.equal((await failed.text()).includes('owned-private-diagnostic'), false);
  bad = false;
  const internal = (host) =>
    new Request('http://localhost:38001' + path, {
      method: 'POST',
      headers: {
        host,
        origin: config.applicationOrigin,
        'content-type': 'application/json',
        authorization: 'Bearer owned.payload.signature',
      },
      body: '{}',
    });
  assert.equal((await gateway.handle(internal('127.0.0.1:38001'))).status, 200);
  const n = calls.length;
  assert.equal((await gateway.handle(internal('foreign.example.invalid'))).status, 404);
  assert.equal(calls.length, n);
  const mixed = createOwnerBrowserPreview(config, async () =>
    Response.json(
      {
        receipt: {
          policy: 'company-owner-http-receipt-v1',
          tenantId: config.tenantId,
          invitationId: config.invitationId,
          ownerActivated: true,
        },
      },
      {
        headers: {
          'Set-Cookie': 'owned-premature-session=fixture; Path=/; HttpOnly; SameSite=Lax',
        },
      },
    ),
  );
  const refusedCookie = await mixed.handle(request(path));
  assert.equal(refusedCookie.status, 503);
  assert.equal(refusedCookie.headers.get('set-cookie'), null);
});
