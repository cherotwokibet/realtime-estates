import test from 'node:test';
import assert from 'node:assert/strict';
import { readRecoveryFile } from '../dist/tests/lib/private-recovery-file.js';
import { createPrivateRecoveryCipher } from '../dist/tests/lib/private-recovery-cipher.js';
import { createSealedRecoveryStore } from '../dist/tests/lib/private-recovery-store.js';
import {
  recoveryCommand,
  RECOVERY_MAX_WIRE_BYTES,
} from '../dist/tests/lib/private-recovery-contract.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const scope = { instanceId: id(90), tenantId: id(1), actorId: id(10) };
const target = { customerId: id(40), requestId: id(41), operationId: id(42) };
const variants = [
  [
    'report',
    {
      policy: 'listing-report-decision-command-v1',
      operationId: id(100),
      reportId: id(200),
      expectedVersion: '1',
      decision: 'reviewed',
      reason: 'PRIVATE_FILE529_CANARY',
    },
  ],
  [
    'deletion-triage',
    {
      ...target,
      policy: 'synthetic-customer-deletion-review-command-v1',
      disposition: 'needs_information',
    },
  ],
  ['deletion-triage', target],
  ['deletion-privacy', { ...target, decision: 'hold' }],
  [
    'support-consent',
    {
      operationId: id(100),
      operatorId: id(80),
      durationSeconds: 900,
      reason: 'PRIVATE_FILE529_CANARY',
    },
  ],
  ...['admin', 'agent'].map((role) => [
    'capture-' + role,
    {
      policy: 'staff-capture-command-v1',
      operationId: id(100),
      role,
      input: {
        listingId: null,
        name: 'Synthetic name',
        email: 'synthetic@example.test',
        phone: null,
        message: 'PRIVATE_FILE529_CANARY',
        noticeVersion: 'synthetic-staff-notice-v1',
        noticeAcknowledged: true,
      },
    },
  ]),
];
const memory = () => {
  const map = new Map();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
};
for (const [index, [kind, command]] of variants.entries())
  test(
    kind +
      ' variant ' +
      index +
      ' explicit file round-trip preserves exact original and current authority without resealing or mutation',
    async () => {
      const cipher = createPrivateRecoveryCipher('0c'.repeat(32));
      let allowed = true,
        seals = 0,
        opens = 0;
      const codec = {
        seal: async (c) => {
          seals++;
          return cipher.seal(scope, kind, c);
        },
        open: async (e) => {
          opens++;
          assert.ok(allowed, 'current authority required');
          return cipher.open(scope, kind, e);
        },
      };
      const old = memory(),
        first = createSealedRecoveryStore(old, scope, kind, codec);
      await first.retain(command);
      const raw = await first.exportRetained();
      assert.doesNotMatch(raw, /PRIVATE_FILE529|synthetic@example.test/);
      const original = [...old.map];
      first.dispose();
      old.map.clear();
      const storage = memory(),
        next = createSealedRecoveryStore(storage, scope, kind, codec);
      allowed = false;
      await assert.rejects(next.importRetained(raw));
      assert.equal(storage.map.size, 0);
      allowed = true;
      assert.deepEqual(await next.importRetained(raw), recoveryCommand(kind, command));
      assert.deepEqual([...storage.map], original);
      assert.equal(await next.exportRetained(), raw);
      assert.equal(seals, 1);
      assert.ok(opens >= 3);
      for (const foreign of [
        { ...scope, actorId: id(11) },
        { ...scope, tenantId: id(2) },
        { ...scope, instanceId: id(91) },
      ]) {
        const otherStorage = memory(),
          other = createSealedRecoveryStore(otherStorage, foreign, kind, codec);
        await assert.rejects(other.importRetained(raw));
        assert.equal(otherStorage.map.size, 0);
        other.dispose();
      }
      const competing = JSON.stringify(
        cipher.seal(scope, kind, { ...command, operationId: id(999) }),
      );
      await assert.rejects(next.importRetained(competing));
      assert.deepEqual([...storage.map], original);
      const swapped = JSON.stringify({
        ...JSON.parse(raw),
        kind: kind === 'report' ? 'settings' : 'report',
      });
      await assert.rejects(next.importRetained(swapped));
      assert.deepEqual([...storage.map], original);
      next.dispose();
    },
  );
test('bounded file read rejects invalid size before reading and checks actual UTF-8 bytes', async () => {
  let reads = 0;
  for (const size of [0, -1, NaN, Infinity, 1.2, RECOVERY_MAX_WIRE_BYTES + 1])
    await assert.rejects(
      readRecoveryFile(
        {
          size,
          text: async () => {
            reads++;
            return '{}';
          },
        },
        new AbortController().signal,
      ),
    );
  assert.equal(reads, 0);
  await assert.rejects(
    readRecoveryFile(
      { size: 1, text: async () => 'é'.repeat(RECOVERY_MAX_WIRE_BYTES) },
      new AbortController().signal,
    ),
  );
  assert.equal(
    await readRecoveryFile({ size: 2, text: async () => '{}' }, new AbortController().signal),
    '{}',
  );
});
test('disposed or cancelled file read settles without accepting late text or starting a second read', async () => {
  let reads = 0,
    release;
  const caller = new AbortController();
  const pending = readRecoveryFile(
    {
      size: 2,
      text: () => {
        reads++;
        return new Promise((resolve) => {
          release = resolve;
        });
      },
    },
    caller.signal,
  );
  await new Promise((resolve) => setImmediate(resolve));
  caller.abort();
  await assert.rejects(pending);
  release('{}');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 1);
  await assert.rejects(
    readRecoveryFile(
      {
        size: 2,
        text: async () => {
          reads++;
          return '{}';
        },
      },
      caller.signal,
    ),
  );
  assert.equal(reads, 1);
});

test('an unresponsive file read reaches its own deadline and a late completion is ignored', async () => {
  let release;
  const keepAlive = setInterval(() => {}, 1000);
  try {
    await assert.rejects(
      readRecoveryFile(
        {
          size: 2,
          text: () =>
            new Promise((resolve) => {
              release = resolve;
            }),
        },
        new AbortController().signal,
      ),
      /cancelled/,
    );
    release('{}');
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    clearInterval(keepAlive);
  }
});
