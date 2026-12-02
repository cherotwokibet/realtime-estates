import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSupportAuditPage, validateCompanySupportBrowserAudit } from '../dist/index.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
test('audit page contract pins company, grant, exact cursor, bounded events and observation lifetime', () => {
  const now = Date.now(),
    page = {
      policy: 'synthetic-company-support-audit-page-v1',
      tenantId: id(1),
      grantId: id(2),
      after: null,
      next: null,
      limit: 25,
      checkedAt: now,
      items: [{ eventId: id(3), actorId: id(4), kind: 'approved', occurredAt: now }],
    };
  assert.equal(validateSupportAuditPage(page, id(1), id(2), null, now).items.length, 1);
  for (const changed of [
    { tenantId: id(9) },
    { grantId: id(9) },
    { after: id(9) },
    { limit: 26 },
    { next: id(3) },
    { checkedAt: now + 1 },
    { items: [...page.items, ...page.items] },
    { items: [{ ...page.items[0], kind: 'impersonated' }] },
    { accessToken: 'forged' },
  ])
    assert.throws(() => validateSupportAuditPage({ ...page, ...changed }, id(1), id(2), null, now));
  assert.throws(() => validateSupportAuditPage(page, id(1), id(2), null, now + 15000));
  const authority = {
    policy: 'synthetic-company-support-session-v1',
    tenantId: id(1),
    actorId: id(4),
    checkedAt: now,
    expiresAt: now + 15000,
  };
  const view = { policy: 'synthetic-company-browser-support-audit-v1', authority, page };
  assert.equal(
    validateCompanySupportBrowserAudit(view, id(1), id(2), null, now).authority.actorId,
    id(4),
  );
  assert.throws(() =>
    validateCompanySupportBrowserAudit(
      { ...view, authority: { ...authority, tenantId: id(9) } },
      id(1),
      id(2),
      null,
      now,
    ),
  );
});
