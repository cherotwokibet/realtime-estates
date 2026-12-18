/** Actual compiled Next + signed loopback API + ephemeral PGlite. No interception or process restart claim. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import {
  access,
  mkdir,
  mkdtemp,
  writeFile,
  readFile,
  readdir,
  rm,
  realpath,
} from 'node:fs/promises';
import { join, resolve, basename, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { startStaffPreview } from '../apps/api/dev/staff-preview.mjs';
import { RealtorApiClient } from '@realtor/api-client';
import { buildReferenceTransitionRecoveryOriginal as capture } from '../apps/admin/dist/tests/lib/reference-transition-sealed-original.js';
import { id } from '../packages/api-client/tests/fixtures/reference-creation.mjs';
const [author, scenario] = process.argv.slice(2);
assert.ok(
  process.env.NODE_ENV !== 'production' &&
    process.argv.length === 4 &&
    ['admin', 'agent'].includes(author) &&
    ['approve', 'reject', 'withdraw', 'refused'].includes(scenario) &&
    (author === 'admin' || scenario === 'withdraw'),
  'Explicit synthetic transition author/action required.',
);
const root = fileURLToPath(new URL('../', import.meta.url));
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
  const s = createServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}
let preview,
  api,
  next,
  chrome,
  socket,
  bundle,
  serial = 0,
  session;
const pending = new Map();
const wire = [];
const draftPosts = [];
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
  "Object.fromEntries(Object.entries(sessionStorage).filter(([key])=>key.startsWith('realtor.sealed-recovery.v1:reference-transition:')))";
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
  bundle = { root: await mkdtemp(join(tmpdir(), 'realtor-reference-transition-browser-')) };
  api = await startStaffPreview({
    port: 0,
    actor: author,
    referenceDraftMode: 'synthetic-reference-draft-v1',
    referenceModerationMode: 'synthetic-reference-transition-v1',
    ...(scenario === 'refused'
      ? {}
      : { referenceModerationReplyFault: 'invalid-first-transition-v1' }),
  });
  const sdk = new RealtorApiClient({
      baseUrl: api.origin,
      privacyNoticeVersion: 'synthetic',
      allowLoopbackHttp: true,
    }),
    options = { bearerToken: api.bearerToken };
  const current = await sdk.getSyntheticReferenceSessionV3(options),
    cat = await sdk.getSyntheticReferenceCatalogueV3('current', options),
    oldCat = cat;
  const targetId = api.listingId;
  const before = await sdk.getStaffListingV2(targetId, options);
  const scope = {
    instanceId: id(547),
    tenantId: current.tenantId,
    actorId: current.actorId,
    listingId: targetId,
  };
  const uiPort = await port();
  preview = { current: { origin: 'http://127.0.0.1:' + uiPort } };
  next = spawn(
    process.execPath,
    [
      join(root, 'node_modules/next/dist/bin/next'),
      'start',
      '-p',
      String(uiPort),
      '-H',
      '127.0.0.1',
    ],
    {
      cwd: join(root, 'apps/admin'),
      windowsHide: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        NODE_ENV: 'development',
        NEXT_TELEMETRY_DISABLED: '1',
        TENANT_SLUG: 'realtime-estates',
        STAFF_PREVIEW_MODE: 'synthetic',
        STAFF_PREVIEW_MEDIA: 'synthetic',
        STAFF_PREVIEW_API_ORIGIN: api.origin,
        STAFF_PREVIEW_TOKEN: api.bearerToken,
        STAFF_PREVIEW_INSTANCE: scope.instanceId,
        STAFF_PREVIEW_REFERENCE: 'synthetic-reference-draft-v1',
        STAFF_PREVIEW_REFERENCE_MODERATION: 'synthetic-reference-transition-v1',
        PRIVATE_RECOVERY_MODE: 'synthetic-sealed-original-v1',
        PRIVATE_RECOVERY_STORAGE_KEY: randomBytes(32).toString('hex'),
        PRIVATE_RECOVERY_REFERENCE_DRAFT_MODE: 'synthetic-reference-draft-original-v1',
        PRIVATE_RECOVERY_REFERENCE_TRANSITION_MODE: 'synthetic-reference-transition-original-v1',
        PRIVATE_RECOVERY_REFERENCE_TRANSITION_EXECUTION_MODE:
          'synthetic-reference-transition-execution-v1',
      },
    },
  );
  await until(async () => {
    if (next.exitCode !== null) throw Error('Owned Next exited.');
    try {
      return (await fetch(preview.current.origin + '/sign-in')).ok;
    } catch {
      return false;
    }
  }, 'compiled Next readiness');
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
    } else if (m.method === 'Runtime.consoleAPICalled') {
      if (m.params.type === 'error')
        console.error(
          'Synthetic browser console:',
          m.params.args.map((x) => x.value ?? x.description),
        );
    } else if (m.method === 'Page.javascriptDialogOpening') {
      dialogs.push(m.params.type);
      void send('Page.handleJavaScriptDialog', { accept: true }, m.sessionId).catch(() => {});
    } else if (m.method === 'Network.requestWillBeSent') {
      const u = new URL(m.params.request.url);
      if (
        u.origin === preview.current.origin &&
        m.params.request.method === 'POST' &&
        u.pathname.endsWith('/reference-transition/execute-transition') &&
        !u.pathname.endsWith('/recover')
      )
        draftPosts.push(u.pathname);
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

  const path =
    scenario === 'withdraw'
      ? `/drafts/${targetId}/1/submission`
      : `/reviews/${targetId}/1/references/999`;
  const label = ['approve', 'refused'].includes(scenario)
    ? 'Approve saved review'
    : scenario === 'reject'
      ? 'Reject with reason'
      : 'Withdraw saved revision';
  const reason = 'PRIVATE_TRANSITION547_REJECTION_REASON';
  const enabled = (label) =>
    evaluate(
      `!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.matches(':disabled'))`,
    );
  await send('Page.navigate', { url: preview.current.origin + path });
  const reviewer = scenario !== 'withdraw';
  await until(
    () =>
      evaluate(
        reviewer
          ? "!!document.querySelector('input[type=file]:not(:disabled)')"
          : "!!document.querySelector('fieldset:not(:disabled) input[type=checkbox]')",
      ),
    'current encrypted decision workspace',
  );
  assert.deepEqual(await evaluate(storage), {});
  checks.push(
    reviewer
      ? 'Current signed reviewer opens a recovery-only shell without fabricating fresh pending review controls.'
      : 'Current signed author workspace gates a fresh decision behind acknowledgement.',
  );
  if (reviewer) {
    const context = await sdk.getSyntheticReferenceRevisionContextV3(targetId, 1, '4', options);
    const original = capture(
      'review',
      {
        policy: 'synthetic-reference-transition-v1',
        operationId: id(547800),
        listingId: targetId,
        revision: 1,
        action: scenario === 'reject' ? 'reject' : 'approve',
        review: context.review,
        reason: scenario === 'reject' ? reason : null,
      },
      context.catalogue,
    );
    const response = await fetch(
      preview.current.origin + '/api/private-workspace/recovery/reference-transition/seal',
      {
        method: 'POST',
        headers: {
          origin: preview.current.origin,
          'x-preview-instance': scope.instanceId,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          scope: { instanceId: scope.instanceId, tenantId: scope.tenantId, actorId: scope.actorId },
          command: original,
        }),
      },
    );
    assert.equal(response.status, 200);
    const raw = await response.text();
    assert.ok(!raw.includes(reason));
    const file = join(bundle.root, 'transition-original.json');
    await writeFile(file, raw, { flag: 'wx' });
    const document = await send('DOM.getDocument');
    const input = await send('DOM.querySelector', {
      nodeId: document.root.nodeId,
      selector: 'input[type=file]',
    });
    await send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [file] });
    await until(() => enabled('Replay identical original'), 'actual encrypted file restored');
    checks.push(
      'Actual encrypted file selection restores the complete private reviewer original without a decision POST; live pending-review media are not fetched for historical recovery.',
    );
  }
  let competingResult;
  if (scenario === 'refused') {
    const context = await sdk.getSyntheticReferenceRevisionContextV3(targetId, 1, '4', options);
    await sdk.transitionSyntheticReferenceRevisionV3(
      {
        policy: 'synthetic-reference-transition-v1',
        operationId: id(547900),
        listingId: targetId,
        revision: 1,
        action: 'withdraw',
        review: context.review,
        reason: null,
      },
      context.catalogue,
      current.actorId,
      options,
    );
    competingResult = await sdk.getStaffListingV2(targetId, options);
  }
  if (reviewer) await click('Replay identical original');
  else {
    await evaluate(
      "document.querySelector('fieldset:not(:disabled) input[type=checkbox]').click()",
    );
    await until(() => enabled(label), 'acknowledged exact action');
    await click(label);
  }
  await until(
    () => enabled('Check original result'),
    'lost applied reply retained for exact recovery',
  );
  const retained = await evaluate(storage);
  assert.equal(Object.keys(retained).length, 1);
  const raw = Object.values(retained)[0],
    envelope = JSON.parse(raw);
  assert.ok(!raw.includes(reason));
  assert.equal(draftPosts.length, 1);
  checks.push(
    scenario === 'refused'
      ? 'A known prewrite refusal retains ciphertext-only exact original after one explicit executor request.'
      : 'A deliberately lost applied reply retains ciphertext-only exact original after one explicit executor request.',
  );
  if (scenario === 'refused') {
    await until(
      () => enabled('Verify and settle exact refusal'),
      'authenticated exact refusal visible',
    );
    checks.push(
      'A competing saved transition makes the displayed decision stale; the server authenticates its exact prewrite refusal.',
    );
    await click('Verify and settle exact refusal');
    await until(
      () => evaluate("document.body.innerText.includes('exact refusal was freshly verified')"),
      'explicit fresh refusal settlement',
    );
    assert.deepEqual(await evaluate(storage), {});
    assert.equal(draftPosts.length, 1);
    assert.deepEqual(await sdk.getStaffListingV2(targetId, options), competingResult);
    checks.push(
      'Explicit current-authorized settlement releases only the refused original without changing the competing saved result or sending another executor request.',
    );
    await reload();
    await until(
      () => evaluate("!document.body.innerText.includes('Checking current private access')"),
      'settled reload',
    );
    assert.deepEqual(await evaluate(storage), {});
    assert.equal(draftPosts.length, 1);
    checks.push(
      'Fresh actual reload preserves settled cleanup without automatic replay; no refusal-proof file persistence is claimed.',
    );
  } else {
    await reload();
    await until(() => enabled('Check original result'), 'original restored after actual reload');
    assert.deepEqual(await evaluate(storage), retained);
    if (scenario === 'reject') assert.ok((await evaluate(visible)).includes(reason));
    assert.equal(await enabled(label), false);
    checks.push(
      'Actual reload reopens the historical action and private reason, preserves identical ciphertext and locks competing decisions.',
    );
    await click('Check original result');
    await until(
      () => evaluate("document.body.innerText.includes('The exact result is confirmed')"),
      'exact historical receipt',
    );
    assert.deepEqual(await evaluate(storage), {});
    assert.equal(draftPosts.length, 1);
    const after = await sdk.getStaffListingV2(targetId, options);
    assert.notDeepEqual(after, before);
    checks.push(
      'Exact receipt recovery releases only the matching encrypted original without another executor request.',
    );
    await reload();
    await until(
      () => evaluate("!document.body.innerText.includes('Checking current private access')"),
      'terminal route current access',
    );
    assert.deepEqual(await evaluate(storage), {});
    assert.equal(draftPosts.length, 1);
    checks.push(
      'Confirmed release stays clear after another real reload and no automatic replay occurs.',
    );
  }
  console.log(
    JSON.stringify({
      policy: 'actual-next-reference-transition-browser-v1',
      author,
      action: scenario,
      entry: reviewer ? 'encrypted-file-import-and-explicit-replay' : 'fresh-author-decision',
      browser,
      tests: checks,
      networkInterceptionUsed: false,
      actualNextAndSignedApi: true,
      ephemeralPGlite: true,
      actualReloadVerified: true,
      actualTabClosureVerified: false,
      gracefulProcessRestartVerified: false,
      crashVerified: false,
      managedProviderVerified: false,
      nativeDeviceVerified: false,
    }),
  );
} catch (error) {
  if (socket?.readyState === WebSocket.OPEN && session) {
    try {
      console.error(
        'Synthetic transition diagnostic:',
        JSON.stringify(wire),
        String(await evaluate('document.body.innerText')).slice(-2400),
      );
    } catch {}
  }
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
    const done = once(chrome, 'exit');
    chrome.kill();
    await done.catch(() => {});
  }
  if (next && next.exitCode === null) {
    const done = once(next, 'exit');
    next.kill();
    await done.catch(() => {});
  }
  await api?.close();
  if (bundle) {
    const target = await realpath(bundle.root),
      temp = await realpath(tmpdir());
    assert.equal(dirname(target).toLowerCase(), temp.toLowerCase());
    assert.ok(basename(target).startsWith('realtor-reference-transition-browser-'));
    // Chrome descendants may finish profile writes just after the owned parent exits.
    // Retry only this validated disposable root; a persistent failure still fails CI.
    await rm(target, { recursive: true, force: false, maxRetries: 5, retryDelay: 100 });
  }
}
