import test from 'node:test';
import assert from 'node:assert/strict';
import { validateOperatorSupportAuthority } from '../dist/index.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
test('buffered support authority binds grant, company and unchanged original deadline and rejects stale/future/extra fields', () => {
  const expected = { validUntil: 40000, summary: { tenantId: id(1), grantId: id(100) } };
  const v = {
    policy: 'synthetic-platform-support-authority-v1',
    tenantId: id(1),
    grantId: id(100),
    validUntil: 40000,
    checkedAt: 10000,
    observedUntil: 25000,
  };
  assert.equal(validateOperatorSupportAuthority(v, expected, 12000).observedUntil, 25000);
  for (const bad of [
    { ...v, tenantId: id(2) },
    { ...v, grantId: id(101) },
    { ...v, validUntil: 40001 },
    { ...v, checkedAt: 12001 },
    { ...v, observedUntil: 12000 },
    { ...v, observedUntil: 25001 },
    { ...v, observedUntil: 40001 },
    { ...v, extra: 'private' },
  ])
    assert.throws(() => validateOperatorSupportAuthority(bad, expected, 12000));
  assert.throws(() => validateOperatorSupportAuthority(v, expected, NaN));
});
