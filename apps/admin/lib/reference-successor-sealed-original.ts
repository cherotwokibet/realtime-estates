import {
  validateSyntheticReferenceSuccessorCommand,
  type SyntheticReferenceSuccessorCommand,
  type ListingReferenceCatalogue,
} from '@realtor/domain';
import { selectedSuccessorCatalogue } from './reference-successor-workspace.ts';

export interface ReferenceSuccessorRecoveryOriginal {
  readonly policy: 'reference-successor-recovery-original-v1';
  readonly operationId: string;
  readonly listingId: string;
  readonly command: SyntheticReferenceSuccessorCommand;
  readonly catalogue: ListingReferenceCatalogue;
}
/** Capture selected historical facts once; later recovery must retain them exactly. */
export function buildReferenceSuccessorRecoveryOriginal(
  commandInput: unknown,
  catalogueInput: unknown,
): ReferenceSuccessorRecoveryOriginal {
  const command = validateSyntheticReferenceSuccessorCommand(commandInput, catalogueInput);
  const catalogue = selectedSuccessorCatalogue(command, catalogueInput);
  return Object.freeze({
    policy: 'reference-successor-recovery-original-v1',
    operationId: command.operationId,
    listingId: command.listingId,
    command,
    catalogue,
  });
}
/** No current-catalogue fallback, getters, surplus fields or lossy catalogue normalization. */
export function referenceSuccessorRecoveryOriginal(
  input: unknown,
): ReferenceSuccessorRecoveryOriginal {
  const keys = ['policy', 'operationId', 'listingId', 'command', 'catalogue'];
  if (
    !input ||
    typeof input !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(input)) ||
    Reflect.ownKeys(input).length !== keys.length
  )
    throw Error('Invalid reference original.');
  const row: Record<string, unknown> = {};
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(input, key);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) throw Error('Invalid reference original.');
    row[key] = d.value;
  }
  const original = buildReferenceSuccessorRecoveryOriginal(row.command, row.catalogue);
  if (
    row.policy !== original.policy ||
    row.operationId !== original.operationId ||
    row.listingId !== original.listingId ||
    JSON.stringify(row.command) !== JSON.stringify(original.command) ||
    JSON.stringify(row.catalogue) !== JSON.stringify(original.catalogue)
  )
    throw Error('Reference original changed.');
  return original;
}
