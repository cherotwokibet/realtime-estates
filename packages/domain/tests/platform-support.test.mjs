import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePlatformSupportJson,
  validateSupportApproval,
  validateSupportState,
  validateOperatorSupportRead,
  validateOperatorDirectory,
} from '../dist/index.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const command = { operatorId: id(80), durationSeconds: 60, reason: 'Synthetic support' };
const original = {
  grantId: id(100),
  tenantId: id(1),
  approverId: id(10),
  request: command,
  approvedAt: 100000,
  expiresAt: 160000,
};
const state = {
  original,
  current: { available: true, revokedAt: null, checkedAt: 110000 },
  audit: [{ eventId: id(1), actorId: id(10), kind: 'approved', occurredAt: 100000 }],
  auditTruncated: false,
};

test('operator directories require a current bounded lease and reject legacy, future and overlong projections', () => {
  const value = {
    policy: 'synthetic-platform-directory-lease-v1',
    items: [],
    after: null,
    limit: 25,
    checkedAt: 100000,
    validUntil: 115000,
  };
  assert.deepEqual(validateOperatorDirectory(value, 100000), {
    items: [],
    checkedAt: 100000,
    validUntil: 115000,
  });
  for (const [data, now] of [
    [value, 115000],
    [value, 99999],
    [value, NaN],
    [{ ...value, validUntil: 115001 }, 100000],
    [{ ...value, validUntil: 100000 }, 100000],
    [{ ...value, policy: 'synthetic-platform-directory-v1' }, 100000],
    [{ ...value, validUntil: '115000' }, 100000],
    [{ ...value, privateToken: 'PRIVATE' }, 100000],
    [{ policy: 'synthetic-platform-directory-v1', items: [], after: null, limit: 25 }, 100000],
  ])
    assert.throws(() => validateOperatorDirectory(data, now));
});
test('support contract separates stable original facts from current status and rejects private or contradictory projections', () => {
  assert.deepEqual(validateSupportState(state), state);
  assert.deepEqual(
    validateSupportState({
      ...state,
      current: { available: false, revokedAt: 110000, checkedAt: 120000 },
    }).original,
    original,
  );
  for (const v of [
    { ...state, privateAddress: 'private' },
    { ...state, original: { ...original, revokedAt: null } },
    { ...state, current: { available: true, revokedAt: 110000, checkedAt: 120000 } },
    { ...state, audit: Array(51).fill(state.audit[0]) },
    { ...state, audit: [state.audit[0], state.audit[0]] },
    { ...state, original: { ...original, expiresAt: 160001 } },
  ])
    assert.throws(() => validateSupportState(v));
  const malicious = { ...command };
  Object.defineProperty(malicious, 'reason', {
    enumerable: true,
    get() {
      throw Error('Getter executed');
    },
  });
  assert.throws(() => validateSupportApproval(malicious), /Invalid support record/);
});
test('support JSON refuses duplicate escaped fields and rounded duration literals', () => {
  for (const json of [
    '{"durationSeconds":60,"duration\\u0053econds":900}',
    '{"durationSeconds":60.000000000000001}',
    '{"durationSeconds":6e1}',
  ])
    assert.throws(() => parsePlatformSupportJson(json));
  for (const durationSeconds of [59, 3601, 60.5, NaN])
    assert.throws(() => validateSupportApproval({ ...command, durationSeconds }));
  for (const reason of [' padded', 'x\u0085y', '<private>', 'x\u202ey', ''])
    assert.throws(() => validateSupportApproval({ ...command, reason }));
});
test('operator count display requires exact grant and a current bounded deadline', () => {
  const value = {
    policy: 'synthetic-platform-support-v1',
    summary: {
      tenantId: id(1),
      grantId: id(100),
      auditId: id(200),
      listingCount: 2,
      pendingReviewCount: 1,
    },
    validUntil: 160000,
  };
  assert.equal(validateOperatorSupportRead(value, id(100), 110000).summary.listingCount, 2);
  assert.throws(() => validateOperatorSupportRead(value, id(101), 110000));
  assert.throws(() => validateOperatorSupportRead(value, id(100), 160000));
  assert.throws(() =>
    validateOperatorSupportRead(
      { ...value, summary: { ...value.summary, contacts: [] } },
      id(100),
      110000,
    ),
  );
});
