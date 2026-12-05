/** Actual owned Chromium + unproxied Next/API/file-backed SQL restart rehearsal. Synthetic only. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { access, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeOwnedSettingsRecovery } from './settings-recovery-preview.mjs';
import { ownedLedgerRoot } from '../apps/api/dev/recovery-ledger-preview.mjs';
import { ledgerTestProtection } from '../apps/admin/tests/helpers/recovery-ledger-protection.mjs';
import { randomBytes, createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import {
  command as creationFixture,
  id,
} from '../packages/api-client/tests/fixtures/reference-creation.mjs';
import { command as successorFixture } from '../packages/api-client/tests/fixtures/reference-successor.mjs';
const [allocation, scenario] = process.argv.slice(2);
assert.ok(
  process.argv.length === 4 &&
    ['creation', 'successor'].includes(allocation) &&
    ['new', 'legacy'].includes(scenario),
  'Explicit owned allocation/scenario required.',
);
const fixtureLibRoot = new URL('../apps/admin/lib/', import.meta.url).href;
registerHooks({
  load(url, context, next) {
    if (url.startsWith(fixtureLibRoot) && url.endsWith('.ts'))
      return {
        format: 'module',
        shortCircuit: true,
        source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
          compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
        }).outputText,
      };
    return next(url, context);
  },
});
const { creationAllocationSession, successorAllocationSession } =
  await import('../apps/admin/lib/allocation-recovery.ts');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 45000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await pause(100);
  }
  throw Error('Timed out: ' + label);
}
async function port() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const value = server.address().port;
  await new Promise((r) => server.close(r));
  return value;
}
let preview, chrome, socket, bundle;
const pending = new Map();
let serial = 0,
  session;
let worker, launchOptions;
const workerPath = fileURLToPath(
  new URL('../apps/admin/tests/helpers/settings-browser-worker.mjs', import.meta.url),
);
let ipcId = 0;
const ipcPending = new Map();
function rpc(action, fields = {}) {
  return new Promise((resolve, reject) => {
    const id = ++ipcId,
      timer = setTimeout(() => {
        ipcPending.delete(id);
        reject(Error('Owned launcher IPC deadline.'));
      }, 60000);
    ipcPending.set(id, { resolve, reject, timer });
    worker.send({ id, action, ...fields });
  });
}
async function stopWorker() {
  if (!worker) return;
  const active = worker;
  try {
    await rpc('close');
  } finally {
    const exited = once(active, 'exit');
    active.disconnect();
    let timer;
    try {
      await Promise.race([
        exited,
        new Promise((resolve) => {
          timer = setTimeout(() => {
            active.kill();
            resolve();
          }, 5000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      worker = null;
    }
  }
}
async function startWorker(membershipRole) {
  worker = spawn(process.execPath, [workerPath], {
    env: { ...process.env, NODE_ENV: 'development' },
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  worker.on('message', (m) => {
    const entry = ipcPending.get(m.id);
    if (!entry) return;
    ipcPending.delete(m.id);
    clearTimeout(entry.timer);
    m.ok ? entry.resolve(m.value) : entry.reject(Error('Owned launcher worker failed.'));
  });
  worker.on('error', () => {
    for (const entry of ipcPending.values()) {
      clearTimeout(entry.timer);
      entry.reject(Error('Owned launcher process failed.'));
    }
    ipcPending.clear();
  });
  return rpc('start', {
    options: {
      ...launchOptions,
      ...(membershipRole ? { membershipRole } : {}),
      initialize: membershipRole === null,
    },
  });
}
const wire = [];
const checks = [];
const dialogs = [];
function send(method, params = {}, sessionId = session) {
  return new Promise((resolve, reject) => {
    const id = ++serial,
      timer = setTimeout(() => {
        pending.delete(id);
        reject(Error('CDP deadline: ' + method));
      }, 30000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (r.exceptionDetails) throw Error('Owned browser evaluation failed.');
  return r.result.value;
}
const storage =
  "Object.fromEntries(Object.entries(sessionStorage).filter(([key])=>key.startsWith('realtor.sealed-recovery.v1:allocation-')))";
const visible = 'document.body.innerText';
const pendingVisible =
  "!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Recover exact original with GET'&&!b.matches(':disabled'))";
async function click(label) {
  assert.equal(
    await evaluate(
      `(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)});if(!b||b.matches(':disabled'))return false;b.click();return true;})()`,
    ),
    true,
    'Enabled ' + label,
  );
}
async function reload() {
  await evaluate('globalThis.__ownedReloadMarker = crypto.randomUUID()');
  await send('Page.reload', { ignoreCache: true });
  await until(async () => {
    try {
      return await evaluate(
        "!Object.hasOwn(globalThis, '__ownedReloadMarker') && document.readyState === 'complete'",
      );
    } catch {
      return false;
    }
  }, 'fresh document after reload');
}
try {
  const testWrappingKey =
    process.platform === 'win32' ? undefined : randomBytes(32).toString('hex');
  const custodyOptions = ledgerTestProtection(testWrappingKey);
  bundle = await initializeOwnedSettingsRecovery(custodyOptions);
  launchOptions = {
    ...bundle,
    policy: 'owned-allocation-rehearsal-v1',
    allocation,
    port: await port(),
    loseFirstReply: true,
    testWrappingKey,
  };
  let current = await startWorker(null);
  preview = {
    get current() {
      return current;
    },
    inspect: () => rpc('inspect'),
    writes: async () => (await rpc('inspect')).writes,
    restart: async (controls = {}) => {
      await stopWorker();
      current = await startWorker(controls.membershipRole);
      return current;
    },
    close: stopWorker,
  };
  let executable = process.env.CHROME_PATH;
  if (!executable) {
    for (const candidate of process.platform === 'win32'
      ? [
          'C:/Program Files/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        ]
      : ['/usr/bin/google-chrome', '/usr/bin/chromium']) {
      try {
        await access(candidate);
        executable = candidate;
        break;
      } catch {}
    }
  }
  assert.ok(executable, 'Installed Chromium required; no silent skip.');
  const profile = join(bundle.root, 'browser-profile');
  await mkdir(profile);
  chrome = spawn(
    executable,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      '--user-data-dir=' + profile,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-sync',
      '--disable-extensions',
      ...(process.platform === 'win32' ? [] : ['--no-sandbox']),
      'about:blank',
    ],
    { windowsHide: true, stdio: 'ignore' },
  );
  let endpoint;
  await until(async () => {
    try {
      const rows = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8'))
        .trim()
        .split(/\r?\n/);
      endpoint = 'ws://127.0.0.1:' + rows[0] + rows[1];
      return true;
    } catch {
      return false;
    }
  }, 'owned Chromium');
  socket = new WebSocket(endpoint);
  await once(socket, 'open');
  socket.addEventListener('message', (event) => {
    const m = JSON.parse(event.data);
    if (m.id) {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      clearTimeout(p.timer);
      m.error ? p.reject(Error('Owned CDP command refused.')) : p.resolve(m.result);
    } else if (m.method === 'Page.javascriptDialogOpening') {
      dialogs.push(m.params.type);
      void send('Page.handleJavaScriptDialog', { accept: true }, m.sessionId).catch(() => {});
    } else if (m.method === 'Network.responseReceived') {
      const u = new URL(m.params.response.url);
      if (u.origin === preview.current.origin && u.pathname.startsWith('/api/'))
        wire.push({ path: u.pathname, status: m.params.response.status });
    }
  });
  const browser = (await send('Browser.getVersion', {}, undefined)).product;
  let target = (await send('Target.createTarget', { url: 'about:blank' }, undefined)).targetId;
  session = (await send('Target.attachToTarget', { targetId: target, flatten: true }, undefined))
    .sessionId;
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  const path = allocation === 'creation' ? '/listings/new' : '/listings/' + id(100) + '/successor';
  await send('Page.navigate', { url: preview.current.origin + path });
  const enabled = (label) =>
    evaluate(
      `!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.matches(':disabled'))`,
    );
  const prepareLabel = 'Prepare original ' + (allocation === 'creation' ? 'creation' : 'revision');
  await until(() => enabled(prepareLabel), 'authorized allocation form');
  assert.equal(await preview.writes(), 0);
  checks.push(
    'Actual compiled allocation form waits for current signed staff and encrypted storage readiness.',
  );
  const canary = 'PRIVATE_ALLOCATION532_CANARY';
  if (scenario === 'legacy') {
    const scope = { instanceId: preview.current.instanceId, tenantId: id(1), actorId: id(10) },
      map = new Map();
    const store = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    };
    const { policy, selection, ...command } = structuredClone(
      (allocation === 'creation' ? creationFixture : successorFixture)(),
    );
    command.content.title = canary;
    if (allocation === 'creation') creationAllocationSession(store, scope).retain(command);
    else successorAllocationSession(store, scope, id(100)).retain(command);
    await evaluate(
      `(()=>{for(const [k,v] of ${JSON.stringify([...map])})sessionStorage.setItem(k,v)})()`,
    );
    await reload();
    await until(
      () => enabled('Encrypt retained legacy original'),
      'explicit legacy migration choice',
    );
    assert.ok(!(await evaluate(visible)).includes(canary));
    assert.equal(await preview.writes(), 0);
    await click('Encrypt retained legacy original');
    await until(() => evaluate(pendingVisible), 'authorized migrated encrypted original');
    assert.equal(
      await evaluate(
        "Object.keys(sessionStorage).filter(k=>k.startsWith('staff-allocation-original-v2:')).length",
      ),
      0,
    );
    assert.equal(await preview.writes(), 0);
    checks.push(
      'Explicit UI migration reads back complete ciphertext before known legacy removal and makes zero allocation writes.',
    );
    await click('Replay same original');
  } else {
    for (const [label, value] of [
      ['Listing slug', 'synthetic-allocation532'],
      ['Initial title', canary],
    ]) {
      const found = await evaluate(
        `(()=>{const l=[...document.querySelectorAll('label')].find(l=>l.textContent.startsWith(${JSON.stringify(label)})), e=l?.querySelector('input');if(!e)return false;e.focus();return true;})()`,
      );
      if (found) await send('Input.insertText', { text: value });
    }
    await click(prepareLabel);
    await until(() => enabled('Send exact original'), 'review original without mutation');
    assert.equal(await preview.writes(), 0);
    await click('Send exact original');
  }
  await until(() => evaluate(pendingVisible), 'uncertain original retains recovery controls');
  await until(
    () =>
      wire.some((r) => /retained-(creation|revision)-operations/.test(r.path) && r.status === 502),
    'actual committed lost reply',
  );
  const retained = await evaluate(storage),
    envelope = JSON.parse(Object.values(retained)[0]);
  assert.equal(Object.keys(retained).length, 1);
  assert.equal(envelope.kind, 'allocation-' + allocation);
  assert.ok(!JSON.stringify(retained).includes(canary));
  const firstLedger = await preview.inspect();
  assert.equal(firstLedger.count, 1);
  assert.equal(firstLedger.requestCount, 1);
  assert.equal(firstLedger.writes, 1);
  checks.push(
    'One committed malformed reply retains only ciphertext and one immutable allocation request/result.',
  );
  if (allocation === 'successor') {
    const map = new Map(),
      scope = { instanceId: preview.current.instanceId, tenantId: id(1), actorId: id(10) };
    const store = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    };
    const { policy, selection, ...other } = structuredClone(successorFixture(101, 2000));
    other.content.title = 'COMPETING_ALLOCATION533_CANARY';
    successorAllocationSession(store, scope, id(101)).retain(other);
    const [legacyKey, legacyRaw] = [...map][0];
    await evaluate(
      `sessionStorage.setItem(${JSON.stringify(legacyKey)},${JSON.stringify(legacyRaw)})`,
    );
    await send('Page.navigate', {
      url: preview.current.origin + '/listings/' + id(101) + '/successor',
    });
    await until(
      () => enabled('Open retained original workspace'),
      'real cross-listing return ready',
    );
    await until(
      () => enabled('Encrypt retained legacy original'),
      'real competing legacy original found',
    );
    assert.equal(await enabled('Prepare original revision'), false);
    assert.ok(!(await evaluate(visible)).includes(canary));
    await click('Encrypt retained legacy original');
    await until(
      () => evaluate("document.body.innerText.includes('Migration could not be confirmed.')"),
      'competing migration refused',
    );
    assert.equal(await evaluate(`sessionStorage.getItem(${JSON.stringify(legacyKey)})`), legacyRaw);
    assert.deepEqual(await evaluate(storage), retained);
    assert.deepEqual(await preview.inspect(), firstLedger);
    checks.push(
      'Wrong-listing workspace refuses competing legacy migration while preserving both complete originals and immutable SQL.',
    );
    const downloads = join(bundle.root, 'cross-listing-downloads');
    await mkdir(downloads);
    await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads }, null);
    await until(() => enabled('Save encrypted recovery file'), 'real wrong-listing export ready');
    await click('Save encrypted recovery file');
    await until(async () => {
      const names = (await readdir(downloads)).filter((n) => n.endsWith('.json'));
      return (
        names.length === 1 &&
        (await readFile(join(downloads, names[0]), 'utf8')) === Object.values(retained)[0]
      );
    }, 'real exact cross-listing encrypted download');
    assert.deepEqual(await evaluate(storage), retained);
    assert.equal(await evaluate(`sessionStorage.getItem(${JSON.stringify(legacyKey)})`), legacyRaw);
    assert.deepEqual(await preview.inspect(), firstLedger);
    checks.push(
      'Cross-listing UI exports exact ciphertext after refusal without losing either record or creating a SQL request.',
    );
    const dialogsBeforeReturn = dialogs.length;
    await click('Open retained original workspace');
    await until(
      () =>
        evaluate(`location.pathname===${JSON.stringify('/listings/' + id(100) + '/successor')}`),
      'real verified retained listing navigation',
    );
    await until(
      () => evaluate(pendingVisible),
      'real original recovery controls after explicit return',
    );
    assert.deepEqual(await evaluate(storage), retained);
    assert.equal(await evaluate(`sessionStorage.getItem(${JSON.stringify(legacyKey)})`), legacyRaw);
    assert.deepEqual(await preview.inspect(), firstLedger);
    assert.equal(
      dialogs.length,
      dialogsBeforeReturn,
      'Verified return must not trigger the leave-warning guard.',
    );
    checks.push(
      'Current-authorized explicit return opens the original listing workspace without replay, clearing or extra SQL mutation.',
    );
  }
  const before = preview.current;
  await preview.restart();
  assert.notEqual(preview.current.launcherPid, before.launcherPid);
  assert.notEqual(preview.current.nextPid, before.nextPid);
  assert.notEqual(preview.current.signingFingerprint, before.signingFingerprint);
  await reload();
  await until(() => evaluate(pendingVisible), 'restored encrypted allocation after fresh process');
  assert.deepEqual(await evaluate(storage), retained);
  assert.equal(await preview.writes(), 0);
  checks.push(
    'Fresh launcher, Next and signed API restore the same original without generating or replaying an allocation.',
  );
  const deniedRepliesBefore = wire.filter((r) => r.status === 403).length;
  await preview.restart({ membershipRole: 'agent' });
  await reload();
  await until(async () => {
    const closed = await evaluate(
      '!!document.querySelector(\'section[aria-label="Private view closed"]\')',
    );
    const serverDenied =
      allocation === 'successor' &&
      (await evaluate(
        "document.querySelector('#successor-main h1')?.textContent === 'New draft unavailable' && !document.querySelector('section[aria-label=\"Retained listing allocation workspace\"]') && document.querySelectorAll('input,textarea,select').length === 0",
      ));
    return (
      (wire.filter((r) => r.status === 403).length > deniedRepliesBefore && closed) || serverDenied
    );
  }, 'settled current role denial in BFF or server-rendered resource boundary');
  assert.ok(!(await evaluate(visible)).includes(canary));
  assert.deepEqual(await evaluate(storage), retained);
  assert.equal(await preview.writes(), 0);
  checks.push(
    'Current SQL role loss refuses reopening and preserves encrypted original without a write.',
  );
  await preview.restart({ membershipRole: 'admin' });
  await reload();
  await until(() => evaluate(pendingVisible), 'restored current admin');
  assert.equal(await preview.writes(), 0);
  await click('Recover exact original with GET');
  await until(() => enabled('Open current draft for a fresh read'), 'exact receipt confirmed');
  assert.equal(Object.keys(await evaluate(storage)).length, 0);
  const final = await preview.inspect();
  assert.equal(final.count, firstLedger.count);
  assert.equal(final.requestCount, firstLedger.requestCount);
  assert.equal(final.receiptDigest, firstLedger.receiptDigest);
  assert.equal(final.writes, 0);
  checks.push(
    'Explicit GET confirms the exact allocation and releases its ciphertext, leaving immutable SQL unchanged with zero restart writes.',
  );
  await click('Open current draft for a fresh read');
  await until(
    () => evaluate("location.pathname.startsWith('/drafts/')"),
    'fresh current draft navigation',
  );
  checks.push(
    'Only the exact confirmed allocation enables navigation to a fresh current draft read.',
  );
  console.log(
    JSON.stringify({
      policy: 'owned-next-allocation-recovery-browser-v1',
      allocation,
      scenario,
      browser,
      tests: checks,
      networkInterceptionUsed: false,
      actualFileBackedPGlite: true,
      actualNextAndSignedApi: true,
      protection:
        process.platform === 'win32' ? 'windows-current-user-dpapi-v1' : 'owned-disposable-test-v1',
      gracefulProcessRestartVerified: true,
      explicitLegacyMigrationVerified: scenario === 'legacy',
      managedProviderVerified: false,
      nativeDeviceVerified: false,
      crashVerified: false,
    }),
  );
} finally {
  if (socket?.readyState === WebSocket.OPEN) {
    await send('Browser.close', {}, null).catch(() => {});
    socket.close();
  }
  for (const p of pending.values()) {
    clearTimeout(p.timer);
    p.reject(Error('Owned browser closed.'));
  }
  pending.clear();
  if (chrome && chrome.exitCode === null) {
    chrome.kill();
    await once(chrome, 'exit').catch(() => {});
  }
  await preview?.close();
  if (bundle) {
    await ownedLedgerRoot(bundle.root);
    await rm(bundle.root, { recursive: true, force: false });
  }
}
