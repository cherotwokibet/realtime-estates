import {
  validateListingReferenceCatalogue,
  validateSyntheticReferenceTransitionCommand,
  type ListingReferenceCatalogue,
  type SyntheticReferenceTransitionCommand,
} from '@realtor/domain';

export type ReferenceTransitionRecoveryPurpose = 'author' | 'review';
export interface ReferenceTransitionRecoveryOriginal {
  readonly policy: 'reference-transition-recovery-original-v1';
  readonly purpose: ReferenceTransitionRecoveryPurpose;
  readonly operationId: string;
  readonly listingId: string;
  readonly command: SyntheticReferenceTransitionCommand;
  readonly catalogue: ListingReferenceCatalogue;
}
/** The review carries immutable labels; retain only the catalogue rows that validate it. */
export function selectedTransitionCatalogue(
  command: SyntheticReferenceTransitionCommand,
  input: unknown,
) {
  const catalogue = validateListingReferenceCatalogue(input);
  const captured = validateSyntheticReferenceTransitionCommand(command, catalogue);
  const ids = new Set(
    Object.values(captured.review.attributes.location)
      .filter((x) => x !== null)
      .map((x) => x.id),
  );
  const amenities = new Set(captured.review.attributes.amenities.map((x) => x.id));
  return validateListingReferenceCatalogue({
    ...catalogue,
    locations: catalogue.locations.filter((x) => ids.has(x.id)),
    amenities: catalogue.amenities.filter((x) => amenities.has(x.id)),
  });
}
/** Purpose binds presentation and current authority; it cannot change a decision's action. */
export function buildReferenceTransitionRecoveryOriginal(
  purpose: ReferenceTransitionRecoveryPurpose,
  input: unknown,
  catalogueInput: unknown,
): ReferenceTransitionRecoveryOriginal {
  if (purpose !== 'author' && purpose !== 'review') throw Error('Invalid transition purpose.');
  const command = validateSyntheticReferenceTransitionCommand(input, catalogueInput);
  if (
    !(purpose === 'author' ? ['submit', 'withdraw'] : ['approve', 'reject']).includes(
      command.action,
    )
  )
    throw Error('Transition purpose changed.');
  return Object.freeze({
    policy: 'reference-transition-recovery-original-v1',
    purpose,
    operationId: command.operationId,
    listingId: command.listingId,
    command,
    catalogue: selectedTransitionCatalogue(command, catalogueInput),
  });
}
/** Reject getters, extra fields, changed snapshots and catalogue normalization on recovery. */
export function referenceTransitionRecoveryOriginal(
  input: unknown,
): ReferenceTransitionRecoveryOriginal {
  const keys = ['policy', 'purpose', 'operationId', 'listingId', 'command', 'catalogue'];
  if (
    !input ||
    typeof input !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(input)) ||
    Reflect.ownKeys(input).length !== keys.length
  )
    throw Error('Invalid transition original.');
  const row: Record<string, unknown> = {};
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(input, key);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) throw Error('Invalid transition original.');
    row[key] = d.value;
  }
  if (row.purpose !== 'author' && row.purpose !== 'review')
    throw Error('Invalid transition purpose.');
  const original = buildReferenceTransitionRecoveryOriginal(
    row.purpose,
    row.command,
    row.catalogue,
  );
  if (
    row.policy !== original.policy ||
    row.operationId !== original.operationId ||
    row.listingId !== original.listingId ||
    JSON.stringify(row.command) !== JSON.stringify(original.command) ||
    JSON.stringify(row.catalogue) !== JSON.stringify(original.catalogue)
  )
    throw Error('Transition original changed.');
  return original;
}
