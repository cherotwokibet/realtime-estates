import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isProxy } from 'node:util/types';

export interface WindowsSyntheticSupervisorOptions {
  readonly powerShellPath: string;
  readonly attemptParent: string;
  readonly ownerRunId?: string;
}
export interface WindowsSyntheticProcessRequest {
  /** Trusted fixed Node binary, never a browser-selected executable. */
  readonly executablePath: string;
  /** First item is an absolute trusted .js/.mjs entry point; later items are data. */
  readonly arguments: readonly string[];
  /** Fresh existing direct child of attemptParent, owned by the coordinator. */
  readonly workingDirectory: string;
  /** Native child deadline; compilation also has a separate overall watchdog. */
  readonly timeoutMs: number;
  /** Four is reserved for the explicitly trusted descendant fixture. */
  readonly maxProcesses?: 1 | 4;
}
export type WindowsSyntheticOutcome =
  | Readonly<{
      state: 'exited' | 'failed' | 'timed_out' | 'cancelled';
      termination: 'job_empty';
      exitCode: number | null;
      activeProcesses: 0;
      safeCode: string;
    }>
  | Readonly<{
      state: 'containment_unknown';
      termination: 'unconfirmed';
      cleanupAllowed: false;
      safeCode: string;
    }>;
export interface WindowsSyntheticSupervisor {
  run(
    request: WindowsSyntheticProcessRequest,
    options?: { readonly signal?: AbortSignal },
  ): Promise<WindowsSyntheticOutcome>;
}
export interface WindowsOwnedWebBootstrap {
  readonly apiOrigin: string;
  readonly bearerToken: string;
  readonly port: number;
}
export interface WindowsOwnedWebProcessRequest extends WindowsSyntheticProcessRequest {
  /** Private anonymous stdin only; never argv, environment, output or a disk file. */
  readonly bootstrap: WindowsOwnedWebBootstrap;
}
export interface WindowsOwnedWebSupervisor {
  readonly policy: 'owned-web-bootstrap-v1';
  run(
    request: WindowsOwnedWebProcessRequest,
    options?: { readonly signal?: AbortSignal },
  ): Promise<WindowsSyntheticOutcome>;
}
const ownedWebSupervisors = new WeakMap<object, WindowsSyntheticSupervisor>();

function ownData(input: unknown, required: readonly string[], optional: readonly string[] = []) {
  if (
    !input ||
    typeof input !== 'object' ||
    isProxy(input) ||
    Object.getPrototypeOf(input) !== Object.prototype ||
    Reflect.ownKeys(input).some(
      (key) => typeof key !== 'string' || ![...required, ...optional].includes(key),
    )
  )
    invalid();
  const captured: Record<string, unknown> = {};
  for (const key of [...required, ...optional]) {
    const d = Object.getOwnPropertyDescriptor(input, key);
    if (!d) {
      if (required.includes(key)) invalid();
      else continue;
    }
    if (!d.enumerable || !Object.hasOwn(d, 'value')) invalid();
    captured[key] = d.value;
  }
  return captured;
}

/** Bounded own-data wire encoding. It grants no launch or retirement authority. */
export function encodeOwnedWebBootstrap(input: WindowsOwnedWebBootstrap): string {
  const data = ownData(input, ['apiOrigin', 'bearerToken', 'port']);
  const match =
    typeof data.apiOrigin === 'string' &&
    /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(data.apiOrigin);
  if (
    !match ||
    Number(match[1]) > 65535 ||
    typeof data.bearerToken !== 'string' ||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(data.bearerToken) ||
    data.bearerToken.length > 3072 ||
    !Number.isInteger(data.port) ||
    (data.port as number) < 1 ||
    (data.port as number) > 65535
  )
    invalid();
  const line = JSON.stringify({
    apiOrigin: data.apiOrigin,
    bearerToken: data.bearerToken,
    port: data.port,
  });
  if (Buffer.byteLength(line, 'utf8') > 4096) invalid();
  return line;
}
const captureOwnedWebBootstrap = encodeOwnedWebBootstrap;

/** Separate trusted Node web profile, retaining the media adapter's 120s/1-or-4 bounds.
 * The native host inherits only a private stdin read handle and a NUL output handle.
 * No Next/Chrome executable or SQL/web-port capability is exposed by this facade. */
export async function createWindowsOwnedWebSupervisor(options: {
  readonly powerShellPath: string;
  readonly attemptParent: string;
}): Promise<WindowsOwnedWebSupervisor> {
  const captured = ownData(options, ['powerShellPath', 'attemptParent']);
  if (typeof captured.powerShellPath !== 'string' || typeof captured.attemptParent !== 'string')
    invalid();
  const base = await createWindowsSupervisor(
    {
      powerShellPath: captured.powerShellPath,
      attemptParent: captured.attemptParent,
    },
    'owned-web-bootstrap-v1',
  );
  const facade: WindowsOwnedWebSupervisor = Object.freeze({
    policy: 'owned-web-bootstrap-v1',
    run(request: WindowsOwnedWebProcessRequest, options?: { readonly signal?: AbortSignal }) {
      let captured: Record<string, unknown>;
      let capturedOptions: { readonly signal?: AbortSignal } | undefined;
      try {
        captured = ownData(
          request,
          ['executablePath', 'arguments', 'workingDirectory', 'timeoutMs', 'bootstrap'],
          ['maxProcesses'],
        );
        const args = captured.arguments;
        if (
          !Array.isArray(args) ||
          isProxy(args) ||
          args.length < 1 ||
          args.length > 64 ||
          Reflect.ownKeys(args).length !== args.length + 1
        )
          invalid();
        const copied: string[] = [];
        for (let i = 0; i < args.length; i++) {
          const d = Object.getOwnPropertyDescriptor(args, String(i));
          if (!d?.enumerable || !Object.hasOwn(d, 'value') || typeof d.value !== 'string')
            invalid();
          copied.push(d.value);
        }
        captured.arguments = copied;
        if (options !== undefined) {
          const selected = ownData(options, [], ['signal']);
          capturedOptions = selected as { readonly signal?: AbortSignal };
        }
        // Copy the credential fields and reject accessors before asynchronous path IO.
        const wire = encodeOwnedWebBootstrap(captured.bootstrap as WindowsOwnedWebBootstrap);
        captured.bootstrap = JSON.parse(wire) as WindowsOwnedWebBootstrap;
      } catch (error) {
        return Promise.reject(error);
      }
      return base.run(captured as unknown as WindowsOwnedWebProcessRequest, capturedOptions);
    },
  });
  ownedWebSupervisors.set(facade, base);
  return facade;
}

/** Fence the original web instance and confirm its native job drained. Unknown stays false. */
export async function retireWindowsOwnedWebSupervisor(
  supervisor: WindowsOwnedWebSupervisor,
): Promise<boolean> {
  const original = ownedWebSupervisors.get(supervisor);
  if (!original) invalid();
  return (await retireWindowsSyntheticSupervisor(original)) !== null;
}
export type WindowsSupervisorErrorCode =
  | 'UNSUPPORTED_PLATFORM'
  | 'INVALID_CONFIGURATION'
  | 'BUSY'
  | 'REUSED_ATTEMPT'
  | 'RETIRED'
  | 'CONTAINMENT_BLOCKED';
export class WindowsSupervisorError extends Error {
  override readonly name = 'WindowsSupervisorError';
  constructor(
    readonly code: WindowsSupervisorErrorCode,
    message: string,
  ) {
    super(message);
  }
}
declare const retirementBrand: unique symbol;
export interface WindowsSyntheticRetirement {
  readonly kind: 'retired_windows_synthetic_supervisor';
  readonly [retirementBrand]: true;
}
const retirements = new WeakMap<
  WindowsSyntheticSupervisor,
  () => Promise<WindowsSyntheticRetirement | null>
>();
const retirementOwners = new WeakMap<object, WindowsSyntheticSupervisor>();
const supervisorParents = new WeakMap<object, string>();
const supervisorRuns = new WeakMap<object, string>();
export function ownsWindowsSyntheticRun(supervisor: object, runId: string): boolean {
  return typeof runId === 'string' && supervisorRuns.get(supervisor) === runId;
}
/** Original-instance/root relationship only; this does not grant launch authority. */
export function ownsWindowsSyntheticParent(supervisor: object, parent: string): boolean {
  return (
    typeof parent === 'string' &&
    path.isAbsolute(parent) &&
    canonical(path.resolve(parent)) === supervisorParents.get(supervisor)
  );
}
/** Irreversibly fence this live instance, wait for its admitted job and refuse
 * authority after any unconfirmed containment. Historical receipts cannot call it. */
export function retireWindowsSyntheticSupervisor(
  supervisor: WindowsSyntheticSupervisor,
): Promise<WindowsSyntheticRetirement | null> {
  const retire = retirements.get(supervisor);
  if (!retire)
    return Promise.reject(
      new WindowsSupervisorError(
        'INVALID_CONFIGURATION',
        'An original live supervisor capability is required.',
      ),
    );
  return retire();
}
export function ownsWindowsSyntheticRetirement(
  supervisor: WindowsSyntheticSupervisor,
  permit: unknown,
): boolean {
  return !!permit && typeof permit === 'object' && retirementOwners.get(permit) === supervisor;
}

const MAX_CONFIG_BYTES = 16 * 1024;
const MAX_PIPE_BYTES = 8 * 1024;
const STARTUP_BUDGET_MS = 30_000;
const TERMINATION_BUDGET_MS = 8_000; // Native owned-job accounting barrier is5s.
const SCRIPT_PATH = fileURLToPath(new URL('../runtime/windows-supervisor.ps1', import.meta.url));
const TERMINAL_KEYS = ['state', 'termination', 'exitCode', 'activeProcesses', 'safeCode'] as const;
const STATES = new Set(['exited', 'failed', 'timed_out', 'cancelled', 'containment_unknown']);
const nativeAborted = Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'aborted')!.get!;
const nativeAddListener = EventTarget.prototype.addEventListener;
const nativeRemoveListener = EventTarget.prototype.removeEventListener;

interface FileIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly birthtimeNs: bigint;
}
interface CheckedPath {
  readonly location: string;
  readonly identity: FileIdentity;
}
const canonical = (value: string): string => path.resolve(value).toLowerCase();
const unknown = (safeCode: string): WindowsSyntheticOutcome =>
  Object.freeze({
    state: 'containment_unknown',
    termination: 'unconfirmed',
    cleanupAllowed: false,
    safeCode,
  });
function invalid(): never {
  throw new WindowsSupervisorError(
    'INVALID_CONFIGURATION',
    'Trusted Windows supervisor configuration is invalid or changed.',
  );
}
const isUint32 = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffffff;

/** Strict native-protocol decoder, exported to test malformed input without launching a process. */
export function parseWindowsSyntheticTerminal(protocol: string): WindowsSyntheticOutcome {
  try {
    if (
      typeof protocol !== 'string' ||
      Buffer.byteLength(protocol, 'utf8') > MAX_PIPE_BYTES ||
      !/^\{[^\r\n]*\}\r?\n?$/.test(protocol)
    )
      return unknown('PROTOCOL_INVALID');
    const raw = protocol.trimEnd();
    const result: unknown = JSON.parse(raw);
    if (typeof result !== 'object' || result === null || Array.isArray(result))
      return unknown('PROTOCOL_INVALID');
    const object = result as Record<string, unknown>;
    const keys = Object.keys(object);
    if (
      keys.length !== TERMINAL_KEYS.length ||
      keys.some((key) => !(TERMINAL_KEYS as readonly string[]).includes(key))
    )
      return unknown('PROTOCOL_INVALID');
    const rawKeys = [...raw.matchAll(/("(?:[^"\\]|\\.)*")\s*:/g)].map(
      (match) => JSON.parse(match[1]!) as unknown,
    );
    if (rawKeys.length !== TERMINAL_KEYS.length || new Set(rawKeys).size !== TERMINAL_KEYS.length)
      return unknown('PROTOCOL_INVALID');
    if (
      typeof object.state !== 'string' ||
      !STATES.has(object.state) ||
      typeof object.safeCode !== 'string' ||
      !/^[A-Z_]{1,64}$/.test(object.safeCode) ||
      (object.exitCode !== null && !isUint32(object.exitCode)) ||
      (object.activeProcesses !== null &&
        (!Number.isInteger(object.activeProcesses) ||
          (object.activeProcesses as number) < 0 ||
          (object.activeProcesses as number) > 4))
    ) {
      return unknown('PROTOCOL_INVALID');
    }
    // Native integer fields must be original integer literals, never fractions/exponents
    // rounded by JSON.parse. Decoded escaped/duplicate field names are included above.
    for (const match of raw.matchAll(/("(?:[^"\\]|\\.)*")\s*:\s*([^,}]+)/g)) {
      const key = JSON.parse(match[1]!) as unknown;
      if (
        (key === 'exitCode' || key === 'activeProcesses') &&
        !/^(?:null|0|[1-9][0-9]*)\s*$/.test(match[2]!)
      )
        return unknown('PROTOCOL_INVALID');
    }
    if (object.state === 'containment_unknown') {
      return object.termination === 'unconfirmed'
        ? unknown(object.safeCode)
        : unknown('PROTOCOL_INVALID');
    }
    if (
      object.termination !== 'job_empty' ||
      object.activeProcesses !== 0 ||
      (object.state === 'exited' && !isUint32(object.exitCode))
    )
      return unknown('PROTOCOL_INVALID');
    return Object.freeze({
      state: object.state as 'exited' | 'failed' | 'timed_out' | 'cancelled',
      termination: 'job_empty',
      exitCode: object.exitCode as number | null,
      activeProcesses: 0,
      safeCode: object.safeCode,
    });
  } catch {
    return unknown('PROTOCOL_INVALID');
  }
}

async function checkPath(
  location: string,
  directory: boolean,
  previous?: FileIdentity,
): Promise<CheckedPath> {
  if (
    typeof location !== 'string' ||
    !path.isAbsolute(location) ||
    location.includes('\0') ||
    path.parse(location).root.startsWith('\\\\')
  )
    invalid();
  const resolved = path.resolve(location);
  const stat = await lstat(resolved, { bigint: true });
  if (
    stat.isSymbolicLink() ||
    (directory ? !stat.isDirectory() : !stat.isFile()) ||
    canonical(await realpath(resolved)) !== canonical(resolved)
  )
    invalid();
  const identity = { dev: stat.dev, ino: stat.ino, birthtimeNs: stat.birthtimeNs };
  if (
    previous &&
    (identity.dev !== previous.dev ||
      identity.ino !== previous.ino ||
      identity.birthtimeNs !== previous.birthtimeNs)
  )
    invalid();
  return { location: resolved, identity };
}

/**
 * Windows-only local synthetic supervisor. Native Job Objects establish owned lifetime
 * accounting, not filesystem/network isolation, restricted tokens or native-memory caps.
 * All configuration and scripts are trusted. Stable path checks cannot defeat hostile
 * same-user reparse races. This adapter creates/deletes NO attempt directories/files.
 */
export async function createWindowsSyntheticSupervisor(
  options: WindowsSyntheticSupervisorOptions,
): Promise<WindowsSyntheticSupervisor> {
  return createWindowsSupervisor(options);
}

/** Internal shared native adapter. Only the separate owned-web facade selects bootstrap IO. */
async function createWindowsSupervisor(
  options: WindowsSyntheticSupervisorOptions,
  webProfile?: 'owned-web-bootstrap-v1',
): Promise<WindowsSyntheticSupervisor> {
  if (process.platform !== 'win32')
    throw new WindowsSupervisorError(
      'UNSUPPORTED_PLATFORM',
      'This synthetic supervisor requires Windows.',
    );
  const runDescriptor = Object.getOwnPropertyDescriptor(options, 'ownerRunId');
  if (runDescriptor && (!Object.hasOwn(runDescriptor, 'value') || !runDescriptor.enumerable))
    invalid();
  const ownerRunId: unknown = runDescriptor?.value;
  if (
    ownerRunId !== undefined &&
    (typeof ownerRunId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(ownerRunId))
  )
    invalid();
  let powerShell: CheckedPath, parent: CheckedPath, script: CheckedPath, systemRoot: CheckedPath;
  try {
    powerShell = await checkPath(options.powerShellPath, false);
    if (!/^(?:pwsh|powershell)\.exe$/i.test(path.basename(powerShell.location))) invalid();
    parent = await checkPath(options.attemptParent, true);
    script = await checkPath(SCRIPT_PATH, false);
    systemRoot = await checkPath(process.env.SystemRoot ?? process.env.WINDIR ?? '', true);
  } catch {
    invalid();
  }
  let active = false;
  let blocked = false;
  let retiring = false,
    drained: Promise<void> = Promise.resolve(),
    finishActive: () => void = () => {};
  let retirement: Promise<WindowsSyntheticRetirement | null> | undefined;
  const usedAttempts = new Set<string>();

  async function run(
    request: WindowsSyntheticProcessRequest,
    runOptions: { readonly signal?: AbortSignal } = {},
  ): Promise<WindowsSyntheticOutcome> {
    if (retiring)
      throw new WindowsSupervisorError(
        'RETIRED',
        'This supervisor is permanently fenced for maintenance.',
      );
    if (blocked)
      throw new WindowsSupervisorError(
        'CONTAINMENT_BLOCKED',
        'An unknown containment outcome blocks this supervisor instance.',
      );
    if (active)
      throw new WindowsSupervisorError(
        'BUSY',
        'Only one local synthetic process job may run at a time.',
      );
    active = true;
    drained = new Promise<void>((resolve) => {
      finishActive = resolve;
    });
    try {
      let signal: AbortSignal | undefined;
      try {
        const value: unknown = runOptions.signal;
        if (value !== undefined) {
          // Calling the native getter proves internal AbortSignal slots rather than
          // accepting a forged prototype or mutable addEventListener implementation.
          if (typeof nativeAborted.call(value) !== 'boolean') invalid();
          signal = value as AbortSignal;
        }
      } catch {
        invalid();
      }
      // Snapshot trusted argument data before the first await.
      if (
        !request ||
        !Array.isArray(request.arguments) ||
        request.arguments.length < 1 ||
        request.arguments.length > 64 ||
        request.arguments.some(
          (argument) =>
            typeof argument !== 'string' || argument.length > 4096 || argument.includes('\0'),
        ) ||
        !Number.isSafeInteger(request.timeoutMs) ||
        request.timeoutMs < 1 ||
        request.timeoutMs > 120_000 ||
        (request.maxProcesses !== undefined &&
          request.maxProcesses !== 1 &&
          request.maxProcesses !== 4)
      )
        invalid();
      const config = {
        executablePath: request.executablePath,
        arguments: [...request.arguments],
        workingDirectory: request.workingDirectory,
        timeoutMs: request.timeoutMs,
        maxProcesses: request.maxProcesses ?? 1,
        ...(webProfile
          ? {
              profile: webProfile,
              bootstrap: captureOwnedWebBootstrap(
                (request as WindowsOwnedWebProcessRequest).bootstrap,
              ),
            }
          : {}),
      };
      let node: CheckedPath, attempt: CheckedPath;
      try {
        await checkPath(powerShell.location, false, powerShell.identity);
        await checkPath(script.location, false, script.identity);
        await checkPath(parent.location, true, parent.identity);
        await checkPath(systemRoot.location, true, systemRoot.identity);
        node = await checkPath(config.executablePath, false);
        if (path.basename(node.location).toLowerCase() !== 'node.exe') invalid();
        attempt = await checkPath(config.workingDirectory, true);
        if (canonical(path.dirname(attempt.location)) !== canonical(parent.location)) invalid();
        const entry = await checkPath(config.arguments[0]!, false);
        if (!/\.(?:mjs|js)$/i.test(entry.location)) invalid();
      } catch {
        invalid();
      }
      const attemptKey = canonical(attempt.location);
      if (usedAttempts.has(attemptKey))
        throw new WindowsSupervisorError(
          'REUSED_ATTEMPT',
          'Each synthetic process run requires a fresh owned attempt directory.',
        );
      const line = JSON.stringify(config) + '\n';
      if (Buffer.byteLength(line, 'utf8') > MAX_CONFIG_BYTES) invalid();
      usedAttempts.add(attemptKey);
      const env: NodeJS.ProcessEnv = {
        SystemRoot: systemRoot.location,
        WINDIR: systemRoot.location,
        // Windows libuv fills certain omitted "required_vars" from the coordinator
        // environment even with an explicit env object. Presence with an empty value
        // prevents forwarding profile/account settings; OS drive comes from SystemRoot.
        SYSTEMDRIVE: path.parse(systemRoot.location).root.replace(/[\\/]$/, ''),
        USERPROFILE: '',
        HOMEDRIVE: '',
        HOMEPATH: '',
        LOGONSERVER: '',
        USERDOMAIN: '',
        USERNAME: '',
        PATH: [path.dirname(node.location), path.join(systemRoot.location, 'System32')].join(
          path.delimiter,
        ),
        TEMP: attempt.location,
        TMP: attempt.location,
      };
      const result = await new Promise<WindowsSyntheticOutcome>((resolve) => {
        let child: ReturnType<typeof spawn>;
        try {
          child = spawn(
            powerShell.location,
            ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', script.location],
            {
              cwd: attempt.location,
              env,
              shell: false,
              windowsHide: true,
              stdio: ['pipe', 'pipe', 'pipe'],
            },
          );
        } catch {
          blocked = true;
          resolve(unknown('SUPERVISOR_START_FAILURE'));
          return;
        }
        let settled = false;
        let stdoutBytes = 0,
          stderrBytes = 0;
        const stdout: Buffer[] = [];
        let cancellationRequested = false;
        let cancellationWatchdog: ReturnType<typeof setTimeout> | undefined;
        const overallWatchdog = setTimeout(
          () => uncertain('SUPERVISOR_WATCHDOG'),
          STARTUP_BUDGET_MS + config.timeoutMs + TERMINATION_BUDGET_MS,
        );

        function settle(outcome: WindowsSyntheticOutcome): void {
          if (settled) return;
          settled = true;
          clearTimeout(overallWatchdog);
          if (cancellationWatchdog) clearTimeout(cancellationWatchdog);
          if (signal) nativeRemoveListener.call(signal, 'abort', cancel);
          if (outcome.termination === 'unconfirmed') blocked = true;
          resolve(outcome);
        }
        function uncertain(code: string): void {
          if (settled) return;
          settle(unknown(code)); // Latch before kill(): a synchronous error cannot reenter.
          // Only the owned ChildProcess handle is signalled; no taskkill/PID/tree guess.
          // Signal delivery and subsequent close never establish a native empty barrier.
          try {
            child.kill();
          } catch {
            /* termination remains unconfirmed */
          }
        }
        function cancel(): void {
          if (settled || cancellationRequested) return;
          cancellationRequested = true;
          cancellationWatchdog = setTimeout(
            () => uncertain('CANCELLATION_UNCONFIRMED'),
            TERMINATION_BUDGET_MS,
          );
          try {
            child.stdin?.write('cancel\n', (error) => {
              if (error && !settled) uncertain('SUPERVISOR_INPUT_FAILURE');
            });
          } catch {
            uncertain('SUPERVISOR_INPUT_FAILURE');
          }
        }
        // Install the ChildProcess error listener before touching pipes. Failed spawn
        // paths may have null pipes and must still latch unknown rather than throw.
        child.on('error', () => {
          if (!settled) uncertain('SUPERVISOR_START_FAILURE');
        });
        child.on('close', (code) => {
          if (settled) return;
          if (code !== 0) {
            settle(unknown('SUPERVISOR_EXIT_UNCONFIRMED'));
            return;
          }
          let protocol: string;
          try {
            protocol = new TextDecoder('utf-8', { fatal: true }).decode(
              Buffer.concat(stdout, stdoutBytes),
            );
          } catch {
            settle(unknown('PROTOCOL_INVALID'));
            return;
          }
          settle(parseWindowsSyntheticTerminal(protocol));
        });
        if (!child.stdin || !child.stdout || !child.stderr) {
          uncertain('SUPERVISOR_STREAMS_UNAVAILABLE');
          return;
        }
        try {
          child.stdout.on('data', (chunk: Buffer) => {
            if (settled) return; // Continue draining, never accumulate late bytes.
            stdoutBytes += chunk.length;
            if (stdoutBytes > MAX_PIPE_BYTES) uncertain('SUPERVISOR_OUTPUT_LIMIT');
            else stdout.push(Buffer.from(chunk));
          });
          child.stderr.on('data', (chunk: Buffer) => {
            if (settled) return;
            stderrBytes += chunk.length;
            if (stderrBytes > MAX_PIPE_BYTES) uncertain('SUPERVISOR_OUTPUT_LIMIT');
          });
          child.stdin.on('error', () => {
            if (!settled) uncertain('SUPERVISOR_INPUT_FAILURE');
          });
          child.stdout.on('error', () => {
            if (!settled) uncertain('SUPERVISOR_OUTPUT_FAILURE');
          });
          child.stderr.on('error', () => {
            if (!settled) uncertain('SUPERVISOR_OUTPUT_FAILURE');
          });
          child.stdin.write(line, (error) => {
            if (error && !settled) uncertain('SUPERVISOR_INPUT_FAILURE');
          });
          if (signal) {
            nativeAddListener.call(signal, 'abort', cancel, { once: true });
            if (nativeAborted.call(signal)) cancel();
          }
        } catch {
          uncertain('SUPERVISOR_PROTOCOL_FAILURE');
        }
      });
      return result;
    } finally {
      active = false;
      finishActive();
    }
  }

  const result = Object.freeze({ run });
  if (!webProfile) {
    supervisorParents.set(result, canonical(parent.location));
    if (typeof ownerRunId === 'string') supervisorRuns.set(result, ownerRunId);
  }
  retirements.set(result, () => {
    retiring = true;
    retirement ??= drained.then(() => {
      if (blocked) return null;
      const permit = Object.freeze({
        kind: 'retired_windows_synthetic_supervisor' as const,
      }) as WindowsSyntheticRetirement;
      retirementOwners.set(permit, result);
      return permit;
    });
    return retirement;
  });
  return result;
}
