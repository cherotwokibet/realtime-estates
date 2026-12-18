/** Owned synthetic SQL and explicitly selected native core. No HTTP listener is created. */
import path from 'node:path';
import { isProxy } from 'node:util/types';
import { lstat, mkdir, open, realpath, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { reopenFloorPlanResources } from '@realtor/media/floor-plan-resources';
import { initializeOwnedFloorPlanSqlFixture } from './staff-preview.mjs';
import { createStaffRuntimePools } from './staff-runtime-pools.mjs';
import { PostgresTransactionDatabase } from '../dist/database.js';
import { createSyntheticFloorPlanServices } from './floor-plan-services.mjs';
import { createWindowsSyntheticSupervisor } from '@realtor/media/windows-supervisor';
import {
  readOwnedNativeHistory,
  claimOwnedNativeRun,
  stopOwnedNativeRun,
} from './owned-floor-plan-native-ledger.mjs';
import {
  loadOwnedFloorPlanResources,
  sealOwnedFloorPlanSqlBinding,
  loadOwnedFloorPlanSqlBinding,
} from '../../../scripts/floor-plan-resource-custody.mjs';
const policy = 'owned-floor-plan-sql-fixture-v1';
const liveSessions = new WeakMap();

async function nativeOwner(state, session, operation) {
  const client = await state.pools.owner.connect();
  let began = false,
    committing = false,
    destroy = false;
  try {
    await client.query('BEGIN');
    began = true;
    await verifyOwnerBinding(client, session.scope, session.binding);
    const result = await operation(client);
    committing = true;
    await client.query('COMMIT');
    began = false;
    return result;
  } catch (error) {
    destroy = committing;
    if (began)
      try {
        await client.query('ROLLBACK');
      } catch {
        destroy = true;
      }
    throw error;
  } finally {
    client.release(destroy);
  }
}

/** Native core only. Historical files never become opaque Windows permits. */
export function admitOwnedNativeFloorPlan(session, configuration) {
  const state = liveSessions.get(session);
  if (!state || state.closing || state.nativeAdmission)
    return Promise.reject(Error('Owned native floor-plan runtime unavailable.'));
  if (
    !configuration ||
    typeof configuration !== 'object' ||
    isProxy(configuration) ||
    Object.getPrototypeOf(configuration) !== Object.prototype ||
    Reflect.ownKeys(configuration).length !== 2
  )
    return Promise.reject(Error('Invalid owned native configuration.'));
  const selected = {};
  for (const key of ['mode', 'powerShellPath']) {
    const d = Object.getOwnPropertyDescriptor(configuration, key);
    if (!d?.enumerable || !Object.hasOwn(d, 'value'))
      return Promise.reject(Error('Invalid owned native configuration.'));
    selected[key] = d.value;
  }
  if (
    selected.mode !== 'owned-native-floor-plan-core-v1' ||
    typeof selected.powerShellPath !== 'string' ||
    !path.isAbsolute(selected.powerShellPath) ||
    path.resolve(selected.powerShellPath) !== selected.powerShellPath ||
    /[\u0000-\u001f\u007f]/u.test(selected.powerShellPath) ||
    process.platform !== 'win32'
  )
    return Promise.reject(Error('Owned native core requires explicit Windows configuration.'));
  let services,
    supervisor,
    context,
    run,
    claimAttempted = false,
    finishing;
  state.nativeClose = () =>
    (finishing ??= (async () => {
      if (!claimAttempted) return;
      if (!run || !services || !supervisor) fail();
      const outcome = await services.close();
      await stopOwnedNativeRun(context, run, supervisor, outcome);
    })());
  state.nativeAdmission = (async () => {
    const exe = await lstat(selected.powerShellPath);
    if (
      !exe.isFile() ||
      exe.isSymbolicLink() ||
      exe.nlink !== 1 ||
      (await realpath(selected.powerShellPath)) !== selected.powerShellPath ||
      !/^(?:pwsh|powershell)\.exe$/i.test(path.basename(selected.powerShellPath))
    )
      fail();
    if (!state.admission) await admitOwnedFloorPlanResources(session);
    else await state.admission;
    const runtime = state.databaseAdmission
      ? await state.databaseAdmission
      : await admitOwnedFloorPlanRuntimeDatabase(session);
    if (state.closing) fail();
    context = {
      input: state.input,
      env: state.env,
      options: state.options,
      scope: session.scope,
      binding: session.binding,
      resources: state.resources,
      owner: (operation) => nativeOwner(state, session, operation),
    };
    const head = await readOwnedNativeHistory(context);
    claimAttempted = true;
    run = await claimOwnedNativeRun(context, head);
    // Recheck current authority after the asynchronous protected claim writes.
    await context.owner((q) => verify(q, session.scope, session.binding));
    supervisor = await createWindowsSyntheticSupervisor({
      powerShellPath: selected.powerShellPath,
      attemptParent: state.resources.identity.attemptParent,
      ownerRunId: run.record.runId,
    });
    services = await createSyntheticFloorPlanServices({
      tenantId: id(1),
      database: runtime.database,
      mediaPool: runtime.mediaPool,
      resources: state.resources,
      supervisor,
    });
    const guard = (ctx) => {
      if (
        state.closing ||
        !ctx ||
        typeof ctx !== 'object' ||
        isProxy(ctx) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(ctx))
      )
        fail();
      const captured = {};
      for (const key of ['tenantId', 'actorId', 'correlationId']) {
        const d = Object.getOwnPropertyDescriptor(ctx, key);
        if (d && (!Object.hasOwn(d, 'value') || !d.enumerable)) fail();
        captured[key] = d?.value;
      }
      if (captured.tenantId !== id(1) || captured.actorId !== session.scope.actorId) fail();
      if (captured.correlationId === undefined) captured.correlationId = randomUUID();
      if (
        typeof captured.correlationId !== 'string' ||
        captured.correlationId.length < 1 ||
        captured.correlationId.length > 200 ||
        /[\u0000-\u001f\u007f]/u.test(captured.correlationId)
      )
        fail();
      return Object.freeze(captured);
    };
    return Object.freeze({
      policy: 'owned-native-floor-plan-core-v1',
      runId: run.record.runId,
      sequence: run.record.sequence,
      prepare: (ctx, ...args) => {
        return services.prepare(guard(ctx), ...args);
      },
      recover: (ctx, ...args) => {
        return services.recover(guard(ctx), ...args);
      },
      readImage: (ctx, ...args) => {
        return services.readImage(guard(ctx), ...args);
      },
      database: Object.freeze({
        transaction: (ctx, operation) => {
          return runtime.database.transaction(guard(ctx), operation);
        },
      }),
      close: () => session.close(),
    });
  })();
  state.nativeAdmission.catch(() => {});
  return state.nativeAdmission;
}

/** Fixed restricted runtime connections, with owner verification on the same queue.
 * Only this module retains the privileged owner pool. No native process is admitted.
 */
export function admitOwnedFloorPlanRuntimeDatabase(session) {
  const state = liveSessions.get(session);
  if (!state || state.closing || !state.admission || state.databaseAdmission)
    return Promise.reject(Error('Owned floor-plan runtime database unavailable.'));
  state.databaseAdmission = (async () => {
    await state.admission;
    if (state.closing) fail();
    const pools = createStaffRuntimePools(session.db, true, false, 'owned-floor-plan-pools-v1');
    state.pools = pools;
    state.verify = async () => {
      if (state.closing) fail();
      const client = await pools.owner.connect();
      let unsafe = false;
      try {
        return await verify(client, session.scope, session.binding);
      } catch (error) {
        unsafe = true;
        throw error;
      } finally {
        client.release(unsafe);
      }
    };
    await state.verify();
    const database = new PostgresTransactionDatabase(pools.api);
    await database.checkConnection();
    return Object.freeze({
      policy: 'owned-floor-plan-runtime-database-v1',
      database,
      mediaPool: pools.media,
      revalidate: () => state.verify(),
      close: () => session.close(),
    });
  })();
  state.databaseAdmission.catch(() => {});
  return state.databaseAdmission;
}

/** Original-session admission only. This is not permission to restart native work.
 * The SQL lock remains held until all admitted resources have drained successfully.
 */
export function admitOwnedFloorPlanResources(session) {
  const state = liveSessions.get(session);
  if (!state || state.closing || state.admission)
    return Promise.reject(Error('Owned floor-plan resource admission unavailable.'));
  // Fence concurrent admission synchronously, before custody or filesystem I/O.
  state.admission = (async () => {
    await state.verify();
    const loaded = await loadOwnedFloorPlanResources(state.input, state.env, state.options);
    if (loaded.resourceDigest !== session.binding.resourceDigest) fail();
    const resources = await reopenFloorPlanResources(loaded.identity);
    state.resources = resources;
    if ((await resources.worker.inspect()).state !== 'idle') fail();
    await state.verify();
    let closing;
    // Never export worker/store handles as a native launch grant. A later runtime
    // must independently admit prior containment and assemble its own supervisor.
    return Object.freeze({
      policy: 'owned-floor-plan-resource-admission-v1',
      identity: resources.identity,
      databaseId: session.binding.databaseId,
      resourceDigest: loaded.resourceDigest,
      close: () => (closing ??= resources.close()),
    });
  })();
  // Keep a rejected attempt fenced. Its retained resources still belong to this
  // SQL session and must be drained before releasing the SQL ownership lock.
  state.admission.catch(() => {});
  return state.admission;
}
export function snapshotOwnedFloorPlanCapsule(value) {
  const keys = [
    'file',
    'custodyFile',
    'custodyId',
    'tenantSlug',
    'actorId',
    'listingId',
    'revision',
    'nativeRoot',
  ];
  if (
    !value ||
    typeof value !== 'object' ||
    isProxy(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== keys.length
  )
    fail();
  const out = {};
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail();
    out[key] = d.value;
  }
  return Object.freeze(out);
}
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const fail = () => {
  throw Error('Original owned floor-plan SQL unavailable.');
};
async function absent(file) {
  try {
    await lstat(file);
  } catch (e) {
    if (e.code === 'ENOENT') return;
    throw e;
  }
  fail();
}
async function directory(file) {
  const s = await lstat(file);
  if (!s.isDirectory() || s.isSymbolicLink() || (await realpath(file)) !== file) fail();
  return s;
}
async function pgOriginal(root) {
  await directory(root);
  const p = path.join(root, 'PG_VERSION'),
    s = await lstat(p);
  if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1 || s.size < 1 || s.size > 32) fail();
}
async function acquire(parent) {
  const file = path.join(parent, 'floor-plan-sql.lock'),
    handle = await open(file, 'wx+', 0o600),
    identity = await handle.stat(),
    nonce = randomUUID();
  try {
    await handle.writeFile(JSON.stringify({ policy, nonce }) + '\n');
    await handle.sync();
  } catch (e) {
    await handle.close();
    throw e;
  }
  let closed = false;
  return async () => {
    if (closed) return;
    const s = await lstat(file),
      current = await handle.stat();
    if (
      !s.isFile() ||
      s.isSymbolicLink() ||
      s.nlink !== 1 ||
      s.dev !== identity.dev ||
      s.ino !== identity.ino ||
      current.dev !== identity.dev ||
      current.ino !== identity.ino
    )
      fail();
    const bytes = Buffer.alloc(256),
      observed = await handle.read(bytes, 0, bytes.length, 0);
    if (
      bytes.subarray(0, observed.bytesRead).toString('utf8') !==
      JSON.stringify({ policy, nonce }) + '\n'
    )
      fail();
    await handle.close();
    await unlink(file);
    closed = true;
  };
}
async function verifyOwnerBinding(db, scope, binding) {
  const expected = {
    policy,
    custody_id: scope.custodyId,
    tenant_id: id(1),
    actor_id: scope.actorId,
    instance_id: scope.instanceId,
    listing_id: scope.listingId,
    revision: scope.revision,
    database_id: binding.databaseId,
    resource_digest: binding.resourceDigest,
  };
  const rows = (await db.query('SELECT * FROM app_private.owned_floor_plan_rehearsal')).rows;
  if (rows.length !== 1 || Object.keys(expected).some((k) => rows[0][k] !== expected[k])) fail();
}
async function verify(db, scope, binding) {
  await verifyOwnerBinding(db, scope, binding);
  const access = (
    await db.query(
      `SELECT r.version::text AS version,r.synthetic_reference_operation::text AS adoption
    FROM app_private.listing_revisions r JOIN app_private.listings l ON l.tenant_id=r.tenant_id AND l.id=r.listing_id
    JOIN app_private.memberships m ON m.tenant_id=l.tenant_id AND m.user_id=$2 JOIN app_private.tenants t ON t.id=l.tenant_id
    WHERE l.tenant_id=$1 AND l.id=$3 AND r.revision_no=$4 AND t.enabled AND m.active AND m.revoked_at IS NULL
    AND (m.role='admin' OR (m.role='agent' AND l.assigned_agent_id=m.user_id)) AND l.publication_status<>'archived'
    AND r.state='draft' AND r.synthetic_reference_operation IS NOT NULL AND r.synthetic_reference_attributes IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM app_private.listing_revisions later WHERE later.tenant_id=r.tenant_id AND later.listing_id=r.listing_id AND later.revision_no>r.revision_no)`,
      [id(1), scope.actorId, scope.listingId, scope.revision],
    )
  ).rows;
  if (access.length !== 1) fail();
  const candidate = (
    await db.query(
      "SELECT to_regclass('app_private.synthetic_floor_plan_registrations') IS NOT NULL AS present",
    )
  ).rows[0];
  if (!candidate?.present) fail();
  return Object.freeze(access[0]);
}
/** Explicit initialize/resume selection. Resume has no call path to bootstrap or migrations. */
export async function openOwnedFloorPlanSql(
  { mode, capsuleInput, initialize },
  env = process.env,
  options,
) {
  if (mode !== policy || typeof initialize !== 'boolean') fail();
  capsuleInput = snapshotOwnedFloorPlanCapsule(capsuleInput);
  const resources = await loadOwnedFloorPlanResources(capsuleInput, env, options),
    scope = resources.scope;
  if (
    scope.tenantSlug !== 'realtime-estates' ||
    ![id(10), id(11)].includes(scope.actorId) ||
    scope.listingId !== id(400) ||
    scope.revision !== 1
  )
    fail();
  const parent = path.dirname(scope.nativeRoot),
    databaseDirectory = path.join(parent, 'floor-plan-pgdata'),
    sqlFile = path.join(parent, 'floor-plan-sql.sealed.json'),
    sqlInput = { ...capsuleInput, file: sqlFile };
  await directory(parent);
  let binding;
  if (initialize) {
    await absent(databaseDirectory);
    await absent(sqlFile);
    binding = Object.freeze({
      version: 1,
      databaseId: randomUUID(),
      databaseDirectory,
      resourceDigest: resources.resourceDigest,
    });
  } else {
    binding = (await loadOwnedFloorPlanSqlBinding(sqlInput, env, options)).binding;
    await pgOriginal(binding.databaseDirectory);
  }
  const release = await acquire(parent);
  let db, closing;
  try {
    if (initialize) {
      await absent(databaseDirectory);
      await absent(sqlFile);
      await mkdir(databaseDirectory, { mode: 0o700 });
    } else await pgOriginal(databaseDirectory);
    db = new PGlite(databaseDirectory);
    if (initialize) {
      await initializeOwnedFloorPlanSqlFixture(
        db,
        'owned-floor-plan-sql-bootstrap-v1',
        scope.actorId,
      );
      await db.exec(`CREATE TABLE app_private.owned_floor_plan_rehearsal(policy text PRIMARY KEY,custody_id uuid NOT NULL,tenant_id uuid NOT NULL,actor_id uuid NOT NULL,instance_id uuid NOT NULL,listing_id uuid NOT NULL,revision integer NOT NULL,database_id uuid NOT NULL,resource_digest text NOT NULL);
        REVOKE ALL ON app_private.owned_floor_plan_rehearsal FROM PUBLIC,api_runtime,media_coordinator;
        CREATE TRIGGER immutable_owned_floor_plan_owner BEFORE UPDATE OR DELETE ON app_private.owned_floor_plan_rehearsal FOR EACH ROW EXECUTE FUNCTION app_private.immutable_audit();
        CREATE TABLE app_private.owned_floor_plan_native_runs(sequence bigint PRIMARY KEY CHECK(sequence BETWEEN 1 AND 32),run_id uuid UNIQUE NOT NULL,previous_run_id uuid REFERENCES app_private.owned_floor_plan_native_runs(run_id),claim_digest text NOT NULL CHECK(claim_digest ~ '^[0-9a-f]{64}$'));
        CREATE TABLE app_private.owned_floor_plan_native_stops(run_id uuid PRIMARY KEY REFERENCES app_private.owned_floor_plan_native_runs(run_id),stop_digest text NOT NULL CHECK(stop_digest ~ '^[0-9a-f]{64}$'));
        REVOKE ALL ON app_private.owned_floor_plan_native_runs,app_private.owned_floor_plan_native_stops FROM PUBLIC,api_runtime,media_coordinator;
        CREATE TRIGGER immutable_owned_native_run BEFORE UPDATE OR DELETE ON app_private.owned_floor_plan_native_runs FOR EACH ROW EXECUTE FUNCTION app_private.immutable_audit();
        CREATE TRIGGER immutable_owned_native_stop BEFORE UPDATE OR DELETE ON app_private.owned_floor_plan_native_stops FOR EACH ROW EXECUTE FUNCTION app_private.immutable_audit();`);
      await db.query(
        'INSERT INTO app_private.owned_floor_plan_rehearsal VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [
          policy,
          scope.custodyId,
          id(1),
          scope.actorId,
          scope.instanceId,
          scope.listingId,
          scope.revision,
          binding.databaseId,
          binding.resourceDigest,
        ],
      );
    }
    const current = await verify(db, scope, binding);
    if (initialize) {
      await db.close();
      db = null;
      await pgOriginal(databaseDirectory);
      await sealOwnedFloorPlanSqlBinding(sqlInput, binding, env, options);
      db = new PGlite(databaseDirectory);
      await verify(db, scope, binding);
    }
    const state = {
      input: capsuleInput,
      env: Object.freeze({ ...env }),
      options,
      closing: false,
      admission: null,
      resources: null,
      databaseAdmission: null,
      pools: null,
      nativeAdmission: null,
      nativeClose: null,
      verify: () => verify(db, scope, binding),
    };
    const session = Object.freeze({
      policy,
      scope,
      binding,
      current,
      // Explicit privileged fixture handle, never exported by HTTP or a production runtime.
      db,
      close: () =>
        (closing ??= (async () => {
          state.closing = true;
          // Admission failure is not containment evidence. Drain the resources
          // actually opened by this original session, including a blocked slot.
          await state.admission?.catch(() => {});
          await state.databaseAdmission?.catch(() => {});
          await state.nativeAdmission?.catch(() => {});
          await state.nativeClose?.();
          await state.resources?.close();
          await state.pools?.close();
          await db.close();
          await release();
        })()),
    });
    liveSessions.set(session, state);
    return session;
  } catch (e) {
    try {
      await db?.close();
    } finally {
      await release();
    }
    throw e;
  }
}
