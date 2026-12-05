import {
  validateListingCreationCommand,
  validateListingSuccessorCommand,
} from '@realtor/api-client';
import { creationAllocationSession, successorAllocationSession } from './allocation-recovery.ts';
import { captureRecoveryScope, type RecoveryScope } from './private-recovery-contract.ts';
import { createSealedRecoveryStore } from './private-recovery-store.ts';
import type { createPrivateRecoveryClient } from './private-recovery-client.ts';

type Storage = Parameters<typeof creationAllocationSession>[0];
export type AllocationRecoveryKind = 'allocation-creation' | 'allocation-successor';
export function allocationRecoveryCommand(
  kind: AllocationRecoveryKind,
  input: unknown,
  target?: string,
) {
  if (kind === 'allocation-creation') {
    if (target !== undefined) throw Error('Unexpected creation target.');
    return validateListingCreationCommand(input);
  }
  if (kind !== 'allocation-successor' || !target) throw Error('Allocation target required.');
  const command = validateListingSuccessorCommand(input);
  if (command.listingId !== target) throw Error('Retained allocation belongs to another listing.');
  return command;
}
export function legacyAllocationSession(
  storage: Storage,
  scope: RecoveryScope,
  kind: AllocationRecoveryKind,
  target?: string,
) {
  const identity = captureRecoveryScope(scope);
  if (kind === 'allocation-creation' && target === undefined)
    return creationAllocationSession(storage, identity);
  if (kind === 'allocation-successor' && target)
    return successorAllocationSession(storage, identity, target);
  throw Error('Invalid allocation migration target.');
}
/** Explicit owned synthetic migration only. Never dispatches a business operation or scans other slots. */
export async function migrateLegacyAllocationOriginal(input: {
  policy: 'owned-synthetic-allocation-migration-v1';
  storage: Storage;
  scope: RecoveryScope;
  kind: AllocationRecoveryKind;
  target?: string;
  codec: ReturnType<typeof createPrivateRecoveryClient>;
  signal: AbortSignal;
}) {
  if (input.policy !== 'owned-synthetic-allocation-migration-v1')
    throw Error('Explicit migration required.');
  const scope = captureRecoveryScope(input.scope),
    legacy = legacyAllocationSession(input.storage, scope, input.kind, input.target),
    sealed = createSealedRecoveryStore(input.storage, scope, input.kind, input.codec);
  const active = () => {
    if (input.signal.aborted) throw Error('Migration cancelled.');
  };
  try {
    active();
    await input.codec.check(input.signal);
    active();
    const original = legacy.load();
    if (!original) throw Error('Legacy original unavailable.');
    const command = allocationRecoveryCommand(input.kind, original, input.target);
    await sealed.retain(command, input.signal);
    active();
    const restored = await sealed.load(input.signal);
    active();
    if (JSON.stringify(restored) !== JSON.stringify(command))
      throw Error('Encrypted readback changed.');
    // clear() verifies canonical original bytes again synchronously before removing this one slot.
    // Both typed sessions validate their own complete command; the runtime kind pins the overload.
    if (input.kind === 'allocation-creation')
      creationAllocationSession(input.storage, scope).clear(
        validateListingCreationCommand(command),
      );
    else
      successorAllocationSession(input.storage, scope, input.target!).clear(
        validateListingSuccessorCommand(command),
      );
    return Object.freeze({
      policy: 'allocation-original-migrated-v1',
      operationId: command.operationId,
      listingId: command.listingId,
    });
  } finally {
    sealed.dispose();
  }
}
