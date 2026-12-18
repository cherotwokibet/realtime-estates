import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID, createHash, createCipheriv, createDecipheriv } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import {
  createFloorPlanResources,
  reopenFloorPlanResources,
} from '@realtor/media/floor-plan-resources';
import { createSyntheticRecoveryCustody } from '../../../scripts/private-recovery-custody.mjs';
import { sealOwnedFloorPlanResources } from '../../../scripts/floor-plan-resource-custody.mjs';
import { openOwnedFloorPlanSql, admitOwnedFloorPlanResources } from './owned-floor-plan-sql.mjs';
import { asActor } from '../../../database/tests/public-media-fixtures.mjs';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const mode = {
  NODE_ENV: 'development',
  PRIVATE_RECOVERY_CUSTODY_MODE: 'synthetic-windows-owner-v1',
};
function protection() {
  const key = randomBytes(32);
  return {
    testPolicy: 'owned-disposable-fixture-v1',
    testProtection: {
      name: 'owned-disposable-test-v1',
      async protect(b) {
        const iv = randomBytes(12),
          c = createCipheriv('aes-256-gcm', key, iv),
          data = Buffer.concat([c.update(b), c.final()]);
        return Buffer.concat([iv, c.getAuthTag(), data]);
      },
      async open(b) {
        const c = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
        c.setAuthTag(b.subarray(12, 28));
        return Buffer.concat([c.update(b.subarray(28)), c.final()]);
      },
    },
  };
}
async function fixture(t, actual = false, actorId = id(11)) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'realtor-owned-floor558-')),
    nativeRoot = path.join(root, 'native-floor-plan');
  await mkdir(nativeRoot);
  const r = await createFloorPlanResources(nativeRoot),
    options = actual ? undefined : protection(),
    custodyFile = path.join(root, 'custody.json'),
    owner = await createSyntheticRecoveryCustody(custodyFile, 'realtime-estates', mode, options),
    opened = [];
  t.after(async () => {
    for (const db of opened.reverse()) await db.close();
    await r.close();
    await rm(root, { recursive: true });
  });
  const capsuleInput = {
    file: path.join(root, 'floor-plan-resources.sealed.json'),
    custodyFile,
    custodyId: owner.custodyId,
    tenantSlug: 'realtime-estates',
    actorId,
    listingId: id(400),
    revision: 1,
    nativeRoot,
  };
  await r.close();
  await sealOwnedFloorPlanResources(capsuleInput, r.identity, mode, options);
  return {
    root,
    identity: r.identity,
    capsuleInput,
    options,
    async open(initialize = false, overrides = {}) {
      const x = await openOwnedFloorPlanSql(
        { mode: 'owned-floor-plan-sql-fixture-v1', capsuleInput, initialize, ...overrides },
        mode,
        options,
      );
      opened.push(x);
      return x;
    },
  };
}
async function tree(root) {
  const out = {};
  async function visit(dir) {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name),
        name = path.relative(root, f);
      if (e.isDirectory()) {
        out[name] = 'directory';
        await visit(f);
      } else
        out[name] = createHash('sha256')
          .update(await readFile(f))
          .digest('hex');
    }
  }
  await visit(root);
  return out;
}
async function facts(db) {
  return (
    await db.query(
      `SELECT (SELECT count(*)::int FROM app_private.audit_events) AS audit,(SELECT count(*)::int FROM app_private.synthetic_floor_plan_registrations) AS registrations,(SELECT count(*)::int FROM app_private.synthetic_reference_draft_receipts) AS drafts,(SELECT version::text FROM app_private.synthetic_reference_catalogue_current WHERE singleton) AS catalogue`,
    )
  ).rows[0];
}
test('exclusive owned SQL initialization shares the maintained guarded bootstrap; resume preserves original identities, adoption and business facts', async (t) => {
  const f = await fixture(t),
    first = await f.open(true),
    before = await facts(first.db),
    current = first.current,
    binding = first.binding;
  assert.equal(current.version, '3');
  assert.ok(current.adoption);
  await first.close();
  const next = await f.open();
  assert.deepEqual(next.binding, binding);
  assert.deepEqual(next.current, current);
  assert.deepEqual(await facts(next.db), before);
  await assert.rejects(f.open(true));
});
test('concurrent adoption refuses while the original SQL handle owns its lock and concurrent close releases only once', async (t) => {
  const f = await fixture(t),
    first = await f.open(true),
    before = await facts(first.db);
  await assert.rejects(f.open());
  assert.deepEqual(await facts(first.db), before);
  await Promise.all([first.close(), first.close()]);
  const next = await f.open();
  assert.equal(next.binding.databaseId, first.binding.databaseId);
});
test('missing PG_VERSION, database directory, SQL capsule or resource capsule never creates replacement state', async (t) => {
  const f = await fixture(t),
    first = await f.open(true);
  await first.close();
  for (const file of [
    path.join(first.binding.databaseDirectory, 'PG_VERSION'),
    first.binding.databaseDirectory,
    path.join(f.root, 'floor-plan-sql.sealed.json'),
    f.capsuleInput.file,
  ]) {
    const retained = file + '-retained';
    await rename(file, retained);
    const before = await tree(f.root);
    await assert.rejects(f.open());
    assert.deepEqual(await tree(f.root), before);
    await rename(retained, file);
  }
});
test('wrong owner scope and unsupported mode refuse before any database or lock mutation', async (t) => {
  const f = await fixture(t),
    first = await f.open(true);
  await first.close();
  const before = await tree(f.root);
  for (const value of [
    { mode: 'implicit' },
    { initialize: undefined },
    { capsuleInput: { ...f.capsuleInput, actorId: id(10) } },
    { capsuleInput: { ...f.capsuleInput, custodyId: randomUUID() } },
    { capsuleInput: { ...f.capsuleInput, listingId: id(401) } },
  ])
    await assert.rejects(f.open(false, value));
  assert.deepEqual(await tree(f.root), before);
});
test('foreign original database is refused by its immutable protected owner binding and is never reseeded', async (t) => {
  const a = await fixture(t),
    b = await fixture(t),
    x = await a.open(true),
    y = await b.open(true);
  await x.close();
  await y.close();
  const retained = x.binding.databaseDirectory + '-original';
  await rename(x.binding.databaseDirectory, retained);
  await rename(y.binding.databaseDirectory, x.binding.databaseDirectory);
  try {
    await assert.rejects(a.open());
    const raw = new PGlite(x.binding.databaseDirectory);
    try {
      assert.equal(
        (await raw.query('SELECT database_id FROM app_private.owned_floor_plan_rehearsal')).rows[0]
          .database_id,
        y.binding.databaseId,
      );
    } finally {
      await raw.close();
    }
  } finally {
    await rename(x.binding.databaseDirectory, y.binding.databaseDirectory);
    await rename(retained, x.binding.databaseDirectory);
  }
});
test('current membership and assignment denial remain denied on resume instead of restoring seeded authority', async (t) => {
  const f = await fixture(t),
    first = await f.open(true),
    before = await facts(first.db);
  await first.db.query(
    'UPDATE app_private.memberships SET active=false,revoked_at=now() WHERE tenant_id=$1 AND user_id=$2',
    [id(1), id(11)],
  );
  await first.close();
  await assert.rejects(f.open());
  const raw = new PGlite(first.binding.databaseDirectory);
  try {
    assert.equal(
      (
        await raw.query(
          'SELECT active FROM app_private.memberships WHERE tenant_id=$1 AND user_id=$2',
          [id(1), id(11)],
        )
      ).rows[0].active,
      false,
    );
    assert.deepEqual(await facts(raw), before);
    await raw.query(
      'UPDATE app_private.memberships SET active=true,revoked_at=NULL WHERE tenant_id=$1 AND user_id=$2',
      [id(1), id(11)],
    );
    await raw.query(
      'UPDATE app_private.listings SET assigned_agent_id=$1 WHERE tenant_id=$2 AND id=$3',
      [id(12), id(1), id(400)],
    );
  } finally {
    await raw.close();
  }
  await assert.rejects(f.open());
});
test('owner sentinel rejects UPDATE/DELETE and is unavailable to api_runtime', async (t) => {
  const f = await fixture(t),
    x = await f.open(true);
  await assert.rejects(x.db.exec('DELETE FROM app_private.owned_floor_plan_rehearsal'));
  await assert.rejects(x.db.exec('UPDATE app_private.owned_floor_plan_rehearsal SET revision=2'));
  await x.db.exec('SET ROLE api_runtime');
  try {
    await assert.rejects(x.db.exec('SELECT * FROM app_private.owned_floor_plan_rehearsal'));
  } finally {
    await x.db.exec('RESET ROLE');
  }
});
test('admin ownership uses the same protected SQL identity while preserving a separately assigned agent', async (t) => {
  const f = await fixture(t, false, id(10)),
    first = await f.open(true);
  assert.equal(first.scope.actorId, id(10));
  assert.equal(
    (
      await first.db.query(
        'SELECT assigned_agent_id FROM app_private.listings WHERE tenant_id=$1 AND id=$2',
        [id(1), id(400)],
      )
    ).rows[0].assigned_agent_id,
    id(11),
  );
  await first.close();
  assert.equal((await f.open()).current.version, '3');
});
test('resume of an unenrolled SQL fixture refuses before creating a database or lock', async (t) => {
  const f = await fixture(t),
    before = await tree(f.root);
  await assert.rejects(f.open());
  assert.deepEqual(await tree(f.root), before);
});
test(
  'actual new Windows process authenticates DPAPI SQL custody and reads the exact original floor-plan registration without another command',
  { skip: process.platform !== 'win32', timeout: 90000 },
  async (t) => {
    const f = await fixture(t, true),
      first = await f.open(true),
      operationId = randomUUID();
    const receipt = await asActor(
        first.db,
        id(1),
        id(11),
        async () =>
          (
            await first.db.query(
              "SELECT app_api.register_synthetic_floor_plan($1,1,3,$2,$3,70000,'png') AS receipt",
              [id(400), operationId, 'a'.repeat(64)],
            )
          ).rows[0].receipt,
      ),
      before = await facts(first.db),
      databaseId = first.binding.databaseId;
    await first.close();
    const moduleUrl = new URL('./owned-floor-plan-sql.mjs', import.meta.url).href,
      child = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
 import{readFileSync}from'node:fs';import{openOwnedFloorPlanSql}from ${JSON.stringify(moduleUrl)};const v=JSON.parse(readFileSync(0,'utf8')),x=await openOwnedFloorPlanSql({mode:'owned-floor-plan-sql-fixture-v1',capsuleInput:v.input,initialize:false},v.mode);
 try{await x.db.exec('BEGIN;SET LOCAL ROLE api_runtime');await x.db.query("SELECT set_config('realtor.tenant_id',$1,true),set_config('realtor.actor_id',$2,true),set_config('realtor.correlation_id','owned-sql-child',true)",[v.tenant,v.actor]);const r=(await x.db.query('SELECT app_api.read_synthetic_floor_plan_registration($1,$2) AS receipt',[v.listing,v.operationId])).rows[0].receipt;await x.db.exec('COMMIT');console.log(JSON.stringify({databaseId:x.binding.databaseId,instanceId:x.scope.instanceId,receipt:r,pid:process.pid}));}finally{await x.close();}
 `,
        ],
        {
          cwd: path.dirname(fileURLToPath(import.meta.url)),
          input: JSON.stringify({
            input: f.capsuleInput,
            mode,
            tenant: id(1),
            actor: id(11),
            listing: id(400),
            operationId,
          }),
          encoding: 'utf8',
          windowsHide: true,
          timeout: 60000,
        },
      );
    assert.equal(child.status, 0, child.stderr);
    const result = JSON.parse(child.stdout);
    assert.notEqual(result.pid, process.pid);
    assert.equal(result.databaseId, databaseId);
    assert.equal(result.instanceId, first.scope.instanceId);
    assert.deepEqual(result.receipt, receipt);
    const next = await f.open();
    assert.deepEqual(await facts(next.db), before);
    t.diagnostic(
      JSON.stringify({
        ownedFloorPlanSql: {
          actualNewWindowsProcess: true,
          protectedOwnerKey: 'windows-current-user-dpapi-v1',
          originalDatabaseIdPreserved: true,
          originalRegistrationReceiptPreserved: true,
          extraRegistrationCommands: 0,
          seedRerun: false,
          nativeDecoderRun: false,
          httpOrBrowserRestartVerified: false,
        },
      }),
    );
  },
);

test('tampered SQL ciphertext and a resource capsule cannot substitute for the protected SQL binding before database IO', async (t) => {
  const f = await fixture(t),
    first = await f.open(true);
  await first.close();
  const file = path.join(f.root, 'floor-plan-sql.sealed.json'),
    raw = await readFile(file, 'utf8'),
    record = JSON.parse(raw);
  record.tag = (record.tag[0] === 'A' ? 'B' : 'A') + record.tag.slice(1);
  for (const altered of [
    JSON.stringify(record) + '\n',
    await readFile(f.capsuleInput.file, 'utf8'),
  ]) {
    await writeFile(file, altered);
    const before = await tree(f.root);
    await assert.rejects(f.open());
    assert.deepEqual(await tree(f.root), before);
  }
  await writeFile(file, raw);
  assert.equal((await f.open()).binding.databaseId, first.binding.databaseId);
});

test('original live SQL session admits its exact protected resources once and retains exclusive SQL ownership', async (t) => {
  const f = await fixture(t),
    session = await f.open(true),
    before = await facts(session.db);
  const pending = admitOwnedFloorPlanResources(session);
  await assert.rejects(admitOwnedFloorPlanResources(session));
  const admitted = await pending;
  assert.deepEqual(admitted.identity, f.identity);
  assert.equal(admitted.databaseId, session.binding.databaseId);
  assert.equal(admitted.resourceDigest, session.binding.resourceDigest);
  assert.deepEqual(Object.keys(admitted), [
    'policy',
    'identity',
    'databaseId',
    'resourceDigest',
    'close',
  ]);
  assert.deepEqual(await facts(session.db), before);
  await assert.rejects(f.open());
  await Promise.all([admitted.close(), admitted.close(), session.close()]);
  const reopened = await f.open();
  assert.equal(reopened.binding.databaseId, admitted.databaseId);
  assert.deepEqual((await admitOwnedFloorPlanResources(reopened)).identity, admitted.identity);
});

test('forged, copied, proxy and closed SQL handles cannot grant resource admission', async (t) => {
  const f = await fixture(t),
    session = await f.open(true);
  const before = await tree(f.root);
  for (const value of [{}, { ...session }, new Proxy(session, {}), null])
    await assert.rejects(admitOwnedFloorPlanResources(value));
  assert.deepEqual(await tree(f.root), before);
  await session.close();
  const after = await tree(f.root);
  await assert.rejects(admitOwnedFloorPlanResources(session));
  assert.deepEqual(await tree(f.root), after);
});

test('resource admission rechecks current membership after SQL opening without reseeding or changing business facts', async (t) => {
  const f = await fixture(t),
    session = await f.open(true);
  // Privileged synthetic fixture mutation; not signed membership workflow evidence.
  await session.db.query(
    'UPDATE app_private.memberships SET active=false,revoked_at=now() WHERE user_id=$1',
    [id(11)],
  );
  const before = await facts(session.db);
  await assert.rejects(admitOwnedFloorPlanResources(session));
  await assert.rejects(admitOwnedFloorPlanResources(session));
  assert.deepEqual(await facts(session.db), before);
});

test('missing protected resource capsule during live SQL admission never creates replacements', async (t) => {
  const f = await fixture(t),
    session = await f.open(true),
    held = f.capsuleInput.file + '.held';
  await rename(f.capsuleInput.file, held);
  const before = await tree(f.root);
  await assert.rejects(admitOwnedFloorPlanResources(session));
  assert.deepEqual(await tree(f.root), before);
  await rename(held, f.capsuleInput.file);
});

test('uncertain original worker and journal remain blocked and byte-identical after refused admission', async (t) => {
  const f = await fixture(t),
    session = await f.open(true),
    resources = await reopenFloorPlanResources(f.identity);
  const binding = {
    jobId: randomUUID(),
    claimId: randomUUID(),
    attempt: 1,
    leaseNonce: randomUUID(),
  };
  const reservation = await resources.worker.reserve({
    jobId: binding.jobId,
    claimId: binding.claimId,
  });
  const attempt = await resources.journal.reserve(binding);
  await resources.worker.arm(reservation.permit, attempt);
  await resources.close();
  const before = await tree(f.capsuleInput.nativeRoot);
  await assert.rejects(admitOwnedFloorPlanResources(session));
  await session.close();
  assert.deepEqual(await tree(f.capsuleInput.nativeRoot), before);
  const original = await reopenFloorPlanResources(f.identity);
  try {
    assert.equal((await original.worker.inspect()).state, 'blocked');
    assert.deepEqual((await original.journal.inspect(binding)).intent, attempt.intent);
    assert.throws(() => original.journal.consumeLaunchTicket(attempt.ticket));
  } finally {
    await original.close();
  }
});

test('SQL close drains an already admitted custody read before releasing its ownership lock', async (t) => {
  const f = await fixture(t),
    session = await f.open(true);
  const originalOpen = f.options.testProtection.open;
  let enter, release;
  const entered = new Promise((resolve) => {
    enter = resolve;
  });
  const released = new Promise((resolve) => {
    release = resolve;
  });
  t.after(() => release());
  f.options.testProtection.open = async (bytes) => {
    enter();
    await released;
    return originalOpen(bytes);
  };
  const admission = admitOwnedFloorPlanResources(session);
  await entered;
  let closed = false;
  const closing = session.close().then(() => {
    closed = true;
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(closed, false);
  assert.ok((await readdir(f.root)).includes('floor-plan-sql.lock'));
  await assert.rejects(admitOwnedFloorPlanResources(session));
  release();
  const admitted = await admission;
  await closing;
  await admitted.close();
  assert.equal(closed, true);
  assert.ok(!(await readdir(f.root)).includes('floor-plan-sql.lock'));
  assert.equal((await f.open()).binding.databaseId, admitted.databaseId);
});

test('membership revoked while custody authentication is pending refuses after original resources reopen', async (t) => {
  const f = await fixture(t),
    session = await f.open(true);
  const originalOpen = f.options.testProtection.open;
  let enter, release;
  const entered = new Promise((resolve) => {
    enter = resolve;
  });
  const released = new Promise((resolve) => {
    release = resolve;
  });
  t.after(() => release());
  f.options.testProtection.open = async (bytes) => {
    enter();
    await released;
    return originalOpen(bytes);
  };
  const pending = admitOwnedFloorPlanResources(session);
  await entered;
  await session.db.query(
    'UPDATE app_private.memberships SET active=false,revoked_at=now() WHERE user_id=$1',
    [id(11)],
  );
  const before = await tree(f.capsuleInput.nativeRoot);
  release();
  await assert.rejects(pending);
  await session.close();
  assert.deepEqual(await tree(f.capsuleInput.nativeRoot), before);
  assert.ok(!(await readdir(f.root)).includes('floor-plan-sql.lock'));
});
