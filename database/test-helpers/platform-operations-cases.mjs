import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { applyTestMigrations } from '../test-helpers/migrations.mjs';
const id = (n) => '00000000-0000-4000-8000-' + String(n + 493000).padStart(12, '0');
const scalar = async (db, sql, args = []) =>
  (await db.query(sql + ' AS result', args)).rows[0].result;
const runners = new WeakMap();
async function context(db, role, tenant, actor, fn) {
  if (runners.has(db))
    return runners.get(db)(
      role,
      tenant === null ? null : id(tenant),
      actor === null ? null : id(actor),
      fn,
    );
  await db.exec('BEGIN; SET LOCAL ROLE ' + role);
  try {
    await db.query(
      "SELECT set_config('realtor.tenant_id',$1,true),set_config('realtor.actor_id',$2,true),set_config('realtor.platform_actor_id',$3,true)",
      [
        tenant === null ? '' : id(tenant),
        actor === null ? '' : id(actor),
        actor === null ? '' : id(actor),
      ],
    );
    const result = await fn();
    await db.exec('COMMIT');
    return result;
  } catch (e) {
    await db.exec('ROLLBACK');
    throw e;
  }
}
const staff = (db, tenant, actor, fn) => context(db, 'api_runtime', tenant, actor, fn);
const operator = (db, actor, fn) => context(db, 'platform_runtime', null, actor, fn);
const approve = (
  db,
  grant = 100,
  tenant = 1,
  actor = 10,
  op = 80,
  seconds = 900,
  reason = 'Synthetic company-approved support',
) =>
  staff(db, tenant, actor, () =>
    scalar(db, 'SELECT app_api.approve_platform_support($1,$2,$3,$4)', [
      id(grant),
      id(op),
      seconds,
      reason,
    ]),
  );
const summary = (db, grant = 100, actor = 80) =>
  operator(db, actor, () => scalar(db, 'SELECT app_platform.support_summary($1)', [id(grant)]));
const count = async (db, kind) =>
  Number(
    (
      await db.query('SELECT count(*) AS n FROM platform_private.audit_events WHERE kind=$1', [
        kind,
      ])
    ).rows[0].n,
  );
const denied = (fn, code = '42501') => assert.rejects(fn, (e) => e.code === code);

// The local adapter has a superuser session; only the real login runner may assert SET ROLE denials.
export async function verifyPlatformOperationsCandidate(
  t,
  db,
  { migrate = true, runner, realRoles = false } = {},
) {
  if (runner) runners.set(db, runner);
  if (migrate) await applyTestMigrations(db);
  await db.exec(
    await readFile(new URL('../proposals/platform-operations.sql', import.meta.url), 'utf8'),
  );
  await db.query(
    "INSERT INTO app_private.tenants(id,slug,display_name) VALUES($1,'synthetic-a','Synthetic A'),($2,'synthetic-b','Synthetic B')",
    [id(1), id(2)],
  );
  for (const [tenant, actor, role] of [
    [1, 10, 'admin'],
    [1, 11, 'agent'],
    [1, 12, 'customer'],
    [2, 20, 'admin'],
  ])
    await db.query('INSERT INTO app_private.memberships(tenant_id,user_id,role) VALUES($1,$2,$3)', [
      id(tenant),
      id(actor),
      role,
    ]);
  await db.query(
    'INSERT INTO platform_private.operators(user_id,active) VALUES($1,true),($2,true),($3,false)',
    [id(80), id(81), id(82)],
  );
  for (const [listing, tenant, actor] of [
    [500, 1, 10],
    [501, 1, 10],
    [502, 2, 20],
  ])
    await db.query(
      'INSERT INTO app_private.listings(tenant_id,id,slug,created_by_id,assigned_agent_id) VALUES($1,$2,$3,$4,$4)',
      [id(tenant), id(listing), 'synthetic-' + listing, id(actor)],
    );
  await t.test(
    'bounded status directory needs a separate current operator; company admins cannot forge it',
    async () => {
      const rows = await operator(db, 80, () =>
        scalar(db, 'SELECT app_platform.tenant_statuses($1,1)', [id(0)]),
      );
      assert.deepEqual(rows, [
        { tenantId: id(1), slug: 'synthetic-a', displayName: 'Synthetic A', enabled: true },
      ]);
      const next = await operator(db, 80, () =>
        scalar(db, 'SELECT app_platform.tenant_statuses($1,1)', [id(1)]),
      );
      assert.equal(next[0].tenantId, id(2));
      for (const actor of [null, 10, 82])
        await denied(() =>
          operator(db, actor, () => scalar(db, 'SELECT app_platform.tenant_statuses(NULL,10)')),
        );
      await denied(() =>
        staff(db, 1, 80, () => scalar(db, 'SELECT app_platform.tenant_statuses(NULL,10)')),
      );
      for (const limit of [0, 101, null])
        await denied(
          () =>
            operator(db, 80, () =>
              scalar(db, 'SELECT app_platform.tenant_statuses(NULL,$1)', [limit]),
            ),
          '23514',
        );
    },
  );
  await t.test(
    'only current company admin approves bounded canonical consent; exact replay never extends it',
    async () => {
      for (const actor of [null, 11, 12, 20]) await denied(() => approve(db, 100, 1, actor));
      for (const [op, seconds, reason, code] of [
        [82, 900, 'Synthetic support', 'P0002'],
        [80, 59, 'Synthetic support', '23514'],
        [80, 3601, 'Synthetic support', '23514'],
        [80, 900, ' bad ', '23514'],
        [80, 900, '<unsafe>', '23514'],
      ])
        await denied(() => approve(db, 100, 1, 10, op, seconds, reason), code);
      assert.equal(await count(db, 'approved'), 0);
      const original = await approve(db);
      assert.equal(original.tenantId, id(1));
      assert.equal(original.operatorId, id(80));
      assert.deepEqual(await approve(db), original);
      assert.equal(await count(db, 'approved'), 1);
      await denied(() => approve(db, 100, 1, 10, 81), '23505');
      await denied(() => approve(db, 100, 2, 20), 'P0002');
      assert.equal(await count(db, 'approved'), 1);
    },
  );
  await t.test(
    'successful support read exposes only scoped minimal counts and creates an immutable audit first',
    async () => {
      const a = await summary(db);
      const current = await operator(db, 80, () =>
        scalar(db, 'SELECT app_platform.support_authority($1)', [id(100)]),
      );
      assert.equal(current.tenantId, id(1));
      assert.equal(current.grantId, id(100));
      assert.equal(current.operatorId, id(80));
      assert.ok(Number.isSafeInteger(current.validUntil) && current.validUntil > Date.now());
      assert.equal(
        await operator(db, 80, () => scalar(db, 'SELECT app_platform.operator_authority()')),
        id(80),
      );

      assert.deepEqual(Object.keys(a).sort(), [
        'auditId',
        'grantId',
        'listingCount',
        'pendingReviewCount',
        'tenantId',
      ]);
      assert.equal(a.listingCount, 2);
      assert.equal(a.tenantId, id(1));
      assert.equal(a.pendingReviewCount, 0);
      assert.equal(await count(db, 'support_summary_read'), 1);
      const again = await summary(db);
      assert.notEqual(again.auditId, a.auditId);
      assert.equal(await count(db, 'support_summary_read'), 2);
      await denied(() => summary(db, 100, 81), 'P0002');
      await denied(() => summary(db, 999), 'P0002');
      await approve(db, 101, 2, 20, 81);
      const b = await summary(db, 101, 81);
      assert.equal(b.tenantId, id(2));
      assert.equal(b.listingCount, 1);
      await denied(() => summary(db, 101, 80), 'P0002');
      for (const sql of [
        'UPDATE platform_private.audit_events SET actor_id=actor_id',
        'DELETE FROM platform_private.audit_events',
      ])
        await denied(() => db.query(sql), '23514');
    },
  );
  await t.test(
    'audit insertion failure rolls the read transaction back instead of returning an unaudited result',
    async () => {
      const before = await count(db, 'support_summary_read');
      await db.exec(
        "CREATE FUNCTION platform_private.fail_test_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic audit unavailable' USING ERRCODE='23514'; END $$; CREATE TRIGGER fail_test BEFORE INSERT ON platform_private.audit_events FOR EACH ROW EXECUTE FUNCTION platform_private.fail_test_audit();",
      );
      try {
        await denied(() => summary(db), '23514');
        assert.equal(await count(db, 'support_summary_read'), before);
      } finally {
        await db.exec(
          'DROP TRIGGER fail_test ON platform_private.audit_events; DROP FUNCTION platform_private.fail_test_audit()',
        );
      }
    },
  );
  await t.test(
    'company revocation is immediate, scoped and idempotent without extending old consent',
    async () => {
      await denied(
        () =>
          staff(db, 2, 20, () => db.query('SELECT app_api.revoke_platform_support($1)', [id(100)])),
        'P0002',
      );
      await staff(db, 1, 10, () =>
        db.query('SELECT app_api.revoke_platform_support($1)', [id(100)]),
      );
      await staff(db, 1, 10, () =>
        db.query('SELECT app_api.revoke_platform_support($1)', [id(100)]),
      );
      assert.equal(await count(db, 'revoked'), 1);
      const before = await count(db, 'support_summary_read');
      await denied(() => summary(db));
      assert.ok((await approve(db)).revokedAt);
      await denied(() => summary(db));
      assert.equal(await count(db, 'support_summary_read'), before);
    },
  );
  await t.test(
    'operator removal, approver demotion, disabled tenant and elapsed lease deny before audit/read',
    async () => {
      await approve(db, 102);
      const before = await count(db, 'support_summary_read');
      for (const [change, restore] of [
        [
          "UPDATE platform_private.operators SET active=false WHERE user_id='" + id(80) + "'",
          "UPDATE platform_private.operators SET active=true WHERE user_id='" + id(80) + "'",
        ],
        [
          "UPDATE app_private.memberships SET role='agent' WHERE user_id='" + id(10) + "'",
          "UPDATE app_private.memberships SET role='admin' WHERE user_id='" + id(10) + "'",
        ],
        [
          "UPDATE app_private.tenants SET enabled=false WHERE id='" + id(1) + "'",
          "UPDATE app_private.tenants SET enabled=true WHERE id='" + id(1) + "'",
        ],
      ]) {
        await db.exec(change);
        try {
          await denied(() => summary(db, 102));
        } finally {
          await db.exec(restore);
        }
      }
      await db.query(
        "UPDATE platform_private.support_grants SET approved_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' WHERE id=$1",
        [id(102)],
      );
      await denied(() => summary(db, 102));
      assert.equal(await count(db, 'support_summary_read'), before);
    },
  );
  await t.test(
    'separate runtime has no raw application/platform tables, consent mutation or inherited owner authority',
    async () => {
      for (const role of ['api_runtime', 'platform_runtime'])
        for (const sql of [
          'SELECT * FROM platform_private.operators',
          'SELECT * FROM platform_private.support_grants',
          'SELECT * FROM platform_private.audit_events',
          'DELETE FROM platform_private.audit_events',
          ...(realRoles ? ['SET LOCAL ROLE realtor_owner'] : []),
        ])
          await denied(() => context(db, role, 1, 80, () => db.query(sql)));
      for (const sql of [
        'SELECT * FROM app_private.listings',
        'SELECT app_api.approve_platform_support(NULL,NULL,NULL,NULL)',
        ...(realRoles ? ['SET LOCAL ROLE api_runtime'] : []),
      ])
        await denied(() => operator(db, 80, () => db.query(sql)));
      const r = (
        await db.query(
          "SELECT rolcanlogin,rolsuper,rolbypassrls,rolinherit,pg_has_role('platform_runtime','realtor_owner','MEMBER') AS owner_member FROM pg_roles WHERE rolname='platform_runtime'",
        )
      ).rows[0];
      assert.ok(Object.values(r).every((v) => v === false));
    },
  );
}
