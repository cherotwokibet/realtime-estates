import test from 'node:test';
import assert from 'node:assert/strict';
import { validateOnboardingReceipt } from '@realtor/domain';
import { onboardingFixture, onboarding, id } from './company-onboarding-fixture.mjs';
const issuer = 'https://synthetic-identity.example.invalid',
  digest = 'ab'.repeat(32),
  challenge = 'x'.repeat(43);
async function register(f, request) {
  return (
    await f.asProvision((q) =>
      q.query('SELECT app_provision.register_company($1,$2,$3,$4) AS value', [
        request,
        issuer,
        digest,
        challenge,
      ]),
    )
  ).rows[0].value;
}
async function ready(f, request) {
  await f.asProvision((q) =>
    q.query('SELECT app_provision.confirm_company_namespace($1,$2)', [
      request.operationId,
      id(516000),
    ]),
  );
  await f.asProvision((q) =>
    q.query('SELECT app_provision.confirm_company_hostname($1,$2,$3)', [
      request.operationId,
      request.hostname,
      challenge,
    ]),
  );
}
async function claim(f, request, actor = id(514001), extra = []) {
  return f.asActor(request.tenantId, actor, (q) =>
    q.query('SELECT app_api.claim_company_owner($1,$2,$3,$4) AS value', [
      request.operationId,
      ...(extra.length ? extra : [issuer, request.ownerEmail, digest]),
    ]),
  );
}
test('onboarding atomically reserves a new disabled company, original invitation, hostname and quotas without copying stock', async () => {
  const f = await onboardingFixture();
  try {
    const command = onboarding(),
      first = validateOnboardingReceipt(await register(f, command), command);
    assert.equal(first.ownerClaimedBy, null);
    assert.equal(first.storageReadyAt, null);
    assert.equal(
      (await f.db.query('SELECT enabled FROM app_private.tenants WHERE id=$1', [command.tenantId]))
        .rows[0].enabled,
      false,
    );
    assert.equal(
      (
        await f.db.query('SELECT count(*)::int AS n FROM app_private.listings WHERE tenant_id=$1', [
          command.tenantId,
        ])
      ).rows[0].n,
      0,
    );
    assert.deepEqual(await register(f, command), await register(f, command));
    const originalExpiry = first.invitationExpiresAt;
    await assert.rejects(
      register(f, { ...command, ownerEmail: 'changed@example.invalid' }),
      (e) => e.code === '23505',
    );
    await assert.rejects(
      register(f, { ...onboarding(2), hostname: command.hostname }),
      (e) => e.code === '23505',
    );
    assert.equal(
      (
        await f.db.query('SELECT count(*)::int AS n FROM app_private.tenants WHERE id=$1', [
          onboarding(2).tenantId,
        ])
      ).rows[0].n,
      0,
    );
    await assert.rejects(claim(f, command), (e) => e.code === '42501');
    await ready(f, command);
    const claimed = validateOnboardingReceipt((await claim(f, command)).rows[0].value, command);
    assert.equal(claimed.ownerClaimedBy, id(514001));
    assert.equal(claimed.invitationExpiresAt, originalExpiry);
    assert.equal(
      (await f.db.query('SELECT enabled FROM app_private.tenants WHERE id=$1', [command.tenantId]))
        .rows[0].enabled,
      true,
    );
    await f.db.query(
      "UPDATE app_private.memberships SET role='agent' WHERE tenant_id=$1 AND user_id=$2",
      [command.tenantId, id(514001)],
    );
    await claim(f, command);
    assert.equal(
      (
        await f.db.query(
          'SELECT role FROM app_private.memberships WHERE tenant_id=$1 AND user_id=$2',
          [command.tenantId, id(514001)],
        )
      ).rows[0].role,
      'agent',
    );
    await assert.rejects(claim(f, command, id(514002)), (e) => e.code === '23505');
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int AS n FROM app_private.audit_events WHERE tenant_id=$1 AND action='company.owner_claimed'",
          [command.tenantId],
        )
      ).rows[0].n,
      1,
    );
  } finally {
    await f.db.close();
  }
});
test('ordinary API cannot provision, inspect the original store or bypass recipient/company/digest matching', async () => {
  const f = await onboardingFixture();
  try {
    const command = onboarding();
    await register(f, command);
    await ready(f, command);
    for (const sql of [
      'SELECT app_provision.read_company_onboarding(NULL)',
      'SELECT * FROM app_private.company_onboarding',
      'SELECT * FROM app_private.company_quotas',
    ])
      await assert.rejects(
        f.asActor(command.tenantId, id(514001), (q) => q.query(sql)),
        (e) => e.code === '42501',
      );
    for (const facts of [
      [issuer, 'other@example.invalid', digest],
      ['https://foreign.example.invalid', command.ownerEmail, digest],
      [issuer, command.ownerEmail, 'cd'.repeat(32)],
    ])
      await assert.rejects(claim(f, command, id(514001), facts), (e) => e.code === 'P0002');
    await assert.rejects(
      f.asActor(id(1), id(514001), (q) =>
        q.query('SELECT app_api.claim_company_owner($1,$2,$3,$4)', [
          command.operationId,
          issuer,
          command.ownerEmail,
          digest,
        ]),
      ),
      (e) => e.code === 'P0002',
    );
    await assert.rejects(
      f.db.query(
        'UPDATE app_private.company_onboarding SET request=request||\'{"role":"admin"}\'::jsonb WHERE operation_id=$1',
        [command.operationId],
      ),
      (e) => e.code === '23514',
    );
  } finally {
    await f.db.close();
  }
});
test('company staff, listing and media-registration capacities are enforced at writes and cannot be changed by company administrators', async () => {
  const f = await onboardingFixture();
  try {
    const command = onboarding();
    await register(f, command);
    await ready(f, command);
    await claim(f, command);
    await f.db.query(
      "INSERT INTO app_private.memberships(tenant_id,user_id,role) VALUES($1,$2,'agent')",
      [command.tenantId, id(514002)],
    );
    await assert.rejects(
      f.db.query(
        "INSERT INTO app_private.memberships(tenant_id,user_id,role) VALUES($1,$2,'agent')",
        [command.tenantId, id(514003)],
      ),
      (e) => e.code === '23514',
    );
    await f.db.query(
      "INSERT INTO app_private.memberships(tenant_id,user_id,role) VALUES($1,$2,'customer')",
      [command.tenantId, id(514003)],
    );
    await assert.rejects(
      f.db.query(
        "UPDATE app_private.memberships SET role='agent' WHERE tenant_id=$1 AND user_id=$2",
        [command.tenantId, id(514003)],
      ),
      (e) => e.code === '23514',
    );
    const listing = [command.tenantId, id(515001), id(514001)];
    await f.db.query(
      "INSERT INTO app_private.listings(tenant_id,id,slug,created_by_id,assigned_agent_id) VALUES($1,$2,'first',$3,$3)",
      listing,
    );
    await assert.rejects(
      f.db.query(
        "INSERT INTO app_private.listings(tenant_id,id,slug,created_by_id,assigned_agent_id) VALUES($1,$2,'second',$3,$3)",
        [command.tenantId, id(515002), id(514001)],
      ),
      (e) => e.code === '23514',
    );
    await f.db.query(
      'INSERT INTO app_private.listing_revisions(tenant_id,listing_id,revision_no) VALUES($1,$2,1)',
      [command.tenantId, id(515001)],
    );
    const media = (op) =>
      f.asActor(command.tenantId, id(514001), (q) =>
        q.query('SELECT app_api.register_media_upload($1,1,1,$2,$3) AS value', [
          id(515001),
          op,
          'Synthetic quota photo',
        ]),
      );
    const first = (await media(id(515010))).rows[0].value;
    assert.deepEqual((await media(id(515010))).rows[0].value, first);
    await assert.rejects(media(id(515011)), (e) => e.code === '23514');
    assert.equal(
      (
        await f.db.query(
          'SELECT count(*)::int AS n FROM app_private.media_jobs WHERE tenant_id=$1',
          [command.tenantId],
        )
      ).rows[0].n,
      1,
    );
    assert.equal(
      (
        await f.db.query(
          'SELECT count(*)::int AS n FROM app_private.media_operations WHERE tenant_id=$1',
          [command.tenantId],
        )
      ).rows[0].n,
      1,
    );
    await assert.rejects(
      f.asActor(command.tenantId, id(514001), (q) =>
        q.query('UPDATE app_private.company_quotas SET max_listings=100'),
      ),
      (e) => e.code === '42501',
    );
  } finally {
    await f.db.close();
  }
});
