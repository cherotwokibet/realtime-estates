/** Explicit owned disposable reference history; never a deployment migration runner. */
import { randomUUID, createHash } from 'node:crypto';
import { applyReferenceCandidate } from '../../../database/test-helpers/reference-activation-candidate.mjs';
import { asActor } from '../../../database/tests/public-media-fixtures.mjs';
import { seedGuardedListingDraft } from '../../../database/test-helpers/guarded-listing-fixture.mjs';
import { seedSyntheticSealedMedia } from '../../../database/test-helpers/synthetic-sealed-media.mjs';
import {
  catalogue,
  command,
  id,
} from '../../../packages/api-client/tests/fixtures/reference-creation.mjs';

export function referenceRecoveryCatalogue(version) {
  if (!['1', '2', '3'].includes(version)) throw Error('Unsupported owned catalogue.');
  const original = catalogue();
  return version === '1'
    ? original
    : {
        ...original,
        version,
        locations: original.locations.map((x) => ({
          ...x,
          label: version === '2' ? 'Synthetic current county' : 'Synthetic later county',
        })),
      };
}
export async function advanceReferenceRecoveryCatalogue(db) {
  await db.query('SELECT app_private.install_synthetic_reference_catalogue(2,$1::jsonb)', [
    JSON.stringify(referenceRecoveryCatalogue('3')),
  ]);
}

/** Creation starts with no listing/predecessor; only immutable catalogues are seeded. */
export async function initializeReferenceCreationRecoveryFixture(db) {
  await applyReferenceCandidate(db);
  await db.exec(
    "CREATE TABLE app_private.owned_reference_creation_rehearsal(policy text PRIMARY KEY CHECK(policy='owned-reference-creation-ledger-v1')); REVOKE ALL ON app_private.owned_reference_creation_rehearsal FROM PUBLIC,api_runtime; INSERT INTO app_private.owned_reference_creation_rehearsal VALUES('owned-reference-creation-ledger-v1');",
  );
  for (const [prior, version] of [
    [0, '1'],
    [1, '2'],
  ])
    await db.query('SELECT app_private.install_synthetic_reference_catalogue($1,$2::jsonb)', [
      prior,
      JSON.stringify(referenceRecoveryCatalogue(version)),
    ]);
}

/** Inspect the creation ledger, never infer creation from successor receipts. */
export async function inspectReferenceCreationRecoveryFixture(db) {
  const rows = async (sql) => (await db.query(sql)).rows;
  const requests = await rows(
    'SELECT * FROM app_private.listing_creation_requests ORDER BY operation_id',
  );
  const results = await rows(
    'SELECT * FROM app_private.listing_creation_results ORDER BY operation_id',
  );
  const references = await rows(
    'SELECT * FROM app_private.synthetic_reference_creation_receipts ORDER BY operation_id',
  );
  const drafts = await rows(
    'SELECT * FROM app_private.synthetic_reference_draft_receipts ORDER BY operation_id',
  );
  const revisions = await rows(
    'SELECT tenant_id,listing_id,revision_no,version::text,state,synthetic_reference_attributes,synthetic_reference_operation FROM app_private.listing_revisions ORDER BY listing_id,revision_no',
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
  return {
    count: references.length,
    requestCount: requests.length,
    resultCount: results.length,
    draftCount: drafts.length,
    revisionCount: revisions.length,
    listingCount: listings.length,
    catalogueVersions: catalogues.map((c) => c.version),
    currentCatalogueVersion: current,
    listings,
    receiptDigest: createHash('sha256')
      .update(
        JSON.stringify({
          requests,
          results,
          references,
          drafts,
          revisions,
          catalogues,
          current,
          // Current assignment/version legitimately change through guarded reassignment.
          // Hash immutable creation originals, revisions, catalogue history and public pointers.
          listings: listings.map(({ version, assigned_agent_id, ...pointer }) => pointer),
        }),
      )
      .digest('hex'),
  };
}

/** Resume is verification only: no reinstall, reseed, adoption or receipt repair. */
export async function verifyReferenceCreationRecoveryFixture(db) {
  const row = (
    await db.query(
      "SELECT to_regclass('app_private.owned_reference_creation_rehearsal') IS NOT NULL AS marker, to_regclass('app_private.synthetic_reference_creation_receipts') IS NOT NULL AS creation, to_regclass('app_private.synthetic_reference_draft_receipts') IS NOT NULL AS draft, to_regprocedure('app_api.create_synthetic_reference_listing(uuid,uuid,text,jsonb,jsonb)') IS NOT NULL AS command, to_regprocedure('app_api.read_synthetic_reference_creation(uuid,uuid)') IS NOT NULL AS receipt, to_regprocedure('app_api.check_synthetic_reference_creation_recovery(uuid,uuid)') IS NOT NULL AS access",
    )
  ).rows[0];
  if (!row || !Object.values(row).every((x) => x === true))
    throw Error('Owned creation ledger unavailable.');
  const marker = (
    await db.query('SELECT policy FROM app_private.owned_reference_creation_rehearsal')
  ).rows;
  const other = (
    await db.query(
      'SELECT (SELECT count(*) FROM app_private.listing_successor_requests)+(SELECT count(*) FROM app_private.synthetic_reference_successor_receipts)+(SELECT count(*) FROM app_private.synthetic_reference_transitions) AS count',
    )
  ).rows[0];
  if (
    marker.length !== 1 ||
    marker[0].policy !== 'owned-reference-creation-ledger-v1' ||
    String(other.count) !== '0'
  )
    throw Error('Owned creation profile unavailable.');
  const state = await inspectReferenceCreationRecoveryFixture(db);
  const committed = state.count === 1;
  if (
    state.count > 1 ||
    [
      state.requestCount,
      state.resultCount,
      state.draftCount,
      state.revisionCount,
      state.listingCount,
    ].some((n) => n !== state.count) ||
    JSON.stringify(state.catalogueVersions) !==
      JSON.stringify(committed ? ['1', '2', '3'] : ['1', '2']) ||
    state.currentCatalogueVersion !== (committed ? '3' : '2')
  )
    throw Error('Owned creation history unavailable.');
  for (const version of state.catalogueVersions) {
    const match = (
      await db.query(
        'SELECT payload=$2::jsonb AS valid FROM app_private.synthetic_reference_catalogues WHERE version=$1::bigint',
        [version, JSON.stringify(referenceRecoveryCatalogue(version))],
      )
    ).rows;
    if (match.length !== 1 || match[0].valid !== true)
      throw Error('Owned creation catalogue unavailable.');
  }
  // The fixture is intentionally one bounded creation on target100, not an arbitrary database.
  if (committed && state.listings[0]?.id !== id(100))
    throw Error('Owned creation target unavailable.');
  return state;
}
/** Draft rehearsal owns one ordinary editable target; no synthetic creation/successor receipt. */
export async function initializeReferenceDraftRecoveryFixture(db) {
  await applyReferenceCandidate(db);
  await db.exec(
    "CREATE TABLE app_private.owned_reference_draft_rehearsal(policy text PRIMARY KEY CHECK(policy='owned-reference-draft-ledger-v1')); REVOKE ALL ON app_private.owned_reference_draft_rehearsal FROM PUBLIC,api_runtime; INSERT INTO app_private.owned_reference_draft_rehearsal VALUES('owned-reference-draft-ledger-v1');",
  );
  const c = command(100);
  await asActor(db, id(1), id(11), () =>
    seedGuardedListingDraft(db, {
      listingId: c.listingId,
      slug: c.slug,
      content: c.content,
      actorId: id(11),
    }),
  );
  for (const [prior, version] of [
    [0, '1'],
    [1, '2'],
  ])
    await db.query('SELECT app_private.install_synthetic_reference_catalogue($1,$2::jsonb)', [
      prior,
      JSON.stringify(referenceRecoveryCatalogue(version)),
    ]);
}

export async function inspectReferenceDraftRecoveryFixture(db) {
  const rows = async (sql) => (await db.query(sql)).rows;
  const drafts = await rows(
    'SELECT * FROM app_private.synthetic_reference_draft_receipts ORDER BY operation_id',
  );
  const revisions = await rows(
    'SELECT * FROM app_private.listing_revisions ORDER BY listing_id,revision_no',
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
      'SELECT (SELECT count(*) FROM app_private.listing_successor_requests)+(SELECT count(*) FROM app_private.synthetic_reference_successor_receipts)+(SELECT count(*) FROM app_private.synthetic_reference_creation_receipts)+(SELECT count(*) FROM app_private.synthetic_reference_transitions) AS count',
    )
  )[0].count;
  return {
    count: drafts.length,
    requestCount: requests.length,
    resultCount: results.length,
    revisionCount: revisions.length,
    listingCount: listings.length,
    otherCount: Number(other),
    catalogueVersions: catalogues.map((c) => c.version),
    currentCatalogueVersion: current,
    listings,
    receiptDigest: createHash('sha256')
      .update(
        JSON.stringify({
          drafts,
          revisions,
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

/** Resume never installs missing functions, repairs data or adopts another profile. */
export async function verifyReferenceDraftRecoveryFixture(db) {
  const available = (
    await db.query(
      "SELECT to_regclass('app_private.owned_reference_draft_rehearsal') IS NOT NULL AS marker, to_regclass('app_private.synthetic_reference_draft_receipts') IS NOT NULL AS draft, to_regprocedure('app_api.save_synthetic_reference_draft(uuid,integer,bigint,uuid,jsonb,jsonb)') IS NOT NULL AS command, to_regprocedure('app_api.read_synthetic_reference_draft(uuid,uuid)') IS NOT NULL AS receipt, to_regprocedure('app_api.read_synthetic_reference_draft_context(uuid,uuid)') IS NOT NULL AS context",
    )
  ).rows[0];
  if (!available || !Object.values(available).every((x) => x === true))
    throw Error('Owned draft ledger unavailable.');
  const markers = (await db.query('SELECT policy FROM app_private.owned_reference_draft_rehearsal'))
    .rows;
  const state = await inspectReferenceDraftRecoveryFixture(db);
  if (
    markers.length !== 1 ||
    markers[0].policy !== 'owned-reference-draft-ledger-v1' ||
    state.otherCount !== 0
  )
    throw Error('Owned draft profile unavailable.');
  if (
    state.count > 1 ||
    state.requestCount !== 1 ||
    state.resultCount !== 1 ||
    state.revisionCount !== 1 ||
    state.listingCount !== 1 ||
    state.listings[0]?.id !== id(100) ||
    state.listings[0]?.published_revision_no !== null ||
    JSON.stringify(state.catalogueVersions) !==
      JSON.stringify(state.count === 1 ? ['1', '2', '3'] : ['1', '2']) ||
    state.currentCatalogueVersion !== (state.count === 1 ? '3' : '2')
  )
    throw Error('Owned draft history unavailable.');
  const revision = (
    await db.query(
      'SELECT revision_no,state,synthetic_reference_operation,synthetic_reference_attributes FROM app_private.listing_revisions',
    )
  ).rows[0];
  if (
    revision.revision_no !== 1 ||
    revision.state !== 'draft' ||
    (state.count === 0
      ? revision.synthetic_reference_operation !== null ||
        revision.synthetic_reference_attributes !== null
      : revision.synthetic_reference_operation === null ||
        revision.synthetic_reference_attributes === null)
  )
    throw Error('Owned draft revision unavailable.');
  for (const version of state.catalogueVersions) {
    const match = (
      await db.query(
        'SELECT payload=$2::jsonb AS valid FROM app_private.synthetic_reference_catalogues WHERE version=$1::bigint',
        [version, JSON.stringify(referenceRecoveryCatalogue(version))],
      )
    ).rows;
    if (match.length !== 1 || match[0].valid !== true)
      throw Error('Owned draft catalogue unavailable.');
  }
  if (state.count === 1) {
    const match = (
      await db.query(
        "SELECT d.listing_id=$1 AND d.revision_no=1 AND d.selection->>'catalogueVersion'='2' AND d.operation_id=r.synthetic_reference_operation AND d.receipt->>'revisionVersion'=r.version::text AND d.receipt->'attributes'=r.synthetic_reference_attributes AS valid FROM app_private.synthetic_reference_draft_receipts d JOIN app_private.listing_revisions r ON (r.tenant_id,r.listing_id,r.revision_no)=(d.tenant_id,d.listing_id,d.revision_no)",
        [id(100)],
      )
    ).rows;
    if (match.length !== 1 || match[0].valid !== true)
      throw Error('Owned draft receipt unavailable.');
  }
  return state;
}
export async function initializeReferenceRecoveryFixture(db) {
  await applyReferenceCandidate(db);
  const historical = catalogue();
  await db.query('SELECT app_private.install_synthetic_reference_catalogue(0,$1::jsonb)', [
    JSON.stringify(historical),
  ]);
  for (const n of [100, 101]) {
    const c = command(n);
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
        mediaId: id(n * 100 + position),
      });
    const version = (
      await db.query(
        'SELECT version FROM app_private.listing_revisions WHERE tenant_id=$1 AND listing_id=$2 AND revision_no=1',
        [id(1), c.listingId],
      )
    ).rows[0]?.version;
    if (!version) throw Error('Owned reference predecessor missing.');
    const saved = await asActor(db, id(1), id(11), () =>
      db.query(
        'SELECT app_api.save_synthetic_reference_draft($1,1,$2,$3,$4::jsonb,$5::jsonb) AS receipt',
        [
          c.listingId,
          version,
          randomUUID(),
          JSON.stringify(c.content),
          JSON.stringify(c.selection),
        ],
      ),
    );
    let revisionVersion = saved.rows[0].receipt.revisionVersion;
    for (const [actor, action, reason] of [
      [11, 'submit', null],
      [10, 'reject', 'Synthetic reference restart changes required'],
    ]) {
      const result = await asActor(db, id(1), id(actor), async () => {
        const review = (
          await db.query('SELECT app_api.read_synthetic_reference_revision($1,1,$2) AS review', [
            c.listingId,
            revisionVersion,
          ])
        ).rows[0].review;
        return db.query(
          'SELECT app_api.execute_synthetic_reference_transition($1,1,$2,$3,$4::jsonb,$5) AS receipt',
          [c.listingId, randomUUID(), action, JSON.stringify(review), reason],
        );
      });
      revisionVersion = result.rows[0].receipt.revisionVersion;
    }
  }
  const current = referenceRecoveryCatalogue('2');
  await db.query('SELECT app_private.install_synthetic_reference_catalogue(1,$1::jsonb)', [
    JSON.stringify(current),
  ]);
}

/** Resume only verifies; missing/partially installed candidate state is never repaired. */
export async function verifyReferenceRecoveryFixture(db) {
  const row = (
    await db.query(
      "SELECT to_regclass('app_private.synthetic_reference_successor_receipts') IS NOT NULL AS successor, to_regclass('app_private.synthetic_reference_draft_receipts') IS NOT NULL AS draft, to_regclass('app_private.synthetic_reference_transitions') IS NOT NULL AS transitions, to_regprocedure('app_api.start_synthetic_reference_successor(uuid,uuid,bigint,integer,bigint,text,jsonb,jsonb)') IS NOT NULL AS command, to_regprocedure('app_private.install_synthetic_reference_catalogue(bigint,jsonb)') IS NOT NULL AS installer, to_regprocedure('app_api.create_synthetic_reference_listing(uuid,uuid,text,jsonb,jsonb)') IS NOT NULL AS creation, to_regclass('app_api.public_listings_reference_v3') IS NOT NULL AS projection, EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='app_private' AND table_name='listing_revisions' AND column_name='synthetic_reference_attributes') AS attributes",
    )
  ).rows[0];
  if (!row || !Object.values(row).every((x) => x === true))
    throw Error('Owned reference ledger unavailable.');
  const catalogues = (
    await db.query(
      'SELECT version::text,payload FROM app_private.synthetic_reference_catalogues ORDER BY version',
    )
  ).rows;
  const current = (
    await db.query('SELECT version::text FROM app_private.synthetic_reference_catalogue_current')
  ).rows;
  const committed =
    (
      await db.query(
        'SELECT count(*)::int AS count FROM app_private.synthetic_reference_successor_receipts',
      )
    ).rows[0].count > 0;
  if (
    catalogues.length !== (committed ? 3 : 2) ||
    catalogues[0].version !== '1' ||
    catalogues[1].version !== '2' ||
    current.length !== 1 ||
    current[0].version !== (committed ? '3' : '2') ||
    (committed && catalogues[2].version !== '3')
  )
    throw Error('Owned reference catalogue history unavailable.');
  return { historical: catalogues[0].payload, current: catalogues.at(-1).payload };
}

export async function inspectReferenceRecoveryFixture(db) {
  const catalogues = (
    await db.query(
      'SELECT version::text,payload FROM app_private.synthetic_reference_catalogues ORDER BY version',
    )
  ).rows;
  const current = (
    await db.query('SELECT version::text FROM app_private.synthetic_reference_catalogue_current')
  ).rows[0].version;
  const requests = (
    await db.query('SELECT * FROM app_private.listing_successor_requests ORDER BY operation_id')
  ).rows;
  const results = (
    await db.query('SELECT * FROM app_private.listing_successor_results ORDER BY operation_id')
  ).rows;
  const references = (
    await db.query(
      'SELECT * FROM app_private.synthetic_reference_successor_receipts ORDER BY operation_id',
    )
  ).rows;
  const drafts = (
    await db.query(
      'SELECT * FROM app_private.synthetic_reference_draft_receipts ORDER BY operation_id',
    )
  ).rows;
  const revisions = (
    await db.query(
      'SELECT tenant_id,listing_id,revision_no,version::text,state,synthetic_reference_attributes,synthetic_reference_operation FROM app_private.listing_revisions ORDER BY listing_id,revision_no',
    )
  ).rows;
  const listings = (
    await db.query(
      'SELECT id,version::text,published_revision_no,publication_status FROM app_private.listings ORDER BY id',
    )
  ).rows;
  return {
    count: references.length,
    requestCount: requests.length,
    resultCount: results.length,
    draftCount: drafts.length,
    revisionCount: revisions.length,
    catalogueVersions: catalogues.map((c) => c.version),
    currentCatalogueVersion: current,
    predecessors: revisions.map((r) => ({
      listingId: r.listing_id,
      revision: r.revision_no,
      version: r.version,
      state: r.state,
      listingVersion: listings.find((l) => l.id === r.listing_id)?.version,
    })),
    receiptDigest: createHash('sha256')
      .update(
        JSON.stringify({
          requests,
          results,
          references,
          drafts,
          revisions,
          catalogues,
          current,
          // Guarded reassignment legitimately advances listing.version; current versions are
          // reported above while immutable receipts/revisions and publication facts stay hashed.
          listings: listings.map(({ version, ...pointer }) => pointer),
        }),
      )
      .digest('hex'),
  };
}
