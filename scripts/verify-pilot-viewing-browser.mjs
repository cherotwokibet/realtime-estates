/** Compiled Next and real signed HTTP/SQL viewing form; owned disposable CI Chromium. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { access, mkdir, mkdtemp, readFile, rm, realpath } from 'node:fs/promises';
import { join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { startStaffPreview } from '../apps/api/dev/staff-preview.mjs';
import { preparePilotViewing } from './pilot-viewing-fixture.mjs';
import { fromNairobiInput, toNairobiInput } from '../apps/admin/dist/tests/lib/enquiry-model.js';
const [tenantSlug] = process.argv.slice(2);
assert(
  process.env.NODE_ENV !== 'production' &&
    process.argv.length === 3 &&
    ['realtime-estates', 'sample-homes'].includes(tenantSlug),
  'Explicit synthetic company required.',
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
  bundle = { root: await mkdtemp(join(tmpdir(), 'realtor-pilot-viewing-browser-')) };
  api = await startStaffPreview({
    port: 0,
    tenantSlug,
    enquiryPreview: 'synthetic-v1',
    enquiryCatalogue: 'synthetic-v1',
    viewingReplyFault: 'invalid-first-confirmation-v1',
  });
  const fixture = await preparePilotViewing(api);
  const uiPort = await port();
  preview = { current: { origin: 'http://127.0.0.1:' + uiPort } };
  const staff = api.enquiryStaff;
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
        TENANT_SLUG: tenantSlug,
        STAFF_PREVIEW_MODE: '',
        STAFF_ENQUIRY_PREVIEW_MODE: 'synthetic-v1',
        STAFF_PREVIEW_API_ORIGIN: api.origin,
        STAFF_ENQUIRY_ADMIN_TOKEN: staff.admin.bearerToken,
        STAFF_ENQUIRY_ADMIN_ID: staff.admin.actorId,
        STAFF_ENQUIRY_ADMIN_INSTANCE: randomUUID(),
        STAFF_ENQUIRY_AGENT_TOKEN: staff.agent.bearerToken,
        STAFF_ENQUIRY_AGENT_ID: staff.agent.actorId,
        STAFF_ENQUIRY_AGENT_INSTANCE: randomUUID(),
        PRIVATE_RECOVERY_MODE: 'synthetic-sealed-original-v1',
        PRIVATE_RECOVERY_STORAGE_KEY: randomBytes(32).toString('hex'),
      },
    },
  );
  await until(async () => {
    if (next.exitCode !== null) throw Error('Compiled Next exited.');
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
        u.pathname.includes('/viewings/') &&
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

  const path = '/enquiries/agent?' + new URLSearchParams({ enquiryId: fixture.enquiryId });
  await send('Page.navigate', { url: preview.current.origin + path });
  const buttonEnabled = (label) =>
    evaluate(
      `!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.disabled)`,
    );
  await until(
    () => buttonEnabled('Record phone agreement for this proposal'),
    'current viewing feed',
  );
  await click('Record phone agreement for this proposal');
  await until(() => buttonEnabled('Confirm agreed viewing time'), 'hydrated confirmation form');
  const displayed = await evaluate('document.body.innerText');
  assert(displayed.includes('12:00:00.123 EAT (UTC+03:00)'));
  assert(displayed.includes('13:00:00.456 EAT (UTC+03:00)'));
  checks.push('Both exact fractional proposal endpoints displayed in Nairobi.');
  const agreementInput =
    "[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Phone agreement time'))?.querySelector('input')";
  const agreementCheck = "document.querySelector('.enq-agreement-check input')";
  const agreementNotes = 'Synthetic explicit phone agreement; no actual phone call.';
  assert.equal(
    await evaluate(
      `(()=>{const e=[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Phone agreement notes'))?.querySelector('textarea');if(!e)return false;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(agreementNotes)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`,
    ),
    true,
  );
  assert.equal(await evaluate(`(${agreementInput}).value`), '');
  assert.equal(await evaluate(`(${agreementCheck}).checked`), false);
  await click('Confirm agreed viewing time');
  assert.equal(await evaluate(`(${agreementInput}).validity.valueMissing`), true);
  assert.equal(draftPosts.length, 0);
  checks.push('Blank agreement time cannot execute a confirmation.');
  // Native datetime-local inputs normalize trailing fractional zeros.
  // Force that boundary on every run and compare the exact represented instant.
  const agreedAt = new Date(Math.floor(Date.now() / 10) * 10).toISOString(),
    local = toNairobiInput(agreedAt);
  assert.equal(
    await evaluate(
      `(()=>{const e=${agreementInput};if(!e)return false;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(local)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`,
    ),
    true,
  );
  await until(
    async () => fromNairobiInput(await evaluate(`(${agreementInput}).value`)) === agreedAt,
    'explicit agreement input',
  );
  await click('Confirm agreed viewing time');
  assert.equal(await evaluate(`(${agreementCheck}).validity.valueMissing`), true);
  assert.equal(draftPosts.length, 0);
  checks.push('Agreement time alone cannot replace explicit phone acknowledgement.');
  await evaluate(`(${agreementCheck}).click()`);
  await until(() => evaluate(`(${agreementCheck}).checked`), 'explicit phone acknowledgement');
  assert.equal(await evaluate(`(${agreementInput}).form.checkValidity()`), true);
  await click('Confirm agreed viewing time');
  await until(
    () => evaluate("document.body.innerText.includes('Viewing result uncertain')"),
    'lost confirmation acknowledgement',
  );
  const original = JSON.parse(
    await evaluate("document.querySelector('.enq-recovery pre').textContent"),
  );
  assert.deepEqual(original.command.slot, fixture.slot);
  assert.equal(original.command.agreedAt, agreedAt);
  assert.equal(original.command.channel, 'phone');
  assert.equal(original.command.notes, agreementNotes);
  assert.equal(draftPosts.length, 1);
  const saved = await fixture.api.getViewingV2(fixture.enquiryId, fixture.viewingId, fixture.agent);
  assert.equal(saved.schedule.status, 'confirmed');
  assert.deepEqual(saved.schedule.proposedSlot, fixture.slot);
  assert.equal(saved.schedule.agreement.agreedAt, agreedAt);
  checks.push('One actual confirmation committed despite the intentionally invalid first reply.');
  await click('Read original viewing result');
  await until(
    () =>
      evaluate("document.body.innerText.includes('Viewing confirmed · phone agreement recorded')"),
    'original confirmation readback',
  );
  assert.equal(draftPosts.length, 1);
  const recovered = await fixture.api.getViewingV2(
    fixture.enquiryId,
    fixture.viewingId,
    fixture.agent,
  );
  assert.deepEqual(recovered, saved);
  checks.push('Recovery reads the original result without a second confirmation write.');
  await click('Finish and clear local viewing input');
  await reload();
  await until(
    () => evaluate("document.body.innerText.includes('Confirmed · phone agreement recorded')"),
    'fresh confirmed schedule',
  );
  const afterReload = await evaluate('document.body.innerText');
  assert(afterReload.includes('12:00:00.123 EAT (UTC+03:00)'));
  assert(afterReload.includes('13:00:00.456 EAT (UTC+03:00)'));
  assert.equal(draftPosts.length, 1);
  const history = await fixture.api.getViewingHistoryV2(
    fixture.enquiryId,
    fixture.viewingId,
    fixture.agent,
  );
  assert.equal(history.items.filter((x) => x.schedule.status === 'confirmed').length, 1);
  checks.push('Reload retains exact confirmed slot; history contains one confirmed state.');
  console.log(
    JSON.stringify({
      policy: 'actual-next-pilot-viewing-browser-v1',
      tenantSlug,
      browser,
      tests: checks,
      slot: fixture.slot,
      confirmationPosts: draftPosts.length,
      agreementInitiallyBlank: true,
      explicitPhoneAcknowledgementVerified: true,
      confirmationLostReplyRecoveryVerified: true,
      actualReloadVerified: true,
      networkInterceptionUsed: false,
      realPhoneCallMade: false,
      nativeDeviceVerified: false,
      managedProviderVerified: false,
    }),
  );
} catch (error) {
  if (socket?.readyState === WebSocket.OPEN && session)
    try {
      console.error(
        'Synthetic viewing diagnostic',
        JSON.stringify(wire),
        String(await evaluate('document.body.innerText')).slice(-2800),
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
    assert.ok(basename(target).startsWith('realtor-pilot-viewing-browser-'));
    // Chrome descendants may finish profile writes just after the owned parent exits.
    // Retry only this validated disposable root; a persistent failure still fails CI.
    await rm(target, { recursive: true, force: false, maxRetries: 5, retryDelay: 100 });
  }
}
