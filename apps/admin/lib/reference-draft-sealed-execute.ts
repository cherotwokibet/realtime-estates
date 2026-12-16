import {
  referenceDraftRecoveryOriginal,
  type ReferenceDraftRecoveryOriginal,
} from './reference-draft-sealed-original.ts';
import { createSealedRecoveryStore } from './private-recovery-store.ts';
import type { createPrivateRecoveryClient } from './private-recovery-client.ts';
import type { RecoveryScope } from './private-recovery-contract.ts';

/** The caller retains first. Verify complete decrypted readback before dispatching any operation. */
export async function executeVerifiedReferenceDraft<T>(input: {
  storage: Parameters<typeof createSealedRecoveryStore>[0];
  scope: RecoveryScope;
  original: ReferenceDraftRecoveryOriginal;
  codec: ReturnType<typeof createPrivateRecoveryClient>;
  signal: AbortSignal;
  task: (original: ReferenceDraftRecoveryOriginal, signal: AbortSignal) => Promise<T>;
}) {
  const original = referenceDraftRecoveryOriginal(input.original);
  const store = createSealedRecoveryStore(
    input.storage,
    input.scope,
    'reference-draft',
    input.codec,
  );
  try {
    if (input.signal.aborted) throw Error('Reference operation cancelled.');
    const restored = await store.load(input.signal);
    if (input.signal.aborted || JSON.stringify(restored) !== JSON.stringify(original))
      throw Error('Retained reference original changed.');
    return await input.task(original, input.signal);
  } finally {
    store.dispose();
  }
}
