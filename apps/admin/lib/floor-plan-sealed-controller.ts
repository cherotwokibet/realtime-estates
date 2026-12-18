import { ApiClientError } from '@realtor/api-client';
import {
  buildFloorPlanRecoveryOriginal,
  floorPlanRecoveryOriginal,
  type FloorPlanRecoveryOriginal,
} from './floor-plan-sealed-original.ts';
import { createSealedRecoveryStore } from './private-recovery-store.ts';
import { createPrivateWorkspaceGuard } from './private-workspace-guard.ts';
import { recoveryReceipt, recoveryEnvelope, recoveryLimits } from './private-recovery-contract.ts';
import { parseVerificationJson } from './listing-verification-wire.ts';
import type { createPrivateRecoveryClient } from './private-recovery-client.ts';
import { captureFloorPlanSource } from './floor-plan-client.ts';
import {
  captureVideoScope,
  videoSession,
  type VideoScope,
  type VideoStore,
} from './listing-video-session.ts';
import { referenceDraftSession } from './reference-draft-workspace.ts';
import { referenceModerationSession } from './reference-moderation-workspace.ts';
import { assertFloorPlanClear, floorPlanOriginalKey } from './floor-plan-original-key.ts';
import { migrateLegacyFloorPlanOriginal } from './floor-plan-sealed-migration.ts';
import type { FloorPlanClient, FloorPlanCommand, FloorPlanReceipt } from './floor-plan-session.ts';
import type { FloorPlanAttachmentCommand } from '@realtor/domain';

export interface FloorPlanRecoveryAttempt {
  readonly command: FloorPlanCommand;
  readonly status: 'prepared' | 'sending' | 'uncertain' | 'resolved';
  readonly receipt: FloorPlanReceipt | null;
  readonly canClear: boolean;
  readonly retained: boolean;
  send(source?: Uint8Array, signal?: AbortSignal): Promise<FloorPlanReceipt>;
  recover(signal?: AbortSignal): Promise<FloorPlanReceipt>;
  retryAttachment(signal?: AbortSignal): Promise<FloorPlanReceipt>;
  handoff(
    next: FloorPlanAttachmentCommand,
    signal?: AbortSignal,
  ): Promise<FloorPlanRecoveryAttempt>;
  clear(signal?: AbortSignal): Promise<void>;
  exportRetained(signal?: AbortSignal): Promise<string>;
  dispose(): void;
}
type Codec = ReturnType<typeof createPrivateRecoveryClient>;
export async function importSealedFloorPlan(
  storage: VideoStore,
  input: VideoScope,
  codec: Codec,
  client: FloorPlanClient,
  raw: string,
  signal: AbortSignal,
  onDenied: () => void = () => {},
) {
  const scope = captureVideoScope(input),
    actor = actorScope(scope);
  if (new TextEncoder().encode(raw).byteLength > recoveryLimits('floor-plan').wire)
    throw Error('Bounded encrypted file required.');
  dependencies(storage, scope);
  const envelope = recoveryEnvelope(parseVerificationJson(raw), actor, 'floor-plan');
  target(floorPlanRecoveryOriginal(await codec.open(envelope, signal)), scope);
  if (signal.aborted) throw Error('Cancelled.');
  const store = createSealedRecoveryStore(storage, actor, 'floor-plan', codec, onDenied);
  try {
    const original = target(
      floorPlanRecoveryOriginal(await store.importRetained(raw, signal)),
      scope,
    );
    if (signal.aborted) throw Error('Cancelled.');
    return attempt(storage, scope, codec, client, original, true, false, onDenied);
  } finally {
    store.dispose();
  }
}
const actorScope = (scope: VideoScope) => ({
  instanceId: scope.instanceId,
  tenantId: scope.tenantId,
  actorId: scope.actorId,
});
/** The caller verifies its own encrypted floor slot separately; every other original still blocks writes. */
function dependencies(storage: VideoStore, scope: VideoScope) {
  assertFloorPlanClear(storage, scope.instanceId, scope.listingId);
  const { revision, ...draft } = scope;
  if (
    videoSession(storage, scope).load() ||
    referenceDraftSession(storage, draft).load() ||
    referenceModerationSession(storage, scope, 'author').load() ||
    referenceModerationSession(storage, scope, 'review').load()
  )
    throw Error('Finish other retained originals first.');
  for (const kind of ['reference-draft', 'reference-transition'])
    if (
      storage.getItem(
        ['realtor.sealed-recovery.v1', kind, scope.instanceId, scope.tenantId, scope.actorId].join(
          ':',
        ),
      ) !== null
    )
      throw Error('Finish other encrypted originals first.');
}
function target(original: FloorPlanRecoveryOriginal, scope: VideoScope) {
  if (original.listingId !== scope.listingId || original.command.revision !== scope.revision)
    throw Error('A different floor-plan original is retained.');
  return original;
}
export function reviewSealedFloorPlan(
  storage: VideoStore,
  input: VideoScope,
  codec: Codec,
  client: FloorPlanClient,
  command: FloorPlanCommand,
  onDenied: () => void = () => {},
) {
  const scope = captureVideoScope(input),
    original = target(buildFloorPlanRecoveryOriginal(command), scope);
  dependencies(storage, scope);
  if (
    storage.getItem(
      [
        'realtor.sealed-recovery.v1',
        'floor-plan',
        scope.instanceId,
        scope.tenantId,
        scope.actorId,
      ].join(':'),
    ) !== null
  )
    throw Error('A floor-plan original is already retained.');
  return attempt(storage, scope, codec, client, original, false, true, onDenied);
}
export async function restoreSealedFloorPlan(
  storage: VideoStore,
  input: VideoScope,
  codec: Codec,
  client: FloorPlanClient,
  signal: AbortSignal,
  onDenied: () => void = () => {},
) {
  const scope = captureVideoScope(input),
    actor = actorScope(scope);
  await codec.check(signal);
  if (signal.aborted) throw Error('Cancelled.');
  if (storage.getItem(floorPlanOriginalKey(scope.instanceId, scope.listingId)) !== null)
    await migrateLegacyFloorPlanOriginal({
      policy: 'owned-synthetic-floor-plan-migration-v1',
      storage,
      scope: actor,
      listingId: scope.listingId,
      revision: scope.revision,
      codec,
      signal,
    });
  const store = createSealedRecoveryStore(storage, actor, 'floor-plan', codec, onDenied);
  try {
    const original = await store.load(signal);
    if (signal.aborted) throw Error('Cancelled.');
    if (!original) {
      dependencies(storage, scope);
      return null;
    }
    return attempt(
      storage,
      scope,
      codec,
      client,
      target(floorPlanRecoveryOriginal(original), scope),
      true,
      false,
      onDenied,
    );
  } finally {
    store.dispose();
  }
}
function attempt(
  storage: VideoStore,
  scope: VideoScope,
  codec: Codec,
  client: FloorPlanClient,
  original: FloorPlanRecoveryOriginal,
  initialRetained: boolean,
  initialSend: boolean,
  onDenied: () => void,
): FloorPlanRecoveryAttempt {
  const actor = actorScope(scope),
    guard = createPrivateWorkspaceGuard(onDenied),
    store = createSealedRecoveryStore(storage, actor, 'floor-plan', codec, onDenied);
  let retained = initialRetained,
    canSend = initialSend,
    status: 'prepared' | 'sending' | 'uncertain' | 'resolved' = initialSend
      ? 'prepared'
      : 'uncertain',
    settled: FloorPlanReceipt | null = null,
    busy = false;
  const active = (signal: AbortSignal) => {
    if (signal.aborted || guard.cleared) throw Error('Recovery cancelled.');
  };
  const exact = async (signal: AbortSignal) => {
    const restored = await store.load(signal);
    active(signal);
    if (JSON.stringify(restored) !== JSON.stringify(original))
      throw Error('Retained original changed.');
  };
  const run = <T>(caller: AbortSignal | undefined, task: (signal: AbortSignal) => Promise<T>) => {
    if (busy) return Promise.reject(Error('Recovery is already pending.'));
    busy = true;
    return guard
      .run((signal) => task(caller ? AbortSignal.any([signal, caller]) : signal))
      .finally(() => {
        busy = false;
      });
  };
  const dispose = () => {
    guard.dispose();
    store.dispose();
    settled = null;
    canSend = false;
  };
  async function dispatch(
    mode: 'send' | 'recover' | 'retry-attachment',
    source: Uint8Array | undefined,
    caller?: AbortSignal,
  ) {
    const recover = mode !== 'send';
    if (mode === 'retry-attachment' && original.phase !== 'attachment')
      throw Error('Only the retained attachment can be retried.');
    if (recover ? status !== 'uncertain' : status !== 'prepared' || !canSend)
      throw Error('Original cannot be replayed.');
    // Capture the exact selected bytes before any asynchronous retention or authority check.
    const bytes =
      !recover && original.phase === 'preparation' ? captureFloorPlanSource(source) : undefined;
    return run(caller, async (signal) => {
      active(signal);
      try {
        await codec.check(signal);
        active(signal);
        if (!retained) {
          dependencies(storage, scope);
          retained = true;
          await store.retain(original, signal, true);
        }
        await exact(signal);
        if (!recover) dependencies(storage, scope);
        active(signal);
        status = 'sending';
        canSend = false;
        const c = original.command;
        let raw: FloorPlanReceipt;
        if (
          mode === 'retry-attachment' &&
          c.policy === 'synthetic-floor-plan-attachment-command-v1'
        ) {
          try {
            raw = await client.recoverAttachment(c, signal);
          } catch (error) {
            if (!(error instanceof ApiClientError) || error.kind !== 'HTTP' || error.status !== 404)
              throw error;
            // Absence never releases or replaces an original. The user explicitly requests
            // an idempotent retry; current authority, exact ciphertext and reciprocal locks
            // are checked again, and the BFF enforces editable state and expected version.
            active(signal);
            await exact(signal);
            dependencies(storage, scope);
            active(signal);
            raw = await client.attach(c, signal);
          }
        } else
          raw = await (c.policy === 'synthetic-floor-plan-preparation-command-v1'
            ? recover
              ? client.recoverPreparation(c, signal)
              : client.prepare(c, bytes!, signal)
            : recover
              ? client.recoverAttachment(c, signal)
              : client.attach(c, signal));
        active(signal);
        const receipt = recoveryReceipt(actor, 'floor-plan', original, raw) as FloorPlanReceipt;
        await exact(signal);
        active(signal);
        settled = receipt;
        status = 'resolved';
        return receipt;
      } catch (error) {
        status = retained ? 'uncertain' : 'prepared';
        settled = null;
        throw error;
      }
    });
  }
  return Object.freeze({
    command: original.command,
    get status() {
      return status;
    },
    get receipt() {
      return guard.cleared ? null : settled;
    },
    get canClear() {
      return !guard.cleared && (status === 'resolved' || (status === 'prepared' && !retained));
    },
    get retained() {
      return retained;
    },
    send: (source?: Uint8Array, signal?: AbortSignal) => dispatch('send', source, signal),
    recover: (signal?: AbortSignal) => dispatch('recover', undefined, signal),
    retryAttachment: (signal?: AbortSignal) => dispatch('retry-attachment', undefined, signal),
    handoff(next: FloorPlanAttachmentCommand, caller?: AbortSignal) {
      return run(caller, async (signal) => {
        active(signal);
        if (status !== 'resolved' || !settled || original.phase !== 'preparation')
          throw Error('Prepared receipt required.');
        dependencies(storage, scope);
        try {
          const replacement = await store.handoffFloorPlan(
            original,
            settled,
            buildFloorPlanRecoveryOriginal(next),
            signal,
          );
          active(signal);
          const result = attempt(storage, scope, codec, client, replacement, true, true, onDenied);
          return result;
        } catch (error) {
          canSend = false;
          status = 'uncertain';
          settled = null;
          throw error;
        }
      }).then((result) => {
        dispose();
        return result;
      });
    },
    clear(caller?: AbortSignal) {
      return run(caller, async (signal) => {
        active(signal);
        if (status === 'prepared' && !retained) return;
        if (status !== 'resolved' || !settled) throw Error('Exact confirmation required.');
        await store.releaseConfirmed(original, settled, signal);
        active(signal);
      }).then(dispose);
    },
    exportRetained: (signal?: AbortSignal) => run(signal, (s) => store.exportRetained(s)),
    dispose,
  });
}
