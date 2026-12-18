import path from 'node:path';
import { lstat, mkdir, realpath } from 'node:fs/promises';
import { isProxy } from 'node:util/types';
import {
  createDurableSyntheticStore,
  reopenDurableSyntheticStore,
  type DurableSyntheticStore,
} from './durable-store.js';
import { createSyntheticAttemptJournal, type SyntheticAttemptJournal } from './attempt-journal.js';
import {
  createSyntheticWorkerAdmission,
  reopenSyntheticWorkerAdmission,
  type SyntheticWorkerAdmission,
} from './worker-admission.js';

const roles = ['input', 'request', 'journal', 'output', 'metadata'] as const;
type Role = (typeof roles)[number];
type StoreIdentity = Readonly<{ rootDirectory: string; storeId: string }>;
export interface FloorPlanResourceIdentity {
  readonly version: 1;
  readonly rootDirectory: string;
  readonly attemptParent: string;
  readonly stores: Readonly<Record<Role, StoreIdentity>>;
  readonly worker: Readonly<{ rootDirectory: string; workerId: string }>;
}
export interface FloorPlanResources {
  readonly identity: FloorPlanResourceIdentity;
  readonly stores: readonly DurableSyntheticStore[];
  readonly inputStore: DurableSyntheticStore;
  readonly requestStore: DurableSyntheticStore;
  readonly outputStore: DurableSyntheticStore;
  readonly metadataStore: DurableSyntheticStore;
  readonly journal: SyntheticAttemptJournal;
  readonly worker: SyntheticWorkerAdmission;
  close(): Promise<void>;
}
function invalid(): never {
  throw Error('Original synthetic floor-plan resources unavailable.');
}
function data(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || isProxy(value)) invalid();
  if (![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid();
  if (Reflect.ownKeys(value).length !== keys.length) invalid();
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) invalid();
    result[key] = d.value;
  }
  return result;
}
function absolute(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !path.isAbsolute(value) ||
    path.resolve(value) !== value ||
    /[\u0000-\u001f\u007f]/u.test(value) ||
    path.parse(value).root.startsWith('\\\\')
  )
    invalid();
  return value;
}
function uuid(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
  )
    invalid();
  return value;
}
function guard() {
  if (process.env.NODE_ENV === 'production') invalid();
}
/** A caller-owned expectation, never an ownership grant read from an untrusted directory. */
export function captureFloorPlanResourceIdentity(value: unknown): FloorPlanResourceIdentity {
  guard();
  const row = data(value, ['version', 'rootDirectory', 'attemptParent', 'stores', 'worker']);
  if (row.version !== 1) invalid();
  const rootDirectory = absolute(row.rootDirectory),
    attemptParent = absolute(row.attemptParent);
  if (attemptParent !== path.join(rootDirectory, 'attempts')) invalid();
  const rawStores = data(row.stores, roles),
    stores = {} as Record<Role, StoreIdentity>;
  const paths = new Set<string>(),
    ids = new Set<string>();
  for (const role of roles) {
    const s = data(rawStores[role], ['rootDirectory', 'storeId']);
    const root = absolute(s.rootDirectory),
      storeId = uuid(s.storeId);
    if (
      path.dirname(root) !== rootDirectory ||
      !/^realtor-durable-synthetic-[a-zA-Z0-9]+$/.test(path.basename(root))
    )
      invalid();
    if (paths.has(root) || ids.has(storeId)) invalid();
    paths.add(root);
    ids.add(storeId);
    stores[role] = Object.freeze({ rootDirectory: root, storeId });
  }
  const w = data(row.worker, ['rootDirectory', 'workerId']);
  const workerId = uuid(w.workerId),
    workerRoot = absolute(w.rootDirectory);
  if (workerRoot !== path.join(rootDirectory, 'worker-' + workerId)) invalid();
  return Object.freeze({
    version: 1,
    rootDirectory,
    attemptParent,
    stores: Object.freeze(stores),
    worker: Object.freeze({ rootDirectory: workerRoot, workerId }),
  });
}
async function directory(root: string) {
  const stat = await lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (await realpath(root)) !== root) invalid();
}
function bundle(
  identity: FloorPlanResourceIdentity,
  opened: Record<Role, DurableSyntheticStore>,
  journal: SyntheticAttemptJournal,
  worker: SyntheticWorkerAdmission,
): FloorPlanResources {
  let closing: Promise<void> | undefined;
  const stores = Object.freeze(roles.map((role) => opened[role]));
  return Object.freeze({
    identity,
    stores,
    inputStore: opened.input,
    requestStore: opened.request,
    outputStore: opened.output,
    metadataStore: opened.metadata,
    journal,
    worker,
    close: () =>
      (closing ??= (async () => {
        await worker.close();
        await journal.close();
        for (const store of stores) await store.close();
      })()),
  });
}
/** Fresh resources only; the enclosing native launcher must admit its fresh owned root first. */
export async function createFloorPlanResources(parent: string): Promise<FloorPlanResources> {
  guard();
  const root = absolute(parent);
  await directory(root);
  const opened = {} as Record<Role, DurableSyntheticStore>;
  let journal: SyntheticAttemptJournal | undefined, worker: SyntheticWorkerAdmission | undefined;
  try {
    for (const role of roles) opened[role] = await createDurableSyntheticStore(root);
    const attemptParent = path.join(root, 'attempts');
    await mkdir(attemptParent, { mode: 0o700 });
    journal = await createSyntheticAttemptJournal({ store: opened.journal, attemptParent });
    worker = await createSyntheticWorkerAdmission({ parentDirectory: root, journal });
    const stores = Object.fromEntries(
      roles.map((role) => [
        role,
        { rootDirectory: opened[role].rootDirectory, storeId: opened[role].storeId },
      ]),
    );
    const identity = captureFloorPlanResourceIdentity({
      version: 1,
      rootDirectory: root,
      attemptParent,
      stores,
      worker: { rootDirectory: worker.rootDirectory, workerId: worker.workerId },
    });
    return bundle(identity, opened, journal, worker);
  } catch (error) {
    await worker?.close();
    await journal?.close();
    for (const store of Object.values(opened)) await store.close();
    throw error;
  }
}
/** Reopens existing bytes/receipts and blocked slots. Creates no directory, worker or launch ticket.
 * The enclosing owner-custody/SQL launcher remains responsible for authenticating this expectation
 * and proving prior native containment; this function does not authorize a native process restart.
 */
export async function reopenFloorPlanResources(value: unknown): Promise<FloorPlanResources> {
  const identity = captureFloorPlanResourceIdentity(value);
  await directory(identity.rootDirectory);
  const opened = {} as Record<Role, DurableSyntheticStore>;
  let journal: SyntheticAttemptJournal | undefined, worker: SyntheticWorkerAdmission | undefined;
  try {
    for (const role of roles) {
      const s = identity.stores[role];
      opened[role] = await reopenDurableSyntheticStore(s.rootDirectory, s.storeId);
    }
    journal = await createSyntheticAttemptJournal({
      store: opened.journal,
      attemptParent: identity.attemptParent,
    });
    worker = await reopenSyntheticWorkerAdmission({ ...identity.worker, journal });
    return bundle(identity, opened, journal, worker);
  } catch (error) {
    await worker?.close();
    await journal?.close();
    for (const store of Object.values(opened)) await store.close();
    throw error;
  }
}
