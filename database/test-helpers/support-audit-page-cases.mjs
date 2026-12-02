import assert from 'node:assert/strict';
import { validateSupportAuditPage } from '@realtor/domain';
/** Shared local SQL / actual restricted PostgreSQL case. All data is synthetic and disposable. */
export async function verifySupportAuditPages({
  owner,
  asCompany,
  tenantId,
  operatorId,
  grantId,
  otherGrantId,
}) {
  await asCompany((q) =>
    q.query('SELECT app_api.approve_platform_support($1,$2,300,$3)', [
      grantId,
      operatorId,
      'Synthetic paged audit',
    ]),
  );
  await asCompany((q) =>
    q.query('SELECT app_api.approve_platform_support($1,$2,300,$3)', [
      otherGrantId,
      operatorId,
      'Synthetic separate grant',
    ]),
  );
  // One statement deliberately creates equal timestamps. Cursor lookup retains full SQL precision.
  await owner.query(
    "INSERT INTO platform_private.audit_events(tenant_id,grant_id,actor_id,kind) SELECT $1,$2,$3,'support_summary_read' FROM generate_series(1,60)",
    [tenantId, grantId, operatorId],
  );
  const before = (await owner.query('SELECT count(*)::int AS n FROM platform_private.audit_events'))
    .rows[0].n;
  const expected = (
    await owner.query(
      'SELECT id FROM platform_private.audit_events WHERE grant_id=$1 ORDER BY occurred_at DESC,id DESC',
      [grantId],
    )
  ).rows.map((r) => r.id);
  const collected = [];
  let after = null,
    pages = 0;
  do {
    const value = (
      await asCompany((q) =>
        q.query('SELECT app_api.platform_support_audit_page($1,$2) AS value', [grantId, after]),
      )
    ).rows[0].value;
    const page = validateSupportAuditPage(value, tenantId, grantId, after, Date.now());
    assert.ok(page.items.length <= 25);
    collected.push(...page.items.map((a) => a.eventId));
    pages++;
    after = page.next;
  } while (after !== null && pages < 10);
  assert.equal(pages, 3);
  assert.deepEqual(collected, expected);
  assert.equal(new Set(collected).size, 61);
  const foreignCursor = (
    await owner.query('SELECT id FROM platform_private.audit_events WHERE grant_id=$1', [
      otherGrantId,
    ])
  ).rows[0].id;
  await assert.rejects(
    asCompany((q) =>
      q.query('SELECT app_api.platform_support_audit_page($1,$2)', [grantId, foreignCursor]),
    ),
    (e) => e.code === 'P0002',
  );
  const afterCount = (
    await owner.query('SELECT count(*)::int AS n FROM platform_private.audit_events')
  ).rows[0].n;
  assert.equal(afterCount, before, 'Pure pages must not append support-access or approval events.');
  assert.equal(
    (
      await owner.query(
        'SELECT count(*)::int AS n FROM platform_private.support_grants WHERE id IN ($1,$2)',
        [grantId, otherGrantId],
      )
    ).rows[0].n,
    2,
  );
  return { pages, eventCount: collected.length, readAuditWrites: 0 };
}
