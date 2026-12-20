import test from 'node:test';
import assert from 'node:assert/strict';
import { readMobilePilotConfig } from '../src/pilot-catalogue.ts';
import { requestSyntheticCustomerGrant } from '../src/synthetic-customer-sign-in.ts';
test('current pilot customer activation stays explicit and rejects malformed mode fields without getters', () => {
  const base = {
    mode: 'synthetic-public-pilot-v1',
    apiOrigin: 'http://127.0.0.1:4101',
    allowLoopbackHttp: true,
  };
  assert.equal(readMobilePilotConfig(base, 'realtime-estates', true).customerMode, undefined);
  assert.equal(
    readMobilePilotConfig(
      { ...base, customerMode: 'synthetic-mobile-customer-v1' },
      'sample-homes',
      true,
    ).customerMode,
    'synthetic-mobile-customer-v1',
  );
  let getters = 0;
  const bad = { ...base };
  Object.defineProperty(bad, 'customerMode', {
    enumerable: true,
    get() {
      getters++;
      return 'synthetic-mobile-customer-v1';
    },
  });
  for (const value of [
    bad,
    { ...base, customerMode: undefined },
    { ...base, customerMode: 'runtime-customer-v1' },
    { ...base, bearerToken: 'private' },
  ])
    assert.throws(() => readMobilePilotConfig(value, 'realtime-estates', true));
  assert.equal(getters, 0);
  assert.throws(() =>
    readMobilePilotConfig(
      { ...base, customerMode: 'synthetic-mobile-customer-v1' },
      'realtime-estates',
      false,
    ),
  );
});
test('current pilot persona B refuses the older fixture revoked identity while original reference helper retains its mapping', async () => {
  const tenantId = '00000000-0000-4000-8000-000000000001';
  const grant = (ending) => ({
    policy: 'runtime-customer-grant-v1',
    tenantId,
    customerId: '00000000-0000-4000-8000-0000000000' + ending,
    generation: '00000000-0000-4000-8000-000000000099',
    expiresAt: new Date(Date.now() + 10000).toISOString(),
    bearerToken: 'synthetic',
  });
  const response = (ending) => async (url) => {
    const r = Response.json(grant(ending), {
      headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    });
    Object.defineProperty(r, 'url', { value: String(url) });
    return r;
  };
  assert.equal(
    await requestSyntheticCustomerGrant(
      'http://127.0.0.1:4101',
      tenantId,
      'b',
      new AbortController().signal,
      response('14'),
      true,
    ),
    null,
  );
  assert(
    (
      await requestSyntheticCustomerGrant(
        'http://127.0.0.1:4101',
        tenantId,
        'b',
        new AbortController().signal,
        response('15'),
        true,
      )
    ).customerId.endsWith('15'),
  );
  assert(
    (
      await requestSyntheticCustomerGrant(
        'http://127.0.0.1:4101',
        tenantId,
        'b',
        new AbortController().signal,
        response('14'),
      )
    ).customerId.endsWith('14'),
  );
});
