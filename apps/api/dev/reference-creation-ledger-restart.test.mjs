import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, realpath, writeFile, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PGlite } from '@electric-sql/pglite';
import { RealtorApiClient } from '@realtor/api-client';
import { validateSyntheticReferenceCreationCommand } from '@realtor/domain';
import { command, id } from '../../../packages/api-client/tests/fixtures/reference-creation.mjs';
import { referenceRecoveryCatalogue } from './reference-recovery-fixture.mjs';
import { marker, ownedLedgerRoot, startRecoveryLedgerFixture } from './recovery-ledger-preview.mjs';

async function root() {
  const path = await realpath(await mkdtemp(join(tmpdir(), 'realtor-ledger490-')));
  await writeFile(join(path, 'owner.txt'), marker, { flag: 'wx' });
  return path;
}
async function cleanup(path) {
  await ownedLedgerRoot(path); // Resolve/check the exact owned temp directory before recursive removal.
  await rm(path, { recursive: true, force: false });
}
function worker() {
  const child = fork(new URL('./reference-creation-ledger-worker.mjs', import.meta.url), [], {
    execArgv: [],
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    windowsHide: true,
  });
  let serial = 0;
  const pending = new Map();
  child.stderr.on('data', () => {});
  child.on('message', (m) => {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    clearTimeout(p.timer);
    m.ok ? p.resolve(m.value) : p.reject(Error(m.error));
  });
  child.once('exit', () => {
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(Error('Owned creation worker exited.'));
    }
    pending.clear();
  });
  const rpc = (action, fields = {}) =>
    new Promise((resolve, reject) => {
      const id = ++serial,
        timer = setTimeout(() => {
          pending.delete(id);
          reject(Error('Owned creation worker deadline.'));
        }, 45000);
      pending.set(id, { resolve, reject, timer });
      child.send({ id, action, ...fields });
    });
  return {
    rpc,
    close: async () => {
      if (child.exitCode !== null) return;
      try {
        await rpc('close');
      } finally {
        const exit = once(child, 'exit');
        child.disconnect();
        let timer;
        try {
          await Promise.race([
            exit,
            new Promise((_, reject) => {
              timer = setTimeout(() => {
                child.kill();
                reject(Error('Owned creation worker did not close.'));
              }, 10000);
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      }
    },
  };
}
function client(p) {
  return new RealtorApiClient({
    baseUrl: p.origin,
    privacyNoticeVersion: 'synthetic',
    allowLoopbackHttp: true,
  });
}
const options = (p) => ({ bearerToken: p.bearerToken });

test('owned creation mode rejects overlapping profiles and invalid authors before opening a ledger', async () => {
  for (const fields of [
    { reference: 'creation' },
    { reference: 'creation', referenceAuthor: 'customer' },
    { reference: 'creation', referenceAuthor: 'admin', allocation: 'creation' },
    { reference: 'creation', referenceAuthor: 'admin', supportConsent: true },
    { reference: 'creation', referenceAuthor: 'admin', referenceAssignment: 'other-agent' },
  ])
    await assert.rejects(
      () => startRecoveryLedgerFixture({ ...fields, root: 'missing' }),
      /Unsupported owned reference/,
    );
});

for (const author of ['admin', 'agent'])
  test(
    `owned creation ${author}: absent target, lost reply and current access across replacement signed API/SQL processes`,
    { timeout: 180000 },
    async () => {
      const path = await root(),
        actorId = id(author === 'agent' ? 11 : 10),
        cat = referenceRecoveryCatalogue('2'),
        raw = command(100, 1000, cat),
        c = validateSyntheticReferenceCreationCommand(
          {
            ...raw,
            content: {
              ...raw.content,
              locality: cat.locations[0].label,
              location: { county: cat.locations[0].label, town: null, area: null },
            },
          },
          cat,
        );
      const target = {
        tenantId: id(1),
        actorId,
        listingId: c.listingId,
        operationId: c.operationId,
      };
      let active = worker();
      try {
        const first = await active.rpc('start', {
            options: {
              root: path,
              initialize: true,
              referenceAuthor: author,
              corruptFirstReply: true,
            },
          }),
          sdk = client(first);
        const initial = await active.rpc('inspect');
        assert.equal(initial.listingCount, 0);
        assert.equal(initial.count, 0);
        assert.equal(initial.currentCatalogueVersion, '2');
        assert.deepEqual(
          await sdk.checkSyntheticReferenceCreationRecoveryV3(target, options(first)),
          { policy: 'synthetic-reference-creation-recovery-access-v1', ...target },
        );
        assert.deepEqual(await active.rpc('inspect'), initial);
        await assert.rejects(
          () => sdk.createSyntheticReferenceListingV3(c, cat, actorId, options(first)),
          (e) => e.kind === 'INVALID_RESPONSE',
        );
        const committed = await active.rpc('inspect');
        assert.equal(committed.writes, 1);
        assert.equal(committed.count, 1);
        assert.equal(committed.requestCount, 1);
        assert.equal(committed.resultCount, 1);
        assert.equal(committed.draftCount, 1);
        assert.equal(committed.revisionCount, 1);
        assert.equal(committed.listingCount, 1);
        assert.deepEqual(committed.catalogueVersions, ['1', '2', '3']);
        assert.equal(committed.currentCatalogueVersion, '3');
        await active.close();
        active = worker();
        const denied = await active.rpc('start', {
          options: { root: path, referenceAuthor: author, membershipRole: 'customer' },
        });
        assert.notEqual(denied.pid, first.pid);
        assert.notEqual(denied.fingerprint, first.fingerprint);
        for (const invoke of [
          () => client(denied).checkSyntheticReferenceCreationRecoveryV3(target, options(denied)),
          () =>
            client(denied).getSyntheticReferenceCreationReceiptV3(c, cat, actorId, options(denied)),
        ])
          await assert.rejects(invoke, (e) => e.status === 403);
        assert.equal((await active.rpc('inspect')).receiptDigest, committed.receiptDigest);
        assert.equal((await active.rpc('inspect')).writes, 0);
        await active.close();
        active = worker();
        let last = denied;
        if (author === 'agent') {
          const reassigned = await active.rpc('start', {
            options: {
              root: path,
              referenceAuthor: author,
              membershipRole: author,
              referenceAssignment: 'other-agent',
            },
          });
          assert.notEqual(reassigned.fingerprint, denied.fingerprint);
          for (const invoke of [
            () =>
              client(reassigned).checkSyntheticReferenceCreationRecoveryV3(
                target,
                options(reassigned),
              ),
            () =>
              client(reassigned).getSyntheticReferenceCreationReceiptV3(
                c,
                cat,
                actorId,
                options(reassigned),
              ),
          ])
            await assert.rejects(invoke, (e) => e.status === 404);
          const blocked = await active.rpc('inspect');
          assert.equal(blocked.receiptDigest, committed.receiptDigest);
          assert.equal(blocked.writes, 0);
          assert.equal(blocked.listings[0].assigned_agent_id, id(15));
          await active.close();
          active = worker();
          last = reassigned;
        }
        const restored = await active.rpc('start', {
          options: {
            root: path,
            referenceAuthor: author,
            membershipRole: author,
            ...(author === 'agent' ? { referenceAssignment: 'author' } : {}),
          },
        });
        assert.notEqual(restored.fingerprint, last.fingerprint);
        const recoveredClient = client(restored);
        await recoveredClient.checkSyntheticReferenceCreationRecoveryV3(target, options(restored));
        assert.equal(
          (await recoveredClient.getSyntheticReferenceCatalogueV3('current', options(restored)))
            .version,
          '3',
        );
        const receipt = await recoveredClient.getSyntheticReferenceCreationReceiptV3(
          c,
          cat,
          actorId,
          options(restored),
        );
        assert.equal(receipt.creation.actorId, actorId);
        assert.equal(receipt.creation.listingId, c.listingId);
        assert.equal(receipt.referenceDraft.selection.catalogueVersion, '2');
        const recovered = await active.rpc('inspect');
        assert.equal(recovered.writes, 0);
        assert.equal(recovered.receiptDigest, committed.receiptDigest);
        assert.equal(recovered.count, 1);
        assert.equal(recovered.listingCount, 1);
      } finally {
        await active.close();
        await cleanup(path);
      }
    },
  );

test(
  'owned creation resume refuses missing, ordinary, cross-profile and partial ledgers without repairing them',
  { timeout: 180000 },
  async () => {
    const path = await root();
    let fixture;
    try {
      await assert.rejects(() =>
        startRecoveryLedgerFixture({ root: path, reference: 'creation', referenceAuthor: 'admin' }),
      );
      assert.deepEqual(await readdir(path), ['owner.txt']);
      fixture = await startRecoveryLedgerFixture({ root: path, initialize: true });
      const ordinary = await fixture.inspect();
      await fixture.close();
      fixture = null;
      await assert.rejects(
        () =>
          startRecoveryLedgerFixture({
            root: path,
            reference: 'creation',
            referenceAuthor: 'admin',
          }),
        /Owned creation ledger unavailable/,
      );
      fixture = await startRecoveryLedgerFixture({ root: path });
      assert.deepEqual(await fixture.inspect(), ordinary);
    } finally {
      await fixture?.close();
      await cleanup(path);
    }
    const created = await root();
    try {
      fixture = await startRecoveryLedgerFixture({
        root: created,
        initialize: true,
        reference: 'creation',
        referenceAuthor: 'admin',
      });
      const pristine = await fixture.inspect();
      await fixture.close();
      fixture = null;
      for (const fields of [
        {},
        { reference: 'successor', referenceAuthor: 'admin' },
        { allocation: 'creation' },
      ])
        await assert.rejects(
          () => startRecoveryLedgerFixture({ root: created, ...fields }),
          /Owned creation profile cannot be adopted/,
        );
      fixture = await startRecoveryLedgerFixture({
        root: created,
        reference: 'creation',
        referenceAuthor: 'admin',
      });
      assert.deepEqual(await fixture.inspect(), pristine);
      await fixture.close();
      fixture = null;
      const db = new PGlite(join(created, 'pgdata'));
      try {
        await db.exec(
          'DROP FUNCTION app_api.check_synthetic_reference_creation_recovery(uuid,uuid)',
        );
      } finally {
        await db.close();
      }
      await assert.rejects(
        () =>
          startRecoveryLedgerFixture({
            root: created,
            reference: 'creation',
            referenceAuthor: 'admin',
          }),
        /Owned creation ledger unavailable/,
      );
      const reopened = new PGlite(join(created, 'pgdata'));
      try {
        assert.equal(
          (
            await reopened.query(
              "SELECT to_regprocedure('app_api.check_synthetic_reference_creation_recovery(uuid,uuid)') AS access",
            )
          ).rows[0].access,
          null,
        );
        assert.equal(
          (await reopened.query('SELECT count(*)::int AS count FROM app_private.listings')).rows[0]
            .count,
          0,
        );
        assert.equal(
          (
            await reopened.query(
              'SELECT version::text FROM app_private.synthetic_reference_catalogue_current',
            )
          ).rows[0].version,
          '2',
        );
      } finally {
        await reopened.close();
      }
    } finally {
      await fixture?.close();
      await cleanup(created);
    }
  },
);
