import test from 'node:test';
import assert from 'node:assert/strict';
import { command, catalogue, id } from '../test-helpers/reference-moderation-fixture.mjs';
import { staffListingFixture } from '../../../packages/domain/test-helpers/staff-listing-fixtures.mjs';
import {
  buildReferenceTransitionRecoveryOriginal as capture,
  referenceTransitionRecoveryOriginal as validate,
} from '../dist/tests/lib/reference-transition-sealed-original.js';
import { migrateLegacyReferenceTransitionOriginal as migrate } from '../dist/tests/lib/reference-transition-sealed-migration.js';
import { executeVerifiedReferenceTransition as execute } from '../dist/tests/lib/reference-transition-sealed-execute.js';
import { referenceModerationSession } from '../dist/tests/lib/reference-moderation-workspace.js';
import { createPrivateRecoveryCipher } from '../dist/tests/lib/private-recovery-cipher.js';
import { createSealedRecoveryStore } from '../dist/tests/lib/private-recovery-store.js';
import { recoveryLimits, resolutionKind } from '../dist/tests/lib/private-recovery-contract.js';
import { privateRecoveryRequest } from '../dist/tests/lib/private-recovery-server.js';
import { assertReferenceDraftAuthorClear } from '../dist/tests/lib/reference-author-policy.js';
const scope = { instanceId: id(9), tenantId: id(1), actorId: id(10) },
  kind = 'reference-transition';
const c = (action = 'approve') => ({
  ...command(),
  action,
  review: { ...command().review, state: action === 'submit' ? 'draft' : 'pending' },
  reason: action === 'reject' ? 'PRIVATE synthetic rejection reason' : null,
});
const expected = (original, actor = scope.actorId) => ({
  ...original.command,
  actorId: actor,
  revisionVersion: '4',
  state: { submit: 'pending', withdraw: 'draft', approve: 'approved', reject: 'rejected' }[
    original.command.action
  ],
});
function fixture(action = 'approve') {
  const purpose = ['submit', 'withdraw'].includes(action) ? 'author' : 'review',
    cat = catalogue(),
    original = capture(purpose, c(action), cat),
    map = new Map();
  const storage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
  const cipher = createPrivateRecoveryCipher('0c'.repeat(32)),
    codec = {
      check: async () => {},
      seal: async (o) => cipher.seal(scope, kind, o),
      open: async (e) => cipher.open(scope, kind, e),
    };
  const controller = new AbortController();
  const legacy = referenceModerationSession(
    storage,
    { ...scope, listingId: id(100), revision: 1 },
    purpose,
  );
  legacy.retain(original.command, cat);
  const legacyKey = [...map.keys()][0],
    raw = map.get(legacyKey);
  return {
    purpose,
    cat,
    original,
    map,
    storage,
    cipher,
    codec,
    controller,
    legacy,
    legacyKey,
    raw,
    args: {
      policy: 'owned-synthetic-reference-transition-migration-v1',
      scope,
      listingId: id(100),
      revision: 1,
      purpose,
      catalogue: async (v) => {
        assert.equal(v, '1');
        return cat;
      },
      storage,
      codec,
      signal: controller.signal,
    },
  };
}
test('sealed transitions preserve all four exact purpose/action/revision/reason/photo snapshots and isolate kind/scope', () => {
  for (const action of ['submit', 'withdraw', 'approve', 'reject']) {
    const f = fixture(action),
      sealed = f.cipher.seal(scope, kind, f.original);
    assert.deepEqual(f.cipher.open(scope, kind, sealed), f.original);
    assert.ok(!JSON.stringify(sealed).includes(f.original.command.review.content.privateAddress));
    assert.throws(() => f.cipher.open({ ...scope, actorId: id(11) }, kind, sealed));
    assert.throws(() => f.cipher.open(scope, 'reference-draft', sealed));
    assert.throws(() =>
      capture(f.purpose === 'author' ? 'review' : 'author', f.original.command, f.cat),
    );
    for (const patch of [
      { operationId: id(401) },
      { listingId: id(101) },
      { extra: true },
      { command: { ...f.original.command, revision: 2 } },
    ])
      assert.throws(() => validate({ ...f.original, ...patch }));
    assert.throws(() =>
      validate({
        ...f.original,
        get catalogue() {
          throw Error('Getter invoked');
        },
      }),
    );
  }
  assert.equal(recoveryLimits(kind).plain, 262144);
  assert.throws(() => resolutionKind(kind));
});
test('sealed transitions keep exact ciphertext file bytes and release only the current actor exact receipt', async () => {
  const f = fixture('reject'),
    store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
  await store.retain(f.original);
  const raw = await store.exportRetained(),
    other = new Map(),
    storage = {
      getItem: (k) => other.get(k) ?? null,
      setItem: (k, v) => other.set(k, v),
      removeItem: (k) => other.delete(k),
    },
    fresh = createSealedRecoveryStore(storage, scope, kind, f.codec);
  assert.deepEqual(await fresh.importRetained(raw), f.original);
  assert.equal(await fresh.exportRetained(), raw);
  await assert.rejects(async () =>
    fresh.releaseConfirmed(f.original, expected(f.original, id(11))),
  );
  assert.equal(await fresh.exportRetained(), raw);
  await assert.rejects(async () =>
    fresh.releaseConfirmed(f.original, { ...expected(f.original), reason: 'Different reason' }),
  );
  await fresh.releaseConfirmed(f.original, expected(f.original));
  assert.equal(other.size, 0);
  assert.equal(f.map.get(f.legacyKey), f.raw);
  store.dispose();
  fresh.dispose();
});
test('sealed transition execution requires full authorized decrypted original and cancellation/readback/storage refusal never dispatches', async () => {
  for (const mode of ['ok', 'missing', 'denied', 'changed', 'cancelled']) {
    const f = fixture(),
      store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
    if (mode !== 'missing') await store.retain(f.original);
    if (mode === 'denied')
      f.codec.open = async () => {
        throw Object.assign(Error(), { status: 403 });
      };
    if (mode === 'changed')
      f.codec.open = async () =>
        capture('review', { ...f.original.command, operationId: id(401) }, f.cat);
    if (mode === 'cancelled') f.controller.abort();
    let calls = 0;
    const task = () =>
      execute({
        storage: f.storage,
        scope,
        original: f.original,
        codec: f.codec,
        signal: f.controller.signal,
        task: async (original) => {
          calls++;
          assert.deepEqual(original, f.original);
          return 'done';
        },
      });
    if (mode === 'ok') assert.equal(await task(), 'done');
    else await assert.rejects(task);
    assert.equal(calls, mode === 'ok' ? 1 : 0);
    assert.equal(f.map.get(f.legacyKey), f.raw);
    store.dispose();
  }
});
test('outstanding transition migration verifies historical encrypted readback before clearing only its known purpose/revision legacy slot', async () => {
  for (const action of ['submit', 'withdraw', 'approve', 'reject']) {
    const f = fixture(action);
    let reads = 0;
    const open = f.codec.open;
    f.codec.open = async (e) => {
      reads++;
      assert.equal(f.map.get(f.legacyKey), f.raw);
      return open(e);
    };
    const result = await migrate(f.args);
    assert.equal(result.purpose, f.purpose);
    assert.equal(reads, 1);
    assert.equal(f.legacy.load(), null);
    f.codec.open = open;
    const s = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
    assert.deepEqual(await s.load(), f.original);
    assert.throws(() =>
      assertReferenceDraftAuthorClear(f.storage, { ...scope, listingId: id(100) }, 1),
    );
    s.dispose();
  }
});
test('migration preserves refused, malformed, changed, cancelled, conflicting and inaccessible originals without plaintext fallback', async () => {
  for (const mode of [
    'refused',
    'malformed',
    'purpose',
    'denied',
    'cancelled',
    'changed',
    'quota',
    'competing',
    'legacy-replaced',
  ]) {
    const f = fixture('submit');
    if (mode === 'refused') f.legacy.recordRefusal(f.original.command);
    if (mode === 'malformed') f.map.set(f.legacyKey, 'MALFORMED-KEEP');
    if (mode === 'purpose') f.args.purpose = 'review';
    if (mode === 'denied')
      f.codec.open = async () => {
        throw Error('denied');
      };
    if (mode === 'cancelled') f.controller.abort();
    if (mode === 'changed')
      f.codec.open = async () =>
        capture('author', { ...f.original.command, operationId: id(401) }, f.cat);
    if (mode === 'quota')
      f.storage.setItem = () => {
        throw Error('quota');
      };
    if (mode === 'competing') {
      const s = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
      await s.retain(capture('author', { ...f.original.command, operationId: id(401) }, f.cat));
      s.dispose();
    }
    if (mode === 'legacy-replaced') {
      const open = f.codec.open;
      f.codec.open = async (e) => {
        const v = await open(e);
        f.map.set(f.legacyKey, 'UNKNOWN-KEEP');
        return v;
      };
    }
    const before = new Map(f.map);
    await assert.rejects(() => migrate(f.args), undefined, mode);
    for (const [k, v] of before)
      assert.equal(
        f.map.get(k),
        mode === 'legacy-replaced' && k === f.legacyKey ? 'UNKNOWN-KEEP' : v,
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
  PRIVATE_RECOVERY_REFERENCE_TRANSITION_MODE: 'synthetic-reference-transition-original-v1',
  STAFF_PREVIEW_REFERENCE: 'synthetic-reference-draft-v1',
  STAFF_PREVIEW_REFERENCE_MODERATION: 'synthetic-reference-transition-v1',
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

const protocol = (patch = {}) => ({
  listingId: id(100),
  revision: 1,
  listingVersion: '9',
  revisionVersion: '8',
  state: 'approved',
  editable: false,
  protocol: 'synthetic-reference-v1',
  ...patch,
});
const call = (action, body, transport, config = env) =>
  privateRecoveryRequest(
    new Request('http://127.0.0.1:49001/api/private-workspace/recovery/' + kind + '/' + action, {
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
    transport,
  );
function authority(f, change = () => {}) {
  const paths = [];
  let leases = 0;
  const transport = async (url, init) => {
    const path = new URL(url).pathname;
    paths.push(path);
    assert.equal(init.method ?? 'GET', 'GET');
    if (path.endsWith('session-lease')) leases++;
    const override = change(path, leases);
    if (override) return override;
    if (path.endsWith('session-lease')) return Response.json(lease());
    if (path.endsWith('reference-session'))
      return Response.json({
        policy: 'synthetic-reference-session-v1',
        tenantId: scope.tenantId,
        actorId: scope.actorId,
      });
    if (path.endsWith('/reference-catalogues/1')) return Response.json(f.cat);
    if (path === '/v2/staff/listings/' + id(100)) return Response.json(staffListingFixture(100));
    if (path.endsWith('/revision-protocol/1')) return Response.json(protocol());
    throw Error('Unexpected ' + path);
  };
  return { paths, transport };
}
test('transition BFF is default-off, reads selected historical catalogue/current resource/protocol and allows terminal original recovery', async () => {
  const f = fixture(),
    a = authority(f);
  for (const flag of [
    'PRIVATE_RECOVERY_REFERENCE_TRANSITION_MODE',
    'STAFF_PREVIEW_REFERENCE',
    'STAFF_PREVIEW_REFERENCE_MODERATION',
  ])
    assert.equal(
      (
        await call('seal', { scope, command: f.original }, a.transport, {
          ...env,
          [flag]: undefined,
        })
      ).status,
      503,
    );
  assert.equal(a.paths.length, 0);
  const sealed = await call('seal', { scope, command: f.original }, a.transport);
  assert.equal(sealed.status, 200);
  const opened = await call('open', { scope, envelope: await sealed.json() }, a.transport);
  assert.equal(opened.status, 200);
  assert.deepEqual(await opened.json(), f.original);
  assert.ok(a.paths.every((x) => !x.includes('/current') && !x.includes('/reviews/')));
  assert.equal(a.paths.filter((x) => x.endsWith('session-lease')).length, 6);
  assert.equal((await call('resolve', { scope, command: f.original }, a.transport)).status, 404);
});
test('review requires current admin, author permits stable assigned agent, neither permits mid-check role loss or malformed denial bodies', async () => {
  for (const action of ['submit', 'approve']) {
    const f = fixture(action),
      envelope = f.cipher.seal(scope, kind, f.original);
    const a = authority(f, (path) =>
      path.endsWith('session-lease') ? Response.json(lease({ role: 'agent' })) : undefined,
    );
    assert.equal(
      (await call('open', { scope, envelope }, a.transport)).status,
      action === 'submit' ? 200 : 403,
    );
    for (const mode of [
      'final-role',
      'final-actor',
      'catalogue',
      'listing',
      'protocol',
      'raw-denial',
    ]) {
      const b = authority(f, (path, n) => {
        if (path.endsWith('session-lease') && n === 3 && mode === 'final-role')
          return Response.json(lease({ role: 'agent' }));
        if (path.endsWith('session-lease') && n === 3 && mode === 'final-actor')
          return Response.json(lease({ actorId: id(11) }));
        if (path.endsWith('/reference-catalogues/1') && mode === 'catalogue') {
          const cat = structuredClone(f.cat);
          cat.locations[0].label = 'Changed';
          return Response.json(cat);
        }
        if (path.includes('/v2/staff/listings/') && mode === 'listing')
          return Response.json({}, { status: 404 });
        if (path.includes('/revision-protocol/') && mode === 'protocol')
          return Response.json(protocol({ protocol: 'ordinary-v2' }));
        if (path.includes('/revision-protocol/') && mode === 'raw-denial')
          return new Response('malformed-private-body', { status: 403 });
      });
      const r = await call('open', { scope, envelope }, b.transport);
      assert.notEqual(r.status, 200, mode);
      assert.ok(!(await r.text()).includes(f.original.command.review.content.privateAddress));
    }
  }
});

test('transition wire rejects duplicate keys, rounded revision/photo numbers, oversized body and surplus catalogue rows before any business write', async () => {
  const f = fixture(),
    a = authority(f),
    body = JSON.stringify({ scope, command: f.original });
  for (const raw of [
    body.replace('"scope":', '"scope":{},"scope":'),
    body.replace('"revision":1', '"revision":1.00000000000000001'),
    body.replace('"position":0', '"position":0.00000000000000001'),
    body.replace('"publishedRevision":1', '"publishedRevision":1.00000000000000001'),
    body + ' '.repeat(360001),
  ]) {
    const r = await privateRecoveryRequest(
      new Request('http://127.0.0.1:49001/api/private-workspace/recovery/' + kind + '/seal', {
        method: 'POST',
        headers: {
          host: '127.0.0.1:49001',
          origin: 'http://127.0.0.1:49001',
          'x-preview-instance': scope.instanceId,
          'content-type': 'application/json',
        },
        body: raw,
      }),
      kind,
      'seal',
      env,
      a.transport,
    );
    assert.notEqual(r.status, 200);
    assert.ok(!(await r.text()).includes(f.original.command.review.content.privateAddress));
  }
  const unselected = {
    ...f.original,
    catalogue: {
      ...f.cat,
      locations: [
        ...f.cat.locations,
        { id: id(201), kind: 'county', parentId: null, label: 'Unselected' },
      ],
    },
  };
  assert.throws(() => validate(unselected));
});

test('explicit legacy refused recheck migration preserves intent without creating refusal proof or release authority', async () => {
  const f = fixture('withdraw');
  f.legacy.recordRefusal(f.original.command);
  await assert.rejects(() => migrate(f.args));
  const result = await migrate({
    ...f.args,
    policy: 'owned-synthetic-reference-transition-recheck-migration-v1',
  });
  assert.equal(result.operationId, f.original.operationId);
  assert.equal(f.legacy.load(), null);
  const store = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
  try {
    assert.deepEqual(await store.load(), f.original);
    const exported = await store.exportRetained();
    assert.ok(!exported.includes('refusal-proof'));
    assert.ok(f.map.size > 0);
  } finally {
    store.dispose();
  }
});
