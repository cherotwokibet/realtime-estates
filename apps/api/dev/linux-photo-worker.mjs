/** Explicit owned-CI photo codec job. This is not a production upload adapter. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { lstat, realpath, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const DOCKER = '/usr/bin/docker';
const POLICY = 'owned-disposable-ci-v1';
export const LINUX_PHOTO_MODE = 'synthetic-linux-container-v1';
const supervisors = new WeakMap();
const limits = Object.freeze({
  memoryBytes: 268435456,
  cpuNano: 1000000000,
  tasks: 32,
  nativeDeadlineMaxMs: 10000,
});
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function refuse(code = 'INVALID_CONFIGURATION') {
  throw new Error('Linux photo worker: ' + code);
}
function policy() {
  if (
    process.platform !== 'linux' ||
    process.arch !== 'x64' ||
    process.env.NODE_ENV === 'production' ||
    process.env.GITHUB_ACTIONS !== 'true' ||
    process.env.REALTOR_LINUX_MEDIA_POLICY !== POLICY
  )
    refuse();
}
export function linuxPhotoPreviewConfiguration(input) {
  policy();
  const config = data(input, ['mode', 'rootDirectory', 'imageId']);
  if (
    config.mode !== LINUX_PHOTO_MODE ||
    typeof config.rootDirectory !== 'string' ||
    !path.isAbsolute(config.rootDirectory) ||
    path.resolve(config.rootDirectory) !== config.rootDirectory ||
    /[,\n\r\0]/.test(config.rootDirectory) ||
    !/^sha256:[a-f0-9]{64}$/.test(config.imageId)
  )
    refuse();
  return Object.freeze(config);
}

/** Internal codec-only adaptation to the coordinator's confirmed-empty job protocol.
 * Linux has its own 32-task (including thread) profile; this does not represent
 * the Windows supervisor's one-process containment policy. */
export async function createLinuxPhotoSupervisor({ attemptParent, imageId }) {
  const sourceDirectory = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');
  const worker = await createLinuxPhotoWorker({ sourceDirectory, attemptParent, imageId });
  const expectedCodec = path.join(sourceDirectory, 'packages/media/dist/codec-worker.js');
  const supervisor = Object.freeze({
    async run(input, options) {
      const r = data(input, [
        'executablePath',
        'arguments',
        'workingDirectory',
        'timeoutMs',
        'maxProcesses',
      ]);
      if (
        r.executablePath !== process.execPath ||
        !Array.isArray(r.arguments) ||
        r.arguments.length !== 1 ||
        r.arguments[0] !== expectedCodec ||
        r.maxProcesses !== 1 ||
        typeof r.workingDirectory !== 'string' ||
        path.dirname(r.workingDirectory) !== attemptParent
      )
        refuse('INVALID_COORDINATOR_REQUEST');
      const result = await worker.run(
        { directoryName: path.basename(r.workingDirectory), timeoutMs: r.timeoutMs },
        options,
      );
      if (result.termination === 'container_stopped' || result.termination === 'not_started')
        return Object.freeze({
          state: result.state,
          termination: 'job_empty',
          exitCode: result.exitCode ?? null,
          activeProcesses: 0,
          safeCode: 'LINUX_CONTAINER_CONFIRMED_EMPTY',
        });
      return Object.freeze({
        state: 'containment_unknown',
        termination: 'unconfirmed',
        cleanupAllowed: false,
        safeCode: 'LINUX_CONTAINER_UNCONFIRMED',
      });
    },
  });
  supervisors.set(supervisor, { worker, retirement: null });
  return supervisor;
}
export async function retireLinuxPhotoSupervisor(supervisor) {
  const session = supervisors.get(supervisor);
  if (!session) refuse('INVALID_SUPERVISOR');
  await session.worker.close();
  session.retirement ??= Object.freeze({ kind: 'linux_photo_retired' });
  return session.retirement;
}
export function ownsLinuxPhotoRetirement(supervisor, retirement) {
  return !!retirement && supervisors.get(supervisor)?.retirement === retirement;
}
function data(value, keys) {
  if (
    !value ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Reflect.ownKeys(value).length !== keys.length
  )
    refuse();
  const result = {};
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) refuse();
    result[key] = d.value;
  }
  return result;
}
async function directory(location, owned = false) {
  if (
    typeof location !== 'string' ||
    !path.isAbsolute(location) ||
    location === '/' ||
    /[,\n\r\0]/.test(location) ||
    path.resolve(location) !== location
  )
    refuse();
  const s = await lstat(location, { bigint: true });
  if (
    !s.isDirectory() ||
    s.isSymbolicLink() ||
    (await realpath(location)) !== location ||
    (owned && (s.uid !== BigInt(process.getuid()) || (s.mode & 0o077n) !== 0n))
  )
    refuse();
  return { dev: s.dev, ino: s.ino };
}
async function unchanged(location, identity, owned = false) {
  const next = await directory(location, owned);
  if (next.dev !== identity.dev || next.ino !== identity.ino) refuse('OWNER_CHANGED');
}
async function docker(args) {
  try {
    const { stdout } = await exec(DOCKER, ['--host=unix:///var/run/docker.sock', ...args], {
      env: { PATH: '/usr/bin:/bin' },
      encoding: 'utf8',
      timeout: 5000,
      maxBuffer: 65536,
    });
    return stdout.trim();
  } catch {
    refuse('DOCKER_COMMAND_FAILED');
  }
}
async function inspect(id) {
  const rows = JSON.parse(await docker(['container', 'inspect', id]));
  if (!Array.isArray(rows) || rows.length !== 1) refuse('INSPECTION_FAILED');
  return rows[0];
}

export async function createLinuxPhotoWorker(input) {
  policy();
  const { sourceDirectory, attemptParent, imageId } = data(input, [
    'sourceDirectory',
    'attemptParent',
    'imageId',
  ]);
  if (typeof imageId !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(imageId)) refuse();
  const sourceIdentity = await directory(sourceDirectory),
    parentIdentity = await directory(attemptParent, true);
  if (sourceDirectory === attemptParent) refuse();
  const executable = await lstat(DOCKER);
  if (
    !executable.isFile() ||
    executable.isSymbolicLink() ||
    executable.uid !== 0 ||
    (executable.mode & 0o022) !== 0 ||
    (await realpath(DOCKER)) !== DOCKER
  )
    refuse();
  const codec = path.join(sourceDirectory, 'packages/media/dist/codec-worker.js');
  const entry = await lstat(codec);
  if (!entry.isFile() || entry.isSymbolicLink() || (await realpath(codec)) !== codec) refuse();
  const images = JSON.parse(await docker(['image', 'inspect', imageId]));
  if (
    images.length !== 1 ||
    images[0].Id !== imageId ||
    images[0].Os !== 'linux' ||
    images[0].Architecture !== 'amd64' ||
    !images[0].RepoDigests?.some((d) => /^node@sha256:[a-f0-9]{64}$/.test(d))
  )
    refuse('UNTRUSTED_IMAGE');
  const owner = randomUUID(),
    used = new Set();
  let active = null,
    closing = false,
    unknown = false;
  function guarded(row, id, workingDirectory) {
    const h = row.HostConfig,
      c = row.Config;
    return (
      row.Id === id &&
      c.Image === imageId &&
      c.Labels?.['realtor.photo.owner'] === owner &&
      c.User === `${process.getuid()}:${process.getgid()}` &&
      c.WorkingDir === workingDirectory &&
      JSON.stringify(c.Entrypoint) === JSON.stringify(['/usr/local/bin/node']) &&
      JSON.stringify(c.Cmd) === JSON.stringify([codec]) &&
      h.NetworkMode === 'none' &&
      h.ReadonlyRootfs === true &&
      h.Privileged === false &&
      h.Memory === limits.memoryBytes &&
      h.MemorySwap === limits.memoryBytes &&
      h.PidsLimit === limits.tasks &&
      h.NanoCpus === limits.cpuNano &&
      h.CapDrop?.includes('ALL') &&
      h.SecurityOpt?.includes('no-new-privileges') &&
      row.Mounts?.length === 2 &&
      row.Mounts.some(
        (m) => m.Source === sourceDirectory && m.Destination === sourceDirectory && m.RW === false,
      ) &&
      row.Mounts.some(
        (m) => m.Source === workingDirectory && m.Destination === workingDirectory && m.RW === true,
      )
    );
  }
  async function execute(request, signal) {
    const { directoryName, timeoutMs } = data(request, ['directoryName', 'timeoutMs']);
    if (
      !uuid.test(directoryName) ||
      !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 1 ||
      timeoutMs > limits.nativeDeadlineMaxMs ||
      used.has(directoryName) ||
      used.size >= 32
    )
      refuse('INVALID_REQUEST');
    const workingDirectory = path.join(attemptParent, directoryName);
    await unchanged(sourceDirectory, sourceIdentity);
    await unchanged(attemptParent, parentIdentity, true);
    const attemptIdentity = await directory(workingDirectory, true);
    const files = await readdir(workingDirectory);
    const source = await lstat(path.join(workingDirectory, 'source.input'));
    if (
      files.length !== 1 ||
      files[0] !== 'source.input' ||
      !source.isFile() ||
      source.isSymbolicLink() ||
      source.nlink !== 1 ||
      source.size < 1 ||
      source.size > 10485760
    )
      refuse('INVALID_INPUT');
    used.add(directoryName);
    if (signal?.aborted)
      return Object.freeze({
        state: 'cancelled',
        termination: 'not_started',
        containerId: null,
        imageId,
        limits,
      });
    const name = 'realtor-photo-' + randomUUID();
    let id = null,
      row,
      state = 'exited';
    try {
      id = await docker([
        'container',
        'create',
        '--pull=never',
        '--name',
        name,
        '--label',
        'realtor.photo.owner=' + owner,
        '--network=none',
        '--read-only',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges',
        '--memory=' + limits.memoryBytes,
        '--memory-swap=' + limits.memoryBytes,
        '--cpus=1',
        '--pids-limit=' + limits.tasks,
        '--log-driver=none',
        '--user',
        `${process.getuid()}:${process.getgid()}`,
        '--workdir',
        workingDirectory,
        '--mount',
        `type=bind,src=${sourceDirectory},dst=${sourceDirectory},readonly`,
        '--mount',
        `type=bind,src=${workingDirectory},dst=${workingDirectory}`,
        '--env',
        'NODE_ENV=development',
        '--env',
        'UV_THREADPOOL_SIZE=1',
        '--env',
        'VIPS_CONCURRENCY=1',
        '--entrypoint=/usr/local/bin/node',
        imageId,
        codec,
      ]);
      if (!/^[a-f0-9]{64}$/.test(id)) refuse('UNKNOWN_CONTAINER');
      row = await inspect(id);
      if (!guarded(row, id, workingDirectory)) refuse('CONTAINMENT_REFUSED');
      await unchanged(workingDirectory, attemptIdentity, true);
      await unchanged(attemptParent, parentIdentity, true);
      const deadline = performance.now() + timeoutMs;
      if (!signal?.aborted) await docker(['container', 'start', id]);
      for (;;) {
        row = await inspect(id);
        if (!guarded(row, id, workingDirectory)) refuse('CONTAINMENT_CHANGED');
        if (signal?.aborted) state = 'cancelled';
        else if (performance.now() >= deadline) state = 'timed_out';
        if (state !== 'exited') {
          if (row.State.Running) await docker(['container', 'kill', id]);
          row = await inspect(id);
        }
        if (
          !row.State.Running &&
          row.State.Pid === 0 &&
          ['exited', 'created'].includes(row.State.Status)
        )
          break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (row.State.Status === 'created' && state === 'exited') refuse('NOT_STARTED');
      const result = Object.freeze({
        state: state === 'exited' && row.State.ExitCode !== 0 ? 'failed' : state,
        termination: 'container_stopped',
        exitCode: row.State.ExitCode,
        containerId: id,
        imageId,
        observed: {
          running: row.State.Running,
          pid: row.State.Pid,
          status: row.State.Status,
          oomKilled: row.State.OOMKilled,
        },
        observedRestrictions: {
          networkMode: row.HostConfig.NetworkMode,
          readOnlyRoot: row.HostConfig.ReadonlyRootfs,
          privileged: row.HostConfig.Privileged,
          memoryBytes: row.HostConfig.Memory,
          memoryAndSwapBytes: row.HostConfig.MemorySwap,
          cpuNano: row.HostConfig.NanoCpus,
          tasks: row.HostConfig.PidsLimit,
          droppedCapabilities: row.HostConfig.CapDrop,
          securityOptions: row.HostConfig.SecurityOpt,
          user: row.Config.User,
          mounts: row.Mounts.map((m) => ({
            source: m.Source,
            destination: m.Destination,
            writable: m.RW,
          })),
        },
        limits,
      });
      await docker(['container', 'rm', id]);
      return result;
    } catch {
      // Ambiguous Docker replies never authorize deleting output or reusing this worker.
      // Best-effort stop is restricted to an inspected ID bearing our private owner label.
      unknown = true;
      if (id && /^[a-f0-9]{64}$/.test(id)) {
        try {
          const found = await inspect(id);
          if (found.Config.Labels?.['realtor.photo.owner'] === owner && found.State.Running)
            await docker(['container', 'kill', id]);
        } catch {}
      }
      return Object.freeze({
        state: 'containment_unknown',
        termination: 'unconfirmed',
        cleanupAllowed: false,
        containerId: id,
        imageId,
        limits,
      });
    }
  }
  return Object.freeze({
    policy: 'synthetic-linux-container-photo-v1',
    imageId,
    limits,
    run(request, { signal } = {}) {
      policy();
      if (closing || unknown || active)
        return Promise.reject(new Error('Linux photo worker: UNAVAILABLE'));
      active = execute(request, signal);
      const pending = active;
      return pending.finally(() => {
        if (active === pending) active = null;
      });
    },
    async close() {
      closing = true;
      await active;
      if (unknown) refuse('CONTAINMENT_UNCONFIRMED');
    },
  });
}
