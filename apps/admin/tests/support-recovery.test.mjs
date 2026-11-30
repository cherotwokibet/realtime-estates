import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateRecoveryCipher } from '../dist/tests/lib/private-recovery-cipher.js';
import { privateRecoveryRequest } from '../dist/tests/lib/private-recovery-server.js';
import { createPrivateRecoveryClient } from '../dist/tests/lib/private-recovery-client.js';
import { createSealedRecoveryStore } from '../dist/tests/lib/private-recovery-store.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  scope = { instanceId: id(99), tenantId: id(1), actorId: id(10) },
  key = 'ab'.repeat(32),
  command = {
    operationId: id(100),
    operatorId: id(80),
    durationSeconds: 900,
    reason: 'PRIVATE_SUPPORT_RECOVERY_CANARY',
  };
const env = {
  NODE_ENV: 'development',
  SUPPORT_PREVIEW_MODE: 'synthetic',
  SUPPORT_PREVIEW_INSTANCE: scope.instanceId,
  SUPPORT_COMPANY_ORIGIN: 'http://127.0.0.1:49000',
  SUPPORT_COMPANY_TOKEN: 'synthetic.company.signature',
  PRIVATE_RECOVERY_MODE: 'synthetic-sealed-original-v1',
  PRIVATE_RECOVERY_STORAGE_KEY: key,
};
const session = () => ({
  policy: 'synthetic-company-support-session-v1',
  tenantId: scope.tenantId,
  actorId: scope.actorId,
  checkedAt: Date.now(),
  expiresAt: Date.now() + 14000,
});
const request = (action, value) =>
  new Request('http://127.0.0.1:49001/api/private-workspace/recovery/support-consent/' + action, {
    method: 'POST',
    headers: {
      host: '127.0.0.1:49001',
      origin: 'http://127.0.0.1:49001',
      'x-preview-instance': scope.instanceId,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      scope,
      ...(action === 'check' ? {} : { [action === 'seal' ? 'command' : 'envelope']: value }),
    }),
  });
test('support recovery freshly checks server-bound company/admin before and after sealing, denies changed or expired identity, and never mutates consent', async () => {
  let reads = 0,
    deny = false,
    changed = false;
  const transport = async (url, options) => {
    assert.equal(url, env.SUPPORT_COMPANY_ORIGIN + '/v1/company/support-session');
    assert.equal(options.headers.authorization, 'Bearer ' + env.SUPPORT_COMPANY_TOKEN);
    reads++;
    return deny
      ? Response.json({ error: 'denied' }, { status: 403 })
      : Response.json({ ...session(), ...(changed && reads % 2 === 0 ? { actorId: id(11) } : {}) });
  };
  let r = await privateRecoveryRequest(
    request('seal', command),
    'support-consent',
    'seal',
    env,
    transport,
  );
  assert.equal(r.status, 200);
  const envelope = await r.json();
  assert.equal(reads, 2);
  assert.doesNotMatch(JSON.stringify(envelope), /PRIVATE_SUPPORT|reason|signature/);
  r = await privateRecoveryRequest(
    request('open', envelope),
    'support-consent',
    'open',
    env,
    transport,
  );
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), command);
  changed = true;
  reads = 0;
  r = await privateRecoveryRequest(
    request('seal', command),
    'support-consent',
    'seal',
    env,
    transport,
  );
  assert.equal(r.status, 403);
  assert.doesNotMatch(await r.text(), /sealed|PRIVATE_SUPPORT/);
  deny = true;
  r = await privateRecoveryRequest(
    request('open', envelope),
    'support-consent',
    'open',
    env,
    transport,
  );
  assert.equal(r.status, 403);
  assert.equal(
    (
      await privateRecoveryRequest(
        request('seal', command),
        'support-consent',
        'seal',
        { ...env, NODE_ENV: 'production' },
        transport,
      )
    ).status,
    403,
  );
  const expired = async () => Response.json({ ...session(), expiresAt: Date.now() - 1 });
  assert.equal(
    (
      await privateRecoveryRequest(
        request('open', envelope),
        'support-consent',
        'open',
        env,
        expired,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await privateRecoveryRequest(
        request('resolve', command),
        'support-consent',
        'resolve',
        env,
        transport,
      )
    ).status,
    404,
  );
});
test('support intent survives fresh cipher/store instances as ciphertext and only an exact stable scoped approval releases it', async () => {
  const map = new Map(),
    storage = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    };
  const codec = () => {
    const cipher = createPrivateRecoveryCipher(key);
    return {
      check: async () => {},
      seal: async (c) => cipher.seal(scope, 'support-consent', c),
      open: async (e) => cipher.open(scope, 'support-consent', e),
    };
  };
  let store = createSealedRecoveryStore(storage, scope, 'support-consent', codec());
  await store.retain(command);
  const bytes = [...map.values()][0];
  assert.doesNotMatch(bytes, /PRIVATE_SUPPORT|reason|durationSeconds/);
  store.dispose();
  store = createSealedRecoveryStore(storage, scope, 'support-consent', codec());
  assert.deepEqual(await store.load(), command);
  await assert.rejects(store.retain({ ...command, operationId: id(101) }));
  assert.equal([...map.values()][0], bytes);
  const receipt = {
    grantId: command.operationId,
    tenantId: scope.tenantId,
    approverId: scope.actorId,
    request: { operatorId: command.operatorId, durationSeconds: 900, reason: command.reason },
    approvedAt: 100000,
    expiresAt: 1000000,
  };
  for (const wrong of [
    { ...receipt, approverId: id(11) },
    { ...receipt, tenantId: id(2) },
    { ...receipt, grantId: id(101) },
    { ...receipt, revokedAt: null },
  ])
    await assert.rejects(async () => store.releaseConfirmed(command, wrong));
  assert.equal([...map.values()][0], bytes);
  await store.releaseConfirmed(command, receipt);
  assert.equal(map.size, 0);
  store.dispose();
  const sealed = createPrivateRecoveryCipher(key).seal(scope, 'support-consent', command);
  assert.throws(() =>
    createPrivateRecoveryCipher('cd'.repeat(32)).open(scope, 'support-consent', sealed),
  );
  assert.throws(() =>
    createPrivateRecoveryCipher(key).open({ ...scope, actorId: id(11) }, 'support-consent', sealed),
  );
});
