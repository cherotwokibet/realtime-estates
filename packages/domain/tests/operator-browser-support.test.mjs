import assert from 'node:assert/strict';
import test from 'node:test';
import { validateOperatorBrowserSupportRead } from '../dist/index.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const now = 100000,
  grant = id(100);
const payload = {
  policy: 'synthetic-operator-browser-support-v1',
  summary: {
    tenantId: id(1),
    grantId: grant,
    auditId: id(101),
    listingCount: 4,
    pendingReviewCount: 2,
  },
  validUntil: 150000,
  observedUntil: 115000,
};
test('browser support preserves the original read/audit/deadline but observes it for at most 15 seconds', () => {
  assert.deepEqual(validateOperatorBrowserSupportRead(payload, grant, now), {
    summary: payload.summary,
    validUntil: 150000,
    observedUntil: 115000,
  });
  for (const changed of [
    { observedUntil: 100000 },
    { observedUntil: 115001 },
    { observedUntil: 150001 },
    { validUntil: 114999 },
    { policy: 'synthetic-platform-support-v1' },
    { accessToken: 'private' },
  ])
    assert.throws(() => validateOperatorBrowserSupportRead({ ...payload, ...changed }, grant, now));
  assert.throws(() => validateOperatorBrowserSupportRead(payload, id(102), now));
  assert.throws(() =>
    validateOperatorBrowserSupportRead(
      { ...payload, summary: { ...payload.summary, listingCount: -1 } },
      grant,
      now,
    ),
  );
});
