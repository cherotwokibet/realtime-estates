import {
  captureRecoveryScope,
  recoveryKind,
  recoveryCommand,
  recoveryEnvelope,
  recoveryReceipt,
  recoveryLimits,
  type RecoveryScope,
  type RecoveryKind,
} from './private-recovery-contract.ts';
import { parseVerificationJson } from './listing-verification-wire.ts';
import { createPrivateWorkspaceGuard } from './private-workspace-guard.ts';
import type { createPrivateRecoveryClient } from './private-recovery-client.ts';
import { floorPlanRecoveryOriginal } from './floor-plan-sealed-original.ts';
interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}
/** Ciphertext-only slot. Only confirmed release; no replay or plaintext fallback; retain/readback must finish before a write. */
export function createSealedRecoveryStore(
  storage: Store,
  inputScope: RecoveryScope,
  inputKind: RecoveryKind,
  codec: ReturnType<typeof createPrivateRecoveryClient>,
  onDenied: () => void = () => {},
) {
  const scope = captureRecoveryScope(inputScope),
    kind = recoveryKind(inputKind),
    key = [
      'realtor.sealed-recovery.v1',
      kind,
      scope.instanceId,
      scope.tenantId,
      scope.actorId,
    ].join(':'),
    guard = createPrivateWorkspaceGuard(onDenied);
  let busy = false;
  const decode = (raw: string | null) => {
    if (raw === null) return null;
    if (
      typeof raw !== 'string' ||
      new TextEncoder().encode(raw).byteLength > recoveryLimits(kind).wire
    )
      throw Error('Recovery record too large.');
    return recoveryEnvelope(parseVerificationJson(raw), scope, kind);
  };
  const active = async <T>(
    caller: AbortSignal | undefined,
    task: (signal: AbortSignal) => Promise<T>,
  ) => {
    if (busy) throw Error('Recovery is already pending.');
    busy = true;
    try {
      return await guard.run((signal) => {
        const combined = caller ? AbortSignal.any([signal, caller]) : signal;
        if (combined.aborted) throw Error('Recovery cancelled.');
        return task(combined);
      });
    } finally {
      busy = false;
    }
  };
  return Object.freeze({
    load(caller?: AbortSignal) {
      return active(caller, async (signal) => {
        const raw = storage.getItem(key),
          record = decode(raw);
        if (!record) return null;
        const command = recoveryCommand(kind, await codec.open(record, signal));
        if (
          signal.aborted ||
          guard.cleared ||
          storage.getItem(key) !== raw ||
          command.operationId !== record.operationId
        )
          throw Error('Recovery cancelled.');
        return command;
      });
    },
    retain(input: unknown, caller?: AbortSignal, requireEmpty = false) {
      const command = recoveryCommand(kind, input);
      return active(caller, async (signal) => {
        if (signal.aborted) throw Error('Recovery cancelled.');
        const before = storage.getItem(key),
          existing = decode(before);
        if (existing) {
          if (requireEmpty) throw Error('An original is already retained.');
          const original = recoveryCommand(kind, await codec.open(existing, signal));
          if (
            signal.aborted ||
            guard.cleared ||
            storage.getItem(key) !== before ||
            JSON.stringify(original) !== JSON.stringify(command)
          )
            throw Error('An original is already retained.');
          return existing;
        }
        const record = recoveryEnvelope(await codec.seal(command, signal), scope, kind);
        if (record.operationId !== command.operationId || signal.aborted || guard.cleared)
          throw Error('Recovery cancelled.');
        if (storage.getItem(key) !== null) throw Error('An original is already retained.');
        const raw = JSON.stringify(record);
        storage.setItem(key, raw);
        if (storage.getItem(key) !== raw) throw Error('Recovery readback unavailable.');
        return record;
      });
    },
    exportRetained(caller?: AbortSignal) {
      return active(caller, async (signal) => {
        const raw = storage.getItem(key),
          record = decode(raw);
        if (!record) throw Error('Retained original unavailable.');
        const command = recoveryCommand(kind, await codec.open(record, signal));
        if (
          signal.aborted ||
          guard.cleared ||
          storage.getItem(key) !== raw ||
          command.operationId !== record.operationId
        )
          throw Error('Recovery cancelled.');
        // Export the exact sealed original only. No key, command, release or write dispatch.
        return JSON.stringify(record);
      });
    },
    importRetained(raw: string, caller?: AbortSignal) {
      return active(caller, async (signal) => {
        const record = decode(raw);
        if (!record) throw Error('Encrypted recovery file required.');
        const before = storage.getItem(key),
          existing = decode(before);
        if (existing && JSON.stringify(existing) !== JSON.stringify(record))
          throw Error('A different original is already retained.');
        const command = recoveryCommand(kind, await codec.open(record, signal));
        if (
          signal.aborted ||
          guard.cleared ||
          storage.getItem(key) !== before ||
          command.operationId !== record.operationId
        )
          throw Error('Recovery cancelled.');
        if (before === null) {
          const canonical = JSON.stringify(record);
          storage.setItem(key, canonical);
          if (storage.getItem(key) !== canonical) throw Error('Recovery readback unavailable.');
        }
        return command;
      });
    },
    handoffFloorPlan(input: unknown, receipt: unknown, nextInput: unknown, caller?: AbortSignal) {
      if (kind !== 'floor-plan') throw Error('Floor-plan handoff unavailable.');
      const before = floorPlanRecoveryOriginal(input),
        next = floorPlanRecoveryOriginal(nextInput);
      recoveryReceipt(scope, kind, before, receipt);
      if (
        before.phase !== 'preparation' ||
        next.phase !== 'attachment' ||
        before.operationId === next.operationId ||
        before.listingId !== next.listingId ||
        before.command.revision !== next.command.revision ||
        before.command.expectedVersion !== next.command.expectedVersion ||
        before.command.requestId !== next.command.requestId
      )
        throw Error('Changed floor-plan handoff.');
      return active(caller, async (signal) => {
        const raw = storage.getItem(key),
          retained = decode(raw);
        if (!retained || raw === null) throw Error('Prepared original unavailable.');
        const check = async () => {
          const restored = floorPlanRecoveryOriginal(await codec.open(retained, signal));
          if (
            signal.aborted ||
            guard.cleared ||
            storage.getItem(key) !== raw ||
            JSON.stringify(restored) !== JSON.stringify(before)
          )
            throw Error('Prepared original changed.');
        };
        await check();
        const envelope = recoveryEnvelope(await codec.seal(next, signal), scope, kind);
        if (envelope.operationId !== next.operationId) throw Error('Attachment original changed.');
        const reopened = floorPlanRecoveryOriginal(await codec.open(envelope, signal));
        if (JSON.stringify(reopened) !== JSON.stringify(next))
          throw Error('Attachment readback changed.');
        await check();
        // One synchronous replacement: no remove, no empty slot, no rollback over a newer original.
        const replacement = JSON.stringify(envelope);
        storage.setItem(key, replacement);
        if (storage.getItem(key) !== replacement) throw Error('Attachment readback unavailable.');
        return next;
      });
    },
    releaseConfirmed(input: unknown, receipt: unknown, caller?: AbortSignal) {
      const command = recoveryCommand(kind, input),
        confirmed = recoveryReceipt(scope, kind, command, receipt);
      return active(caller, async (signal) => {
        const raw = storage.getItem(key),
          record = decode(raw);
        if (raw === null || !record || record.operationId !== command.operationId)
          throw Error('Retained original unavailable.');
        const original = recoveryCommand(kind, await codec.open(record, signal));
        if (
          signal.aborted ||
          guard.cleared ||
          JSON.stringify(original) !== JSON.stringify(command) ||
          storage.getItem(key) !== raw ||
          typeof storage.removeItem !== 'function'
        )
          throw Error('Retained original changed.');
        storage.removeItem(key);
        if (storage.getItem(key) !== null) throw Error('Confirmed original release failed.');
        return confirmed;
      });
    },
    dispose: () => guard.dispose(),
  });
}
