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
import { id } from '../packages/api-client/tests/fixtures/reference-creation.mjs';
import { referenceRecoveryCatalogue } from '../apps/api/dev/reference-recovery-fixture.mjs';
import { command as creationFixture } from '../packages/api-client/tests/fixtures/reference-creation.mjs';
const startedAt = Date.now(),
  launcherResourceSamples = [];
const [author, scenario] = process.argv.slice(2);
assert.ok(
  process.argv.length === 4 &&
    ['admin', 'agent'].includes(author) &&
    ['new', 'legacy'].includes(scenario),
  'Explicit owned reference author/scenario required.',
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
const { buildReferenceCreationCommand } =
  await import('../apps/admin/lib/reference-creation-workspace.ts');
const { openReferenceCreationEntry } =
  await import('../apps/admin/lib/reference-creation-entry.ts');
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
    try {
      launcherResourceSamples.push(await rpc('resource-usage'));
    } catch {}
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
async function startWorker(membershipRole, referenceAssignment) {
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
      ...(referenceAssignment ? { referenceAssignment } : {}),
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
  "Object.fromEntries(Object.entries(sessionStorage).filter(([key])=>key.startsWith('realtor.sealed-recovery.v1:reference-creation:')))";
const visible = 'document.body.innerText';
const pendingVisible =
  "!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Recover original'&&!b.matches(':disabled'))";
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
    policy: 'owned-reference-creation-rehearsal-v1',
    referenceAuthor: author,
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
      current = await startWorker(controls.membershipRole, controls.referenceAssignment);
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
  const path = '/listings/new';
  // Only target metadata is seeded; SQL still contains no listing or predecessor.
  const identity = {
    instanceId: preview.current.instanceId,
    tenantId: id(1),
    actorId: id(author === 'agent' ? 11 : 10),
  };
  const targetMap = new Map();
  const targetStore = {
    getItem: (k) => targetMap.get(k) ?? null,
    setItem: (k, v) => targetMap.set(k, v),
    removeItem: (k) => targetMap.delete(k),
  };
  openReferenceCreationEntry(targetStore, identity, () => id(100));
  await send('Page.navigate', { url: preview.current.origin + '/settings' });
  await until(
    () =>
      evaluate(
        `location.origin===${JSON.stringify(preview.current.origin)} && document.readyState==='complete'`,
      ),
    'initial owned origin',
  );
  await evaluate(
    `(()=>{for(const [k,v] of ${JSON.stringify([...targetMap])})sessionStorage.setItem(k,v)})()`,
  );
  await send('Page.navigate', { url: preview.current.origin + path });
  const enabled = (label) =>
    evaluate(
      `!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.matches(':disabled'))`,
    );
  await until(
    () =>
      evaluate(
        '!!document.querySelector(\'section[aria-label="Reference creation workspace"] input[type=file]:not(:disabled)\')',
      ),
    'authorized reference form and custody',
  );
  assert.equal(await preview.writes(), 0);
  const initial = await preview.inspect();
  assert.equal(initial.count, 0);
  assert.equal(initial.draftCount, 0);
  assert.equal(initial.listingCount, 0);
  assert.equal(initial.revisionCount, 0);
  checks.push(
    'Current signed ' +
      author +
      ' author opens a genuinely absent creation target and current catalogue without a listing, predecessor or business write.',
  );
  const canary = 'PRIVATE_CREATION541_CANARY';
  if (scenario === 'legacy') {
    const scope = {
        instanceId: preview.current.instanceId,
        tenantId: id(1),
        actorId: id(author === 'agent' ? 11 : 10),
        listingId: id(100),
      },
      map = new Map();
    const local = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    };
    const cat = referenceRecoveryCatalogue('2'),
      base = structuredClone(creationFixture(100, 541001, cat));
    const { policy, ...raw } = base;
    const c = buildReferenceCreationCommand(
      { ...raw, content: { ...raw.content, title: canary } },
      cat,
    );
    openReferenceCreationEntry(local, identity, () => id(100)).session.retain(c, cat);
    await evaluate(
      `(()=>{for(const [k,v] of ${JSON.stringify([...map])})sessionStorage.setItem(k,v)})()`,
    );
    // Explicit compatibility fixture: simulate the previous plaintext client's lost committed
    // request through the actual Next BFF, before testing the replacement migration screen.
    const status = await evaluate(
      `(async()=>{const r=await fetch(${JSON.stringify('/api/staff/listings/' + c.listingId + '/reference-creation-operations/' + c.operationId)},{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json','X-Preview-Instance':${JSON.stringify(scope.instanceId)},'X-Reference-Actor':${JSON.stringify(scope.actorId)},'X-Reference-Tenant':${JSON.stringify(scope.tenantId)}},body:${JSON.stringify(JSON.stringify(c))}});await r.body?.cancel();return r.status})()`,
    );
    assert.equal(status, 502);
    const beforeMigration = await preview.inspect();
    assert.equal(beforeMigration.count, 1);
    assert.equal(beforeMigration.currentCatalogueVersion, '3');
    await reload();
    await until(() => enabled('Encrypt retained legacy original'), 'explicit historical migration');
    assert.ok(!(await evaluate(visible)).includes(canary));
    await click('Encrypt retained legacy original');
    await until(() => evaluate(pendingVisible), 'historical encrypted original');
    assert.equal(
      await evaluate(
        "Object.entries(sessionStorage).filter(([k,v])=>k.startsWith('synthetic-reference-creation-workspace-v1:')&&JSON.parse(v).original!==null).length",
      ),
      0,
    );
    assert.deepEqual(await preview.inspect(), beforeMigration);
    checks.push(
      'An explicit previous-client compatibility request commits catalogue2 then loses its reply; migration under current3 verifies the entire historical plaintext original before known legacy removal and sends no additional SQL request.',
    );
  } else {
    for (const [label, text] of [
      ['Listing slug', 'owned-creation541-' + author],
      ['Title', canary],
    ]) {
      assert.equal(
        await evaluate(
          `(()=>{const l=[...document.querySelectorAll('label')].find(l=>l.textContent.trim()===${JSON.stringify(label)}),e=l?.querySelector('input');if(!e)return false;e.focus();return true})()`,
        ),
        true,
      );
      await send('Input.insertText', { text });
    }
    assert.equal(
      await evaluate(
        "(()=>{const l=[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Create with these explicit facts')),e=l?.querySelector('input');if(!e)return false;e.click();return true})()",
      ),
      true,
    );
    await click('Review creation');
    await until(() => enabled('Send reviewed creation'), 'memory-only review');
    assert.equal(Object.keys(await evaluate(storage)).length, 0);
    assert.deepEqual(await preview.inspect(), initial);
    await click('Send reviewed creation');
    checks.push(
      'Review remains in memory with no SQL mutation until explicit send and complete encrypted original readback.',
    );
  }
  await until(
    () => wire.some((r) => /reference-creation-operations/.test(r.path) && r.status === 502),
    'committed malformed reference reply',
  );
  await until(() => evaluate(pendingVisible), 'uncertain reference original');
  const retained = await evaluate(storage),
    envelope = JSON.parse(Object.values(retained)[0]);
  assert.equal(Object.keys(retained).length, 1);
  assert.equal(envelope.kind, 'reference-creation');
  assert.ok(!JSON.stringify(retained).includes(canary));
  const committed = await preview.inspect();
  assert.equal(committed.count, 1);
  assert.equal(committed.requestCount, 1);
  assert.equal(committed.resultCount, 1);
  assert.equal(committed.draftCount, 1);
  assert.equal(committed.listingCount, 1);
  assert.equal(committed.revisionCount, 1);
  assert.equal(committed.writes, 1);
  assert.deepEqual(committed.catalogueVersions, ['1', '2', '3']);
  assert.equal(committed.currentCatalogueVersion, '3');
  checks.push(
    'Exactly one reference creation POST commits one base request/result and composite reference receipt; lost reply retains complete ciphertext.',
  );
  const downloads = join(bundle.root, 'creation-downloads');
  await mkdir(downloads);
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads }, null);
  await until(() => enabled('Save encrypted recovery file'), 'bounded encrypted export');
  await click('Save encrypted recovery file');
  let exported;
  await until(async () => {
    const names = (await readdir(downloads)).filter((n) => n.endsWith('.json'));
    if (names.length !== 1) return false;
    exported = join(downloads, names[0]);
    return (await readFile(exported, 'utf8')) === Object.values(retained)[0];
  }, 'exact encrypted original file bytes');
  const before = preview.current;
  await send('Target.closeTarget', { targetId: target }, null);
  await preview.restart();
  assert.notEqual(preview.current.launcherPid, before.launcherPid);
  assert.notEqual(preview.current.nextPid, before.nextPid);
  assert.notEqual(preview.current.signingFingerprint, before.signingFingerprint);
  assert.equal(preview.current.instanceId, before.instanceId);
  target = (await send('Target.createTarget', { url: 'about:blank' }, null)).targetId;
  session = (await send('Target.attachToTarget', { targetId: target, flatten: true }, null))
    .sessionId;
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Page.navigate', { url: preview.current.origin + path });
  await until(
    () =>
      evaluate(
        '!!document.querySelector(\'section[aria-label="Reference creation workspace"] input[type=file]:not(:disabled)\')',
      ),
    'fresh empty tab current authority',
  );
  assert.equal(Object.keys(await evaluate(storage)).length, 0);
  assert.equal(await preview.writes(), 0);
  const fileNode = await evaluate(
    "(()=>{const e=document.querySelector('input[type=file]');if(!e)return null;return true})()",
  );
  assert.equal(fileNode, true);
  await send('DOM.enable');
  const doc = await send('DOM.getDocument');
  const node = await send('DOM.querySelector', {
    nodeId: doc.root.nodeId,
    selector: 'input[type=file]',
  });
  await send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [exported] });
  await until(() => evaluate(pendingVisible), 'restored file after tab and process closure');
  assert.deepEqual(await evaluate(storage), retained);
  assert.equal(await preview.writes(), 0);
  const reopened = await preview.inspect();
  assert.equal(reopened.receiptDigest, committed.receiptDigest);
  assert.equal(reopened.count, 1);
  checks.push(
    'Exact ciphertext file restores after closing the tab and replacing launcher, Next, signed API/JWKS and file-backed SQL processes; stable protected custody and immutable receipts remain unchanged without replay.',
  );
  await preview.restart({ membershipRole: 'customer' });
  await reload();
  await until(
    () =>
      evaluate(
        "document.querySelector('#creation-main [role=alert]')?.textContent.includes('Reference creation is unavailable.') && document.querySelectorAll('input,textarea,select').length===0 && !document.body.innerText.includes('PRIVATE_CREATION541_CANARY')",
      ),
    'current staff role refusal',
  );
  assert.deepEqual(await evaluate(storage), retained);
  assert.equal(await preview.writes(), 0);
  assert.equal((await preview.inspect()).receiptDigest, committed.receiptDigest);
  checks.push(
    'Current SQL membership loss denies private original rendering after a full process restart; ciphertext and immutable SQL remain preserved with zero writes.',
  );
  await preview.restart({ membershipRole: author });
  await reload();
  await until(() => evaluate(pendingVisible), 'restored current author');
  assert.deepEqual(await evaluate(storage), retained);
  assert.equal(await preview.writes(), 0);
  if (author === 'agent') {
    await preview.restart({ referenceAssignment: 'other-agent' });
    await reload();
    await until(
      () =>
        evaluate(
          "!document.body.innerText.includes('PRIVATE_CREATION541_CANARY') && !document.querySelector('section[aria-label=\"Reference creation workspace\"] fieldset:not(:disabled)') && [...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Retry loading original'&&!b.matches(':disabled'))",
        ),
      'current assignment refusal',
    );
    assert.deepEqual(await evaluate(storage), retained);
    assert.equal(await preview.writes(), 0);
    assert.equal((await preview.inspect()).receiptDigest, committed.receiptDigest);
    await preview.restart({ referenceAssignment: 'author' });
    await reload();
    await until(() => evaluate(pendingVisible), 'restored assigned agent');
    checks.push(
      'Guarded SQL reassignment removes current agent resource access across fresh processes; restoring assignment permits exact recovery while immutable receipts, revision attributes and public pointer remain unchanged.',
    );
  }
  await click('Recover original');
  await until(
    () => enabled('Finish and open current draft'),
    'exact historical composite receipt confirmed',
  );
  assert.equal(Object.keys(await evaluate(storage)).length, 0);
  const final = await preview.inspect();
  assert.equal(final.receiptDigest, committed.receiptDigest);
  assert.equal(final.count, 1);
  assert.equal(final.requestCount, 1);
  assert.equal(final.writes, 0);
  checks.push(
    'Explicit recovery uses the exact historical composite GET receipt and releases only its matching ciphertext without a second business POST or changing requests, results, revision attributes or public pointer.',
  );
  await click('Finish and open current draft');
  await until(
    () => evaluate("location.pathname.startsWith('/drafts/')"),
    'fresh current draft handoff',
  );
  checks.push('Only confirmed exact receipt enables a fresh current draft handoff.');
  launcherResourceSamples.push(await rpc('resource-usage'));
  console.log(
    JSON.stringify({
      policy: 'owned-next-reference-creation-recovery-browser-v1',
      author,
      scenario,
      durationMsBeforeTeardown: Date.now() - startedAt,
      launcherResourceSamples,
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
