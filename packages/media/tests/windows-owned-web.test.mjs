import assert from 'node:assert/strict';
import { copyFile, lstat, mkdtemp, readdir, readFile, rmdir, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  createWindowsOwnedWebSupervisor,
  retireWindowsOwnedWebSupervisor,
  encodeOwnedWebBootstrap,
  ownsWindowsSyntheticParent,
  ownsWindowsSyntheticRun,
  WindowsSupervisorError,
} from '../dist/windows-supervisor.js';

const fixture = (name) =>
  fileURLToPath(new URL('./process-fixtures/' + name + '.mjs', import.meta.url));
const powerShellPath =
  process.env.REALTOR_TEST_POWERSHELL ??
  path.join(
    os.homedir(),
    '.cache',
    'codex-runtimes',
    'codex-primary-runtime',
    'dependencies',
    'native',
    'powershell',
    'pwsh.exe',
  );
const native = { skip: process.platform !== 'win32', timeout: 90_000 };
const bootstrap = () => ({
  apiOrigin: 'http://127.0.0.1:32123',
  bearerToken: 'synthetic.header.signature',
  port: 32124,
});
const invalid = (e) => e instanceof WindowsSupervisorError && e.code === 'INVALID_CONFIGURATION';
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
let blocked = false;

test('owned web bootstrap wire is exact bounded own-data and invokes no caller accessors', () => {
  const data = bootstrap();
  assert.deepEqual(JSON.parse(encodeOwnedWebBootstrap(data)), data);
  let calls = 0;
  const accessor = { ...data };
  Object.defineProperty(accessor, 'bearerToken', {
    enumerable: true,
    get() {
      calls++;
      return data.bearerToken;
    },
  });
  const proxy = new Proxy(data, {
    get() {
      calls++;
      throw Error('must not read proxy');
    },
  });
  for (const value of [
    null,
    [],
    Object.create(data),
    accessor,
    proxy,
    { ...data, extra: true },
    { ...data, bearerToken: 'x'.repeat(3073) },
    { ...data, bearerToken: 'not-a-jwt' },
    { ...data, apiOrigin: 'https://127.0.0.1:32123' },
    { ...data, apiOrigin: 'http://localhost:32123' },
    { ...data, apiOrigin: 'http://127.0.0.1:0' },
    { ...data, apiOrigin: 'http://127.0.0.1:65536' },
    { ...data, apiOrigin: 'http://127.0.0.1:32123/' },
    { ...data, port: 0 },
    { ...data, port: 65536 },
    { ...data, port: 1.5 },
    { ...data, port: '123' },
  ])
    assert.throws(() => encodeOwnedWebBootstrap(value), invalid);
  assert.equal(calls, 0);
});

test('owned web configuration refuses accessors, proxies and media run ownership before path IO', async () => {
  let calls = 0;
  const options = { attemptParent: 'unused' };
  Object.defineProperty(options, 'powerShellPath', {
    enumerable: true,
    get() {
      calls++;
      return 'unused';
    },
  });
  for (const value of [
    options,
    new Proxy({}, {}),
    { powerShellPath: 'unused', attemptParent: 'unused', ownerRunId: 'foreign' },
  ])
    await assert.rejects(createWindowsOwnedWebSupervisor(value), invalid);
  await assert.rejects(
    retireWindowsOwnedWebSupervisor({ policy: 'owned-web-bootstrap-v1' }),
    invalid,
  );
  assert.equal(calls, 0);
});

test(
  'owned web profile remains Windows-only without a portable process fallback',
  { skip: process.platform === 'win32' },
  async () => {
    await assert.rejects(
      createWindowsOwnedWebSupervisor({ powerShellPath: '/unused', attemptParent: '/unused' }),
      (e) => e.code === 'UNSUPPORTED_PLATFORM',
    );
  },
);

async function environment(t, selectedPowerShell = powerShellPath) {
  assert.equal(blocked, false, 'Unknown containment blocks subsequent native launches');
  const parent = await mkdtemp(path.join(os.tmpdir(), 'realtor owned web profile '));
  const supervisor = await createWindowsOwnedWebSupervisor({
    powerShellPath: selectedPowerShell,
    attemptParent: parent,
  });
  const attempts = new Map(),
    active = new Set();
  t.after(async () => {
    await Promise.allSettled([...active]);
    const retired = await retireWindowsOwnedWebSupervisor(supervisor);
    let retained = !retired;
    for (const [directory, safe] of attempts) {
      if (!retired || !safe.empty) {
        retained = true;
        t.diagnostic('Unconfirmed owned web attempt retained: ' + directory);
        continue;
      }
      assert.equal(path.dirname(directory), parent);
      for (const name of await readdir(directory)) {
        const file = path.join(directory, name),
          stat = await lstat(file);
        assert.ok(stat.isFile() && !stat.isSymbolicLink());
        await unlink(file);
      }
      await rmdir(directory);
    }
    if (!retained) await rmdir(parent);
  });
  async function attempt() {
    const directory = await mkdtemp(path.join(parent, 'attempt '));
    attempts.set(directory, { empty: true });
    return directory;
  }
  function request(directory, script = 'web-bootstrap', extra = {}) {
    return {
      executablePath: process.execPath,
      arguments: [fixture(script)],
      workingDirectory: directory,
      timeoutMs: 10_000,
      bootstrap: bootstrap(),
      ...extra,
    };
  }
  async function run(input, options, expectedUnknown = false) {
    const status = attempts.get(input.workingDirectory);
    status.empty = false;
    const pending = supervisor.run(input, options);
    active.add(pending);
    try {
      const outcome = await pending;
      status.empty = outcome.termination === 'job_empty';
      if (!status.empty && !expectedUnknown) blocked = true;
      return outcome;
    } finally {
      active.delete(pending);
    }
  }
  return { parent, supervisor, attempt, request, run };
}
async function marker(file, pending) {
  let finished = false;
  pending
    .finally(() => {
      finished = true;
    })
    .catch(() => {});
  const until = performance.now() + 20_000;
  while (true) {
    try {
      await lstat(file);
      return;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    if (finished || performance.now() > until)
      throw Error('Owned web fixture did not reach marker');
    await delay(20);
  }
}

test(
  'owned web child receives original captured bootstrap only through anonymous stdin; output is discarded',
  native,
  async (t) => {
    const e = await environment(t),
      directory = await e.attempt(),
      input = e.request(directory);
    const expectedWire = encodeOwnedWebBootstrap(input.bootstrap) + '\n';
    const running = e.run(input);
    input.bootstrap.bearerToken = 'changed.header.signature';
    input.bootstrap.apiOrigin = 'http://127.0.0.1:2';
    input.arguments[0] = 'changed';
    const outcome = await running;
    assert.deepEqual(outcome, {
      state: 'exited',
      termination: 'job_empty',
      exitCode: 0,
      activeProcesses: 0,
      safeCode: 'EXITED',
    });
    const facts = JSON.parse(await readFile(path.join(directory, 'bootstrap-facts.json'), 'utf8'));
    assert.deepEqual(facts, {
      receivedDigest: createHash('sha256').update(expectedWire).digest('hex'),
      argvContainsCredential: false,
      environmentContainsCredential: false,
      nodeOptionsAbsent: true,
      endedWithOneFrame: true,
    });
    assert.equal(JSON.stringify(outcome).includes('synthetic.header.signature'), false);
    assert.equal(ownsWindowsSyntheticParent(e.supervisor, e.parent), false);
    assert.equal(
      ownsWindowsSyntheticRun(e.supervisor, '00000000-0000-4000-8000-000000000001'),
      false,
    );
    await assert.rejects(retireWindowsOwnedWebSupervisor({ ...e.supervisor }), invalid);
    assert.equal(await retireWindowsOwnedWebSupervisor(e.supervisor), true);
    await assert.rejects(
      e.supervisor.run(e.request(await e.attempt())),
      (err) => err.code === 'RETIRED',
    );
    t.diagnostic(
      JSON.stringify({
        ownedWebBootstrap: {
          anonymousStdin: true,
          stdoutAndStderrDiscarded: true,
          capturedBeforeAwait: true,
          noMediaOwnership: true,
          nativeJobEmpty: true,
          nextStarted: false,
        },
      }),
    );
  },
);

test(
  'owned web parent exit does not certify live descendants; actual job accounting drains child and grandchild',
  native,
  async (t) => {
    const e = await environment(t),
      directory = await e.attempt();
    const outcome = await e.run(e.request(directory, 'tree-parent', { maxProcesses: 4 }));
    assert.equal(outcome.state, 'failed');
    assert.equal(outcome.safeCode, 'DESCENDANTS_REMAINED');
    assert.equal(outcome.termination, 'job_empty');
    assert.equal(outcome.activeProcesses, 0);
    for (const name of ['parent-exited.flag', 'descendant-started.flag', 'grandchild-started.flag'])
      await lstat(path.join(directory, name));
    const before = await readFile(path.join(directory, 'heartbeat.txt'));
    await delay(150);
    assert.deepEqual(await readFile(path.join(directory, 'heartbeat.txt')), before);
  },
);

test(
  'owned web cancel drains native job before retirement and refuses data accessors, reused directories and changed bounds',
  native,
  async (t) => {
    const e = await environment(t),
      directory = await e.attempt();
    let getters = 0;
    const accessor = e.request(directory);
    Object.defineProperty(accessor, 'bootstrap', {
      enumerable: true,
      get() {
        getters++;
        return bootstrap();
      },
    });
    await assert.rejects(e.supervisor.run(accessor), invalid);
    const array = [fixture('web-bootstrap')];
    Object.defineProperty(array, '0', {
      enumerable: true,
      get() {
        getters++;
        return fixture('web-bootstrap');
      },
    });
    await assert.rejects(
      e.supervisor.run(e.request(directory, 'web-bootstrap', { arguments: array })),
      invalid,
    );
    for (const extra of [{ timeoutMs: 120001 }, { maxProcesses: 8 }])
      await assert.rejects(e.supervisor.run(e.request(directory, 'web-bootstrap', extra)), invalid);
    assert.equal(getters, 0);
    const controller = new AbortController();
    const running = e.run(
      e.request(directory, 'web-bootstrap', { arguments: [fixture('web-bootstrap'), 'hang'] }),
      { signal: controller.signal },
    );
    await marker(path.join(directory, 'bootstrap-facts.json'), running);
    await assert.rejects(
      e.supervisor.run(e.request(await e.attempt())),
      (err) => err.code === 'BUSY',
    );
    const retiring = retireWindowsOwnedWebSupervisor(e.supervisor);
    controller.abort();
    const result = await running;
    assert.equal(result.state, 'cancelled');
    assert.equal(result.termination, 'job_empty');
    assert.equal(await retiring, true);
  },
);

test(
  'owned web missing native receipt stays unknown; copied facades and close alone grant no cleanup',
  native,
  async (t) => {
    const tools = await mkdtemp(path.join(os.tmpdir(), 'realtor owned web fake tools '));
    const fake = path.join(tools, 'pwsh.exe');
    await copyFile(process.execPath, fake);
    t.after(async () => {
      await unlink(fake);
      await rmdir(tools);
    });
    const e = await environment(t, fake),
      directory = await e.attempt();
    const outcome = await e.run(e.request(directory), undefined, true);
    assert.equal(outcome.state, 'containment_unknown');
    assert.equal(outcome.termination, 'unconfirmed');
    assert.equal(await retireWindowsOwnedWebSupervisor(e.supervisor), false);
    assert.equal(await retireWindowsOwnedWebSupervisor(e.supervisor), false);
    await assert.rejects(
      e.supervisor.run(e.request(await e.attempt())),
      (err) => err.code === 'RETIRED',
    );
  },
);
