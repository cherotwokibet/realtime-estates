import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiClientError } from '@realtor/api-client';
import { createSealedRecoveryStore } from '../dist/tests/lib/private-recovery-store.js';
import { createPrivateRecoveryCipher } from '../dist/tests/lib/private-recovery-cipher.js';
import { buildFloorPlanRecoveryOriginal as capture } from '../dist/tests/lib/floor-plan-sealed-original.js';
import {
  reviewSealedFloorPlan as review,
  restoreSealedFloorPlan as restore,
  importSealedFloorPlan as importOriginal,
} from '../dist/tests/lib/floor-plan-sealed-controller.js';
import { floorPlanSession } from '../dist/tests/lib/floor-plan-session.js';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const actor = { instanceId: id(90), tenantId: id(1), actorId: id(10) },
  scope = { ...actor, listingId: id(100), revision: 1 };
const preparation = () => ({
  policy: 'synthetic-floor-plan-preparation-command-v1',
  listingId: id(100),
  revision: 1,
  expectedVersion: '2',
  requestId: id(5),
});
const attachment = () => ({
  policy: 'synthetic-floor-plan-attachment-command-v1',
  listingId: id(100),
  revision: 1,
  expectedVersion: '2',
  requestId: id(5),
  operationId: id(6),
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
  actorId: actor.actorId,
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
function fixture() {
  const map = new Map(),
    events = [],
    storage = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        events.push({ kind: 'set', key: k, wasPresent: map.has(k) });
        map.set(k, v);
      },
      removeItem: (k) => {
        events.push({ kind: 'remove', key: k });
        map.delete(k);
      },
    },
    cipher = createPrivateRecoveryCipher('0c'.repeat(32));
  const codec = {
    check: async () => {},
    seal: async (c) => cipher.seal(actor, 'floor-plan', c),
    open: async (e) => cipher.open(actor, 'floor-plan', e),
  };
  const calls = [],
    client = {
      prepare: async (c, b) => {
        calls.push(['prepare', Array.from(b)]);
        return prepared(c);
      },
      recoverPreparation: async (c) => {
        calls.push(['get-preparation']);
        return prepared(c);
      },
      attach: async (c) => {
        calls.push(['attach']);
        return attached(c);
      },
      recoverAttachment: async (c) => {
        calls.push(['get-attachment']);
        return attached(c);
      },
    };
  const store = createSealedRecoveryStore(storage, actor, 'floor-plan', codec),
    signal = new AbortController().signal;
  return { map, events, storage, cipher, codec, calls, client, store, signal };
}
test('floor-plan handoff validates both originals and replaces ciphertext once without an empty slot or business write', async () => {
  const f = fixture(),
    before = capture(preparation()),
    next = capture(attachment());
  await f.store.retain(before);
  const old = [...f.map.values()][0];
  f.events.length = 0;
  assert.deepEqual(await f.store.handoffFloorPlan(before, prepared(preparation()), next), next);
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].kind, 'set');
  assert.equal(f.events[0].wasPresent, true);
  assert.notEqual([...f.map.values()][0], old);
  assert.deepEqual(await f.store.load(), next);
  assert.equal(f.calls.length, 0);
});
test('floor-plan handoff keeps exact old ciphertext on forged receipt, changed target, authority/storage failure and cancellation', async () => {
  for (const mode of [
    'receipt',
    'request',
    'version',
    'revision',
    'operation',
    'seal',
    'open',
    'write',
    'cancel',
    'replace',
  ]) {
    const f = fixture(),
      before = capture(preparation());
    await f.store.retain(before);
    const key = [...f.map.keys()][0],
      old = f.map.get(key),
      controller = new AbortController();
    let c = attachment(),
      receipt = prepared(preparation());
    if (mode === 'receipt') receipt = { ...receipt, requestId: id(8) };
    if (mode === 'request') c = { ...c, requestId: null };
    if (mode === 'version') c = { ...c, expectedVersion: '3' };
    if (mode === 'revision') c = { ...c, revision: 2 };
    if (mode === 'operation') c = { ...c, operationId: id(5) };
    if (mode === 'seal')
      f.codec.seal = async () => {
        throw Error('Offline');
      };
    if (mode === 'open')
      f.codec.open = async () => {
        throw new ApiClientError('HTTP', 'Denied', { status: 403 });
      };
    if (mode === 'write')
      f.storage.setItem = () => {
        throw Error('Quota');
      };
    if (mode === 'cancel')
      f.codec.seal = async (c) => {
        controller.abort();
        return f.cipher.seal(actor, 'floor-plan', c);
      };
    if (mode === 'replace')
      f.codec.seal = async (c) => {
        f.map.set(key, old + ' ');
        return f.cipher.seal(actor, 'floor-plan', c);
      };
    await assert.rejects(
      async () => f.store.handoffFloorPlan(before, receipt, capture(c), controller.signal),
      mode,
    );
    assert.equal(f.map.get(key), old + (mode === 'replace' ? ' ' : ''), mode);
    assert.equal(f.events.filter((x) => x.kind === 'remove').length, 0);
  }
});
test('floor-plan controller snapshots reviewed bytes before asynchronous sealing, confirms only once and retains ciphertext through attachment', async () => {
  const f = fixture(),
    a = review(f.storage, scope, f.codec, f.client, preparation()),
    bytes = new Uint8Array([1, 2, 3]);
  assert.equal(f.map.size, 0);
  let release;
  const hold = new Promise((r) => (release = r));
  const seal = f.codec.seal;
  f.codec.seal = async (c) => {
    await hold;
    return seal(c);
  };
  const sending = a.send(bytes);
  bytes.fill(9);
  release();
  await sending;
  assert.deepEqual(f.calls, [['prepare', [1, 2, 3]]]);
  assert.equal(a.status, 'resolved');
  assert.ok(![...f.map.values()][0].includes('expectedVersion'));
  await assert.rejects(a.send(bytes));
  const next = await a.handoff(attachment());
  assert.equal(next.status, 'prepared');
  assert.equal(next.canClear, false);
  await assert.rejects(next.clear());
  await next.send();
  assert.equal(next.status, 'resolved');
  await next.clear();
  assert.equal(f.map.size, 0);
  assert.deepEqual(
    f.calls.map((x) => x[0]),
    ['prepare', 'attach'],
  );
});
test('floor-plan controller reload and encrypted file transfer are check-only after either lost reply, without upload or attach replay', async () => {
  for (const phase of ['preparation', 'attachment']) {
    const f = fixture(),
      c = phase === 'preparation' ? preparation() : attachment(),
      a = review(f.storage, scope, f.codec, f.client, c);
    let writes = 0;
    if (phase === 'preparation')
      f.client.prepare = async () => {
        writes++;
        throw Error('Lost reply');
      };
    else
      f.client.attach = async () => {
        writes++;
        throw Error('Lost reply');
      };
    await assert.rejects(a.send(new Uint8Array([1])));
    assert.equal(a.status, 'uncertain');
    const raw = await a.exportRetained();
    a.dispose();
    const restored = await restore(f.storage, scope, f.codec, f.client, f.signal);
    await assert.rejects(restored.send(new Uint8Array([1])));
    await restored.recover();
    assert.equal(restored.status, 'resolved');
    assert.equal(writes, 1);
    restored.dispose();
    const g = fixture();
    await g.store.importRetained(raw);
    const imported = await restore(g.storage, scope, g.codec, g.client, g.signal);
    assert.equal(imported.status, 'uncertain');
    await assert.rejects(imported.send(new Uint8Array([1])));
    await imported.recover();
    assert.deepEqual(
      g.calls.map((x) => x[0]),
      [phase === 'preparation' ? 'get-preparation' : 'get-attachment'],
    );
  }
});
test('floor-plan controller restores legacy resolved/refused/uncertain originals through migration, then checks without business mutation', async () => {
  for (const outcome of ['resolved', 'refused', 'uncertain']) {
    const f = fixture(),
      legacy = floorPlanSession(f.storage, scope),
      c = preparation();
    legacy.retain(c);
    if (outcome !== 'uncertain')
      legacy.outcome(legacy.load(), outcome, outcome === 'resolved' ? prepared(c) : null);
    const a = await restore(f.storage, scope, f.codec, f.client, f.signal);
    assert.equal(a.status, 'uncertain');
    await a.recover();
    assert.equal(a.receipt.requestId, c.requestId);
    assert.deepEqual(f.calls, [['get-preparation']]);
    assert.equal(f.map.size, 1);
  }
});
test('floor-plan controller refuses late results on current denial/disposal, retains ciphertext and never confirms an altered receipt', async () => {
  for (const mode of ['denial', 'dispose', 'receipt']) {
    const f = fixture();
    let cleared = 0;
    const a = review(f.storage, scope, f.codec, f.client, preparation(), () => cleared++);
    f.client.prepare = async (c) => {
      if (mode === 'denial')
        f.codec.open = async () => {
          throw new ApiClientError('HTTP', 'Denied', { status: 403 });
        };
      if (mode === 'dispose') a.dispose();
      return mode === 'receipt' ? { ...prepared(c), requestId: id(8) } : prepared(c);
    };
    await assert.rejects(a.send(new Uint8Array([1])));
    assert.equal(a.receipt, null);
    assert.equal(f.map.size, 1);
    await assert.rejects(a.clear());
    assert.ok(mode !== 'denial' || cleared >= 1);
  }
});
test('floor-plan controller cancellation and competing originals prevent dispatch; ephemeral review cancellation erases no persisted original', async () => {
  const f = fixture(),
    a = review(f.storage, scope, f.codec, f.client, preparation());
  await a.clear();
  assert.equal(f.map.size, 0);
  await assert.rejects(a.send(new Uint8Array([1])));
  const b = review(f.storage, scope, f.codec, f.client, preparation()),
    controller = new AbortController();
  f.codec.seal = async (c) => {
    controller.abort();
    return f.cipher.seal(actor, 'floor-plan', c);
  };
  await assert.rejects(b.send(new Uint8Array([1]), controller.signal));
  assert.equal(f.calls.length, 0);
  const g = fixture(),
    c = review(g.storage, scope, g.codec, g.client, preparation());
  g.storage.setItem(
    [
      'realtor.sealed-recovery.v1',
      'reference-draft',
      actor.instanceId,
      actor.tenantId,
      actor.actorId,
    ].join(':'),
    'MALFORMED',
  );
  await assert.rejects(c.send(new Uint8Array([1])));
  assert.equal(g.calls.length, 0);
});

test('floor-plan controller refuses an identical original inserted during admission instead of replaying it', async () => {
  const f = fixture(),
    a = review(f.storage, scope, f.codec, f.client, preparation());
  f.codec.check = async () => {
    await f.store.retain(capture(preparation()));
  };
  await assert.rejects(a.send(new Uint8Array([1])));
  assert.equal(f.calls.length, 0);
  assert.equal(a.status, 'uncertain');
  assert.deepEqual(await f.store.load(), capture(preparation()));
});

test('floor-plan encrypted import verifies listing, revision, actor and exact bytes before persisting; imported originals never authorize replay', async () => {
  const f = fixture();
  await f.store.retain(capture(preparation()));
  const raw = await f.store.exportRetained();
  for (const mode of ['listing', 'revision', 'actor', 'corrupt']) {
    const g = fixture(),
      target = {
        ...scope,
        ...(mode === 'listing'
          ? { listingId: id(101) }
          : mode === 'revision'
            ? { revision: 2 }
            : mode === 'actor'
              ? { actorId: id(11) }
              : {}),
      };
    await assert.rejects(
      importOriginal(
        g.storage,
        target,
        g.codec,
        g.client,
        mode === 'corrupt' ? raw.slice(0, -4) : raw,
        g.signal,
      ),
    );
    assert.equal(g.map.size, 0);
    assert.equal(g.calls.length, 0);
  }
  const g = fixture(),
    a = await importOriginal(g.storage, scope, g.codec, g.client, raw, g.signal);
  assert.equal([...g.map.values()][0], raw);
  await assert.rejects(a.send(new Uint8Array([1])));
  await a.recover();
  assert.deepEqual(g.calls, [['get-preparation']]);
});

const missingAttachment = () =>
  new ApiClientError('HTTP', 'Original receipt unavailable', { status: 404 });
test('unapplied attachment survives reload and read-only absence, then explicit retry uses the same encrypted command and operation once', async () => {
  const f = fixture(),
    a = review(f.storage, scope, f.codec, f.client, preparation());
  await a.send(new Uint8Array([1]));
  const next = await a.handoff(attachment());
  const raw = await next.exportRetained();
  next.dispose();
  f.client.recoverAttachment = async (c) => {
    f.calls.push(['lookup', c.operationId]);
    throw missingAttachment();
  };
  const resumed = await restore(f.storage, scope, f.codec, f.client, f.signal);
  await assert.rejects(resumed.recover());
  assert.equal([...f.map.values()][0], raw);
  assert.equal(f.calls.filter((x) => x[0] === 'attach').length, 0);
  const receipt = await resumed.retryAttachment();
  assert.equal(receipt.command.operationId, attachment().operationId);
  assert.equal(f.calls.filter((x) => x[0] === 'attach').length, 1);
  assert.equal([...f.map.values()][0], raw);
  assert.deepEqual(await f.store.load(), capture(attachment()));
  await assert.rejects(resumed.retryAttachment());
  assert.equal(f.events.filter((x) => x.kind === 'remove').length, 0);
  await resumed.clear();
  assert.equal(f.map.size, 0);
});

test('ordinary recovery and explicit retry settle already applied receipts read-only while competing originals continue blocking new writes', async () => {
  for (const method of ['recover', 'retryAttachment']) {
    const f = fixture();
    await f.store.retain(capture(attachment()));
    const a = await restore(f.storage, scope, f.codec, f.client, f.signal);
    const other = [
      'realtor.sealed-recovery.v1',
      'reference-draft',
      actor.instanceId,
      actor.tenantId,
      actor.actorId,
    ].join(':');
    f.storage.setItem(other, 'MALFORMED-KEEP');
    await a[method]();
    assert.equal(a.status, 'resolved');
    assert.deepEqual(f.calls, [['get-attachment']]);
    assert.equal(f.storage.getItem(other), 'MALFORMED-KEEP');
    await a.clear();
    assert.equal(f.storage.getItem(other), 'MALFORMED-KEEP');
  }
});

test('attachment retry never dispatches after denied, unavailable or malformed receipt lookup and never treats errors as release proof', async () => {
  for (const mode of ['network', 'server', 'denied', 'malformed', 'wrong-actor', 'wrong-command']) {
    const f = fixture();
    await f.store.retain(capture(attachment()));
    const raw = [...f.map.values()][0],
      a = await restore(f.storage, scope, f.codec, f.client, f.signal);
    f.client.recoverAttachment = async (c) => {
      if (mode === 'network') throw Error('Offline');
      if (mode === 'server' || mode === 'denied')
        throw new ApiClientError('HTTP', 'Unavailable', { status: mode === 'denied' ? 403 : 503 });
      if (mode === 'malformed')
        throw new ApiClientError('INVALID_RESPONSE', 'Invalid', { status: 404 });
      return mode === 'wrong-actor'
        ? { ...attached(c), actorId: id(11) }
        : attached({ ...c, operationId: id(99) });
    };
    await assert.rejects(a.retryAttachment());
    assert.equal(a.receipt, null);
    assert.equal([...f.map.values()][0], raw);
    assert.equal(f.calls.filter((x) => x[0] === 'attach').length, 0);
    await assert.rejects(a.clear());
  }
});

test('attachment absence is followed by fresh authority, exact retained identity, cancellation and competing-write checks; concurrent clicks send once', async () => {
  for (const mode of ['competing', 'replacement', 'cancel', 'authority']) {
    const f = fixture();
    await f.store.retain(capture(attachment()));
    const key = [...f.map.keys()][0],
      a = await restore(f.storage, scope, f.codec, f.client, f.signal),
      controller = new AbortController();
    f.client.recoverAttachment = async () => {
      if (mode === 'competing')
        f.storage.setItem(
          [
            'realtor.sealed-recovery.v1',
            'reference-transition',
            actor.instanceId,
            actor.tenantId,
            actor.actorId,
          ].join(':'),
          'OTHER-KEEP',
        );
      if (mode === 'replacement')
        f.storage.setItem(
          key,
          JSON.stringify(
            f.cipher.seal(actor, 'floor-plan', capture({ ...attachment(), operationId: id(99) })),
          ),
        );
      if (mode === 'cancel') controller.abort();
      if (mode === 'authority')
        f.codec.open = async () => {
          throw new ApiClientError('HTTP', 'Denied', { status: 403 });
        };
      throw missingAttachment();
    };
    await assert.rejects(a.retryAttachment(controller.signal));
    assert.equal(f.calls.filter((x) => x[0] === 'attach').length, 0);
    assert.ok(f.map.has(key));
    assert.equal(f.events.filter((x) => x.kind === 'remove').length, 0);
  }
  const f = fixture();
  await f.store.retain(capture(attachment()));
  const a = await restore(f.storage, scope, f.codec, f.client, f.signal);
  let release;
  const held = new Promise((r) => (release = r));
  f.client.recoverAttachment = async () => {
    await held;
    throw missingAttachment();
  };
  const first = a.retryAttachment();
  await assert.rejects(a.retryAttachment());
  release();
  await first;
  assert.equal(f.calls.filter((x) => x[0] === 'attach').length, 1);
});

test('explicit retry preserves null-request removal while preparation recovery never replays unavailable source bytes', async () => {
  const f = fixture(),
    c = { ...attachment(), requestId: null };
  await f.store.retain(capture(c));
  const a = await restore(f.storage, scope, f.codec, f.client, f.signal);
  f.client.recoverAttachment = async () => {
    throw missingAttachment();
  };
  const receipt = await a.retryAttachment();
  assert.equal(receipt.floorPlan, null);
  assert.deepEqual(receipt.command, c);
  assert.deepEqual(f.calls, [['attach']]);
  const g = fixture();
  await g.store.retain(capture(preparation()));
  const b = await restore(g.storage, scope, g.codec, g.client, g.signal);
  await assert.rejects(b.retryAttachment());
  assert.equal(g.calls.length, 0);
  assert.equal(g.map.size, 1);
});
