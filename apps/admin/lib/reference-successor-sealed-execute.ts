import {
  referenceSuccessorRecoveryOriginal,
  type ReferenceSuccessorRecoveryOriginal,
} from './reference-successor-sealed-original.ts';
import { createSealedRecoveryStore } from './private-recovery-store.ts';
import type { createPrivateRecoveryClient } from './private-recovery-client.ts';
import type { RecoveryScope } from './private-recovery-contract.ts';

/** The caller retains first. Verify complete decrypted readback before dispatching any operation. */
export async function executeVerifiedReferenceSuccessor<T>(input: {
  storage: Parameters<typeof createSealedRecoveryStore>[0];
  scope: RecoveryScope;
  original: ReferenceSuccessorRecoveryOriginal;
  codec: ReturnType<typeof createPrivateRecoveryClient>;
  signal: AbortSignal;
  task: (original: ReferenceSuccessorRecoveryOriginal, signal: AbortSignal) => Promise<T>;
}) {
  const original = referenceSuccessorRecoveryOriginal(input.original);
  const store = createSealedRecoveryStore(
    input.storage,
    input.scope,
    'reference-successor',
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
