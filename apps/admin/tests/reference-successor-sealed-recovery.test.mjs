import test from 'node:test';
import assert from 'node:assert/strict';
import {
  command,
  catalogue,
  receipt,
  id,
} from '../../../packages/api-client/tests/fixtures/reference-successor.mjs';
import { staffListingFixture } from '../../../packages/domain/test-helpers/staff-listing-fixtures.mjs';
import {
  buildReferenceSuccessorRecoveryOriginal as capture,
  referenceSuccessorRecoveryOriginal as validate,
} from '../dist/tests/lib/reference-successor-sealed-original.js';
import { referenceSuccessorSession } from '../dist/tests/lib/reference-successor-workspace.js';
import { migrateLegacyReferenceSuccessorOriginal as migrate } from '../dist/tests/lib/reference-successor-sealed-migration.js';
import { createPrivateRecoveryCipher } from '../dist/tests/lib/private-recovery-cipher.js';
import { createSealedRecoveryStore } from '../dist/tests/lib/private-recovery-store.js';
import {
  recoveryLimits,
  recoveryCommand,
  resolutionKind,
} from '../dist/tests/lib/private-recovery-contract.js';
import { privateRecoveryRequest } from '../dist/tests/lib/private-recovery-server.js';
import { executeVerifiedReferenceSuccessor } from '../dist/tests/lib/reference-successor-sealed-execute.js';
const scope = { instanceId: id(90), tenantId: id(1), actorId: id(10) },
  kind = 'reference-successor';
function fixture(large = false) {
  const cat = catalogue('1', large),
    c = command(100, 1000, cat, large),
    original = capture(c, cat),
    map = new Map();
  const storage = {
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
  const legacy = referenceSuccessorSession(storage, { ...scope, listingId: c.listingId });
  legacy.retain(c, cat);
  const legacyKey = [...map.keys()][0],
    raw = map.get(legacyKey),
    controller = new AbortController();
  const args = {
    policy: 'owned-synthetic-reference-successor-migration-v1',
    scope,
    listingId: c.listingId,
    storage,
    codec,
    signal: controller.signal,
  };
  return {
    cat,
    c,
    original,
    map,
    storage,
    cipher,
    codec,
    legacy,
    legacyKey,
    raw,
    controller,
    args,
  };
}
test('reference sealed successor: full Unicode command, predecessor and selected historical catalogue survive ciphertext, scope and kind isolation', async () => {
  const f = fixture(true),
    sealed = f.cipher.seal(scope, kind, f.original);
  assert.deepEqual(f.cipher.open(scope, kind, sealed), f.original);
  assert.ok(!JSON.stringify(sealed).includes(f.c.content.privateAddress));
  for (const patch of [
    { kind: 'allocation-successor' },
    { operationId: id(1001) },
    { scope: { ...scope, actorId: id(11) } },
    { sealed: sealed.sealed.slice(0, -1) + '!' },
  ])
    assert.throws(() => f.cipher.open(scope, kind, { ...sealed, ...patch }));
  assert.throws(() => f.cipher.open(scope, 'allocation-successor', sealed));
  assert.equal(recoveryLimits(kind).plain, 262144);
  assert.equal(recoveryLimits('settings').plain, 131072);
  assert.equal(recoveryLimits('allocation-successor').wire, 360000);
  assert.throws(() => resolutionKind(kind));
});
test('reference sealed successor: malformed, noncanonical, mismatched and accessor originals cannot be silently normalized', () => {
  const f = fixture();
  const otherCat = { ...f.cat, version: '2' };
  for (const input of [
    { ...f.original, extra: true },
    { ...f.original, operationId: id(1001) },
    { ...f.original, listingId: id(101) },
    { ...f.original, catalogue: otherCat },
    {
      ...f.original,
      command: {
        ...f.original.command,
        selection: { ...f.original.command.selection, catalogueVersion: '2' },
      },
    },
    {
      ...f.original,
      catalogue: {
        ...f.cat,
        amenities: [...f.cat.amenities, { ...f.cat.amenities[0], id: id(999) }],
      },
    },
  ])
    assert.throws(() => validate(input));
  let reads = 0;
  const accessor = { ...f.original };
  Object.defineProperty(accessor, 'command', {
    enumerable: true,
    get() {
      reads++;
      throw Error();
    },
  });
  assert.throws(() => validate(accessor));
  assert.equal(reads, 0);
  assert.throws(() => recoveryCommand('allocation-successor', f.original));
});
test('reference sealed successor: only the full exact composite receipt and actor release retained ciphertext', async () => {
  const f = fixture(),
    store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
  await store.retain(f.original);
  const key = [...f.map.keys()].find((x) => x.startsWith('realtor.sealed-')),
    raw = f.map.get(key);
  const exact = receipt(f.original.command, f.original.catalogue, scope.actorId);
  for (const changed of [
    exact.successor,
    { ...exact, referenceDraft: { ...exact.referenceDraft, actorId: id(11) } },
    { ...exact, referenceDraft: { ...exact.referenceDraft, revisionVersion: '99' } },
    { ...exact, successor: { ...exact.successor, listingId: id(101) } },
  ]) {
    await assert.rejects(async () => store.releaseConfirmed(f.original, changed));
    assert.equal(f.map.get(key), raw);
  }
  await store.releaseConfirmed(f.original, exact);
  assert.equal(f.map.has(key), false);
  assert.equal(f.map.get(f.legacyKey), f.raw);
  store.dispose();
});
test('reference sealed successor: explicit migration reads full historical ciphertext back before clearing only the known legacy record', async () => {
  const f = fixture(true);
  f.map.set('unknown-other-original', 'PRESERVE');
  let reads = 0;
  const open = f.codec.open;
  f.codec.open = async (e) => {
    reads++;
    assert.equal(f.map.get(f.legacyKey), f.raw);
    return open(e);
  };
  const result = await migrate(f.args);
  assert.equal(result.operationId, f.c.operationId);
  assert.equal(reads, 1);
  assert.equal(f.legacy.load(), null);
  assert.equal(f.map.get('unknown-other-original'), 'PRESERVE');
  f.codec.open = open;
  const store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
  assert.deepEqual(await store.load(), f.original);
  store.dispose();
});
test('reference sealed successor: denial, cancellation, quota, altered readback, replaced legacy and conflicting ciphertext preserve originals', async () => {
  for (const mode of [
    'policy',
    'check',
    'open',
    'cancel-before',
    'cancel-open',
    'quota',
    'changed',
    'legacy-replaced',
    'competing',
    'corrupt',
    'foreign-target',
  ]) {
    const f = fixture();
    if (mode === 'policy') f.args.policy = 'unknown';
    if (mode === 'check')
      f.codec.check = async () => {
        throw Object.assign(Error(), { status: 403 });
      };
    if (mode === 'open')
      f.codec.open = async () => {
        throw Object.assign(Error(), { status: 403 });
      };
    if (mode === 'cancel-before') f.controller.abort();
    if (mode === 'cancel-open') {
      const open = f.codec.open;
      f.codec.open = async (e) => {
        const v = await open(e);
        f.controller.abort();
        return v;
      };
    }
    if (mode === 'quota')
      f.storage.setItem = () => {
        throw Error('quota');
      };
    if (mode === 'changed') f.codec.open = async () => capture(command(100, 1001), f.cat);
    if (mode === 'legacy-replaced') {
      const open = f.codec.open;
      f.codec.open = async (e) => {
        const v = await open(e);
        f.map.set(f.legacyKey, 'UNKNOWN-REPLACEMENT');
        return v;
      };
    }
    if (mode === 'competing') {
      const s = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
      await s.retain(capture(command(101, 1001), f.cat));
      s.dispose();
    }
    if (mode === 'corrupt') f.map.set(f.legacyKey, 'UNKNOWN-CORRUPT');
    if (mode === 'foreign-target') f.args.listingId = id(101);
    const before = new Map(f.map);
    await assert.rejects(() => migrate(f.args), undefined, mode);
    for (const [k, v] of before)
      assert.equal(
        f.map.get(k),
        mode === 'legacy-replaced' && k === f.legacyKey ? 'UNKNOWN-REPLACEMENT' : v,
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
  PRIVATE_RECOVERY_REFERENCE_MODE: 'synthetic-reference-original-v1',
  STAFF_PREVIEW_REFERENCE: 'synthetic-reference-draft-v1',
  STAFF_PREVIEW_REFERENCE_MODERATION: 'synthetic-reference-transition-v1',
  STAFF_PREVIEW_REFERENCE_SUCCESSOR: 'synthetic-reference-successor-v1',
};
const lease = (patch = {}) => {
  const now = Date.now();
  return {
    policy: 'staff-access-lease-v1',
    tenantId: scope.tenantId,
    actorId: scope.actorId,
    role: 'admin',
    checkedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 30000).toISOString(),
    ...patch,
  };
};
const call = (action, body, transport, config = env, signal) =>
  privateRecoveryRequest(
    new Request('http://127.0.0.1:49001/api/private-workspace/recovery/' + kind + '/' + action, {
      method: 'POST',
      signal,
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
    transport,
  );
function authority(f, override = () => undefined) {
  const paths = [];
  let leases = 0;
  const transport = async (url, init) => {
    const path = new URL(url).pathname;
    paths.push(path);
    assert.equal(init.method ?? 'GET', 'GET');
    const changed = await override(path, ++leases, init);
    if (changed) return changed;
    if (path.endsWith('session-lease')) return Response.json(lease());
    if (path.endsWith('reference-session'))
      return Response.json({
        policy: 'synthetic-reference-session-v1',
        tenantId: scope.tenantId,
        actorId: scope.actorId,
      });
    if (path === '/v3/staff/reference-catalogues/1') return Response.json(f.cat);
    if (path === '/v2/staff/listings/' + id(100)) return Response.json(staffListingFixture(100));
    throw Error('Unexpected authority path ' + path);
  };
  return { transport, paths };
}
test('reference sealed successor: BFF is default-off and rechecks selected immutable catalogue, listing and current authority using reads only', async () => {
  const f = fixture(),
    a = authority(f);
  for (const field of [
    'PRIVATE_RECOVERY_REFERENCE_MODE',
    'STAFF_PREVIEW_REFERENCE',
    'STAFF_PREVIEW_REFERENCE_MODERATION',
    'STAFF_PREVIEW_REFERENCE_SUCCESSOR',
  ])
    assert.equal(
      (
        await call('seal', { scope, command: f.original }, a.transport, {
          ...env,
          [field]: undefined,
        })
      ).status,
      503,
    );
  assert.equal(a.paths.length, 0);
  const seal = await call('seal', { scope, command: f.original }, a.transport);
  assert.equal(seal.status, 200);
  const envelope = await seal.json();
  const opened = await call('open', { scope, envelope }, a.transport);
  assert.equal(opened.status, 200);
  assert.deepEqual(await opened.json(), f.original);
  assert.equal(a.paths.filter((x) => x === '/v3/staff/reference-catalogues/1').length, 2);
  assert.ok(!a.paths.some((x) => x.includes('/current')));
  assert.equal((await call('resolve', { scope, command: f.original }, a.transport)).status, 404);
});
test('reference sealed successor: BFF refuses foreign reference session, changed historical labels/version, resource loss and final role loss', async () => {
  const f = fixture(),
    envelope = f.cipher.seal(scope, kind, f.original);
  for (const mode of ['actor', 'tenant', 'labels', 'version', 'listing', 'final-role']) {
    let checks = 0;
    const a = authority(f, (path) => {
      if (path.endsWith('session-lease') && ++checks === 3 && mode === 'final-role')
        return Response.json(lease({ role: 'agent' }));
      if (path.endsWith('reference-session') && ['actor', 'tenant'].includes(mode))
        return Response.json({
          policy: 'synthetic-reference-session-v1',
          tenantId: mode === 'tenant' ? id(2) : scope.tenantId,
          actorId: mode === 'actor' ? id(11) : scope.actorId,
        });
      if (path.includes('reference-catalogues') && mode === 'labels')
        return Response.json({
          ...f.cat,
          amenities: f.cat.amenities.map((x) => ({ ...x, label: 'CHANGED HISTORICAL LABEL' })),
        });
      if (path.includes('reference-catalogues') && mode === 'version')
        return Response.json({ ...f.cat, version: '2' });
      if (path.includes('/v2/staff/listings/') && mode === 'listing')
        return Response.json({ error: 'gone' }, { status: 403 });
    });
    const response = await call('open', { scope, envelope }, a.transport);
    assert.notEqual(response.status, 200, mode);
    assert.ok(!(await response.text()).includes(f.c.content.privateAddress));
  }
});

// The reference author policy supports either current role, but never a mid-operation role change.
test('reference sealed successor: agent author has current scoped reads while mid-check role changes fail closed', async () => {
  const f = fixture(),
    envelope = f.cipher.seal(scope, kind, f.original);
  const agent = authority(f, (path) =>
    path.endsWith('session-lease') ? Response.json(lease({ role: 'agent' })) : undefined,
  );
  assert.equal((await call('open', { scope, envelope }, agent.transport)).status, 200);
  let reads = 0;
  const changed = authority(f, (path) =>
    path.endsWith('session-lease')
      ? Response.json(lease({ role: ++reads === 1 ? 'agent' : 'admin' }))
      : undefined,
  );
  assert.equal((await call('open', { scope, envelope }, changed.transport)).status, 403);
});
test('reference sealed successor: an operation starts only after full current-authorized decrypted readback', async () => {
  const f = fixture(),
    store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
  await store.retain(f.original);
  let opened = false,
    calls = 0;
  const open = f.codec.open;
  f.codec.open = async (e) => {
    const value = await open(e);
    opened = true;
    return value;
  };
  const value = await executeVerifiedReferenceSuccessor({
    storage: f.storage,
    scope,
    original: f.original,
    codec: f.codec,
    signal: f.controller.signal,
    task: async (original) => {
      assert.equal(opened, true);
      assert.deepEqual(original, f.original);
      calls++;
      return 'explicit';
    },
  });
  assert.equal(value, 'explicit');
  assert.equal(calls, 1);
  assert.ok(f.map.size > 0);
  store.dispose();
});
test('reference sealed successor: missing, substituted, denied or cancelled readback dispatches no operation and preserves remaining records', async () => {
  for (const mode of ['missing', 'substituted', 'denied', 'cancelled']) {
    const f = fixture(),
      store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
    await store.retain(f.original);
    if (mode === 'missing')
      for (const key of f.map.keys()) if (key.startsWith('realtor.sealed-')) f.map.delete(key);
    if (mode === 'substituted') f.codec.open = async () => capture(command(100, 1001), f.cat);
    if (mode === 'denied')
      f.codec.open = async () => {
        throw Object.assign(Error(), { status: 403 });
      };
    if (mode === 'cancelled') {
      const open = f.codec.open;
      f.codec.open = async (e) => {
        const v = await open(e);
        f.controller.abort();
        return v;
      };
    }
    const before = [...f.map];
    let calls = 0;
    await assert.rejects(() =>
      executeVerifiedReferenceSuccessor({
        storage: f.storage,
        scope,
        original: f.original,
        codec: f.codec,
        signal: f.controller.signal,
        task: async () => {
          calls++;
        },
      }),
    );
    assert.equal(calls, 0);
    assert.deepEqual([...f.map], before);
    store.dispose();
  }
});
