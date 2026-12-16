import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiClientError } from '@realtor/api-client';
import { command, catalogue, id } from '../test-helpers/reference-moderation-fixture.mjs';
import { staffListingFixture } from '../../../packages/domain/test-helpers/staff-listing-fixtures.mjs';
import { buildReferenceTransitionRecoveryOriginal as capture } from '../dist/tests/lib/reference-transition-sealed-original.js';
import {
  issueTransitionRefusal as issue,
  confirmTransitionRefusal as confirm,
} from '../dist/tests/lib/reference-transition-refusal-server.js';
import { transitionRefusalProof } from '../dist/tests/lib/reference-transition-refusal-contract.js';
import { releaseVerifiedReferenceTransitionRefusal as release } from '../dist/tests/lib/reference-transition-refusal-release.js';
import { privateRecoveryRequest } from '../dist/tests/lib/private-recovery-server.js';
import { createPrivateRecoveryClient } from '../dist/tests/lib/private-recovery-client.js';
import { createSealedRecoveryStore } from '../dist/tests/lib/private-recovery-store.js';
const scope = { instanceId: id(9), tenantId: id(1), actorId: id(10) },
  key = '0c'.repeat(32),
  kind = 'reference-transition';
const original = () => capture('review', command(), catalogue());
const refusal = () =>
  new ApiClientError('HTTP', 'Synthetic conflict', {
    status: 409,
    serverCode: 'CONFLICT',
    requestId: id(900),
    submissionUncertain: false,
  });
const receipt = (o) => ({
  ...o.command,
  actorId: scope.actorId,
  revisionVersion: '4',
  state: 'approved',
});
const memory = () => {
  const map = new Map();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
};
test('authenticated refusal binds exact original, scope, purpose, operation, API request and key without private facts', () => {
  const o = original(),
    proof = issue(key, scope, o, refusal());
  assert.equal(confirm(key, scope, o, proof).operationId, o.operationId);
  assert.ok(!JSON.stringify(proof).includes(o.command.review.content.privateAddress));
  for (const [k, v] of [
    ['originalSha256', 'a'.repeat(64)],
    ['signature', 'a'.repeat(43)],
    ['requestId', id(901)],
    ['status', 422],
    ['serverCode', 'INVALID_STATE'],
    ['extra', true],
  ])
    assert.throws(() => confirm(key, scope, o, { ...proof, [k]: v }));
  assert.throws(() => confirm('0d'.repeat(32), scope, o, proof));
  assert.throws(() => confirm(key, { ...scope, actorId: id(11) }, o, proof));
  assert.throws(() =>
    confirm(
      key,
      scope,
      capture('review', { ...o.command, operationId: id(401) }, catalogue()),
      proof,
    ),
  );
  assert.throws(() =>
    transitionRefusalProof(
      {
        ...proof,
        get signature() {
          throw Error('Getter invoked');
        },
      },
      scope,
      o.operationId,
    ),
  );
});
test('generic, malformed, transport, cancellation, server failure and uncertain errors cannot issue refusal proof', () => {
  for (const error of [
    Error('generic'),
    { kind: 'HTTP', status: 409 },
    new ApiClientError('HTTP', 'missing metadata', { status: 409 }),
    new ApiClientError('HTTP', 'server', {
      status: 503,
      serverCode: 'SERVICE_UNAVAILABLE',
      requestId: id(900),
    }),
    new ApiClientError('HTTP', 'uncertain', {
      status: 409,
      serverCode: 'CONFLICT',
      requestId: id(900),
      submissionUncertain: true,
    }),
    new ApiClientError('INVALID_RESPONSE', 'bad'),
    new ApiClientError('CANCELLED', 'cancel'),
    new ApiClientError('HTTP', 'wrong pair', {
      status: 400,
      serverCode: 'CONFLICT',
      requestId: id(900),
    }),
  ])
    assert.throws(() => issue(key, scope, original(), error));
});
const env = {
  NODE_ENV: 'development',
  STAFF_PREVIEW_MODE: 'synthetic',
  STAFF_PREVIEW_API_ORIGIN: 'http://127.0.0.1:49000',
  STAFF_PREVIEW_TOKEN: 'synthetic.actor.signature',
  STAFF_PREVIEW_INSTANCE: scope.instanceId,
  STAFF_PREVIEW_REFERENCE: 'synthetic-reference-draft-v1',
  STAFF_PREVIEW_REFERENCE_MODERATION: 'synthetic-reference-transition-v1',
  PRIVATE_RECOVERY_MODE: 'synthetic-sealed-original-v1',
  PRIVATE_RECOVERY_STORAGE_KEY: key,
  PRIVATE_RECOVERY_REFERENCE_TRANSITION_MODE: 'synthetic-reference-transition-original-v1',
  PRIVATE_RECOVERY_REFERENCE_TRANSITION_EXECUTION_MODE:
    'synthetic-reference-transition-execution-v1',
};
function fixture(mode = 'refused') {
  const o = original(),
    storage = memory(),
    wire = [],
    control = { mode, deny: false, applied: false };
  const lease = () => {
    const now = Date.now();
    return {
      policy: 'staff-access-lease-v1',
      tenantId: scope.tenantId,
      actorId: scope.actorId,
      role: 'admin',
      checkedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 30000).toISOString(),
    };
  };

  const api = async (url, init) => {
    const path = new URL(url).pathname,
      method = init?.method ?? 'GET';
    wire.push({ path, method });
    if (control.deny && path.endsWith('session-lease'))
      return new Response('bad body', { status: 403 });
    if (path.endsWith('session-lease')) return Response.json(lease());
    if (path.endsWith('reference-session'))
      return Response.json({
        policy: 'synthetic-reference-session-v1',
        tenantId: scope.tenantId,
        actorId: scope.actorId,
      });
    if (path.endsWith('/reference-catalogues/1')) return Response.json(catalogue());
    if (path === '/v2/staff/listings/' + id(100)) return Response.json(staffListingFixture(100));
    if (path.endsWith('/revision-protocol/1'))
      return Response.json({
        listingId: id(100),
        revision: 1,
        listingVersion: '2',
        revisionVersion: control.applied ? '4' : '3',
        state: control.applied ? 'approved' : 'pending',
        editable: false,
        protocol: 'synthetic-reference-v1',
      });
    if (path.includes('/reference-transition-operations/')) {
      if (method === 'POST') {
        if (control.afterPostDeny) control.deny = true;
        assert.deepEqual(JSON.parse(init.body), o.command);
        if (control.mode === 'applied') {
          control.applied = true;
          return Response.json(receipt(o));
        }
        if (control.mode === 'malformed')
          return Response.json({ error: 'malformed' }, { status: 409 });
        if (control.mode === 'server')
          return Response.json(
            { error: { code: 'SERVICE_UNAVAILABLE', message: 'Unavailable' }, requestId: id(900) },
            { status: 503 },
          );
        if (control.mode === 'lost') {
          control.applied = true;
          return Response.json({ corruptAppliedReply: true });
        }
        return Response.json(
          { error: { code: 'CONFLICT', message: 'Synthetic conflict' }, requestId: id(900) },
          { status: 409 },
        );
      }
      return control.applied
        ? Response.json(receipt(o))
        : Response.json(
            { error: { code: 'NOT_FOUND', message: 'No receipt' }, requestId: id(900) },
            { status: 404 },
          );
    }
    throw Error('Unexpected path ' + path);
  };
  const config = { ...env };
  const browser = async (path, init) =>
    privateRecoveryRequest(
      new Request('http://127.0.0.1:49001' + path, {
        ...init,
        headers: { ...init.headers, host: '127.0.0.1:49001', origin: 'http://127.0.0.1:49001' },
      }),
      kind,
      path.split('/').at(-1),
      config,
      api,
    );
  const codec = createPrivateRecoveryClient(scope, kind, browser),
    store = createSealedRecoveryStore(storage, scope, kind, codec),
    controller = new AbortController();
  return { o, storage, wire, control, config, codec, store, controller, signal: controller.signal };
}
async function prepare(f) {
  await f.store.retain(f.o);
  const raw = await f.store.exportRetained();
  return { raw, envelope: JSON.parse(raw) };
}
const posts = (f) => f.wire.filter((x) => x.method === 'POST').length;
test('authorized encrypted execution returns applied receipt or authenticated refusal; settlement releases only the exact refused slot with no second POST', async () => {
  for (const mode of ['refused', 'applied']) {
    const f = fixture(mode),
      { raw, envelope } = await prepare(f),
      result = await f.codec.executeTransition(f.o, envelope, f.signal);
    assert.equal(result.outcome, mode === 'refused' ? 'refused' : 'applied');
    assert.equal(posts(f), 1);
    if (mode === 'refused')
      await release({
        storage: f.storage,
        scope,
        original: f.o,
        proof: result.proof,
        codec: f.codec,
        signal: f.signal,
      });
    else await f.store.releaseConfirmed(f.o, result.receipt);
    assert.equal(f.storage.map.size, 0);
    assert.equal(posts(f), 1);
    assert.ok(raw.includes('sealed'));
    f.store.dispose();
  }
});
test('execution is default-off and malformed/server/lost replies remain uncertain with ciphertext intact', async () => {
  for (const mode of ['off', 'malformed', 'server', 'lost']) {
    const f = fixture(mode);
    if (mode === 'off') delete f.config.PRIVATE_RECOVERY_REFERENCE_TRANSITION_EXECUTION_MODE;
    const { raw, envelope } = await prepare(f);
    await assert.rejects(
      () => f.codec.executeTransition(f.o, envelope, f.signal),
      (e) => e.submissionUncertain === true,
    );
    assert.equal(await f.store.exportRetained(), raw);
    assert.equal(posts(f), mode === 'off' ? 0 : 1);
    f.store.dispose();
  }
});
test('settlement refuses forged proof, current denial and a subsequently applied exact operation without deleting the original or replaying', async () => {
  for (const mode of ['forged', 'denied', 'applied', 'cancelled', 'replaced']) {
    const f = fixture(),
      { raw, envelope } = await prepare(f),
      result = await f.codec.executeTransition(f.o, envelope, f.signal);
    assert.equal(result.outcome, 'refused');
    let proof = result.proof;
    if (mode === 'forged') proof = { ...proof, signature: 'a'.repeat(43) };
    if (mode === 'denied') f.control.deny = true;
    if (mode === 'applied') f.control.applied = true;
    if (mode === 'cancelled') f.controller.abort();
    if (mode === 'replaced') {
      const old = f.codec.confirmTransitionRefusal;
      f.codec = {
        ...f.codec,
        confirmTransitionRefusal: async (...args) => {
          const value = await old(...args);
          f.storage.setItem([...f.storage.map.keys()][0], 'REPLACED-KEEP');
          return value;
        },
      };
    }
    await assert.rejects(() =>
      release({
        storage: f.storage,
        scope,
        original: f.o,
        proof,
        codec: f.codec,
        signal: f.signal,
      }),
    );
    assert.equal(posts(f), 1);
    assert.deepEqual([...f.storage.map.values()], [mode === 'replaced' ? 'REPLACED-KEEP' : raw]);
    f.store.dispose();
  }
});

test('full encrypted readback blocks a substituted same-operation original before dispatch and current post-dispatch denial retains ciphertext', async () => {
  const f = fixture(),
    { raw, envelope } = await prepare(f),
    changed = capture(
      'review',
      {
        ...f.o.command,
        review: {
          ...f.o.command.review,
          content: { ...f.o.command.review.content, privateAddress: 'Different private original' },
        },
      },
      catalogue(),
    );
  await assert.rejects(() => f.codec.executeTransition(changed, envelope, f.signal));
  assert.equal(posts(f), 0);
  assert.equal(await f.store.exportRetained(), raw);
  f.store.dispose();
  for (const mode of ['refused', 'applied']) {
    const g = fixture(mode),
      value = await prepare(g);
    g.control.afterPostDeny = true;
    await assert.rejects(
      () => g.codec.executeTransition(g.o, value.envelope, g.signal),
      (e) => e.status === 403 && e.submissionUncertain,
    );
    assert.equal(posts(g), 1);
    await assert.rejects(() => g.store.exportRetained());
    assert.deepEqual([...g.storage.map.values()], [value.raw]); // Current denial correctly forbids decrypt/export while ciphertext remains.
    g.store.dispose();
  }
});
