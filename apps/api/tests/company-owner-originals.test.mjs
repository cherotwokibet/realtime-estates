import { recoverOwnerOriginalInFreshProcess } from './company-owner-original-process.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { onboardingFixture, onboarding, id } from './company-onboarding-fixture.mjs';
import { createCompanyOwnerOriginals } from '../dist/company-owner-originals.js';
import { createOwnerInvitationController } from '../dist/company-owner-invitations.js';
import { hashStaffInvitationSecret } from '../dist/staff-invitation-secret.js';
const install = async (f, invitations = false) => {
  for (const name of [
    ...(invitations ? ['company-owner-invitations.sql'] : []),
    'company-owner-originals.sql',
  ])
    await f.db.exec(
      await readFile(new URL('../../../database/proposals/' + name, import.meta.url), 'utf8'),
    );
};
const create = (database, key) =>
  createCompanyOwnerOriginals({
    mode: 'synthetic-company-owner-journal-v1',
    database,
    encryptionKeyHex: key,
  });

test('lost committed owner journal reservation recovers the same secret and challenge in a fresh Node process without storing plaintext in SQL', async () => {
  const f = await onboardingFixture(),
    request = onboarding(),
    key = randomBytes(32).toString('hex'),
    calls = [];
  let lost = true;
  try {
    await install(f);
    const db = {
      transaction: async (fn) => {
        let reserved = false;
        const r = await f.asProvision((q) =>
          fn({
            query: async (sql, values) => {
              calls.push(values);
              if (sql.includes('reserve_company_owner_original')) reserved = true;
              return q.query(sql, values);
            },
          }),
        );
        if (lost && reserved) {
          lost = false;
          throw Error('Synthetic lost journal commit reply');
        }
        return r;
      },
    };
    const first = create(db, key);
    await assert.rejects(first.registration(request));
    first.close();
    const restarted = create({ transaction: (fn) => f.asProvision(fn) }, key),
      original = await restarted.registration(request),
      secret = original.invitation.takeSecretOnce();
    assert.throws(() => original.invitation.takeSecretOnce());
    const row = (await f.db.query('SELECT sealed FROM app_private.company_owner_originals')).rows;
    assert.equal(row.length, 1);
    assert.equal(row[0].sealed.includes(secret), false);
    assert.equal(JSON.stringify(calls).includes(secret), false);
    assert.equal(JSON.stringify(calls).includes(key), false);
    const proof = await recoverOwnerOriginalInFreshProcess({ request, key, sealed: row[0].sealed });
    assert.equal(proof.digest, hashStaffInvitationSecret(secret));
    assert.equal(proof.challenge, original.challenge);
    assert.equal(proof.operationId, request.operationId);
    const again = await restarted.registration(request);
    assert.equal(again.invitation.digest, original.invitation.digest);
    assert.equal(again.challenge, original.challenge);
    again.invitation.destroy();
    restarted.close();
  } finally {
    await f.db.close();
  }
});
test('invitation decision originals persist before dispatch and recover unchanged after a lost decision acknowledgement without renewing expiry', async () => {
  const f = await onboardingFixture(),
    request = onboarding(),
    key = randomBytes(32).toString('hex'),
    db = { transaction: (fn) => f.asProvision(fn) };
  try {
    await install(f, true);
    let journal = create(db, key);
    const registration = await journal.registration(request);
    await f.asProvision((q) =>
      q.query('SELECT app_provision.register_company($1,$2,$3,$4)', [
        request,
        'https://synthetic-onboarding.example.invalid',
        registration.invitation.digest,
        registration.challenge,
      ]),
    );
    registration.invitation.destroy();
    const command = {
      policy: 'company-owner-invitation-change-v1',
      operationId: request.operationId,
      decisionId: id(514101),
      expectedHeadId: request.operationId,
      kind: 'reissue',
    };
    const original = await journal.invitationChange(request, command);
    let lost = true;
    const controller = createOwnerInvitationController({
      mode: 'synthetic-company-owner-invitations-v1',
      request,
      database: {
        transaction: async (fn) => {
          const result = await db.transaction(fn);
          if (lost && result.rows?.[0]?.value?.policy === 'company-owner-invitation-decision-v1') {
            lost = false;
            throw Error('Synthetic lost decision reply');
          }
          return result;
        },
      },
    });
    await assert.rejects(controller.change(original));
    const current = await controller.read();
    const digest = original.invitation.digest;
    original.invitation.destroy();
    journal.close();
    journal = create(db, key);
    const recovered = await journal.invitationChange(request, command);
    assert.equal(recovered.invitation.digest, digest);
    const receipt = await controller.change(recovered);
    assert.equal(receipt.expiresAt, current.expiresAt);
    assert.equal((await controller.read()).headId, command.decisionId);
    recovered.invitation.destroy();
    const revoke = {
      ...command,
      decisionId: id(514102),
      expectedHeadId: command.decisionId,
      kind: 'revoke',
    };
    const revocation = await journal.invitationChange(request, revoke);
    assert.equal(revocation.invitation, null);
    await controller.change(revocation);
    assert.equal((await journal.invitationChange(request, revoke)).invitation, null);
    assert.equal((await controller.read()).invitationId, null);
    assert.equal(
      (await f.db.query('SELECT count(*)::int AS n FROM app_private.company_owner_originals'))
        .rows[0].n,
      3,
    );
    journal.close();
  } finally {
    await f.db.close();
  }
});
test('journal races select one original while wrong key, crossed scope, changed facts, ciphertext tampering and direct mutation fail closed', async () => {
  const f = await onboardingFixture(),
    request = onboarding(),
    key = randomBytes(32).toString('hex'),
    db = { transaction: (fn) => f.asProvision(fn) };
  try {
    await install(f);
    const one = create(db, key),
      two = create(db, key);
    const [a, b] = await Promise.all([one.registration(request), two.registration(request)]);
    assert.equal(a.invitation.digest, b.invitation.digest);
    assert.equal(a.challenge, b.challenge);
    a.invitation.destroy();
    b.invitation.destroy();
    assert.equal(
      (await f.db.query('SELECT count(*)::int AS n FROM app_private.company_owner_originals'))
        .rows[0].n,
      1,
    );
    const wrong = create(db, randomBytes(32).toString('hex'));
    await assert.rejects(wrong.registration(request), (e) => e.code === '23505');
    wrong.close();
    await assert.rejects(
      one.registration({ ...request, ownerEmail: 'changed@example.invalid' }),
      (e) => e.code === '23505',
    );
    const other = id(514002);
    await assert.rejects(
      one.registration({
        ...request,
        tenantId: other,
        brand: { ...request.brand, tenantId: other },
      }),
      (e) => e.code === '23505',
    );
    const altered = create(
      {
        transaction: async (fn) => {
          const r = await db.transaction(fn);
          return {
            rows: r.rows.map((row) => ({
              ...row,
              value:
                typeof row.value === 'string'
                  ? (row.value[0] === 'A' ? 'B' : 'A') + row.value.slice(1)
                  : row.value,
            })),
          };
        },
      },
      key,
    );
    await assert.rejects(altered.registration(request), /journal unavailable/);
    altered.close();
    await assert.rejects(
      f.db.query(
        "UPDATE app_private.company_owner_originals SET sealed=repeat('A',80) WHERE entry_id=$1",
        [request.operationId],
      ),
      (e) => e.code === '23514',
    );
    await assert.rejects(
      f.db.query('DELETE FROM app_private.company_owner_originals WHERE entry_id=$1', [
        request.operationId,
      ]),
      (e) => e.code === '23514',
    );
    await assert.rejects(
      f.asProvision((q) => q.query('SELECT * FROM app_private.company_owner_originals')),
      (e) => e.code === '42501',
    );
    await assert.rejects(
      f.asActor(request.tenantId, id(514001), (q) =>
        q.query('SELECT app_provision.read_company_owner_original($1,$2,$3,$4,$5)', [
          request.tenantId,
          request.operationId,
          'registration',
          'ab'.repeat(32),
          'cd'.repeat(32),
        ]),
      ),
      (e) => e.code === '42501',
    );
    one.close();
    two.close();
    await assert.rejects(one.registration(request), /journal unavailable/);
  } finally {
    await f.db.close();
  }
});
