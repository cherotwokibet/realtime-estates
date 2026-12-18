/** Owned synthetic file-backed SQL only. No native supervisor or HTTP listener is created. */
import path from 'node:path';
import { isProxy } from 'node:util/types';
import { lstat, mkdir, open, realpath, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { reopenFloorPlanResources } from '@realtor/media/floor-plan-resources';
import { initializeOwnedFloorPlanSqlFixture } from './staff-preview.mjs';
import { createStaffRuntimePools } from './staff-runtime-pools.mjs';
import { PostgresTransactionDatabase } from '../dist/database.js';
import {
  loadOwnedFloorPlanResources,
  sealOwnedFloorPlanSqlBinding,
  loadOwnedFloorPlanSqlBinding,
} from '../../../scripts/floor-plan-resource-custody.mjs';
const policy = 'owned-floor-plan-sql-fixture-v1';
const liveSessions = new WeakMap();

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
function capsuleSnapshot(value) {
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
async function verify(db, scope, binding) {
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
  capsuleInput = capsuleSnapshot(capsuleInput);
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
        CREATE TRIGGER immutable_owned_floor_plan_owner BEFORE UPDATE OR DELETE ON app_private.owned_floor_plan_rehearsal FOR EACH ROW EXECUTE FUNCTION app_private.immutable_audit();`);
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
