import { referenceSuccessorSession } from './reference-successor-workspace.ts';
import { buildReferenceSuccessorRecoveryOriginal } from './reference-successor-sealed-original.ts';
import {
  captureRecoveryScope,
  recoveryId,
  type RecoveryScope,
} from './private-recovery-contract.ts';
import { createSealedRecoveryStore } from './private-recovery-store.ts';
import type { createPrivateRecoveryClient } from './private-recovery-client.ts';

/** Explicit migration of one canonical historical original; no identifier allocation or business write. */
export async function migrateLegacyReferenceSuccessorOriginal(input: {
  policy: 'owned-synthetic-reference-successor-migration-v1';
  storage: Parameters<typeof referenceSuccessorSession>[0];
  scope: RecoveryScope;
  listingId: string;
  codec: ReturnType<typeof createPrivateRecoveryClient>;
  signal: AbortSignal;
}) {
  if (input.policy !== 'owned-synthetic-reference-successor-migration-v1')
    throw Error('Explicit migration required.');
  const scope = captureRecoveryScope(input.scope),
    listingId = recoveryId(input.listingId);
  const legacy = referenceSuccessorSession(input.storage, { ...scope, listingId });
  const sealed = createSealedRecoveryStore(
    input.storage,
    scope,
    'reference-successor',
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
    if (!retained) throw Error('Historical reference original unavailable.');
    const original = buildReferenceSuccessorRecoveryOriginal(
      retained.candidate,
      retained.catalogue,
    );
    await sealed.retain(original, input.signal);
    active();
    const restored = await sealed.load(input.signal);
    active();
    if (JSON.stringify(restored) !== JSON.stringify(original))
      throw Error('Encrypted reference readback changed.');
    legacy.clear(retained.candidate, retained.catalogue);
    return Object.freeze({
      policy: 'reference-successor-original-migrated-v1',
      operationId: original.operationId,
      listingId,
    });
  } finally {
    sealed.dispose();
  }
}
