/** A current read decision, never a reservation or permission to write. */
export interface ReferenceCreationRecoveryAccess {
  readonly policy: 'synthetic-reference-creation-recovery-access-v1';
  readonly tenantId: string;
  readonly actorId: string;
  readonly listingId: string;
  readonly operationId: string;
}
type Target = Omit<ReferenceCreationRecoveryAccess, 'policy'>;
function capture(input: unknown, keys: readonly string[]) {
  if (
    !input ||
    typeof input !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(input)) ||
    Reflect.ownKeys(input).length !== keys.length
  )
    throw Error('Creation recovery access unavailable.');
  const row: Record<string, unknown> = {};
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(input, key);
    if (!d?.enumerable || !Object.hasOwn(d, 'value'))
      throw Error('Creation recovery access unavailable.');
    row[key] = d.value;
  }
  return row;
}
export function referenceCreationRecoveryTarget(input: unknown): Target {
  const keys = ['tenantId', 'actorId', 'listingId', 'operationId'] as const;
  const row = capture(input, keys);
  for (const key of keys)
    if (
      typeof row[key] !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
        row[key] as string,
      )
    )
      throw Error('Creation recovery access unavailable.');
  return Object.freeze(row) as unknown as Target;
}
export function validateReferenceCreationRecoveryAccess(
  input: unknown,
  expected: Target,
): ReferenceCreationRecoveryAccess {
  const target = referenceCreationRecoveryTarget(expected);
  const row = capture(input, ['policy', 'tenantId', 'actorId', 'listingId', 'operationId']);
  if (
    row.policy !== 'synthetic-reference-creation-recovery-access-v1' ||
    Object.entries(target).some(([k, v]) => row[k] !== v)
  )
    throw Error('Creation recovery access unavailable.');
  return Object.freeze(row) as unknown as ReferenceCreationRecoveryAccess;
}
