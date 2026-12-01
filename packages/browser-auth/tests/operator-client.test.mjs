import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import SignInPanel from '../dist/SignInPanel.js';
import {
  createOperatorBrowserSignInClient,
  createBrowserSignInClient,
  SignInError,
} from '../dist/client.js';
const operatorId = '00000000-0000-4000-8000-000000000080',
  csrf = 'c'.repeat(43),
  state = 's'.repeat(43);
const account = { operatorId, expiresAt: new Date(Date.now() + 600000).toISOString() };
test('operator client uses only its own routes and account decoder, without changing company defaults', async () => {
  let signedIn = false,
    disposed = 0;
  const calls = [];
  const transport = async (path, init) => {
    calls.push(path);
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.redirect, 'error');
    if (path === '/operator/auth/login')
      return Response.json({ policy: 'firebase-operator-browser-login-v1', state });
    if (path === '/operator/auth/firebase') {
      assert.deepEqual(JSON.parse(init.body), { state, idToken: 'synthetic.payload.signature' });
      signedIn = true;
      return Response.json({ signedIn: true });
    }
    if (path === '/operator/auth/logout') {
      assert.equal(init.headers['X-CSRF-Token'], csrf);
      signedIn = false;
      return Response.json({ account: null });
    }
    assert.equal(path, '/operator/auth/session');
    return Response.json(signedIn ? { account, csrf } : { account: null, csrf: null });
  };
  const client = createOperatorBrowserSignInClient(
    () => ({
      password: async () => ({ idToken: async () => 'synthetic.payload.signature' }),
      dispose: async () => {
        disposed++;
      },
    }),
    transport,
  );
  assert.deepEqual(await client.getSession(), { account: null, csrf: null });
  assert.deepEqual(await client.signIn('password', 'synthetic@example.test', 'synthetic-only'), {
    account,
    csrf,
  });
  assert.equal(disposed, 1);
  assert.deepEqual(await client.logout({ csrf }), { account: null, csrf: null });
  assert.ok(calls.every((path) => path.startsWith('/operator/auth/')));
  const company = createBrowserSignInClient(
    () => {
      throw Error();
    },
    async (path) => {
      assert.equal(path, '/auth/session');
      return Response.json({ account, csrf });
    },
  );
  await assert.rejects(company.getSession());
  for (const changed of [
    { ...account, tenantId: operatorId },
    { actorId: operatorId, tenantId: operatorId, expiresAt: account.expiresAt },
    { ...account, accessToken: 'private' },
  ]) {
    const bad = createOperatorBrowserSignInClient(
      () => {
        throw Error();
      },
      async () => Response.json({ account: changed, csrf }),
    );
    await assert.rejects(bad.getSession());
  }
});
test('operator exchange remains one-shot on lost acknowledgement and rejected sessions clear authority', async () => {
  let exchanges = 0,
    disposed = 0;
  const client = createOperatorBrowserSignInClient(
    () => ({
      google: async () => ({ idToken: async () => 'synthetic.payload.signature' }),
      dispose: async () => {
        disposed++;
      },
    }),
    async (path) => {
      if (path === '/operator/auth/login')
        return Response.json({ policy: 'firebase-operator-browser-login-v1', state });
      if (path === '/operator/auth/firebase') {
        exchanges++;
        throw Error('lost acknowledgement');
      }
      return Response.json({ error: 'SIGN_IN_FAILED' }, { status: 401 });
    },
  );
  await assert.rejects(
    client.signIn('google'),
    (e) => e instanceof SignInError && e.kind === 'uncertain',
  );
  assert.equal(exchanges, 1);
  assert.equal(disposed, 1);
  assert.deepEqual(await client.getSession(), { account: null, csrf: null });
  const html = renderToStaticMarkup(
    createElement(SignInPanel, {
      config: {
        projectId: 'realtor-synthetic-staging',
        apiKey: 'public-synthetic',
        appId: 'synthetic',
        authDomain: 'synthetic',
      },
      profile: 'operator',
      title: 'Platform operator sign in',
      continueHref: '/operator',
    }),
  );
  assert.ok(html.includes('Use your platform operator account.'));
  assert.ok(!html.includes(operatorId));
  assert.ok(!html.includes('public-synthetic'));
});
