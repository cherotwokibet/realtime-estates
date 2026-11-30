import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { ownedLedgerRoot } from './recovery-ledger-preview.mjs';
import { initializeOwnedSettingsRecovery } from '../../../scripts/settings-recovery-preview.mjs';
import { ledgerTestProtection } from '../../admin/tests/helpers/recovery-ledger-protection.mjs';
const workerUrl = new URL('./support-ledger-worker.mjs', import.meta.url);
function worker() {
  const child = fork(workerUrl, [], {
    execArgv: ['--conditions=react-server'],
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    windowsHide: true,
  });
  let serial = 0;
  const pending = new Map();
  child.stderr.on('data', () => {});
  child.on('message', (m) => {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    clearTimeout(p.timer);
    m.ok ? p.resolve(m.value) : p.reject(Error(m.error));
  });
  const rpc = (action, fields = {}) =>
    new Promise((resolve, reject) => {
      const id = ++serial,
        timer = setTimeout(() => {
          pending.delete(id);
          reject(Error('Owned support worker deadline.'));
        }, 30000);
      pending.set(id, { resolve, reject, timer });
      child.send({ id, action, ...fields });
    });
  return {
    rpc,
    pid: child.pid,
    close: async () => {
      if (child.exitCode !== null) return;
      await rpc('close');
      const exit = once(child, 'exit');
      child.disconnect();
      await exit;
    },
  };
}
test('owned support consent and protected original survive replacement API processes, fresh signing keys and current role denial without renewal', async () => {
  const wrapping = randomBytes(32).toString('hex'),
    bundle = await initializeOwnedSettingsRecovery(ledgerTestProtection(wrapping));
  let current = worker();
  const options = { ...bundle, testWrappingKey: wrapping };
  try {
    const first = await current.rpc('start', { options: { ...options, initialize: true } }),
      envelope = await current.rpc('seal');
    assert.doesNotMatch(JSON.stringify(envelope), /PRIVATE_OWNED|reason|durationSeconds/);
    const reply = await current.rpc('invoke', { operation: 'approve' });
    assert.equal(reply.status, 503);
    const before = await current.rpc('inspect');
    assert.equal(before.count, 1);
    assert.equal(before.writes, 1);
    assert.deepEqual(before.audits, [{ kind: 'approved', count: 1 }]);
    await current.close();
    current = worker();
    const denied = await current.rpc('start', {
      options: { ...options, initialize: false, membershipRole: 'agent' },
    });
    assert.notEqual(denied.pid, first.pid);
    assert.notEqual(denied.fingerprint, first.fingerprint);
    assert.equal(denied.instanceId, first.instanceId);
    assert.equal((await current.rpc('invoke', { operation: 'read' })).status, 403);
    await assert.rejects(current.rpc('open', { envelope }));
    const blocked = await current.rpc('inspect');
    assert.equal(blocked.receiptDigest, before.receiptDigest);
    assert.equal(blocked.writes, 0);
    await current.close();
    current = worker();
    const restored = await current.rpc('start', {
      options: { ...options, initialize: false, membershipRole: 'admin' },
    });
    assert.notEqual(restored.fingerprint, denied.fingerprint);
    assert.equal(restored.instanceId, first.instanceId);
    const original = await current.rpc('open', { envelope });
    assert.equal(original.operationId, envelope.operationId);
    const read = await current.rpc('invoke', { operation: 'read' });
    assert.equal(read.status, 200);
    const receipt = read.body.state.original;
    const recovered = await current.rpc('inspect');
    assert.equal(recovered.receiptDigest, before.receiptDigest);
    assert.equal(recovered.writes, 0);
    assert.equal(recovered.count, 1);
    const replay = await current.rpc('invoke', { operation: 'approve' });
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body.state.original, receipt);
    assert.equal((await current.rpc('invoke', { operation: 'summary' })).status, 200);
    assert.equal((await current.rpc('invoke', { operation: 'revoke' })).status, 200);
    assert.equal((await current.rpc('invoke', { operation: 'summary' })).status, 403);
    const after = await current.rpc('invoke', { operation: 'approve' });
    assert.equal(after.status, 200);
    assert.deepEqual(after.body.state.original, receipt);
    assert.equal(after.body.state.current.available, false);
    assert.equal(after.body.state.audit.filter((x) => x.kind === 'approved').length, 1);
  } finally {
    await current.close();
    await ownedLedgerRoot(bundle.root);
    await rm(bundle.root, { recursive: true, force: false });
  }
});
test('support restart refuses a missing original ledger rather than creating an empty replacement', async () => {
  const wrapping = randomBytes(32).toString('hex'),
    bundle = await initializeOwnedSettingsRecovery(ledgerTestProtection(wrapping)),
    current = worker();
  try {
    await assert.rejects(
      current.rpc('start', {
        options: { ...bundle, testWrappingKey: wrapping, initialize: false },
      }),
    );
  } finally {
    await current.close();
    await ownedLedgerRoot(bundle.root);
    await rm(bundle.root, { recursive: true, force: false });
  }
});
