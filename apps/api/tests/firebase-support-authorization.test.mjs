import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  fixture,
  asActor,
  T,
  OTHER,
  ADMIN,
} from '../../../database/tests/public-media-fixtures.mjs';
import {
  createFirebasePlatformSupportAuthorization,
  createFirebaseCompanySupportAuthorization,
} from '../dist/firebase-support-authorization.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const projectId = 'realtor-synthetic-staging';
const input = { mode: 'synthetic-support-firebase-binding-v1', firebase: { projectId } };
const request = (uid = 'operator', headers = {}) =>
  new Request('https://synthetic.invalid/v1/platform/tenants', {
    headers: { authorization: 'Bearer ' + uid + '.payload.signature', ...headers },
  });
function sdk(clock = () => Date.now()) {
  const calls = [];
  let overrides = {},
    failed = false;
  return {
    calls,
    set overrides(v) {
      overrides = v;
    },
    set failed(v) {
      failed = v;
    },
    verifier: {
      async verifyIdToken(token, revoked) {
        calls.push({ token, revoked });
        if (failed) throw Error('PRIVATE_SDK_DETAIL');
        const uid = token.split('.')[0],
          now = Math.floor(clock() / 1000);
        return {
          iss: 'https://securetoken.google.com/' + projectId,
          aud: projectId,
          uid,
          sub: uid,
          iat: now - 10,
          exp: now + 300,
          auth_time: now - 10,
          email: 'synthetic@example.test',
          email_verified: true,
          firebase: { sign_in_provider: 'password' },
          role: 'platform-operator',
          tenantId: id(2),
          actorId: id(10),
          ...overrides,
        };
      },
    },
  };
}
test('Firebase support factories separate company membership from operator enrollment and ignore role/company claims', async () => {
  const f = sdk(),
    subjects = [];
  let active = true;
  const operator = createFirebasePlatformSupportAuthorization(
    input,
    {
      resolveFirebaseOperator: async (s) => {
        subjects.push(s);
        return active && s.uid === 'operator' ? id(80) : null;
      },
    },
    { verifier: f.verifier },
  );
  const company = createFirebaseCompanySupportAuthorization(
    { ...input, tenantId: id(1) },
    {
      transaction: async (ctx, fn) => {
        assert.equal(ctx.tenantId, id(1));
        assert.equal(ctx.actorId, null);
        return fn({
          query: async (sql, args) => {
            assert.match(sql, /app_api.resolve_firebase_actor/);
            return { rows: [{ actor_id: args[2] === 'company' ? id(10) : null }] };
          },
        });
      },
    },
    { verifier: f.verifier },
  );
  assert.equal((await operator(request())).actorId, id(80));
  assert.equal((await company(request('company'))).actorId, id(10));
  await assert.rejects(operator(request('company')), (e) => e.code === 'UNAUTHENTICATED');
  await assert.rejects(company(request('operator')), (e) => e.code === 'UNAUTHENTICATED');
  active = false;
  await assert.rejects(operator(request()));
  assert.ok(f.calls.every((c) => c.revoked === true));
  assert.deepEqual(subjects[0], { projectId, authTenantId: null, uid: 'operator' });
  assert.ok(Object.isFrozen(subjects[0]));
  const before = f.calls.length;
  for (const name of [
    'x-role',
    'x-actor-id',
    'x-tenant-id',
    'x-company-id',
    'x-platform-id',
    'cookie',
  ])
    await assert.rejects(operator(request('operator', { [name]: 'untrusted' })));
  assert.equal(f.calls.length, before);
  assert.throws(() =>
    createFirebasePlatformSupportAuthorization(
      { firebase: { projectId } },
      { resolveFirebaseOperator: async () => id(80) },
    ),
  );
  const prior = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.throws(() =>
      createFirebasePlatformSupportAuthorization(input, {
        resolveFirebaseOperator: async () => id(80),
      }),
    );
    await assert.rejects(operator(request()));
  } finally {
    if (prior === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prior;
  }
});

test('Firebase support authorization refuses invalid provider policy and expiry during binding lookup without SDK details', async () => {
  let now = 1800000000000,
    lookups = 0;
  const f = sdk(() => now);
  const authorize = createFirebasePlatformSupportAuthorization(
    input,
    {
      resolveFirebaseOperator: async () => {
        lookups++;
        return id(80);
      },
    },
    { verifier: f.verifier, now: () => now },
  );
  f.overrides = { aud: 'wrong-project' };
  await assert.rejects(authorize(request()));
  assert.equal(lookups, 0);
  f.overrides = { email_verified: false };
  await assert.rejects(authorize(request()));
  assert.equal(lookups, 0);
  f.overrides = { firebase: { sign_in_provider: 'password', tenant: 'wrong-auth-tenant' } };
  await assert.rejects(authorize(request()));
  assert.equal(lookups, 0);
  f.failed = true;
  await assert.rejects(
    authorize(request()),
    (e) => e.code === 'UNAUTHENTICATED' && !e.message.includes('PRIVATE_'),
  );
  assert.equal(lookups, 0);
  f.failed = false;
  f.overrides = {};
  const slow = createFirebasePlatformSupportAuthorization(
    input,
    {
      resolveFirebaseOperator: async () => {
        now += 301000;
        return id(80);
      },
    },
    { verifier: f.verifier, now: () => now },
  );
  await assert.rejects(slow(request()), (e) => e.code === 'UNAUTHENTICATED');
});

test('actual SQL operator bindings are independent, tuple scoped, revocable and inaccessible to company/raw-table callers', async () => {
  const db = await fixture();
  const read = async (path) =>
    readFile(new URL('../../../database/proposals/' + path, import.meta.url), 'utf8');
  const role = async (name, fn) => {
    await db.exec('BEGIN;SET LOCAL ROLE ' + name);
    try {
      const v = await fn();
      await db.exec('COMMIT');
      return v;
    } catch (e) {
      await db.exec('ROLLBACK');
      throw e;
    }
  };
  try {
    await db.exec(await read('platform-operations.sql'));
    await db.exec('CREATE SCHEMA identity');
    await db.exec(await read('firebase-actor-bindings.sql'));
    await db.exec(await read('firebase-api-binding-lookup.sql'));
    await db.exec(await read('platform-firebase-bindings.sql'));
    await db.query('INSERT INTO platform_private.operators(user_id) VALUES($1)', [id(80)]);
    await db.query(
      'INSERT INTO platform_private.firebase_operator_bindings(project_id,firebase_uid,operator_id) VALUES($1,$2,$3)',
      [projectId, 'operator', id(80)],
    );
    await db.query(
      'INSERT INTO identity.firebase_actor_bindings(project_id,firebase_uid,actor_id) VALUES($1,$2,$3)',
      [projectId, 'company', ADMIN],
    );
    const lookup = (p = projectId, tenant = null, uid = 'operator') =>
      role(
        'platform_runtime',
        async () =>
          (
            await db.query('SELECT app_platform.resolve_firebase_operator($1,$2,$3) AS actor', [
              p,
              tenant,
              uid,
            ])
          ).rows[0].actor,
      );
    assert.equal(await lookup(), id(80));
    assert.equal(await lookup(projectId, null, 'company'), null);
    assert.equal(await lookup('another-synthetic-project'), null);
    assert.equal(await lookup(projectId, 'wrong'), null);
    await db.query('UPDATE platform_private.firebase_operator_bindings SET active=false');
    assert.equal(await lookup(), null);
    await db.query('UPDATE platform_private.firebase_operator_bindings SET active=true');
    await db.query('UPDATE platform_private.operators SET active=false');
    assert.equal(await lookup(), null);
    await db.query('UPDATE platform_private.operators SET active=true');
    assert.equal(await lookup(), id(80));
    await assert.rejects(
      role('api_runtime', () =>
        db.query('SELECT app_platform.resolve_firebase_operator($1,NULL,$2)', [
          projectId,
          'operator',
        ]),
      ),
      (e) => e.code === '42501',
    );
    for (const sql of [
      'SELECT * FROM platform_private.firebase_operator_bindings',
      'UPDATE platform_private.firebase_operator_bindings SET active=true',
    ])
      await assert.rejects(
        role('platform_runtime', () => db.query(sql)),
        (e) => e.code === '42501',
      );
    const company = (tenant) =>
      asActor(db, tenant, null, () =>
        db.query('SELECT app_api.resolve_firebase_actor($1,NULL,$2) AS actor', [
          projectId,
          'company',
        ]),
      );
    assert.equal((await company(T)).rows[0].actor, ADMIN);
    assert.equal((await company(OTHER)).rows[0].actor, null);
  } finally {
    await db.close();
  }
});
