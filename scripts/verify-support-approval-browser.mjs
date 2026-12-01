/** Actual owned Chromium + unproxied Next/API/file-backed SQL held approval rehearsal. Synthetic only. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { access, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeOwnedSettingsRecovery } from './settings-recovery-preview.mjs';
import { ownedLedgerRoot } from '../apps/api/dev/recovery-ledger-preview.mjs';
import { ledgerTestProtection } from '../apps/admin/tests/helpers/recovery-ledger-protection.mjs';
import { randomBytes } from 'node:crypto';
const mode = process.argv[2];
assert.ok(
  process.argv.length === 3 &&
    ['logout', 'expiry', 'operator-expiry', 'operator-directory', 'operator-revoke'].includes(mode),
  'Choose one owned support case.',
);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 45000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await pause(100);
  }
  if (socket?.readyState === WebSocket.OPEN && session) {
    try {
      console.error(
        JSON.stringify({
          phase: label,
          text: await evaluate('document.body.innerText'),
          wire: wire.slice(-16),
          credentialExpiresAt: preview?.current?.companyCredentialExpiresAt,
          now: Date.now(),
          authorityDiagnostics: [
            ...authorityDiagnostics,
            { process: processNumber, entries: await rpc('authority-diagnostics') },
          ],
        }),
      );
    } catch {}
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
let processNumber = 0;
const authorityDiagnostics = [];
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
    authorityDiagnostics.push({
      process: processNumber,
      entries: await rpc('authority-diagnostics'),
    });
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
  processNumber++;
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
  "Object.fromEntries(Object.entries(sessionStorage).filter(([key])=>key.startsWith('realtor.sealed-recovery.v1:support-consent:')))";
const visible = 'document.body.innerText';
const pendingVisible = "document.body.innerText.includes('Approval outcome needs confirmation')";
async function click(label) {
  assert.equal(
    await evaluate(
      `(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)});if(!b||b.disabled)return false;b.click();return true;})()`,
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
async function verifyOperatorDirectoryExpiry(browser, canary) {
  const shown = '!!document.querySelector(\'ul[aria-label="Company status directory"]\')';
  const ready =
    "!![...document.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith('Grant UUID'))?.querySelector('input:not(:disabled)')";
  await until(
    async () =>
      (await evaluate(visible)).includes(canary) &&
      Object.keys(await evaluate(storage)).length === 0,
    'approval acknowledged before directory rehearsal',
  );
  const directoryReloads = [];
  async function readyDocument(label) {
    await until(
      () =>
        evaluate(
          ready +
            " || document.body.innerText.includes('Support preview unavailable') || document.body.innerText.includes('Support access closed')",
        ),
      label + ' resolved render',
    );
    const freshReload = await evaluate(
      "document.body.innerText.includes('Support preview unavailable') || document.body.innerText.includes('Support access closed')",
    );
    if (freshReload) await reload();
    directoryReloads.push({ label, freshReload });
    await until(() => evaluate(ready), label);
  }
  const original = await preview.inspect();
  assert.equal(original.count, 1);
  assert.equal(original.writes, 1);
  assert.deepEqual(original.audits, [{ kind: 'approved', count: 1 }]);
  await click('Read company status directory');
  await until(() => evaluate(shown), 'bounded owned directory displayed');
  await until(
    async () => !(await evaluate(shown)),
    '15-second directory observation expires',
    20000,
  );
  checks.push(
    'The signed SQL directory displays only for its bounded 15-second observation, even while the operator credential remains current.',
  );
  await until(
    () => Date.now() >= preview.current.operatorCredentialExpiresAt - 2500,
    'directory read near real operator expiry',
    100000,
  );
  await click('Read company status directory');
  await until(() => evaluate(shown), 'directory displayed under remaining short credential');
  assert.ok(Date.now() < preview.current.operatorCredentialExpiresAt);
  await until(
    () => Date.now() >= preview.current.operatorCredentialExpiresAt,
    'actual directory credential expiry',
    5000,
  );
  await until(
    async () => !(await evaluate(shown)),
    'idle directory removed at signed credential expiry',
  );
  await click('Read company status directory');
  await until(
    () => evaluate("document.body.innerText.includes('Support access closed')"),
    'expired directory read denied',
  );
  assert.ok(wire.some((r) => r.path === '/api/support-preview/operator' && r.status === 401));
  assert.equal((await preview.inspect()).receiptDigest, original.receiptDigest);
  checks.push(
    'A directory read near actual operator credential expiry clears at that expiry; an expired request returns 401 without granting summary access or altering consent.',
  );
  launchOptions.operatorCredentialLifetimeSeconds = 45;
  const prior = preview.current;
  await preview.restart();
  assert.notEqual(preview.current.signingFingerprint, prior.signingFingerprint);
  assert.equal(preview.current.instanceId, prior.instanceId);
  await reload();
  await readyDocument('fresh directory document');
  await until(
    () => Date.now() >= preview.current.operatorCredentialExpiresAt - 2500,
    'held directory pre-expiry window',
    60000,
  );
  assert.equal((await rpc('arm-operator-reply')).armed, true);
  await click('Read company status directory');
  await until(
    async () => (await rpc('operator-reply-held')).held,
    'actual successful directory held',
    5000,
  );
  assert.ok(Date.now() < preview.current.operatorCredentialExpiresAt);
  await until(
    () => Date.now() >= preview.current.operatorCredentialExpiresAt + 100,
    'directory response held across signed expiry',
    5000,
  );
  assert.equal((await rpc('release-operator-reply')).released, true);
  await until(
    () => wire.some((r) => r.path === '/api/support-preview/operator' && r.status === 403),
    'expired held directory refused at Node release',
  );
  assert.equal(await evaluate(shown), false);
  assert.equal((await preview.inspect()).receiptDigest, original.receiptDigest);
  checks.push(
    'A successful SQL directory held across actual credential expiry is refused at Node release with 403; no directory rows render.',
  );
  delete launchOptions.operatorCredentialLifetimeSeconds;
  await preview.restart();
  await reload();
  await readyDocument('fresh directory recovery document');
  await click('Read company status directory');
  await until(() => evaluate(shown), 'fresh signed operator directory');
  const final = await preview.inspect();
  assert.equal(final.count, 1);
  assert.equal(final.writes, 0);
  assert.equal(final.receiptDigest, original.receiptDigest);
  assert.deepEqual(final.audits, [{ kind: 'approved', count: 1 }]);
  checks.push(
    'Fresh API/Next processes and signing keys restore bounded directory access while the original approval and sole approval audit remain unchanged; no summary-read audit or approval replay is created.',
  );
  console.log(
    JSON.stringify({
      policy: 'owned-operator-directory-expiry-browser-v1',
      authorityDiagnostics: [
        ...authorityDiagnostics,
        { process: processNumber, entries: await rpc('authority-diagnostics') },
      ],
      mode,
      directoryReloads,
      browser,
      tests: checks,
      networkInterceptionUsed: false,
      clockSubstitutionUsed: false,
      actualFileBackedPGlite: true,
      actualNextAndSignedApi: true,
      operatorCredentialExpiryVerified: true,
      directoryExpiryVerified: true,
      approvalRows: 1,
      approvalAudits: 1,
      summaryReadAudits: 0,
      recoveryApprovalPosts: 0,
      originalDigestBeforeAndAfter: original.receiptDigest,
      wire,
      protection:
        process.platform === 'win32' ? 'windows-current-user-dpapi-v1' : 'owned-disposable-test-v1',
      managedProviderVerified: false,
      nativeDeviceVerified: false,
      concurrentRevocationVerified: false,
      finalSocketReleaseVerified: false,
    }),
  );
}

async function verifyBufferedOperatorRevocation(browser, canary) {
  const counts = "document.body.innerText.includes('Company support counts')";
  await until(
    async () =>
      (await evaluate(visible)).includes(canary) &&
      Object.keys(await evaluate(storage)).length === 0,
    'approval acknowledged before buffered transport test',
  );
  const grant = await evaluate(
    "[...document.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith('Grant UUID')).querySelector('input').value",
  );
  const read = `fetch('/api/support-preview/company?grant='+${JSON.stringify(grant)}, {headers:{'x-preview-instance':${JSON.stringify(preview.current.instanceId)}}}).then(async r=>({status:r.status,body:await r.json()}))`;
  const before = await evaluate(read);
  assert.equal(before.status, 200);
  assert.equal((await rpc('arm-buffered-operator')).armed, true);
  await click('Read audited support counts');
  await until(
    async () => !!(await rpc('buffered-operator-held')),
    'complete successful upstream body held in owned relay',
  );
  const buffered = await rpc('buffered-operator-held');
  assert.equal(buffered.upstreamStatus, 200);
  assert.equal(buffered.originalApiNodeReleaseCompleted, true);
  assert.ok(buffered.bodyBytes > 0);
  const revoked = await evaluate(
    `fetch('/api/support-preview/company',{method:'POST',headers:{'content-type':'application/json','x-preview-instance':${JSON.stringify(preview.current.instanceId)}},body:JSON.stringify({grantId:${JSON.stringify(grant)},action:'revoke',command:{}})}).then(async r=>({status:r.status,body:await r.json()}))`,
  );
  assert.equal(revoked.status, 200);
  assert.equal(revoked.body.state.current.available, false);
  assert.ok(revoked.body.state.current.revokedAt);
  assert.deepEqual(revoked.body.state.original, before.body.state.original);
  assert.ok(Date.now() < preview.current.operatorCredentialExpiresAt);
  assert.ok(Date.now() < before.body.state.original.expiresAt);
  assert.equal((await rpc('release-buffered-operator')).released, true);
  await until(
    () =>
      evaluate(
        "document.body.innerText.includes('Company support counts') || document.body.innerText.includes('Support access closed')",
      ),
    'buffered reply resolved after committed revocation',
  );
  const status = wire.filter((r) => r.path === '/api/support-preview/operator').at(-1)?.status;
  console.log(
    JSON.stringify({
      phase: 'downstream-revocation-observed',
      buffered,
      operatorStatus: status,
      countsRendered: await evaluate(counts),
      revocationCommittedBeforeForward: true,
      originalUnchanged: true,
    }),
  );
  assert.equal(
    status,
    403,
    'Next must reject private summary captured before the committed revocation.',
  );
  assert.equal(await evaluate(counts), false);
  const final = await preview.inspect();
  assert.equal(final.count, 1);
  assert.equal(final.writes, 1);
  assert.deepEqual(final.audits, [
    { kind: 'approved', count: 1 },
    { kind: 'revoked', count: 1 },
    { kind: 'support_summary_read', count: 1 },
  ]);
  console.log(
    JSON.stringify({
      policy: 'owned-buffered-support-revocation-browser-v1',
      browser,
      mode,
      tests: [
        'Complete successful API body is held after the original API Node guard releases it.',
        'Company revocation commits while both credential and original consent deadlines are current.',
        'Next rejects the stale summary with 403 without rendering counts or issuing another audited summary read.',
      ],
      ownedBufferingRelayUsed: true,
      browserNetworkInterceptionUsed: false,
      clockSubstitutionUsed: false,
      actualNextAndSignedApi: true,
      actualFileBackedPGlite: true,
      originalApprovalUnchanged: true,
      approvalRows: 1,
      approvalAudits: 1,
      revocationAudits: 1,
      summaryReadAudits: 1,
      downstreamAuthorityRecheckVerified: true,
      downstreamSocketAtomicityClaimed: false,
      managedProviderVerified: false,
      nativeDeviceVerified: false,
      realPostgresConcurrentRevocationVerified: false,
      wire,
    }),
  );
}

async function verifyOperatorExpiry(browser, canary) {
  const counts = "document.body.innerText.includes('Company support counts')";
  await until(
    async () =>
      (await evaluate(visible)).includes(canary) &&
      Object.keys(await evaluate(storage)).length === 0,
    'approval acknowledged and matching ciphertext released',
  );
  const grant = await evaluate(
    "[...document.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith('Grant UUID')).querySelector('input').value",
  );
  const original = await preview.inspect();
  assert.equal(original.count, 1);
  assert.equal(original.writes, 1);
  assert.deepEqual(original.audits, [{ kind: 'approved', count: 1 }]);
  await click('Read audited support counts');
  await until(() => evaluate(counts), 'first actual audited operator summary');
  assert.ok(
    (await evaluate(visible)).includes(
      new Date(preview.current.operatorCredentialExpiresAt).toISOString(),
    ),
    'summary display bound to actual operator JWT expiry',
  );
  await until(
    () => Date.now() >= preview.current.operatorCredentialExpiresAt,
    'actual idle operator expiry',
    100000,
  );
  await until(async () => !(await evaluate(counts)), 'expired idle operator counts cleared');
  await click('Read audited support counts');
  await until(
    () => evaluate("document.body.innerText.includes('Support access closed')"),
    'expired operator request closes view',
  );
  assert.ok(wire.some((r) => r.path === '/api/support-preview/operator' && r.status === 401));
  assert.equal((await preview.inspect()).receiptDigest, original.receiptDigest);
  const afterIdle = await preview.inspect();
  assert.deepEqual(afterIdle.audits, [
    { kind: 'approved', count: 1 },
    { kind: 'support_summary_read', count: 1 },
  ]);
  checks.push(
    'Actual signed operator credential expiry clears an idle support summary; the expired read returns 401 without another SQL read audit or changing the grant.',
  );

  launchOptions.operatorCredentialLifetimeSeconds = 45;
  const previous = preview.current;
  await preview.restart();
  assert.notEqual(preview.current.signingFingerprint, previous.signingFingerprint);
  assert.equal(preview.current.instanceId, previous.instanceId);
  await reload();
  await until(
    () =>
      evaluate(
        "!![...document.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith('Grant UUID'))?.querySelector('input:not(:disabled)')",
      ),
    'fresh authorized company form',
  );
  assert.equal(
    await evaluate(
      `(()=>{const e=[...document.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith('Grant UUID')).querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(grant)});e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`,
    ),
    true,
  );
  await until(
    () => Date.now() >= preview.current.operatorCredentialExpiresAt - 2500,
    'short pre-expiry operator window',
    60000,
  );
  assert.equal((await rpc('arm-operator-reply')).armed, true);
  await click('Read audited support counts');
  await until(
    async () => (await rpc('operator-reply-held')).held,
    'successful signed SQL operator summary held',
    5000,
  );
  assert.ok(
    Date.now() < preview.current.operatorCredentialExpiresAt,
    'SQL read completed before operator expiry',
  );
  assert.deepEqual((await preview.inspect()).audits, [
    { kind: 'approved', count: 1 },
    { kind: 'support_summary_read', count: 2 },
  ]);
  await until(
    () => Date.now() >= preview.current.operatorCredentialExpiresAt + 100,
    'operator expiry while summary response held',
    5000,
  );
  assert.equal((await rpc('release-operator-reply')).released, true);
  await until(
    () => wire.some((r) => r.path === '/api/support-preview/operator' && r.status === 403),
    'expired buffered summary refused at Node release',
  );
  assert.equal(await evaluate(counts), false);
  assert.equal((await preview.inspect()).receiptDigest, original.receiptDigest);
  assert.equal(await preview.writes(), 0);
  checks.push(
    'A successful signed SQL summary held across actual operator expiry is refused at Node release with 403; no counts render, and the committed access audit remains recorded.',
  );

  delete launchOptions.operatorCredentialLifetimeSeconds;
  await preview.restart();
  await reload();
  await until(
    () =>
      evaluate(
        "!![...document.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith('Grant UUID'))?.querySelector('input:not(:disabled)')",
      ),
    'fresh operator recovery document',
  );
  await evaluate(
    `(()=>{const e=[...document.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith('Grant UUID')).querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(grant)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
  );
  await click('Read audited support counts');
  await until(() => evaluate(counts), 'fresh signed operator reads unchanged grant');
  const final = await preview.inspect();
  assert.equal(final.receiptDigest, original.receiptDigest);
  assert.equal(final.count, 1);
  assert.equal(final.writes, 0);
  assert.deepEqual(final.audits, [
    { kind: 'approved', count: 1 },
    { kind: 'support_summary_read', count: 3 },
  ]);
  checks.push(
    'Fresh signing keys and API/Next processes read the same original grant with zero approval writes; three actual summary reads have three durable access audits.',
  );
  console.log(
    JSON.stringify({
      policy: 'owned-operator-expiry-browser-v1',
      authorityDiagnostics: [
        ...authorityDiagnostics,
        { process: processNumber, entries: await rpc('authority-diagnostics') },
      ],
      mode,
      browser,
      tests: checks,
      networkInterceptionUsed: false,
      clockSubstitutionUsed: false,
      actualFileBackedPGlite: true,
      actualNextAndSignedApi: true,
      operatorCredentialExpiryVerified: true,
      approvalRows: 1,
      approvalAudits: 1,
      summaryReadAudits: 3,
      recoveryApprovalPosts: 0,
      originalDigestBeforeAndAfter: original.receiptDigest,
      wire,
      protection:
        process.platform === 'win32' ? 'windows-current-user-dpapi-v1' : 'owned-disposable-test-v1',
      managedProviderVerified: false,
      nativeDeviceVerified: false,
      concurrentRevocationVerified: false,
      directoryExpiryVerified: false,
      finalSocketReleaseVerified: false,
    }),
  );
}

try {
  const testWrappingKey =
    process.platform === 'win32' ? undefined : randomBytes(32).toString('hex');
  const custodyOptions = ledgerTestProtection(testWrappingKey);
  bundle = await initializeOwnedSettingsRecovery(custodyOptions);
  launchOptions = {
    ...bundle,
    policy: 'owned-support-rehearsal-v1',
    port: await port(),
    holdFirstSupportReply: ['logout', 'expiry'].includes(mode),
    bufferOperatorTransport: mode === 'operator-revoke',
    operatorCredentialLifetimeSeconds: mode.startsWith('operator-') ? 90 : undefined,
    companyCredentialLifetimeSeconds: mode === 'expiry' ? 45 : undefined,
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
      void send('Page.handleJavaScriptDialog', { accept: true }, m.sessionId).catch(() => {});
    } else if (m.method === 'Network.responseReceived') {
      const u = new URL(m.params.response.url);
      if (u.origin === preview.current.origin && u.pathname.startsWith('/api/'))
        wire.push({ path: u.pathname, status: m.params.response.status });
    }
  });
  const browser = (await send('Browser.getVersion', {}, undefined)).product,
    target = (await send('Target.createTarget', { url: 'about:blank' }, undefined)).targetId;
  session = (await send('Target.attachToTarget', { targetId: target, flatten: true }, undefined))
    .sessionId;
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Page.navigate', { url: preview.current.origin + '/support' });
  await until(
    () => evaluate("location.pathname==='/support' && document.readyState==='complete'"),
    'support document',
  );
  await until(
    () =>
      evaluate(
        "!![...document.querySelectorAll('label')].find(l=>l.textContent.startsWith('Named operator UUID'))?.querySelector('input:not(:disabled)') || document.body.innerText.includes('Support preview unavailable') || document.body.innerText.includes('Support access closed')",
      ),
    'resolved initial support render',
  );
  const initialUnavailableReload = await evaluate(
    "document.body.innerText.includes('Support preview unavailable') || document.body.innerText.includes('Support access closed')",
  );
  if (initialUnavailableReload) await reload();
  await until(
    () =>
      evaluate(
        "!![...document.querySelectorAll('label')].find(l=>l.textContent.startsWith('Named operator UUID'))?.querySelector('input:not(:disabled)')",
      ),
    'fresh authorized support form',
  );
  const canary = 'PRIVATE_OWNED_SUPPORT500_CANARY';
  assert.equal(
    await evaluate(
      `(()=>{for(const [label,value] of [['Named operator UUID','00000000-0000-4000-8000-000000000080'],['Reason',${JSON.stringify(canary)}]]){const l=[...document.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith(label)),e=l?.querySelector('input,textarea');if(!e)return false;Object.getOwnPropertyDescriptor(e instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));}return true;})()`,
    ),
    true,
  );
  await evaluate(
    `document.querySelector('section[aria-label="Company admin consent"] fieldset input[type=checkbox]').click()`,
  );
  await until(
    () =>
      evaluate(
        "!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Approve limited support'&&!b.disabled)",
      ),
    'approve enabled',
  );
  await click('Approve limited support');
  if (mode === 'operator-revoke') {
    await verifyBufferedOperatorRevocation(browser, canary);
  } else if (mode === 'operator-directory') {
    await verifyOperatorDirectoryExpiry(browser, canary);
  } else if (mode === 'operator-expiry') {
    await verifyOperatorExpiry(browser, canary);
  } else {
    await until(
      async () => (await rpc('support-reply-held')).held,
      'committed approval response held',
    );
    const retained = await evaluate(storage);
    assert.equal(Object.keys(retained).length, 1);
    assert.ok(!JSON.stringify(retained).includes(canary));
    const envelope = JSON.parse(Object.values(retained)[0]);
    assert.equal(envelope.kind, 'support-consent');
    const firstLedger = await preview.inspect();
    assert.equal(firstLedger.count, 1);
    assert.equal(firstLedger.writes, 1);
    assert.deepEqual(firstLedger.audits, [{ kind: 'approved', count: 1 }]);
    checks.push(
      'Actual signed approval POST committed one SQL grant/audit while the success reply was held; ciphertext was retained before dispatch.',
    );
    if (mode === 'logout')
      await evaluate(
        "(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signing-out'});c.close()})()",
      );
    await until(
      () => evaluate("document.body.innerText.includes('Support access closed')"),
      'closed support access',
      70000,
    );
    if (mode === 'expiry') {
      await until(
        () => Date.now() >= preview.current.companyCredentialExpiresAt,
        'actual signed credential expiry',
      );
      assert.equal(
        await evaluate(
          `fetch('/api/support-preview/company/lease',{headers:{'x-preview-instance':${JSON.stringify(preview.current.instanceId)}},credentials:'omit',cache:'no-store'}).then(r=>r.status)`,
        ),
        403,
      );
      assert.ok(
        wire.some((r) => r.path === '/api/support-preview/company/lease' && r.status === 403),
        'actual expired signed credential refused by unproxied lease BFF',
      );
    }
    assert.equal(await evaluate("!!document.querySelector('textarea')"), false);
    assert.deepEqual(await evaluate(storage), retained);
    assert.ok(!(await evaluate(visible)).includes(canary));
    assert.equal((await rpc('release-support-reply')).released, true);
    await pause(200);
    assert.deepEqual(await evaluate(storage), retained);
    assert.ok((await evaluate(visible)).includes('Support access closed'));
    assert.ok(
      !wire.some((r) => r.path === '/api/support-preview/company' && r.status === 200),
      'held POST success was not delivered to closed browser work',
    );
    assert.equal((await preview.inspect()).receiptDigest, firstLedger.receiptDigest);
    checks.push(
      mode === 'expiry'
        ? 'Actual signed company credential expiry closes idle private work and withholds the committed acknowledgement while preserving its exact envelope.'
        : 'Logout notification closes private work before release of the actual committed approval acknowledgement; the exact envelope is preserved.',
    );
    const old = preview.current;
    delete launchOptions.companyCredentialLifetimeSeconds;
    await preview.restart();
    assert.notEqual(preview.current.signingFingerprint, old.signingFingerprint);
    assert.equal(preview.current.instanceId, old.instanceId);
    await reload();
    const postRestartUnavailableReload = await evaluate(
      "document.body.innerText.includes('Support preview unavailable') || document.body.innerText.includes('Support access closed')",
    );
    if (postRestartUnavailableReload) await reload();
    try {
      await until(
        () => evaluate(pendingVisible),
        'same tab original restored under fresh signed admin',
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          phase: 'restored-recovery',
          text: await evaluate(visible),
          wire: wire.slice(-16),
          currentExpiry: preview.current.companyCredentialExpiresAt,
          now: Date.now(),
          capsules: Object.keys(await evaluate(storage)).length,
        }),
      );
      throw error;
    }
    assert.deepEqual(await evaluate(storage), retained);
    assert.equal(await preview.writes(), 0);
    await click('Read original approval');
    await until(
      async () =>
        !(await evaluate(pendingVisible)) && Object.keys(await evaluate(storage)).length === 0,
      'matching original confirmed and released',
    );
    const after = await preview.inspect();
    assert.equal(after.count, 1);
    assert.equal(after.writes, 0);
    assert.equal(after.receiptDigest, firstLedger.receiptDigest);
    assert.deepEqual(after.audits, [{ kind: 'approved', count: 1 }]);
    assert.ok((await evaluate(visible)).includes(canary));
    checks.push(
      'Fresh API/Next processes and signing keys recover the identical committed SQL original/expiry by GET, release only its matching envelope and send zero replay approvals.',
    );
    const evidence = {
      policy: 'owned-support-approval-ack-browser-v1',
      authorityDiagnostics: [
        ...authorityDiagnostics,
        { process: processNumber, entries: await rpc('authority-diagnostics') },
      ],
      initialUnavailableReload,
      postRestartUnavailableReload,
      mode,
      browser,
      tests: checks,
      networkInterceptionUsed: false,
      actualFileBackedPGlite: true,
      actualNextAndSignedApi: true,
      companyCredentialExpiryVerified: mode === 'expiry',
      logoutNotificationVerified: mode === 'logout',
      approvalRows: 1,
      approvalAudits: 1,
      initialApprovalPosts: 1,
      recoveryApprovalPosts: 0,
      originalDigestBeforeAndAfter: firstLedger.receiptDigest,
      wire,
      protection:
        process.platform === 'win32' ? 'windows-current-user-dpapi-v1' : 'owned-disposable-test-v1',
      managedProviderVerified: false,
      nativeDeviceVerified: false,
      concurrentRevocationVerified: false,
      powerLossOrCrashVerified: false,
      closedTabRestoreVerified: false,
    };
    console.log(JSON.stringify(evidence));
  }
} catch (error) {
  try {
    console.error(
      JSON.stringify({
        phase: 'owned-browser-failed',
        authorityDiagnostics: [
          ...authorityDiagnostics,
          { process: processNumber, entries: worker ? await rpc('authority-diagnostics') : [] },
        ],
        wire: wire.slice(-16),
      }),
    );
  } catch {}
  throw error;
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
