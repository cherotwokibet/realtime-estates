import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import {
  fixture as businessFixture,
  asActor,
  T,
  ADMIN,
} from '../../../database/tests/public-media-fixtures.mjs';
import { createFirebaseBrowserIdentity } from '../dist/firebase-browser-identity.js';
import { createPostgresBrowserIdentityStore } from '../dist/browser-identity-store.js';
import { createCompanySupportOriginals } from '../dist/company-support-browser-originals.js';
import { createCompanySupportService } from '../dist/company-support-service.js';
import {
  createCompanySupportBrowserGatewayBackend,
  createCompanySupportBrowserGatewayFrontend,
} from '../dist/company-support-browser-gateway.js';
import { createDevelopmentServer } from '../dist/http.js';
import { createBrowserSignInClient } from '@realtor/browser-auth/client';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  operatorId = id(80),
  projectId = 'realtor-synthetic-staging';
export async function openCompanySupportGatewayFixture(
  app = 'http://127.0.0.1:3002',
  providerToken = 'company509.payload.signature',
) {
  const identity = new PGlite(),
    business = await businessFixture();
  let tail = Promise.resolve();
  const serial = (fn) => {
    const p = tail.then(fn);
    tail = p.catch(() => {});
    return p;
  };
  for (const file of ['browser-identity-state.sql', 'company-support-browser-originals.sql'])
    await identity.exec(
      await readFile(new URL('../../../database/proposals/' + file, import.meta.url), 'utf8'),
    );
  await business.exec(
    await readFile(
      new URL('../../../database/proposals/platform-operations.sql', import.meta.url),
      'utf8',
    ),
  );
  await business.exec(
    await readFile(
      new URL('../../../database/proposals/platform-support-audit-pages.sql', import.meta.url),
      'utf8',
    ),
  );
  await business.query('INSERT INTO platform_private.operators(user_id) VALUES($1)', [operatorId]);
  const expiresAt = Date.now() + 3600000,
    storageKey = randomBytes(32).toString('hex');
  let active = true,
    lost = false,
    hold = null,
    auditHold = null,
    sends = 0;
  const bridge = createFirebaseBrowserIdentity(
    { projectId, applicationOrigin: app, tenantId: T, allowLoopbackHttpForTests: true },
    createPostgresBrowserIdentityStore(identity, storageKey),
    async () => {
      if (!active) throw Error();
      return { actorId: ADMIN, expiresAt };
    },
  );
  const originals = createCompanySupportOriginals(identity, storageKey);
  const api = createCompanySupportService({
    mode: 'synthetic-platform-operations-v1',
    tenantId: T,
    database: {
      transaction: (c, fn) =>
        serial(() => asActor(business, c.tenantId, c.actorId, () => fn(business))),
    },
    verifyAuthorization: async (r) => {
      assert.equal(r.headers.get('authorization'), 'Bearer ' + providerToken);
      if (!active) throw Error();
      return { actorId: ADMIN, expiresAt };
    },
  });
  const service = async (principal, path, method, body) => {
    assert.equal(principal.actorId, ADMIN);
    assert.equal(principal.tenantId, T);
    const response = await api(
      new Request('http://127.0.0.1' + path, {
        method,
        headers: {
          authorization: 'Bearer ' + principal.accessToken,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
    );
    if (path.includes('/audit') && auditHold) {
      auditHold.arrive();
      await auditHold.promise;
      auditHold = null;
    }
    if (method === 'POST' && !path.endsWith('/revoke')) {
      sends++;
      if (response.status === 200 && lost) {
        lost = false;
        throw Error('Synthetic lost acknowledgement after commit.');
      }
      if (response.status === 200 && hold) {
        hold.arrive();
        await hold.promise;
        hold = null;
      }
    }
    return response;
  };
  const jar = new Map();
  let harness;
  async function start() {
    const key = randomBytes(32).toString('hex'),
      server = createDevelopmentServer(
        createCompanySupportBrowserGatewayBackend(
          { mode: 'synthetic-company-support-gateway-v1', hopKey: key },
          bridge,
          originals,
          service,
        ),
      );
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const frontend = createCompanySupportBrowserGatewayFrontend({
      applicationOrigin: app,
      gatewayOrigin: 'http://127.0.0.1:' + server.address().port,
      hopKey: key,
      projectId,
      tenantId: T,
    });
    const request = (path, init = {}) =>
      new Request(app + path, {
        ...init,
        headers: {
          host: new URL(app).host,
          ...(init.method === 'POST' ? { origin: app } : {}),
          ...Object.fromEntries(new Headers(init.headers)),
          cookie: [
            new Headers(init.headers).get('cookie'),
            ...[...jar].map(([k, v]) => k + '=' + v),
          ]
            .filter(Boolean)
            .join('; '),
        },
      });
    const transport = async (path, init) => {
      const response = await frontend(request(path, init));
      for (const line of response.headers.getSetCookie()) {
        const pair = line.split(';')[0],
          at = pair.indexOf('=');
        if (line.includes('Max-Age=0')) jar.delete(pair.slice(0, at));
        else jar.set(pair.slice(0, at), pair.slice(at + 1));
      }
      return response;
    };
    const client = createBrowserSignInClient(
      () => ({
        password: async () => ({ idToken: async () => 'company509.payload.signature' }),
        dispose: async () => {},
      }),
      transport,
    );
    return {
      gatewayConfig: {
        applicationOrigin: app,
        gatewayOrigin: 'http://127.0.0.1:' + server.address().port,
        hopKey: key,
        projectId,
        tenantId: T,
      },
      frontend,
      request,
      client,
      async command(path, body, csrf) {
        return frontend(
          request(path, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
            body: JSON.stringify(body),
          }),
        );
      },
      async close() {
        server.closeAllConnections();
        await new Promise((r) => server.close(r));
      },
    };
  }
  harness = await start();
  return {
    identity,
    business,
    ownerQuery: (...args) => serial(() => business.query(...args)),
    transaction: (c, fn) =>
      serial(() => asActor(business, c.tenantId, c.actorId, () => fn(business))),
    jar,
    get harness() {
      return harness;
    },
    originals,
    sends: () => sends,
    setLost: () => {
      lost = true;
    },
    setActive: (value) => {
      active = value;
    },
    async role(role) {
      await serial(() =>
        business.query(
          'UPDATE app_private.memberships SET role=$1 WHERE tenant_id=$2 AND user_id=$3',
          [role, T, ADMIN],
        ),
      );
    },
    async restart() {
      await harness.close();
      harness = await start();
    },
    async holdAudit() {
      let release, arrive;
      const reached = new Promise((r) => {
        arrive = r;
      });
      auditHold = {
        arrive,
        promise: new Promise((r) => {
          release = r;
        }),
      };
      return { reached, release };
    },
    async hold() {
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
      return { reached, release };
    },
    async close() {
      await harness.close();
      await Promise.allSettled([identity.close(), business.close()]);
    },
  };
}
