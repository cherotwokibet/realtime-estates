// Owned disposable Chromium + compiled Next + real local HTTP/session SQL.
// Firebase client REST and Admin verification responses are synthetic; no real provider/account proof.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, access, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { PGlite } from '@electric-sql/pglite';
import { createDevelopmentServer } from '../apps/api/dist/http.js';
import { createFirebaseOperatorBrowserIdentity } from '../apps/api/dist/firebase-browser-identity.js';
import { createPostgresOperatorBrowserIdentityStore } from '../apps/api/dist/browser-identity-store.js';
import { createOperatorBrowserGatewayBackend } from '../apps/api/dist/operator-browser-gateway.js';
const root = fileURLToPath(new URL('../', import.meta.url));
const projectId = 'realtor-synthetic-staging',
  operatorId = '00000000-0000-4000-8000-000000494080';
const baseTemp = await realpath(tmpdir()),
  temp = await mkdtemp(join(baseTemp, 'realtor-operator-browser508-'));
const db = new PGlite();
let backend,
  next,
  chrome,
  socket,
  session,
  serial = 0,
  log = '',
  providerCalls = 0,
  reads = 0,
  hold;
const pending = new Map(),
  providerRequests = [],
  wire = [],
  checks = [];
async function port() {
  const s = createServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}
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
  const appPort = await port(),
    origin = 'http://127.0.0.1:' + appPort;
  for (const name of ['browser-identity-state.sql', 'operator-browser-state.sql'])
    await db.exec(await readFile(join(root, 'database/proposals', name), 'utf8'));
  await db.exec(`CREATE TABLE owned_operator(active boolean NOT NULL);INSERT INTO owned_operator VALUES(true);
 CREATE TABLE owned_directory(display_name text NOT NULL);INSERT INTO owned_directory VALUES('Owned operator directory 508');`);
  const seconds = Math.floor(Date.now() / 1000);
  const token =
    Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url') +
    '.' +
    Buffer.from(
      JSON.stringify({
        sub: 'operator507',
        user_id: 'operator507',
        aud: projectId,
        iss: 'https://securetoken.google.com/' + projectId,
        iat: seconds,
        exp: seconds + 3600,
        auth_time: seconds,
        email: 'synthetic@example.test',
        email_verified: true,
        firebase: { sign_in_provider: 'password' },
      }),
    ).toString('base64url') +
    '.synthetic-signature';
  const bridge = createFirebaseOperatorBrowserIdentity(
    {
      mode: 'synthetic-operator-browser-v1',
      projectId,
      applicationOrigin: origin,
      allowLoopbackHttpForTests: true,
    },
    createPostgresOperatorBrowserIdentityStore(db, randomBytes(32).toString('hex')),
    async (value) => {
      if (value !== token || !(await db.query('SELECT active FROM owned_operator')).rows[0].active)
        throw Error();
      return { actorId: operatorId, expiresAt: (seconds + 3600) * 1000 };
    },
  );
  const grant = '00000000-0000-4000-8000-000000509080',
    validUntil = Date.now() + 600000;
  await db.exec(
    'CREATE TABLE owned_support(active boolean); INSERT INTO owned_support VALUES(true); CREATE TABLE owned_support_audit(id int);',
  );
  let supportReads = 0;
  const hopKey = randomBytes(32).toString('hex');
  backend = createDevelopmentServer(
    createOperatorBrowserGatewayBackend(
      { mode: 'synthetic-operator-gateway-v1', hopKey },
      bridge,
      async (identity) => {
        assert.equal(identity.operatorId, operatorId);
        reads++;
        const checkedAt = Date.now();
        const rows = (await db.query('SELECT display_name FROM owned_directory')).rows;
        const response = Response.json({
          policy: 'synthetic-platform-directory-lease-v1',
          items: rows.map((r) => ({
            tenantId: '00000000-0000-4000-8000-000000000001',
            slug: 'owned-synthetic-estates',
            displayName: r.display_name,
            enabled: true,
          })),
          limit: 25,
          after: null,
          checkedAt,
          validUntil: checkedAt + 15000,
        });
        if (hold) {
          hold.arrive();
          await hold.promise;
          hold = null;
        }
        return response;
      },
      {
        read: async (identity, reference) => {
          assert.equal(identity.operatorId, operatorId);
          if (
            reference !== grant ||
            !(await db.query('SELECT active FROM owned_support')).rows[0].active
          )
            return Response.json({ error: 'denied' }, { status: 403 });
          supportReads++;
          await db.query('INSERT INTO owned_support_audit VALUES($1)', [supportReads]);
          return Response.json({
            policy: 'synthetic-platform-support-v1',
            summary: {
              tenantId: '00000000-0000-4000-8000-000000000001',
              grantId: grant,
              auditId: '00000000-0000-4000-8000-' + String(509100 + supportReads).padStart(12, '0'),
              listingCount: 9,
              pendingReviewCount: 3,
            },
            validUntil,
          });
        },
        authority: async (_, reference) => {
          if (
            reference !== grant ||
            !(await db.query('SELECT active FROM owned_support')).rows[0].active
          )
            return Response.json({ error: 'denied' }, { status: 403 });
          const checkedAt = Date.now();
          return Response.json({
            policy: 'synthetic-platform-support-authority-v1',
            tenantId: '00000000-0000-4000-8000-000000000001',
            grantId: grant,
            validUntil,
            checkedAt,
            observedUntil: checkedAt + 15000,
          });
        },
      },
    ),
  );
  backend.listen(0, '127.0.0.1');
  await once(backend, 'listening');
  const gatewayOrigin = 'http://127.0.0.1:' + backend.address().port;
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) =>
        !/^(?:OPERATOR_|FIREBASE_|BROWSER_IDENTITY|HOSTED_|SUPPORT_|STAFF_|WEB_|GOOGLE_APPLICATION_CREDENTIALS)/.test(
          k,
        ),
    ),
  );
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
        NODE_ENV: 'development',
        APP_ENV: 'staging',
        NEXT_TELEMETRY_DISABLED: '1',
        OPERATOR_BROWSER_HOP_KEY: hopKey,
        OPERATOR_BROWSER_GATEWAY_CONFIG: JSON.stringify({
          mode: 'synthetic-operator-gateway-v1',
          applicationOrigin: origin,
          gatewayOrigin,
          projectId,
        }),
        OPERATOR_FIREBASE_WEB_CONFIG: JSON.stringify({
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
  await until(async () => {
    if (next.exitCode !== null) throw Error('Owned Next exited.');
    try {
      return (await fetch(origin + '/operator/sign-in')).ok;
    } catch {
      return false;
    }
  }, 'compiled Next operator page');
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
            localId: 'operator507',
            email: 'synthetic@example.test',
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
                localId: 'operator507',
                email: 'synthetic@example.test',
                emailVerified: true,
                providerUserInfo: [
                  {
                    providerId: 'password',
                    email: 'synthetic@example.test',
                    rawId: 'synthetic@example.test',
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
      if (u.origin === origin && u.pathname.startsWith('/operator/'))
        wire.push({ path: u.pathname, status: m.params.response.status });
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
  await navigate('/operator/sign-in', origin);
  await until(
    () => evaluate("!!document.querySelector('input[type=email]:not(:disabled)')"),
    'operator sign-in hydration',
  );
  await evaluate(
    `(()=>{for(const [selector,value] of [['input[type=email]','synthetic@example.test'],['input[type=password]','synthetic-only-password']]){const e=document.querySelector(selector);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));}})()`,
  );
  await click('Sign in with email');
  await until(
    () => evaluate("document.body.innerText.includes('You are signed in.')"),
    'operator password exchange',
  );
  assert.equal(providerCalls, 1);
  const cookies = (await send('Network.getCookies', { urls: [origin] })).cookies;
  assert.equal(cookies.filter((c) => c.name.includes('firebase_operator_session_')).length, 1);
  assert.equal(cookies.filter((c) => c.name.includes('firebase_operator_login_')).length, 0);
  assert.ok(cookies.every((c) => c.httpOnly));
  assert.equal(await evaluate(`document.cookie.includes('firebase_operator_session_')`), false);
  assert.equal(
    await evaluate(
      `JSON.stringify({local:{...localStorage},session:{...sessionStorage}}).includes('synthetic-signature')`,
    ),
    false,
  );
  checks.push(
    'Maintained Firebase password panel exchanged once through actual Next and private HTTP; session is HttpOnly, nonce is cleared and provider token is absent from web storage.',
  );
  await navigate('/operator', origin);
  await until(
    () =>
      evaluate(
        "!![...document.querySelectorAll('button')].find(b=>b.textContent==='Read company directory'&&!b.disabled)",
      ),
    'operator workspace hydration',
  );
  await click('Read company directory');
  await until(
    () => evaluate("document.body.innerText.includes('Owned operator directory 508')"),
    'current directory',
  );
  await evaluate(
    `new BroadcastChannel('realtor-hosted-auth-v1').postMessage({type:'auth-changed',reason:'signing-out'})`,
  );
  await pause(100);
  assert.equal(await evaluate("!!document.querySelector('table')"), true);
  await until(() => evaluate("!document.querySelector('table')"), 'directory lease expiry', 20000);
  checks.push('The maintained directory clears at its 15-second observation deadline.');
  await evaluate(
    `(()=>{const e=document.querySelector('#operator-support-reference');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(grant)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
  );
  await click('Read approved support summary');
  await until(
    () => evaluate('!!document.querySelector(\'article[aria-label="Approved support summary"]\')'),
    'consented support read',
  );
  assert.equal(supportReads, 1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM owned_support_audit')).rows[0].n, 1);
  await until(
    () => evaluate('!document.querySelector(\'article[aria-label="Approved support summary"]\')'),
    'support observation expiry',
    20000,
  );
  await db.exec('UPDATE owned_support SET active=false');
  await click('Read approved support summary');
  await until(
    () => evaluate("document.body.innerText.includes('Operator access could not be confirmed')"),
    'consent revocation',
  );
  assert.equal(supportReads, 1);
  checks.push(
    'Maintained support summary records one read, expires its observation after 15 seconds and refuses a revoked approval without another audit read.',
  );
  await db.exec('UPDATE owned_operator SET active=false');
  await click('Read company directory');
  await until(
    () => evaluate("document.body.innerText.includes('Operator access could not be confirmed')"),
    'binding revocation',
  );
  assert.equal(await evaluate("!!document.querySelector('table')"), false);
  await db.exec('UPDATE owned_operator SET active=true');
  checks.push('Current backend binding revocation prevents another read.');
  let release, arrive;
  const reached = new Promise((r) => {
    arrive = r;
  });
  hold = {
    promise: new Promise((r) => {
      release = r;
    }),
    arrive,
  };
  await click('Read company directory');
  await reached;
  await evaluate(
    `new BroadcastChannel('realtor-operator-auth-v1').postMessage({type:'auth-changed',reason:'signing-out'})`,
  );
  await until(
    () => evaluate("document.body.innerText.includes('Operator sign-in changed')"),
    'operator cross-tab invalidation',
  );
  // Actual same-origin logout uses the public CSRF/session DTO; held directory cannot redisplay.
  assert.equal(
    await evaluate(
      `(async()=>{const s=await (await fetch('/operator/auth/session',{cache:'no-store'})).json();return (await fetch('/operator/auth/logout',{method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf},body:'{}'})).status})()`,
    ),
    200,
  );
  release();
  await pause(250);
  assert.equal(await evaluate("!!document.querySelector('table')"), false);
  assert.equal(
    await evaluate(
      `(async()=>{const r=await fetch('/operator/api/directory',{cache:'no-store'});return r.status})()`,
    ),
    401,
  );
  checks.push(
    'Operator cross-tab invalidation and committed logout suppress the held directory; a later read is denied.',
  );
  assert.equal(
    (
      await fetch(origin + '/operator/api/directory', {
        headers: { host: new URL(origin).host, 'x-platform-role': 'admin' },
      })
    ).status,
    400,
  );
  const accountRows = (
    await db.query(
      "SELECT count(*)::int AS n FROM identity.operator_browser_state WHERE kind='session'",
    )
  ).rows[0].n;
  assert.equal(accountRows, 0);
  console.log(
    JSON.stringify({
      policy: 'owned-operator-sign-in-browser-v1',
      browser: (await send('Browser.getVersion', {}, null)).product,
      checks,
      providerCalls,
      directoryReads: reads,
      supportReads,
      wire,
      providerResponsesInjected: true,
      realProviderVerified: false,
      realPostgresVerified: false,
      nativeDeviceVerified: false,
      productionActivated: false,
    }),
  );
} catch (error) {
  console.error(
    JSON.stringify({
      policy: 'owned-operator-sign-in-browser-v1',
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
    p.reject(Error('Owned browser closed.'));
  }
  pending.clear();
  await stop(chrome);
  await stop(next);
  if (backend) {
    backend.closeAllConnections();
    await new Promise((r) => backend.close(r));
  }
  await db.close();
  const resolved = await realpath(temp);
  assert.equal(dirname(resolved), baseTemp);
  assert.ok(basename(resolved).startsWith('realtor-operator-browser508-'));
  await rm(resolved, { recursive: true, force: false });
}
