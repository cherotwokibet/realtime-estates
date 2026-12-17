import { floorPlanSession } from './floor-plan-session.ts';
import { floorPlanOriginalKey } from './floor-plan-original-key.ts';
import { captureVideoScope } from './listing-video-session.ts';
import { captureRecoveryScope, type RecoveryScope } from './private-recovery-contract.ts';
import { buildFloorPlanRecoveryOriginal } from './floor-plan-sealed-original.ts';
import { createSealedRecoveryStore } from './private-recovery-store.ts';
import type { createPrivateRecoveryClient } from './private-recovery-client.ts';

/** Explicit migration only. Legacy outcomes never substitute for a fresh authorized receipt GET. */
export async function migrateLegacyFloorPlanOriginal(input: {
  policy: 'owned-synthetic-floor-plan-migration-v1';
  storage: Parameters<typeof floorPlanSession>[0];
  scope: RecoveryScope;
  listingId: string;
  revision: number;
  codec: ReturnType<typeof createPrivateRecoveryClient>;
  signal: AbortSignal;
}) {
  if (input.policy !== 'owned-synthetic-floor-plan-migration-v1')
    throw Error('Explicit migration required.');
  const scope = captureRecoveryScope(input.scope);
  const target = captureVideoScope({
    ...scope,
    listingId: input.listingId,
    revision: input.revision,
  });
  const legacy = floorPlanSession(input.storage, target);
  const key = floorPlanOriginalKey(scope.instanceId, target.listingId);
  const active = () => {
    if (input.signal.aborted) throw Error('Migration cancelled.');
  };
  active();
  const raw = input.storage.getItem(key),
    retained = legacy.load();
  if (raw === null || !retained) throw Error('Historical floor-plan original unavailable.');
  const original = buildFloorPlanRecoveryOriginal(retained.command);
  const sealed = createSealedRecoveryStore(input.storage, scope, 'floor-plan', input.codec);
  try {
    await input.codec.check(input.signal);
    active();
    await sealed.retain(original, input.signal);
    active();
    const restored = await sealed.load(input.signal);
    active();
    if (JSON.stringify(restored) !== JSON.stringify(original))
      throw Error('Encrypted floor-plan readback changed.');
    if (input.storage.getItem(key) !== raw) throw Error('Historical floor-plan original changed.');
    legacy.clear(retained);
    return Object.freeze({
      policy: 'floor-plan-original-migrated-v1',
      operationId: original.operationId,
      listingId: original.listingId,
      phase: original.phase,
      recheckRequired: true,
    });
  } finally {
    sealed.dispose();
  }
}
