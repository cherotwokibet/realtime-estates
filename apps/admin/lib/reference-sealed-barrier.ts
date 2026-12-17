import { captureRecoveryScope, type RecoveryScope } from './private-recovery-contract.ts';
/** Presence grants no authority. Ciphertext hides its listing, so each actor slot blocks competing writes. */
export function assertEncryptedReferenceClear(
  store: { getItem(key: string): string | null },
  input: RecoveryScope,
  kinds: readonly ('reference-draft' | 'reference-transition')[] = [
    'reference-draft',
    'reference-transition',
  ],
): void {
  const scope = captureRecoveryScope({
    instanceId: input.instanceId,
    tenantId: input.tenantId,
    actorId: input.actorId,
  });
  for (const kind of new Set(['floor-plan', ...kinds])) {
    const key = [
      'realtor.sealed-recovery.v1',
      kind,
      scope.instanceId,
      scope.tenantId,
      scope.actorId,
    ].join(':');
    if (store.getItem(key) !== null)
      throw Error('Finish the retained reference original before another change.');
  }
}
