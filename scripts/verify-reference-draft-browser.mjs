/** Actual compiled Next + signed loopback API + ephemeral PGlite. No interception or process restart claim. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { access, mkdir, mkdtemp, readFile, readdir, rm, realpath } from 'node:fs/promises';
import { join, resolve, basename, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { startStaffPreview } from '../apps/api/dev/staff-preview.mjs';
import { RealtorApiClient } from '@realtor/api-client';
import {
  id,
  command as creationCommand,
} from '../packages/api-client/tests/fixtures/reference-creation.mjs';
const [author, scenario] = process.argv.slice(2);
assert.ok(
  process.env.NODE_ENV !== 'production' &&
    process.argv.length === 4 &&
    ['admin', 'agent'].includes(author) &&
    ['new', 'legacy'].includes(scenario),
  'Explicit synthetic draft author/scenario required.',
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
const { referenceDraftSession, buildReferenceDraftCommand } =
  await import('../apps/admin/lib/reference-draft-workspace.ts');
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
  "Object.fromEntries(Object.entries(sessionStorage).filter(([key])=>key.startsWith('realtor.sealed-recovery.v1:reference-draft:')))";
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
  bundle = { root: await mkdtemp(join(tmpdir(), 'realtor-reference-draft-browser-')) };
  api = await startStaffPreview({
    port: 0,
    actor: author,
    referenceDraftMode: 'synthetic-reference-draft-v1',
    referenceModerationMode: 'synthetic-reference-transition-v1',
    referenceReplyFault: 'invalid-first-applied-v1',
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
  const targetId = id(200),
    seed = creationCommand(200, 543100, cat);
  await sdk.createListingV2(
    {
      listingId: targetId,
      operationId: id(543101),
      slug: 'synthetic-draft543-' + author + '-' + scenario,
      content: seed.content,
    },
    options,
  );
  const before = await sdk.getStaffListingV2(targetId, options);
  const scope = {
    instanceId: id(543),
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
        STAFF_PREVIEW_API_ORIGIN: api.origin,
        STAFF_PREVIEW_TOKEN: api.bearerToken,
        STAFF_PREVIEW_INSTANCE: scope.instanceId,
        STAFF_PREVIEW_REFERENCE: 'synthetic-reference-draft-v1',
        STAFF_PREVIEW_REFERENCE_MODERATION: 'synthetic-reference-transition-v1',
        PRIVATE_RECOVERY_MODE: 'synthetic-sealed-original-v1',
        PRIVATE_RECOVERY_STORAGE_KEY: randomBytes(32).toString('hex'),
        PRIVATE_RECOVERY_REFERENCE_DRAFT_MODE: 'synthetic-reference-draft-original-v1',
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
    } else if (m.method === 'Page.javascriptDialogOpening') {
      dialogs.push(m.params.type);
      void send('Page.handleJavaScriptDialog', { accept: true }, m.sessionId).catch(() => {});
    } else if (m.method === 'Network.requestWillBeSent') {
      const u = new URL(m.params.request.url);
      if (
        u.origin === preview.current.origin &&
        m.params.request.method === 'POST' &&
        u.pathname.includes('/reference-draft-operations/') &&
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

  const path = '/drafts/' + targetId + '/1/references',
    canary = 'PRIVATE_DRAFT543_CANARY';
  const enabled = (label) =>
    evaluate(
      `!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.matches(':disabled'))`,
    );
  const ready = () =>
    evaluate(
      `!!document.querySelector('section[aria-label="Reference draft editor"] input[type=file]:not(:disabled)')`,
    );
  await send('Page.navigate', { url: preview.current.origin + path });
  await until(ready, 'current encrypted draft editor');
  if (scenario === 'legacy') {
    const { policy, listingId, ...raw } = creationCommand(200, 543001, oldCat);
    const command = buildReferenceDraftCommand(
      {
        operationId: id(543001),
        listingId: targetId,
        revision: before.latest.revision,
        expectedVersion: before.latest.version,
        content: { ...raw.content, title: canary },
        selection: {
          catalogueVersion: oldCat.version,
          location: {
            countyId: oldCat.locations.find((x) => x.kind === 'county')?.id ?? null,
            localityId: null,
            neighbourhoodId: null,
          },
          amenityIds: [],
        },
      },
      oldCat,
    );
    const map = new Map(),
      local = {
        getItem: (k) => map.get(k) ?? null,
        setItem: (k, v) => map.set(k, v),
        removeItem: (k) => map.delete(k),
      };
    referenceDraftSession(local, scope).retain(command, oldCat);
    await evaluate(
      `(()=>{for(const [k,v] of ${JSON.stringify([...map])})sessionStorage.setItem(k,v)})()`,
    );
    const status = await evaluate(
      `(async()=>{const r=await fetch(${JSON.stringify('/api/staff/listings/' + targetId + '/reference-draft-operations/' + command.operationId)},{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json','X-Preview-Instance':${JSON.stringify(scope.instanceId)},'X-Reference-Actor':${JSON.stringify(scope.actorId)},'X-Reference-Tenant':${JSON.stringify(scope.tenantId)}},body:${JSON.stringify(JSON.stringify(command))}});await r.body?.cancel();return r.status})()`,
    );
    assert.equal(status, 502);
    await reload();
    await until(() => enabled('Encrypt historical draft original'), 'explicit migration');
    await click('Encrypt historical draft original');
    await until(() => evaluate(pendingVisible), 'migrated encrypted original');
    assert.equal(
      await evaluate(
        `Object.keys(sessionStorage).filter(k=>k.startsWith('synthetic-reference-original-v1:')).length`,
      ),
      0,
    );
    checks.push(
      'Explicit known catalogue2 legacy migration under current2 removes only verified plaintext after complete encrypted readback; no second save.',
    );
  } else {
    assert.equal(
      await evaluate(
        `(()=>{const l=[...document.querySelectorAll('label')].find(l=>l.textContent.trim()==='Title'),e=l?.querySelector('input');if(!e)return false;e.focus();e.select();return true})()`,
      ),
      true,
    );
    await send('Input.insertText', { text: canary });
    assert.equal(
      await evaluate(
        `(()=>{const l=[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Apply this selection')),e=l?.querySelector('input');if(!e)return false;e.click();return true})()`,
      ),
      true,
    );
    await click('Review reference draft');
    await until(() => enabled('Send reviewed draft'), 'in-memory review');
    assert.deepEqual(await evaluate(storage), {});
    assert.equal(
      await evaluate(
        `Object.keys(sessionStorage).filter(k=>k.startsWith('synthetic-reference-original-v1:')).length`,
      ),
      0,
    );
    assert.deepEqual(await sdk.getStaffListingV2(targetId, options), before);
    await click('Revise unsent facts');
    await until(
      () =>
        evaluate(
          `!!document.querySelector('section[aria-label="Reference draft editor"] fieldset:not(:disabled)') && ![...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Send reviewed draft')`,
        ),
      'revise in memory',
    );
    await evaluate(
      `(()=>{const l=[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Apply this selection'));l.querySelector('input').click()})()`,
    );
    await click('Review reference draft');
    await until(() => enabled('Send reviewed draft'), 'review revised original');
    await click('Send reviewed draft');
    await until(() => evaluate(pendingVisible), 'lost applied draft reply');
    checks.push(
      'New review and revise stay in memory with no plaintext retention or SQL write until explicit encrypted send.',
    );
  }
  const retained = await evaluate(storage);
  assert.equal(Object.keys(retained).length, 1);
  assert.ok(!JSON.stringify(retained).includes(canary));
  const committed = await sdk.getStaffListingV2(targetId, options);
  assert.notEqual(committed.latest.version, before.latest.version);
  checks.push(
    'A lost applied reply keeps exact ciphertext and locks competing edits while the signed SQL save is already committed.',
  );
  await reload();
  await until(() => evaluate(pendingVisible), 'encrypted reload');
  assert.deepEqual(await evaluate(storage), retained);
  checks.push(
    'Actual reload reopens the exact encrypted original after current signed resource and historical catalogue checks.',
  );
  const downloads = join(bundle.root, 'draft-downloads');
  await mkdir(downloads);
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads }, null);
  await until(() => enabled('Save encrypted recovery file'), 'encrypted export');
  await click('Save encrypted recovery file');
  let exported;
  await until(async () => {
    const files = (await readdir(downloads)).filter((n) => n.endsWith('.json'));
    if (files.length !== 1) return false;
    exported = join(downloads, files[0]);
    return (await readFile(exported, 'utf8')) === Object.values(retained)[0];
  }, 'exact encrypted file');
  await send('Target.closeTarget', { targetId: target }, null);
  target = (await send('Target.createTarget', { url: 'about:blank' }, null)).targetId;
  session = (await send('Target.attachToTarget', { targetId: target, flatten: true }, null))
    .sessionId;
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Page.navigate', { url: preview.current.origin + path });
  await until(ready, 'fresh current-authorized tab');
  assert.deepEqual(await evaluate(storage), {});
  await send('DOM.enable');
  const doc = await send('DOM.getDocument'),
    node = await send('DOM.querySelector', {
      nodeId: doc.root.nodeId,
      selector: 'input[type=file]',
    });
  await send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [exported] });
  await until(() => evaluate(pendingVisible), 'exact encrypted import');
  assert.deepEqual(await evaluate(storage), retained);
  checks.push(
    'The actual downloaded encrypted file restores unchanged in a fresh tab after tab closure, under the same running Next/API/ephemeral SQL processes.',
  );
  await click('Recover original');
  await until(() => enabled('Use saved result'), 'exact GET outcome');
  assert.deepEqual(await evaluate(storage), {});
  assert.deepEqual(await sdk.getStaffListingV2(targetId, options), committed);
  assert.equal(
    wire.filter(
      (x) =>
        /reference-draft-operations/.test(x.path) &&
        !x.path.endsWith('/recover') &&
        x.status === 502,
    ).length,
    1,
  );
  assert.equal(draftPosts.length, 1);
  checks.push(
    'Exact historical receipt recovery releases ciphertext with one failed-reply save and no additional draft POST or SQL change.',
  );
  await evaluate('globalThis.__draft543Handoff = true');
  await click('Use saved result');
  await until(
    () =>
      evaluate(
        `location.pathname===${JSON.stringify(path)} && !Object.hasOwn(globalThis,'__draft543Handoff') && !!document.querySelector('section[aria-label="Reference draft editor"] input[type=file]:not(:disabled)')`,
      ),
    'fresh current draft',
  );
  console.log(
    JSON.stringify({
      policy: 'actual-next-reference-draft-browser-v1',
      author,
      scenario,
      browser,
      tests: checks,
      networkInterceptionUsed: false,
      actualNextAndSignedApi: true,
      ephemeralPGlite: true,
      actualTabClosureVerified: true,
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
        'Synthetic draft diagnostic:',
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
    assert.ok(basename(target).startsWith('realtor-reference-draft-browser-'));
    await rm(target, { recursive: true, force: false });
  }
}
