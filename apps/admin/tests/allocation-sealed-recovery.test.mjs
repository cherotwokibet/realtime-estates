import test from 'node:test';
import assert from 'node:assert/strict';
import {
  command as referenceCreation,
  receipt as creationReceipt,
  id,
} from '../../../packages/api-client/tests/fixtures/reference-creation.mjs';
import {
  command as referenceSuccessor,
  receipt as successorReceipt,
} from '../../../packages/api-client/tests/fixtures/reference-successor.mjs';
import { staffListingFixture } from '../../../packages/domain/test-helpers/staff-listing-fixtures.mjs';
import { createPrivateRecoveryCipher } from '../dist/tests/lib/private-recovery-cipher.js';
import { createSealedRecoveryStore } from '../dist/tests/lib/private-recovery-store.js';
import { recoveryCommand, recoveryLimits } from '../dist/tests/lib/private-recovery-contract.js';
import { privateRecoveryRequest } from '../dist/tests/lib/private-recovery-server.js';
const scope = { instanceId: id(90), tenantId: id(1), actorId: id(10) },
  key = '0c'.repeat(32);
const env = {
  NODE_ENV: 'development',
  STAFF_PREVIEW_MODE: 'synthetic',
  STAFF_PREVIEW_API_ORIGIN: 'http://127.0.0.1:49000',
  STAFF_PREVIEW_INSTANCE: scope.instanceId,
  STAFF_PREVIEW_TOKEN: 'synthetic.actor.signature',
  PRIVATE_RECOVERY_MODE: 'synthetic-sealed-original-v1',
  PRIVATE_RECOVERY_STORAGE_KEY: key,
  PRIVATE_RECOVERY_ALLOCATION_MODE: 'synthetic-allocation-original-v1',
};
const original = (factory, large = false) => {
  const { policy, selection, ...c } = factory(100, 1000, undefined, large);
  return c;
};
const lease = (patch = {}) => {
  // One timestamp keeps the fixture inside the exact production 30-second bound.
  const checked = Date.now();
  return {
    policy: 'staff-access-lease-v1',
    tenantId: scope.tenantId,
    actorId: scope.actorId,
    role: 'admin',
    checkedAt: new Date(checked).toISOString(),
    expiresAt: new Date(checked + 30000).toISOString(),
    ...patch,
  };
};
const request = (kind, action, body) =>
  new Request(`http://127.0.0.1:49001/api/private-workspace/recovery/${kind}/${action}`, {
    method: 'POST',
    headers: {
      host: '127.0.0.1:49001',
      origin: 'http://127.0.0.1:49001',
      'x-preview-instance': scope.instanceId,
      'content-type': 'application/json',
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
for (const [kind, factory, receipt] of [
  ['allocation-creation', referenceCreation, creationReceipt],
  ['allocation-successor', referenceSuccessor, successorReceipt],
]) {
  test(`${kind}: ciphertext roundtrip, isolated bounds, tamper refusal and exact receipt retirement`, async () => {
    const command = original(factory, true),
      cipher = createPrivateRecoveryCipher(key),
      map = new Map();
    const storage = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    };
    const codec = {
      seal: async (c) => cipher.seal(scope, kind, c),
      open: async (e) => cipher.open(scope, kind, e),
    };
    const first = createSealedRecoveryStore(storage, scope, kind, codec);
    const sealed = await first.retain(command),
      bytes = [...map.values()][0];
    assert.deepEqual(await first.load(), recoveryCommand(kind, command));
    assert.ok(!bytes.includes(command.content.privateAddress));
    assert.equal(recoveryLimits(kind).plain, 262144);
    assert.equal(recoveryLimits('settings').plain, 131072);
    assert.equal(recoveryLimits('report').wire, 180000);
    first.dispose();
    const restored = createSealedRecoveryStore(storage, scope, kind, codec);
    assert.deepEqual(await restored.load(), recoveryCommand(kind, command));
    for (const changed of [
      { operationId: id(1001) },
      { kind: 'settings' },
      { scope: { ...scope, actorId: id(15) } },
      { sealed: 'a'.repeat(350001) },
    ])
      assert.throws(() => cipher.open(scope, kind, { ...sealed, ...changed }));
    assert.throws(() => createPrivateRecoveryCipher('0d'.repeat(32)).open(scope, kind, sealed));
    const good = receipt({ ...factory(), ...command }, undefined, scope.actorId)[
      kind === 'allocation-creation' ? 'creation' : 'successor'
    ];
    await assert.rejects(async () =>
      restored.releaseConfirmed(command, { ...good, actorId: id(15) }),
    );
    await assert.rejects(async () =>
      restored.releaseConfirmed(command, { ...good, listingId: id(101) }),
    );
    assert.equal([...map.values()][0], bytes);
    await restored.releaseConfirmed(command, good);
    assert.equal(map.size, 0);
    restored.dispose();
  });
  test(`${kind}: opt-in, bounded parsing and current authority; recovery never writes`, async () => {
    const command = original(factory),
      paths = [];
    const api = async (url, init) => {
      paths.push(new URL(url).pathname);
      assert.equal(init.method ?? 'GET', 'GET');
      return Response.json(
        new URL(url).pathname.endsWith('session-lease') ? lease() : staffListingFixture(100),
      );
    };
    const call = (action, body, config = env, transport = api) =>
      privateRecoveryRequest(request(kind, action, body), kind, action, config, transport);
    assert.equal(
      (
        await call(
          'seal',
          { scope, command },
          { ...env, PRIVATE_RECOVERY_ALLOCATION_MODE: undefined },
        )
      ).status,
      503,
    );
    assert.equal((await call('resolve', { scope, command })).status, 404);
    assert.equal((await call('seal', '{"scope":{},"scope":{},"command":{}}')).status, 400);
    assert.equal((await call('seal', ' '.repeat(360001))).status, 400);
    // Malformed bodies reach an initial lease only, never a listing or write.
    assert.deepEqual(paths, ['/v2/staff/session-lease', '/v2/staff/session-lease']);
    paths.length = 0;
    const sealedReply = await call('seal', { scope, command });
    assert.equal(sealedReply.status, 200);
    const sealed = await sealedReply.json();
    const opened = await call('open', { scope, envelope: sealed });
    assert.equal(opened.status, 200);
    assert.deepEqual(await opened.json(), recoveryCommand(kind, command));
    const expected =
      kind === 'allocation-successor'
        ? [
            '/v2/staff/session-lease',
            '/v2/staff/session-lease',
            `/v2/staff/listings/${command.listingId}`,
            '/v2/staff/session-lease',
          ]
        : ['/v2/staff/session-lease', '/v2/staff/session-lease'];
    assert.deepEqual(paths, [...expected, ...expected]);
    for (const patch of [{ role: 'agent' }, { actorId: id(15) }, { tenantId: id(2) }]) {
      const denied = await call('open', { scope, envelope: sealed }, env, async () =>
        Response.json(lease(patch)),
      );
      assert.equal(denied.status, 403);
      assert.ok(!(await denied.text()).includes(command.content.title));
    }
    if (kind === 'allocation-successor') {
      for (const status of [403, 404]) {
        const denied = await call('open', { scope, envelope: sealed }, env, async (url) =>
          new URL(url).pathname.endsWith('session-lease')
            ? Response.json(lease())
            : Response.json({ error: 'unavailable' }, { status }),
        );
        assert.equal(denied.status, status === 403 ? 403 : 503);
      }
      let leases = 0;
      const revoked = await call('open', { scope, envelope: sealed }, env, async (url) =>
        Response.json(
          new URL(url).pathname.endsWith('session-lease')
            ? lease(++leases === 3 ? { role: 'agent' } : {})
            : staffListingFixture(100),
        ),
      );
      assert.equal(revoked.status, 403);
    }
  });
}
