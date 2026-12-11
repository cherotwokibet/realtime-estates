import test from 'node:test';
import assert from 'node:assert/strict';
import {
  referenceCreationRecoveryTarget,
  validateReferenceCreationRecoveryAccess,
} from '../dist/index.js';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const target = { tenantId: id(1), actorId: id(11), listingId: id(100), operationId: id(1000) };
test('creation recovery decisions reject correlation changes, surplus fields and accessors without evaluating getters', () => {
  const value = { policy: 'synthetic-reference-creation-recovery-access-v1', ...target };
  assert.deepEqual(validateReferenceCreationRecoveryAccess(value, target), value);
  assert.ok(Object.isFrozen(referenceCreationRecoveryTarget(target)));
  for (const key of Object.keys(target))
    assert.throws(() =>
      validateReferenceCreationRecoveryAccess({ ...value, [key]: id(999) }, target),
    );
  for (const bad of [{ ...value, exists: true }, { ...value, policy: 'other' }, [], null])
    assert.throws(() => validateReferenceCreationRecoveryAccess(bad, target));
  let reads = 0;
  const accessor = { ...target };
  Object.defineProperty(accessor, 'listingId', {
    enumerable: true,
    get() {
      reads++;
      return target.listingId;
    },
  });
  assert.throws(() => referenceCreationRecoveryTarget(accessor));
  assert.equal(reads, 0);
  assert.throws(() =>
    referenceCreationRecoveryTarget({
      ...target,
      operationId: '00000000-0000-4000-8000-000000000ABC',
    }),
  );
});

test('creation recovery target rejects trailing line terminators instead of normalizing UUIDs', () => {
  for (const key of Object.keys(target))
    for (const suffix of ['\n', '\r', '\u2028'])
      assert.throws(() =>
        referenceCreationRecoveryTarget({ ...target, [key]: target[key] + suffix }),
      );
});
