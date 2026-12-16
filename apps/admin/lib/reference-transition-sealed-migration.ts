import { referenceModerationSession } from './reference-moderation-workspace.ts';
import { parseReferenceModerationJson } from './reference-moderation-wire.ts';
import {
  buildReferenceTransitionRecoveryOriginal,
  type ReferenceTransitionRecoveryPurpose,
} from './reference-transition-sealed-original.ts';
import {
  captureRecoveryScope,
  recoveryId,
  recoveryObject,
  type RecoveryScope,
} from './private-recovery-contract.ts';
import { createSealedRecoveryStore } from './private-recovery-store.ts';
import type { createPrivateRecoveryClient } from './private-recovery-client.ts';
import type { ListingReferenceCatalogue } from '@realtor/domain';

/** Explicit migration of an outstanding original only. A legacy refusal never authorizes release. */
export async function migrateLegacyReferenceTransitionOriginal(input: {
  policy:
    | 'owned-synthetic-reference-transition-migration-v1'
    | 'owned-synthetic-reference-transition-recheck-migration-v1';
  storage: Parameters<typeof referenceModerationSession>[0];
  scope: RecoveryScope;
  listingId: string;
  revision: number;
  purpose: ReferenceTransitionRecoveryPurpose;
  catalogue: (version: string, signal: AbortSignal) => Promise<ListingReferenceCatalogue>;
  codec: ReturnType<typeof createPrivateRecoveryClient>;
  signal: AbortSignal;
}) {
  if (
    ![
      'owned-synthetic-reference-transition-migration-v1',
      'owned-synthetic-reference-transition-recheck-migration-v1',
    ].includes(input.policy)
  )
    throw Error('Explicit migration required.');
  const scope = captureRecoveryScope(input.scope),
    listingId = recoveryId(input.listingId);
  const legacy = referenceModerationSession(
    input.storage,
    { ...scope, listingId, revision: input.revision },
    input.purpose,
  );
  const sealed = createSealedRecoveryStore(
    input.storage,
    scope,
    'reference-transition',
    input.codec,
  );
  const active = () => {
    if (input.signal.aborted) throw Error('Migration cancelled.');
  };
  try {
    active();
    await input.codec.check(input.signal);
    active();
    const retained = legacy.load();
    if (!retained) throw Error('Historical transition unavailable.');
    const row = recoveryObject(parseReferenceModerationJson(retained.raw), [
      'schema',
      'instanceId',
      'tenantId',
      'actorId',
      'listingId',
      'revision',
      'command',
      ...(input.purpose === 'author' ? ['outcome'] : []),
    ]);
    if (
      input.purpose === 'author' &&
      row.outcome !== 'outstanding' &&
      input.policy !== 'owned-synthetic-reference-transition-recheck-migration-v1'
    )
      throw Error('Keep the known refusal for separate settlement.');
    const catalogue = await input.catalogue(retained.catalogueVersion, input.signal);
    active();
    const original = buildReferenceTransitionRecoveryOriginal(
      input.purpose,
      row.command,
      catalogue,
    );
    if (legacy.load()?.raw !== retained.raw) throw Error('Legacy original changed.');
    await sealed.retain(original, input.signal);
    active();
    const restored = await sealed.load(input.signal);
    active();
    if (
      JSON.stringify(restored) !== JSON.stringify(original) ||
      legacy.load()?.raw !== retained.raw
    )
      throw Error('Encrypted transition readback changed.');
    legacy.clear(original.command);
    return Object.freeze({
      policy: 'reference-transition-original-migrated-v1',
      purpose: input.purpose,
      operationId: original.operationId,
      listingId,
      revision: original.command.revision,
    });
  } finally {
    sealed.dispose();
  }
}
