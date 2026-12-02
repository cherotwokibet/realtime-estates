import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { onboardingFixture } from './company-onboarding-fixture.mjs';
import {
  assertSafeProvisioningConnection,
  RestrictedProvisioningDatabase,
} from '../dist/provisioning-database.js';
import { assertSafeRuntimeConnection } from '../dist/database.js';
import { assertSafePlatformRuntimeConnection } from '../dist/platform-database.js';
import { assertSafeIdentityConnection } from '../dist/identity-database.js';
test('provisioning profile is separate from API, operator and identity logins, including direct namespace grants', async () => {
  for (const [kind, unsafe] of [
    ['provision', false],
    ['company', false],
    ['company', true],
    ['platform', false],
    ['platform', true],
    ['identity', false],
    ['identity', true],
    ['provision', true],
    ['company', 'runtime'],
    ['platform', 'runtime'],
  ]) {
    const f = await onboardingFixture();
    try {
      for (const file of [
        'platform-operations.sql',
        'browser-identity-state.sql',
        'firebase-actor-bindings.sql',
      ])
        await f.db.exec(
          await readFile(new URL('../../../database/proposals/' + file, import.meta.url), 'utf8'),
        );
      await f.db.exec(
        'CREATE ROLE synthetic_onboarding_login LOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION',
      );
      const role = {
        provision: 'provisioner_runtime',
        company: 'api_runtime',
        platform: 'platform_runtime',
      }[kind];
      if (role) await f.db.exec('GRANT ' + role + ' TO synthetic_onboarding_login');
      else
        await f.db.exec(
          'GRANT USAGE ON SCHEMA identity TO synthetic_onboarding_login; GRANT SELECT,INSERT,UPDATE,DELETE ON identity.browser_state TO synthetic_onboarding_login; GRANT SELECT ON identity.firebase_actor_bindings TO synthetic_onboarding_login',
        );
      if (unsafe)
        await f.db.exec(
          unsafe === 'runtime'
            ? 'GRANT USAGE, CREATE ON SCHEMA app_provision TO ' + role
            : kind === 'provision'
              ? 'GRANT SELECT ON app_private.tenants TO synthetic_onboarding_login'
              : 'GRANT USAGE ON SCHEMA app_provision TO synthetic_onboarding_login',
        );
      await f.db.exec('SET SESSION AUTHORIZATION synthetic_onboarding_login');
      const attest =
        kind === 'provision'
          ? () => assertSafeProvisioningConnection(f.db)
          : kind === 'company'
            ? () => assertSafeRuntimeConnection(f.db)
            : kind === 'platform'
              ? () => assertSafePlatformRuntimeConnection(f.db)
              : () => assertSafeIdentityConnection(f.db, 'auth');
      if (unsafe) await assert.rejects(attest());
      else await attest();
      if (kind !== 'provision') await assert.rejects(assertSafeProvisioningConnection(f.db));
    } finally {
      await f.db.close();
    }
  }
});
test('provisioning transaction clears company/operator contexts and refuses a leaked query after release', async () => {
  const flags = {
    currentUser: 'synthetic_provision_login',
    sessionUser: 'synthetic_provision_login',
    canLogin: true,
    administrative: false,
    runtimeMember: true,
    otherRoles: false,
    ownsSchema: false,
    otherUsage: false,
    rawAccess: false,
    provisionUsage: true,
    unsafeRuntime: false,
  };
  const calls = [],
    released = [];
  const client = {
    query: async (sql) => {
      calls.push(sql);
      return { rows: sql.includes('FROM pg_roles r') ? [flags] : [] };
    },
    release: (destroy) => released.push(destroy),
  };
  const database = new RestrictedProvisioningDatabase({ connect: async () => client });
  let leaked;
  await database.transaction(async (q) => {
    leaked = q;
    await q.query('SELECT app_provision.read_company_onboarding(NULL)');
  });
  assert.ok(calls.includes('SET LOCAL ROLE provisioner_runtime'));
  assert.ok(
    calls.some(
      (sql) =>
        sql.includes("set_config('realtor.tenant_id','',true)") &&
        sql.includes("set_config('realtor.platform_actor_id','',true)"),
    ),
  );
  const before = calls.length;
  await assert.rejects(leaked.query('SELECT forbidden'));
  assert.equal(calls.length, before);
  assert.deepEqual(released, [false]);
});
