import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { RealtorApiClient } from '@realtor/api-client';
import { normalizeStaffDraftContentV2 } from '@realtor/domain';
import { startStaffPreview } from '../../api/dev/staff-preview.mjs';
import { privateRecoveryRequest } from '../dist/tests/lib/private-recovery-server.js';
import { createPrivateRecoveryClient } from '../dist/tests/lib/private-recovery-client.js';
import { createSealedRecoveryStore } from '../dist/tests/lib/private-recovery-store.js';
import { openReferenceCreationEntry } from '../dist/tests/lib/reference-creation-entry.js';
import { buildReferenceCreationCommand } from '../dist/tests/lib/reference-creation-workspace.js';
import { buildReferenceCreationRecoveryOriginal as capture } from '../dist/tests/lib/reference-creation-sealed-original.js';
import { migrateLegacyReferenceCreationOriginal as migrate } from '../dist/tests/lib/reference-creation-sealed-migration.js';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
for (const role of ['admin', 'agent'])
  test(
    'signed sealed reference creation (' +
      role +
      '): nonexistent target, canonical migration, lost committed composite reply and exact GET release',
    async (t) => {
      const p = await startStaffPreview({
        port: 0,
        actor: role,
        referenceDraftMode: 'synthetic-reference-draft-v1',
        referenceModerationMode: 'synthetic-reference-transition-v1',
        referenceCreationMode: 'synthetic-reference-creation-v1',
        referenceCreationReplyFault: 'invalid-first-created-v1',
      });
      t.after(() => p.close());
      const calls = [],
        transport = async (url, init) => {
          calls.push({ path: new URL(url).pathname, method: init?.method ?? 'GET' });
          return fetch(url, init);
        };
      const api = new RealtorApiClient({
          baseUrl: p.origin,
          allowLoopbackHttp: true,
          privacyNoticeVersion: 'synthetic',
          fetch: transport,
        }),
        options = { bearerToken: p.bearerToken };
      const session = await api.getSyntheticReferenceSessionV3(options),
        scope = { instanceId: id(537), tenantId: session.tenantId, actorId: session.actorId },
        cat = await api.getSyntheticReferenceCatalogueV3('current', options);
      const listingId = id(role === 'admin' ? 537100 : 537101),
        county = cat.locations.find((x) => x.kind === 'county');
      const c = buildReferenceCreationCommand(
        {
          listingId,
          operationId: id(537200),
          slug: 'synthetic-sealed-create-' + role,
          content: normalizeStaffDraftContentV2({
            title: 'Synthetic sealed reference creation',
            description: 'Owned synthetic integration.',
            propertyType: 'apartment',
            purpose: 'rent',
            currency: 'KES',
            amountMinor: 2000001,
            rentPeriod: 'month',
            country: 'KE',
            privateAddress: 'PRIVATE_REFERENCE537_CREATION_CANARY',
            pricing: { declaration: 'complete', charges: [] },
            location: { county: null, town: null, area: null },
          }),
          selection: {
            catalogueVersion: cat.version,
            location: { countyId: county.id, localityId: null, neighbourhoodId: null },
            amenityIds: cat.amenities
              .filter((x) => x.propertyTypes.includes('apartment'))
              .slice(0, 1)
              .map((x) => x.id),
          },
        },
        cat,
      );
      await assert.rejects(() => api.getStaffListingV2(listingId, options));
      const map = new Map(),
        storage = {
          getItem: (k) => map.get(k) ?? null,
          setItem: (k, v) => map.set(k, v),
          removeItem: (k) => map.delete(k),
          get length() {
            return map.size;
          },
          key: (i) => [...map.keys()][i] ?? null,
        };
      openReferenceCreationEntry(storage, scope, () => listingId).session.retain(c, cat);
      const env = {
        NODE_ENV: 'development',
        STAFF_PREVIEW_MODE: 'synthetic',
        STAFF_PREVIEW_API_ORIGIN: p.origin,
        STAFF_PREVIEW_TOKEN: p.bearerToken,
        STAFF_PREVIEW_INSTANCE: scope.instanceId,
        STAFF_PREVIEW_REFERENCE: 'synthetic-reference-draft-v1',
        STAFF_PREVIEW_REFERENCE_MODERATION: 'synthetic-reference-transition-v1',
        STAFF_PREVIEW_REFERENCE_CREATION: 'synthetic-reference-creation-v1',
        PRIVATE_RECOVERY_MODE: 'synthetic-sealed-original-v1',
        PRIVATE_RECOVERY_STORAGE_KEY: randomBytes(32).toString('hex'),
        PRIVATE_RECOVERY_REFERENCE_CREATION_MODE: 'synthetic-reference-creation-original-v1',
      };
      const browser = async (path, init) =>
          privateRecoveryRequest(
            new Request('http://127.0.0.1:49001' + path, {
              ...init,
              headers: {
                ...init.headers,
                host: '127.0.0.1:49001',
                origin: 'http://127.0.0.1:49001',
              },
            }),
            'reference-creation',
            path.split('/').at(-1),
            env,
            transport,
          ),
        codec = () => createPrivateRecoveryClient(scope, 'reference-creation', browser);
      const start = calls.length;
      await migrate({
        policy: 'owned-synthetic-reference-creation-migration-v1',
        storage,
        scope,
        codec: codec(),
        signal: new AbortController().signal,
        readCatalogue: (version, signal) =>
          api.getSyntheticReferenceCatalogueV3(version, { ...options, signal }),
      });
      assert.ok(
        calls
          .slice(start)
          .every(
            (x) =>
              x.method === 'GET' &&
              (x.path.endsWith('/session-lease') ||
                x.path === '/v3/staff/reference-session' ||
                x.path.startsWith('/v3/staff/reference-catalogues/') ||
                x.path.endsWith('/recovery-access')),
          ),
      );
      const original = capture(c, cat),
        store = createSealedRecoveryStore(storage, scope, 'reference-creation', codec());
      assert.deepEqual(await store.load(), original);
      const retained = [...map.values()][0];
      assert.ok(!retained.includes(c.content.privateAddress));
      await assert.rejects(
        () => api.createSyntheticReferenceListingV3(c, cat, scope.actorId, options),
        (e) => e.kind === 'INVALID_RESPONSE' && e.submissionUncertain,
      );
      const committed = await api.getStaffListingV2(listingId, options);
      assert.equal(committed.latest.revision, 1);
      assert.equal(committed.latest.version, '3');
      assert.ok(calls.slice(start).some((x) => x.path.endsWith('/recovery-access')));
      assert.equal(calls.filter((x) => x.method === 'POST').length, 1);
      store.dispose();
      const fresh = createSealedRecoveryStore(storage, scope, 'reference-creation', codec());
      assert.deepEqual(await fresh.load(), original);
      assert.equal([...map.values()][0], retained);
      const confirmed = await api.getSyntheticReferenceCreationReceiptV3(
        c,
        cat,
        scope.actorId,
        options,
      );
      await fresh.releaseConfirmed(original, confirmed);
      assert.equal(map.size, 0);
      assert.equal(calls.filter((x) => x.method === 'POST').length, 1);
      assert.deepEqual(await api.getStaffListingV2(listingId, options), committed);
      fresh.dispose();
    },
  );
