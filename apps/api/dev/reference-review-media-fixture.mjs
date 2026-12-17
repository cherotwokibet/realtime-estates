/** Owned stored-byte reviewer history. Seeded SQL provenance; no upload/supervised-worker claim. */
import { createHash } from 'node:crypto';
import { applyReferenceCandidate } from '../../../database/test-helpers/reference-activation-candidate.mjs';
import { asActor } from '../../../database/tests/public-media-fixtures.mjs';
import { seedGuardedListingDraft } from '../../../database/test-helpers/guarded-listing-fixture.mjs';
import { seedReferenceReviewStoredBytes } from '../../../database/test-helpers/reference-review-stored-bytes.mjs';
import { convertSyntheticImage } from '@realtor/media';
import { syntheticPng } from '../../../packages/media/tests/fixtures.mjs';
import {
  createDurableSyntheticStore,
  reopenDurableSyntheticStore,
} from '@realtor/media/durable-store';
import { createSyntheticProcessingRequests } from '@realtor/media/processing-request';
import { writeFile, readFile, realpath, lstat } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { command, id } from '../../../packages/api-client/tests/fixtures/reference-creation.mjs';
import { referenceRecoveryCatalogue } from './reference-recovery-fixture.mjs';

export async function initializeReferenceReviewMediaFixture(db, root) {
  await applyReferenceCandidate(db);
  await db.exec(
    "CREATE TABLE app_private.owned_reference_review_media_rehearsal(policy text PRIMARY KEY CHECK(policy='owned-reference-review-media-ledger-v1'), output_store uuid, request_store uuid); REVOKE ALL ON app_private.owned_reference_review_media_rehearsal FROM PUBLIC,api_runtime; INSERT INTO app_private.owned_reference_review_media_rehearsal VALUES('owned-reference-review-media-ledger-v1',NULL,NULL);",
  );
  for (const [prior, version] of [
    [0, '1'],
    [1, '2'],
  ])
    await db.query('SELECT app_private.install_synthetic_reference_catalogue($1,$2::jsonb)', [
      prior,
      JSON.stringify(referenceRecoveryCatalogue(version)),
    ]);
  const base = command(100, 550000, referenceRecoveryCatalogue('2'));
  const c = {
    ...base,
    content: {
      ...base.content,
      locality: 'Synthetic current county',
      location: { county: 'Synthetic current county', town: null, area: null },
    },
  };
  await asActor(db, id(1), id(11), () =>
    seedGuardedListingDraft(db, {
      listingId: c.listingId,
      slug: c.slug,
      content: c.content,
      actorId: id(11),
    }),
  );
  const output = await createDurableSyntheticStore(root),
    requestStore = await createDurableSyntheticStore(root),
    requests = await createSyntheticProcessingRequests({ store: requestStore });
  try {
    for (let position = 0; position < 4; position++) {
      // Trusted independently generated fixture input only. No untrusted upload/admission bypass.
      const prepared = await convertSyntheticImage(
        syntheticPng(64, 48, (x, y) => [
          (x * 3 + position * 47) % 256,
          (y * 5 + position * 31) % 256,
          80 + position * 30,
          255,
        ]),
      );
      const mediaId = id(550100 + position);
      await seedReferenceReviewStoredBytes(db, {
        tenantId: id(1),
        listingId: c.listingId,
        revision: 1,
        position,
        mediaId,
        prepared,
      });
      const facts = (
        await asActor(db, id(1), id(11), () =>
          db.query('SELECT app_api.read_private_media_preview($1,1,$2,2) AS receipt', [
            c.listingId,
            mediaId,
          ]),
        )
      ).rows[0].receipt;
      const reservation = await requests.reserve({
        jobId: facts.context.jobId,
        claimId: facts.lease.claimId,
        generationId: facts.capture.generationId,
        workerId: randomUUID(),
        journalId: randomUUID(),
        reservationId: randomUUID(),
        inputStoreId: output.storeId,
        context: facts.context,
        input: facts.lease.input,
      });
      requests.consume(reservation.ticket);
      const stored = await output.install(
        {
          jobId: facts.context.jobId,
          objectId: facts.context.outputId,
          generationId: facts.lease.leaseNonce,
          kind: 'output',
        },
        prepared.data,
      );
      await requests.recordSeal(reservation.ticket, {
        lease: facts.lease,
        outputStoreId: output.storeId,
        output: {
          objectId: stored.objectId,
          generationId: stored.generationId,
          bytes: stored.bytes,
          sha256: stored.sha256,
        },
        seal: {
          attempt: facts.lease.attempt,
          leaseNonce: facts.lease.leaseNonce,
          manifest: prepared.manifest,
        },
      });
    }
    await db.query(
      'UPDATE app_private.owned_reference_review_media_rehearsal SET output_store=$1,request_store=$2',
      [output.storeId, requestStore.storeId],
    );
    await writeFile(
      join(root, 'owned-review-media.json'),
      JSON.stringify({
        policy: 'owned-reference-review-media-files-v1',
        output: { id: output.storeId, root: basename(output.rootDirectory) },
        requests: { id: requestStore.storeId, root: basename(requestStore.rootDirectory) },
      }) + '\n',
      { flag: 'wx' },
    );
  } finally {
    await requests.close();
    await requestStore.close();
    await output.close();
  }
  const version = (
    await db.query(
      'SELECT version FROM app_private.listing_revisions WHERE tenant_id=$1 AND listing_id=$2 AND revision_no=1',
      [id(1), c.listingId],
    )
  ).rows[0].version;
  const saved = await asActor(db, id(1), id(11), () =>
    db.query(
      'SELECT app_api.save_synthetic_reference_draft($1,1,$2,$3,$4::jsonb,$5::jsonb) AS receipt',
      [c.listingId, version, id(550000), JSON.stringify(c.content), JSON.stringify(c.selection)],
    ),
  );
  await asActor(db, id(1), id(11), async () => {
    const listing = (
      await db.query('SELECT version FROM app_private.listings WHERE tenant_id=$1 AND id=$2', [
        id(1),
        c.listingId,
      ])
    ).rows[0];
    await db.query("SELECT app_api.confirm_availability($1,$2,'available')", [
      c.listingId,
      listing.version,
    ]);
    const review = (
      await db.query('SELECT app_api.read_synthetic_reference_revision($1,1,$2) AS review', [
        c.listingId,
        saved.rows[0].receipt.revisionVersion,
      ])
    ).rows[0].review;
    await db.query(
      'SELECT app_api.execute_synthetic_reference_transition($1,1,$2,$3,$4::jsonb,$5)',
      [c.listingId, id(550001), 'submit', JSON.stringify(review), null],
    );
  });
}

export async function inspectReferenceReviewMediaFixture(db) {
  const rows = async (sql) => (await db.query(sql)).rows;
  const transitions = await rows(
    'SELECT * FROM app_private.synthetic_reference_transitions ORDER BY operation_id',
  );
  const drafts = await rows(
    'SELECT * FROM app_private.synthetic_reference_draft_receipts ORDER BY operation_id',
  );
  const revisions = await rows(
    'SELECT * FROM app_private.listing_revisions ORDER BY listing_id,revision_no',
  );
  const media = await rows('SELECT * FROM app_private.revision_media ORDER BY id');
  const approved = await rows(
    'SELECT * FROM app_private.synthetic_reference_approved ORDER BY listing_id,revision_no',
  );
  const requests = await rows(
    'SELECT * FROM app_private.listing_creation_requests ORDER BY operation_id',
  );
  const results = await rows(
    'SELECT * FROM app_private.listing_creation_results ORDER BY operation_id',
  );
  const listings = await rows(
    'SELECT id,version::text,assigned_agent_id,published_revision_no,publication_status FROM app_private.listings ORDER BY id',
  );
  const catalogues = await rows(
    'SELECT version::text,payload FROM app_private.synthetic_reference_catalogues ORDER BY version',
  );
  const current = (
    await rows('SELECT version::text FROM app_private.synthetic_reference_catalogue_current')
  )[0]?.version;
  const other = (
    await rows(
      'SELECT (SELECT count(*) FROM app_private.listing_successor_requests)+(SELECT count(*) FROM app_private.synthetic_reference_successor_receipts)+(SELECT count(*) FROM app_private.synthetic_reference_creation_receipts) AS count',
    )
  )[0].count;
  return {
    count: transitions.length,
    baselineOperationId: id(550001),
    operationIds: transitions.map((x) => x.operation_id),
    draftCount: drafts.length,
    requestCount: requests.length,
    resultCount: results.length,
    revisionCount: revisions.length,
    listingCount: listings.length,
    mediaCount: media.length,
    approvedCount: approved.length,
    otherCount: Number(other),
    catalogueVersions: catalogues.map((x) => x.version),
    currentCatalogueVersion: current,
    listings,
    photos: media.map((m) => ({
      id: m.id,
      sha256: m.sha256,
      width: m.width,
      height: m.height,
      bytes: Number(m.bytes),
      position: m.position,
    })),
    revisions: revisions.map((x) => ({
      listingId: x.listing_id,
      revision: x.revision_no,
      version: String(x.version),
      state: x.state,
    })),
    receiptDigest: createHash('sha256')
      .update(
        JSON.stringify({
          transitions,
          drafts,
          revisions,
          media,
          approved,
          requests,
          results,
          catalogues,
          current,
          listings: listings.map(({ version, assigned_agent_id, ...pointer }) => pointer),
        }),
      )
      .digest('hex'),
  };
}

/** Resume verifies only; a missing marker or altered history is never installed or repaired. */
export async function verifyReferenceReviewMediaFixture(db) {
  const available = (
    await db.query(
      "SELECT to_regclass('app_private.owned_reference_review_media_rehearsal') IS NOT NULL AS marker, to_regprocedure('app_api.execute_synthetic_reference_transition(uuid,integer,uuid,text,jsonb,text)') IS NOT NULL AS command, to_regprocedure('app_api.read_synthetic_reference_transition(uuid,uuid)') IS NOT NULL AS receipt, to_regclass('app_private.owned_reference_draft_rehearsal') IS NULL AS not_draft, to_regclass('app_private.owned_reference_creation_rehearsal') IS NULL AS not_creation",
    )
  ).rows[0];
  if (!available || !Object.values(available).every((x) => x === true))
    throw Error('Owned stored reviewer ledger unavailable.');
  const markers = (
    await db.query('SELECT policy FROM app_private.owned_reference_review_media_rehearsal')
  ).rows;
  const state = await inspectReferenceReviewMediaFixture(db);
  if (
    markers.length !== 1 ||
    markers[0].policy !== 'owned-reference-review-media-ledger-v1' ||
    ![1, 2].includes(state.count) ||
    state.draftCount !== 1 ||
    state.otherCount !== 0 ||
    state.listingCount !== 1 ||
    state.revisionCount !== 1 ||
    state.requestCount !== 1 ||
    state.resultCount !== 1 ||
    state.mediaCount !== 4 ||
    state.listings[0].id !== id(100) ||
    state.listings[0].published_revision_no !==
      (state.revisions[0].state === 'approved' ? 1 : null) ||
    !state.operationIds.includes(id(550001))
  )
    throw Error('Owned stored reviewer history unavailable.');
  if (
    state.currentCatalogueVersion !== (state.count === 1 ? '2' : '3') ||
    state.catalogueVersions.join(',') !== (state.count === 1 ? '1,2' : '1,2,3') ||
    (state.count === 1
      ? state.revisions[0].state !== 'pending'
      : !['approved', 'rejected', 'draft'].includes(state.revisions[0].state))
  )
    throw Error('Owned stored reviewer outcome unavailable.');
  for (const version of state.catalogueVersions) {
    const found = (
      await db.query(
        'SELECT payload=$2::jsonb AS valid FROM app_private.synthetic_reference_catalogues WHERE version=$1::bigint',
        [version, JSON.stringify(referenceRecoveryCatalogue(version))],
      )
    ).rows;
    if (found.length !== 1 || found[0].valid !== true)
      throw Error('Owned stored reviewer catalogue unavailable.');
  }
  const valid = (
    await db.query(
      "SELECT count(*)::int AS count FROM app_private.synthetic_reference_transitions t WHERE t.tenant_id=$1 AND t.listing_id=$2 AND t.revision_no=1 AND t.review->'attributes'->>'catalogueVersion'='2' AND t.receipt->>'operationId'=t.operation_id::text",
      [id(1), id(100)],
    )
  ).rows[0].count;
  if (valid !== state.count) throw Error('Owned stored reviewer receipts unavailable.');
  const latest = (
    await db.query(
      "SELECT t.receipt->>'revisionVersion'=r.version::text AND t.receipt->>'state'=r.state AS valid FROM app_private.synthetic_reference_transitions t JOIN app_private.listing_revisions r USING(tenant_id,listing_id,revision_no) ORDER BY t.expected_version DESC LIMIT 1",
    )
  ).rows;
  if (
    latest.length !== 1 ||
    latest[0].valid !== true ||
    state.approvedCount !== (state.revisions[0].state === 'approved' ? 1 : 0)
  )
    throw Error('Owned stored reviewer current receipt unavailable.');
  return state;
}

/** Resume retained read facets only. Missing/moved/mismatched roots are never repaired. */
export async function openReferenceReviewMediaStores(db, root) {
  const marker = join(root, 'owned-review-media.json');
  const stat = await lstat(marker);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.nlink !== 1 ||
    stat.size > 2048 ||
    (await realpath(marker)) !== marker
  )
    throw Error('Owned review media files unavailable.');
  const files = JSON.parse(await readFile(marker, 'utf8'));
  const expected = (
    await db.query(
      'SELECT output_store,request_store FROM app_private.owned_reference_review_media_rehearsal',
    )
  ).rows;
  if (
    expected.length !== 1 ||
    files.policy !== 'owned-reference-review-media-files-v1' ||
    files.output?.id !== expected[0].output_store ||
    files.requests?.id !== expected[0].request_store
  )
    throw Error('Owned review media identity unavailable.');
  for (const item of [files.output, files.requests])
    if (
      !/^realtor-durable-synthetic-[a-zA-Z0-9]+$/.test(item.root) ||
      (await realpath(join(root, item.root))) !== join(root, item.root)
    )
      throw Error('Owned review media root unavailable.');
  const output = await reopenDurableSyntheticStore(join(root, files.output.root), files.output.id);
  let requestStore, requests;
  try {
    requestStore = await reopenDurableSyntheticStore(
      join(root, files.requests.root),
      files.requests.id,
    );
    requests = await createSyntheticProcessingRequests({ store: requestStore });
    return {
      output,
      requests,
      close: async () => {
        await requests.close();
        await requestStore.close();
        await output.close();
      },
    };
  } catch (error) {
    await requestStore?.close();
    await output.close();
    throw error;
  }
}
