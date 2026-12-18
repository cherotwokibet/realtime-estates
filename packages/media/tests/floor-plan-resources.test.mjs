import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, rename, writeFile, link } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  createFloorPlanResources,
  captureFloorPlanResourceIdentity,
  reopenFloorPlanResources,
} from '../dist/floor-plan-resources.js';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'realtor-floor-resources556-'));
  const opened = [];
  t.after(async () => {
    for (const item of opened.reverse()) await item.close();
    await rm(root, { recursive: true });
  });
  const first = await createFloorPlanResources(root);
  opened.push(first);
  return {
    root,
    first,
    async reopen(identity = first.identity) {
      const item = await reopenFloorPlanResources(identity);
      opened.push(item);
      return item;
    },
  };
}
const copy = (value) => JSON.parse(JSON.stringify(value));
async function tree(root) {
  const found = {};
  async function visit(dir) {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, e.name);
      if (e.isDirectory()) {
        found[path.relative(root, file)] = 'directory';
        await visit(file);
      } else
        found[path.relative(root, file)] = createHash('sha256')
          .update(await readFile(file))
          .digest('hex');
    }
  }
  await visit(root);
  return found;
}
test('fresh floor-plan bundle captures five separate stores, journal and worker identities', async (t) => {
  const f = await fixture(t),
    r = f.first;
  assert.equal(r.stores.length, 5);
  assert.equal(new Set(r.stores.map((s) => s.storeId)).size, 5);
  assert.equal(r.journal.journalId, r.identity.stores.journal.storeId);
  assert.equal(r.worker.journalId, r.journal.journalId);
  assert.equal(r.identity.attemptParent, path.join(f.root, 'attempts'));
  assert.ok(Object.isFrozen(r.identity) && Object.isFrozen(r.identity.stores.input));
  const captured = captureFloorPlanResourceIdentity(copy(r.identity));
  assert.deepEqual(captured, r.identity);
  assert.notEqual(captured, r.identity);
});
test('actual new process reads original committed bytes and keeps an uncertain native slot blocked without any filesystem writes', async (t) => {
  const f = await fixture(t),
    r = f.first;
  const ref = {
    jobId: randomUUID(),
    objectId: randomUUID(),
    generationId: randomUUID(),
    kind: 'output',
  };
  const bytes = Buffer.from('original synthetic floor output bytes');
  const receipt = await r.outputStore.install(ref, bytes);
  const binding = { jobId: ref.jobId, claimId: randomUUID(), attempt: 1, leaseNonce: randomUUID() };
  const reservation = await r.worker.reserve({ jobId: binding.jobId, claimId: binding.claimId });
  const attempt = await r.journal.reserve(binding);
  await r.worker.arm(reservation.permit, attempt);
  assert.equal((await r.worker.inspect()).state, 'blocked');
  await r.close();
  const before = await tree(f.root);
  const moduleUrl = new URL('../dist/floor-plan-resources.js', import.meta.url).href;
  const child = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import { readFileSync } from 'node:fs';
    import { reopenFloorPlanResources } from ${JSON.stringify(moduleUrl)};
    const v=JSON.parse(readFileSync(0,'utf8')), r=await reopenFloorPlanResources(v.identity);
    try { const x=await r.outputStore.read(v.ref); console.log(JSON.stringify({receipt:x.receipt,bytes:x.data.toString('base64'),slot:await r.worker.inspect(),attempt:await r.journal.inspect(v.binding)})); }
    finally {await r.close();}
  `,
    ],
    {
      input: JSON.stringify({ identity: r.identity, ref, binding }),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000,
    },
  );
  assert.equal(child.status, 0, child.stderr);
  const result = JSON.parse(child.stdout);
  assert.deepEqual(result.receipt, receipt);
  assert.equal(result.bytes, bytes.toString('base64'));
  assert.equal(result.slot.state, 'blocked');
  assert.deepEqual(result.slot.owner, reservation.owner);
  assert.equal(result.attempt.state, 'blocked');
  assert.deepEqual(result.attempt.intent, attempt.intent);
  assert.deepEqual(await tree(f.root), before);
  const next = await f.reopen();
  await assert.rejects(next.worker.reserve({ jobId: randomUUID(), claimId: randomUUID() }));
  await assert.rejects(
    next.worker.releaseBeforeLaunch(reservation.permit),
    (e) => e.code === 'INVALID_PERMIT',
  );
  assert.equal((await next.worker.inspect()).state, 'blocked');
  assert.throws(
    () => next.journal.consumeLaunchTicket(attempt.ticket),
    (e) => e.code === 'INVALID_TICKET',
  );
});
test('capture rejects accessors, proxies, extra fields, duplicate IDs and escaped resource paths before opening anything', async (t) => {
  const f = await fixture(t),
    original = f.first.identity,
    before = await tree(f.root);
  let getterCalls = 0;
  const accessor = { ...original };
  Object.defineProperty(accessor, 'stores', {
    enumerable: true,
    get() {
      getterCalls++;
      throw Error('getter');
    },
  });
  for (const bad of [accessor, new Proxy(original, {}), { ...original, extra: true }])
    assert.throws(() => captureFloorPlanResourceIdentity(bad));
  assert.equal(getterCalls, 0);
  for (const mutate of [
    (x) => (x.stores.output = x.stores.input),
    (x) => (x.stores.output.rootDirectory = path.join(f.root, '..', 'foreign')),
    (x) => (x.worker.workerId = randomUUID()),
    (x) => (x.attemptParent = f.root),
  ]) {
    const bad = copy(original);
    mutate(bad);
    await assert.rejects(reopenFloorPlanResources(bad));
  }
  assert.deepEqual(await tree(f.root), before);
});
test('wrong store and worker identities refuse without replacing existing markers or directories', async (t) => {
  const f = await fixture(t);
  await f.first.close();
  const before = await tree(f.root);
  const bad = copy(f.first.identity);
  bad.stores.metadata.storeId = randomUUID();
  await assert.rejects(reopenFloorPlanResources(bad));
  const workerMarker = path.join(f.first.identity.worker.rootDirectory, 'worker.json');
  const raw = await readFile(workerMarker);
  const record = JSON.parse(raw);
  record.journalId = randomUUID();
  await writeFile(workerMarker, JSON.stringify(record));
  const changed = await tree(f.root);
  await assert.rejects(reopenFloorPlanResources(f.first.identity));
  assert.deepEqual(await tree(f.root), changed);
  await writeFile(workerMarker, raw);
  assert.deepEqual(await tree(f.root), before);
});
test('missing original stores or attempt directory never create replacement state', async (t) => {
  const f = await fixture(t);
  await f.first.close();
  for (const original of [
    f.first.identity.stores.request.rootDirectory,
    f.first.identity.attemptParent,
  ]) {
    const saved = original + '-retained';
    await rename(original, saved);
    const before = await tree(f.root);
    await assert.rejects(reopenFloorPlanResources(f.first.identity));
    assert.deepEqual(await tree(f.root), before);
    await rename(saved, original);
  }
});
test('a foreign valid bundle cannot be substituted across parent or journal bindings', async (t) => {
  const a = await fixture(t),
    b = await fixture(t);
  await a.first.close();
  await b.first.close();
  const beforeA = await tree(a.root),
    beforeB = await tree(b.root);
  const bad = copy(a.first.identity);
  bad.stores.input = copy(b.first.identity.stores.input);
  await assert.rejects(reopenFloorPlanResources(bad));
  const swapped = copy(a.first.identity);
  [swapped.stores.input, swapped.stores.journal] = [swapped.stores.journal, swapped.stores.input];
  await assert.rejects(reopenFloorPlanResources(swapped));
  assert.deepEqual(await tree(a.root), beforeA);
  assert.deepEqual(await tree(b.root), beforeB);
});
test('hardlinked durable marker is refused while retained resources remain intact', async (t) => {
  const f = await fixture(t);
  await f.first.close();
  const marker = path.join(f.first.identity.stores.input.rootDirectory, 'store.json');
  const alias = path.join(f.root, 'marker-alias');
  await link(marker, alias);
  const before = await tree(f.root);
  await assert.rejects(reopenFloorPlanResources(f.first.identity));
  assert.deepEqual(await tree(f.root), before);
});
test('production configuration rejects fresh and restored resources without writes', async (t) => {
  const f = await fixture(t),
    before = await tree(f.root),
    original = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    await assert.rejects(createFloorPlanResources(f.root));
    await assert.rejects(reopenFloorPlanResources(f.first.identity));
  } finally {
    if (original === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original;
  }
  assert.deepEqual(await tree(f.root), before);
});

test('resume snapshots the caller expectation before asynchronous filesystem admission', async (t) => {
  const f = await fixture(t);
  await f.first.close();
  const value = copy(f.first.identity),
    pending = f.reopen(value);
  value.stores.output.storeId = randomUUID();
  value.worker.workerId = randomUUID();
  value.rootDirectory = path.dirname(f.root);
  const r = await pending;
  assert.deepEqual(r.identity, f.first.identity);
  assert.equal((await r.worker.inspect()).state, 'idle');
});
