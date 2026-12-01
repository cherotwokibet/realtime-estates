import test from 'node:test';
import assert from 'node:assert/strict';
import { PlatformRuntimeDatabase } from '../dist/platform-database.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const safe = {
  currentUser: 'synthetic_platform_login',
  sessionUser: 'synthetic_platform_login',
  canLogin: true,
  superuser: false,
  bypassRls: false,
  inheritsRoles: false,
  canAdminister: false,
  ownerMember: false,
  runtimeMember: true,
  otherRoleMembership: false,
  schemaOwner: false,
  canCreate: false,
  rawAccess: false,
  unsafeRuntime: false,
};
function pool(
  profile = safe,
  { rollbackFails = false, lookupFails = false, bindingRows = [] } = {},
) {
  const calls = [],
    released = [];
  let connects = 0;
  return {
    calls,
    released,
    get connects() {
      return connects;
    },
    connect: async () => {
      connects++;
      return {
        query: async (sql, args) => {
          calls.push({ sql, args });
          if (sql.includes('pg_roles r WHERE')) return { rows: [profile] };
          if (sql === 'ROLLBACK' && rollbackFails) throw Error('Synthetic rollback failure');
          if (sql.includes('resolve_firebase_operator')) {
            if (lookupFails) throw Error('Synthetic lookup failure');
            return { rows: bindingRows };
          }
          return { rows: [] };
        },
        release: (destroy) => released.push(destroy),
      };
    },
  };
}
test('separate platform adapter refuses unsafe or ordinary API profiles before installing context or invoking business SQL', async () => {
  for (const bad of [
    { ...safe, runtimeMember: false },
    { ...safe, currentUser: 'api_runtime' },
    { ...safe, canLogin: false },
    ...[
      'superuser',
      'bypassRls',
      'inheritsRoles',
      'canAdminister',
      'ownerMember',
      'otherRoleMembership',
      'schemaOwner',
      'canCreate',
      'rawAccess',
      'unsafeRuntime',
    ].map((k) => ({ ...safe, [k]: true })),
  ]) {
    const p = pool(bad);
    let called = false;
    await assert.rejects(
      new PlatformRuntimeDatabase(p).transaction(
        { operatorId: id(80), correlationId: id(90) },
        async () => {
          called = true;
        },
      ),
      (e) => e.code === 'UNSAFE_PLATFORM_DATABASE_ROLE',
    );
    assert.equal(called, false);
    assert.equal(p.calls.length, 1);
    assert.deepEqual(p.released, [true]);
  }
  const p = pool();
  await assert.rejects(
    new PlatformRuntimeDatabase(p).transaction(
      { operatorId: 'posted-actor', correlationId: id(90) },
      async () => {},
    ),
  );
  assert.equal(p.connects, 0);
});
test('platform transactions commit only after their operation and destroy a connection whose failed operation cannot roll back', async () => {
  const p = pool();
  const value = await new PlatformRuntimeDatabase(p).transaction(
    { operatorId: id(80), correlationId: id(90) },
    async () => 42,
  );
  assert.equal(value, 42);
  assert.equal(p.calls.at(-1).sql, 'COMMIT');
  assert.deepEqual(p.released, [false]);
  const installed = p.calls.find((c) => c.sql.includes('set_config'));
  assert.deepEqual(installed.args, [id(80), id(90)]);
  assert.ok(
    installed.sql.includes("set_config('realtor.tenant_id','',true)") &&
      installed.sql.includes("set_config('realtor.actor_id','',true)"),
  );
  const broken = pool(safe, { rollbackFails: true });
  await assert.rejects(
    new PlatformRuntimeDatabase(broken).transaction(
      { operatorId: id(80), correlationId: id(90) },
      async () => {
        throw Error('Synthetic denied operation');
      },
    ),
    /Synthetic denied/,
  );
  assert.deepEqual(broken.released, [true]);
  assert.equal(broken.calls.at(-1).sql, 'ROLLBACK');
});

test('platform Firebase resolver attests before lookup and clears all identity contexts without assuming a claimed operator', async () => {
  const subject = {
    projectId: 'realtor-synthetic-staging',
    authTenantId: null,
    uid: 'provider-operator',
  };
  const p = pool(safe, { bindingRows: [{ actor_id: id(80) }] });
  assert.equal(await new PlatformRuntimeDatabase(p).resolveFirebaseOperator(subject), id(80));
  assert.ok(p.calls[0].sql.includes('pg_roles r WHERE'));
  const context = p.calls.find((c) => c.sql.includes('set_config'));
  assert.equal(context.args[0], '');
  assert.match(context.args[1], /^[0-9a-f-]{36}$/);
  const lookup = p.calls.find((c) => c.sql.includes('resolve_firebase_operator'));
  assert.deepEqual(lookup.args, ['realtor-synthetic-staging', null, 'provider-operator']);
  assert.equal(p.calls.at(-1).sql, 'COMMIT');
  assert.deepEqual(p.released, [false]);
  for (const rows of [
    [],
    [{ actor_id: null }],
    [{ actor_id: 'posted-actor' }],
    [{ actor_id: id(80) }, { actor_id: id(81) }],
  ])
    assert.equal(
      await new PlatformRuntimeDatabase(pool(safe, { bindingRows: rows })).resolveFirebaseOperator(
        subject,
      ),
      null,
    );
});

test('platform Firebase resolver rejects ordinary API profiles and destroys unsafe or unrollbackable connections', async () => {
  const subject = {
    projectId: 'realtor-synthetic-staging',
    authTenantId: null,
    uid: 'provider-operator',
  };
  const bad = pool({ ...safe, runtimeMember: false });
  await assert.rejects(
    new PlatformRuntimeDatabase(bad).resolveFirebaseOperator(subject),
    (e) => e.code === 'UNSAFE_PLATFORM_DATABASE_ROLE',
  );
  assert.equal(bad.calls.length, 1);
  assert.deepEqual(bad.released, [true]);
  const no = pool();
  await assert.rejects(
    new PlatformRuntimeDatabase(no).resolveFirebaseOperator({ ...subject, uid: 'bad uid' }),
  );
  assert.equal(no.connects, 0);
  const broken = pool(safe, { lookupFails: true, rollbackFails: true });
  await assert.rejects(
    new PlatformRuntimeDatabase(broken).resolveFirebaseOperator(subject),
    /Synthetic lookup failure/,
  );
  assert.equal(broken.calls.at(-1).sql, 'ROLLBACK');
  assert.deepEqual(broken.released, [true]);
});

test('release-time binding lookup reuses its attested transaction and refuses an async descendant after release', async () => {
  const subject = {
    projectId: 'realtor-synthetic-staging',
    authTenantId: null,
    uid: 'provider-operator',
  };
  const p = pool(safe, { bindingRows: [{ actor_id: id(80) }] }),
    runtime = new PlatformRuntimeDatabase(p);
  let releaseGate;
  const gate = new Promise((r) => {
    releaseGate = r;
  });
  let descendant;
  await runtime.transaction({ operatorId: id(80), correlationId: id(90) }, async () => {
    assert.equal(await runtime.resolveFirebaseOperator(subject), id(80));
    assert.equal(
      p.connects,
      1,
      'lookup cannot wait for another connection while holding the first',
    );
    assert.equal(
      p.calls.filter((c) => c.sql.includes('set_config')).length,
      1,
      'current verified operator context is preserved',
    );
    descendant = (async () => {
      await gate;
      await assert.rejects(
        runtime.resolveFirebaseOperator(subject),
        (e) => e.code === 'UNSAFE_PLATFORM_DATABASE_ROLE',
      );
    })();
  });
  assert.equal(p.calls.filter((c) => c.sql.includes('pg_roles r WHERE')).length, 1);
  assert.equal(p.calls.at(-1).sql, 'COMMIT');
  assert.deepEqual(p.released, [false]);
  releaseGate();
  await descendant;
  assert.equal(p.connects, 1);
});
