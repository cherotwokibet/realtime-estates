import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, readFile, realpath, rm, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { marker, ownedLedgerRoot } from './helpers/recovery-ledger-fixture.mjs';
import { ledgerTestProtection } from './helpers/recovery-ledger-protection.mjs';
import { createSyntheticRecoveryCustody } from '../../../scripts/private-recovery-custody.mjs';
const worker = fileURLToPath(new URL('./helpers/allocation-ledger-worker.mjs', import.meta.url));
function run(data) {
  return new Promise((resolve, reject) => {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !/^PRIVATE_RECOVERY_/i.test(name)),
    );
    env.NODE_ENV = 'development';
    const child = spawn(process.execPath, ['--conditions=react-server', worker], {
      env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let text = '',
      failed = false;
    const stop = () => {
      if (failed) return;
      failed = true;
      clearTimeout(timer);
      child.kill();
      reject(Error('Owned ledger worker failed.'));
    };
    const timer = setTimeout(stop, 60000);
    child.on('error', stop);
    child.stdin.on('error', stop);
    child.stderr.on('data', () => {});
    child.stdout.on('data', (b) => {
      text += b;
      if (Buffer.byteLength(text) > 262144) stop();
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (failed) return;
      try {
        assert.equal(code, 0);
        resolve(JSON.parse(text));
      } catch {
        stop();
      }
    });
    child.stdin.end(JSON.stringify(data));
  });
}
async function root(t) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'realtor-ledger490-')));
  await writeFile(join(directory, 'owner.txt'), marker, { flag: 'wx' });
  t.after(async () => {
    await ownedLedgerRoot(directory);
    await rm(directory, { recursive: true, force: false });
  });
  return directory;
}

import { command as referenceCreation } from '../../../packages/api-client/tests/fixtures/reference-creation.mjs';
import { command as referenceSuccessor } from '../../../packages/api-client/tests/fixtures/reference-successor.mjs';
for (const [allocation, factory] of [
  ['creation', referenceCreation],
  ['successor', referenceSuccessor],
]) {
  test(
    `${allocation}: protected original and immutable SQL receipt survive fresh processes after a discarded reply`,
    { timeout: 240000 },
    async (t) => {
      const directory = await root(t),
        file = join(directory, 'custody.json');
      const testWrappingKey =
        process.platform === 'win32' ? undefined : randomBytes(32).toString('hex');
      const info = await createSyntheticRecoveryCustody(
        file,
        'realtime-estates',
        { NODE_ENV: 'development', PRIVATE_RECOVERY_CUSTODY_MODE: 'synthetic-windows-owner-v1' },
        ledgerTestProtection(testWrappingKey),
      );
      const { policy, selection, ...command } = factory();
      const base = {
        allocation,
        root: directory,
        file,
        custodyId: info.custodyId,
        testWrappingKey,
      };
      const first = await run({
        ...base,
        initialize: true,
        action: 'seal-and-commit',
        corruptFirstReply: true,
        command,
      });
      assert.equal(first.status, 502, JSON.stringify(first));
      assert.equal(first.writeRequests, 1);
      assert.ok(first.count >= 1);
      assert.equal(first.count, first.requestCount);
      assert.ok(first.envelope);
      const args = { ...base, envelope: first.envelope };
      const opened = await run({ ...args, action: 'open-only' });
      assert.equal(opened.status, 200, JSON.stringify(opened));
      assert.equal(opened.writeRequests, 0);
      assert.equal(opened.receiptDigest, first.receiptDigest);
      assert.notEqual(opened.workerPid, first.workerPid);
      assert.notEqual(opened.signingFingerprint, first.signingFingerprint);
      const second = await run({ ...args, action: 'open-and-recover' });
      assert.equal(second.status, 200, JSON.stringify(second));
      assert.equal(second.replayStatus, 200);
      assert.equal(second.exactReceiptValidated, true);
      assert.deepEqual(second.receipt, second.replayReceipt);
      assert.equal(second.count, first.count);
      assert.equal(second.requestCount, first.requestCount);
      assert.equal(second.receiptDigest, first.receiptDigest);
      assert.equal(second.writeRequests, 1);
      const denied = await run({ ...args, action: 'open-and-recover', membershipRole: 'agent' });
      assert.equal(denied.status, 403, JSON.stringify(denied));
      assert.equal(denied.writeRequests, 0);
      assert.equal(denied.receiptDigest, first.receiptDigest);
      const changed = await run({
        ...args,
        action: 'open-and-recover',
        membershipRole: 'admin',
        instanceOverride: randomUUID(),
      });
      assert.equal(changed.status, 403);
      assert.equal(changed.writeRequests, 0);
      assert.equal(changed.receiptDigest, first.receiptDigest);
    },
  );
}
