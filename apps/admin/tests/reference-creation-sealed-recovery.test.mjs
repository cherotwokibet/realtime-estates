import test from 'node:test';
import assert from 'node:assert/strict';
import {
  command,
  catalogue,
  receipt,
  id,
} from '../../../packages/api-client/tests/fixtures/reference-creation.mjs';
import {
  buildReferenceCreationRecoveryOriginal as capture,
  referenceCreationRecoveryOriginal as validate,
} from '../dist/tests/lib/reference-creation-sealed-original.js';
import { openReferenceCreationEntry } from '../dist/tests/lib/reference-creation-entry.js';
import {
  inspectLegacyReferenceCreation as inspect,
  migrateLegacyReferenceCreationOriginal as migrate,
  releaseLegacyReferenceCreationTarget as releaseTarget,
} from '../dist/tests/lib/reference-creation-sealed-migration.js';
import { executeVerifiedReferenceCreation as execute } from '../dist/tests/lib/reference-creation-sealed-execute.js';
import { createPrivateRecoveryCipher } from '../dist/tests/lib/private-recovery-cipher.js';
import { createSealedRecoveryStore } from '../dist/tests/lib/private-recovery-store.js';
import {
  recoveryCommand,
  recoveryLimits,
  resolutionKind,
} from '../dist/tests/lib/private-recovery-contract.js';
import { privateRecoveryRequest } from '../dist/tests/lib/private-recovery-server.js';
const scope = { instanceId: id(90), tenantId: id(1), actorId: id(10) },
  kind = 'reference-creation';
function fixture(large = false) {
  const cat = catalogue('1', large),
    c = command(100, 1000, cat, large),
    original = capture(c, cat),
    map = new Map();
  const storage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
  };
  const entry = openReferenceCreationEntry(storage, scope, () => c.listingId);
  entry.session.retain(c, cat);
  const legacyKey = [...map.keys()][0],
    raw = map.get(legacyKey),
    cipher = createPrivateRecoveryCipher('0c'.repeat(32));
  const codec = {
    check: async () => {},
    seal: async (v) => cipher.seal(scope, kind, v),
    open: async (e) => cipher.open(scope, kind, e),
  };
  const controller = new AbortController(),
    args = {
      policy: 'owned-synthetic-reference-creation-migration-v1',
      storage,
      scope,
      codec,
      signal: controller.signal,
      readCatalogue: async (version) => {
        assert.equal(version, '1');
        return cat;
      },
    };
  return { cat, c, original, map, storage, entry, legacyKey, raw, cipher, codec, controller, args };
}
test('reference sealed creation: complete Unicode target/slug/selection/history is encrypted and isolated from successor scope/kind', async () => {
  const f = fixture(true),
    envelope = f.cipher.seal(scope, kind, f.original);
  assert.deepEqual(f.cipher.open(scope, kind, envelope), f.original);
  assert.ok(!JSON.stringify(envelope).includes(f.c.content.privateAddress));
  for (const patch of [
    { kind: 'reference-successor' },
    { operationId: id(999) },
    { scope: { ...scope, actorId: id(11) } },
    { sealed: envelope.sealed.slice(0, -1) + '!' },
  ])
    assert.throws(() => f.cipher.open(scope, kind, { ...envelope, ...patch }));
  assert.equal(recoveryLimits(kind).plain, 262144);
  assert.equal(recoveryLimits('settings').plain, 131072);
  assert.throws(() => resolutionKind(kind));
  assert.throws(() => recoveryCommand('allocation-creation', f.original));
  for (const patch of [
    { operationId: id(999) },
    { listingId: id(101) },
    { catalogue: catalogue('2') },
    { extra: true },
  ])
    assert.throws(() => validate({ ...f.original, ...patch }));
});
test('reference sealed creation: exact full composite receipt and actor alone release ciphertext', async () => {
  const f = fixture(),
    store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
  await store.retain(f.original);
  const key = [...f.map.keys()].find((k) => k.startsWith('realtor.sealed-')),
    raw = f.map.get(key),
    exact = receipt(f.original.command, f.original.catalogue, scope.actorId);
  for (const bad of [
    exact.creation,
    { ...exact, referenceDraft: { ...exact.referenceDraft, actorId: id(11) } },
    { ...exact, creation: { ...exact.creation, listingId: id(101) } },
  ]) {
    await assert.rejects(async () => store.releaseConfirmed(f.original, bad));
    assert.equal(f.map.get(key), raw);
  }
  await store.releaseConfirmed(f.original, exact);
  assert.equal(f.map.has(key), false);
  assert.equal(f.map.get(f.legacyKey), f.raw);
  store.dispose();
});
test('reference sealed creation: inspection never allocates and target-only metadata retires only with matching exact receipt', () => {
  const f = fixture();
  f.map.clear();
  assert.equal(inspect(f.storage, scope).status, 'empty');
  assert.equal(f.map.size, 0);
  const entry = openReferenceCreationEntry(f.storage, scope, () => f.c.listingId);
  assert.equal(inspect(f.storage, scope).status, 'target');
  const saved = [...f.map];
  assert.throws(() =>
    releaseTarget(
      f.storage,
      scope,
      f.original,
      receipt(f.original.command, f.original.catalogue, id(11)),
    ),
  );
  assert.deepEqual([...f.map], saved);
  releaseTarget(
    f.storage,
    scope,
    f.original,
    receipt(f.original.command, f.original.catalogue, scope.actorId),
  );
  assert.equal(f.map.size, 0);
  assert.ok(entry.scope.listingId);
});
test('reference sealed creation: canonical outer/inner bounds and unknown, foreign or standalone records are preserved', () => {
  for (const mode of [
    'outer-unknown',
    'outer-pretty',
    'foreign-target',
    'inner-corrupt',
    'inner-oversize',
    'outer-oversize',
    'standalone',
    'storage-overflow',
  ]) {
    const f = fixture(),
      row = JSON.parse(f.raw);
    if (mode === 'outer-unknown') f.map.set(f.legacyKey, 'unknown');
    if (mode === 'outer-pretty') f.map.set(f.legacyKey, JSON.stringify(row, null, 2));
    if (mode === 'foreign-target') {
      row.listingId = id(101);
      f.map.set(f.legacyKey, JSON.stringify(row));
    }
    if (mode === 'inner-corrupt' || mode === 'inner-oversize') {
      row.original = mode === 'inner-corrupt' ? 'unknown' : '界'.repeat(60000);
      f.map.set(f.legacyKey, JSON.stringify(row));
    }
    if (mode === 'outer-oversize') f.map.set(f.legacyKey, ' '.repeat(393217));
    if (mode === 'standalone')
      f.map.set(
        `synthetic-reference-creation-original-v1:${scope.instanceId}:${scope.tenantId}:${scope.actorId}:${id(101)}`,
        'PRESERVE',
      );
    const saved = [...f.map];
    assert.throws(
      () =>
        inspect(mode === 'storage-overflow' ? { ...f.storage, length: 4097 } : f.storage, scope),
      undefined,
      mode,
    );
    assert.deepEqual([...f.map], saved);
  }
});
test('reference sealed creation: explicit migration reads historical catalogue and full ciphertext before known outer removal', async () => {
  const f = fixture(true);
  f.map.set('foreign-other-record', 'PRESERVE');
  const open = f.codec.open;
  let reads = 0;
  f.codec.open = async (e) => {
    reads++;
    assert.equal(f.map.get(f.legacyKey), f.raw);
    return open(e);
  };
  await migrate(f.args);
  assert.equal(reads, 1);
  assert.equal(inspect(f.storage, scope).status, 'empty');
  assert.equal(f.map.get('foreign-other-record'), 'PRESERVE');
  f.codec.open = open;
  const store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
  assert.deepEqual(await store.load(), f.original);
  store.dispose();
});
test('reference sealed creation: policy, authority, historical mismatch, quota, cancellation and replaced/competing originals never remove plaintext', async () => {
  for (const mode of [
    'policy',
    'authority',
    'historical',
    'quota',
    'cancel-before',
    'cancel-open',
    'changed',
    'replaced',
    'competing',
  ]) {
    const f = fixture();
    if (mode === 'policy') f.args.policy = 'unknown';
    if (mode === 'authority')
      f.codec.check = async () => {
        throw Error('denied');
      };
    if (mode === 'historical') f.args.readCatalogue = async () => catalogue('2');
    if (mode === 'quota')
      f.storage.setItem = () => {
        throw Error('quota');
      };
    if (mode === 'cancel-before') f.controller.abort();
    if (['cancel-open', 'replaced'].includes(mode)) {
      const open = f.codec.open;
      f.codec.open = async (e) => {
        const v = await open(e);
        if (mode === 'cancel-open') f.controller.abort();
        else f.map.set(f.legacyKey, 'UNKNOWN-REPLACEMENT');
        return v;
      };
    }
    if (mode === 'changed') f.codec.open = async () => capture(command(101, 1001), f.cat);
    if (mode === 'competing') {
      const store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
      await store.retain(capture(command(101, 1001), f.cat));
      store.dispose();
    }
    const before = new Map(f.map);
    await assert.rejects(() => migrate(f.args), undefined, mode);
    for (const [k, v] of before)
      assert.equal(
        f.map.get(k),
        mode === 'replaced' && k === f.legacyKey ? 'UNKNOWN-REPLACEMENT' : v,
        mode,
      );
  }
});
const env = {
  NODE_ENV: 'development',
  STAFF_PREVIEW_MODE: 'synthetic',
  STAFF_PREVIEW_API_ORIGIN: 'http://127.0.0.1:49000',
  STAFF_PREVIEW_INSTANCE: scope.instanceId,
  STAFF_PREVIEW_TOKEN: 'synthetic.actor.signature',
  PRIVATE_RECOVERY_MODE: 'synthetic-sealed-original-v1',
  PRIVATE_RECOVERY_STORAGE_KEY: '0c'.repeat(32),
  PRIVATE_RECOVERY_REFERENCE_CREATION_MODE: 'synthetic-reference-creation-original-v1',
  STAFF_PREVIEW_REFERENCE: 'synthetic-reference-draft-v1',
  STAFF_PREVIEW_REFERENCE_MODERATION: 'synthetic-reference-transition-v1',
  STAFF_PREVIEW_REFERENCE_CREATION: 'synthetic-reference-creation-v1',
};
const lease = (role) => {
  const now = Date.now();
  return {
    policy: 'staff-access-lease-v1',
    tenantId: scope.tenantId,
    actorId: scope.actorId,
    role,
    checkedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 30000).toISOString(),
  };
};
function authority(f, mode = 'admin') {
  let reads = 0;
  const paths = [];
  return {
    paths,
    fetch: async (url, init) => {
      const path = new URL(url).pathname;
      paths.push(path);
      assert.equal(init?.method ?? 'GET', 'GET');
      if (path.endsWith('session-lease'))
        return Response.json(
          lease(
            mode === 'late-role' && paths.some((p) => p.endsWith('/recovery-access'))
              ? 'agent'
              : mode === 'changed'
                ? ++reads === 1
                  ? 'agent'
                  : 'admin'
                : mode === 'agent'
                  ? 'agent'
                  : 'admin',
          ),
        );
      if (path.endsWith('reference-session'))
        return Response.json({
          policy: 'synthetic-reference-session-v1',
          tenantId: scope.tenantId,
          actorId: mode === 'actor' ? id(11) : scope.actorId,
        });
      if (path === '/v3/staff/reference-catalogues/1')
        return mode === 'denied'
          ? Response.json({}, { status: 403 })
          : Response.json(
              mode === 'labels'
                ? { ...f.cat, amenities: f.cat.amenities.map((x) => ({ ...x, label: 'CHANGED' })) }
                : f.cat,
            );
      if (path.endsWith('/recovery-access'))
        return mode === 'resource-denied'
          ? Response.json({}, { status: 404 })
          : Response.json({
              policy: 'synthetic-reference-creation-recovery-access-v1',
              tenantId: scope.tenantId,
              actorId: scope.actorId,
              listingId: f.c.listingId,
              operationId: mode === 'resource-operation' ? id(99539) : f.c.operationId,
            });
      throw Error('Unexpected resource request ' + path);
    },
  };
}
function call(f, a, config = env) {
  return privateRecoveryRequest(
    new Request('http://127.0.0.1:49001/api/private-workspace/recovery/reference-creation/seal', {
      method: 'POST',
      headers: {
        host: '127.0.0.1:49001',
        origin: 'http://127.0.0.1:49001',
        'x-preview-instance': scope.instanceId,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ scope, command: f.original }),
    }),
    kind,
    'seal',
    config,
    a.fetch,
  );
}
test('reference sealed creation: BFF is default-off and permits current agent/admin authors with historical reads before a target exists', async () => {
  const f = fixture(),
    a = authority(f);
  for (const field of [
    'PRIVATE_RECOVERY_REFERENCE_CREATION_MODE',
    'STAFF_PREVIEW_REFERENCE',
    'STAFF_PREVIEW_REFERENCE_MODERATION',
    'STAFF_PREVIEW_REFERENCE_CREATION',
  ])
    assert.equal((await call(f, a, { ...env, [field]: undefined })).status, 503);
  assert.equal(a.paths.length, 0);
  for (const role of ['admin', 'agent']) {
    const auth = authority(f, role);
    assert.equal((await call(f, auth)).status, 200, JSON.stringify({ role, paths: auth.paths }));
    assert.ok(auth.paths.includes('/v3/staff/reference-catalogues/1'));
    assert.ok(
      !auth.paths.some((p) => p.includes('/current') || p.startsWith('/v2/staff/listings/')),
    );
  }
  for (const mode of [
    'changed',
    'actor',
    'labels',
    'denied',
    'resource-denied',
    'resource-operation',
    'late-role',
  ]) {
    const result = await call(f, authority(f, mode));
    assert.notEqual(result.status, 200, mode);
    assert.ok(!(await result.text()).includes(f.c.content.privateAddress));
  }
});
test('reference sealed creation: no business operation starts without full identical decrypted readback', async () => {
  const f = fixture(),
    store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
  await store.retain(f.original);
  let called = 0;
  const input = {
    storage: f.storage,
    scope,
    original: f.original,
    codec: f.codec,
    signal: f.controller.signal,
    task: async (original) => {
      called++;
      assert.deepEqual(original, f.original);
      return 'verified';
    },
  };
  assert.equal(await execute(input), 'verified');
  assert.equal(called, 1);
  const open = f.codec.open;
  for (const mode of ['denied', 'changed', 'cancelled']) {
    f.codec.open = async (e) => {
      if (mode === 'denied') throw Error();
      const v = mode === 'changed' ? capture(command(101, 1001), f.cat) : await open(e);
      if (mode === 'cancelled') f.controller.abort();
      return v;
    };
    await assert.rejects(() => execute(input));
    assert.equal(called, 1);
  }
  store.dispose();
});
