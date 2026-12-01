import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateCompanySupportBrowserAccess,
  validateCompanySupportBrowserView,
} from '../dist/index.js';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
test('company support observations pin current actor/company, original request and exact receipt without renewing consent', () => {
  const now = Date.now(),
    authority = {
      policy: 'synthetic-company-support-session-v1',
      tenantId: id(1),
      actorId: id(2),
      checkedAt: now,
      expiresAt: now + 15000,
    };
  const access = { policy: 'synthetic-company-browser-access-v1', authority, csrf: 'x'.repeat(43) };
  assert.equal(validateCompanySupportBrowserAccess(access, now).authority.actorId, id(2));
  assert.throws(() => validateCompanySupportBrowserAccess(access, now + 15000));
  assert.throws(() =>
    validateCompanySupportBrowserAccess({ ...access, accessToken: 'forged' }, now),
  );
  const original = {
    operationId: id(3),
    operatorId: id(4),
    durationSeconds: 60,
    reason: 'Synthetic assistance',
  };
  const state = {
    original: {
      grantId: id(3),
      tenantId: id(1),
      approverId: id(2),
      request: { operatorId: id(4), durationSeconds: 60, reason: original.reason },
      approvedAt: now,
      expiresAt: now + 60000,
    },
    current: { available: true, revokedAt: null, checkedAt: now },
    audit: [],
    auditTruncated: false,
  };
  const view = {
    policy: 'synthetic-company-browser-support-v1',
    authority,
    original,
    resolution: 'found',
    state,
  };
  assert.equal(
    validateCompanySupportBrowserView(view, id(1), now, id(3)).state.original.expiresAt,
    now + 60000,
  );
  for (const value of [
    { ...view, authority: { ...authority, tenantId: id(9) } },
    { ...view, authority: { ...authority, actorId: id(9) } },
    { ...view, original: { ...original, reason: 'Changed' } },
    { ...view, state: { ...state, original: { ...state.original, grantId: id(9) } } },
    { ...view, state: { ...state, original: { ...state.original, expiresAt: now + 61000 } } },
    { ...view, resolution: 'empty' },
    { ...view, resolution: 'pending' },
    { ...view, providerToken: 'forged' },
  ])
    assert.throws(() => validateCompanySupportBrowserView(value, id(1), now, id(3)));
});
