import test from 'node:test';
import assert from 'node:assert/strict';
import { createStaffRuntimePools } from './staff-runtime-pools.mjs';
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
function fake() {
  const calls = [];
  return {
    calls,
    async exec(sql) {
      calls.push(sql);
    },
    async query(sql, args) {
      calls.push([sql, args]);
      return { rows: [] };
    },
    async close() {
      calls.push('CLOSE');
    },
  };
}
const owned = (db) => createStaffRuntimePools(db, true, false, 'owned-floor-plan-pools-v1');

test('fresh pools retain fixed isolated logins and close the original database once', async () => {
  const db = fake(),
    pools = createStaffRuntimePools(db, true, true);
  assert.equal(Object.hasOwn(pools, 'owner'), false);
  for (const [pool, login] of [
    [pools.api, 'synthetic_staff_login'],
    [pools.media, 'synthetic_staff_media_login'],
    [pools.auditInspection, 'synthetic_viewing_audit_login'],
  ]) {
    const c = await pool.connect();
    assert.equal(db.calls.at(-1), `SET SESSION AUTHORIZATION ${login}; RESET ROLE;`);
    await c.query('SELECT 1', [1]);
    c.release();
    c.release();
  }
  await Promise.all([pools.close(), pools.close(), pools.api.end()]);
  assert.equal(db.calls.filter((c) => c === 'CLOSE').length, 1);
  await assert.rejects(pools.api.connect());
});

test('owner verification queues behind API ownership; a released API handle cannot query under the owner login', async () => {
  const db = fake(),
    pools = owned(db),
    api = await pools.api.connect();
  let granted = false;
  const pending = pools.owner.connect().then((c) => {
    granted = true;
    return c;
  });
  await Promise.resolve();
  assert.equal(granted, false);
  await api.query('API');
  api.release();
  const owner = await pending;
  assert.equal(db.calls.at(-1), 'SET SESSION AUTHORIZATION postgres; RESET ROLE;');
  const before = db.calls.length;
  await assert.rejects(api.query('STALE PRIVATE READ'));
  assert.equal(db.calls.length, before);
  await owner.query('OWNER READ');
  owner.release();
  await pools.close();
  assert.ok(!db.calls.includes('CLOSE'));
});

test('early release drains already admitted SQL and poisons later owner admission without switching identities', async () => {
  const db = fake(),
    gate = deferred();
  db.query = () => gate.promise;
  const pools = owned(db),
    api = await pools.api.connect(),
    query = api.query('IN FLIGHT');
  const queued = pools.owner.connect();
  queued.catch(() => {});
  api.release();
  let drained = false;
  const closing = pools.close().then(() => {
    drained = true;
  });
  await Promise.resolve();
  assert.equal(drained, false);
  assert.equal(db.calls.length, 1);
  await assert.rejects(api.query('AFTER RELEASE'));
  gate.resolve({ rows: [] });
  await query;
  await assert.rejects(queued);
  await closing;
  assert.equal(db.calls.length, 1);
  assert.equal(drained, true);
});

test('closing fences queued/new admission while an already owned transaction may finish before drain', async () => {
  const db = fake(),
    pools = owned(db),
    api = await pools.api.connect();
  const queued = pools.owner.connect();
  queued.catch(() => {});
  let closed = false;
  const closing = pools.close().then(() => {
    closed = true;
  });
  await Promise.resolve();
  assert.equal(closed, false);
  await assert.rejects(pools.media.connect());
  await api.query('COMMIT');
  api.release();
  await assert.rejects(queued);
  await closing;
  assert.ok(!db.calls.includes('CLOSE'));
});

test('destroying a connection permanently fences other role admission and stale queries', async () => {
  const db = fake(),
    pools = owned(db),
    api = await pools.api.connect();
  api.release(true);
  await assert.rejects(pools.owner.connect());
  await assert.rejects(pools.media.connect());
  await assert.rejects(api.query('STALE'));
  await pools.close();
  assert.equal(db.calls.length, 1);
});

test('failed identity switch poisons the whole shared queue', async () => {
  const db = fake();
  db.exec = async () => {
    throw Error('SQL session unavailable');
  };
  const pools = owned(db);
  await assert.rejects(pools.api.connect());
  await assert.rejects(pools.owner.connect());
  await pools.close();
});

test('unsupported ownership and production mode refuse before SQL IO', () => {
  const db = fake();
  assert.throws(() => createStaffRuntimePools(db, true, false, 'unknown'));
  const prior = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.throws(() => owned(db));
  } finally {
    if (prior === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prior;
  }
  assert.deepEqual(db.calls, []);
});
