import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RealtorApiClient } from '@realtor/api-client';
import { PGlite } from '@electric-sql/pglite';
import {
  marker,
  ownedLedgerRoot,
  startRecoveryLedgerFixture as start,
} from '../../api/dev/recovery-ledger-preview.mjs';
import { startReferenceTransitionRecoveryPreview as launch } from '../../../scripts/settings-recovery-preview.mjs';
import { referenceRecoveryCatalogue } from '../../api/dev/reference-recovery-fixture.mjs';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
async function root(t) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'realtor-ledger490-')));
  await writeFile(join(directory, 'owner.txt'), marker, { flag: 'wx' });
  t.after(async () => {
    await ownedLedgerRoot(directory);
    await rm(directory, { recursive: true, force: false });
  });
  return directory;
}

test('transition launcher rejects another profile policy, missing author and foreign controls before opening custody', async () => {
  for (const extra of [
    {},
    { referenceAuthor: 'customer' },
    { referenceAuthor: 'admin', allocation: 'creation' },
    { referenceAuthor: 'admin', referenceAssignment: 'other-agent' },
    { referenceAuthor: 'agent', holdFirstSupportReply: true },
    { referenceAuthor: 'admin', policy: 'owned-reference-draft-rehearsal-v1' },
  ])
    await assert.rejects(
      () =>
        launch({
          policy: 'owned-reference-transition-rehearsal-v1',
          port: 49001,
          root: 'missing',
          ...extra,
        }),
      /Owned settings recovery preview unavailable/,
    );
});

test(
  'transition resume refuses missing, ordinary and draft profiles and never reseeds an existing ledger',
  { timeout: 120000 },
  async (t) => {
    const directory = await root(t);
    await assert.rejects(() =>
      start({ root: directory, reference: 'transition', referenceAuthor: 'admin' }),
    );
    const ordinary = await root(t);
    const old = await start({ root: ordinary, initialize: true });
    await old.close();
    await assert.rejects(
      () => start({ root: ordinary, reference: 'transition', referenceAuthor: 'admin' }),
      /Owned transition ledger unavailable/,
    );
    let fixture = await start({
      root: directory,
      initialize: true,
      reference: 'draft',
      referenceAuthor: 'admin',
    });
    await fixture.close();
    await assert.rejects(
      () => start({ root: directory, reference: 'transition', referenceAuthor: 'admin' }),
      /Owned (?:transition ledger unavailable|draft profile cannot be adopted)/,
    );
    fixture = await start({ root: directory, reference: 'draft', referenceAuthor: 'admin' });
    assert.equal((await fixture.inspect()).count, 0);
    await fixture.close();
    await assert.rejects(
      () =>
        start({
          root: directory,
          initialize: true,
          reference: 'transition',
          referenceAuthor: 'admin',
        }),
      /cannot be initialized/,
    );
  },
);

test(
  'signed owned moderation receipt survives fresh API/JWKS/SQL objects and current membership/assignment denial without another transition POST',
  { timeout: 120000 },
  async (t) => {
    const directory = await root(t);
    let fixture;
    t.after(() => fixture?.close());
    const open = async (fields) => {
      await fixture?.close();
      fixture = await start({
        root: directory,
        reference: 'transition',
        referenceAuthor: 'agent',
        ...fields,
      });
      return new RealtorApiClient({
        baseUrl: fixture.origin,
        privacyNoticeVersion: 'synthetic',
        allowLoopbackHttp: true,
      });
    };
    let sdk = await open({ initialize: true, corruptFirstReply: true });
    const options = () => ({ bearerToken: fixture.bearerToken });
    const initial = await fixture.inspect();
    assert.equal(initial.count, 1);
    assert.equal(initial.currentCatalogueVersion, '2');
    const context = await sdk.getSyntheticReferenceRevisionContextV3(
      id(100),
      1,
      initial.revisions[0].version,
      options(),
    );
    const command = {
      policy: 'synthetic-reference-transition-v1',
      operationId: id(548777),
      listingId: id(100),
      revision: 1,
      action: 'withdraw',
      review: context.review,
      reason: null,
    };
    await assert.rejects(
      () =>
        sdk.transitionSyntheticReferenceRevisionV3(command, context.catalogue, id(11), options()),
      (e) => e.submissionUncertain === true,
    );
    const committed = await fixture.inspect();
    assert.equal(committed.count, 2);
    assert.equal(committed.currentCatalogueVersion, '3');
    assert.equal(fixture.writeRequests(), 1);
    sdk = await open({ membershipRole: 'customer' });
    await assert.rejects(
      () => sdk.getStaffListingV2(id(100), options()),
      (e) => e.status === 403,
    );
    assert.equal((await fixture.inspect()).receiptDigest, committed.receiptDigest);
    assert.equal(fixture.writeRequests(), 0);
    sdk = await open({ membershipRole: 'agent', referenceAssignment: 'other-agent' });
    await assert.rejects(
      () => sdk.getStaffListingV2(id(100), options()),
      (e) => [403, 404].includes(e.status),
    );
    assert.equal((await fixture.inspect()).receiptDigest, committed.receiptDigest);
    sdk = await open({ membershipRole: 'agent', referenceAssignment: 'author' });
    const receipt = await sdk.getSyntheticReferenceTransitionReceiptV3(
      command,
      referenceRecoveryCatalogue('2'),
      id(11),
      options(),
    );
    assert.equal(receipt.state, 'draft');
    assert.equal((await fixture.inspect()).receiptDigest, committed.receiptDigest);
    assert.equal(fixture.writeRequests(), 0);
  },
);

test('missing transition marker is not repaired on resume', { timeout: 120000 }, async (t) => {
  const directory = await root(t);
  const fixture = await start({
    root: directory,
    initialize: true,
    reference: 'transition',
    referenceAuthor: 'admin',
  });
  await fixture.close();
  for (const reference of [undefined, 'draft', 'creation', 'successor'])
    await assert.rejects(
      () =>
        start({ root: directory, ...(reference ? { reference, referenceAuthor: 'admin' } : {}) }),
      /Owned transition profile cannot be adopted/,
    );
  const db = new PGlite(join(directory, 'pgdata'));
  await db.exec('DROP TABLE app_private.owned_reference_transition_rehearsal');
  await db.close();
  await assert.rejects(
    () => start({ root: directory, reference: 'transition', referenceAuthor: 'admin' }),
    /Owned transition ledger unavailable/,
  );
  const verify = new PGlite(join(directory, 'pgdata'));
  try {
    assert.equal(
      (
        await verify.query(
          "SELECT to_regclass('app_private.owned_reference_transition_rehearsal') IS NULL AS absent",
        )
      ).rows[0].absent,
      true,
    );
  } finally {
    await verify.close();
  }
});
