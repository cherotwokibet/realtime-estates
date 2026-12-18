import test from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import {
  startSyntheticStaffAuthority,
  guardSyntheticStaffRequest,
} from './staff-loopback-authority.mjs';
const actor = '00000000-0000-4000-8000-000000000011';
test('shared authority verifies actual signed identity through loopback JWKS without disclosing private keys', async () => {
  const a = await startSyntheticStaffAuthority();
  try {
    const token = await a.issueToken(actor),
      identity = await a.verify(token);
    assert.equal(identity.actorId, actor);
    const response = await fetch(a.issuer + '/.well-known/jwks.json');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const jwks = await response.json();
    assert.equal(jwks.keys.length, 1);
    assert.equal(jwks.keys[0].alg, 'RS256');
    assert.equal(jwks.keys[0].d, undefined);
    assert.ok(!JSON.stringify(a).includes(token));
  } finally {
    await a.close();
  }
});
test('different ephemeral authority, malformed signature and closed authority cannot verify old credentials', async () => {
  const a = await startSyntheticStaffAuthority(),
    b = await startSyntheticStaffAuthority();
  try {
    const token = await a.issueToken(actor);
    await assert.rejects(b.verify(token));
    await assert.rejects(a.verify('not-a-token'));
    await a.close();
    await a.close();
    await assert.rejects(a.verify(token));
    await assert.rejects(a.issueToken(actor));
  } finally {
    await a.close();
    await b.close();
  }
});
test('shared JWKS and request boundary reject wrong host/origin, cookies and unsupported authority methods', async () => {
  const a = await startSyntheticStaffAuthority();
  try {
    for (const options of [
      { headers: { origin: 'https://unowned.invalid' } },
      { method: 'POST', body: 'x' },
    ])
      assert.equal((await fetch(a.issuer + '/.well-known/jwks.json', options)).status, 404);
    const wrongHost = await new Promise((resolve, reject) => {
      const r = httpRequest(
        a.issuer + '/.well-known/jwks.json',
        { headers: { host: 'unowned.invalid' } },
        (res) => {
          res.resume();
          res.once('end', () => resolve(res.statusCode));
        },
      );
      r.once('error', reject);
      r.end();
    });
    assert.equal(wrongHost, 404);
    const origin = 'http://127.0.0.1:12345';
    const request = (headers = {}) =>
      new Request(origin + '/v2/test', { headers: { host: '127.0.0.1:12345', ...headers } });
    assert.equal(guardSyntheticStaffRequest(request(), origin), undefined);
    assert.equal(
      guardSyntheticStaffRequest(request({ host: 'unowned.invalid' }), origin).status,
      404,
    );
    assert.equal(
      guardSyntheticStaffRequest(request({ origin: 'https://unowned.invalid' }), origin).status,
      403,
    );
    assert.equal(
      guardSyntheticStaffRequest(request({ cookie: 'session=synthetic' }), origin).status,
      400,
    );
    const boundary = guardSyntheticStaffRequest(request({ cookie: 'session=synthetic' }), origin);
    assert.equal(boundary.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(boundary.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(boundary.headers.get('x-synthetic-staff-preview'), 'true');
  } finally {
    await a.close();
  }
});
