import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import {
  createFirebaseBrowserIdentity,
  createFirebaseOperatorBrowserIdentity,
} from '../dist/firebase-browser-identity.js';
import {
  createPostgresBrowserIdentityStore,
  createPostgresOperatorBrowserIdentityStore,
} from '../dist/browser-identity-store.js';
import { assertSafeIdentityConnection } from '../dist/identity-database.js';
import {
  config,
  tenantId,
  operatorId,
  actorId,
  request,
  begin,
  verifyIsolation,
} from './operator-browser-scenarios.mjs';
async function fixture() {
  const db = new PGlite();
  for (const name of [
    'browser-identity-state.sql',
    'firebase-actor-bindings.sql',
    'operator-browser-state.sql',
  ])
    await db.exec(
      await readFile(new URL('../../../database/proposals/' + name, import.meta.url), 'utf8'),
    );
  return db;
}
test('operator sessions isolate cookies, routes, encrypted state, CSRF, logout and revocation from company identity', async () => {
  const db = await fixture();
  let active = true;
  const now = Date.now();
  const verify = async () => {
    if (!active) throw Error('disabled');
    return { actorId: operatorId, expiresAt: now + 3600000 };
  };
  try {
    const operator = createFirebaseOperatorBrowserIdentity(
      config,
      createPostgresOperatorBrowserIdentityStore(db, '01'.repeat(32)),
      verify,
      () => now,
    );
    const company = createFirebaseBrowserIdentity(
      { ...config, tenantId },
      createPostgresBrowserIdentityStore(db, '01'.repeat(32)),
      async () => ({ actorId, expiresAt: now + 3600000 }),
      () => now,
    );
    await verifyIsolation(operator, company, async (value) => {
      active = value;
    });
    const rows = (
      await db.query(
        'SELECT sealed FROM identity.browser_state UNION ALL SELECT sealed FROM identity.operator_browser_state',
      )
    ).rows;
    assert.ok(rows.length > 0);
    assert.ok(rows.every((x) => !x.sealed.includes('payload.signature')));
  } finally {
    await db.close();
  }
});
test('operator login remains default off and rejects company fallback, expiry and pending logout completion', async () => {
  const db = await fixture();
  let time = Date.now();
  const store = createPostgresOperatorBrowserIdentityStore(db, '02'.repeat(32));
  const verify = async () => ({ actorId: operatorId, expiresAt: time + 3600000 });
  try {
    for (const c of [
      { ...config, mode: undefined },
      { ...config, tenantId },
      { ...config, applicationOrigin: 'http://foreign.example' },
    ])
      assert.throws(() => createFirebaseOperatorBrowserIdentity(c, store, verify));
    const bridge = createFirebaseOperatorBrowserIdentity(config, store, verify, () => time);
    const old = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      assert.throws(() => createFirebaseOperatorBrowserIdentity(config, store, verify));
      assert.equal((await bridge.handle(request('/operator/auth/login', 'POST'))).status, 401);
    } finally {
      if (old === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = old;
    }
    const start = await begin(bridge);
    time += 300001;
    assert.equal(
      (
        await bridge.handle(
          request('/operator/auth/firebase', 'POST', start.cookie, {
            state: start.state,
            idToken: 'operator507.payload.signature',
          }),
        )
      ).status,
      401,
    );
    for (const point of ['before-issue', 'after-issue']) {
      let release, arrive;
      const hold = new Promise((r) => {
          release = r;
        }),
        reached = new Promise((r) => {
          arrive = r;
        });
      const wrapped = {
        ...store,
        async completeLogin(...args) {
          const ok = await store.completeLogin(...args);
          if (point === 'after-issue') {
            arrive();
            await hold;
          }
          return ok;
        },
      };
      const pendingBridge = createFirebaseOperatorBrowserIdentity(
        config,
        wrapped,
        async () => {
          const value = await verify();
          if (point === 'before-issue') {
            arrive();
            await hold;
          }
          return value;
        },
        () => time,
      );
      const login = await begin(pendingBridge);
      const pending = pendingBridge.handle(
        request('/operator/auth/firebase', 'POST', login.cookie, {
          state: login.state,
          idToken: 'operator507.payload.signature',
        }),
      );
      await reached;
      try {
        assert.equal(
          (await pendingBridge.handle(request('/operator/auth/logout', 'POST', login.cookie)))
            .status,
          200,
        );
      } finally {
        release();
      }
      assert.equal((await pending).status, 401);
    }
    assert.equal(
      (await db.query("SELECT * FROM identity.operator_browser_state WHERE kind='session'")).rows
        .length,
      0,
    );
  } finally {
    await db.close();
  }
});
test('operator identity login has only its own state table, with no binding, company state or platform schema access', async () => {
  const login = 'synthetic_operator_identity';
  for (const extra of [
    '',
    'GRANT SELECT ON identity.browser_state TO ' + login,
    'GRANT SELECT ON identity.firebase_actor_bindings TO ' + login,
    'GRANT USAGE ON SCHEMA app_platform TO ' + login,
  ]) {
    const db = await fixture();
    try {
      await db.exec(`CREATE SCHEMA platform_private; CREATE SCHEMA app_platform;
    CREATE ROLE ${login} LOGIN NOINHERIT; GRANT USAGE ON SCHEMA identity TO ${login};
    GRANT SELECT,INSERT,UPDATE,DELETE ON identity.operator_browser_state TO ${login};
    ${extra ? extra + ';' : ''} SET SESSION AUTHORIZATION ${login}`);
      if (extra) await assert.rejects(assertSafeIdentityConnection(db, 'platform-operator', login));
      else {
        await assertSafeIdentityConnection(db, 'platform-operator', login);
        for (const profile of ['auth', 'customer', 'staff'])
          await assert.rejects(assertSafeIdentityConnection(db, profile, login));
        for (const table of ['identity.browser_state', 'identity.firebase_actor_bindings'])
          await assert.rejects(db.query('SELECT * FROM ' + table));
      }
    } finally {
      await db.close();
    }
  }
});
