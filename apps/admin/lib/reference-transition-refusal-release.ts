import { captureRecoveryScope, type RecoveryScope } from './private-recovery-contract.ts';
import {
  referenceTransitionRecoveryOriginal,
  type ReferenceTransitionRecoveryOriginal,
} from './reference-transition-sealed-original.ts';
import { transitionRefusalProof } from './reference-transition-refusal-contract.ts';
import { createSealedRecoveryStore } from './private-recovery-store.ts';
import type { createPrivateRecoveryClient } from './private-recovery-client.ts';

/** An authenticated earlier refusal plus fresh authorized confirmation can release only this slot. */
export async function releaseVerifiedReferenceTransitionRefusal(input: {
  storage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  };
  scope: RecoveryScope;
  original: ReferenceTransitionRecoveryOriginal;
  proof: unknown;
  codec: ReturnType<typeof createPrivateRecoveryClient>;
  signal: AbortSignal;
}) {
  const scope = captureRecoveryScope(input.scope),
    original = referenceTransitionRecoveryOriginal(input.original),
    proof = transitionRefusalProof(input.proof, scope, original.operationId);
  const key = [
    'realtor.sealed-recovery.v1',
    'reference-transition',
    scope.instanceId,
    scope.tenantId,
    scope.actorId,
  ].join(':');
  const store = createSealedRecoveryStore(
    input.storage,
    scope,
    'reference-transition',
    input.codec,
  );
  const active = () => {
    if (input.signal.aborted) throw Error('Refusal settlement cancelled.');
  };
  try {
    active();
    const raw = await store.exportRetained(input.signal);
    active();
    const restored = await store.load(input.signal);
    active();
    if (JSON.stringify(restored) !== JSON.stringify(original) || input.storage.getItem(key) !== raw)
      throw Error('Retained transition changed.');
    await input.codec.confirmTransitionRefusal(original, JSON.parse(raw), proof, input.signal);
    active();
    const final = await store.load(input.signal);
    active();
    if (JSON.stringify(final) !== JSON.stringify(original) || input.storage.getItem(key) !== raw)
      throw Error('Retained transition changed.');
    input.storage.removeItem(key);
    if (input.storage.getItem(key) !== null) throw Error('Refusal release unavailable.');
    return Object.freeze({
      policy: 'reference-transition-refusal-released-v1' as const,
      operationId: original.operationId,
    });
  } finally {
    store.dispose();
  }
}
