import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createOwnerBrowserBackend } from '../dist/owner-browser-backend.js';
import { createPostgresBrowserIdentityStore } from '../dist/browser-identity-store.js';
import {
  firebaseOwnerFixture,
  ownedFirebaseSigner,
  projectId,
} from './company-owner-firebase-fixture.mjs';

test('maintained owner backend activates the pinned original, exchanges a SQL cookie and recovers it after replacement without another membership', async () => {
  const encryptionKeyHex = randomBytes(32).toString('hex'),
    browserKey = randomBytes(32).toString('hex'),
    transportToken = randomBytes(32).toString('hex');
  const f = await firebaseOwnerFixture({ journalKey: encryptionKeyHex, companyNumber: 26 });
  const applicationOrigin = 'http://127.0.0.1:35001',
    backendOrigin = 'http://127.0.0.1:35002',
    signer = ownedFirebaseSigner(f.request.ownerEmail);
  const make = () =>
    createOwnerBrowserBackend({
      mode: 'synthetic-owner-browser-backend-v1',
      applicationOrigin,
      backendOrigin,
      transportToken,
      recipient: {
        mode: 'synthetic-owner-recipient-original-v1',
        request: f.request,
        encryptionKeyHex,
        identity: { projectId },
        identityOptions: signer.identityOptions,
        provisioningDatabase: f.provisioningDatabase,
        companyDatabase: f.companyDatabase,
      },
      store: createPostgresBrowserIdentityStore(f.db, browserKey),
    });
  let core;
  const cookies = new Map();
  const send = async (path, body, extra = {}, target = core) => {
    const response = await target.handle(
      new Request(backendOrigin + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          origin: applicationOrigin,
          'x-owner-preview-token': transportToken,
          'x-owner-application-origin': applicationOrigin,
          cookie: [...cookies].map(([k, v]) => k + '=' + v).join('; '),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...extra,
        },
        ...(body === undefined
          ? {}
          : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
      }),
    );
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(';')[0],
        at = pair.indexOf('=');
      if (pair.slice(at + 1)) cookies.set(pair.slice(0, at), pair.slice(at + 1));
      else cookies.delete(pair.slice(0, at));
    }
    return response;
  };
  try {
    await f.db.exec(
      await readFile(
        new URL('../../../database/proposals/firebase-api-binding-lookup.sql', import.meta.url),
        'utf8',
      ),
    );
    core = make();
    for (const extra of [
      { 'x-owner-preview-token': '0'.repeat(64) },
      { 'x-owner-application-origin': 'http://127.0.0.1:9999' },
      { 'x-actor-id': f.request.operationId },
      { forwarded: 'host=caller' },
      { host: '127.0.0.1:9999' },
    ]) {
      assert.equal((await send('/auth/login', {}, extra)).status, 503);
    }
    assert.equal(
      (await f.db.query('SELECT count(*)::int n FROM identity.browser_state')).rows[0].n,
      0,
    );
    const login = await send('/auth/login', {});
    assert.equal(login.status, 200);
    const state = (await login.json()).state;
    const token = await signer.token('maintained-backend-owner-26');
    const activation = await send(
      '/owner-invitation/' + f.request.operationId,
      {},
      { authorization: 'Bearer ' + token },
    );
    assert.equal(activation.status, 200);
    assert.equal(activation.headers.has('set-cookie'), false);
    const result = await send('/auth/firebase', { state, idToken: token });
    assert.equal(result.status, 200);
    assert.ok(result.headers.getSetCookie().some((x) => x.includes('HttpOnly')));
    const session = await (await send('/auth/session')).json();
    assert.equal(session.account.tenantId, f.request.tenantId);
    const old = core;
    old.close();
    assert.equal((await send('/auth/session', undefined, {}, old)).status, 503);
    core = make();
    assert.deepEqual(await (await send('/auth/session')).json(), session);
    assert.equal(
      (
        await f.db.query('SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1', [
          f.request.tenantId,
        ])
      ).rows[0].n,
      1,
    );
    for (const secret of [encryptionKeyHex, browserKey, transportToken, token, f.secret])
      assert.equal(JSON.stringify(session).includes(secret), false);
    assert.equal((await send('/auth/logout', {}, { 'x-csrf-token': session.csrf })).status, 200);
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM identity.browser_state WHERE kind='session'"))
        .rows[0].n,
      0,
    );
    assert.equal((await send('/auth/login', '{"x":1,"x":2}')).status, 503);
  } finally {
    core?.close();
    await f.close();
  }
});

test('actual backend launcher refuses production, malformed, duplicate and credential override input without secret output', async () => {
  const secret = 'owned-not-a-real-secret-526';
  for (const [value, patch] of [
    ['{"secret":"' + secret + '"}', {}],
    ['{"policy":"x","policy":"y","secret":"' + secret + '"}', {}],
    ['{}', { NODE_ENV: 'production' }],
    ['{}', { K_SERVICE: 'owned-test' }],
  ]) {
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL('../../../scripts/owner-browser-backend.mjs', import.meta.url))],
      {
        cwd: fileURLToPath(new URL('../../../', import.meta.url)),
        env: { ...process.env, APP_ENV: 'synthetic', NODE_ENV: 'test', ...patch },
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 15000,
      },
    );
    let stdout = '',
      stderr = '';
    child.stdout.on('data', (b) => (stdout += b));
    child.stderr.on('data', (b) => (stderr += b));
    const done = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(value);
    assert.equal(await done, 1);
    assert.equal(stdout, '');
    assert.equal(
      stderr,
      'Synthetic owner browser backend unavailable. No secret output was produced.\n',
    );
    assert.equal(stderr.includes(secret), false);
  }
});
