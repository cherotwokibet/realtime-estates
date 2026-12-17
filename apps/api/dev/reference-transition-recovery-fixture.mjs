/** Distinct disposable moderation history. SQL-only photo provenance; no image-byte claim. */
import { createHash } from 'node:crypto';
import { applyReferenceCandidate } from '../../../database/test-helpers/reference-activation-candidate.mjs';
import { asActor } from '../../../database/tests/public-media-fixtures.mjs';
import { seedGuardedListingDraft } from '../../../database/test-helpers/guarded-listing-fixture.mjs';
import { seedSyntheticSealedMedia } from '../../../database/test-helpers/synthetic-sealed-media.mjs';
import { command, id } from '../../../packages/api-client/tests/fixtures/reference-creation.mjs';
import { referenceRecoveryCatalogue } from './reference-recovery-fixture.mjs';

export async function initializeReferenceTransitionRecoveryFixture(db) {
  await applyReferenceCandidate(db);
  await db.exec(
    "CREATE TABLE app_private.owned_reference_transition_rehearsal(policy text PRIMARY KEY CHECK(policy='owned-reference-transition-ledger-v1')); REVOKE ALL ON app_private.owned_reference_transition_rehearsal FROM PUBLIC,api_runtime; INSERT INTO app_private.owned_reference_transition_rehearsal VALUES('owned-reference-transition-ledger-v1');",
  );
  for (const [prior, version] of [
    [0, '1'],
    [1, '2'],
  ])
    await db.query('SELECT app_private.install_synthetic_reference_catalogue($1,$2::jsonb)', [
      prior,
      JSON.stringify(referenceRecoveryCatalogue(version)),
    ]);
  const base = command(100, 548000, referenceRecoveryCatalogue('2'));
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
  for (let position = 0; position < 4; position++)
    await seedSyntheticSealedMedia(db, {
      tenantId: id(1),
      listingId: c.listingId,
      revision: 1,
      position,
      mediaId: id(548100 + position),
    });
  const version = (
    await db.query(
      'SELECT version FROM app_private.listing_revisions WHERE tenant_id=$1 AND listing_id=$2 AND revision_no=1',
      [id(1), c.listingId],
    )
  ).rows[0].version;
  const saved = await asActor(db, id(1), id(11), () =>
    db.query(
      'SELECT app_api.save_synthetic_reference_draft($1,1,$2,$3,$4::jsonb,$5::jsonb) AS receipt',
      [c.listingId, version, id(548000), JSON.stringify(c.content), JSON.stringify(c.selection)],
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
      [c.listingId, id(548001), 'submit', JSON.stringify(review), null],
    );
  });
}

export async function inspectReferenceTransitionRecoveryFixture(db) {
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
    baselineOperationId: id(548001),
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
export async function verifyReferenceTransitionRecoveryFixture(db) {
  const available = (
    await db.query(
      "SELECT to_regclass('app_private.owned_reference_transition_rehearsal') IS NOT NULL AS marker, to_regprocedure('app_api.execute_synthetic_reference_transition(uuid,integer,uuid,text,jsonb,text)') IS NOT NULL AS command, to_regprocedure('app_api.read_synthetic_reference_transition(uuid,uuid)') IS NOT NULL AS receipt, to_regclass('app_private.owned_reference_draft_rehearsal') IS NULL AS not_draft, to_regclass('app_private.owned_reference_creation_rehearsal') IS NULL AS not_creation",
    )
  ).rows[0];
  if (!available || !Object.values(available).every((x) => x === true))
    throw Error('Owned transition ledger unavailable.');
  const markers = (
    await db.query('SELECT policy FROM app_private.owned_reference_transition_rehearsal')
  ).rows;
  const state = await inspectReferenceTransitionRecoveryFixture(db);
  if (
    markers.length !== 1 ||
    markers[0].policy !== 'owned-reference-transition-ledger-v1' ||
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
    !state.operationIds.includes(id(548001))
  )
    throw Error('Owned transition history unavailable.');
  if (
    state.currentCatalogueVersion !== (state.count === 1 ? '2' : '3') ||
    state.catalogueVersions.join(',') !== (state.count === 1 ? '1,2' : '1,2,3') ||
    (state.count === 1
      ? state.revisions[0].state !== 'pending'
      : !['approved', 'rejected', 'draft'].includes(state.revisions[0].state))
  )
    throw Error('Owned transition outcome unavailable.');
  for (const version of state.catalogueVersions) {
    const found = (
      await db.query(
        'SELECT payload=$2::jsonb AS valid FROM app_private.synthetic_reference_catalogues WHERE version=$1::bigint',
        [version, JSON.stringify(referenceRecoveryCatalogue(version))],
      )
    ).rows;
    if (found.length !== 1 || found[0].valid !== true)
      throw Error('Owned transition catalogue unavailable.');
  }
  const valid = (
    await db.query(
      "SELECT count(*)::int AS count FROM app_private.synthetic_reference_transitions t WHERE t.tenant_id=$1 AND t.listing_id=$2 AND t.revision_no=1 AND t.review->'attributes'->>'catalogueVersion'='2' AND t.receipt->>'operationId'=t.operation_id::text",
      [id(1), id(100)],
    )
  ).rows[0].count;
  if (valid !== state.count) throw Error('Owned transition receipts unavailable.');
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
    throw Error('Owned transition current receipt unavailable.');
  return state;
}
