import {
  validateSyntheticReferenceDraftCommand,
  type SyntheticReferenceDraftCommand,
  type ListingReferenceCatalogue,
} from '@realtor/domain';
import { validateListingReferenceCatalogue } from '@realtor/domain';
export function selectedDraftCatalogue(
  command: SyntheticReferenceDraftCommand,
  input: unknown,
): ListingReferenceCatalogue {
  const catalogue = validateListingReferenceCatalogue(input),
    captured = validateSyntheticReferenceDraftCommand(command, catalogue);
  const ids = new Set(Object.values(captured.selection.location).filter((v) => v !== null)),
    amenities = new Set(captured.selection.amenityIds);
  return validateListingReferenceCatalogue({
    ...catalogue,
    locations: catalogue.locations.filter((r) => ids.has(r.id)),
    amenities: catalogue.amenities.filter((r) => amenities.has(r.id)),
  });
}

export interface ReferenceDraftRecoveryOriginal {
  readonly policy: 'reference-draft-recovery-original-v1';
  readonly operationId: string;
  readonly listingId: string;
  readonly command: SyntheticReferenceDraftCommand;
  readonly catalogue: ListingReferenceCatalogue;
}
/** Capture selected historical facts once; later recovery must retain them exactly. */
export function buildReferenceDraftRecoveryOriginal(
  commandInput: unknown,
  catalogueInput: unknown,
): ReferenceDraftRecoveryOriginal {
  const command = validateSyntheticReferenceDraftCommand(commandInput, catalogueInput);
  const catalogue = selectedDraftCatalogue(command, catalogueInput);
  return Object.freeze({
    policy: 'reference-draft-recovery-original-v1',
    operationId: command.operationId,
    listingId: command.listingId,
    command,
    catalogue,
  });
}
/** No current-catalogue fallback, getters, surplus fields or lossy catalogue normalization. */
export function referenceDraftRecoveryOriginal(input: unknown): ReferenceDraftRecoveryOriginal {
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
  const original = buildReferenceDraftRecoveryOriginal(row.command, row.catalogue);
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
