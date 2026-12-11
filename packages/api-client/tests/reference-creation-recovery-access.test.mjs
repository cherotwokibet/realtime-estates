import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtorApiClient } from '../dist/index.js';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const target = { tenantId: id(1), actorId: id(11), listingId: id(100), operationId: id(1000) };
test('SDK creation recovery access captures exact scope, sends only GET and rejects malformed or misbound decisions', async () => {
  let calls = 0,
    body = { policy: 'synthetic-reference-creation-recovery-access-v1', ...target };
  const sdk = new RealtorApiClient({
    baseUrl: 'http://127.0.0.1:49001',
    privacyNoticeVersion: 'synthetic',
    allowLoopbackHttp: true,
    fetch: async (url, init) => {
      calls++;
      assert.equal(
        new URL(url).pathname,
        `/v3/staff/listings/${target.listingId}/reference-creation-operations/${target.operationId}/recovery-access`,
      );
      assert.equal(init.method, 'GET');
      assert.equal(init.body, undefined);
      return Response.json(body);
    },
  });
  const options = { bearerToken: 'synthetic-bearer' };
  assert.deepEqual(await sdk.checkSyntheticReferenceCreationRecoveryV3(target, options), body);
  for (const key of Object.keys(target)) {
    body = { policy: 'synthetic-reference-creation-recovery-access-v1', ...target, [key]: id(999) };
    await assert.rejects(
      () => sdk.checkSyntheticReferenceCreationRecoveryV3(target, options),
      (e) => e.kind === 'INVALID_RESPONSE',
    );
  }
  const before = calls;
  let reads = 0;
  const accessor = { ...target };
  Object.defineProperty(accessor, 'listingId', {
    enumerable: true,
    get() {
      reads++;
      return target.listingId;
    },
  });
  for (const bad of [
    accessor,
    { ...target, exists: false },
    { ...target, operationId: '00000000-0000-4000-8000-000000000ABC' },
  ])
    await assert.rejects(
      () => sdk.checkSyntheticReferenceCreationRecoveryV3(bad, options),
      (e) => e.kind === 'VALIDATION',
    );
  assert.equal(reads, 0);
  assert.equal(calls, before);
});

test('SDK rejects a UUID line terminator before URL normalization or transport', async () => {
  let calls = 0;
  const sdk = new RealtorApiClient({
    baseUrl: 'http://127.0.0.1:49001',
    privacyNoticeVersion: 'synthetic',
    allowLoopbackHttp: true,
    fetch: async () => {
      calls++;
      return Response.json({
        policy: 'synthetic-reference-creation-recovery-access-v1',
        ...target,
      });
    },
  });
  await assert.rejects(
    () =>
      sdk.checkSyntheticReferenceCreationRecoveryV3(
        { ...target, operationId: target.operationId + '\n' },
        { bearerToken: 'synthetic' },
      ),
    (e) => e.kind === 'VALIDATION',
  );
  assert.equal(calls, 0);
});
