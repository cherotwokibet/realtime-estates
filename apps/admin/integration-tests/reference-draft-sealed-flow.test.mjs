import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { RealtorApiClient } from '@realtor/api-client';
import { normalizeStaffDraftContentV2 } from '@realtor/domain';
import { startStaffPreview } from '../../api/dev/staff-preview.mjs';
import { privateRecoveryRequest } from '../dist/tests/lib/private-recovery-server.js';
import { createPrivateRecoveryClient } from '../dist/tests/lib/private-recovery-client.js';
import { createSealedRecoveryStore } from '../dist/tests/lib/private-recovery-store.js';
import {
  buildReferenceDraftCommand,
  referenceDraftSession,
} from '../dist/tests/lib/reference-draft-workspace.js';
import { buildReferenceDraftRecoveryOriginal as capture } from '../dist/tests/lib/reference-draft-sealed-original.js';
import { executeVerifiedReferenceDraft } from '../dist/tests/lib/reference-draft-sealed-execute.js';
import { migrateLegacyReferenceDraftOriginal as migrate } from '../dist/tests/lib/reference-draft-sealed-migration.js';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const memory = () => {
  const map = new Map();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
};
function original(listing, cat, operation) {
  const county = cat.locations.find((x) => x.kind === 'county'),
    locality = cat.locations.find((x) => x.kind === 'locality' && x.parentId === county.id),
    neighbourhood = cat.locations.find(
      (x) => x.kind === 'neighbourhood' && x.parentId === locality?.id,
    );
  return buildReferenceDraftCommand(
    {
      operationId: id(operation),
      listingId: listing.listingId,
      revision: listing.latest.revision,
      expectedVersion: listing.latest.version,
      content: normalizeStaffDraftContentV2({
        title: 'Synthetic sealed historical reference',
        description: 'Independent synthetic recovery fixture.',
        propertyType: 'apartment',
        purpose: 'rent',
        currency: 'KES',
        amountMinor: 2000001,
        rentPeriod: 'month',
        country: 'KE',
        location: { county: null, town: null, area: null },
        privateAddress: 'PRIVATE-REFERENCE-SEALED-ORIGINAL',
        pricing: { declaration: 'complete', charges: [] },
      }),
      selection: {
        catalogueVersion: cat.version,
        location: {
          countyId: county.id,
          localityId: locality?.id ?? null,
          neighbourhoodId: neighbourhood?.id ?? null,
        },
        amenityIds: cat.amenities
          .filter((x) => x.propertyTypes.includes('apartment'))
          .slice(0, 1)
          .map((x) => x.id),
      },
    },
    cat,
  );
}
for (const authorRole of ['admin', 'agent'])
  test(
    'signed sealed draft recovery (' +
      authorRole +
      '):  historical catalogue migration, lost applied reply, fresh store and exact GET release use real HTTP authority without extra writes',
    async (t) => {
      const p = await startStaffPreview({
        port: 0,
        actor: authorRole,
        referenceDraftMode: 'synthetic-reference-draft-v1',
        referenceModerationMode: 'synthetic-reference-transition-v1',
        referenceReplyFault: 'invalid-first-applied-v1',
      });
      t.after(() => p.close());
      const upstream = [],
        native = fetch,
        transport = async (url, init) => {
          upstream.push({ path: new URL(url).pathname, method: init?.method ?? 'GET' });
          return native(url, init);
        };
      const sdk = new RealtorApiClient({
          baseUrl: p.origin,
          privacyNoticeVersion: 'synthetic',
          allowLoopbackHttp: true,
          fetch: transport,
        }),
        options = { bearerToken: p.bearerToken };
      const session = await sdk.getSyntheticReferenceSessionV3(options),
        scope = { instanceId: id(542), tenantId: session.tenantId, actorId: session.actorId };
      const env = {
        NODE_ENV: 'development',
        STAFF_PREVIEW_MODE: 'synthetic',
        STAFF_PREVIEW_API_ORIGIN: p.origin,
        STAFF_PREVIEW_INSTANCE: scope.instanceId,
        STAFF_PREVIEW_TOKEN: p.bearerToken,
        STAFF_PREVIEW_REFERENCE: 'synthetic-reference-draft-v1',
        PRIVATE_RECOVERY_MODE: 'synthetic-sealed-original-v1',
        PRIVATE_RECOVERY_STORAGE_KEY: randomBytes(32).toString('hex'),
        PRIVATE_RECOVERY_REFERENCE_DRAFT_MODE: 'synthetic-reference-draft-original-v1',
      };
      const browserTransport = async (path, init) =>
        privateRecoveryRequest(
          new Request('http://127.0.0.1:49001' + path, {
            ...init,
            headers: { ...init.headers, host: '127.0.0.1:49001', origin: 'http://127.0.0.1:49001' },
          }),
          'reference-draft',
          path.split('/').at(-1),
          env,
          transport,
        );
      const targetId = id(542100);
      const seed = await sdk.getStaffListingV2(p.listingId, options);
      const seedCatalogue = await sdk.getSyntheticReferenceCatalogueV3('1', options);
      await sdk.createListingV2(
        {
          listingId: targetId,
          operationId: id(542101),
          slug: 'synthetic-encrypted-draft-' + authorRole,
          content: original(seed, seedCatalogue, 542102).content,
        },
        options,
      );
      const codec = () => createPrivateRecoveryClient(scope, 'reference-draft', browserTransport),
        before = await sdk.getStaffListingV2(targetId, options),
        historical = await sdk.getSyntheticReferenceCatalogueV3('1', options),
        current = await sdk.getSyntheticReferenceCatalogueV3('current', options);
      assert.equal(historical.version, '1');
      assert.equal(current.version, '2');
      const oldCommand = original(before, historical, 534001),
        oldStorage = memory(),
        legacy = referenceDraftSession(oldStorage, { ...scope, listingId: targetId });
      legacy.retain(oldCommand, historical);
      const start = upstream.length;
      await migrate({
        policy: 'owned-synthetic-reference-draft-migration-v1',
        storage: oldStorage,
        scope,
        listingId: targetId,
        catalogue: (version, signal) =>
          sdk.getSyntheticReferenceCatalogueV3(version, { ...options, signal }),
        codec: codec(),
        signal: new AbortController().signal,
      });
      const oldStore = createSealedRecoveryStore(oldStorage, scope, 'reference-draft', codec());
      assert.deepEqual(await oldStore.load(), capture(oldCommand, historical));
      assert.equal(legacy.load(), null);
      assert.ok(upstream.slice(start).some((x) => x.path === '/v3/staff/reference-catalogues/1'));
      assert.ok(upstream.slice(start).every((x) => x.method === 'GET'));
      oldStore.dispose();
      assert.deepEqual(await sdk.getStaffListingV2(targetId, options), before);
      const c = original(before, current, 534002),
        sealedOriginal = capture(c, current),
        storage = memory(),
        store = createSealedRecoveryStore(storage, scope, 'reference-draft', codec());
      await store.retain(sealedOriginal);
      const retained = [...storage.map.values()][0];
      await assert.rejects(
        () =>
          executeVerifiedReferenceDraft({
            storage,
            scope,
            original: sealedOriginal,
            codec: codec(),
            signal: new AbortController().signal,
            task: () => sdk.saveSyntheticReferenceDraftV3(c, current, scope.actorId, options),
          }),
        (e) => e.kind === 'INVALID_RESPONSE' && e.submissionUncertain,
      );
      store.dispose();
      const committed = await sdk.getStaffListingV2(targetId, options),
        writes = upstream.filter(
          (x) => x.method === 'POST' && x.path.includes('/reference-draft-operations/'),
        ).length;
      assert.equal(writes, 1);
      assert.equal(committed.latest.revision, before.latest.revision);
      assert.notEqual(committed.latest.version, before.latest.version);
      const reopened = createSealedRecoveryStore(storage, scope, 'reference-draft', codec());
      assert.deepEqual(await reopened.load(), sealedOriginal);
      assert.equal([...storage.map.values()][0], retained);
      const confirmed = await sdk.getSyntheticReferenceDraftReceiptV3(
        c,
        current,
        scope.actorId,
        options,
      );
      await reopened.releaseConfirmed(sealedOriginal, confirmed);
      assert.equal(storage.map.size, 0);
      assert.equal(
        upstream.filter(
          (x) => x.method === 'POST' && x.path.includes('/reference-draft-operations/'),
        ).length,
        writes,
      );
      assert.deepEqual(await sdk.getStaffListingV2(targetId, options), committed);
      reopened.dispose();
    },
  );
