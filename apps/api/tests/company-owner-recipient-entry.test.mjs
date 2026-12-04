import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createCompanyOwnerRecipientEntry } from '../dist/company-owner-recipient-entry.js';
import { createCompanyOwnerOriginals } from '../dist/company-owner-originals.js';
import { createOwnerInvitationController } from '../dist/company-owner-invitations.js';
import {
  firebaseOwnerFixture,
  ownedFirebaseSigner,
  projectId,
} from './company-owner-firebase-fixture.mjs';
import { id } from './company-onboarding-fixture.mjs';
const key = () => randomBytes(32).toString('hex');
const entry = (f, signer, encryptionKeyHex, patch = {}) =>
  createCompanyOwnerRecipientEntry({
    mode: 'synthetic-owner-recipient-original-v1',
    request: f.request,
    encryptionKeyHex,
    identity: { projectId },
    identityOptions: signer.identityOptions,
    provisioningDatabase: f.provisioningDatabase,
    companyDatabase: f.companyDatabase,
    ...patch,
  });
test('recipient entry verifies login before read-only encrypted recovery and fresh entries retain one owner original without exposing secrets', async () => {
  const journalKey = key(),
    f = await firebaseOwnerFixture({ journalKey }),
    signer = ownedFirebaseSigner(f.request.ownerEmail),
    trace = [];
  const provisioningDatabase = {
    transaction: (fn) =>
      f.provisioningDatabase.transaction((q) =>
        fn({
          query: (sql, values) => {
            trace.push({ sql, values });
            return q.query(sql, values);
          },
        }),
      ),
  };
  const one = entry(f, signer, journalKey, { provisioningDatabase }),
    wrong = entry(f, signer, key(), { provisioningDatabase });
  let two;
  try {
    await assert.rejects(
      one.claim(await signer.token('entry-owner', { email: 'other@example.invalid' })),
    );
    assert.equal(trace.length, 0);
    await assert.rejects(wrong.claim(await signer.token('entry-owner')));
    assert.equal(
      (await f.db.query('SELECT count(*)::int n FROM identity.firebase_actor_bindings')).rows[0].n,
      0,
    );
    const token = await signer.token('entry-owner'),
      original = await one.claim(token);
    assert.equal(trace.filter((x) => x.sql.includes('reserve_company_owner_original')).length, 0);
    assert.ok(trace.some((x) => x.sql.includes('read_company_owner_original')));
    for (const secret of [journalKey, f.secret, token]) {
      assert.equal(JSON.stringify(trace).includes(secret), false);
      assert.equal(JSON.stringify(original).includes(secret), false);
    }
    one.close();
    two = entry(f, signer, journalKey);
    assert.deepEqual(await two.claim(await signer.token('entry-owner')), original);
    assert.equal(
      (await f.db.query('SELECT count(*)::int n FROM app_private.company_owner_originals')).rows[0]
        .n,
      1,
    );
    await assert.rejects(one.claim(token));
  } finally {
    one.close();
    two?.close();
    wrong.close();
    await f.close();
  }
});
test('a missing encrypted original is unavailable after login and never reserves a secret, identity or company membership', async () => {
  const f = await firebaseOwnerFixture(),
    signer = ownedFirebaseSigner(f.request.ownerEmail),
    trace = [];
  let recipient;
  try {
    await f.db.exec(
      await readFile(
        new URL('../../../database/proposals/company-owner-originals.sql', import.meta.url),
        'utf8',
      ),
    );
    recipient = entry(f, signer, key(), {
      provisioningDatabase: {
        transaction: (fn) =>
          f.provisioningDatabase.transaction((q) =>
            fn({
              query: (sql, values) => {
                trace.push(sql);
                return q.query(sql, values);
              },
            }),
          ),
      },
    });
    await assert.rejects(recipient.claim(await signer.token('missing-original-owner')));
    assert.equal(trace.length, 1);
    assert.ok(trace[0].includes('read_company_owner_original'));
    assert.equal(
      (await f.db.query('SELECT count(*)::int n FROM app_private.company_owner_originals')).rows[0]
        .n,
      0,
    );
    assert.equal(
      (await f.db.query('SELECT count(*)::int n FROM identity.firebase_actor_bindings')).rows[0].n,
      0,
    );
    assert.equal(
      (
        await f.db.query('SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1', [
          f.request.tenantId,
        ])
      ).rows[0].n,
      0,
    );
  } finally {
    recipient?.close();
    await f.close();
  }
});
test('recipient entry pins the explicit replacement original while an old invitation and revocation command cannot select its secret', async () => {
  const journalKey = key(),
    f = await firebaseOwnerFixture({ journalKey }),
    signer = ownedFirebaseSigner(f.request.ownerEmail),
    old = entry(f, signer, journalKey);
  const originals = createCompanyOwnerOriginals({
    mode: 'synthetic-company-owner-journal-v1',
    database: f.provisioningDatabase,
    encryptionKeyHex: journalKey,
  });
  let replacement;
  try {
    const decision = {
      policy: 'company-owner-invitation-change-v1',
      operationId: f.request.operationId,
      decisionId: id(519209),
      expectedHeadId: f.request.operationId,
      kind: 'reissue',
    };
    const original = await originals.invitationChange(f.request, decision);
    try {
      await createOwnerInvitationController({
        mode: 'synthetic-company-owner-invitations-v1',
        request: f.request,
        database: f.provisioningDatabase,
      }).change(original);
    } finally {
      original.invitation.destroy();
    }
    replacement = entry(f, signer, journalKey, { invitationDecision: decision });
    decision.kind = 'revoke';
    await assert.rejects(old.claim(await signer.token('replacement-entry-owner')));
    const receipt = await replacement.claim(await signer.token('replacement-entry-owner'));
    assert.match(receipt.ownerClaimedBy, /^[a-f0-9-]{36}$/);
    assert.equal(
      (await f.db.query('SELECT count(*)::int n FROM app_private.company_owner_originals')).rows[0]
        .n,
      2,
    );
    assert.throws(() => entry(f, signer, journalKey, { invitationDecision: decision }));
  } finally {
    old.close();
    replacement?.close();
    originals.close();
    await f.close();
  }
});
test(
  'closing a recipient entry during the held company write rolls back authority and a fresh entry can recover the same enrolled identity',
  { timeout: 15000 },
  async () => {
    const journalKey = key(),
      f = await firebaseOwnerFixture({ journalKey }),
      signer = ownedFirebaseSigner(f.request.ownerEmail);
    let release, seen, rejectSeen;
    const held = new Promise((resolve) => (release = resolve)),
      captured = new Promise((resolve, reject) => {
        seen = resolve;
        rejectSeen = reject;
      });
    const one = entry(f, signer, journalKey, {
      companyDatabase: {
        transaction: (context, fn) =>
          f.companyDatabase.transaction(context, (q) =>
            fn({
              query: async (sql, values) => {
                const value = await q.query(sql, values);
                seen();
                await held;
                return value;
              },
            }),
          ),
      },
    });
    let two;
    try {
      const pending = one.claim(await signer.token('closed-entry-owner'));
      pending.catch(rejectSeen);
      await captured;
      one.close();
      release();
      await assert.rejects(pending);
      assert.equal(
        (
          await f.db.query(
            'SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1',
            [f.request.tenantId],
          )
        ).rows[0].n,
        0,
      );
      assert.equal(
        (
          await f.db.query('SELECT enabled FROM app_private.tenants WHERE id=$1', [
            f.request.tenantId,
          ])
        ).rows[0].enabled,
        false,
      );
      const actor = (
        await f.db.query(
          'SELECT actor_id FROM identity.firebase_actor_bindings WHERE firebase_uid=$1',
          ['closed-entry-owner'],
        )
      ).rows[0].actor_id;
      two = entry(f, signer, journalKey);
      assert.equal(
        (await two.claim(await signer.token('closed-entry-owner'))).ownerClaimedBy,
        actor,
      );
    } finally {
      release();
      one.close();
      two?.close();
      await f.close();
    }
  },
);
