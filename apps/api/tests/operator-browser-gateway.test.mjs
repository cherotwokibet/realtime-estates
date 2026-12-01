import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createFirebaseOperatorBrowserIdentity } from '../dist/firebase-browser-identity.js';
import { createPostgresOperatorBrowserIdentityStore } from '../dist/browser-identity-store.js';
import {
  readOperatorGatewayEnvironment,
  createOperatorBrowserGatewayFrontend,
} from '../dist/operator-browser-gateway.js';
import { verifyOperatorGateway } from './operator-gateway-scenarios.mjs';
const operatorId = '00000000-0000-4000-8000-000000494080';
const config = {
  mode: 'synthetic-operator-gateway-v1',
  projectId: 'realtor-synthetic-staging',
  applicationOrigin: 'http://127.0.0.1:3001',
  gatewayOrigin: 'http://127.0.0.1:3999',
};
test('operator gateway configuration stays explicit, loopback-only, separate from company and unavailable in production', () => {
  const env = {
    NODE_ENV: 'development',
    APP_ENV: 'staging',
    OPERATOR_BROWSER_GATEWAY_CONFIG: JSON.stringify(config),
    OPERATOR_BROWSER_HOP_KEY: '01'.repeat(32),
  };
  assert.equal(readOperatorGatewayEnvironment({}), null);
  assert.equal(readOperatorGatewayEnvironment(env).applicationOrigin, config.applicationOrigin);
  for (const changed of [
    { NODE_ENV: 'production' },
    { APP_ENV: 'production' },
    { OPERATOR_BROWSER_HOP_KEY: undefined },
    { FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099' },
  ])
    assert.throws(() => readOperatorGatewayEnvironment({ ...env, ...changed }));
  for (const changed of [
    { tenantId: operatorId },
    { gatewayOrigin: 'https://remote.example' },
    { gatewayOrigin: 'http://localhost:3999' },
    { applicationOrigin: config.gatewayOrigin },
    { gatewayOrigin: config.gatewayOrigin + '/path' },
  ])
    assert.throws(() =>
      readOperatorGatewayEnvironment({
        ...env,
        OPERATOR_BROWSER_GATEWAY_CONFIG: JSON.stringify({ ...config, ...changed }),
      }),
    );
});
test('real operator gateway HTTP preserves opaque cookies and refuses forged roles, revoked binding and held directory after logout', async () => {
  const db = new PGlite();
  let active = true;
  try {
    for (const file of ['browser-identity-state.sql', 'operator-browser-state.sql'])
      await db.exec(
        await readFile(new URL('../../../database/proposals/' + file, import.meta.url), 'utf8'),
      );
    const expiresAt = Date.now() + 3600000;
    const bridge = createFirebaseOperatorBrowserIdentity(
      {
        mode: 'synthetic-operator-browser-v1',
        projectId: config.projectId,
        applicationOrigin: config.applicationOrigin,
        allowLoopbackHttpForTests: true,
      },
      createPostgresOperatorBrowserIdentityStore(db, '02'.repeat(32)),
      async () => {
        if (!active) throw Error();
        return { actorId: operatorId, expiresAt };
      },
    );
    await verifyOperatorGateway({
      bridge,
      operatorId,
      mutate: async (value) => {
        active = value;
      },
    });
  } finally {
    await db.close();
  }
});
test('operator frontend refuses provider tokens or company account fields in the public session response', async () => {
  for (const account of [
    { operatorId, expiresAt: new Date(Date.now() + 60000).toISOString(), accessToken: 'private' },
    {
      actorId: operatorId,
      tenantId: operatorId,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    },
  ]) {
    const frontend = createOperatorBrowserGatewayFrontend(
      { ...config, hopKey: '03'.repeat(32) },
      async () => Response.json({ account, csrf: 'c'.repeat(43) }),
    );
    const r = await frontend(
      new Request(config.applicationOrigin + '/operator/auth/session', {
        headers: { host: '127.0.0.1:3001' },
      }),
    );
    assert.equal(r.status, 502);
    assert.ok(!(await r.text()).includes('private'));
  }
});
