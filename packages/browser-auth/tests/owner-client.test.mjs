import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createOwnerBrowserSignInClient } from '../dist/client.js';
import SignInPanel from '../dist/SignInPanel.js';
import { createCompanyOwnerRecipientHttp } from '../../../apps/api/dist/company-owner-recipient-http.js';
import { createFirebaseBrowserIdentity } from '../../../apps/api/dist/firebase-browser-identity.js';
import { createPostgresBrowserIdentityStore } from '../../../apps/api/dist/browser-identity-store.js';
import { createFirebaseTokenVerifier } from '../../../apps/api/dist/firebase-identity.js';
import { createFirebaseApiActorResolver } from '../../../apps/api/dist/hosted-api.js';
import {
  firebaseOwnerFixture,
  ownedFirebaseSigner,
  projectId,
} from '../../../apps/api/tests/company-owner-firebase-fixture.mjs';

const binding = {
  policy: 'owner-invitation-browser-v1',
  invitationId: '00000000-0000-4000-8000-000000523001',
  tenantId: '00000000-0000-4000-8000-000000523002',
};

test('owner browser sign-in joins encrypted invitation activation and SQL cookie exchange, recovering a lost activation reply through deliberate reauthentication', async () => {
  const encryptionKeyHex = randomBytes(32).toString('hex'),
    f = await firebaseOwnerFixture({ journalKey: encryptionKeyHex });
  const origin = 'https://' + f.request.hostname,
    signer = ownedFirebaseSigner(f.request.ownerEmail);
  const owner = createCompanyOwnerRecipientHttp({
    mode: 'synthetic-owner-recipient-http-v1',
    origin,
    recipient: {
      mode: 'synthetic-owner-recipient-original-v1',
      request: f.request,
      encryptionKeyHex,
      identity: { projectId },
      identityOptions: signer.identityOptions,
      provisioningDatabase: f.provisioningDatabase,
      companyDatabase: f.companyDatabase,
    },
  });
  try {
    assert.ok(
      (await f.db.query("SELECT to_regclass('identity.browser_state') AS relation")).rows[0]
        .relation,
    );
    await f.db.exec(
      await readFile(
        new URL('../../../database/proposals/firebase-api-binding-lookup.sql', import.meta.url),
        'utf8',
      ),
    );
    const bridge = createFirebaseBrowserIdentity(
      { projectId, applicationOrigin: origin, tenantId: f.request.tenantId },
      createPostgresBrowserIdentityStore(f.db, randomBytes(32).toString('hex')),
      createFirebaseTokenVerifier(
        { projectId },
        createFirebaseApiActorResolver(f.companyDatabase, f.request.tenantId),
        signer.identityOptions,
      ),
    );
    const cookies = new Map(),
      calls = [],
      statuses = [];
    let lost = true,
      disposals = 0,
      loseCookie = false;
    const make = () =>
      createOwnerBrowserSignInClient(
        () => ({
          async google() {
            return { idToken: () => signer.token('browser-owner-non-uuid') };
          },
          async password() {
            throw Error('unused');
          },
          async dispose() {
            disposals++;
          },
        }),
        {
          policy: binding.policy,
          invitationId: f.request.operationId,
          tenantId: f.request.tenantId,
        },
        async (pathname, options) => {
          calls.push(pathname);
          const request = new Request(origin + pathname, {
            ...options,
            headers: {
              ...options.headers,
              origin,
              ...(options.credentials === 'same-origin'
                ? { cookie: [...cookies].map(([k, v]) => k + '=' + v).join('; ') }
                : {}),
            },
          });
          if (pathname.startsWith('/owner-invitation/')) {
            assert.equal(options.credentials, 'omit');
            assert.equal(options.body, '{}');
            const result = await owner.handle(request);
            if (lost) {
              lost = false;
              assert.equal(result.status, 200);
              throw Error('Owned lost activation reply');
            }
            return result;
          }
          const response = await bridge.handle(request);
          statuses.push([pathname, response.status]);
          if (!response.ok && pathname !== '/auth/session')
            throw Error('Owned bridge status ' + pathname + ': ' + response.status);
          for (const line of response.headers.getSetCookie()) {
            const pair = line.split(';')[0],
              at = pair.indexOf('=');
            if (!pair.slice(at + 1)) cookies.delete(pair.slice(0, at));
            else cookies.set(pair.slice(0, at), pair.slice(at + 1));
          }
          if (pathname === '/auth/firebase' && loseCookie) {
            loseCookie = false;
            throw Error('Owned lost cookie acknowledgement');
          }
          return response;
        },
      );
    const one = make();
    await assert.rejects(one.signIn('google'), (e) => e.kind === 'uncertain');
    assert.equal(calls.includes('/auth/firebase'), false);
    assert.deepEqual(await one.getSession(), { account: null, csrf: null });
    const actor = (await f.db.query('SELECT owner_claimed_by FROM app_private.company_onboarding'))
      .rows[0].owner_claimed_by;
    assert.ok(actor);
    const two = make();
    loseCookie = true;
    await assert.rejects(two.signIn('google'), (e) => e.kind === 'uncertain');
    const signed = await two.getSession().catch(() => {
      assert.fail(JSON.stringify(statuses));
    });
    assert.equal(signed.account.actorId, actor);
    assert.equal(signed.account.tenantId, f.request.tenantId);
    assert.equal(
      (
        await f.db.query('SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1', [
          f.request.tenantId,
        ])
      ).rows[0].n,
      1,
    );
    assert.equal(disposals, 2);
    assert.deepEqual(await make().getSession(), { account: null, csrf: null }); // existing cookie cannot accept another invitation
    await two.logout(signed);
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM identity.browser_state WHERE kind='session'"))
        .rows[0].n,
      0,
    );
  } finally {
    owner.close();
    await f.close();
  }
});

test('owner client requires exact same-origin invitation binding and refuses failed or mismatched receipts before cookie exchange', async () => {
  const account = {
    actorId: '00000000-0000-4000-8000-000000523003',
    tenantId: binding.tenantId,
    expiresAt: new Date(Date.now() + 600000).toISOString(),
  };
  let adapterCalls = 0;
  const adapter = () => {
    adapterCalls++;
    return {
      google: async () => ({ idToken: async () => 'owned.payload.signature' }),
      password: async () => {
        throw Error('unused');
      },
      dispose: async () => {},
    };
  };
  for (const patch of [
    { invitationId: 'https://foreign.example.invalid' },
    { tenantId: 'caller' },
    { policy: undefined },
    { url: 'https://foreign.example.invalid' },
  ])
    assert.throws(() => createOwnerBrowserSignInClient(adapter, { ...binding, ...patch }));
  assert.equal(adapterCalls, 0);
  for (const patch of [
    { ownerActivated: false },
    { tenantId: account.actorId },
    { invitationId: account.actorId },
    { recipientEmail: 'private@example.invalid' },
  ]) {
    const paths = [];
    const client = createOwnerBrowserSignInClient(adapter, binding, async (pathname, options) => {
      paths.push(pathname);
      if (pathname === '/auth/login')
        return Response.json({ policy: 'firebase-browser-login-v1', state: 's'.repeat(43) });
      if (pathname === '/auth/session') return Response.json({ account, csrf: 'c'.repeat(43) });
      assert.equal(options.credentials, 'omit');
      assert.equal(options.headers.Authorization, 'Bearer owned.payload.signature');
      return Response.json({
        receipt: {
          policy: 'company-owner-http-receipt-v1',
          invitationId: binding.invitationId,
          tenantId: binding.tenantId,
          ownerActivated: true,
          ...patch,
        },
      });
    });
    assert.deepEqual(await client.getSession(), { account: null, csrf: null });
    await assert.rejects(client.signIn('google'), (e) => e.kind === 'uncertain');
    assert.equal(paths.includes('/auth/firebase'), false);
  }
  const cancellation = new AbortController(),
    cancelledPaths = [];
  const cancelled = createOwnerBrowserSignInClient(adapter, binding, async (pathname) => {
    cancelledPaths.push(pathname);
    if (pathname === '/auth/login')
      return Response.json({ policy: 'firebase-browser-login-v1', state: 's'.repeat(43) });
    cancellation.abort();
    return Response.json({
      receipt: {
        policy: 'company-owner-http-receipt-v1',
        invitationId: binding.invitationId,
        tenantId: binding.tenantId,
        ownerActivated: true,
      },
    });
  });
  await assert.rejects(
    cancelled.signIn('google', '', '', cancellation.signal),
    (e) => e.kind === 'cancelled',
  );
  assert.equal(cancelledPaths.includes('/auth/firebase'), false);
});

test('owner invitation panel explains activation and cannot use the platform operator profile', () => {
  const config = {
    projectId,
    authDomain: projectId + '.firebaseapp.com',
    apiKey: 'AIza' + 'x'.repeat(35),
    appId: '1:123:web:abcdef123456',
  };
  const html = renderToStaticMarkup(
    createElement(SignInPanel, { config, continueHref: '/', ownerInvitation: binding }),
  );
  assert.match(html, /activate company owner access/);
  assert.equal(html.includes(binding.invitationId), false);
  assert.throws(() =>
    renderToStaticMarkup(
      createElement(SignInPanel, {
        config,
        continueHref: '/operator',
        profile: 'operator',
        ownerInvitation: binding,
      }),
    ),
  );
});
