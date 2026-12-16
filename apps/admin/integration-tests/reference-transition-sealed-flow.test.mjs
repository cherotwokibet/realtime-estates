import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { RealtorApiClient } from '@realtor/api-client';
import { startStaffPreview } from '../../api/dev/staff-preview.mjs';
import { privateRecoveryRequest } from '../dist/tests/lib/private-recovery-server.js';
import { createPrivateRecoveryClient } from '../dist/tests/lib/private-recovery-client.js';
import { createSealedRecoveryStore } from '../dist/tests/lib/private-recovery-store.js';
import { buildReferenceTransitionRecoveryOriginal as capture } from '../dist/tests/lib/reference-transition-sealed-original.js';
import { executeVerifiedReferenceTransition as execute } from '../dist/tests/lib/reference-transition-sealed-execute.js';
import { referenceModerationSession } from '../dist/tests/lib/reference-moderation-workspace.js';
import { migrateLegacyReferenceTransitionOriginal as migrate } from '../dist/tests/lib/reference-transition-sealed-migration.js';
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
for (const [role, action] of [
  ['admin', 'approve'],
  ['admin', 'reject'],
  ['admin', 'withdraw'],
  ['agent', 'withdraw'],
])
  test(
    `signed encrypted transition ${role}/${action}: historical migration, lost applied reply and exact terminal GET release`,
    { timeout: 60000 },
    async (t) => {
      const p = await startStaffPreview({
        port: 0,
        actor: role,
        referenceDraftMode: 'synthetic-reference-draft-v1',
        referenceModerationMode: 'synthetic-reference-transition-v1',
        referenceModerationReplyFault: 'invalid-first-transition-v1',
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
        scope = { instanceId: id(545), tenantId: session.tenantId, actorId: session.actorId };
      const env = {
        NODE_ENV: 'development',
        STAFF_PREVIEW_MODE: 'synthetic',
        STAFF_PREVIEW_API_ORIGIN: p.origin,
        STAFF_PREVIEW_TOKEN: p.bearerToken,
        STAFF_PREVIEW_INSTANCE: scope.instanceId,
        STAFF_PREVIEW_REFERENCE: 'synthetic-reference-draft-v1',
        STAFF_PREVIEW_REFERENCE_MODERATION: 'synthetic-reference-transition-v1',
        PRIVATE_RECOVERY_MODE: 'synthetic-sealed-original-v1',
        PRIVATE_RECOVERY_STORAGE_KEY: randomBytes(32).toString('hex'),
        PRIVATE_RECOVERY_REFERENCE_TRANSITION_MODE: 'synthetic-reference-transition-original-v1',
      };
      const browser = async (path, init) =>
        privateRecoveryRequest(
          new Request('http://127.0.0.1:49001' + path, {
            ...init,
            headers: { ...init.headers, host: '127.0.0.1:49001', origin: 'http://127.0.0.1:49001' },
          }),
          'reference-transition',
          path.split('/').at(-1),
          env,
          transport,
        );
      const codec = () => createPrivateRecoveryClient(scope, 'reference-transition', browser),
        context = await sdk.getSyntheticReferenceRevisionContextV3(p.listingId, 1, '4', options),
        purpose = action === 'withdraw' ? 'author' : 'review';
      assert.equal(context.catalogue.version, '1');
      assert.equal((await sdk.getSyntheticReferenceCatalogueV3('current', options)).version, '2');
      const c = {
          policy: 'synthetic-reference-transition-v1',
          operationId: id(545001),
          listingId: p.listingId,
          revision: 1,
          action,
          review: context.review,
          reason: action === 'reject' ? 'PRIVATE signed rejection reason' : null,
        },
        original = capture(purpose, c, context.catalogue),
        storage = memory();
      if (role === 'agent')
        await assert.rejects(
          () =>
            codec().seal(
              capture('review', { ...c, action: 'approve' }, context.catalogue),
              new AbortController().signal,
            ),
          (e) => e.status === 403,
        );
      const legacy = referenceModerationSession(
        storage,
        { ...scope, listingId: p.listingId, revision: 1 },
        purpose,
      );
      legacy.retain(c, context.catalogue);
      const before = await sdk.getStaffListingV2(p.listingId, options),
        start = upstream.length;
      await migrate({
        policy: 'owned-synthetic-reference-transition-migration-v1',
        scope,
        listingId: p.listingId,
        revision: 1,
        purpose,
        storage,
        catalogue: (version, signal) =>
          sdk.getSyntheticReferenceCatalogueV3(version, { ...options, signal }),
        codec: codec(),
        signal: new AbortController().signal,
      });
      assert.equal(legacy.load(), null);
      assert.ok(upstream.slice(start).every((x) => x.method === 'GET'));
      assert.deepEqual(await sdk.getStaffListingV2(p.listingId, options), before);
      const store = createSealedRecoveryStore(storage, scope, 'reference-transition', codec());
      assert.deepEqual(await store.load(), original);
      const raw = await store.exportRetained();
      assert.ok(!raw.includes(c.review.content.privateAddress));
      await assert.rejects(
        () =>
          execute({
            storage,
            scope,
            original,
            codec: codec(),
            signal: new AbortController().signal,
            task: (verified) =>
              sdk.transitionSyntheticReferenceRevisionV3(
                verified.command,
                verified.catalogue,
                scope.actorId,
                options,
              ),
          }),
        (e) => e.submissionUncertain === true,
      );
      store.dispose();
      const count = () =>
        upstream.filter(
          (x) => x.method === 'POST' && x.path.includes('/reference-transition-operations/'),
        ).length;
      assert.equal(count(), 1);
      const committed = await sdk.getStaffListingV2(p.listingId, options);
      const freshStorage = memory(),
        fresh = createSealedRecoveryStore(freshStorage, scope, 'reference-transition', codec());
      assert.deepEqual(await fresh.importRetained(raw), original);
      assert.equal(await fresh.exportRetained(), raw);
      const receipt = await execute({
        storage: freshStorage,
        scope,
        original,
        codec: codec(),
        signal: new AbortController().signal,
        task: (verified) =>
          sdk.getSyntheticReferenceTransitionReceiptV3(
            verified.command,
            verified.catalogue,
            scope.actorId,
            options,
          ),
      });
      await fresh.releaseConfirmed(original, receipt);
      assert.equal(freshStorage.map.size, 0);
      assert.equal(count(), 1);
      assert.deepEqual(await sdk.getStaffListingV2(p.listingId, options), committed);
      fresh.dispose();
      if (action === 'withdraw') {
        const next = await sdk.getSyntheticReferenceRevisionContextV3(
          p.listingId,
          1,
          receipt.revisionVersion,
          options,
        );
        assert.equal(next.review.state, 'draft');
        const submit = capture(
            'author',
            { ...c, operationId: id(545002), action: 'submit', review: next.review },
            next.catalogue,
          ),
          s = createSealedRecoveryStore(freshStorage, scope, 'reference-transition', codec());
        await s.retain(submit);
        const result = await execute({
          storage: freshStorage,
          scope,
          original: submit,
          codec: codec(),
          signal: new AbortController().signal,
          task: (verified) =>
            sdk.transitionSyntheticReferenceRevisionV3(
              verified.command,
              verified.catalogue,
              scope.actorId,
              options,
            ),
        });
        assert.equal(result.state, 'pending');
        await s.releaseConfirmed(submit, result);
        assert.equal(freshStorage.map.size, 0);
        assert.equal(count(), 2);
        s.dispose();
      }
    },
  );
