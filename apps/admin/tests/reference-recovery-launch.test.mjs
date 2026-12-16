import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, writeFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  marker,
  ownedLedgerRoot,
  startRecoveryLedgerFixture,
} from '../../api/dev/recovery-ledger-preview.mjs';
import {
  startReferenceRecoveryPreview,
  startReferenceCreationRecoveryPreview,
  startReferenceDraftRecoveryPreview,
  startSettingsRecoveryPreview,
  startSupportRecoveryPreview,
} from '../../../scripts/settings-recovery-preview.mjs';

test('creation launcher requires a distinct policy and refuses cross-profile controls before opening custody or SQL', async () => {
  const base = { policy: 'owned-reference-creation-rehearsal-v1', port: 49001, root: 'missing' };
  for (const input of [
    base,
    { ...base, referenceAuthor: 'customer' },
    { ...base, referenceAuthor: 'admin', allocation: 'creation' },
    { ...base, referenceAuthor: 'agent', holdFirstSupportReply: true },
    { ...base, referenceAuthor: 'admin', referenceAssignment: 'other-agent' },
    { ...base, policy: 'owned-reference-rehearsal-v1', referenceAuthor: 'admin' },
  ])
    await assert.rejects(
      () => startReferenceCreationRecoveryPreview(input),
      /Owned settings recovery preview unavailable/,
    );
  await assert.rejects(
    () => startReferenceRecoveryPreview({ ...base, referenceAuthor: 'admin' }),
    /Owned settings recovery preview unavailable/,
  );
});

test('owned reference profile rejects unknown authors and overlapping support/allocation before opening any ledger', async () => {
  for (const fields of [
    { reference: 'unknown', referenceAuthor: 'admin' },
    { reference: 'successor' },
    { reference: 'successor', referenceAuthor: 'customer' },
    { reference: 'successor', referenceAuthor: 'admin', allocation: 'successor' },
    { reference: 'successor', referenceAuthor: 'admin', supportConsent: true },
    { referenceAuthor: 'agent' },
    { reference: 'successor', referenceAuthor: 'admin', referenceAssignment: 'unknown' },
    { referenceAssignment: 'other-agent' },
  ])
    await assert.rejects(
      () => startRecoveryLedgerFixture({ ...fields, root: 'missing' }),
      /Unsupported owned reference/,
    );
});

test('reference launcher requires its exact policy and explicit author and refuses controls belonging to other profiles', async () => {
  const base = { policy: 'owned-reference-rehearsal-v1', port: 49001, root: 'missing' };
  for (const input of [
    base,
    { ...base, referenceAuthor: 'customer' },
    { ...base, referenceAuthor: 'admin', allocation: 'creation' },
    { ...base, referenceAuthor: 'agent', holdFirstSupportReply: true },
  ])
    await assert.rejects(
      () => startReferenceRecoveryPreview(input),
      /Owned settings recovery preview unavailable/,
    );
  for (const [start, policy] of [
    [startSettingsRecoveryPreview, 'owned-settings-rehearsal-v1'],
    [startSupportRecoveryPreview, 'owned-support-rehearsal-v1'],
  ])
    await assert.rejects(
      () => start({ ...base, policy, referenceAuthor: 'admin' }),
      /Owned settings recovery preview unavailable/,
    );
});

test(
  'reference resume never creates a missing ledger or adopts an ordinary database as a reference ledger',
  { timeout: 120000 },
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'realtor-ledger490-')));
    await writeFile(join(root, 'owner.txt'), marker, { flag: 'wx' });
    let fixture;
    try {
      await assert.rejects(() =>
        startRecoveryLedgerFixture({ root, reference: 'successor', referenceAuthor: 'admin' }),
      );
      assert.deepEqual(await readdir(root), ['owner.txt']);
      fixture = await startRecoveryLedgerFixture({ root, initialize: true });
      const original = await fixture.inspect();
      await fixture.close();
      fixture = null;
      await assert.rejects(
        () =>
          startRecoveryLedgerFixture({ root, reference: 'successor', referenceAuthor: 'admin' }),
        /Owned reference ledger unavailable/,
      );
      fixture = await startRecoveryLedgerFixture({ root });
      assert.deepEqual(await fixture.inspect(), original);
    } finally {
      await fixture?.close();
      await ownedLedgerRoot(root);
      await rm(root, { recursive: true, force: false });
    }
  },
);

test('draft launcher requires its distinct policy and rejects creation/successor controls before custody', async () => {
  const base = { policy: 'owned-reference-draft-rehearsal-v1', port: 49001, root: 'missing' };
  for (const input of [
    base,
    { ...base, referenceAuthor: 'customer' },
    { ...base, referenceAuthor: 'admin', allocation: 'creation' },
    { ...base, referenceAuthor: 'agent', holdFirstSupportReply: true },
    { ...base, referenceAuthor: 'admin', referenceAssignment: 'other-agent' },
    { ...base, policy: 'owned-reference-creation-rehearsal-v1', referenceAuthor: 'admin' },
  ])
    await assert.rejects(
      () => startReferenceDraftRecoveryPreview(input),
      /Owned settings recovery preview unavailable/,
    );
  for (const start of [startReferenceCreationRecoveryPreview, startReferenceRecoveryPreview])
    await assert.rejects(
      () => start({ ...base, referenceAuthor: 'admin' }),
      /Owned settings recovery preview unavailable/,
    );
});
