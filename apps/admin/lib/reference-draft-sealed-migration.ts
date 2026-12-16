import { referenceDraftSession } from './reference-draft-workspace.ts';
import { buildReferenceDraftRecoveryOriginal } from './reference-draft-sealed-original.ts';
import {
  captureRecoveryScope,
  recoveryId,
  type RecoveryScope,
} from './private-recovery-contract.ts';
import { createSealedRecoveryStore } from './private-recovery-store.ts';
import type { createPrivateRecoveryClient } from './private-recovery-client.ts';
import type { ListingReferenceCatalogue } from '@realtor/domain';

/** Only a known original and its exact historical catalogue may replace legacy plaintext. */
export async function migrateLegacyReferenceDraftOriginal(input: {
  policy: 'owned-synthetic-reference-draft-migration-v1';
  storage: Parameters<typeof referenceDraftSession>[0];
  scope: RecoveryScope;
  listingId: string;
  catalogue: (version: string, signal: AbortSignal) => Promise<ListingReferenceCatalogue>;
  codec: ReturnType<typeof createPrivateRecoveryClient>;
  signal: AbortSignal;
}) {
  if (input.policy !== 'owned-synthetic-reference-draft-migration-v1')
    throw Error('Explicit migration required.');
  const scope = captureRecoveryScope(input.scope),
    listingId = recoveryId(input.listingId);
  const legacy = referenceDraftSession(input.storage, { ...scope, listingId });
  const sealed = createSealedRecoveryStore(input.storage, scope, 'reference-draft', input.codec);
  const active = () => {
    if (input.signal.aborted) throw Error('Migration cancelled.');
  };
  try {
    active();
    await input.codec.check(input.signal);
    active();
    const retained = legacy.load();
    if (!retained) throw Error('Historical draft unavailable.');
    const historical = await input.catalogue(retained.catalogueVersion, input.signal);
    active();
    const original = buildReferenceDraftRecoveryOriginal(retained.candidate, historical);
    await sealed.retain(original, input.signal);
    active();
    const restored = await sealed.load(input.signal);
    active();
    if (JSON.stringify(restored) !== JSON.stringify(original))
      throw Error('Encrypted draft readback changed.');
    legacy.clear(original.command);
    return Object.freeze({
      policy: 'reference-draft-original-migrated-v1',
      operationId: original.operationId,
      listingId,
    });
  } finally {
    sealed.dispose();
  }
}
