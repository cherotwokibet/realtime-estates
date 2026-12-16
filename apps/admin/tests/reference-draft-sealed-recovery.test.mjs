import test from 'node:test';
import assert from 'node:assert/strict';
import {
  command as creationCommand,
  catalogue,
  id,
} from '../../../packages/api-client/tests/fixtures/reference-creation.mjs';
import {
  syntheticReferenceCreationDraftCommand,
  snapshotListingReferenceAttributes,
} from '@realtor/domain';
const command = (listing = 100, operation = 1000, cat = catalogue(), large = false) =>
  syntheticReferenceCreationDraftCommand(creationCommand(listing, operation, cat, large));
const receipt = (c = command(), cat = catalogue(), actor = id(10)) => ({
  ...c,
  actorId: actor,
  revisionVersion: String(BigInt(c.expectedVersion) + 1n),
  attributes: snapshotListingReferenceAttributes(c.selection, cat, c.content.propertyType),
});
import { staffListingFixture } from '../../../packages/domain/test-helpers/staff-listing-fixtures.mjs';
import {
  buildReferenceDraftRecoveryOriginal as capture,
  referenceDraftRecoveryOriginal as validate,
} from '../dist/tests/lib/reference-draft-sealed-original.js';
import { referenceDraftSession } from '../dist/tests/lib/reference-draft-workspace.js';
import { migrateLegacyReferenceDraftOriginal as migrate } from '../dist/tests/lib/reference-draft-sealed-migration.js';
import { createPrivateRecoveryCipher } from '../dist/tests/lib/private-recovery-cipher.js';
import { createSealedRecoveryStore } from '../dist/tests/lib/private-recovery-store.js';
import {
  recoveryLimits,
  recoveryCommand,
  resolutionKind,
} from '../dist/tests/lib/private-recovery-contract.js';
import { privateRecoveryRequest } from '../dist/tests/lib/private-recovery-server.js';
import { executeVerifiedReferenceDraft } from '../dist/tests/lib/reference-draft-sealed-execute.js';
import {
  assertReferenceAuthorDraftClear,
  assertReferenceDraftAuthorClear,
} from '../dist/tests/lib/reference-author-policy.js';
import { readRecoveryFile } from '../dist/tests/lib/private-recovery-file.js';
const scope = { instanceId: id(90), tenantId: id(1), actorId: id(10) },
  kind = 'reference-draft';

test('reference sealed draft: ciphertext and malformed retained slots block competing author writes without exposing or deleting facts', async () => {
  const f = fixture(),
    store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
  await store.retain(f.original);
  f.legacy.clear(f.c);
  const target = { ...scope, listingId: id(100) },
    other = { ...scope, listingId: id(101) };
  for (const subject of [target, other]) {
    assert.throws(() => assertReferenceAuthorDraftClear(f.storage, subject));
    assert.throws(() => assertReferenceDraftAuthorClear(f.storage, subject, 1));
  }
  assert.doesNotThrow(() =>
    assertReferenceAuthorDraftClear(f.storage, { ...target, actorId: id(11) }),
  );
  const key = [...f.map.keys()][0];
  f.map.set(key, 'MALFORMED-PRESERVE');
  assert.throws(() => assertReferenceAuthorDraftClear(f.storage, target));
  assert.equal(f.map.get(key), 'MALFORMED-PRESERVE');
  f.map.delete(key);
  const transition = [
    'realtor.sealed-recovery.v1',
    'reference-transition',
    scope.instanceId,
    scope.tenantId,
    scope.actorId,
  ].join(':');
  f.map.set(transition, 'UNSUPPORTED-PRESERVE');
  assert.throws(() => assertReferenceAuthorDraftClear(f.storage, target));
  assert.throws(() => assertReferenceDraftAuthorClear(f.storage, target, 1));
  assert.equal(f.map.get(transition), 'UNSUPPORTED-PRESERVE');
  store.dispose();
});

test('reference sealed draft: encrypted file import keeps exact bytes and current selected historical facts', async () => {
  const f = fixture(true),
    store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
  await store.retain(f.original);
  const raw = await store.exportRetained();
  assert.ok(!raw.includes(f.c.content.privateAddress));
  const map = new Map(),
    storage = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    };
  const reopened = createSealedRecoveryStore(storage, scope, kind, f.codec);
  const text = await readRecoveryFile(
    { size: Buffer.byteLength(raw), text: async () => raw },
    new AbortController().signal,
    kind,
  );
  assert.deepEqual(await reopened.importRetained(text), f.original);
  assert.equal(await reopened.exportRetained(), raw);
  assert.deepEqual(await reopened.load(), f.original);
  store.dispose();
  reopened.dispose();
});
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
  const legacy = referenceDraftSession(storage, { ...scope, listingId: c.listingId });
  legacy.retain(c, cat);
  const legacyKey = [...map.keys()][0],
    raw = map.get(legacyKey),
    controller = new AbortController();
  const args = {
    policy: 'owned-synthetic-reference-draft-migration-v1',
    scope,
    listingId: c.listingId,
    catalogue: async (version) => {
      assert.equal(version, cat.version);
      return cat;
    },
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
test('reference sealed draft: full Unicode command, revision/version and selected historical catalogue survive ciphertext, scope and kind isolation', async () => {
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
test('reference sealed draft: malformed, noncanonical, mismatched and accessor originals cannot be silently normalized', () => {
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
test('reference sealed draft: only exact historical draft receipt and actor release retained ciphertext', async () => {
  const f = fixture(),
    store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
  await store.retain(f.original);
  const key = [...f.map.keys()].find((x) => x.startsWith('realtor.sealed-')),
    raw = f.map.get(key);
  const exact = receipt(f.original.command, f.original.catalogue, scope.actorId);
  for (const changed of [
    { ...exact, actorId: id(11) },
    { ...exact, revision: 2 },
    { ...exact, revisionVersion: '99' },
    { ...exact, listingId: id(101) },
    { ...exact, selection: { ...exact.selection, catalogueVersion: '2' } },
    { policy: 'synthetic-reference-creation-v1', referenceDraft: exact },
  ]) {
    await assert.rejects(async () => store.releaseConfirmed(f.original, changed));
    assert.equal(f.map.get(key), raw);
  }
  await store.releaseConfirmed(f.original, exact);
  assert.equal(f.map.has(key), false);
  assert.equal(f.map.get(f.legacyKey), f.raw);
  store.dispose();
});

test('reference sealed draft: explicit migration reads full historical ciphertext back before clearing only the known legacy record', async () => {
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
test('reference sealed draft: denial, cancellation, quota, altered readback, replaced legacy and conflicting ciphertext preserve originals', async () => {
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
  PRIVATE_RECOVERY_REFERENCE_DRAFT_MODE: 'synthetic-reference-draft-original-v1',
  STAFF_PREVIEW_REFERENCE: 'synthetic-reference-draft-v1',
  STAFF_PREVIEW_REFERENCE_MODERATION: 'synthetic-reference-transition-v1',
  STAFF_PREVIEW_REFERENCE_SUCCESSOR: 'synthetic-reference-draft-v1',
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
test('reference sealed draft: BFF is default-off and rechecks selected immutable catalogue, listing and current authority using reads only', async () => {
  const f = fixture(),
    a = authority(f);
  for (const field of ['PRIVATE_RECOVERY_REFERENCE_DRAFT_MODE', 'STAFF_PREVIEW_REFERENCE'])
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
test('reference sealed draft: BFF refuses foreign reference session, changed historical labels/version, resource loss and final role loss', async () => {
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
test('reference sealed draft: agent author has current scoped reads while mid-check role changes fail closed', async () => {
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
test('reference sealed draft: an operation starts only after full current-authorized decrypted readback', async () => {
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
  const value = await executeVerifiedReferenceDraft({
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
test('reference sealed draft: missing, substituted, denied or cancelled readback dispatches no operation and preserves remaining records', async () => {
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
      executeVerifiedReferenceDraft({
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

import { assertVideoOtherOriginalsClear } from '../dist/tests/lib/listing-video-session.js';
import { assertFloorPlanOtherOriginalsClear } from '../dist/tests/lib/floor-plan-session.js';
import { assertReferenceDraftDependenciesClear } from '../dist/tests/lib/reference-author-policy.js';
import { createReferenceDraftClient } from '../dist/tests/lib/reference-draft-client.js';
test('sealed reference slots block new video and floor-plan writes; own draft ciphertext permits exact draft dependencies but transition ciphertext never does', () => {
  const store = memory543(),
    scope = {
      instanceId: id(9),
      tenantId: id(1),
      actorId: id(10),
      listingId: id(100),
      revision: 1,
    };
  for (const kind of ['reference-draft', 'reference-transition']) {
    const key = [
      'realtor.sealed-recovery.v1',
      kind,
      scope.instanceId,
      scope.tenantId,
      scope.actorId,
    ].join(':');
    store.setItem(key, 'malformed-but-preserved');
    assert.throws(() => assertVideoOtherOriginalsClear(store, scope));
    assert.throws(() => assertFloorPlanOtherOriginalsClear(store, scope));
    const { revision, ...draft } = scope;
    if (kind === 'reference-draft')
      assert.doesNotThrow(() => assertReferenceDraftDependenciesClear(store, draft, revision));
    else assert.throws(() => assertReferenceDraftDependenciesClear(store, draft, revision));
    assert.equal(store.getItem(key), 'malformed-but-preserved');
    store.removeItem(key);
  }
});
test('draft raw 401/403 denial clears mounted private access before malformed error parsing, preserving encrypted originals and cancelling write outcome', async () => {
  for (const status of [401, 403]) {
    const store = memory543(),
      scope = { instanceId: id(9), tenantId: id(1), actorId: id(10) },
      c = command(),
      original = capture(c, catalogue());
    const cipher = createPrivateRecoveryCipher('3e'.repeat(32));
    const codec = {
      check: async () => {},
      seal: async (input) => cipher.seal(scope, 'reference-draft', input),
      open: async (input) => cipher.open(scope, 'reference-draft', input),
    };
    const sealed = createSealedRecoveryStore(store, scope, 'reference-draft', codec);
    await sealed.retain(original);
    const retained = [...store.map.entries()];
    const abort = new AbortController();
    let cleared = 0;
    const client = createReferenceDraftClient(
      { ...scope, listingId: c.listingId },
      async () => new Response('untrusted error text', { status }),
      () => {
        cleared++;
        abort.abort();
      },
    );
    await assert.rejects(client.create(c, catalogue(), scope.actorId, abort.signal));
    assert.equal(cleared, 1);
    assert.deepEqual([...store.map.entries()], retained);
    sealed.dispose();
  }
});

function memory543() {
  const map = new Map();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
}

test('draft migration resumes a matching existing ciphertext after interrupted legacy cleanup without replacing either original', async () => {
  const f = fixture(),
    sealed = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
  await sealed.retain(f.original);
  const key = [...f.map.keys()].find((k) => k.startsWith('realtor.sealed-recovery.v1:'));
  const encrypted = f.map.get(key);
  await migrate({
    policy: 'owned-synthetic-reference-draft-migration-v1',
    storage: f.storage,
    scope,
    listingId: f.c.listingId,
    catalogue: async () => f.cat,
    codec: f.codec,
    signal: new AbortController().signal,
  });
  assert.equal(f.legacy.load(), null);
  assert.equal(f.map.get(key), encrypted);
  assert.deepEqual(await sealed.load(), f.original);
  sealed.dispose();
});
