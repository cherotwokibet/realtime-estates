import { parseVerificationJson } from './listing-verification-wire.ts';
import { referenceCreationSession } from './reference-creation-workspace.ts';
import {
  buildReferenceCreationRecoveryOriginal,
  referenceCreationRecoveryOriginal,
} from './reference-creation-sealed-original.ts';
import {
  captureRecoveryScope,
  recoveryId,
  recoveryObject,
  type RecoveryScope,
} from './private-recovery-contract.ts';
import { createSealedRecoveryStore } from './private-recovery-store.ts';
import type { createPrivateRecoveryClient } from './private-recovery-client.ts';
import {
  validateSyntheticReferenceCreationReceipt,
  type ListingReferenceCatalogue,
} from '@realtor/domain';
type StoragePort = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'>;
function fail(): never {
  throw Error('Keep the retained reference creation.');
}
const bound = (raw: string, max: number) => {
  if (raw.length > max || new TextEncoder().encode(raw).byteLength > max) fail();
};

/** Read existing canonical entries only. Never invokes the allocating legacy entry loader. */
export function inspectLegacyReferenceCreation(storage: StoragePort, input: RecoveryScope) {
  const scope = captureRecoveryScope(input),
    key = `synthetic-reference-creation-workspace-v1:${scope.instanceId}:${scope.tenantId}:${scope.actorId}`;
  const prefix = `synthetic-reference-creation-original-v1:${scope.instanceId}:${scope.tenantId}:${scope.actorId}:`;
  const count = storage.length;
  if (!Number.isSafeInteger(count) || count < 0 || count > 4096) fail();
  for (let i = 0; i < count; i++) {
    const k = storage.key(i);
    if (typeof k !== 'string' || k.startsWith(prefix)) fail();
  }
  if (storage.length !== count) fail();
  const raw = storage.getItem(key);
  if (raw === null) return Object.freeze({ status: 'empty' as const, key, raw: null });
  bound(raw, 393216);
  const row = recoveryObject(parseVerificationJson(raw), [
    'schema',
    'instanceId',
    'tenantId',
    'actorId',
    'listingId',
    'original',
  ]);
  if (
    row.schema !== 'synthetic-reference-creation-entry-v1' ||
    Object.entries(scope).some(([k, v]) => row[k] !== v) ||
    (row.original !== null && typeof row.original !== 'string')
  )
    fail();
  const listingId = recoveryId(row.listingId),
    canonical = { schema: row.schema, ...scope, listingId, original: row.original };
  if (JSON.stringify(canonical) !== raw) fail();
  if (row.original === null)
    return Object.freeze({ status: 'target' as const, key, raw, listingId });
  const inner = row.original as string;
  bound(inner, 163840);
  const session = referenceCreationSession(
    { getItem: () => inner, setItem: fail, removeItem: fail },
    { ...scope, listingId },
  );
  const retained = session.load();
  if (!retained) fail();
  return Object.freeze({
    status: 'original' as const,
    key,
    raw,
    listingId,
    inner,
    candidate: retained.candidate,
    catalogueVersion: retained.catalogueVersion,
  });
}

/** Explicit historical migration; verify full ciphertext readback before removing the known outer slot. */
export async function migrateLegacyReferenceCreationOriginal(input: {
  policy: 'owned-synthetic-reference-creation-migration-v1';
  storage: StoragePort;
  scope: RecoveryScope;
  codec: ReturnType<typeof createPrivateRecoveryClient>;
  signal: AbortSignal;
  readCatalogue: (version: string, signal: AbortSignal) => Promise<ListingReferenceCatalogue>;
}) {
  if (input.policy !== 'owned-synthetic-reference-creation-migration-v1') fail();
  const scope = captureRecoveryScope(input.scope),
    active = () => {
      if (input.signal.aborted) fail();
    };
  const store = createSealedRecoveryStore(input.storage, scope, 'reference-creation', input.codec);
  try {
    active();
    await input.codec.check(input.signal);
    active();
    const old = inspectLegacyReferenceCreation(input.storage, scope);
    if (old.status !== 'original') fail();
    const catalogue = await input.readCatalogue(old.catalogueVersion, input.signal);
    active();
    const original = buildReferenceCreationRecoveryOriginal(old.candidate, catalogue);
    // The historical validator must not normalize a noncanonical stored command silently.
    referenceCreationSession(
      { getItem: () => old.inner, setItem: fail, removeItem: fail },
      { ...scope, listingId: old.listingId },
    ).verify(original.command);
    await store.retain(original, input.signal);
    active();
    const restored = await store.load(input.signal);
    active();
    if (JSON.stringify(restored) !== JSON.stringify(original)) fail();
    const current = inspectLegacyReferenceCreation(input.storage, scope);
    if (current.status !== 'original' || current.key !== old.key || current.raw !== old.raw) fail();
    input.storage.removeItem(old.key);
    if (input.storage.getItem(old.key) !== null) fail();
    return Object.freeze({
      policy: 'reference-creation-original-migrated-v1',
      operationId: original.operationId,
      listingId: original.listingId,
    });
  } finally {
    store.dispose();
  }
}

/** Only a confirmed exact composite receipt may retire matching target-only metadata. */
export function releaseLegacyReferenceCreationTarget(
  storage: StoragePort,
  input: RecoveryScope,
  originalInput: unknown,
  receipt: unknown,
) {
  const scope = captureRecoveryScope(input),
    original = referenceCreationRecoveryOriginal(originalInput);
  validateSyntheticReferenceCreationReceipt(
    receipt,
    original.command,
    original.catalogue,
    scope.actorId,
  );
  const old = inspectLegacyReferenceCreation(storage, scope);
  if (old.status === 'empty') return;
  if (old.status !== 'target' || old.listingId !== original.listingId) fail();
  if (storage.getItem(old.key) !== old.raw) fail();
  storage.removeItem(old.key);
  if (storage.getItem(old.key) !== null) fail();
}
