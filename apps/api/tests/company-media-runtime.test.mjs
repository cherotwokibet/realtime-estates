import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, readFile, readdir, mkdir, rename, symlink } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openCompanyMediaRuntime } from '../dist/company-media-runtime.js';
import { openCompanyNamespaceRoot } from '../dist/company-namespace.js';
import { createFirebaseCompanyOwnerClaim } from '../dist/company-owner-firebase-bootstrap.js';
import {
  firebaseOwnerFixture,
  ownedFirebaseSigner,
  projectId,
} from './company-owner-firebase-fixture.mjs';
import { id } from './company-onboarding-fixture.mjs';

async function fixture(n = 91) {
  const f = await firebaseOwnerFixture({ companyNumber: n });
  try {
    const signer = ownedFirebaseSigner(f.request.ownerEmail);
    const receipt = await createFirebaseCompanyOwnerClaim({
      mode: 'synthetic-firebase-company-owner-v1',
      tenantId: f.request.tenantId,
      identity: { projectId },
      identityOptions: signer.identityOptions,
      provisioningDatabase: f.provisioningDatabase,
      companyDatabase: f.companyDatabase,
    })(f.request, f.request.operationId, f.secret, await signer.token('media-owner-' + n));
    const options = {
      mode: 'synthetic-company-media-runtime-v1',
      request: f.request,
      receipt,
      rootDirectory: f.namespaceRootDirectory,
    };
    return { f, options };
  } catch (error) {
    await f.close();
    throw error;
  }
}
const reference = {
  jobId: id(620001),
  objectId: id(620002),
  generationId: id(620003),
  kind: 'quarantine',
};
const bytes = Buffer.from('Owned synthetic media bytes');

test('activated company media uses its pinned namespace and replacement runtimes reopen the same retained store', async () => {
  const x = await fixture();
  let one, two;
  try {
    one = await openCompanyMediaRuntime(x.options);
    assert.equal(one.tenantId, x.f.request.tenantId);
    assert.equal(
      path.dirname(path.dirname(one.store.rootDirectory)),
      path.join(x.f.namespaceRootDirectory, x.f.request.tenantId),
    );
    const original = await one.store.install(reference, bytes);
    const mutableReference = { ...reference, jobId: id(620004) },
      mutableBytes = Buffer.from(bytes);
    const admitted = one.store.install(mutableReference, mutableBytes);
    mutableReference.jobId = id(620005);
    mutableBytes.fill(0);
    const snapshot = await admitted;
    assert.equal(snapshot.jobId, id(620004));
    assert.equal(snapshot.sha256, original.sha256);
    await one.store.close();
    const recovered = await new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [fileURLToPath(new URL('./company-media-runtime-child.mjs', import.meta.url))],
        { stdio: ['pipe', 'pipe', 'pipe'] },
      );
      let output = '',
        errors = '';
      child.stdout.on('data', (chunk) => {
        output += chunk;
      });
      child.stderr.on('data', (chunk) => {
        errors += chunk;
      });
      child.once('error', reject);
      child.once('close', (code) =>
        code === 0 ? resolve(JSON.parse(output)) : reject(Error(errors)),
      );
      child.stdin.end(JSON.stringify({ options: x.options, reference }));
    });
    assert.deepEqual(recovered, { storeId: original.storeId, sha256: original.sha256 });
    two = await openCompanyMediaRuntime(x.options);
    assert.equal(two.store.storeId, original.storeId);
    assert.deepEqual((await two.store.read(reference)).data, bytes);
    assert.deepEqual(await two.store.install(reference, bytes), original);
    await assert.rejects(one.store.read(reference));
    assert.equal(
      (await readdir(path.dirname(two.store.rootDirectory))).filter((n) =>
        n.startsWith('realtor-durable-synthetic-'),
      ).length,
      1,
    );
    const initialNamespace = await openCompanyNamespaceRoot(
      x.f.namespaceRootDirectory,
      x.options.receipt.storageRootId,
    );
    await assert.rejects(initialNamespace.prepare(x.f.request)); // current nonempty directory cannot yield a new empty observation
  } finally {
    await one?.store.close();
    await two?.store.close();
    await x.f.close();
  }
});

test('company media refuses incomplete setup, foreign original and tampered binding without replacing retained bytes', async () => {
  const x = await fixture(92);
  let media;
  try {
    await assert.rejects(openCompanyMediaRuntime({ ...x.options, mode: undefined }));
    await assert.rejects(
      openCompanyMediaRuntime({
        ...x.options,
        receipt: { ...x.options.receipt, ownerClaimedBy: null },
      }),
    );
    await assert.rejects(
      openCompanyMediaRuntime({
        ...x.options,
        receipt: { ...x.options.receipt, storageRootId: id(999999) },
      }),
    );
    media = await openCompanyMediaRuntime(x.options);
    const saved = await media.store.install(reference, bytes);
    const marker = path.join(path.dirname(media.store.rootDirectory), 'binding.json');
    const original = await readFile(marker, 'utf8');
    await writeFile(marker, JSON.stringify({ ...JSON.parse(original), operationId: id(999998) }));
    await assert.rejects(media.store.read(reference));
    await assert.rejects(openCompanyMediaRuntime(x.options));
    await writeFile(marker, original);
    assert.deepEqual((await media.store.read(reference)).receipt, saved);
    assert.deepEqual((await media.store.read(reference)).data, bytes);
  } finally {
    await media?.store.close();
    await x.f.close();
  }
});

test('interrupted media initialization and redirected company directories fail closed and preserve foreign files', async () => {
  const x = await fixture(93);
  try {
    const directory = path.join(x.f.namespaceRootDirectory, x.f.request.tenantId);
    await mkdir(path.join(directory, 'media'));
    await assert.rejects(openCompanyMediaRuntime(x.options));
    assert.deepEqual(await readdir(path.join(directory, 'media')), []);
    const retained = directory + '-retained',
      foreign = path.join(x.f.parent, 'foreign');
    await rename(directory, retained);
    await mkdir(foreign);
    await writeFile(path.join(foreign, 'keep.txt'), 'Owned foreign fixture', { flag: 'wx' });
    await symlink(foreign, directory, process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(openCompanyMediaRuntime(x.options));
    assert.equal(await readFile(path.join(foreign, 'keep.txt'), 'utf8'), 'Owned foreign fixture');
    assert.deepEqual(await readdir(foreign), ['keep.txt']);
  } finally {
    await x.f.close();
  }
});

test('two activated companies retain independent media originals even for the same object references', async () => {
  const a = await fixture(94);
  let b, one, two;
  try {
    b = await fixture(95);
    const attempts = await Promise.allSettled([
      openCompanyMediaRuntime(a.options),
      openCompanyMediaRuntime(a.options),
    ]);
    const opened = attempts.filter((x) => x.status === 'fulfilled').map((x) => x.value);
    assert.ok(opened.length >= 1);
    one = opened[0];
    for (const other of opened.slice(1)) {
      assert.equal(other.store.storeId, one.store.storeId);
      await other.store.close();
    }
    two = await openCompanyMediaRuntime(b.options);
    const left = await one.store.install(reference, bytes),
      rightBytes = Buffer.from('Other owned company bytes');
    const right = await two.store.install(reference, rightBytes);
    assert.notEqual(left.storeId, right.storeId);
    assert.deepEqual((await one.store.read(reference)).data, bytes);
    assert.deepEqual((await two.store.read(reference)).data, rightBytes);
    await assert.rejects(
      openCompanyMediaRuntime({ ...a.options, rootDirectory: b.f.namespaceRootDirectory }),
    );
  } finally {
    await one?.store.close();
    await two?.store.close();
    await a.f.close();
    await b?.f.close();
  }
});
