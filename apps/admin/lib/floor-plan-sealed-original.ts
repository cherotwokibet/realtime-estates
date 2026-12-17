import {
  validateFloorPlanPreparationCommand,
  validateFloorPlanAttachmentCommand,
  type FloorPlanPreparationCommand,
  type FloorPlanAttachmentCommand,
} from '@realtor/domain';

export interface FloorPlanRecoveryOriginal {
  readonly policy: 'floor-plan-recovery-original-v1';
  readonly phase: 'preparation' | 'attachment';
  readonly operationId: string;
  readonly listingId: string;
  readonly command: FloorPlanPreparationCommand | FloorPlanAttachmentCommand;
}
/** Commands contain no source bytes or invented input digest. Preparation recovery permits GET only. */
export function buildFloorPlanRecoveryOriginal(input: unknown): FloorPlanRecoveryOriginal {
  const policy =
    input && typeof input === 'object'
      ? Object.getOwnPropertyDescriptor(input, 'policy')?.value
      : undefined;
  const preparation = policy === 'synthetic-floor-plan-preparation-command-v1';
  const command = preparation
    ? validateFloorPlanPreparationCommand(input)
    : validateFloorPlanAttachmentCommand(input);
  return Object.freeze({
    policy: 'floor-plan-recovery-original-v1',
    phase: preparation ? 'preparation' : 'attachment',
    operationId: 'operationId' in command ? command.operationId : command.requestId,
    listingId: command.listingId,
    command,
  });
}
export function floorPlanRecoveryOriginal(input: unknown): FloorPlanRecoveryOriginal {
  const keys = ['policy', 'phase', 'operationId', 'listingId', 'command'];
  if (
    !input ||
    typeof input !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(input)) ||
    Reflect.ownKeys(input).length !== keys.length
  )
    throw Error('Invalid floor-plan original.');
  const row: Record<string, unknown> = {};
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value'))
      throw Error('Invalid floor-plan original.');
    row[key] = descriptor.value;
  }
  const original = buildFloorPlanRecoveryOriginal(row.command);
  if (
    row.policy !== original.policy ||
    row.phase !== original.phase ||
    row.operationId !== original.operationId ||
    row.listingId !== original.listingId ||
    JSON.stringify(row.command) !== JSON.stringify(original.command)
  )
    throw Error('Changed floor-plan original.');
  return original;
}
