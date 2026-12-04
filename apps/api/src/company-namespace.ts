import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, realpath, mkdtemp, mkdir, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { EmptyCompanyNamespace } from './company-onboarding.js';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const markerName = '.realtor-company-namespace.json';
async function marker(file: string) {
  const before = await lstat(file);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > 2048)
    throw Error('Namespace marker unavailable.');
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const current = await handle.stat();
    if (
      current.ino !== before.ino ||
      current.dev !== before.dev ||
      !current.isFile() ||
      current.nlink !== 1 ||
      current.size > 2048
    )
      throw Error('Namespace marker changed.');
    return JSON.parse(await handle.readFile({ encoding: 'utf8' }));
  } finally {
    await handle.close();
  }
}
async function writeMarker(file: string, value: unknown) {
  const handle = await open(file, 'wx', 0o600);
  try {
    await handle.writeFile(JSON.stringify(value) + '\n', { encoding: 'utf8' });
    await handle.sync();
  } finally {
    await handle.close();
  }
}
/** Only opens a previously owned root by its stored marker; never adopts an arbitrary directory. */
async function ownedRoot(rootDirectory: string, rootId: string) {
  if (
    process.env.NODE_ENV === 'production' ||
    !uuid.test(rootId) ||
    !path.isAbsolute(rootDirectory)
  )
    throw Error('Owned namespace root required.');
  const root = await realpath(rootDirectory),
    initial = await lstat(rootDirectory);
  if (root !== path.resolve(rootDirectory) || !initial.isDirectory() || initial.isSymbolicLink())
    throw Error('Owned namespace root required.');
  const guard = async () => {
    const current = await lstat(root);
    if (
      !current.isDirectory() ||
      current.isSymbolicLink() ||
      current.ino !== initial.ino ||
      current.dev !== initial.dev ||
      (await realpath(root)) !== root
    )
      throw Error('Namespace root changed.');
    const m = await marker(path.join(root, markerName));
    if (
      Object.keys(m).sort().join(',') !== 'policy,rootId' ||
      m.policy !== 'company-namespace-root-v1' ||
      m.rootId !== rootId
    )
      throw Error('Namespace root marker mismatch.');
  };
  await guard();
  return { root, guard };
}
export async function openCompanyNamespaceRoot(
  rootDirectory: string,
  rootId: string,
): Promise<EmptyCompanyNamespace> {
  const { root, guard } = await ownedRoot(rootDirectory, rootId);
  return Object.freeze({
    rootId,
    async prepare(input: { tenantId: string; operationId: string }) {
      input = Object.freeze({ tenantId: input.tenantId, operationId: input.operationId });
      if (
        process.env.NODE_ENV === 'production' ||
        !uuid.test(input.tenantId) ||
        !uuid.test(input.operationId) ||
        input.tenantId === input.operationId
      )
        throw Error('Invalid company namespace.');
      await guard();
      const target = path.join(root, input.tenantId);
      if (path.dirname(target) !== root) throw Error('Invalid company namespace.');
      try {
        await mkdir(target, { mode: 0o700 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      await guard();
      const stat = await lstat(target);
      if (!stat.isDirectory() || stat.isSymbolicLink() || (await realpath(target)) !== target)
        throw Error('Company namespace unavailable.');
      const expected = {
        policy: 'company-empty-namespace-v1',
        rootId,
        tenantId: input.tenantId,
        operationId: input.operationId,
      };
      const files = await readdir(target);
      if (files.length === 0) await writeMarker(path.join(target, markerName), expected);
      else if (files.length !== 1 || files[0] !== markerName)
        throw Error('Company namespace is not empty.');
      const stored = await marker(path.join(target, markerName));
      if (JSON.stringify(stored) !== JSON.stringify(expected))
        throw Error('Company namespace belongs to another original.');
      const finished = await lstat(target);
      if (
        finished.ino !== stat.ino ||
        finished.dev !== stat.dev ||
        (await realpath(target)) !== target
      )
        throw Error('Company namespace changed.');
      await guard();
      return Object.freeze({
        tenantId: input.tenantId,
        operationId: input.operationId,
        empty: true as const,
        rootId,
      });
    },
  });
}
/** Read-only runtime admission after provisioning; does not require an already used namespace to be empty. */
export async function openCompanyRuntimeNamespace(input: {
  rootDirectory: string;
  rootId: string;
  tenantId: string;
  operationId: string;
}) {
  const { rootId, tenantId, operationId } = input;
  const { root, guard } = await ownedRoot(input.rootDirectory, rootId);
  if (!uuid.test(tenantId) || !uuid.test(operationId) || tenantId === operationId)
    throw Error('Invalid company namespace.');
  const directory = path.join(root, tenantId);
  const initial = await lstat(directory);
  const expected = { policy: 'company-empty-namespace-v1', rootId, tenantId, operationId };
  const check = async () => {
    if (process.env.NODE_ENV === 'production') throw Error('Synthetic namespace disabled.');
    await guard();
    const current = await lstat(directory);
    if (
      !current.isDirectory() ||
      current.isSymbolicLink() ||
      current.ino !== initial.ino ||
      current.dev !== initial.dev ||
      (await realpath(directory)) !== directory ||
      JSON.stringify(await marker(path.join(directory, markerName))) !== JSON.stringify(expected)
    )
      throw Error('Company namespace changed.');
    await guard();
  };
  await check();
  return Object.freeze({ directory, check });
}
/** Creates one new private root below an explicitly supplied owner-controlled parent. No deletion or overwrite. */
export async function createCompanyNamespaceRoot(parent: string) {
  if (process.env.NODE_ENV === 'production' || !path.isAbsolute(parent))
    throw Error('Owned namespace parent required.');
  const resolved = await realpath(parent),
    stat = await lstat(parent);
  if (resolved !== path.resolve(parent) || !stat.isDirectory() || stat.isSymbolicLink())
    throw Error('Owned namespace parent required.');
  const rootDirectory = await mkdtemp(path.join(resolved, 'realtor-company-namespaces-')),
    rootId = randomUUID();
  await writeMarker(path.join(rootDirectory, markerName), {
    policy: 'company-namespace-root-v1',
    rootId,
  });
  return Object.freeze({
    rootDirectory,
    rootId,
    namespace: await openCompanyNamespaceRoot(rootDirectory, rootId),
  });
}
