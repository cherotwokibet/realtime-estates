import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { createDevelopmentServer } from '../dist/http.js';
import {
  createOperatorBrowserGatewayBackend,
  createOperatorBrowserGatewayFrontend,
} from '../dist/operator-browser-gateway.js';
import { createOperatorBrowserSignInClient } from '@realtor/browser-auth/client';
export async function verifyOperatorGateway({ bridge, operatorId, mutate, readDirectory }) {
  let reads = 0,
    hold = null;
  const directory = async (identity) => {
    assert.equal(identity.operatorId, operatorId);
    assert.ok(identity.accessToken.includes('.'));
    reads++;
    const at = Date.now();
    const response = readDirectory
      ? await readDirectory(identity)
      : Response.json({
          policy: 'synthetic-platform-directory-lease-v1',
          items: [
            {
              tenantId: '00000000-0000-4000-8000-000000000001',
              slug: 'synthetic-estates',
              displayName: 'Synthetic Estates',
              enabled: true,
            },
          ],
          after: null,
          limit: 25,
          checkedAt: at,
          validUntil: at + 15000,
        });
    if (hold) {
      hold.arrive();
      await hold.promise;
      hold = null;
    }
    return response;
  };
  const harness = await openOperatorGatewayHarness({ bridge, directory });
  const { key, app, server, gatewayOrigin, frontend, jar, request, transport, client } = harness;
  try {
    assert.equal((await fetch(gatewayOrigin + '/operator/auth/session')).status, 404);
    assert.equal((await frontend(request('/operator/api/directory'))).status, 401);
    assert.equal(reads, 0);
    const signed = await client.signIn('password', 'synthetic@example.test', 'synthetic-only');
    assert.equal(signed.account.operatorId, operatorId);
    assert.ok(jar.size === 1);
    assert.ok([...jar.keys()].every((k) => k.includes('firebase_operator_session_')));
    assert.equal((await frontend(request('/operator/api/directory'))).status, 200);
    assert.equal(reads, 1);
    for (const headers of [
      { authorization: 'Bearer forged' },
      { 'x-platform-role': 'admin' },
      { origin: 'https://foreign.example' },
      { 'x-realtor-operator-hop': key },
    ])
      assert.equal((await frontend(request('/operator/api/directory', { headers }))).status, 400);
    await mutate(false);
    assert.equal((await frontend(request('/operator/api/directory'))).status, 401);
    assert.equal(reads, 1);
    await mutate(true);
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
    const pending = frontend(request('/operator/api/directory'));
    await reached;
    await client.logout(signed);
    release();
    assert.equal((await pending).status, 403);
    assert.deepEqual(await client.getSession(), { account: null, csrf: null });
    assert.equal(jar.size, 0);
    const companyOnly = request('/operator/api/directory', {
      headers: { cookie: 'realtor_firebase_session_company=synthetic' },
    });
    assert.equal((await frontend(companyOnly)).status, 401);
    return { reads, heldDirectoryAfterLogoutRefused: true, providerResponsesInjected: true };
  } finally {
    await harness.close();
  }
}
export async function openOperatorGatewayHarness({ bridge, directory, support }) {
  const key = randomBytes(32).toString('hex'),
    app = bridge.applicationOrigin;
  const server = createDevelopmentServer(
    createOperatorBrowserGatewayBackend(
      { mode: 'synthetic-operator-gateway-v1', hopKey: key },
      bridge,
      directory,
      support,
    ),
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const gatewayOrigin = 'http://127.0.0.1:' + server.address().port;
  const frontend = createOperatorBrowserGatewayFrontend({
    applicationOrigin: app,
    gatewayOrigin,
    hopKey: key,
    projectId: 'realtor-synthetic-staging',
  });
  const jar = new Map();
  const request = (path, init = {}) =>
    new Request(app + path, {
      ...init,
      headers: {
        host: new URL(app).host,
        ...(init.method === 'POST' ? { origin: app } : {}),
        ...Object.fromEntries(new Headers(init.headers)),
        cookie: [new Headers(init.headers).get('cookie'), ...[...jar].map(([k, v]) => k + '=' + v)]
          .filter(Boolean)
          .join('; '),
      },
    });
  const transport = async (path, init) => {
    const response = await frontend(request(path, init));
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(';'),
        i = pair.indexOf('=');
      if (line.includes('Max-Age=0')) jar.delete(pair.slice(0, i));
      else jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    return response;
  };
  const adapter = () => ({
    password: async () => ({ idToken: async () => 'operator507.payload.signature' }),
    dispose: async () => {},
  });
  const client = createOperatorBrowserSignInClient(adapter, transport);
  return {
    key,
    app,
    server,
    gatewayOrigin,
    frontend,
    jar,
    request,
    transport,
    client,
    async close() {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}
