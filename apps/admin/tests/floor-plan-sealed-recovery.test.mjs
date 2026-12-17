import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFloorPlanRecoveryOriginal as capture,
  floorPlanRecoveryOriginal as validate,
} from '../dist/tests/lib/floor-plan-sealed-original.js';
import { migrateLegacyFloorPlanOriginal as migrate } from '../dist/tests/lib/floor-plan-sealed-migration.js';
import {
  floorPlanSession,
  assertFloorPlanOtherOriginalsClear,
} from '../dist/tests/lib/floor-plan-session.js';
import { assertVideoOtherOriginalsClear } from '../dist/tests/lib/listing-video-session.js';
import {
  assertReferenceAuthorDraftClear,
  assertReferenceDraftAuthorClear,
} from '../dist/tests/lib/reference-author-policy.js';
import { createPrivateRecoveryCipher } from '../dist/tests/lib/private-recovery-cipher.js';
import { createSealedRecoveryStore } from '../dist/tests/lib/private-recovery-store.js';
import { recoveryReceipt, resolutionKind } from '../dist/tests/lib/private-recovery-contract.js';
import { privateRecoveryRequest } from '../dist/tests/lib/private-recovery-server.js';
import { staffListingFixture } from '../../../packages/domain/test-helpers/staff-listing-fixtures.mjs';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const scope = { instanceId: id(90), tenantId: id(1), actorId: id(10) },
  kind = 'floor-plan';
const target = { ...scope, listingId: id(100), revision: 1 };
const preparation = () => ({
  policy: 'synthetic-floor-plan-preparation-command-v1',
  listingId: id(100),
  revision: 1,
  expectedVersion: '2',
  requestId: id(5),
});
const attachment = () => ({
  policy: 'synthetic-floor-plan-attachment-command-v1',
  operationId: id(6),
  listingId: id(100),
  revision: 1,
  expectedVersion: '2',
  requestId: id(5),
});
const prepared = (c) => ({
  ...c,
  policy: 'synthetic-floor-plan-prepared-v1',
  width: 100,
  height: 100,
  bytes: 100,
  sha256: 'a'.repeat(64),
});
const attached = (c) => ({
  policy: 'synthetic-floor-plan-attachment-v1',
  command: c,
  actorId: scope.actorId,
  resultVersion: '3',
  floorPlan:
    c.requestId === null
      ? null
      : {
          operationId: c.operationId,
          requestId: c.requestId,
          width: 100,
          height: 100,
          bytes: 100,
          sha256: 'a'.repeat(64),
        },
});
function fixture(c = preparation()) {
  const map = new Map(),
    storage = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    };
  const cipher = createPrivateRecoveryCipher('0c'.repeat(32));
  const codec = {
    check: async () => {},
    seal: async (c) => cipher.seal(scope, kind, c),
    open: async (e) => cipher.open(scope, kind, e),
  };
  const legacy = floorPlanSession(storage, target);
  legacy.retain(c);
  const key = [...map.keys()][0],
    raw = map.get(key),
    controller = new AbortController();
  const args = {
    policy: 'owned-synthetic-floor-plan-migration-v1',
    storage,
    scope,
    listingId: target.listingId,
    revision: 1,
    codec,
    signal: controller.signal,
  };
  return { c, map, storage, cipher, codec, legacy, key, raw, controller, args };
}
test('floor-plan sealed original binds phase, request alias and complete exact command without source bytes', () => {
  for (const c of [preparation(), attachment(), { ...attachment(), requestId: null }]) {
    const original = capture(c);
    assert.deepEqual(validate(original).command, c);
    assert.equal(original.operationId, c.operationId ?? c.requestId);
    assert.ok(Object.isFrozen(original.command));
    for (const patch of [
      { phase: 'unknown' },
      { operationId: id(7) },
      { listingId: id(101) },
      { bytes: 'SOURCE' },
    ])
      assert.throws(() => validate({ ...original, ...patch }));
    assert.throws(() => validate({ ...original, command: { ...c, source: 'SOURCE' } }));
    let read = false;
    assert.throws(() =>
      validate({
        ...original,
        get command() {
          read = true;
          return c;
        },
      }),
    );
    assert.equal(read, false);
  }
});
test('floor-plan encrypted migration covers both phases and every legacy outcome, requiring fresh GET confirmation', async () => {
  for (const c of [preparation(), attachment(), { ...attachment(), requestId: null }])
    for (const outcome of ['uncertain', 'refused', 'resolved']) {
      const f = fixture(c);
      if (outcome !== 'uncertain')
        f.legacy.outcome(
          f.legacy.load(),
          outcome,
          outcome === 'resolved' ? (c.operationId ? attached(c) : prepared(c)) : null,
        );
      const result = await migrate(f.args);
      assert.equal(result.recheckRequired, true);
      assert.equal(f.map.has(f.key), false);
      const raw = [...f.map.values()][0];
      assert.ok(!raw.includes('expectedVersion'));
      assert.ok(!raw.includes('sha256'));
      const store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
      assert.deepEqual(await store.load(), capture(c));
      store.dispose();
    }
});
test('floor-plan migration preserves exact plaintext on denial, cancellation, failed seal/open/readback and replacement', async () => {
  for (const failure of ['check', 'seal', 'open', 'write', 'readback', 'cancel', 'replace']) {
    const f = fixture();
    if (['check', 'seal', 'open'].includes(failure))
      f.codec[failure] = async () => {
        throw Error('Unavailable');
      };
    if (failure === 'write')
      f.storage.setItem = () => {
        throw Error('Quota');
      };
    if (failure === 'readback') f.storage.setItem = (k, v) => f.map.set(k, v + ' ');
    if (failure === 'cancel') f.codec.check = async () => f.controller.abort();
    if (failure === 'replace') {
      const open = f.codec.open;
      f.codec.open = async (e) => {
        f.map.set(f.key, f.raw + ' ');
        return open(e);
      };
    }
    await assert.rejects(migrate(f.args));
    assert.equal(f.map.get(f.key), f.raw + (failure === 'replace' ? ' ' : ''));
  }
});
test('floor-plan migration leaves foreign scope, malformed and competing encrypted originals locked', async () => {
  for (const mode of ['actor', 'revision', 'malformed', 'competing']) {
    const f = fixture();
    if (mode === 'actor') f.args.scope = { ...scope, actorId: id(11) };
    if (mode === 'revision') f.args.revision = 2;
    if (mode === 'malformed') f.map.set(f.key, 'MALFORMED');
    if (mode === 'competing') {
      const store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
      await store.retain(capture(attachment()));
      store.dispose();
    }
    const before = new Map(f.map);
    await assert.rejects(migrate(f.args));
    assert.deepEqual(f.map, before);
  }
});
test('floor-plan retained ciphertext blocks draft, transition, video and floor-plan starts, including corrupt ciphertext', async () => {
  const f = fixture();
  await migrate(f.args);
  for (const raw of [[...f.map.values()][0], 'MALFORMED']) {
    f.map.set([...f.map.keys()][0], raw);
    for (const action of [
      () => assertReferenceAuthorDraftClear(f.storage, { ...scope, listingId: id(101) }),
      () => assertReferenceDraftAuthorClear(f.storage, { ...scope, listingId: id(101) }, 1),
      () => assertVideoOtherOriginalsClear(f.storage, target),
      () => assertFloorPlanOtherOriginalsClear(f.storage, target),
    ])
      assert.throws(action);
    assert.equal([...f.map.values()][0], raw);
  }
});
test('floor-plan receipts bind exact request, attachment and actor; generic resolution is unavailable', async () => {
  const f = fixture(attachment()),
    original = capture(f.c);
  assert.throws(() => resolutionKind(kind));
  assert.throws(() =>
    recoveryReceipt(scope, kind, original, { ...attached(f.c), actorId: id(11) }),
  );
  assert.throws(() =>
    recoveryReceipt(
      scope,
      kind,
      capture(preparation()),
      prepared({ ...preparation(), requestId: id(7) }),
    ),
  );
  const store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
  await store.retain(original);
  await assert.rejects(
    store.releaseConfirmed(capture({ ...f.c, expectedVersion: '3' }), {
      ...attached({ ...f.c, expectedVersion: '3' }),
      resultVersion: '4',
    }),
  );
  assert.deepEqual(await store.load(), original);
  await store.releaseConfirmed(original, attached(f.c));
  assert.equal(await store.load(), null);
  store.dispose();
});
const env = {
  NODE_ENV: 'development',
  STAFF_PREVIEW_MODE: 'synthetic',
  STAFF_PREVIEW_API_ORIGIN: 'http://127.0.0.1:49000',
  STAFF_PREVIEW_INSTANCE: scope.instanceId,
  STAFF_PREVIEW_TOKEN: 'synthetic.actor.signature',
  PRIVATE_RECOVERY_MODE: 'synthetic-sealed-original-v1',
  PRIVATE_RECOVERY_STORAGE_KEY: '0c'.repeat(32),
  PRIVATE_RECOVERY_FLOOR_PLAN_MODE: 'synthetic-floor-plan-original-v1',
  STAFF_PREVIEW_REFERENCE: 'synthetic-reference-draft-v1',
  STAFF_PREVIEW_FLOOR_PLAN: 'synthetic-private-floor-plan-v1',
};
const lease = (patch = {}) => {
  const now = Date.now();
  return {
    policy: 'staff-access-lease-v1',
    tenantId: scope.tenantId,
    actorId: scope.actorId,
    role: 'agent',
    checkedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 30000).toISOString(),
    ...patch,
  };
};
const protocol = {
  listingId: id(100),
  revision: 1,
  listingVersion: '9',
  revisionVersion: '8',
  state: 'approved',
  editable: false,
  protocol: 'synthetic-reference-v1',
};
function authority(override = () => undefined) {
  const paths = [];
  let leases = 0;
  return {
    paths,
    transport: async (url, init) => {
      const path = new URL(url).pathname;
      paths.push(path);
      assert.equal(init.method ?? 'GET', 'GET');
      const changed = await override(path, path.endsWith('session-lease') ? ++leases : leases);
      if (changed) return changed;
      if (path.endsWith('session-lease')) return Response.json(lease());
      if (path === '/v2/staff/listings/' + id(100)) return Response.json(staffListingFixture(100));
      if (path.endsWith('/revision-protocol/1')) return Response.json(protocol);
      throw Error('Unexpected path ' + path);
    },
  };
}
const call = (action, body, a, config = env) =>
  privateRecoveryRequest(
    new Request('http://127.0.0.1:49001/api/private-workspace/recovery/floor-plan/' + action, {
      method: 'POST',
      headers: {
        host: '127.0.0.1:49001',
        origin: 'http://127.0.0.1:49001',
        'x-preview-instance': scope.instanceId,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    }),
    kind,
    action,
    config,
    a.transport,
  );
test('floor-plan BFF defaults off, allows current agent/admin historical receipt recovery using GET authority only', async () => {
  for (const field of [
    'PRIVATE_RECOVERY_FLOOR_PLAN_MODE',
    'STAFF_PREVIEW_FLOOR_PLAN',
    'STAFF_PREVIEW_REFERENCE',
  ]) {
    const a = authority();
    assert.equal(
      (
        await call('seal', { scope, command: capture(preparation()) }, a, {
          ...env,
          [field]: undefined,
        })
      ).status,
      503,
    );
    assert.equal(a.paths.length, 0);
  }
  for (const role of ['agent', 'admin'])
    for (const c of [preparation(), attachment()]) {
      const a = authority((path) =>
        path.endsWith('session-lease') ? Response.json(lease({ role })) : undefined,
      );
      const response = await call('seal', { scope, command: capture(c) }, a);
      assert.equal(response.status, 200, JSON.stringify(a.paths));
      const envelope = await response.json();
      assert.equal((await call('open', { scope, envelope }, a)).status, 200);
      assert.ok(a.paths.some((p) => p.endsWith('/revision-protocol/1')));
    }
  assert.equal(
    (await call('resolve', { scope, command: capture(attachment()) }, authority())).status,
    404,
  );
  assert.equal((await call('execute-transition', { scope }, authority())).status, 404);
});
test('floor-plan BFF refuses current resource/protocol and final lease loss even for already sealed originals', async () => {
  const cipher = createPrivateRecoveryCipher(env.PRIVATE_RECOVERY_STORAGE_KEY),
    envelope = cipher.seal(scope, kind, capture(preparation()));
  for (const failure of ['listing', 'protocol', 'actor', 'role', 'expired']) {
    const a = authority((path, n) => {
      if (failure === 'listing' && path.startsWith('/v2/staff/listings/'))
        return new Response(null, { status: 403 });
      if (failure === 'protocol' && path.endsWith('/revision-protocol/1'))
        return new Response(null, { status: 403 });
      if (n === 3 && path.endsWith('session-lease'))
        return Response.json(
          lease(
            failure === 'actor'
              ? { actorId: id(11) }
              : failure === 'role'
                ? { role: 'admin' }
                : failure === 'expired'
                  ? { expiresAt: new Date(Date.now() - 1).toISOString() }
                  : {},
          ),
        );
    });
    assert.equal(
      (await call('open', { scope, envelope }, a)).status,
      failure === 'expired' ? 503 : 403,
      failure,
    );
  }
});
