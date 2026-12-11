import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { applyTestMigrations } from '../test-helpers/migrations.mjs';
import { applyReferenceCandidate } from '../test-helpers/reference-activation-candidate.mjs';
import { asActor } from './public-media-fixtures.mjs';
import { command, id } from '../../packages/api-client/tests/fixtures/reference-creation.mjs';

test('creation recovery access: absent target, current assignment, peer operation and membership are distinguished without writes, existence flags or private facts', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await applyTestMigrations(db);
  assert.equal(
    (
      await db.query(
        "SELECT to_regprocedure('app_api.check_synthetic_reference_creation_recovery(uuid,uuid)') AS f",
      )
    ).rows[0].f,
    null,
  );
  await applyReferenceCandidate(db);
  for (const tenant of [1, 2]) {
    await db.query('INSERT INTO app_private.tenants(id,slug,display_name) VALUES($1,$2,$2)', [
      id(tenant),
      'recovery-access-' + tenant,
    ]);
    for (const [user, role] of [
      [10, 'admin'],
      [11, 'agent'],
      [12, 'agent'],
      [13, 'customer'],
    ])
      await db.query(
        'INSERT INTO app_private.memberships(tenant_id,user_id,role) VALUES($1,$2,$3)',
        [id(tenant), id(user), role],
      );
  }
  const check = (actor, listing = 100, operation = 1000, tenant = 1) =>
    asActor(
      db,
      id(tenant),
      id(actor),
      async () =>
        (
          await db.query(
            'SELECT app_api.check_synthetic_reference_creation_recovery($1,$2) AS access',
            [id(listing), id(operation)],
          )
        ).rows[0].access,
    );
  const expected = (actor, listing = 100, operation = 1000, tenant = 1) => ({
    policy: 'synthetic-reference-creation-recovery-access-v1',
    tenantId: id(tenant),
    actorId: id(actor),
    listingId: id(listing),
    operationId: id(operation),
  });
  assert.deepEqual(await check(11), expected(11));
  assert.deepEqual(await check(10), expected(10));
  assert.deepEqual(await check(11, 100, 1000, 2), expected(11, 100, 1000, 2));
  assert.equal(
    (await db.query('SELECT count(*)::int AS n FROM app_private.listings')).rows[0].n,
    0,
  );
  const c = command();
  await asActor(db, id(1), id(11), () =>
    db.query('SELECT app_api.create_listing_draft_v2($1,$2,$3,$4::jsonb)', [
      c.listingId,
      c.operationId,
      c.slug,
      JSON.stringify(c.content),
    ]),
  );
  assert.deepEqual(await check(11), expected(11));
  assert.deepEqual(await check(11, 100, 1000, 2), expected(11, 100, 1000, 2));
  await assert.rejects(
    () => check(12),
    (e) => e.code === 'P0002',
  );
  await assert.rejects(
    () => check(10),
    (e) => e.code === 'P0002',
  ); // peer operation, even for admin
  await assert.rejects(
    () => check(11, 101),
    (e) => e.code === 'P0002',
  );
  // A different operation still requires access to an existing target.
  await assert.rejects(
    () => check(12, 100, 1001),
    (e) => e.code === 'P0002',
  );
  const before = (await db.query('SELECT * FROM app_private.listing_creation_requests')).rows;
  const version = (
    await db.query('SELECT version FROM app_private.listings WHERE tenant_id=$1 AND id=$2', [
      id(1),
      id(100),
    ])
  ).rows[0].version;
  await asActor(db, id(1), id(10), () =>
    db.query('SELECT app_api.reassign_listing($1,$2,$3)', [id(100), version, id(12)]),
  );
  await assert.rejects(
    () => check(11),
    (e) => e.code === 'P0002',
  );
  assert.deepEqual(await check(12, 100, 1001), expected(12, 100, 1001));
  assert.deepEqual(
    (await db.query('SELECT * FROM app_private.listing_creation_requests')).rows,
    before,
  );
  assert.equal(
    (await db.query('SELECT count(*)::int AS n FROM app_private.listings')).rows[0].n,
    1,
  );
  await db.query(
    'UPDATE app_private.memberships SET active=false,revoked_at=clock_timestamp() WHERE tenant_id=$1 AND user_id=$2',
    [id(1), id(12)],
  );
  await assert.rejects(
    () => check(12, 101, 1002),
    (e) => e.code === '42501',
  );
  await assert.rejects(
    () => check(13, 101, 1002),
    (e) => e.code === '42501',
  );
});
