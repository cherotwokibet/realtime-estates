import test from 'node:test';
import assert from 'node:assert/strict';
import {
  command as creation,
  id,
} from '../../../packages/api-client/tests/fixtures/reference-creation.mjs';
import { command as successor } from '../../../packages/api-client/tests/fixtures/reference-successor.mjs';
import {
  legacyAllocationSession,
  migrateLegacyAllocationOriginal,
  allocationRecoveryCommand,
} from '../dist/tests/lib/allocation-sealed-migration.js';
import { createPrivateRecoveryCipher } from '../dist/tests/lib/private-recovery-cipher.js';
import { createSealedRecoveryStore } from '../dist/tests/lib/private-recovery-store.js';
const scope = { instanceId: id(90), tenantId: id(1), actorId: id(10) };
function fixture(kind, factory, large = false) {
  const { policy, selection, ...command } = factory(100, 1000, undefined, large),
    map = new Map();
  const target = kind === 'allocation-successor' ? command.listingId : undefined;
  const storage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
  const legacy = legacyAllocationSession(storage, scope, kind, target);
  legacy.retain(command);
  const legacyKey = [...map.keys()][0],
    raw = map.get(legacyKey),
    cipher = createPrivateRecoveryCipher('0c'.repeat(32));
  const codec = {
    check: async () => {},
    seal: async (c) => cipher.seal(scope, kind, c),
    open: async (e) => cipher.open(scope, kind, e),
  };
  const abort = new AbortController();
  const args = {
    policy: 'owned-synthetic-allocation-migration-v1',
    storage,
    scope,
    kind,
    target,
    codec,
    signal: abort.signal,
  };
  return { command, map, storage, legacy, legacyKey, raw, codec, abort, args };
}
for (const [kind, factory] of [
  ['allocation-creation', creation],
  ['allocation-successor', successor],
]) {
  test(`${kind}: explicit migration preserves full supported Unicode original and other slots, verifies encrypted readback before clearing legacy`, async () => {
    const f = fixture(kind, factory, true),
      calls = [];
    f.map.set('unrelated:unknown-original', 'PRESERVE');
    const originalOpen = f.codec.open;
    f.codec.open = async (e) => {
      calls.push('open');
      assert.equal(f.map.get(f.legacyKey), f.raw);
      return originalOpen(e);
    };
    const result = await migrateLegacyAllocationOriginal(f.args);
    assert.equal(result.operationId, f.command.operationId);
    assert.equal(calls.length, 1);
    assert.equal(f.legacy.load(), null);
    assert.equal(f.map.get('unrelated:unknown-original'), 'PRESERVE');
    const sealed = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
    f.codec.open = originalOpen;
    assert.deepEqual(
      await sealed.load(),
      allocationRecoveryCommand(kind, f.command, f.args.target),
    );
    assert.ok(![...f.map.values()].join('').includes(f.command.content.privateAddress));
    sealed.dispose();
  });
  test(`${kind}: authority, cancellation, quota, corrupt legacy and competing ciphertext never erase the known original`, async () => {
    for (const failure of [
      'denied-check',
      'denied-open',
      'readback-changed',
      'readback-missing',
      'cancel-before',
      'cancel-open',
      'quota',
      'corrupt',
      'competing',
    ]) {
      const f = fixture(kind, factory);
      if (failure === 'denied-check')
        f.codec.check = async () => {
          throw Object.assign(Error(), { status: 403 });
        };
      if (failure === 'denied-open')
        f.codec.open = async () => {
          throw Object.assign(Error(), { status: 403 });
        };
      if (failure === 'readback-changed')
        f.codec.open = async () => ({
          ...f.command,
          content: { ...f.command.content, title: 'Changed retained command' },
        });
      if (failure === 'readback-missing')
        f.storage.getItem = (k) =>
          k.startsWith('realtor.sealed-') ? null : (f.map.get(k) ?? null);
      if (failure === 'cancel-before') f.abort.abort();
      if (failure === 'cancel-open') {
        const open = f.codec.open;
        f.codec.open = async (e) => {
          f.abort.abort();
          return open(e);
        };
      }
      if (failure === 'quota')
        f.storage.setItem = (k, v) => {
          if (k.startsWith('realtor.sealed-')) throw Error('quota');
          f.map.set(k, v);
        };
      if (failure === 'corrupt') f.map.set(f.legacyKey, f.raw + ' ');
      if (failure === 'competing') {
        const sealed = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
        await sealed.retain({ ...f.command, operationId: id(1001) });
        sealed.dispose();
      }
      const before = f.map.get(f.legacyKey);
      await assert.rejects(migrateLegacyAllocationOriginal(f.args), undefined, failure);
      assert.equal(f.map.get(f.legacyKey), before, failure);
    }
  });
  test(`${kind}: changed legacy bytes during encrypted readback preserve both originals and refuse migration`, async () => {
    const f = fixture(kind, factory),
      changed = { ...f.command, operationId: id(1001) },
      open = f.codec.open;
    f.codec.open = async (e) => {
      f.legacy.clear(f.command);
      f.legacy.retain(changed);
      return open(e);
    };
    await assert.rejects(migrateLegacyAllocationOriginal(f.args));
    assert.deepEqual(f.legacy.load(), allocationRecoveryCommand(kind, changed, f.args.target));
    f.codec.open = open;
    const sealed = createSealedRecoveryStore(f.storage, scope, kind, f.codec);
    assert.deepEqual(
      await sealed.load(),
      allocationRecoveryCommand(kind, f.command, f.args.target),
    );
    sealed.dispose();
  });
  test(`${kind}: foreign scope, wrong target and missing explicit policy do not touch retained bytes`, async () => {
    for (const patch of [
      { scope: { ...scope, actorId: id(15) } },
      { policy: 'automatic' },
      ...(kind === 'allocation-successor' ? [{ target: id(101) }] : [{ target: id(101) }]),
    ]) {
      const f = fixture(kind, factory),
        before = [...f.map];
      await assert.rejects(migrateLegacyAllocationOriginal({ ...f.args, ...patch }));
      assert.deepEqual([...f.map], before);
    }
  });
}
