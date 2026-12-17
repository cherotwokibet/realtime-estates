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
import { id } from '../packages/api-client/tests/fixtures/reference-creation.mjs';
const startedAt = Date.now(),
  launcherResourceSamples = [];
const [author, action] = process.argv.slice(2);
assert.ok(
  process.argv.length === 4 &&
    author === 'admin' &&
    ['approve', 'reject', 'denial'].includes(action),
  'Explicit owned reference author/scenario required.',
);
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
const dialogs = [],
  expectedDialogs = [],
  unexpectedDialogs = [];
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
  "Object.fromEntries(Object.entries(sessionStorage).filter(([key])=>key.startsWith('realtor.sealed-recovery.v1:reference-transition:')))";
const visible = 'document.body.innerText';
const pendingVisible =
  "!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Check original result'&&!b.matches(':disabled'))";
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
    policy: 'owned-reference-review-media-rehearsal-v1',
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
      const accept = expectedDialogs.shift();
      if (accept === undefined) unexpectedDialogs.push(m.params.type);
      void send('Page.handleJavaScriptDialog', { accept: accept ?? false }, m.sessionId).catch(
        () => {},
      );
    } else if (m.method === 'Network.responseReceived') {
      const u = new URL(m.params.response.url);
      if (u.origin === preview.current.origin && u.pathname.startsWith('/api/'))
        wire.push({
          path: u.pathname,
          status: m.params.response.status,
          headers: Object.fromEntries(
            Object.entries(m.params.response.headers).filter(([k]) =>
              /^(content-|x-revision)/i.test(k),
            ),
          ),
        });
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
  const targetId = id(100),
    reviewer = true;
  const canary = 'PRIVATE_REVIEW550_REASON';
  const initial = await preview.inspect();
  assert.equal(initial.count, 1);
  const path = `/reviews/${targetId}/1/references/${initial.revisions[0].version}`;
  const scope = {
    instanceId: preview.current.instanceId,
    tenantId: id(1),
    actorId: id(10),
    listingId: targetId,
  };
  const imagesReady = () =>
    evaluate(
      "(()=>{const a=[...document.querySelectorAll('[aria-label=\"Verified review photos\"] img')];return a.length===4&&a.every(i=>i.complete&&i.naturalWidth===64&&i.naturalHeight===48&&i.src.startsWith('blob:'))})()",
    );
  const enabled = (label) =>
    evaluate(
      `!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.matches(':disabled'))`,
    );
  async function openReview() {
    await send('Page.navigate', { url: preview.current.origin + path });
    await until(imagesReady, 'four actual decoded private review images');
    await until(
      () => enabled('Approve saved review').then((v) => v === false),
      'fresh unchecked decision',
    );
  }
  async function reason(value) {
    await evaluate(
      "document.querySelector('textarea').focus();document.querySelector('textarea').select()",
    );
    await send('Input.insertText', { text: value });
  }
  async function attempt(task, accept) {
    const before = dialogs.length;
    expectedDialogs.push(accept);
    await task();
    await until(() => dialogs.length === before + 1, 'native reviewer leave/stay');
    assert.equal(dialogs.at(-1), 'beforeunload');
    assert.equal(expectedDialogs.length, 0);
    assert.deepEqual(unexpectedDialogs, []);
  }
  await openReview();
  const visibleHashes = await evaluate(
    "Promise.all([...document.querySelectorAll('[aria-label=\"Verified review photos\"] img')].map(async i=>{const b=await(await fetch(i.src)).arrayBuffer();return [...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(v=>v.toString(16).padStart(2,'0')).join('')}))",
  );
  assert.deepEqual(
    visibleHashes,
    initial.photos.map((p) => p.sha256),
  );
  assert.equal(await preview.writes(), 0);
  assert.equal((await preview.inspect()).receiptDigest, initial.receiptDigest);
  checks.push(
    'Fresh current-admin review renders four genuinely decoded 64x48 private WebP blobs whose actual browser bytes match the restricted SQL hashes; maintained signed preview validates real durable request/seal/output files. SQL provenance is seeded, not upload or supervised-worker proof.',
  );
  if (action === 'denial') {
    await reason(canary);
    const urls = await evaluate(
      '[...document.querySelectorAll(\'[aria-label="Verified review photos"] img\')].map(i=>i.src)',
    );
    await evaluate('globalThis.__review550Document=crypto.randomUUID()');
    const documentMarker = await evaluate('globalThis.__review550Document');
    await rpc('review-media-membership', { role: 'customer' });
    const other = (
      await send('Target.createTarget', { url: 'about:blank', background: false }, undefined)
    ).targetId;
    await send('Target.activateTarget', { targetId: other }, undefined);
    await send('Target.activateTarget', { targetId: target }, undefined);
    await until(
      () =>
        evaluate(
          "document.body.innerText.includes('Private view closed') && document.querySelectorAll('input,textarea,img').length===0",
        ),
      'same document private authority clear',
    );
    assert.equal(await evaluate('globalThis.__review550Document'), documentMarker);
    assert.ok(
      wire.some(
        (r) => r.path === '/api/private-workspace/lease/staff' && [401, 403].includes(r.status),
      ),
    );
    assert.equal(
      await evaluate(
        `Promise.all(${JSON.stringify(urls)}.map(async u=>{try{await fetch(u);return false}catch{return true}})).then(a=>a.every(Boolean))`,
      ),
      true,
    );
    checks.push(
      'Current SQL admin loss followed by actual tab activation produces a denied signed lease in the same document, clears unsent rejection controls and revokes every previously rendered private image blob.',
    );
    const prior = dialogs.length;
    await reload();
    assert.equal(dialogs.length, prior);
    assert.deepEqual(unexpectedDialogs, []);
    assert.equal(
      await evaluate(
        "Object.values(sessionStorage).some(v=>v.includes('PRIVATE_REVIEW550_REASON'))",
      ),
      false,
    );
    await rpc('review-media-membership', { role: 'admin' });
    await openReview();
    assert.equal(await evaluate("document.querySelector('textarea').value"), '');
    assert.equal((await preview.inspect()).receiptDigest, initial.receiptDigest);
    assert.equal(await preview.writes(), 0);
    checks.push(
      'Denied-screen reload is not obstructed by an orphan unsent warning; restored current admin reads fresh private bytes with no plaintext persistence or business transition.',
    );
    await send('Target.closeTarget', { targetId: other }, undefined);
    assert.equal(dialogs.length, 0);
    console.log(
      JSON.stringify({
        policy: 'owned-next-reference-review-media-browser-v1',
        author,
        action,
        browser,
        tests: checks,
        nativeBeforeUnloadDialogs: dialogs.length,
        networkInterceptionUsed: false,
        freshReviewerWithRealImagesVerified: true,
        sameDocumentUnsentDenialVerified: true,
        blobRevocationVerified: true,
        sqlProvenanceSeeded: true,
        nativeUploadWorkflowVerified: false,
        supervisedWorkerVerified: false,
        managedProviderVerified: false,
        nativeDeviceVerified: false,
      }),
    );
  } else {
    if (action === 'reject') {
      await reason(canary);
      await evaluate('globalThis.__reason550Document=crypto.randomUUID()');
      const stable = await evaluate('globalThis.__reason550Document');
      await attempt(() => send('Page.reload', { ignoreCache: true }), false);
      assert.equal(await evaluate('globalThis.__reason550Document'), stable);
      assert.equal(await evaluate("document.querySelector('textarea').value"), canary);
      await attempt(() => send('Page.reload', { ignoreCache: true }), true);
      await until(imagesReady, 'fresh review after confirmed reason reload');
      await until(
        () => evaluate("document.querySelector('textarea').value===''"),
        'discarded unsent reason',
      );
      checks.push(
        'Actual fresh reviewer rejection text survives cancelled native reload; confirmed reload discards only unsent reason and rereads the same private image bytes without a transition.',
      );
      await reason(canary);
      const leave = () =>
        evaluate(
          "[...document.querySelectorAll('a')].find(a=>a.textContent.trim()==='Pending reviews').click()",
        );
      await attempt(leave, false);
      assert.equal(await evaluate("document.querySelector('textarea').value"), canary);
      await attempt(leave, true);
      await until(
        () => evaluate("location.pathname==='/reviews' && document.readyState==='complete'"),
        'confirmed reviewer departure',
      );
      await openReview();
      assert.equal(await evaluate("document.querySelector('textarea').value"), '');
      assert.equal((await preview.inspect()).receiptDigest, initial.receiptDigest);
      assert.equal(await preview.writes(), 0);
      checks.push(
        'Cancelled and confirmed native pending-review link departure preserve or discard the fresh unsent reason deliberately; exact saved SQL and request counts remain unchanged.',
      );
      await reason(canary);
    }
    await evaluate(
      "document.querySelector('fieldset:not(:disabled) input[type=checkbox]').click()",
    );
    await until(
      () => enabled(action === 'approve' ? 'Approve saved review' : 'Reject with reason'),
      'fresh acknowledged reviewer action',
    );
    await click(action === 'approve' ? 'Approve saved review' : 'Reject with reason');
    await until(
      () => evaluate(pendingVisible),
      'retained original after deliberately lost applied reply',
    );
    const retained = await evaluate(storage),
      envelope = JSON.parse(Object.values(retained)[0]);
    assert.equal(Object.keys(retained).length, 1);
    assert.equal(envelope.kind, 'reference-transition');
    assert.ok(!JSON.stringify(retained).includes(canary));
    const committed = await preview.inspect();
    assert.equal(committed.count, 2);
    assert.equal(committed.currentCatalogueVersion, '3');
    assert.equal(committed.writes, 1);
    assert.equal(committed.otherCount, 0);
    assert.equal(committed.draftCount, 1);
    checks.push(
      'One explicit transition executor request commits one immutable decision after the seed submission; a deliberately lost reply retains the complete encrypted original and catalogue2 history under current3.',
    );
    const downloads = join(bundle.root, 'transition-downloads');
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
      () => evaluate("!!document.querySelector('input[type=file]:not(:disabled)')"),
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
    assert.equal(reopened.count, 2);
    checks.push(
      'Exact ciphertext file restores after closing the tab and replacing launcher, Next, signed API/JWKS and file-backed SQL processes; stable protected custody and immutable receipts remain unchanged without replay.',
    );
    await preview.restart({ membershipRole: 'customer' });
    await reload();
    await until(
      () =>
        evaluate(
          "!!document.querySelector('[role=alert]') && document.querySelectorAll('input,textarea,select').length===0 && !document.body.innerText.includes('PRIVATE_TRANSITION548_REASON')",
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
            "!document.body.innerText.includes('PRIVATE_TRANSITION548_REASON') && document.querySelectorAll('input,textarea,select').length===0 && !!document.querySelector('[role=alert]')",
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
    await click('Check original result');
    await until(
      () => evaluate("document.body.innerText.includes('The exact result is confirmed')"),
      'exact historical transition receipt confirmed',
    );
    assert.equal(Object.keys(await evaluate(storage)).length, 0);
    const final = await preview.inspect();
    assert.equal(final.receiptDigest, committed.receiptDigest);
    assert.equal(final.count, 2);
    assert.equal(final.requestCount, 1);
    assert.equal(final.writes, 0);
    checks.push(
      'Explicit recovery uses the exact historical transition GET receipt and releases only its matching ciphertext without a second business POST or changing requests, results, revision attributes or public pointer.',
    );
    await reload();
    await until(() => evaluate("document.readyState==='complete'"), 'confirmed reload');
    assert.deepEqual(await evaluate(storage), {});
    assert.equal(await preview.writes(), 0);
    checks.push(
      'Confirmed exact receipt release remains clear after a fresh reload, without another business transition.',
    );
    assert.deepEqual(unexpectedDialogs, []);
    assert.equal(dialogs.length, action === 'reject' ? 4 : 0);
    launcherResourceSamples.push(await rpc('resource-usage'));
    console.log(
      JSON.stringify({
        policy: 'owned-next-reference-review-media-browser-v1',
        author,
        action,
        entry: 'fresh-reviewer-decision',
        durationMsBeforeTeardown: Date.now() - startedAt,
        launcherResourceSamples,
        browser,
        tests: checks,
        nativeBeforeUnloadDialogs: dialogs.length,
        networkInterceptionUsed: false,
        actualFileBackedPGlite: true,
        actualNextAndSignedApi: true,
        protection:
          process.platform === 'win32'
            ? 'windows-current-user-dpapi-v1'
            : 'owned-disposable-test-v1',
        gracefulProcessRestartVerified: true,
        actualTabClosureVerified: true,
        actualEncryptedFileImportVerified: true,
        freshReviewerWithRealImagesVerified: true,
        sqlProvenanceSeeded: true,
        nativeUploadWorkflowVerified: false,
        supervisedWorkerVerified: false,
        nativeReasonDepartureVerified: action === 'reject',
        sameDocumentUnsentDenialVerified: false,
        refusalProofPersistenceVerified: false,
        managedProviderVerified: false,
        nativeDeviceVerified: false,
        crashVerified: false,
      }),
    );
  }
} catch (error) {
  console.error(JSON.stringify(wire));
  if (socket?.readyState === WebSocket.OPEN && session)
    try {
      console.error(
        'Synthetic transition process diagnostic:',
        String(await evaluate('document.body.innerText')).slice(-2400),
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
