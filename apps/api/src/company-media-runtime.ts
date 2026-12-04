import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import {
  validateCompanyOnboarding,
  validateOnboardingReceipt,
  parseCompanySettingsJson,
  supportFields,
  PLATFORM_SUPPORT_UUID,
} from '@realtor/domain';
import {
  createDurableSyntheticStore,
  reopenDurableSyntheticStore,
  type DurableSyntheticStore,
} from '@realtor/media/durable-store';
import { openCompanyRuntimeNamespace } from './company-namespace.js';

/** Owner-created local synthetic runtime, never a request DTO or a cloud storage adapter. */
export async function openCompanyMediaRuntime(options: {
  mode?: 'synthetic-company-media-runtime-v1';
  request: unknown;
  receipt: unknown;
  rootDirectory: string;
}) {
  if (
    options.mode !== 'synthetic-company-media-runtime-v1' ||
    process.env.NODE_ENV === 'production'
  )
    throw Error('Company media runtime disabled.');
  const request = validateCompanyOnboarding(options.request);
  const receipt = validateOnboardingReceipt(options.receipt, request);
  if (
    !receipt.storageRootId ||
    receipt.storageReadyAt === null ||
    receipt.hostnameVerifiedAt === null ||
    receipt.ownerClaimedBy === null
  )
    throw Error('Activated company namespace required.');
  const namespace = await openCompanyRuntimeNamespace({
    rootDirectory: options.rootDirectory,
    rootId: receipt.storageRootId,
    tenantId: request.tenantId,
    operationId: request.operationId,
  });
  const media = path.join(namespace.directory, 'media');
  let created = false;
  try {
    await mkdir(media, { mode: 0o700 });
    created = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const initial = await lstat(media);
  const guard = async () => {
    await namespace.check();
    const current = await lstat(media);
    if (
      !current.isDirectory() ||
      current.isSymbolicLink() ||
      current.ino !== initial.ino ||
      current.dev !== initial.dev ||
      (await realpath(media)) !== media
    )
      throw Error('Company media namespace changed.');
  };
  await guard();
  const markerPath = path.join(media, 'binding.json');
  const binding = async () => {
    await guard();
    const before = await lstat(markerPath);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > 2048)
      throw Error('Company media binding unavailable.');
    const handle = await open(markerPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const current = await handle.stat();
      if (
        !current.isFile() ||
        current.ino !== before.ino ||
        current.dev !== before.dev ||
        current.nlink !== 1 ||
        current.size > 2048
      )
        throw Error('Company media binding changed.');
      const b = supportFields(parseCompanySettingsJson(await handle.readFile('utf8')), [
        'policy',
        'rootId',
        'tenantId',
        'operationId',
        'storeId',
        'storeDirectory',
      ]);
      if (
        b.policy !== 'company-media-binding-v1' ||
        b.rootId !== receipt.storageRootId ||
        b.tenantId !== request.tenantId ||
        b.operationId !== request.operationId ||
        typeof b.storeId !== 'string' ||
        !PLATFORM_SUPPORT_UUID.test(b.storeId) ||
        typeof b.storeDirectory !== 'string' ||
        !/^realtor-durable-synthetic-[A-Za-z0-9]+$/.test(b.storeDirectory)
      )
        throw Error('Company media binding mismatch.');
      await guard();
      return { storeId: b.storeId, storeDirectory: b.storeDirectory };
    } finally {
      await handle.close();
    }
  };
  let store: DurableSyntheticStore | undefined;
  try {
    if (created) {
      store = await createDurableSyntheticStore(media);
      await guard();
      const handle = await open(markerPath, 'wx', 0o600);
      try {
        await handle.writeFile(
          JSON.stringify({
            policy: 'company-media-binding-v1',
            rootId: receipt.storageRootId,
            tenantId: request.tenantId,
            operationId: request.operationId,
            storeId: store.storeId,
            storeDirectory: path.basename(store.rootDirectory),
          }) + '\n',
          'utf8',
        );
        await handle.sync();
      } finally {
        await handle.close();
      }
    }
    // Existing or interrupted media directories are never adopted or given a replacement store.
    const pinned = await binding();
    store ??= await reopenDurableSyntheticStore(
      path.join(media, pinned.storeDirectory),
      pinned.storeId,
    );
    if (
      store.storeId !== pinned.storeId ||
      path.basename(store.rootDirectory) !== pinned.storeDirectory
    )
      throw Error('Company media store mismatch.');
    const durable = store;
    let closed = false;
    const check = async () => {
      if (closed || process.env.NODE_ENV === 'production')
        throw Error('Company media runtime closed.');
      const current = await binding();
      if (
        current.storeId !== durable.storeId ||
        path.join(media, current.storeDirectory) !== durable.rootDirectory
      )
        throw Error('Company media store changed.');
    };
    const scoped: DurableSyntheticStore = Object.freeze({
      storeId: durable.storeId,
      rootDirectory: durable.rootDirectory,
      async install(reference: Parameters<DurableSyntheticStore['install']>[0], bytes: Buffer) {
        if (!Buffer.isBuffer(bytes)) throw Error('Synthetic media bytes required.');
        const pinned = { ...reference },
          data = Buffer.from(bytes);
        await check();
        const value = await durable.install(pinned, data);
        await check();
        return value;
      },
      async read(reference: Parameters<DurableSyntheticStore['read']>[0]) {
        const pinned = { ...reference };
        await check();
        const value = await durable.read(pinned);
        await check();
        return value;
      },
      close() {
        closed = true;
        return durable.close();
      },
    });
    await check();
    return Object.freeze({
      tenantId: request.tenantId,
      operationId: request.operationId,
      store: scoped,
    });
  } catch (error) {
    await store?.close();
    throw error;
  }
}
