import test from 'node:test';
import assert from 'node:assert/strict';
import { currentObservationTime } from '../dist/tests/lib/current-observation-time.js';
import { validateSupportSession } from '@realtor/domain';
const signal = () => new AbortController().signal;
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
test('a small process clock lead settles before strict validation without moving the original expiry', async () => {
  const original = {
    policy: 'synthetic-company-support-session-v1',
    tenantId: id(1),
    actorId: id(10),
    checkedAt: 100002,
    expiresAt: 100010,
  };
  let wall = 100000,
    elapsed = 0;
  const now = await currentObservationTime(original, signal(), {
    wall: () => wall,
    monotonic: () => elapsed,
    pause: async () => {
      wall++;
      elapsed++;
    },
  });
  assert.equal(now, 100002);
  assert.equal(elapsed, 2);
  assert.equal(validateSupportSession(original, now).expiresAt, 100010);
  assert.throws(() => validateSupportSession(original, 100010));
});
test('large clock leads and accessor timestamps refuse before waiting', async () => {
  let pauses = 0;
  const clocks = {
    wall: () => 100,
    monotonic: () => 0,
    pause: async () => {
      pauses++;
    },
  };
  await assert.rejects(currentObservationTime({ checkedAt: 126 }, signal(), clocks));
  const bad = {};
  Object.defineProperty(bad, 'checkedAt', {
    get() {
      throw Error('Getter ran');
    },
  });
  await assert.rejects(currentObservationTime(bad, signal(), clocks), /Observation unavailable/);
  assert.equal(pauses, 0);
});
test('abort, elapsed budget and a reversed monotonic clock never release an observation', async () => {
  for (const mode of ['abort', 'deadline', 'reverse', 'stuck']) {
    const controller = new AbortController();
    let elapsed = 10,
      pauses = 0;
    await assert.rejects(
      currentObservationTime({ checkedAt: 101 }, controller.signal, {
        wall: () => 100,
        monotonic: () => elapsed,
        pause: async () => {
          pauses++;
          if (mode === 'abort') controller.abort();
          if (mode === 'deadline') elapsed += 26;
          if (mode === 'reverse') elapsed--;
        },
      }),
    );
    assert.ok(pauses <= 25);
  }
});
