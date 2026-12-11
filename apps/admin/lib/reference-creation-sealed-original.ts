import {
  validateSyntheticReferenceCreationCommand,
  type SyntheticReferenceCreationCommand,
  type ListingReferenceCatalogue,
} from '@realtor/domain';
import { validateListingReferenceCatalogue } from '@realtor/domain';
export function selectedCreationCatalogue(
  command: SyntheticReferenceCreationCommand,
  input: unknown,
): ListingReferenceCatalogue {
  const catalogue = validateListingReferenceCatalogue(input),
    captured = validateSyntheticReferenceCreationCommand(command, catalogue);
  const ids = new Set(Object.values(captured.selection.location).filter((v) => v !== null)),
    amenities = new Set(captured.selection.amenityIds);
  return validateListingReferenceCatalogue({
    ...catalogue,
    locations: catalogue.locations.filter((r) => ids.has(r.id)),
    amenities: catalogue.amenities.filter((r) => amenities.has(r.id)),
  });
}

export interface ReferenceCreationRecoveryOriginal {
  readonly policy: 'reference-creation-recovery-original-v1';
  readonly operationId: string;
  readonly listingId: string;
  readonly command: SyntheticReferenceCreationCommand;
  readonly catalogue: ListingReferenceCatalogue;
}
/** Capture selected historical facts once; later recovery must retain them exactly. */
export function buildReferenceCreationRecoveryOriginal(
  commandInput: unknown,
  catalogueInput: unknown,
): ReferenceCreationRecoveryOriginal {
  const command = validateSyntheticReferenceCreationCommand(commandInput, catalogueInput);
  const catalogue = selectedCreationCatalogue(command, catalogueInput);
  return Object.freeze({
    policy: 'reference-creation-recovery-original-v1',
    operationId: command.operationId,
    listingId: command.listingId,
    command,
    catalogue,
  });
}
/** No current-catalogue fallback, getters, surplus fields or lossy catalogue normalization. */
export function referenceCreationRecoveryOriginal(
  input: unknown,
): ReferenceCreationRecoveryOriginal {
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
  const original = buildReferenceCreationRecoveryOriginal(row.command, row.catalogue);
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
