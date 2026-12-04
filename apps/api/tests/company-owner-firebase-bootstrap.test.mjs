import test from 'node:test';
import assert from 'node:assert/strict';
import { createFirebaseCompanyOwnerClaim } from '../dist/company-owner-firebase-bootstrap.js';
import {
  createOwnerInvitationController,
  prepareOwnerInvitationChange,
} from '../dist/company-owner-invitations.js';
import {
  firebaseOwnerFixture,
  ownedFirebaseSigner,
  projectId,
} from './company-owner-firebase-fixture.mjs';
import { id } from './company-onboarding-fixture.mjs';
const factory = (f, signer, patch = {}) =>
  createFirebaseCompanyOwnerClaim({
    mode: 'synthetic-firebase-company-owner-v1',
    tenantId: f.request.tenantId,
    identity: { projectId },
    identityOptions: signer.identityOptions,
    provisioningDatabase: f.provisioningDatabase,
    companyDatabase: f.companyDatabase,
    ...patch,
  });
test('verified non-UUID Firebase owner recovers lost binding and claim replies through fresh factories without restoring later removed identity or membership', async () => {
  const f = await firebaseOwnerFixture(),
    signer = ownedFirebaseSigner(f.request.ownerEmail),
    trace = [];
  try {
    let lostBinding = true,
      lostClaim = true;
    const options = {
      provisioningDatabase: {
        transaction: async (fn) => {
          const value = await f.provisioningDatabase.transaction((q) =>
            fn({
              query: (sql, values) => {
                trace.push({ sql, values });
                return q.query(sql, values);
              },
            }),
          );
          if (lostBinding) {
            lostBinding = false;
            throw Error('Synthetic lost binding reply');
          }
          return value;
        },
      },
      companyDatabase: {
        transaction: async (context, fn) => {
          const value = await f.companyDatabase.transaction(context, fn);
          if (lostClaim) {
            lostClaim = false;
            throw Error('Synthetic lost claim reply');
          }
          return value;
        },
      },
    };
    const token = await signer.token('synthetic-non-uuid-owner', {
      actorId: id(518666),
      tenantId: id(518777),
      admin: true,
    });
    await assert.rejects(
      factory(f, signer, options)(f.request, f.request.operationId, f.secret, token),
    );
    assert.equal(
      (
        await f.db.query('SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1', [
          f.request.tenantId,
        ])
      ).rows[0].n,
      0,
    );
    const binding = (
      await f.db.query(
        'SELECT actor_id,active FROM identity.firebase_actor_bindings WHERE firebase_uid=$1',
        ['synthetic-non-uuid-owner'],
      )
    ).rows[0];
    assert.match(binding.actor_id, /^[a-f0-9-]{36}$/);
    assert.equal(binding.active, true);
    await assert.rejects(
      factory(f, signer, options)(f.request, f.request.operationId, f.secret, token),
    );
    const original = await factory(f, signer)(f.request, f.request.operationId, f.secret, token);
    assert.equal(original.ownerClaimedBy, binding.actor_id);
    assert.notEqual(original.ownerClaimedBy, id(518666));
    assert.deepEqual(
      await factory(f, signer)(f.request, f.request.operationId, f.secret, await signer.token()),
      original,
    );
    assert.equal(JSON.stringify(trace).includes(token), false);
    assert.equal(JSON.stringify(trace).includes(f.secret), false);
    assert.equal(
      (await f.db.query('SELECT count(*)::int n FROM app_private.company_owner_firebase_originals'))
        .rows[0].n,
      1,
    );
    await f.db.query(
      'UPDATE app_private.memberships SET active=false,revoked_at=clock_timestamp() WHERE tenant_id=$1',
      [f.request.tenantId],
    );
    assert.deepEqual(
      await factory(f, signer)(f.request, f.request.operationId, f.secret, token),
      original,
    );
    assert.equal(
      (
        await f.db.query('SELECT active FROM app_private.memberships WHERE tenant_id=$1', [
          f.request.tenantId,
        ])
      ).rows[0].active,
      false,
    );
    await f.db.exec('UPDATE identity.firebase_actor_bindings SET active=false');
    await assert.rejects(factory(f, signer)(f.request, f.request.operationId, f.secret, token));
    assert.equal(
      (await f.db.query('SELECT active FROM identity.firebase_actor_bindings')).rows[0].active,
      false,
    );
    await assert.rejects(
      f.db.exec('DELETE FROM app_private.company_owner_firebase_originals'),
      (e) => e.code === '23514',
    );
  } finally {
    await f.close();
  }
});
test('a binding revocation committed between enrollment and company claim wins, and neither restricted profile can use the other profile grant', async () => {
  const f = await firebaseOwnerFixture(),
    signer = ownedFirebaseSigner(f.request.ownerEmail);
  try {
    const claim = factory(f, signer, {
      companyDatabase: {
        transaction: async (context, fn) => {
          await f.db.exec('UPDATE identity.firebase_actor_bindings SET active=false');
          return f.companyDatabase.transaction(context, fn);
        },
      },
    });
    await assert.rejects(
      claim(f.request, f.request.operationId, f.secret, await signer.token()),
      (e) => e.code === '42501',
    );
    assert.equal(
      (
        await f.db.query('SELECT enabled FROM app_private.tenants WHERE id=$1', [
          f.request.tenantId,
        ])
      ).rows[0].enabled,
      false,
    );
    assert.equal(
      (
        await f.db.query('SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1', [
          f.request.tenantId,
        ])
      ).rows[0].n,
      0,
    );
    assert.equal(
      (await f.db.query('SELECT active FROM identity.firebase_actor_bindings')).rows[0].active,
      false,
    );
    await assert.rejects(
      factory(f, signer)(f.request, f.request.operationId, f.secret, await signer.token()),
    );
    const args = [
      f.request.operationId,
      f.request.operationId,
      projectId,
      '',
      'synthetic-non-uuid-owner',
      f.request.ownerEmail,
      f.original.invitation.digest,
    ];
    await assert.rejects(
      f.asActor(f.request.tenantId, id(518888), (q) =>
        q.query(
          'SELECT app_provision.reserve_company_owner_firebase_actor($1,$2,$3,$4,$5,$6,$7)',
          args,
        ),
      ),
    );
    await assert.rejects(
      f.asProvision((q) =>
        q.query('SELECT app_api.claim_company_owner_firebase($1,$2,$3,$4,$5,$6,$7)', args),
      ),
    );
    assert.throws(() =>
      createFirebaseCompanyOwnerClaim({
        tenantId: f.request.tenantId,
        identity: { projectId },
        provisioningDatabase: f.provisioningDatabase,
        companyDatabase: f.companyDatabase,
      }),
    );
  } finally {
    await f.close();
  }
});
test('Firebase owner refuses unverified, stale, wrong recipient or revoked credentials before SQL and unfinished namespace/DNS or wrong secret before enrollment', async () => {
  const f = await firebaseOwnerFixture({ ready: false }),
    signer = ownedFirebaseSigner(f.request.ownerEmail);
  try {
    let calls = 0;
    const counted = {
        transaction: (fn) => {
          calls++;
          return f.provisioningDatabase.transaction(fn);
        },
      },
      claim = factory(f, signer, { provisioningDatabase: counted });
    const now = Math.floor(Date.now() / 1000);
    for (const token of [
      await signer.token('u', { email_verified: false }),
      await signer.token('u', { email: 'other@example.invalid' }),
      await signer.token('u', { auth_time: now - 301 }),
      JSON.stringify({ uid: 'u', email: f.request.ownerEmail }),
    ])
      await assert.rejects(claim(f.request, f.request.operationId, f.secret, token));
    assert.equal(calls, 0);
    const token = await signer.token();
    await assert.rejects(claim(f.request, f.request.operationId, f.secret, token));
    assert.equal(
      (await f.db.query('SELECT count(*)::int n FROM identity.firebase_actor_bindings')).rows[0].n,
      0,
    );
    await f.flow.prepareNamespace(f.request);
    await f.flow.verifyHostname(f.request);
    await assert.rejects(claim(f.request, f.request.operationId, 'A'.repeat(43), token));
    await assert.rejects(claim(f.request, id(518999), f.secret, token));
    assert.equal(
      (await f.db.query('SELECT count(*)::int n FROM identity.firebase_actor_bindings')).rows[0].n,
      0,
    );
    const prior = calls;
    signer.revoke();
    await assert.rejects(claim(f.request, f.request.operationId, f.secret, token));
    assert.equal(calls, prior);
  } finally {
    await f.close();
  }
});
test('an immutable Firebase invitation original rejects another UID while explicit reissue can select its own original and the old secret cannot enroll', async () => {
  const f = await firebaseOwnerFixture(),
    signer = ownedFirebaseSigner(f.request.ownerEmail);
  try {
    const stop = {
      transaction: async () => {
        throw Error('Synthetic pause before company claim');
      },
    };
    await assert.rejects(
      factory(f, signer, { companyDatabase: stop })(
        f.request,
        f.request.operationId,
        f.secret,
        await signer.token('first-uid'),
      ),
    );
    await assert.rejects(
      factory(f, signer)(
        f.request,
        f.request.operationId,
        f.secret,
        await signer.token('different-uid'),
      ),
      (e) => e.code === '23505',
    );
    assert.equal(
      (await f.db.query('SELECT count(*)::int n FROM identity.firebase_actor_bindings')).rows[0].n,
      1,
    );
    const invitations = createOwnerInvitationController({
      mode: 'synthetic-company-owner-invitations-v1',
      request: f.request,
      database: f.provisioningDatabase,
    });
    const replacement = prepareOwnerInvitationChange({
        policy: 'company-owner-invitation-change-v1',
        operationId: f.request.operationId,
        decisionId: id(518209),
        expectedHeadId: f.request.operationId,
        kind: 'reissue',
      }),
      secret = replacement.invitation.takeSecretOnce();
    await invitations.change(replacement);
    await assert.rejects(
      factory(f, signer)(
        f.request,
        f.request.operationId,
        f.secret,
        await signer.token('first-uid'),
      ),
    );
    const claimed = await factory(f, signer)(
      f.request,
      replacement.decision.decisionId,
      secret,
      await signer.token('different-uid'),
    );
    assert.notEqual(
      claimed.ownerClaimedBy,
      (
        await f.db.query(
          'SELECT actor_id FROM identity.firebase_actor_bindings WHERE firebase_uid=$1',
          ['first-uid'],
        )
      ).rows[0].actor_id,
    );
    assert.equal(
      (await f.db.query('SELECT count(*)::int n FROM app_private.company_owner_firebase_originals'))
        .rows[0].n,
      2,
    );
    await assert.rejects(
      f.asActor(f.request.tenantId, claimed.ownerClaimedBy, (q) =>
        q.query('SELECT * FROM app_private.company_owner_firebase_originals'),
      ),
    );
  } finally {
    await f.close();
  }
});
