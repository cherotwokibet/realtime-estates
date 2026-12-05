// Owned Chromium + compiled Next owner invitation flow; SDK REST/Admin responses are fixtures.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, access, realpath, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { reserveLoopbackPort } from './loopback-port.mjs';
import { createDevelopmentServer } from '../apps/api/dist/http.js';
import { createCompanyOwnerRecipientHttp } from '../apps/api/dist/company-owner-recipient-http.js';
import { createFirebaseBrowserIdentity } from '../apps/api/dist/firebase-browser-identity.js';
import { createPostgresBrowserIdentityStore } from '../apps/api/dist/browser-identity-store.js';
import { createFirebaseTokenVerifier } from '../apps/api/dist/firebase-identity.js';
import { createFirebaseApiActorResolver } from '../apps/api/dist/hosted-api.js';
import {
  firebaseOwnerFixture,
  ownedFirebaseSigner,
  projectId,
} from '../apps/api/tests/company-owner-firebase-fixture.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const baseTemp = await realpath(tmpdir()),
  temp = await mkdtemp(join(baseTemp, 'realtor-owner-browser524-'));
const journalKey = randomBytes(32).toString('hex'),
  f = await firebaseOwnerFixture({ journalKey, companyNumber: 24 });
let backend,
  reservation,
  next,
  chrome,
  socket,
  session,
  owner,
  serial = 0,
  log = '',
  providerCalls = 0;
const pending = new Map(),
  providerRequests = [],
  wire = [],
  checks = [];
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 45000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await pause(75);
  }
  throw Error('Timed out: ' + label);
}
function send(method, params = {}, target = session) {
  return new Promise((resolve, reject) => {
    const id = ++serial,
      timer = setTimeout(() => {
        pending.delete(id);
        reject(Error('Owned browser command deadline.'));
      }, 30000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params, ...(target ? { sessionId: target } : {}) }));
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
async function click(text) {
  assert.equal(
    await evaluate(
      `(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b||b.disabled)return false;b.click();return true;})()`,
    ),
    true,
  );
}
async function navigate(path, origin) {
  await send('Page.navigate', { url: origin + path });
  await until(async () => {
    try {
      return await evaluate(
        `location.pathname===${JSON.stringify(path)} && document.readyState==='complete'`,
      );
    } catch {
      return false;
    }
  }, 'document ' + path);
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exit = once(child, 'exit');
  child.kill();
  await Promise.race([exit, pause(5000)]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL');
    await exit;
  }
}
try {
  assert.notEqual(process.env.NODE_ENV, 'production');
  reservation = await reserveLoopbackPort();
  const appPort = reservation.port,
    origin = 'http://127.0.0.1:' + appPort;
  const signer = ownedFirebaseSigner(f.request.ownerEmail),
    token = await signer.token('owner524');
  await f.db.exec(
    await readFile(join(root, 'database/proposals/firebase-api-binding-lookup.sql'), 'utf8'),
  );
  owner = createCompanyOwnerRecipientHttp({
    mode: 'synthetic-owner-recipient-http-v1',
    origin,
    recipient: {
      mode: 'synthetic-owner-recipient-original-v1',
      request: f.request,
      encryptionKeyHex: journalKey,
      identity: { projectId },
      identityOptions: signer.identityOptions,
      provisioningDatabase: f.provisioningDatabase,
      companyDatabase: f.companyDatabase,
    },
  });
  const bridge = createFirebaseBrowserIdentity(
    {
      projectId,
      tenantId: f.request.tenantId,
      applicationOrigin: origin,
      allowLoopbackHttpForTests: true,
    },
    createPostgresBrowserIdentityStore(f.db, randomBytes(32).toString('hex')),
    createFirebaseTokenVerifier(
      { projectId },
      createFirebaseApiActorResolver(f.companyDatabase, f.request.tenantId),
      signer.identityOptions,
    ),
  );
  const hopKey = randomBytes(32).toString('hex');
  backend = createDevelopmentServer(async (request) => {
    const supplied = request.headers.get('x-owner-preview-token') ?? '';
    if (
      supplied.length !== hopKey.length ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(hopKey)) ||
      request.headers.get('x-owner-application-origin') !== origin
    )
      return Response.json({ error: 'UNAVAILABLE' }, { status: 403 });
    const pathname = new URL(request.url).pathname,
      headers = new Headers({ origin });
    for (const name of ['content-type', 'authorization', 'cookie', 'x-csrf-token']) {
      const value = request.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    const normalized = new Request(origin + pathname, {
      method: request.method,
      headers,
      ...(request.method === 'POST' ? { body: await request.text() } : {}),
    });
    return pathname.startsWith('/owner-invitation/')
      ? owner.handle(normalized)
      : bridge.handle(normalized);
  });
  backend.listen(0, '127.0.0.1');
  await once(backend, 'listening');
  const upstreamOrigin = 'http://127.0.0.1:' + backend.address().port;
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !/^(OWNER_|OPERATOR_|TENANT_|FIREBASE_|BROWSER_IDENTITY|HOSTED_|SUPPORT_|COMPANY_SUPPORT_|STAFF_|WEB_|GOOGLE_APPLICATION_CREDENTIALS|K_SERVICE)/.test(
          key,
        ),
    ),
  );
  await reservation.release();
  reservation = undefined;
  next = spawn(
    process.execPath,
    [
      join(root, 'node_modules/next/dist/bin/next'),
      'start',
      '-p',
      String(appPort),
      '-H',
      '127.0.0.1',
    ],
    {
      cwd: join(root, 'apps/admin'),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...inherited,
        NODE_ENV: 'production',
        APP_ENV: 'synthetic',
        NEXT_TELEMETRY_DISABLED: '1',
        TENANT_SLUG: f.request.brand.slug,
        TENANT_MANIFEST_JSON: JSON.stringify({
          policy: 'realtor-tenant-manifest-v1',
          slug: f.request.brand.slug,
          brand: f.request.brand,
          features: { advisorProfiles: false, contactActions: true },
        }),
        OWNER_INVITATION_PREVIEW_TOKEN: hopKey,
        OWNER_INVITATION_PREVIEW_CONFIG: JSON.stringify({
          policy: 'owned-loopback-owner-browser-v1',
          applicationOrigin: origin,
          upstreamOrigin,
          invitationId: f.request.operationId,
          tenantId: f.request.tenantId,
          projectId,
        }),
        FIREBASE_WEB_CONFIG: JSON.stringify({
          projectId,
          authDomain: projectId + '.firebaseapp.com',
          apiKey: 'AIza' + 'x'.repeat(35),
          appId: '1:123456:web:abcdef123456',
        }),
      },
    },
  );
  const collect = (b) => {
    log = (log + b.toString()).slice(-8192);
  };
  next.stdout.on('data', collect);
  next.stderr.on('data', collect);
  const pagePath = '/owner-setup/' + f.request.operationId;
  await until(async () => {
    if (next.exitCode !== null) throw Error('Owned Next exited');
    try {
      return (await fetch(origin + pagePath)).ok;
    } catch {
      return false;
    }
  }, 'compiled owner page');
  const html = await (await fetch(origin + pagePath)).text();
  for (const secret of [hopKey, journalKey, f.secret, upstreamOrigin])
    assert.equal(html.includes(secret), false);
  assert.equal(
    (await fetch(origin + '/owner-setup/00000000-0000-4000-8000-000000000099')).status,
    404,
  );
  let executable = process.env.CHROME_PATH;
  if (!executable)
    for (const file of process.platform === 'win32'
      ? [
          'C:/Program Files/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        ]
      : ['/usr/bin/google-chrome', '/usr/bin/chromium']) {
      try {
        await access(file);
        executable = file;
        break;
      } catch {}
    }
  assert.ok(executable, 'Installed Chromium required; no skip.');
  chrome = spawn(
    executable,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      '--user-data-dir=' + temp,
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
      const p = (await readFile(join(temp, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
      endpoint = 'ws://127.0.0.1:' + p[0] + p[1];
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
    } else if (m.method === 'Fetch.requestPaused')
      void (async () => {
        const url = new URL(m.params.request.url);
        let body;
        providerRequests.push({ path: url.pathname, method: m.params.request.method });
        if (m.params.request.method === 'OPTIONS') body = {};
        else if (
          url.hostname === 'identitytoolkit.googleapis.com' &&
          url.pathname.endsWith('/accounts:signInWithPassword')
        ) {
          providerCalls++;
          body = {
            kind: 'identitytoolkit#VerifyPasswordResponse',
            localId: 'owner524',
            email: f.request.ownerEmail,
            displayName: 'Synthetic Operator',
            idToken: token,
            registered: true,
            refreshToken: 'synthetic-memory-only-refresh',
            expiresIn: '3600',
          };
        } else if (
          url.hostname === 'identitytoolkit.googleapis.com' &&
          url.pathname.endsWith('/accounts:lookup')
        )
          body = {
            users: [
              {
                localId: 'owner524',
                email: f.request.ownerEmail,
                emailVerified: true,
                providerUserInfo: [
                  {
                    providerId: 'password',
                    email: f.request.ownerEmail,
                    rawId: f.request.ownerEmail,
                  },
                ],
              },
            ],
          };
        else if (
          url.hostname === 'identitytoolkit.googleapis.com' &&
          url.pathname.endsWith('/recaptchaConfig')
        )
          body = { recaptchaKey: '', recaptchaEnforcementState: [] };
        else throw Error('Unexpected synthetic provider endpoint.');
        await send(
          'Fetch.fulfillRequest',
          {
            requestId: m.params.requestId,
            responseCode: 200,
            responseHeaders: [
              { name: 'Content-Type', value: 'application/json' },
              { name: 'Access-Control-Allow-Origin', value: origin },
              { name: 'Access-Control-Allow-Headers', value: '*' },
              { name: 'Access-Control-Allow-Methods', value: 'POST, GET, OPTIONS' },
            ],
            body: Buffer.from(JSON.stringify(body)).toString('base64'),
          },
          m.sessionId,
        );
      })().catch(() => {
        void send(
          'Fetch.failRequest',
          { requestId: m.params.requestId, errorReason: 'BlockedByClient' },
          m.sessionId,
        ).catch(() => {});
      });
    else if (m.method === 'Network.responseReceived') {
      const u = new URL(m.params.response.url);
      if (u.origin === origin) wire.push({ path: u.pathname, status: m.params.response.status });
    }
  });
  const target = (await send('Target.createTarget', { url: 'about:blank' }, null)).targetId;
  session = (await send('Target.attachToTarget', { targetId: target, flatten: true }, null))
    .sessionId;
  for (const method of ['Page.enable', 'Runtime.enable', 'Network.enable']) await send(method);
  await send('Fetch.enable', {
    patterns: [
      { urlPattern: 'https://identitytoolkit.googleapis.com/*' },
      { urlPattern: 'https://securetoken.googleapis.com/*' },
    ],
  });
  await navigate(pagePath, origin);
  const signIn = async () => {
    await until(
      () => evaluate("!!document.querySelector('input[type=email]:not(:disabled)')"),
      'owner panel hydration',
    );
    await evaluate(
      `(()=>{for(const [selector,value] of [['input[type=email]',${JSON.stringify(f.request.ownerEmail)}],['input[type=password]','synthetic-only-password']]){const e=document.querySelector(selector);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));}})()`,
    );
    await click('Sign in with email');
    await until(
      () => evaluate("document.body.innerText.includes('You are signed in.')"),
      'owner activation and cookie exchange',
    );
  };
  await signIn();
  const original = (
    await f.db.query(
      'SELECT owner_claimed_by FROM app_private.company_onboarding WHERE operation_id=$1',
      [f.request.operationId],
    )
  ).rows[0].owner_claimed_by;
  assert.ok(original);
  assert.equal(providerCalls, 1);
  checks.push(
    'Maintained owner page activated the invited identity through compiled Next, protected owned HTTP and actual local SQL cookie state.',
  );
  assert.equal(
    (
      await f.db.query('SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1', [
        f.request.tenantId,
      ])
    ).rows[0].n,
    1,
  );
  const cookies = (await send('Network.getCookies', { urls: [origin] })).cookies;
  assert.ok(cookies.some((c) => c.httpOnly));
  assert.equal(
    await evaluate(
      `JSON.stringify({local:{...localStorage},session:{...sessionStorage}}).includes(${JSON.stringify(token)})`,
    ),
    false,
  );
  checks.push(
    'Session is HttpOnly; activation secrets, private hop configuration and provider token are absent from public HTML or browser storage.',
  );
  const capture = await send('Page.captureScreenshot', { format: 'png' });
  const screenshotDirectory = join(
    root,
    process.env.GITHUB_ACTIONS === 'true' ? '.staging-artifacts/owner-browser' : 'docs/evidence',
  );
  await mkdir(screenshotDirectory, { recursive: true });
  const screenshot = join(
    screenshotDirectory,
    'onboarding524-owner-browser-' + Date.now() + '.png',
  );
  await writeFile(screenshot, Buffer.from(capture.data, 'base64'), { flag: 'wx' });
  await navigate(pagePath, origin);
  await until(
    () => evaluate("!!document.querySelector('input[type=email]:not(:disabled)')"),
    'existing cookie cannot accept invitation',
  );
  await signIn();
  assert.equal(providerCalls, 2);
  assert.equal(
    (
      await f.db.query(
        'SELECT owner_claimed_by FROM app_private.company_onboarding WHERE operation_id=$1',
        [f.request.operationId],
      )
    ).rows[0].owner_claimed_by,
    original,
  );
  assert.equal(
    (
      await f.db.query('SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1', [
        f.request.tenantId,
      ])
    ).rows[0].n,
    1,
  );
  checks.push(
    'Reload requires deliberate sign-in while original replay retains one owner membership.',
  );
  await click('Sign out');
  await until(
    () => evaluate("!!document.querySelector('input[type=email]:not(:disabled)')"),
    'SQL logout',
  );
  assert.equal(
    (await f.db.query("SELECT count(*)::int n FROM identity.browser_state WHERE kind='session'"))
      .rows[0].n,
    0,
  );
  checks.push('Maintained logout clears the actual encrypted SQL session.');
  await stop(next);
  next = spawn(
    process.execPath,
    [
      join(root, 'node_modules/next/dist/bin/next'),
      'start',
      '-p',
      String(appPort),
      '-H',
      '127.0.0.1',
    ],
    {
      cwd: join(root, 'apps/admin'),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...inherited,
        NODE_ENV: 'production',
        APP_ENV: 'synthetic',
        NEXT_TELEMETRY_DISABLED: '1',
        TENANT_SLUG: f.request.brand.slug,
        TENANT_MANIFEST_JSON: JSON.stringify({
          policy: 'realtor-tenant-manifest-v1',
          slug: f.request.brand.slug,
          brand: f.request.brand,
          features: { advisorProfiles: false, contactActions: true },
        }),
      },
    },
  );
  next.stdout.on('data', collect);
  next.stderr.on('data', collect);
  await until(async () => {
    try {
      return (await fetch(origin + pagePath)).status === 404;
    } catch {
      return false;
    }
  }, 'default-off owner page');
  assert.equal(
    (
      await fetch(origin + '/owner-invitation/' + f.request.operationId, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: '{}',
      })
    ).status,
    503,
  );
  checks.push(
    'Without explicit preview configuration the maintained owner page is unavailable and activation refuses admission.',
  );
  console.log(
    JSON.stringify({
      policy: 'owned-owner-sign-in-browser-v1',
      checks,
      providerCalls,
      providerResponsesInjected: true,
      ownedSignatures: true,
      realGoogleVerification: false,
      realDevice: false,
      wire,
      screenshot,
    }),
  );
} catch (error) {
  console.error(
    JSON.stringify({
      policy: 'owned-owner-sign-in-browser-v1',
      failed: true,
      nextLog: log,
      providerCalls,
      providerRequests,
      wire,
      visible:
        socket?.readyState === WebSocket.OPEN
          ? await evaluate('document.body.innerText').catch(() => null)
          : null,
    }),
  );
  throw error;
} finally {
  if (socket?.readyState === WebSocket.OPEN) {
    await send('Browser.close', {}, null).catch(() => {});
    socket.close();
  }
  for (const p of pending.values()) {
    clearTimeout(p.timer);
    p.reject(Error('Owned browser closed'));
  }
  pending.clear();
  await stop(chrome);
  await stop(next);
  await reservation?.release();
  if (backend) {
    backend.closeAllConnections();
    await new Promise((r) => backend.close(r));
  }
  owner?.close();
  await f.close();
  const resolved = await realpath(temp);
  assert.equal(dirname(resolved), baseTemp);
  assert.ok(basename(resolved).startsWith('realtor-owner-browser524-'));
  await rm(resolved, { recursive: true, force: false });
}
