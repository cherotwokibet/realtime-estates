/** Explicit owned synthetic resource custody only. No SQL/native process restart authority. */
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isProxy } from 'node:util/types';
import { loadSyntheticRecoveryCustody } from './private-recovery-custody.mjs';
import {
  ownsWindowsSyntheticRetirement,
  ownsWindowsSyntheticParent,
  ownsWindowsSyntheticRun,
} from '@realtor/media/windows-supervisor';
import {
  captureFloorPlanResourceIdentity,
  reopenFloorPlanResources,
} from '@realtor/media/floor-plan-resources';

const policy = 'owned-floor-plan-resource-custody-v1';
const fail = () => {
  throw Error('Owned floor-plan resource custody unavailable.');
};
function plain(value, keys) {
  if (
    !value ||
    typeof value !== 'object' ||
    isProxy(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== keys.length
  )
    fail();
  const out = {};
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail();
    out[key] = d.value;
  }
  return out;
}
function absolute(value) {
  if (
    typeof value !== 'string' ||
    !path.isAbsolute(value) ||
    path.resolve(value) !== value ||
    /[\u0000-\u001f\u007f]/u.test(value) ||
    path.parse(value).root.startsWith('\\\\')
  )
    fail();
  return value;
}
function uuid(value) {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
  )
    fail();
  return value;
}
function capture(input, env, fileName = 'floor-plan-resources.sealed.json') {
  if (
    process.env.NODE_ENV === 'production' ||
    env.NODE_ENV === 'production' ||
    env.PRIVATE_RECOVERY_CUSTODY_MODE !== 'synthetic-windows-owner-v1' ||
    env.PRIVATE_RECOVERY_MODE !== undefined ||
    env.PRIVATE_RECOVERY_STORAGE_KEY !== undefined
  )
    fail();
  const r = plain(input, [
    'file',
    'custodyFile',
    'custodyId',
    'tenantSlug',
    'actorId',
    'listingId',
    'revision',
    'nativeRoot',
  ]);
  const file = absolute(r.file),
    custodyFile = absolute(r.custodyFile),
    nativeRoot = absolute(r.nativeRoot),
    parent = path.dirname(file);
  if (
    path.basename(file) !== fileName ||
    path.dirname(custodyFile) !== parent ||
    file === custodyFile ||
    nativeRoot !== path.join(parent, 'native-floor-plan')
  )
    fail();
  if (
    typeof r.tenantSlug !== 'string' ||
    !/^[a-z][a-z0-9-]{0,62}$/.test(r.tenantSlug) ||
    !Number.isSafeInteger(r.revision) ||
    r.revision < 1
  )
    fail();
  return Object.freeze({
    file,
    custodyFile,
    custodyId: uuid(r.custodyId),
    tenantSlug: r.tenantSlug,
    actorId: uuid(r.actorId),
    listingId: uuid(r.listingId),
    revision: r.revision,
    nativeRoot,
  });
}
async function parentSnapshot(file) {
  const parent = path.dirname(file),
    workspace = await realpath(fileURLToPath(new URL('../', import.meta.url))),
    fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  if (fold(parent) === fold(workspace) || fold(parent).startsWith(fold(workspace) + path.sep))
    fail();
  const s = await lstat(parent);
  if (!s.isDirectory() || s.isSymbolicLink() || (await realpath(parent)) !== parent) fail();
  return { parent, dev: s.dev, ino: s.ino };
}
async function sameParent(before) {
  const s = await lstat(before.parent);
  if (
    !s.isDirectory() ||
    s.isSymbolicLink() ||
    s.dev !== before.dev ||
    s.ino !== before.ino ||
    (await realpath(before.parent)) !== before.parent
  )
    fail();
}
async function keyAndScope(c, env, options, purpose = policy) {
  const owner = await loadSyntheticRecoveryCustody(
    c.custodyFile,
    c.tenantSlug,
    c.custodyId,
    env,
    options,
  );
  const scope = Object.freeze({
    policy: purpose,
    custodyId: c.custodyId,
    tenantSlug: c.tenantSlug,
    actorId: c.actorId,
    instanceId: owner.instances.staff,
    listingId: c.listingId,
    revision: c.revision,
    nativeRoot: c.nativeRoot,
  });
  const raw = Buffer.from(owner.storageKey, 'hex');
  try {
    return {
      scope,
      key: Buffer.from(hkdfSync('sha256', raw, Buffer.from(c.custodyId), Buffer.from(purpose), 32)),
    };
  } finally {
    raw.fill(0);
  }
}
function binary(value, min, max) {
  if (typeof value !== 'string' || value.length > max * 2 || !/^[A-Za-z0-9_-]+$/.test(value))
    fail();
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.length < min || bytes.length > max || bytes.toString('base64url') !== value) fail();
  return bytes;
}
async function readRecord(file) {
  let handle;
  try {
    const before = await lstat(file);
    if (
      !before.isFile() ||
      before.isSymbolicLink() ||
      before.nlink !== 1 ||
      before.size < 1 ||
      before.size > 32768
    )
      fail();
    handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const check = (s) => {
      if (
        !s.isFile() ||
        s.nlink !== 1 ||
        s.dev !== before.dev ||
        s.ino !== before.ino ||
        s.size !== before.size ||
        s.mtimeMs !== before.mtimeMs ||
        s.ctimeMs !== before.ctimeMs
      )
        fail();
    };
    check(await handle.stat());
    const bytes = Buffer.alloc(32769);
    let used = 0;
    for (;;) {
      const r = await handle.read(bytes, used, bytes.length - used, null);
      used += r.bytesRead;
      if (used > 32768) fail();
      if (!r.bytesRead) break;
    }
    check(await handle.stat());
    check(await lstat(file));
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used));
    const record = JSON.parse(text);
    if (JSON.stringify(record) + '\n' !== text) fail();
    return plain(record, ['policy', 'iv', 'tag', 'ciphertext']);
  } finally {
    await handle?.close();
  }
}
async function checkedIdentity(value, root) {
  const identity = captureFloorPlanResourceIdentity(value);
  if (identity.rootDirectory !== root) fail();
  const resources = await reopenFloorPlanResources(identity);
  try {
    await resources.worker.inspect();
  } finally {
    await resources.close();
  }
  return identity;
}
/** Exclusive enrollment after fresh owned creation. The expectation must come from that creation. */
async function sealOwned(input, expectedResources, env, options, codec) {
  let key, bytes;
  try {
    const c = capture(input, env, codec.fileName),
      expected = codec.capture(expectedResources, c),
      parent = await parentSnapshot(c.file);
    const opened = await keyAndScope(c, env, options, codec.policy);
    key = opened.key;
    const identity = await codec.check(expected, c, env, options);
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(JSON.stringify(opened.scope)));
    bytes = Buffer.from(JSON.stringify(identity));
    if (bytes.length > 16384) fail();
    const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
    const contents =
      JSON.stringify({
        policy: codec.policy,
        iv: iv.toString('base64url'),
        tag: cipher.getAuthTag().toString('base64url'),
        ciphertext: ciphertext.toString('base64url'),
      }) + '\n';
    await sameParent(parent);
    let handle;
    try {
      handle = await open(c.file, 'wx', 0o600);
      await handle.writeFile(contents, 'utf8');
      await handle.sync();
    } finally {
      await handle?.close();
    }
    await sameParent(parent);
    const loaded = await loadOwned(c, env, options, codec);
    if (JSON.stringify(loaded.identity) !== JSON.stringify(identity)) fail();
    return Object.freeze({ policy: codec.policy, resourceDigest: loaded.resourceDigest });
  } catch {
    fail();
  } finally {
    key?.fill(0);
    bytes?.fill(0);
  }
}
/** Authenticates original identity only. No SQL seeding, native supervisor or termination permit. */
async function loadOwned(input, env, options, codec) {
  let key, bytes;
  try {
    const c = capture(input, env, codec.fileName),
      parent = await parentSnapshot(c.file),
      opened = await keyAndScope(c, env, options, codec.policy);
    key = opened.key;
    const record = await readRecord(c.file);
    if (record.policy !== codec.policy) fail();
    const decipher = createDecipheriv('aes-256-gcm', key, binary(record.iv, 12, 12));
    decipher.setAAD(Buffer.from(JSON.stringify(opened.scope)));
    decipher.setAuthTag(binary(record.tag, 16, 16));
    bytes = Buffer.concat([decipher.update(binary(record.ciphertext, 1, 16384)), decipher.final()]);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      value = JSON.parse(text);
    if (JSON.stringify(value) !== text) fail();
    const identity = await codec.check(value, c, env, options);
    await sameParent(parent);
    return Object.freeze({
      policy: codec.policy,
      scope: opened.scope,
      identity,
      resourceDigest: createHash('sha256').update(text).digest('hex'),
    });
  } catch {
    fail();
  } finally {
    key?.fill(0);
    bytes?.fill(0);
  }
}

const resourceCodec = Object.freeze({
  policy,
  fileName: 'floor-plan-resources.sealed.json',
  capture(value, c) {
    const identity = captureFloorPlanResourceIdentity(value);
    if (identity.rootDirectory !== c.nativeRoot) fail();
    return identity;
  },
  check: (value, c) => checkedIdentity(value, c.nativeRoot),
});
const sqlCodec = Object.freeze({
  policy: 'owned-floor-plan-sql-custody-v1',
  fileName: 'floor-plan-sql.sealed.json',
  capture(value, c) {
    const v = plain(value, ['version', 'databaseId', 'databaseDirectory', 'resourceDigest']);
    if (
      v.version !== 1 ||
      absolute(v.databaseDirectory) !== path.join(path.dirname(c.file), 'floor-plan-pgdata') ||
      typeof v.resourceDigest !== 'string' ||
      !/^[0-9a-f]{64}$/.test(v.resourceDigest)
    )
      fail();
    return Object.freeze({
      version: 1,
      databaseId: uuid(v.databaseId),
      databaseDirectory: v.databaseDirectory,
      resourceDigest: v.resourceDigest,
    });
  },
  async check(value, c, env, options) {
    const binding = sqlCodec.capture(value, c),
      resources = await loadOwnedFloorPlanResources(
        { ...c, file: path.join(path.dirname(c.file), resourceCodec.fileName) },
        env,
        options,
      );
    if (binding.resourceDigest !== resources.resourceDigest) fail();
    return binding;
  },
});
/** Original API and ciphertext format remain unchanged. */
export function sealOwnedFloorPlanResources(input, identity, env = process.env, options) {
  return sealOwned(input, identity, env, options, resourceCodec);
}
export function loadOwnedFloorPlanResources(input, env = process.env, options) {
  return loadOwned(input, env, options, resourceCodec);
}
/** SQL identity is protected separately; this never opens, creates or seeds a database. */
export async function sealOwnedFloorPlanSqlBinding(input, binding, env = process.env, options) {
  const result = await sealOwned(input, binding, env, options, sqlCodec);
  return Object.freeze({ policy: result.policy, bindingDigest: result.resourceDigest });
}
export async function loadOwnedFloorPlanSqlBinding(input, env = process.env, options) {
  const result = await loadOwned(input, env, options, sqlCodec);
  return Object.freeze({
    policy: result.policy,
    scope: result.scope,
    binding: result.identity,
    bindingDigest: result.resourceDigest,
  });
}

export const OWNED_FLOOR_PLAN_TRANSPORT_FILE = 'floor-plan-transport.sealed.json';
const transportCodec = Object.freeze({
  policy: 'owned-floor-plan-transport-custody-v1',
  fileName: OWNED_FLOOR_PLAN_TRANSPORT_FILE,
  capture(value) {
    const v = plain(value, [
      'version',
      'databaseId',
      'resourceDigest',
      'authorityPort',
      'apiPort',
      'nextPort',
    ]);
    const ports = [v.authorityPort, v.apiPort, v.nextPort];
    if (
      v.version !== 1 ||
      typeof v.resourceDigest !== 'string' ||
      !/^[0-9a-f]{64}$/.test(v.resourceDigest) ||
      !ports.every((p) => Number.isInteger(p) && p >= 1 && p <= 65535) ||
      new Set(ports).size !== 3
    )
      fail();
    return Object.freeze({
      version: 1,
      databaseId: uuid(v.databaseId),
      resourceDigest: v.resourceDigest,
      authorityPort: v.authorityPort,
      apiPort: v.apiPort,
      nextPort: v.nextPort,
    });
  },
  async check(value, c, env, options) {
    const transport = transportCodec.capture(value);
    const sql = await loadOwnedFloorPlanSqlBinding(
      { ...c, file: path.join(path.dirname(c.file), sqlCodec.fileName) },
      env,
      options,
    );
    if (
      transport.databaseId !== sql.binding.databaseId ||
      transport.resourceDigest !== sql.binding.resourceDigest
    )
      fail();
    return transport;
  },
});
/** Fresh enrollment preflight only; neither this nor the record is a native launch permit. */
export async function assertOwnedFloorPlanTransportAbsent(input, env = process.env) {
  const c = capture(input, env, transportCodec.fileName),
    parent = await parentSnapshot(c.file);
  try {
    await lstat(c.file);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      await sameParent(parent);
      return;
    }
    throw error;
  }
  fail();
}
export async function sealOwnedFloorPlanTransport(input, transport, env = process.env, options) {
  const result = await sealOwned(input, transport, env, options, transportCodec);
  return Object.freeze({ policy: result.policy, transportDigest: result.resourceDigest });
}
export async function loadOwnedFloorPlanTransport(input, env = process.env, options) {
  const result = await loadOwned(input, env, options, transportCodec);
  return Object.freeze({
    policy: result.policy,
    scope: result.scope,
    transport: result.identity,
    transportDigest: result.resourceDigest,
  });
}

// Immutable per-run observations, not serialized Windows launch/retirement permits.
function nativeCodec(input) {
  const descriptor = input && !isProxy(input) && Object.getOwnPropertyDescriptor(input, 'file');
  if (!descriptor || !Object.hasOwn(descriptor, 'value')) fail();
  const fileName = path.basename(absolute(descriptor.value));
  const match = /^floor-plan-native-([0-9a-f-]{36})-(claimed|stopped)\.sealed\.json$/.exec(
    fileName,
  );
  if (!match) fail();
  const runId = uuid(match[1]),
    phase = match[2];
  const codec = {
    policy: `owned-floor-plan-native-${phase}-custody-v1`,
    fileName,
    capture(value) {
      const v = plain(value, [
        'version',
        'sequence',
        'runId',
        'previousRunId',
        'previousStopDigest',
        'databaseId',
        'resourceDigest',
        'workerId',
        'phase',
        'claimDigest',
      ]);
      const digest = (x) => {
        if (typeof x !== 'string' || !/^[0-9a-f]{64}$/.test(x)) fail();
        return x;
      };
      if (
        v.version !== 1 ||
        !Number.isSafeInteger(v.sequence) ||
        v.sequence < 1 ||
        v.sequence > 32 ||
        v.runId !== runId ||
        v.phase !== phase
      )
        fail();
      if (
        v.sequence === 1
          ? v.previousRunId !== null || v.previousStopDigest !== null
          : v.previousRunId === null || v.previousStopDigest === null
      )
        fail();
      if (phase === 'claimed' ? v.claimDigest !== null : v.claimDigest === null) fail();
      return Object.freeze({
        version: 1,
        sequence: v.sequence,
        runId,
        previousRunId: v.previousRunId === null ? null : uuid(v.previousRunId),
        previousStopDigest: v.previousStopDigest === null ? null : digest(v.previousStopDigest),
        databaseId: uuid(v.databaseId),
        resourceDigest: digest(v.resourceDigest),
        workerId: uuid(v.workerId),
        phase,
        claimDigest: v.claimDigest === null ? null : digest(v.claimDigest),
      });
    },
    async check(value, c, env, options) {
      const record = codec.capture(value),
        parent = path.dirname(c.file);
      const sql = await loadOwnedFloorPlanSqlBinding(
        { ...c, file: path.join(parent, sqlCodec.fileName) },
        env,
        options,
      );
      const resources = await loadOwnedFloorPlanResources(
        { ...c, file: path.join(parent, resourceCodec.fileName) },
        env,
        options,
      );
      if (
        record.databaseId !== sql.binding.databaseId ||
        record.resourceDigest !== sql.binding.resourceDigest ||
        record.workerId !== resources.identity.worker.workerId
      )
        fail();
      if (phase === 'stopped') {
        const opened = await reopenFloorPlanResources(resources.identity);
        try {
          if ((await opened.worker.inspect()).state !== 'idle') fail();
        } finally {
          await opened.close();
        }
      }
      return record;
    },
  };
  return Object.freeze(codec);
}
export async function sealOwnedFloorPlanNativeRecord(
  input,
  record,
  env = process.env,
  options,
  witness,
) {
  const codec = nativeCodec(input),
    c = capture(input, env, codec.fileName),
    captured = codec.capture(record);
  if (captured.phase === 'stopped') {
    const w = plain(witness, ['supervisor', 'retirement']);
    if (
      !ownsWindowsSyntheticRetirement(w.supervisor, w.retirement) ||
      !ownsWindowsSyntheticRun(w.supervisor, captured.runId) ||
      !ownsWindowsSyntheticParent(w.supervisor, path.join(c.nativeRoot, 'attempts'))
    )
      fail();
  }
  const result = await sealOwned(c, captured, env, options, codec);
  return Object.freeze({ policy: result.policy, recordDigest: result.resourceDigest });
}
export async function loadOwnedFloorPlanNativeRecord(input, env = process.env, options) {
  const result = await loadOwned(input, env, options, nativeCodec(input));
  return Object.freeze({
    policy: result.policy,
    record: result.identity,
    recordDigest: result.resourceDigest,
  });
}
