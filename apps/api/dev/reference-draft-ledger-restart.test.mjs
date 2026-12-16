import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, realpath, writeFile, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PGlite } from '@electric-sql/pglite';
import { RealtorApiClient } from '@realtor/api-client';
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
  const child = fork(new URL('./reference-draft-ledger-worker.mjs', import.meta.url), [], {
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
      p.reject(Error('Owned draft worker exited.'));
    }
    pending.clear();
  });
  const rpc = (action, fields = {}) =>
    new Promise((resolve, reject) => {
      const id = ++serial,
        timer = setTimeout(() => {
          pending.delete(id);
          reject(Error('Owned draft worker deadline.'));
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
                reject(Error('Owned draft worker did not close.'));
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

test('owned draft refuses overlapping profiles and invalid authors before opening a ledger', async () => {
  for (const fields of [
    { reference: 'draft' },
    { reference: 'draft', referenceAuthor: 'customer' },
    { reference: 'draft', referenceAuthor: 'admin', allocation: 'creation' },
    { reference: 'draft', referenceAuthor: 'admin', supportConsent: true },
    { reference: 'draft', referenceAuthor: 'admin', referenceAssignment: 'other-agent' },
  ])
    await assert.rejects(
      () => startRecoveryLedgerFixture({ ...fields, root: 'missing' }),
      /Unsupported owned reference/,
    );
});
for (const author of ['admin', 'agent'])
  test(
    `owned draft ${author}: exact historical receipt and current authority across replacement signed API/SQL processes`,
    { timeout: 180000 },
    async () => {
      const path = await root(),
        actorId = id(author === 'agent' ? 11 : 10),
        cat = referenceRecoveryCatalogue('2');
      let active = worker();
      try {
        const first = await active.rpc('start', {
          options: {
            root: path,
            initialize: true,
            referenceAuthor: author,
            corruptFirstReply: true,
          },
        });
        const sdk = client(first),
          initial = await active.rpc('inspect');
        assert.equal(initial.count, 0);
        assert.equal(initial.listingCount, 1);
        assert.equal(initial.currentCatalogueVersion, '2');
        const base = command(100, 544001, cat),
          workspace = await sdk.getStaffDraftWorkspaceV2(id(100), 1, options(first));
        const c = {
          policy: 'synthetic-reference-draft-v1',
          operationId: base.operationId,
          listingId: id(100),
          revision: 1,
          expectedVersion: workspace.draft.version,
          content: {
            ...base.content,
            locality: cat.locations[0].label,
            location: { county: cat.locations[0].label, town: null, area: null },
          },
          selection: base.selection,
        };
        await assert.rejects(
          () => sdk.saveSyntheticReferenceDraftV3(c, cat, actorId, options(first)),
          (e) => e.submissionUncertain === true,
        );
        const committed = await active.rpc('inspect');
        assert.equal(committed.count, 1);
        assert.equal(committed.writes, 1);
        assert.equal(committed.requestCount, 1);
        assert.equal(committed.resultCount, 1);
        assert.equal(committed.otherCount, 0);
        assert.deepEqual(committed.catalogueVersions, ['1', '2', '3']);
        assert.equal(committed.currentCatalogueVersion, '3');
        await active.close();
        active = worker();
        const denied = await active.rpc('start', {
          options: { root: path, referenceAuthor: author, membershipRole: 'customer' },
        });
        assert.notEqual(denied.pid, first.pid);
        assert.notEqual(denied.fingerprint, first.fingerprint);
        await assert.rejects(
          () =>
            client(denied).getSyntheticReferenceDraftReceiptV3(c, cat, actorId, options(denied)),
          (e) => e.status === 403,
        );
        assert.equal((await active.rpc('inspect')).receiptDigest, committed.receiptDigest);
        await active.close();
        active = worker();
        if (author === 'agent') {
          const other = await active.rpc('start', {
            options: {
              root: path,
              referenceAuthor: author,
              membershipRole: author,
              referenceAssignment: 'other-agent',
            },
          });
          await assert.rejects(
            () =>
              client(other).getSyntheticReferenceDraftReceiptV3(c, cat, actorId, options(other)),
            (e) => e.status === 404,
          );
          assert.equal((await active.rpc('inspect')).receiptDigest, committed.receiptDigest);
          await active.close();
          active = worker();
        }
        const restored = await active.rpc('start', {
          options: {
            root: path,
            referenceAuthor: author,
            membershipRole: author,
            ...(author === 'agent' ? { referenceAssignment: 'author' } : {}),
          },
        });
        const receipt = await client(restored).getSyntheticReferenceDraftReceiptV3(
          c,
          cat,
          actorId,
          options(restored),
        );
        assert.equal(receipt.selection.catalogueVersion, '2');
        assert.deepEqual(receipt.content, c.content);
        assert.equal(receipt.actorId, actorId);
        const recovered = await active.rpc('inspect');
        assert.equal(recovered.receiptDigest, committed.receiptDigest);
        assert.equal(recovered.writes, 0);
        assert.equal(recovered.count, 1);
        // Deliberate replay is a separate action from the GET-only recovery above.
        await client(restored).saveSyntheticReferenceDraftV3(c, cat, actorId, options(restored));
        const replayed = await active.rpc('inspect');
        assert.equal(replayed.count, 1);
        assert.equal(replayed.writes, 1);
        assert.equal(replayed.receiptDigest, committed.receiptDigest);
      } finally {
        await active.close();
        await cleanup(path);
      }
    },
  );
test(
  'owned draft resume refuses missing, ordinary, cross-profile, reseeded and partial ledgers without repair',
  { timeout: 180000 },
  async () => {
    const path = await root();
    let fixture;
    const profile = { reference: 'draft', referenceAuthor: 'admin' };
    try {
      await assert.rejects(() => startRecoveryLedgerFixture({ root: path, ...profile }));
      assert.deepEqual(await readdir(path), ['owner.txt']);
      fixture = await startRecoveryLedgerFixture({ root: path, initialize: true });
      const ordinary = await fixture.inspect();
      await fixture.close();
      fixture = null;
      await assert.rejects(
        () => startRecoveryLedgerFixture({ root: path, ...profile }),
        /Owned draft ledger unavailable/,
      );
      fixture = await startRecoveryLedgerFixture({ root: path });
      assert.deepEqual(await fixture.inspect(), ordinary);
    } finally {
      await fixture?.close();
      await cleanup(path);
    }
    const owned = await root();
    try {
      fixture = await startRecoveryLedgerFixture({ root: owned, initialize: true, ...profile });
      const pristine = await fixture.inspect();
      await fixture.close();
      fixture = null;
      await assert.rejects(
        () => startRecoveryLedgerFixture({ root: owned, initialize: true, ...profile }),
        /cannot be initialized/,
      );
      for (const fields of [
        {},
        { reference: 'creation', referenceAuthor: 'admin' },
        { reference: 'successor', referenceAuthor: 'admin' },
        { allocation: 'creation' },
      ])
        await assert.rejects(
          () => startRecoveryLedgerFixture({ root: owned, ...fields }),
          /Owned draft profile cannot be adopted/,
        );
      fixture = await startRecoveryLedgerFixture({ root: owned, ...profile });
      assert.deepEqual(await fixture.inspect(), pristine);
      await fixture.close();
      fixture = null;
      const db = new PGlite(join(owned, 'pgdata'));
      try {
        await db.exec('DROP FUNCTION app_api.read_synthetic_reference_draft(uuid,uuid)');
      } finally {
        await db.close();
      }
      await assert.rejects(
        () => startRecoveryLedgerFixture({ root: owned, ...profile }),
        /Owned draft ledger unavailable/,
      );
      const check = new PGlite(join(owned, 'pgdata'));
      try {
        assert.equal(
          (
            await check.query(
              "SELECT to_regprocedure('app_api.read_synthetic_reference_draft(uuid,uuid)') AS receipt",
            )
          ).rows[0].receipt,
          null,
        );
        assert.equal(
          (await check.query('SELECT count(*)::int AS count FROM app_private.listings')).rows[0]
            .count,
          1,
        );
      } finally {
        await check.close();
      }
    } finally {
      await fixture?.close();
      await cleanup(owned);
    }
  },
);
