import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, writeFile, rm, symlink, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createCompanyNamespaceRoot, openCompanyNamespaceRoot } from '../dist/company-namespace.js';
import { id } from './company-onboarding-fixture.mjs';
test('owned company namespace is empty, scoped to one original and recoverable through a replacement adapter', async () => {
  const parent = await realpath(
    await mkdtemp(path.join(tmpdir(), 'realtor-onboarding-namespace-test-')),
  );
  try {
    const owned = await createCompanyNamespaceRoot(parent),
      request = { tenantId: id(516001), operationId: id(516002) };
    const receipt = await owned.namespace.prepare(request);
    assert.deepEqual(receipt, { ...request, empty: true, rootId: owned.rootId });
    const replacement = await openCompanyNamespaceRoot(owned.rootDirectory, owned.rootId);
    assert.deepEqual(await replacement.prepare(request), receipt);
    await assert.rejects(replacement.prepare({ ...request, operationId: id(516003) }));
    await writeFile(
      path.join(owned.rootDirectory, request.tenantId, 'unexpected.txt'),
      'Synthetic foreign data',
      { flag: 'wx' },
    );
    await assert.rejects(replacement.prepare(request));
    await assert.rejects(openCompanyNamespaceRoot(owned.rootDirectory, id(516004)));
    await assert.rejects(replacement.prepare({ ...request, tenantId: '../foreign' }));
  } finally {
    const resolved = await realpath(parent);
    assert.equal(path.dirname(resolved), await realpath(tmpdir()));
    assert.ok(path.basename(resolved).startsWith('realtor-onboarding-namespace-test-'));
    await rm(resolved, { recursive: true, force: false });
  }
});
test('namespace refuses another directory or a redirected company path and preserves unrelated files', async () => {
  const parent = await realpath(
    await mkdtemp(path.join(tmpdir(), 'realtor-onboarding-namespace-test-')),
  );
  try {
    const owned = await createCompanyNamespaceRoot(parent),
      foreign = path.join(parent, 'foreign');
    await mkdir(foreign);
    await writeFile(path.join(foreign, 'keep.txt'), 'Synthetic unrelated data', { flag: 'wx' });
    await assert.rejects(openCompanyNamespaceRoot(foreign, owned.rootId));
    await symlink(
      foreign,
      path.join(owned.rootDirectory, id(516005)),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    await assert.rejects(
      owned.namespace.prepare({ tenantId: id(516005), operationId: id(516006) }),
    );
    await assert.rejects(
      owned.namespace.prepare({ tenantId: '../foreign', operationId: id(516006) }),
    );
  } finally {
    const resolved = await realpath(parent);
    assert.equal(path.dirname(resolved), await realpath(tmpdir()));
    assert.ok(path.basename(resolved).startsWith('realtor-onboarding-namespace-test-'));
    await rm(resolved, { recursive: true, force: false });
  }
});
