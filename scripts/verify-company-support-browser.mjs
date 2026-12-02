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
import { openCompanySupportGatewayFixture } from '../apps/api/tests/company-support-gateway-scenarios.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const projectId = 'realtor-synthetic-staging';
const baseTemp = await realpath(tmpdir()),
  temp = await mkdtemp(join(baseTemp, 'realtor-company-browser509-'));
const db = new PGlite();
let company,
  backend,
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
  company = await openCompanySupportGatewayFixture(origin, token);
  const gatewayConfig = company.harness.gatewayConfig;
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
        COMPANY_SUPPORT_HOP_KEY: gatewayConfig.hopKey,
        COMPANY_SUPPORT_GATEWAY_CONFIG: JSON.stringify({
          mode: 'synthetic-company-support-gateway-v1',
          applicationOrigin: origin,
          gatewayOrigin: gatewayConfig.gatewayOrigin,
          projectId,
          tenantId: gatewayConfig.tenantId,
        }),
        COMPANY_SUPPORT_FIREBASE_WEB_CONFIG: JSON.stringify({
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
      return (await fetch(origin + '/company/support/sign-in')).ok;
    } catch {
      return false;
    }
  }, 'compiled Next company page');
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
      if (
        u.origin === origin &&
        (u.pathname.startsWith('/company/support') || u.pathname.startsWith('/auth/'))
      )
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

  await navigate('/company/support/sign-in', origin);
  await until(
    () => evaluate("!!document.querySelector('input[type=email]:not(:disabled)')"),
    'company sign-in hydration',
  );
  async function fill(selector, value, textarea = false) {
    await evaluate(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)throw Error('Unavailable input');Object.getOwnPropertyDescriptor(${textarea ? 'HTMLTextAreaElement' : 'HTMLInputElement'}.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
    );
  }
  await fill('input[type=email]', 'synthetic@example.test');
  await fill('input[type=password]', 'synthetic-only-password');
  await click('Sign in with email');
  await until(
    () => evaluate("document.body.innerText.includes('You are signed in.')"),
    'company sign-in',
  );
  assert.equal(providerCalls, 1);
  const cookies = (await send('Network.getCookies', { urls: [origin] })).cookies;
  assert.ok(cookies.some((c) => c.name.includes('firebase_session_') && c.httpOnly));
  assert.equal(
    await evaluate(
      `JSON.stringify({local:{...localStorage},session:{...sessionStorage}}).includes('synthetic-signature')`,
    ),
    false,
  );
  await navigate('/company/support', origin);
  await until(
    () =>
      evaluate(
        "!![...document.querySelectorAll('button')].find(b=>b.textContent==='Check company access'&&!b.disabled)",
      ),
    'company workspace hydration',
  );
  await click('Check company access');
  await until(
    () => evaluate("!!document.querySelector('fieldset:not(:disabled)')"),
    'current SQL company access',
  );
  await fill('fieldset input[maxlength="36"]', '00000000-0000-4000-8000-000000000080');
  await fill('textarea', 'Owned browser synthetic support consent', true);
  await evaluate("document.querySelector('input[type=checkbox]').click()");
  company.setLost();
  await click('Approve support');
  await until(
    () => evaluate("document.body.innerText.includes('result could not be confirmed')"),
    'lost committed acknowledgement',
  );
  assert.equal(company.sends(), 1);
  await click('Check company access');
  await until(
    () => evaluate("document.body.innerText.includes('Original approval recovery')"),
    'retained original',
  );
  assert.equal(await evaluate("document.querySelector('fieldset').disabled"), true);
  await click('Recover original receipt');
  await until(
    () => evaluate("document.body.innerText.includes('Finish approval recovery')"),
    'original receipt',
  );
  const original = (await company.ownerQuery('SELECT * FROM platform_private.support_grants')).rows;
  assert.equal(original.length, 1);
  await click('Finish approval recovery');
  await until(
    () => evaluate("!document.body.innerText.includes('Original approval recovery')"),
    'explicit receipt acknowledgement',
  );
  assert.equal(company.sends(), 1);
  await click('Revoke support approval');
  await until(
    () => evaluate("document.body.innerText.includes('Support available: No')"),
    'company revocation',
  );
  checks.push(
    'Maintained company consent form retained a lost committed approval, recovered its exact original, acknowledged explicitly and revoked without a second approval POST.',
  );
  await company.ownerQuery(
    "INSERT INTO platform_private.audit_events(tenant_id,grant_id,actor_id,kind) SELECT tenant_id,id,operator_id,'support_summary_read' FROM platform_private.support_grants CROSS JOIN generate_series(1,60) WHERE id=$1",
    [original[0].id],
  );
  await click('Read audit history');
  await until(
    () => evaluate('!!document.querySelector(\'section[aria-label="Support audit history"]\')'),
    'first audit history page',
  );
  assert.equal(
    await evaluate(
      'document.querySelectorAll(\'section[aria-label="Support audit history"] li\').length',
    ),
    25,
  );
  await click('Older audit events');
  await until(
    () => evaluate('!!document.querySelector(\'section[aria-label="Support audit history"]\')'),
    'second audit history page',
  );
  assert.equal(
    await evaluate(
      'document.querySelectorAll(\'section[aria-label="Support audit history"] li\').length',
    ),
    25,
  );
  await click('Older audit events');
  await until(
    () => evaluate("document.body.innerText.includes('End of audit history.')"),
    'last audit history page',
  );
  assert.equal(
    await evaluate(
      'document.querySelectorAll(\'section[aria-label="Support audit history"] li\').length',
    ),
    12,
  );
  assert.equal(
    (await company.ownerQuery('SELECT count(*)::int AS n FROM platform_private.audit_events'))
      .rows[0].n,
    62,
  );
  assert.equal(company.sends(), 1);
  checks.push(
    'Explicit maintained audit navigation reads all 62 events in three bounded pages, including equal timestamps, with no approval replay or extra history-read audit.',
  );
  await company.role('agent');
  await until(
    () =>
      evaluate(
        "!document.body.innerText.includes('Approval and audit') && document.querySelector('fieldset').disabled",
      ),
    'current role revocation',
    20000,
  );
  checks.push(
    'Current SQL admin-role loss cleared private approval/audit data through the current-access refresh.',
  );
  await company.role('admin');
  await click('Check company access');
  await until(
    () => evaluate("!!document.querySelector('fieldset:not(:disabled)')"),
    'admin access restored',
  );
  await fill('fieldset input[maxlength="36"]', '00000000-0000-4000-8000-000000000080');
  await fill('textarea', 'Held synthetic support consent', true);
  await evaluate("document.querySelector('input[type=checkbox]').click()");
  const held = await company.hold();
  await click('Approve support');
  await held.reached;
  await click('Sign out');
  await until(
    () => evaluate("document.body.innerText.includes('Signed out.')"),
    'logout while approval held',
  );
  held.release();
  await pause(200);
  assert.equal(await evaluate("document.body.innerText.includes('Approval and audit')"), false);
  assert.equal(
    (await company.identity.query('SELECT * FROM identity.company_support_browser_originals')).rows
      .length,
    1,
  );
  checks.push(
    'Logout during a held committed approval withheld the late acknowledgement and left its encrypted original recoverable.',
  );
  console.log(
    JSON.stringify({
      policy: 'owned-company-support-browser-v1',
      browser: (await send('Browser.getVersion', {}, null)).product,
      checks,
      providerCalls,
      directoryReads: reads,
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
      policy: 'owned-company-support-browser-v1',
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
  if (company) await company.close();
  await db.close();
  const resolved = await realpath(temp);
  assert.equal(dirname(resolved), baseTemp);
  assert.ok(basename(resolved).startsWith('realtor-company-browser509-'));
  await rm(resolved, { recursive: true, force: false });
}
