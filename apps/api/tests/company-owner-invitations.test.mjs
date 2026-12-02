import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { onboardingFixture, onboarding, id } from './company-onboarding-fixture.mjs';
const issuer = 'https://synthetic-onboarding.example.invalid',
  initial = 'ab'.repeat(32),
  replacement = 'cd'.repeat(32),
  nextDigest = 'ef'.repeat(32),
  challenge = 'x'.repeat(43);
const install = async (f) =>
  f.db.exec(
    await readFile(
      new URL('../../../database/proposals/company-owner-invitations.sql', import.meta.url),
      'utf8',
    ),
  );
async function register(f, command) {
  await f.asProvision((q) =>
    q.query('SELECT app_provision.register_company($1,$2,$3,$4)', [
      command,
      issuer,
      initial,
      challenge,
    ]),
  );
  await f.asProvision((q) =>
    q.query('SELECT app_provision.confirm_company_namespace($1,$2)', [
      command.operationId,
      id(513900),
    ]),
  );
  await f.asProvision((q) =>
    q.query('SELECT app_provision.confirm_company_hostname($1,$2,$3)', [
      command.operationId,
      command.hostname,
      challenge,
    ]),
  );
}
async function change(f, c, decision, expected, kind, digest) {
  return (
    await f.asProvision((q) =>
      q.query('SELECT app_provision.change_company_owner_invitation($1,$2,$3,$4,$5) AS value', [
        c.operationId,
        decision,
        expected,
        kind,
        digest,
      ]),
    )
  ).rows[0].value;
}
async function status(f, c) {
  return (
    await f.asProvision((q) =>
      q.query('SELECT app_provision.read_company_owner_invitation($1) AS value', [c.operationId]),
    )
  ).rows[0].value;
}
const claim = (f, c, actor, invitation, digest) =>
  f.asActor(c.tenantId, actor, (q) =>
    q.query('SELECT app_api.claim_company_owner_current($1,$2,$3,$4,$5) AS value', [
      c.operationId,
      invitation,
      issuer,
      c.ownerEmail,
      digest,
    ]),
  );
const legacy = (f, c, actor, digest = initial) =>
  f.asActor(c.tenantId, actor, (q) =>
    q.query('SELECT app_api.claim_company_owner($1,$2,$3,$4) AS value', [
      c.operationId,
      issuer,
      c.ownerEmail,
      digest,
    ]),
  );
test('explicit owner invitation reissue retains one immutable decision, invalidates the old secret and claims only the chosen original without restoring later authority', async () => {
  const f = await onboardingFixture(),
    c = onboarding(),
    actor = id(513001),
    decision = id(513101);
  try {
    await install(f);
    await register(f, c);
    const original = await status(f, c);
    assert.equal(original.invitationId, c.operationId);
    const receipt = await change(f, c, decision, original.headId, 'reissue', replacement);
    assert.equal(receipt.expiresAt - receipt.createdAt, 86400000);
    assert.deepEqual(
      await change(f, c, decision, original.headId, 'reissue', replacement),
      receipt,
    );
    await assert.rejects(
      change(f, c, decision, original.headId, 'reissue', nextDigest),
      (e) => e.code === '23505',
    );
    await assert.rejects(legacy(f, c, actor), (e) => e.code === '42501');
    await assert.rejects(claim(f, c, actor, decision, initial), (e) => e.code === '42501');
    assert.equal(
      (await claim(f, c, actor, decision, replacement)).rows[0].value.ownerClaimedBy,
      actor,
    );
    await f.db.query(
      "UPDATE app_private.memberships SET role='agent',active=false,revoked_at=clock_timestamp() WHERE tenant_id=$1 AND user_id=$2",
      [c.tenantId, actor],
    );
    await claim(f, c, actor, decision, replacement);
    assert.deepEqual(
      (
        await f.db.query('SELECT role,active FROM app_private.memberships WHERE tenant_id=$1', [
          c.tenantId,
        ])
      ).rows,
      [{ role: 'agent', active: false }],
    );
    await assert.rejects(claim(f, c, id(513002), decision, replacement), (e) => e.code === '23505');
    assert.deepEqual(
      await change(f, c, decision, original.headId, 'reissue', replacement),
      receipt,
    );
    assert.equal((await status(f, c)).headId, decision);
    await assert.rejects(
      change(f, c, id(513102), decision, 'revoke', null),
      (e) => e.code === '23505',
    );
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int AS n FROM app_private.audit_events WHERE tenant_id=$1 AND action='company.owner_claimed'",
          [c.tenantId],
        )
      ).rows[0].n,
      1,
    );
  } finally {
    await f.db.close();
  }
});
test('explicit revocation refuses the old claim and stale decisions, and a deliberate fresh reissue cannot reuse any old secret or mutate history', async () => {
  const f = await onboardingFixture(),
    c = onboarding(),
    actor = id(513001),
    revocation = id(513201),
    issue = id(513202);
  try {
    await install(f);
    await register(f, c);
    const revoked = await change(f, c, revocation, c.operationId, 'revoke', null);
    assert.equal(revoked.expiresAt, null);
    assert.equal((await status(f, c)).invitationId, null);
    await assert.rejects(legacy(f, c, actor), (e) => e.code === '42501');
    await assert.rejects(
      change(f, c, issue, c.operationId, 'reissue', replacement),
      (e) => e.code === '23505',
    );
    await assert.rejects(
      change(f, c, issue, revocation, 'reissue', initial),
      (e) => e.code === '23514',
    );
    const issued = await change(f, c, issue, revocation, 'reissue', replacement);
    assert.equal((await status(f, c)).invitationId, issue);
    assert.deepEqual(await change(f, c, revocation, c.operationId, 'revoke', null), revoked);
    assert.equal((await status(f, c)).invitationId, issue);
    await assert.rejects(
      f.db.query(
        "UPDATE app_private.company_owner_invitation_decisions SET expires_at=expires_at+interval '1 hour' WHERE decision_id=$1",
        [issue],
      ),
      (e) => e.code === '23514',
    );
    await assert.rejects(
      f.db.query(
        'DELETE FROM app_private.company_owner_invitation_decisions WHERE decision_id=$1',
        [revocation],
      ),
      (e) => e.code === '23514',
    );
    await assert.rejects(
      f.asActor(c.tenantId, actor, (q) =>
        q.query('SELECT app_provision.read_company_owner_invitation($1)', [c.operationId]),
      ),
      (e) => e.code === '42501',
    );
    await assert.rejects(
      f.asProvision((q) => q.query('SELECT * FROM app_private.company_owner_invitation_decisions')),
      (e) => e.code === '42501',
    );
    await assert.rejects(
      change(f, c, id(513203), issue, 'reissue', replacement),
      (e) => e.code === '23514',
    );
    await assert.rejects(
      f.db.query(
        "INSERT INTO app_private.company_owner_invitation_decisions VALUES($1,$2,999,'reissue',$3,$4,clock_timestamp(),NULL)",
        [id(513204), c.operationId, issue, nextDigest],
      ),
      (e) => e.code === '23514',
    );
    assert.equal((await status(f, c)).expiresAt, issued.expiresAt);
    await claim(f, c, actor, issue, replacement);
  } finally {
    await f.db.close();
  }
});
test('installing invitation history preserves a previously claimed initial invitation and cannot reopen owner enrollment', async () => {
  const f = await onboardingFixture(),
    c = onboarding(),
    actor = id(513001);
  try {
    await register(f, c);
    await legacy(f, c, actor);
    await install(f);
    assert.equal((await legacy(f, c, actor)).rows[0].value.ownerClaimedBy, actor);
    await assert.rejects(
      change(f, c, id(513301), c.operationId, 'reissue', replacement),
      (e) => e.code === '23505',
    );
    assert.equal(
      (await f.db.query('SELECT count(*)::int AS n FROM app_private.company_owner_claim_originals'))
        .rows[0].n,
      1,
    );
  } finally {
    await f.db.close();
  }
});
