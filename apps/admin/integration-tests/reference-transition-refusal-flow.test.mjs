import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { RealtorApiClient } from '@realtor/api-client';
import { startStaffPreview } from '../../api/dev/staff-preview.mjs';
import { privateRecoveryRequest } from '../dist/tests/lib/private-recovery-server.js';
import { createPrivateRecoveryClient } from '../dist/tests/lib/private-recovery-client.js';
import { createSealedRecoveryStore } from '../dist/tests/lib/private-recovery-store.js';
import { buildReferenceTransitionRecoveryOriginal as capture } from '../dist/tests/lib/reference-transition-sealed-original.js';
import { releaseVerifiedReferenceTransitionRefusal as release } from '../dist/tests/lib/reference-transition-refusal-release.js';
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
for (const [role, action, lost] of [
  ['admin', 'approve', false],
  ['admin', 'reject', false],
  ['admin', 'withdraw', false],
  ['agent', 'withdraw', false],
  ['admin', 'approve', true],
])
  test(
    `signed refusal settlement ${role}/${action}/${lost ? 'applied-lost-reply' : 'known-conflict'}: exact encrypted intent, real SQL outcome and no settlement POST`,
    { timeout: 60000 },
    async (t) => {
      const p = await startStaffPreview({
        port: 0,
        actor: role,
        referenceDraftMode: 'synthetic-reference-draft-v1',
        referenceModerationMode: 'synthetic-reference-transition-v1',
        ...(lost ? { referenceModerationReplyFault: 'invalid-first-transition-v1' } : {}),
      });
      t.after(() => p.close());
      const wire = [],
        native = fetch,
        transport = async (url, init) => {
          wire.push({ path: new URL(url).pathname, method: init?.method ?? 'GET' });
          return native(url, init);
        };
      const sdk = new RealtorApiClient({
          baseUrl: p.origin,
          privacyNoticeVersion: 'synthetic',
          allowLoopbackHttp: true,
          fetch: transport,
        }),
        options = { bearerToken: p.bearerToken },
        session = await sdk.getSyntheticReferenceSessionV3(options),
        scope = { instanceId: id(546), tenantId: session.tenantId, actorId: session.actorId };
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
        PRIVATE_RECOVERY_REFERENCE_TRANSITION_EXECUTION_MODE:
          'synthetic-reference-transition-execution-v1',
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
      const context = await sdk.getSyntheticReferenceRevisionContextV3(
          p.listingId,
          1,
          '4',
          options,
        ),
        original = capture(
          action === 'withdraw' ? 'author' : 'review',
          {
            policy: 'synthetic-reference-transition-v1',
            operationId: id(546001),
            listingId: p.listingId,
            revision: 1,
            action,
            reason: action === 'reject' ? 'PRIVATE refused rejection reason' : null,
            review: {
              ...context.review,
              listingVersion: lost
                ? context.review.listingVersion
                : String(BigInt(context.review.listingVersion) + 1n),
            },
          },
          context.catalogue,
        );
      const storage = memory(),
        codec = createPrivateRecoveryClient(scope, 'reference-transition', browser),
        store = createSealedRecoveryStore(storage, scope, 'reference-transition', codec),
        signal = new AbortController().signal,
        before = await sdk.getStaffListingV2(p.listingId, options);
      await store.retain(original);
      const raw = await store.exportRetained(),
        envelope = JSON.parse(raw);
      const posts = () =>
        wire.filter(
          (x) => x.method === 'POST' && x.path.includes('/reference-transition-operations/'),
        ).length;
      if (lost) {
        await assert.rejects(
          () => codec.executeTransition(original, envelope, signal),
          (e) => e.submissionUncertain === true,
        );
        assert.equal(await store.exportRetained(), raw);
        assert.equal(posts(), 1);
        const confirmed = await sdk.getSyntheticReferenceTransitionReceiptV3(
          original.command,
          original.catalogue,
          scope.actorId,
          options,
        );
        assert.equal(confirmed.state, 'approved');
        await store.releaseConfirmed(original, confirmed);
        assert.equal(storage.map.size, 0);
        assert.equal(posts(), 1);
      } else {
        const result = await codec.executeTransition(original, envelope, signal);
        assert.equal(result.outcome, 'refused');
        assert.equal(result.proof.status, 409);
        assert.equal(result.proof.serverCode, 'CONFLICT');
        assert.ok(result.proof.requestId);
        assert.equal(posts(), 1);
        assert.deepEqual(await sdk.getStaffListingV2(p.listingId, options), before);
        assert.equal(await store.exportRetained(), raw);
        await release({ storage, scope, original, proof: result.proof, codec, signal });
        assert.equal(storage.map.size, 0);
        assert.equal(posts(), 1);
        assert.deepEqual(await sdk.getStaffListingV2(p.listingId, options), before);
      }
      store.dispose();
    },
  );
