/** Actual native departure dialogs with owned Next/signed API/file-backed SQL. Synthetic only. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { access, mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeOwnedSettingsRecovery } from './settings-recovery-preview.mjs';
import { ownedLedgerRoot } from '../apps/api/dev/recovery-ledger-preview.mjs';
import { ledgerTestProtection } from '../apps/admin/tests/helpers/recovery-ledger-protection.mjs';
import { randomBytes } from 'node:crypto';
import { id } from '../packages/api-client/tests/fixtures/reference-creation.mjs';
const startedAt = Date.now(),
  launcherResourceSamples = [];
const [author, workspace] = process.argv.slice(2);
assert.ok(
  process.argv.length === 4 &&
    ['admin', 'agent'].includes(author) &&
    ['draft', 'author'].includes(workspace),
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
    policy:
      workspace === 'draft'
        ? 'owned-reference-draft-rehearsal-v1'
        : 'owned-reference-transition-rehearsal-v1',
    referenceAuthor: author,
    port: await port(),
    loseFirstReply: false,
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
  const targetId = id(100),
    draft = workspace === 'draft';
  const path = draft ? `/drafts/${targetId}/1/references` : `/drafts/${targetId}/1/submission`;
  const warning = "document.body.innerText.includes('These edits have not been sent.')";
  const initial = await preview.inspect();
  const ready = () =>
    evaluate(
      draft
        ? "!![...document.querySelectorAll('label')].find(l=>l.firstChild?.textContent?.trim()==='Title')?.querySelector('input:not(:disabled)') && !document.querySelector('fieldset:disabled')"
        : "!!document.querySelector('input[type=checkbox]:not(:disabled)')",
    );
  const title =
    "[...document.querySelectorAll('label')].find(l=>l.firstChild?.textContent?.trim()==='Title').querySelector('input')";
  const county =
    "[...document.querySelectorAll('label')].find(l=>l.firstChild?.textContent?.trim()==='County').querySelector('select')";
  const edit = async (expression, value) => {
    if (expression === title) {
      await evaluate(`(()=>{const e=${expression};e.focus();e.select()})()`);
      await send('Input.insertText', { text: value });
    } else
      await evaluate(
        `(()=>{const e=${expression};Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`,
      );
  };
  async function open() {
    await send('Page.navigate', { url: preview.current.origin + path });
    await until(ready, 'current editable workspace');
    assert.equal(await evaluate(warning), false);
  }
  async function attempt(task, accept) {
    const prior = dialogs.length;
    expectedDialogs.push(accept);
    await task();
    await until(() => dialogs.length === prior + 1, 'native beforeunload confirmation');
    assert.equal(dialogs.at(-1), 'beforeunload');
    assert.equal(expectedDialogs.length, 0);
    assert.deepEqual(unexpectedDialogs, []);
  }
  const link = () =>
    evaluate(
      `(()=>{const a=[...document.querySelectorAll('a')].find(a=>a.textContent.trim()===${JSON.stringify(draft ? 'Refresh current reference draft' : 'Return to draft recovery')});if(!a)throw Error('Owned departure link missing');a.click()})()`,
    );
  async function dirty() {
    if (draft) await edit(title, 'PRIVATE_UNSENT549_TITLE');
    else await evaluate("document.querySelector('input[type=checkbox]').click()");
    await until(() => evaluate(warning), 'unsent warning');
  }
  await open();
  const initialTitle = draft ? await evaluate(title + '.value') : null;
  await dirty();
  const beforeValue = await evaluate(
    draft ? title + '.value' : "document.querySelector('input[type=checkbox]').checked",
  );
  await evaluate('globalThis.__unsentMarker=crypto.randomUUID()');
  const beforeMarker = await evaluate('globalThis.__unsentMarker');
  await attempt(link, false);
  assert.equal(await evaluate('globalThis.__unsentMarker'), beforeMarker);
  assert.equal(
    await evaluate(
      draft ? title + '.value' : "document.querySelector('input[type=checkbox]').checked",
    ),
    beforeValue,
  );
  assert.equal((await preview.inspect()).receiptDigest, initial.receiptDigest);
  assert.equal(await preview.writes(), 0);
  checks.push(
    'Cancelling native cross-document link departure preserves the current unsent facts/acknowledgement and immutable SQL; no business POST is sent.',
  );
  await attempt(() => send('Page.reload', { ignoreCache: true }), false);
  assert.equal(await evaluate('globalThis.__unsentMarker'), beforeMarker);
  assert.equal(await evaluate(warning), true);
  checks.push('Cancelling native reload preserves the same document and unsent state.');
  // Returning every changed value to its baseline removes the unsent warning.
  if (draft) {
    await edit(title, initialTitle);
    await until(async () => !(await evaluate(warning)), 'reverted property baseline');
    const value = await evaluate(county + '.options[1].value');
    await edit(county, value);
    await until(() => evaluate(warning), 'unsent reference selection');
    await attempt(() => send('Page.reload', { ignoreCache: true }), false);
    assert.equal(await evaluate(county + '.value'), value);
    await edit(county, '');
  } else await evaluate("document.querySelector('input[type=checkbox]').click()");
  await until(async () => !(await evaluate(warning)), 'restored unsent baseline');
  const prior = dialogs.length;
  await reload();
  await until(ready, 'clean reload');
  assert.equal(dialogs.length, prior);
  checks.push(
    draft
      ? 'Reverting exact property/reference edits restores the clean baseline; a subsequent reload raises no dirty warning. Reference selection cancellation preserves its chosen ID.'
      : 'Reverting the unsent acknowledgement restores the clean baseline; a subsequent reload raises no dirty warning.',
  );
  await dirty();
  await evaluate('globalThis.__unsentMarker=crypto.randomUUID()');
  await attempt(link, true);
  await until(async () => {
    try {
      return await evaluate(
        "!Object.hasOwn(globalThis,'__unsentMarker') && document.readyState==='complete'",
      );
    } catch {
      return false;
    }
  }, 'confirmed cross-document departure');
  assert.equal((await preview.inspect()).receiptDigest, initial.receiptDigest);
  assert.equal(await preview.writes(), 0);
  checks.push(
    'Explicitly confirming link departure discards only unsent local edits; no command is fabricated, retained or dispatched.',
  );
  await until(
    () =>
      evaluate(
        draft
          ? "document.body.innerText.includes('All changes saved')"
          : "!!document.querySelector('input[type=file]:not(:disabled)')",
      ),
    'departed page ready',
  );
  await open();
  await dirty();
  await attempt(() => send('Page.reload', { ignoreCache: true }), true);
  await until(ready, 'confirmed reload');
  await until(async () => !(await evaluate(warning)), 'confirmed reload clean');
  assert.equal(await preview.writes(), 0);
  checks.push(
    'Confirmed reload starts clean with the saved SQL baseline and no retained recovery original.',
  );
  await dirty();
  await preview.restart({ membershipRole: 'customer' });
  await attempt(() => send('Page.reload', { ignoreCache: true }), true);
  await until(
    () =>
      evaluate(
        "!!document.querySelector('[role=alert]') && document.querySelectorAll('input,textarea,select').length===0 && !document.body.innerText.includes('PRIVATE_UNSENT549_TITLE')",
      ),
    'private authority clear',
  );
  assert.equal(
    await evaluate("Object.values(sessionStorage).some(v=>v.includes('PRIVATE_UNSENT549_TITLE'))"),
    false,
  );
  const beforeDeniedReload = dialogs.length;
  await reload();
  assert.equal(dialogs.length, beforeDeniedReload);
  assert.equal((await preview.inspect()).receiptDigest, initial.receiptDigest);
  await preview.restart({ membershipRole: author });
  await reload();
  await until(ready, 'restored current authority');
  assert.equal(await evaluate(warning), false);
  checks.push(
    'Current SQL membership loss clears private unsent state without storage persistence; the unmounted warning does not obstruct the denied screen, and restoring authority starts clean without a mutation.',
  );
  await dirty();
  await attempt(() => send('Page.navigate', { url: 'about:blank' }), false);
  assert.equal(await evaluate(warning), true);
  await attempt(() => send('Page.navigate', { url: 'about:blank' }), true);
  await until(() => evaluate("location.href==='about:blank'"), 'confirmed external departure');
  const final = await preview.inspect();
  assert.equal(final.receiptDigest, initial.receiptDigest);
  assert.equal(final.writes, 0);
  assert.deepEqual(unexpectedDialogs, []);
  checks.push(
    'Cancelling then confirming browser departure preserves unsent edits on cancellation and leaves without any mutation on confirmation.',
  );
  console.log(
    JSON.stringify({
      policy: 'owned-next-reference-unsent-departure-browser-v1',
      author,
      workspace,
      browser,
      tests: checks,
      dialogs,
      networkInterceptionUsed: false,
      nativeCrossDocumentDepartureVerified: true,
      arbitrarySpaHistoryInterceptionVerified: false,
      freshReviewerReasonWithRealImagesVerified: false,
      managedProviderVerified: false,
      nativeDeviceVerified: false,
      durationMsBeforeTeardown: Date.now() - startedAt,
    }),
  );
} catch (error) {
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
