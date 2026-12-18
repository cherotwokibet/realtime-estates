import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  readdir,
  rm,
  rename,
  copyFile,
  link,
  unlink,
} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID, randomBytes, createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  createFloorPlanResources,
  reopenFloorPlanResources,
} from '@realtor/media/floor-plan-resources';
import {
  createSyntheticRecoveryCustody,
  loadSyntheticRecoveryCustody,
} from '../../../scripts/private-recovery-custody.mjs';
import {
  sealOwnedFloorPlanResources,
  loadOwnedFloorPlanResources,
} from '../../../scripts/floor-plan-resource-custody.mjs';
const mode = {
  NODE_ENV: 'development',
  PRIVATE_RECOVERY_CUSTODY_MODE: 'synthetic-windows-owner-v1',
};
const clone = (x) => JSON.parse(JSON.stringify(x));
function fakeProtection() {
  const key = randomBytes(32);
  return {
    testPolicy: 'owned-disposable-fixture-v1',
    testProtection: {
      name: 'owned-disposable-test-v1',
      async protect(bytes) {
        const iv = randomBytes(12),
          c = createCipheriv('aes-256-gcm', key, iv),
          b = Buffer.concat([c.update(bytes), c.final()]);
        return Buffer.concat([iv, c.getAuthTag(), b]);
      },
      async open(bytes) {
        const c = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
        c.setAuthTag(bytes.subarray(12, 28));
        return Buffer.concat([c.update(bytes.subarray(28)), c.final()]);
      },
    },
  };
}
async function fixture(t, actual = false) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'realtor-floor-custody557-')),
    nativeRoot = path.join(root, 'native-floor-plan');
  await mkdir(nativeRoot);
  const resources = await createFloorPlanResources(nativeRoot),
    options = actual ? undefined : fakeProtection(),
    custodyFile = path.join(root, 'custody.json');
  t.after(async () => {
    await resources.close();
    await rm(root, { recursive: true });
  });
  const owner = await createSyntheticRecoveryCustody(
    custodyFile,
    'realtime-estates',
    mode,
    options,
  );
  const input = {
    file: path.join(root, 'floor-plan-resources.sealed.json'),
    custodyFile,
    custodyId: owner.custodyId,
    tenantSlug: 'realtime-estates',
    actorId: randomUUID(),
    listingId: randomUUID(),
    revision: 1,
    nativeRoot,
  };
  return {
    root,
    resources,
    options,
    owner,
    input,
    seal: (identity) =>
      sealOwnedFloorPlanResources(input, identity ?? resources.identity, mode, options),
    load: (overrides = {}) =>
      loadOwnedFloorPlanResources({ ...input, ...overrides }, mode, options),
  };
}
async function tree(root) {
  const result = {};
  async function scan(dir) {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name),
        r = path.relative(root, p);
      if (e.isDirectory()) {
        result[r] = 'directory';
        await scan(p);
      } else
        result[r] = createHash('sha256')
          .update(await readFile(p))
          .digest('hex');
    }
  }
  await scan(root);
  return result;
}
test('resource capsule is authenticated by existing protected owner key and exact pinned scope without plaintext key or identity fields', async (t) => {
  const f = await fixture(t);
  await f.resources.close();
  const sealed = await f.seal(),
    value = await f.load(),
    raw = await readFile(f.input.file, 'utf8');
  const owner = await loadSyntheticRecoveryCustody(
    f.input.custodyFile,
    f.input.tenantSlug,
    f.input.custodyId,
    mode,
    f.options,
  );
  for (const secret of [
    owner.storageKey,
    f.input.actorId,
    f.input.listingId,
    f.input.nativeRoot,
    f.resources.identity.stores.input.storeId,
  ])
    assert.ok(!raw.includes(secret));
  assert.ok(!JSON.stringify(value).includes(owner.storageKey));
  assert.equal(value.scope.instanceId, f.owner.instances.staff);
  assert.deepEqual(value.identity, f.resources.identity);
  assert.equal(value.resourceDigest, sealed.resourceDigest);
  assert.ok(Object.isFrozen(value.identity));
});
test('wrong tenant, actor, listing, revision, owner or root cannot authenticate and never changes original files', async (t) => {
  const f = await fixture(t);
  await f.resources.close();
  await f.seal();
  const before = await tree(f.root);
  for (const overrides of [
    { tenantSlug: 'sample-homes' },
    { actorId: randomUUID() },
    { listingId: randomUUID() },
    { revision: 2 },
    { custodyId: randomUUID() },
    { nativeRoot: path.dirname(f.input.nativeRoot) },
  ])
    await assert.rejects(f.load(overrides));
  assert.deepEqual(await tree(f.root), before);
});
test('tampered, extra, duplicate/noncanonical, oversized and hardlinked capsules refuse without repair', async (t) => {
  const f = await fixture(t);
  await f.resources.close();
  await f.seal();
  const raw = await readFile(f.input.file, 'utf8'),
    v = JSON.parse(raw);
  const changed = {
    ...v,
    ciphertext: (v.ciphertext[0] === 'A' ? 'B' : 'A') + v.ciphertext.slice(1),
  };
  for (const text of [
    JSON.stringify(changed) + '\n',
    JSON.stringify({ ...v, extra: 1 }) + '\n',
    raw.replace('{', '{"policy":"duplicate",'),
    JSON.stringify(v, null, 2) + '\n',
    'x'.repeat(32769),
  ]) {
    await writeFile(f.input.file, text);
    const before = await tree(f.root);
    await assert.rejects(f.load());
    assert.deepEqual(await tree(f.root), before);
  }
  await writeFile(f.input.file, raw);
  const alias = path.join(f.root, 'capsule-alias');
  await link(f.input.file, alias);
  const before = await tree(f.root);
  await assert.rejects(f.load());
  assert.deepEqual(await tree(f.root), before);
});
test('exclusive enrollment never replaces an original and concurrent enrollment admits exactly one capsule', async (t) => {
  const f = await fixture(t);
  await f.resources.close();
  const outcomes = await Promise.allSettled([f.seal(), f.seal()]);
  assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1);
  assert.deepEqual((await f.load()).identity, f.resources.identity);
  const before = await tree(f.root);
  await assert.rejects(f.seal());
  assert.deepEqual(await tree(f.root), before);
});
test('copied capsule and a different valid owner bundle cannot substitute for the original protected binding', async (t) => {
  const a = await fixture(t),
    b = await fixture(t);
  await a.resources.close();
  await b.resources.close();
  await a.seal();
  await copyFile(a.input.file, b.input.file);
  const before = await tree(b.root);
  await assert.rejects(b.load());
  assert.deepEqual(await tree(b.root), before);
  const original = await readFile(a.input.custodyFile);
  await copyFile(b.input.custodyFile, a.input.custodyFile);
  const changed = await tree(a.root);
  await assert.rejects(a.load());
  assert.deepEqual(await tree(a.root), changed);
  await writeFile(a.input.custodyFile, original);
});
test('missing original custody, capsule or durable store never seeds or rewrites state', async (t) => {
  const f = await fixture(t);
  await f.resources.close();
  await f.seal();
  for (const original of [
    f.input.custodyFile,
    f.input.file,
    f.resources.identity.stores.output.rootDirectory,
  ]) {
    const retained = original + '-retained';
    await rename(original, retained);
    const before = await tree(f.root);
    await assert.rejects(f.load());
    assert.deepEqual(await tree(f.root), before);
    await rename(retained, original);
  }
});
test('encrypted custody preserves an uncertain journal and worker slot without reconstructing launch authority', async (t) => {
  const f = await fixture(t),
    binding = { jobId: randomUUID(), claimId: randomUUID(), attempt: 1, leaseNonce: randomUUID() },
    worker = await f.resources.worker.reserve({ jobId: binding.jobId, claimId: binding.claimId }),
    attempt = await f.resources.journal.reserve(binding);
  await f.resources.worker.arm(worker.permit, attempt);
  await f.resources.close();
  await f.seal();
  const before = await tree(f.root),
    loaded = await f.load(),
    r = await reopenFloorPlanResources(loaded.identity);
  try {
    assert.equal((await r.worker.inspect()).state, 'blocked');
    assert.deepEqual((await r.journal.inspect(binding)).intent, attempt.intent);
    await assert.rejects(r.worker.reserve({ jobId: randomUUID(), claimId: randomUUID() }));
    assert.throws(() => r.journal.consumeLaunchTicket(attempt.ticket));
  } finally {
    await r.close();
  }
  assert.deepEqual(await tree(f.root), before);
});
test('scope and resource input are captured before awaiting custody; invalid modes and accessors perform no writes', async (t) => {
  const f = await fixture(t);
  await f.resources.close();
  const expected = clone(f.resources.identity),
    input = { ...f.input },
    pending = sealOwnedFloorPlanResources(input, expected, mode, f.options);
  input.actorId = randomUUID();
  expected.stores.output.storeId = randomUUID();
  await pending;
  assert.deepEqual((await f.load()).identity, f.resources.identity);
  let calls = 0;
  const bad = { ...f.input };
  Object.defineProperty(bad, 'actorId', {
    enumerable: true,
    get() {
      calls++;
      throw Error('getter');
    },
  });
  const before = await tree(f.root);
  for (const input of [
    bad,
    new Proxy(f.input, {}),
    { ...f.input, extra: true },
    { ...f.input, file: path.join(f.root, 'wrong.json') },
  ])
    await assert.rejects(loadOwnedFloorPlanResources(input, mode, f.options));
  for (const env of [
    { NODE_ENV: 'production', PRIVATE_RECOVERY_CUSTODY_MODE: mode.PRIVATE_RECOVERY_CUSTODY_MODE },
    { NODE_ENV: 'development' },
    { ...mode, PRIVATE_RECOVERY_STORAGE_KEY: '0'.repeat(64) },
  ])
    await assert.rejects(loadOwnedFloorPlanResources(f.input, env, f.options));
  assert.equal(calls, 0);
  assert.deepEqual(await tree(f.root), before);
});
test(
  'actual fresh Windows process unlocks owner DPAPI custody and original receipt with every retained file unchanged',
  { skip: process.platform !== 'win32', timeout: 60000 },
  async (t) => {
    const f = await fixture(t, true),
      ref = {
        jobId: randomUUID(),
        objectId: randomUUID(),
        generationId: randomUUID(),
        kind: 'output',
      },
      bytes = Buffer.from('synthetic committed original resource bytes');
    const receipt = await f.resources.outputStore.install(ref, bytes);
    await f.resources.close();
    await f.seal();
    const before = await tree(f.root),
      moduleUrl = new URL('../../../scripts/floor-plan-resource-custody.mjs', import.meta.url).href;
    const child = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
    import {readFileSync} from 'node:fs';import {loadOwnedFloorPlanResources} from ${JSON.stringify(moduleUrl)};import {reopenFloorPlanResources} from '@realtor/media/floor-plan-resources';
    const v=JSON.parse(readFileSync(0,'utf8')),loaded=await loadOwnedFloorPlanResources(v.input,v.mode),r=await reopenFloorPlanResources(loaded.identity);
    try {const x=await r.outputStore.read(v.ref);console.log(JSON.stringify({pid:process.pid,receipt:x.receipt,bytes:x.data.toString('base64'),instanceId:loaded.scope.instanceId,slot:await r.worker.inspect()}));}finally{await r.close();}
  `,
      ],
      {
        cwd: path.dirname(fileURLToPath(import.meta.url)),
        input: JSON.stringify({ input: f.input, mode, ref }),
        encoding: 'utf8',
        windowsHide: true,
        timeout: 30000,
      },
    );
    assert.equal(child.status, 0, child.stderr);
    const result = JSON.parse(child.stdout);
    assert.notEqual(result.pid, process.pid);
    assert.deepEqual(result.receipt, receipt);
    assert.equal(result.bytes, bytes.toString('base64'));
    assert.equal(result.instanceId, f.owner.instances.staff);
    assert.equal(result.slot.state, 'idle');
    assert.deepEqual(await tree(f.root), before);
    t.diagnostic(
      JSON.stringify({
        protectedFloorPlanResourceCustody: {
          protection: 'windows-current-user-dpapi-v1',
          actualNewNodeProcess: true,
          originalReceiptSha256: receipt.sha256,
          filesUnchanged: true,
          nativeProcessStarted: false,
          sqlResumeVerified: false,
          fullLauncherRestartVerified: false,
        },
      }),
    );
  },
);

test('the protected pinned instance participates in authentication even when the owner key and custody ID stay the same', async (t) => {
  const f = await fixture(t);
  await f.resources.close();
  await f.seal();
  const original = await readFile(f.input.custodyFile),
    envelope = JSON.parse(original),
    plain = await f.options.testProtection.open(Buffer.from(envelope.protected, 'base64url'));
  const bundle = JSON.parse(plain.toString('utf8'));
  plain.fill(0);
  bundle.instances.staff = randomUUID();
  const encoded = Buffer.from(JSON.stringify(bundle));
  try {
    envelope.protected = (await f.options.testProtection.protect(encoded)).toString('base64url');
  } finally {
    encoded.fill(0);
  }
  await writeFile(f.input.custodyFile, JSON.stringify(envelope) + '\n');
  const before = await tree(f.root);
  await assert.rejects(f.load());
  assert.deepEqual(await tree(f.root), before);
  await writeFile(f.input.custodyFile, original);
  assert.deepEqual((await f.load()).identity, f.resources.identity);
});
