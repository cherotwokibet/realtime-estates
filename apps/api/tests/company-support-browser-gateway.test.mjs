import assert from 'node:assert/strict';
import test from 'node:test';
import { readCompanySupportGatewayEnvironment } from '../dist/company-support-browser-gateway.js';
import {
  validateCompanySupportBrowserView,
  validateCompanySupportBrowserAccess,
} from '@realtor/domain';
import { T, ADMIN } from '../../../database/tests/public-media-fixtures.mjs';
import { openCompanySupportGatewayFixture as fixture } from './company-support-gateway-scenarios.mjs';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  operatorId = id(80),
  projectId = 'realtor-synthetic-staging',
  app = 'http://127.0.0.1:3002';
const command = (n) => ({
  operationId: id(509000 + n),
  operatorId,
  durationSeconds: 60,
  reason: 'Synthetic company support request',
});
test('company support gateway refuses operator configuration, shared keys, malformed projects and production mode', () => {
  const base = {
      mode: 'synthetic-company-support-gateway-v1',
      applicationOrigin: app,
      gatewayOrigin: 'http://127.0.0.1:3999',
      projectId,
      tenantId: T,
    },
    key = '01'.repeat(32),
    env = {
      NODE_ENV: 'development',
      APP_ENV: 'staging',
      COMPANY_SUPPORT_GATEWAY_CONFIG: JSON.stringify(base),
      COMPANY_SUPPORT_HOP_KEY: key,
    };
  assert.equal(readCompanySupportGatewayEnvironment({}), null);
  assert.equal(readCompanySupportGatewayEnvironment(env).tenantId, T);
  for (const changed of [
    { NODE_ENV: 'production' },
    { APP_ENV: 'production' },
    { OPERATOR_BROWSER_HOP_KEY: key },
  ])
    assert.throws(() => readCompanySupportGatewayEnvironment({ ...env, ...changed }));
  for (const changed of [
    { mode: 'synthetic-operator-gateway-v1' },
    { tenantId: undefined },
    { projectId: undefined },
    { authTenantId: 123 },
    { gatewayOrigin: 'https://foreign.example' },
    { actorId: ADMIN },
  ])
    assert.throws(() =>
      readCompanySupportGatewayEnvironment({
        ...env,
        COMPANY_SUPPORT_GATEWAY_CONFIG: JSON.stringify({ ...base, ...changed }),
      }),
    );
});
test('company approval retains an encrypted exact original, recovers a lost committed reply across gateway replacement and never renews consent', async () => {
  const f = await fixture();
  try {
    assert.equal(
      (await f.harness.frontend(f.harness.request('/company/support/api/original'))).status,
      401,
    );
    const signed = await f.harness.client.signIn(
        'password',
        'synthetic@example.test',
        'synthetic-only',
      ),
      original = command(1);
    f.setLost();
    let r = await f.harness.command('/company/support/api/approvals', original, signed.csrf);
    assert.equal(r.status, 502);
    assert.equal((await r.json()).outcome, 'READ_ORIGINAL_BEFORE_RETRY');
    assert.equal(f.sends(), 1);
    const sealed = (
      await f.identity.query('SELECT sealed FROM identity.company_support_browser_originals')
    ).rows;
    assert.equal(sealed.length, 1);
    assert.ok(!sealed[0].sealed.includes(original.reason));
    await f.restart();
    r = await f.harness.frontend(f.harness.request('/company/support/api/original'));
    let view = validateCompanySupportBrowserView(await r.json(), T, Date.now());
    assert.deepEqual(view.original, original);
    assert.equal(view.resolution, 'pending');
    r = await f.harness.command('/company/support/api/approvals', command(2), signed.csrf);
    assert.equal(r.status, 409);
    assert.equal(f.sends(), 1);
    r = await f.harness.command(
      '/company/support/api/original',
      { action: 'recover', operationId: original.operationId },
      signed.csrf,
    );
    assert.equal(r.status, 200);
    view = validateCompanySupportBrowserView(await r.json(), T, Date.now());
    const stable = view.state.original;
    assert.equal(view.resolution, 'found');
    r = await f.harness.command(
      '/company/support/api/original',
      { action: 'retry', operationId: original.operationId },
      signed.csrf,
    );
    assert.equal(r.status, 200);
    assert.equal(f.sends(), 1);
    assert.deepEqual((await r.json()).state.original, stable);
    r = await f.harness.command(
      '/company/support/api/grants/' + original.operationId + '/revoke',
      {},
      signed.csrf,
    );
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json()).state.original, stable);
    r = await f.harness.command(
      '/company/support/api/original',
      { action: 'acknowledge', operationId: original.operationId },
      signed.csrf,
    );
    assert.equal(r.status, 200);
    assert.equal(
      (await f.identity.query('SELECT * FROM identity.company_support_browser_originals')).rows
        .length,
      0,
    );
    const access = await f.harness.frontend(f.harness.request('/company/support/api/session'));
    validateCompanySupportBrowserAccess(await access.json(), Date.now());
  } finally {
    await f.close();
  }
});
test('CSRF and current SQL admin authority fence writes and retained originals; logout withholds a held approval reply', async () => {
  const f = await fixture();
  try {
    const signed = await f.harness.client.signIn(
        'password',
        'synthetic@example.test',
        'synthetic-only',
      ),
      original = command(3);
    let r = await f.harness.command('/company/support/api/approvals', original, 'x'.repeat(43));
    assert.equal(r.status, 403);
    assert.equal(f.sends(), 0);
    await f.role('agent');
    r = await f.harness.frontend(f.harness.request('/company/support/api/original'));
    assert.equal(r.status, 403);
    await f.role('admin');
    const hold = await f.hold(),
      pending = f.harness.command('/company/support/api/approvals', original, signed.csrf);
    await hold.reached;
    await f.harness.client.logout(signed);
    hold.release();
    r = await pending;
    assert.equal(r.status, 403);
    assert.ok(!(await r.text()).includes(original.reason));
    assert.equal(f.sends(), 1);
    assert.equal(
      (await f.identity.query('SELECT * FROM identity.company_support_browser_originals')).rows
        .length,
      1,
    );
    await f.harness.client.signIn('password', 'synthetic@example.test', 'synthetic-only');
    r = await f.harness.frontend(f.harness.request('/company/support/api/original'));
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json()).original, original);
    for (const headers of [
      { 'x-tenant-id': T },
      { 'x-platform-role': 'admin' },
      { authorization: 'Bearer forged' },
    ])
      assert.equal(
        (await f.harness.frontend(f.harness.request('/company/support/api/original', { headers })))
          .status,
        400,
      );
  } finally {
    await f.close();
  }
});
