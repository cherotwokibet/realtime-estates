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
import {
  sealOwnedFloorPlanResources,
  sealOwnedFloorPlanNativeRecord,
  loadOwnedFloorPlanNativeRecord,
  OWNED_FLOOR_PLAN_TRANSPORT_FILE,
  assertOwnedFloorPlanTransportAbsent,
  sealOwnedFloorPlanTransport,
  loadOwnedFloorPlanTransport,
} from '../../../scripts/floor-plan-resource-custody.mjs';
import { readOwnedNativeHistory } from './owned-floor-plan-native-ledger.mjs';
import {
  openOwnedFloorPlanSql,
  admitOwnedFloorPlanResources,
  admitOwnedFloorPlanRuntimeDatabase,
  admitOwnedNativeFloorPlan,
} from './owned-floor-plan-sql.mjs';
import { asActor } from '../../../database/tests/public-media-fixtures.mjs';
import { startOwnedFloorPlanHttp } from './owned-floor-plan-http.mjs';
import { startOwnedFloorPlanOwner } from './owned-floor-plan-owner.mjs';
import { reserveLoopbackPort } from '../../../scripts/loopback-port.mjs';
import { RealtorApiClient } from '@realtor/api-client';
import { createSyntheticFloorPlanServices } from './floor-plan-services.mjs';
import { syntheticPng } from '../../../packages/media/tests/fixtures.mjs';
import {
  createWindowsSyntheticSupervisor,
  retireWindowsSyntheticSupervisor,
  ownsWindowsSyntheticRetirement,
  ownsWindowsSyntheticParent,
} from '@realtor/media/windows-supervisor';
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
async function fixture(t, actual = false, actorId = id(11), native = false) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'realtor-owned-floor558-')),
    nativeRoot = path.join(root, 'native-floor-plan');
  await mkdir(nativeRoot);
  const r = await createFloorPlanResources(nativeRoot),
    options = actual ? undefined : protection(),
    custodyFile = path.join(root, 'custody.json'),
    owner = await createSyntheticRecoveryCustody(custodyFile, 'realtime-estates', mode, options),
    opened = [];
  let cleanupAllowed = !native;
  t.after(async () => {
    if (!cleanupAllowed) {
      t.diagnostic('Unconfirmed native fixture retained: ' + root);
      return;
    }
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
    allowConfirmedNativeCleanup() {
      cleanupAllowed = true;
    },
    holdNativeCleanup() {
      cleanupAllowed = false;
    },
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

const nativeConfig = () => ({
  mode: 'owned-native-floor-plan-core-v1',
  powerShellPath:
    process.env.REALTOR_TEST_POWERSHELL ??
    path.join(
      os.homedir(),
      '.cache',
      'codex-runtimes',
      'codex-primary-runtime',
      'dependencies',
      'native',
      'powershell',
      'pwsh.exe',
    ),
});

test(
  'native stop sealing rejects a genuine retirement from an older run in the same attempt root',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const f = await fixture(t),
      sql = await f.open(true),
      oldRun = randomUUID(),
      newRun = randomUUID();
    const supervisor = await createWindowsSyntheticSupervisor({
      ...nativeConfig(),
      attemptParent: f.identity.attemptParent,
      ownerRunId: oldRun,
    });
    const retirement = await retireWindowsSyntheticSupervisor(supervisor);
    assert.equal(ownsWindowsSyntheticRetirement(supervisor, retirement), true);
    const input = nativeInput(f, newRun, 'stopped'),
      record = { ...nativeRecord(f, sql, newRun), phase: 'stopped', claimDigest: 'a'.repeat(64) };
    await assert.rejects(
      sealOwnedFloorPlanNativeRecord(input, record, mode, f.options, { supervisor, retirement }),
    );
    assert.ok(!(await readdir(f.root)).includes(path.basename(input.file)));
  },
);
const nativeInput = (f, runId, phase) => ({
  ...f.capsuleInput,
  file: path.join(f.root, `floor-plan-native-${runId}-${phase}.sealed.json`),
});
const nativeRecord = (f, sql, runId) => ({
  version: 1,
  sequence: 1,
  runId,
  previousRunId: null,
  previousStopDigest: null,
  databaseId: sql.binding.databaseId,
  resourceDigest: sql.binding.resourceDigest,
  workerId: f.identity.worker.workerId,
  phase: 'claimed',
  claimDigest: null,
});

test('native claim custody is exclusive and bound to original SQL/resource scope; wrong phase, tampering and scope refuse', async (t) => {
  const f = await fixture(t),
    sql = await f.open(true),
    runId = randomUUID(),
    input = nativeInput(f, runId, 'claimed'),
    record = nativeRecord(f, sql, runId);
  const sealed = await sealOwnedFloorPlanNativeRecord(input, record, mode, f.options);
  assert.deepEqual((await loadOwnedFloorPlanNativeRecord(input, mode, f.options)).record, record);
  assert.equal(
    (await loadOwnedFloorPlanNativeRecord(input, mode, f.options)).recordDigest,
    sealed.recordDigest,
  );
  await assert.rejects(sealOwnedFloorPlanNativeRecord(input, record, mode, f.options));
  await assert.rejects(
    loadOwnedFloorPlanNativeRecord({ ...input, actorId: id(10) }, mode, f.options),
  );
  const raw = await readFile(input.file, 'utf8'),
    altered = JSON.parse(raw);
  altered.tag = (altered.tag[0] === 'A' ? 'B' : 'A') + altered.tag.slice(1);
  await writeFile(input.file, JSON.stringify(altered) + '\n');
  await assert.rejects(loadOwnedFloorPlanNativeRecord(input, mode, f.options));
  await writeFile(input.file, raw);
  const stopped = nativeInput(f, runId, 'stopped');
  await writeFile(stopped.file, raw);
  await assert.rejects(loadOwnedFloorPlanNativeRecord(stopped, mode, f.options));
});

test('native stop sealing rejects a fabricated retirement witness without creating a handoff file', async (t) => {
  const f = await fixture(t),
    sql = await f.open(true),
    runId = randomUUID(),
    record = { ...nativeRecord(f, sql, runId), phase: 'stopped', claimDigest: 'a'.repeat(64) },
    input = nativeInput(f, runId, 'stopped');
  await assert.rejects(
    sealOwnedFloorPlanNativeRecord(input, record, mode, f.options, {
      supervisor: { run() {} },
      retirement: { kind: 'retired_windows_synthetic_supervisor' },
    }),
  );
  assert.ok(!(await readdir(f.root)).includes(path.basename(input.file)));
});

test('native run and stop SQL facts are append-only and inaccessible to API runtime', async (t) => {
  const f = await fixture(t),
    sql = await f.open(true),
    runId = randomUUID();
  await sql.db.query('INSERT INTO app_private.owned_floor_plan_native_runs VALUES(1,$1,NULL,$2)', [
    runId,
    'a'.repeat(64),
  ]);
  await sql.db.query('INSERT INTO app_private.owned_floor_plan_native_stops VALUES($1,$2)', [
    runId,
    'b'.repeat(64),
  ]);
  for (const table of ['owned_floor_plan_native_runs', 'owned_floor_plan_native_stops']) {
    await assert.rejects(sql.db.exec(`DELETE FROM app_private.${table}`));
    await assert.rejects(sql.db.exec(`UPDATE app_private.${table} SET run_id=run_id`));
    await assert.rejects(
      asActor(sql.db, id(1), id(11), () => sql.db.query(`SELECT * FROM app_private.${table}`)),
    );
  }
});

test('missing native SQL history is refused without seeding a replacement ledger', async (t) => {
  const f = await fixture(t),
    sql = await f.open(true),
    resources = await reopenFloorPlanResources(f.identity);
  try {
    await sql.db.exec(
      'DROP TABLE app_private.owned_floor_plan_native_stops;DROP TABLE app_private.owned_floor_plan_native_runs;',
    );
    await assert.rejects(
      readOwnedNativeHistory({
        input: f.capsuleInput,
        env: mode,
        options: f.options,
        binding: sql.binding,
        resources,
        owner: (operation) => operation(sql.db),
      }),
    );
    assert.equal(
      (
        await sql.db.query(
          "SELECT to_regclass('app_private.owned_floor_plan_native_runs') IS NULL AS absent",
        )
      ).rows[0].absent,
      true,
    );
    assert.deepEqual(
      (await sql.db.query('SELECT count(*)::int AS n FROM app_private.owned_floor_plan_rehearsal'))
        .rows,
      [{ n: 1 }],
    );
  } finally {
    await resources.close();
  }
});

async function coreImage(runtime) {
  const ctx = { tenantId: id(1), actorId: id(11), correlationId: randomUUID() },
    command = { listingId: id(400), revision: 1, expectedVersion: '3', requestId: randomUUID() };
  let seed = 123;
  const source = syntheticPng(256, 256, () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return [seed & 255, (seed >>> 8) & 255, (seed >>> 16) & 255, 255];
  });
  const prepared = await runtime.prepare(ctx, command, source);
  assert.equal(prepared.state, 'prepared');
  const attachment = {
    policy: 'synthetic-floor-plan-attachment-command-v1',
    ...command,
    operationId: randomUUID(),
  };
  const saved = await runtime.database.transaction(
    ctx,
    async (q) =>
      (
        await q.query('SELECT app_api.save_synthetic_floor_plan_attachment($1::jsonb) AS value', [
          JSON.stringify(attachment),
        ])
      ).rows[0].value,
  );
  const image = await runtime.readImage(ctx, id(400), 1);
  assert.equal(image.state, 'ready');
  const sha = createHash('sha256').update(image.data).digest('hex');
  assert.equal(sha, prepared.prepared.sha256);
  return { ctx, command, attachment, saved, sha, bytes: image.data.length };
}

const httpConfig = (authorityPort = 0, apiPort = 0) => ({
  mode: 'owned-native-floor-plan-http-v1',
  powerShellPath: nativeConfig().powerShellPath,
  authorityPort,
  apiPort,
});
const ownerConfig = (f, initialize, nextPort = 0, authorityPort = 0, apiPort = 0) => ({
  mode: 'owned-native-floor-plan-owner-v1',
  capsuleInput: { ...f.capsuleInput },
  initialize,
  powerShellPath: nativeConfig().powerShellPath,
  nextPort,
  authorityPort,
  apiPort,
});
const protectedConfig = (f, initialize, nextPort = 0, authorityPort = 0, apiPort = 0) => ({
  ...ownerConfig(f, initialize, nextPort, authorityPort, apiPort),
  mode: 'owned-native-floor-plan-transport-owner-v1',
});
const transportInput = (f) => ({
  ...f.capsuleInput,
  file: path.join(f.root, OWNED_FLOOR_PLAN_TRANSPORT_FILE),
});
const transportFacts = (sql, nextPort = 30101, authorityPort = 30102, apiPort = 30103) => ({
  version: 1,
  databaseId: sql.binding.databaseId,
  resourceDigest: sql.binding.resourceDigest,
  authorityPort,
  apiPort,
  nextPort,
});

test('transport custody is exclusive, snapshots data and refuses tampering, scope and codec substitution', async (t) => {
  const f = await fixture(t),
    sql = await f.open(true),
    input = transportInput(f);
  await sql.close();
  const facts = transportFacts(sql),
    expected = { ...facts };
  await assertOwnedFloorPlanTransportAbsent(input, mode);
  const sealing = sealOwnedFloorPlanTransport(input, facts, mode, f.options);
  facts.apiPort = 30104;
  const sealed = await sealing,
    loaded = await loadOwnedFloorPlanTransport(input, mode, f.options);
  assert.deepEqual(loaded.transport, expected);
  assert.equal(loaded.transportDigest, sealed.transportDigest);
  assert.ok(Object.isFrozen(loaded.transport));
  await assert.rejects(assertOwnedFloorPlanTransportAbsent(input, mode));
  await assert.rejects(sealOwnedFloorPlanTransport(input, expected, mode, f.options));
  await assert.rejects(loadOwnedFloorPlanTransport({ ...input, actorId: id(10) }, mode, f.options));
  await assert.rejects(
    loadOwnedFloorPlanTransport(
      { ...input, file: path.join(f.root, 'floor-plan-sql.sealed.json') },
      mode,
      f.options,
    ),
  );
  const original = await readFile(input.file),
    damaged = JSON.parse(original);
  damaged.tag = (damaged.tag[0] === 'A' ? 'B' : 'A') + damaged.tag.slice(1);
  await writeFile(input.file, JSON.stringify(damaged) + '\n');
  await assert.rejects(loadOwnedFloorPlanTransport(input, mode, f.options));
  await writeFile(input.file, await readFile(path.join(f.root, 'floor-plan-sql.sealed.json')));
  await assert.rejects(loadOwnedFloorPlanTransport(input, mode, f.options));
  await writeFile(input.file, original);
  await rename(input.file, input.file + '.held');
  await assert.rejects(loadOwnedFloorPlanTransport(input, mode, f.options));
  await rename(input.file + '.held', input.file);
  assert.deepEqual((await loadOwnedFloorPlanTransport(input, mode, f.options)).transport, expected);
});
test('transport custody refuses wrong database or digest, invalid/aliased ports and caller getters before file creation', async (t) => {
  const f = await fixture(t),
    sql = await f.open(true),
    input = transportInput(f);
  await sql.close();
  const facts = transportFacts(sql),
    before = await tree(f.root);
  for (const bad of [
    { ...facts, databaseId: randomUUID() },
    { ...facts, resourceDigest: 'a'.repeat(64) },
    { ...facts, apiPort: 0 },
    { ...facts, nextPort: 65536 },
    { ...facts, authorityPort: facts.apiPort },
    { ...facts, extra: 1 },
  ])
    await assert.rejects(sealOwnedFloorPlanTransport(input, bad, mode, f.options));
  let invoked = 0;
  const bad = { ...facts };
  Object.defineProperty(bad, 'apiPort', {
    enumerable: true,
    get() {
      invoked++;
      return 30103;
    },
  });
  await assert.rejects(sealOwnedFloorPlanTransport(input, bad, mode, f.options));
  assert.equal(invoked, 0);
  assert.deepEqual(await tree(f.root), before);
});
test('protected owner refuses missing original transport on resume and existing transport on fresh enrollment without SQL mutation', async (t) => {
  const f = await fixture(t),
    before = await tree(f.root),
    input = transportInput(f);
  await assert.rejects(startOwnedFloorPlanOwner(protectedConfig(f, false), mode, f.options));
  assert.deepEqual(await tree(f.root), before);
  await writeFile(input.file, 'retained unknown original\n');
  const present = await tree(f.root);
  await assert.rejects(startOwnedFloorPlanOwner(protectedConfig(f, true), mode, f.options));
  assert.deepEqual(await tree(f.root), present);
  assert.ok(!(await readdir(f.root)).includes('floor-plan-pgdata'));
});
test('protected zero-port resume adopts sealed originals and refuses each occupied port or explicit mismatch before SQL/native work', async (t) => {
  const f = await fixture(t),
    sql = await f.open(true);
  await sql.close();
  const reservations = [
    await reserveLoopbackPort(),
    await reserveLoopbackPort(),
    await reserveLoopbackPort(),
  ];
  const ports = reservations.map((r) => r.port);
  for (const r of reservations) await r.release();
  const facts = transportFacts(sql, ...ports);
  await sealOwnedFloorPlanTransport(transportInput(f), facts, mode, f.options);
  const before = await tree(f.root);
  for (const p of ports) {
    const occupied = await reserveLoopbackPort(p);
    try {
      await assert.rejects(
        startOwnedFloorPlanOwner(protectedConfig(f, false), mode, f.options),
        (e) => e.code === 'EADDRINUSE',
      );
      await assert.rejects(reserveLoopbackPort(p), (e) => e.code === 'EADDRINUSE');
      assert.deepEqual(await tree(f.root), before);
    } finally {
      await occupied.release();
    }
  }
  const mismatch = ports[0] === 65535 ? ports[0] - 1 : ports[0] + 1;
  await assert.rejects(
    startOwnedFloorPlanOwner(protectedConfig(f, false, mismatch), mode, f.options),
  );
  assert.deepEqual(await tree(f.root), before);
  const inspect = await f.open();
  assert.equal(
    (
      await inspect.db.query(
        'SELECT count(*)::int AS n FROM app_private.owned_floor_plan_native_runs',
      )
    ).rows[0].n,
    0,
  );
});

test(
  'protected owner resumes real DPAPI ports and exact HTTP image in a new Windows process without reenrollment',
  { skip: process.platform !== 'win32', timeout: 150000 },
  async (t) => {
    const f = await fixture(t, true, id(11), true),
      owner = await startOwnedFloorPlanOwner(protectedConfig(f, true), mode);
    assert.equal(owner.transportPolicy, 'owned-floor-plan-transport-custody-v1');
    assert.equal(owner.nextStarted, false);
    const image = await httpImage(owner),
      raw = await readFile(transportInput(f).file),
      ports = { nextPort: owner.reservedNextPort, origin: owner.origin, issuer: owner.issuer };
    assert.deepEqual(
      Object.keys(JSON.parse(raw)).sort(),
      ['policy', 'iv', 'tag', 'ciphertext'].sort(),
    );
    await owner.close();
    f.allowConfirmedNativeCleanup();
    const moduleUrl = new URL('./owned-floor-plan-owner.mjs', import.meta.url).href;
    const child = `import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';import {startOwnedFloorPlanOwner} from ${JSON.stringify(moduleUrl)};import {RealtorApiClient} from '@realtor/api-client';const v=JSON.parse(readFileSync(0,'utf8'));const o=await startOwnedFloorPlanOwner(v.config,v.env);try{const api=new RealtorApiClient({baseUrl:o.origin,allowLoopbackHttp:true,privacyNoticeVersion:'synthetic'});const attachment=await api.getFloorPlanAttachmentOriginal(v.attachment,{bearerToken:o.bearerToken});const r=await fetch(v.url,{headers:{authorization:'Bearer '+o.bearerToken}});if(r.status!==200)throw Error('Original protected image unavailable');const data=Buffer.from(await r.arrayBuffer());const old=await fetch(v.url,{headers:{authorization:'Bearer '+v.oldToken}});await old.arrayBuffer();const out={pid:process.pid,databaseId:o.databaseId,sequence:o.sequence,runId:o.runId,origin:o.origin,issuer:o.issuer,nextPort:o.reservedNextPort,policy:o.transportPolicy,bytes:data.length,sha:createHash('sha256').update(data).digest('hex'),attachment,oldBearerStatus:old.status,nextStarted:o.nextStarted};await o.close();console.log(JSON.stringify(out));}finally{await o.close();}`;
    f.holdNativeCleanup();
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', child], {
      cwd: path.resolve(fileURLToPath(new URL('../../../', import.meta.url))),
      input: JSON.stringify({
        config: protectedConfig(f, false),
        env: mode,
        url: image.url,
        attachment: image.attachment,
        oldToken: owner.bearerToken,
      }),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 45000,
      maxBuffer: 1024 * 1024,
    });
    assert.equal(result.status, 0, result.stderr);
    const observed = JSON.parse(result.stdout.trim());
    assert.notEqual(observed.pid, process.pid);
    assert.equal(observed.databaseId, owner.databaseId);
    assert.notEqual(observed.runId, owner.runId);
    assert.equal(observed.sequence, 2);
    assert.equal(observed.origin, ports.origin);
    assert.equal(observed.issuer, ports.issuer);
    assert.equal(observed.nextPort, ports.nextPort);
    assert.equal(observed.policy, owner.transportPolicy);
    assert.equal(observed.oldBearerStatus, 401);
    assert.equal(observed.nextStarted, false);
    assert.equal(observed.sha, image.sha);
    assert.equal(observed.bytes, image.bytes);
    assert.deepEqual(observed.attachment, image.saved);
    assert.deepEqual(await readFile(transportInput(f).file), raw);
    f.allowConfirmedNativeCleanup();
    const inspect = await f.open();
    assert.deepEqual(
      (
        await inspect.db.query(
          'SELECT (SELECT count(*)::int FROM app_private.owned_floor_plan_native_runs) AS runs,(SELECT count(*)::int FROM app_private.owned_floor_plan_native_stops) AS stops,(SELECT count(*)::int FROM app_private.synthetic_floor_plan_registrations) AS registrations,(SELECT count(*)::int FROM app_private.synthetic_floor_plan_attachments) AS attachments',
        )
      ).rows[0],
      { runs: 2, stops: 2, registrations: 1, attachments: 1 },
    );
    t.diagnostic(
      JSON.stringify({
        ownedFloorPlanTransport: {
          actualNewWindowsProcess: true,
          currentUserDpapi: true,
          genuineSupervisedPng: true,
          zeroResumeAdoptsSealedOriginalPorts: true,
          transportCiphertextUnchangedOnResume: true,
          originalDatabaseImageAndReceiptPreserved: true,
          oldBearerRefused: true,
          runs: 2,
          protectedStops: 2,
          extraRegistrations: 0,
          extraAttachments: 0,
          outputBytes: image.bytes,
          outputSha256: image.sha,
          nextStarted: false,
          nextBrowserRestartVerified: false,
        },
      }),
    );
  },
);
test(
  'protected owner refuses missing, substituted and tampered original transport before another native claim',
  { skip: process.platform !== 'win32', timeout: 120000 },
  async (t) => {
    const f = await fixture(t, false, id(11), true),
      owner = await startOwnedFloorPlanOwner(protectedConfig(f, true), mode, f.options);
    await owner.close();
    f.allowConfirmedNativeCleanup();
    const input = transportInput(f),
      original = await readFile(input.file);
    const before = await tree(f.root);
    const refuse = async () => {
      f.holdNativeCleanup();
      let unexpected;
      try {
        await assert.rejects(
          startOwnedFloorPlanOwner(protectedConfig(f, false), mode, f.options).then((o) => {
            unexpected = o;
            return o;
          }),
        );
      } finally {
        await unexpected?.close();
      }
      f.allowConfirmedNativeCleanup();
    };
    await rename(input.file, input.file + '.held');
    await refuse();
    await rename(input.file + '.held', input.file);
    const damaged = JSON.parse(original);
    damaged.ciphertext = (damaged.ciphertext[0] === 'A' ? 'B' : 'A') + damaged.ciphertext.slice(1);
    await writeFile(input.file, JSON.stringify(damaged) + '\n');
    await refuse();
    await writeFile(input.file, await readFile(path.join(f.root, 'floor-plan-sql.sealed.json')));
    await refuse();
    await writeFile(input.file, original);
    assert.deepEqual(await tree(f.root), before);
    const inspect = await f.open();
    assert.deepEqual(
      (
        await inspect.db.query(
          'SELECT (SELECT count(*)::int FROM app_private.owned_floor_plan_native_runs) AS runs,(SELECT count(*)::int FROM app_private.owned_floor_plan_native_stops) AS stops',
        )
      ).rows[0],
      { runs: 1, stops: 1 },
    );
  },
);

test('private owner refuses occupied web port before creating SQL, lock or native history', async (t) => {
  const f = await fixture(t),
    occupied = await reserveLoopbackPort(),
    before = await tree(f.root);
  try {
    await assert.rejects(
      startOwnedFloorPlanOwner(ownerConfig(f, true, occupied.port), mode, f.options),
      (e) => e.code === 'EADDRINUSE',
    );
    assert.deepEqual(await tree(f.root), before);
  } finally {
    await occupied.release();
  }
});
test('private owner rejects accessor/proxy configuration and aliased ports without invoking caller getters', async (t) => {
  const f = await fixture(t),
    c = ownerConfig(f, true);
  let invoked = 0;
  const invalid = { ...c };
  Object.defineProperty(invalid, 'capsuleInput', {
    enumerable: true,
    get() {
      invoked++;
      return c.capsuleInput;
    },
  });
  await assert.rejects(startOwnedFloorPlanOwner(invalid, mode, f.options));
  await assert.rejects(
    startOwnedFloorPlanOwner(
      new Proxy(c, {
        get() {
          invoked++;
          throw Error('getter');
        },
      }),
      mode,
      f.options,
    ),
  );
  const badEnv = { ...mode };
  Object.defineProperty(badEnv, 'NODE_ENV', {
    enumerable: true,
    get() {
      invoked++;
      return 'development';
    },
  });
  await assert.rejects(startOwnedFloorPlanOwner(c, badEnv, f.options));
  await assert.rejects(
    startOwnedFloorPlanOwner(ownerConfig(f, true, 32123, 32123, 0), mode, f.options),
  );
  assert.equal(invoked, 0);
  assert.ok(!(await readdir(f.root)).includes('floor-plan-pgdata'));
});
test(
  'private owner releases only its reserved web port after confirmed pre-native API collision',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const f = await fixture(t),
      initial = await f.open(true);
    await initial.close();
    const web = await reserveLoopbackPort(),
      api = await reserveLoopbackPort();
    const p = web.port;
    await web.release();
    let available;
    try {
      await assert.rejects(
        startOwnedFloorPlanOwner(ownerConfig(f, false, p, 0, api.port), mode, f.options),
        (e) => e.code === 'EADDRINUSE',
      );
      available = await reserveLoopbackPort(p);
      const inspect = await f.open();
      assert.equal(
        (
          await inspect.db.query(
            'SELECT count(*)::int AS n FROM app_private.owned_floor_plan_native_runs',
          )
        ).rows[0].n,
        0,
      );
    } finally {
      await available?.release();
      await api.release();
    }
  },
);
test(
  'actual new Windows private owner preserves DPAPI HTTP image while holding web reservation and hiding SQL controls',
  { skip: process.platform !== 'win32', timeout: 150000 },
  async (t) => {
    const f = await fixture(t, true, id(11), true),
      config = ownerConfig(f, true),
      env = { ...mode };
    const opening = startOwnedFloorPlanOwner(config, env);
    config.capsuleInput.actorId = id(10);
    config.initialize = false;
    config.nextPort = -1;
    env.PRIVATE_RECOVERY_CUSTODY_MODE = 'changed-after-admission';
    let owner = await opening;
    assert.equal(owner.nextStarted, false);
    assert.deepEqual(
      Object.keys(owner).sort(),
      [
        'policy',
        'origin',
        'issuer',
        'expiresAt',
        'databaseId',
        'runId',
        'sequence',
        'reservedNextPort',
        'nextStarted',
        'close',
      ].sort(),
    );
    assert.ok(!JSON.stringify(owner).includes(owner.bearerToken));
    await assert.rejects(
      reserveLoopbackPort(owner.reservedNextPort),
      (e) => e.code === 'EADDRINUSE',
    );
    await assert.rejects(
      startOwnedFloorPlanOwner(ownerConfig(f, false, owner.reservedNextPort), mode),
      (e) => e.code === 'EADDRINUSE',
    );
    const image = await httpImage(owner),
      databaseId = owner.databaseId,
      runId = owner.runId;
    const reopen = ownerConfig(
      f,
      false,
      owner.reservedNextPort,
      Number(new URL(owner.issuer).port),
      Number(new URL(owner.origin).port),
    );
    const closing = owner.close();
    assert.equal(owner.close(), closing);
    await closing;
    f.allowConfirmedNativeCleanup();
    const moduleUrl = new URL('./owned-floor-plan-owner.mjs', import.meta.url).href;
    const child = `import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';import {startOwnedFloorPlanOwner} from ${JSON.stringify(moduleUrl)};import {RealtorApiClient} from '@realtor/api-client';const v=JSON.parse(readFileSync(0,'utf8'));const o=await startOwnedFloorPlanOwner(v.config,v.env);try{const api=new RealtorApiClient({baseUrl:o.origin,allowLoopbackHttp:true,privacyNoticeVersion:'synthetic'});const attachment=await api.getFloorPlanAttachmentOriginal(v.attachment,{bearerToken:o.bearerToken});const r=await fetch(v.url,{headers:{authorization:'Bearer '+o.bearerToken}});if(r.status!==200)throw Error('Original owner image unavailable');const data=Buffer.from(await r.arrayBuffer());const out={pid:process.pid,databaseId:o.databaseId,sequence:o.sequence,runId:o.runId,nextPort:o.reservedNextPort,nextStarted:o.nextStarted,bytes:data.length,sha:createHash('sha256').update(data).digest('hex'),attachment};await o.close();console.log(JSON.stringify(out));}finally{await o.close();}`;
    f.holdNativeCleanup();
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', child], {
      cwd: path.resolve(fileURLToPath(new URL('../../../', import.meta.url))),
      input: JSON.stringify({
        config: reopen,
        env: mode,
        url: image.url,
        attachment: image.attachment,
      }),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 45000,
      maxBuffer: 1024 * 1024,
    });
    assert.equal(result.status, 0, result.stderr);
    const observed = JSON.parse(result.stdout.trim());
    assert.notEqual(observed.pid, process.pid);
    assert.equal(observed.databaseId, databaseId);
    assert.notEqual(observed.runId, runId);
    assert.equal(observed.sequence, 2);
    assert.equal(observed.nextPort, reopen.nextPort);
    assert.equal(observed.nextStarted, false);
    assert.equal(observed.sha, image.sha);
    assert.equal(observed.bytes, image.bytes);
    assert.deepEqual(observed.attachment, image.saved);
    f.allowConfirmedNativeCleanup();
    const free = await reserveLoopbackPort(reopen.nextPort);
    await free.release();
    const inspect = await f.open();
    assert.deepEqual(
      (
        await inspect.db.query(
          'SELECT (SELECT count(*)::int FROM app_private.owned_floor_plan_native_runs) AS runs,(SELECT count(*)::int FROM app_private.owned_floor_plan_native_stops) AS stops,(SELECT count(*)::int FROM app_private.synthetic_floor_plan_registrations) AS registrations,(SELECT count(*)::int FROM app_private.synthetic_floor_plan_attachments) AS attachments',
        )
      ).rows[0],
      { runs: 2, stops: 2, registrations: 1, attachments: 1 },
    );
    t.diagnostic(
      JSON.stringify({
        ownedFloorPlanOwner: {
          actualNewWindowsProcess: true,
          currentUserDpapi: true,
          genuineSupervisedPng: true,
          privateSqlAndHttpHandlesNotExported: true,
          configurationAndEnvironmentCapturedBeforeAwait: true,
          webPortHeldBeforeAndDuringNativeWork: true,
          originalWebPortReservedAcrossReplacement: true,
          webPortReleasedOnlyAfterConfirmedClose: true,
          originalImageAndReceiptPreserved: true,
          runs: 2,
          protectedStops: 2,
          extraRegistrations: 0,
          extraAttachments: 0,
          outputBytes: image.bytes,
          outputSha256: image.sha,
          nextStarted: false,
          nextBrowserRestartVerified: false,
        },
      }),
    );
  },
);
const httpClient = (h) =>
  new RealtorApiClient({
    baseUrl: h.origin,
    allowLoopbackHttp: true,
    privacyNoticeVersion: 'synthetic',
  });
async function httpImage(h) {
  const api = httpClient(h),
    options = { bearerToken: h.bearerToken, timeoutMs: 60000 };
  const command = {
    policy: 'synthetic-floor-plan-preparation-command-v1',
    listingId: id(400),
    revision: 1,
    expectedVersion: '3',
    requestId: randomUUID(),
  };
  let seed = 123;
  const source = syntheticPng(256, 256, () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return [seed & 255, (seed >>> 8) & 255, (seed >>> 16) & 255, 255];
  });
  const prepared = await api.prepareFloorPlan(command, source, options);
  const attachment = {
    ...command,
    policy: 'synthetic-floor-plan-attachment-command-v1',
    operationId: randomUUID(),
  };
  const saved = await api.saveFloorPlanAttachment(attachment, options);
  assert.deepEqual(await api.getFloorPlanAttachmentOriginal(attachment, options), saved);
  const url =
    h.origin + `/v2/staff/listings/${id(400)}/floor-plan-images/1/${attachment.operationId}`;
  const response = await fetch(url, { headers: { authorization: 'Bearer ' + h.bearerToken } });
  assert.equal(response.status, 200);
  const data = Buffer.from(await response.arrayBuffer()),
    sha = createHash('sha256').update(data).digest('hex');
  assert.equal(sha, prepared.sha256);
  assert.equal(data.length, prepared.bytes);
  return { api, options, command, attachment, saved, url, sha, bytes: data.length };
}

test('owned HTTP refuses occupied original API port before any native claim or supervisor', async (t) => {
  const f = await fixture(t),
    sql = await f.open(true),
    occupied = await reserveLoopbackPort();
  try {
    await assert.rejects(
      startOwnedFloorPlanHttp(sql, httpConfig(0, occupied.port)),
      (e) => e.code === 'EADDRINUSE',
    );
    assert.deepEqual(
      (
        await sql.db.query(
          'SELECT count(*)::int AS n FROM app_private.owned_floor_plan_native_runs',
        )
      ).rows,
      [{ n: 0 }],
    );
    assert.deepEqual(await readdir(f.identity.attemptParent), []);
    assert.deepEqual(
      (await readdir(f.root)).filter((n) => n.startsWith('floor-plan-native-')),
      [],
    );
    assert.equal((await sql.db.query('SELECT 1 AS n')).rows[0].n, 1);
  } finally {
    await occupied.release();
  }
});

for (const actor of [11, 10])
  test(
    `signed owned HTTP actor ${actor} prepares genuine image, removes it and refuses revoked current membership`,
    { skip: process.platform !== 'win32', timeout: 120000 },
    async (t) => {
      const f = await fixture(t, false, id(actor), true),
        sql = await f.open(true);
      let h;
      try {
        h = await startOwnedFloorPlanHttp(sql, httpConfig());
        await assert.rejects(startOwnedFloorPlanHttp(sql, httpConfig()));
        assert.equal(Object.getOwnPropertyDescriptor(h, 'bearerToken').enumerable, false);
        assert.ok(!JSON.stringify(h).includes(h.bearerToken));
        const image = await httpImage(h);
        for (const [headers, status] of [
          [{ authorization: 'Bearer invalid' }, 401],
          [{ authorization: 'Bearer ' + h.bearerToken, origin: 'https://unowned.invalid' }, 403],
          [{ authorization: 'Bearer ' + h.bearerToken, cookie: 'synthetic=1' }, 400],
        ])
          assert.equal((await fetch(image.url, { headers })).status, status);
        const state = await image.api.getFloorPlan(id(400), 1, image.options);
        await image.api.saveFloorPlanAttachment(
          {
            ...image.attachment,
            operationId: randomUUID(),
            expectedVersion: state.version,
            requestId: null,
          },
          image.options,
        );
        assert.equal((await image.api.getFloorPlan(id(400), 1, image.options)).floorPlan, null);
        assert.notEqual(
          (await fetch(image.url, { headers: { authorization: 'Bearer ' + h.bearerToken } }))
            .status,
          200,
        );
        await sql.db.exec('SET SESSION AUTHORIZATION postgres; RESET ROLE;');
        await sql.db.query(
          'UPDATE app_private.memberships SET active=false,revoked_at=now() WHERE user_id=$1',
          [id(actor)],
        );
        const denied = await fetch(
          h.origin + `/v2/staff/listings/${id(400)}/floor-plan-revisions/1`,
          { headers: { authorization: 'Bearer ' + h.bearerToken } },
        );
        assert.ok(denied.status >= 400);
        await denied.arrayBuffer();
        await h.close();
        f.allowConfirmedNativeCleanup();
      } finally {
        await h?.close();
        if (h) f.allowConfirmedNativeCleanup();
      }
    },
  );

test(
  'actual new Windows process resumes original signed HTTP image and attachment under DPAPI custody',
  { skip: process.platform !== 'win32', timeout: 150000 },
  async (t) => {
    const f = await fixture(t, true, id(11), true),
      sql = await f.open(true);
    let h = await startOwnedFloorPlanHttp(sql, httpConfig());
    const image = await httpImage(h),
      firstRun = h.runId,
      oldToken = h.bearerToken;
    const configuration = httpConfig(
      Number(new URL(h.issuer).port),
      Number(new URL(h.origin).port),
    );
    await h.close();
    f.allowConfirmedNativeCleanup();
    const sqlUrl = new URL('./owned-floor-plan-sql.mjs', import.meta.url).href,
      httpUrl = new URL('./owned-floor-plan-http.mjs', import.meta.url).href;
    const child = `import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';import {openOwnedFloorPlanSql} from ${JSON.stringify(sqlUrl)};import {startOwnedFloorPlanHttp} from ${JSON.stringify(httpUrl)};import {RealtorApiClient} from '@realtor/api-client';const v=JSON.parse(readFileSync(0,'utf8'));const s=await openOwnedFloorPlanSql({mode:'owned-floor-plan-sql-fixture-v1',capsuleInput:v.input,initialize:false},v.env);const h=await startOwnedFloorPlanHttp(s,v.configuration);try{const api=new RealtorApiClient({baseUrl:h.origin,allowLoopbackHttp:true,privacyNoticeVersion:'synthetic'});const saved=await api.getFloorPlanAttachmentOriginal(v.attachment,{bearerToken:h.bearerToken});const response=await fetch(v.url,{headers:{authorization:'Bearer '+h.bearerToken}});if(response.status!==200)throw Error('Original HTTP image unavailable');const data=Buffer.from(await response.arrayBuffer());const stale=await fetch(v.url,{headers:{authorization:'Bearer '+v.oldToken}});await stale.arrayBuffer();const out={pid:process.pid,databaseId:s.binding.databaseId,sequence:h.sequence,runId:h.runId,origin:h.origin,issuer:h.issuer,bytes:data.length,sha:createHash('sha256').update(data).digest('hex'),attachment:saved,oldTokenStatus:stale.status};await h.close();console.log(JSON.stringify(out));}finally{await h.close();}`;
    f.holdNativeCleanup();
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', child], {
      cwd: path.resolve(fileURLToPath(new URL('../../../', import.meta.url))),
      input: JSON.stringify({
        input: f.capsuleInput,
        env: mode,
        configuration,
        attachment: image.attachment,
        url: image.url,
        oldToken,
      }),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 45000,
      maxBuffer: 1024 * 1024,
    });
    assert.equal(result.status, 0, result.stderr);
    const observed = JSON.parse(result.stdout.trim());
    assert.notEqual(observed.pid, process.pid);
    assert.equal(observed.databaseId, sql.binding.databaseId);
    assert.equal(observed.sequence, 2);
    assert.notEqual(observed.runId, firstRun);
    assert.equal(observed.origin, h.origin);
    assert.equal(observed.issuer, h.issuer);
    assert.equal(observed.sha, image.sha);
    assert.equal(observed.bytes, image.bytes);
    assert.deepEqual(observed.attachment, image.saved);
    assert.equal(observed.oldTokenStatus, 401);
    f.allowConfirmedNativeCleanup();
    const inspect = await f.open();
    assert.deepEqual(
      (
        await inspect.db.query(
          'SELECT (SELECT count(*)::int FROM app_private.owned_floor_plan_native_runs) AS runs,(SELECT count(*)::int FROM app_private.owned_floor_plan_native_stops) AS stops,(SELECT count(*)::int FROM app_private.synthetic_floor_plan_registrations) AS registrations,(SELECT count(*)::int FROM app_private.synthetic_floor_plan_attachments) AS attachments',
        )
      ).rows[0],
      { runs: 2, stops: 2, registrations: 1, attachments: 1 },
    );
    t.diagnostic(
      JSON.stringify({
        ownedFloorPlanHttp: {
          actualNewWindowsProcess: true,
          currentUserDpapi: true,
          genuineSupervisedPng: true,
          originalImageAndReceiptPreserved: true,
          originalApiAndAuthorityPortsReused: true,
          staleBearerRefused: true,
          runs: 2,
          protectedStops: 2,
          extraRegistrations: 0,
          extraAttachments: 0,
          outputBytes: image.bytes,
          outputSha256: image.sha,
          nextBrowserRestartVerified: false,
        },
      }),
    );
  },
);

test(
  'owned native core joins genuine service retirement before SQL release and resumes its original image without duplicate registration',
  { skip: process.platform !== 'win32', timeout: 120000 },
  async (t) => {
    const f = await fixture(t, false, id(11), true),
      sql = await f.open(true);
    const pending = admitOwnedNativeFloorPlan(sql, nativeConfig());
    await assert.rejects(admitOwnedNativeFloorPlan(sql, nativeConfig()));
    let runtime = await pending;
    try {
      assert.equal(runtime.sequence, 1);
      await assert.rejects(f.open());
      assert.throws(() => runtime.readImage({ tenantId: id(1), actorId: id(10) }, id(400), 1));
      const image = await coreImage(runtime),
        firstRun = runtime.runId;
      await runtime.close();
      f.allowConfirmedNativeCleanup();
      assert.ok(!(await readdir(f.root)).includes('floor-plan-sql.lock'));
      const stopped = await loadOwnedFloorPlanNativeRecord(
        nativeInput(f, firstRun, 'stopped'),
        mode,
        f.options,
      );
      assert.equal(stopped.record.phase, 'stopped');
      const next = await f.open();
      f.holdNativeCleanup();
      runtime = await admitOwnedNativeFloorPlan(next, nativeConfig());
      assert.equal(runtime.sequence, 2);
      assert.notEqual(runtime.runId, firstRun);
      const read = await runtime.readImage(image.ctx, id(400), 1);
      assert.equal(read.data.length, image.bytes);
      assert.equal(createHash('sha256').update(read.data).digest('hex'), image.sha);
      const original = await runtime.database.transaction(
        image.ctx,
        async (q) =>
          (
            await q.query(
              'SELECT app_api.read_synthetic_floor_plan_attachment_original($1,$2) AS value',
              [id(400), image.attachment.operationId],
            )
          ).rows[0].value,
      );
      assert.deepEqual(original, image.saved);
      const closing = runtime.close();
      assert.throws(() => runtime.readImage(image.ctx, id(400), 1));
      await closing;
      f.allowConfirmedNativeCleanup();
      const inspect = await f.open();
      assert.equal(inspect.binding.databaseId, sql.binding.databaseId);
      assert.deepEqual(
        (
          await inspect.db.query(
            'SELECT (SELECT count(*)::int FROM app_private.owned_floor_plan_native_runs) AS runs,(SELECT count(*)::int FROM app_private.owned_floor_plan_native_stops) AS stops,(SELECT count(*)::int FROM app_private.synthetic_floor_plan_registrations) AS registrations,(SELECT count(*)::int FROM app_private.synthetic_floor_plan_attachments) AS attachments',
          )
        ).rows[0],
        { runs: 2, stops: 2, registrations: 1, attachments: 1 },
      );
    } finally {
      await runtime?.close();
      f.allowConfirmedNativeCleanup();
    }
  },
);

test(
  'actual new Windows process resumes protected DPAPI native core and exact original image/receipt after a recorded graceful stop',
  { skip: process.platform !== 'win32', timeout: 150000 },
  async (t) => {
    const f = await fixture(t, true, id(11), true),
      sql = await f.open(true);
    let runtime = await admitOwnedNativeFloorPlan(sql, nativeConfig());
    const image = await coreImage(runtime),
      firstRun = runtime.runId;
    await runtime.close();
    f.allowConfirmedNativeCleanup();
    const moduleUrl = new URL('./owned-floor-plan-sql.mjs', import.meta.url).href;
    const child = `import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';import {openOwnedFloorPlanSql,admitOwnedNativeFloorPlan} from ${JSON.stringify(moduleUrl)};const v=JSON.parse(readFileSync(0,'utf8'));const s=await openOwnedFloorPlanSql({mode:'owned-floor-plan-sql-fixture-v1',capsuleInput:v.input,initialize:false},v.env);const n=await admitOwnedNativeFloorPlan(s,v.config);try{const r=await n.readImage(v.ctx,v.listing,1);const a=await n.database.transaction(v.ctx,async q=>(await q.query('SELECT app_api.read_synthetic_floor_plan_attachment_original($1,$2) AS value',[v.listing,v.operation])).rows[0].value);const out={pid:process.pid,databaseId:s.binding.databaseId,sequence:n.sequence,runId:n.runId,bytes:r.data.length,sha:createHash('sha256').update(r.data).digest('hex'),attachment:a};await n.close();console.log(JSON.stringify(out));}finally{await n.close();}`;
    f.holdNativeCleanup();
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', child], {
      cwd: path.resolve(fileURLToPath(new URL('../../../', import.meta.url))),
      input: JSON.stringify({
        input: f.capsuleInput,
        env: mode,
        config: nativeConfig(),
        ctx: image.ctx,
        listing: id(400),
        operation: image.attachment.operationId,
      }),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 45000,
      maxBuffer: 1024 * 1024,
    });
    assert.equal(result.status, 0, result.stderr);
    const observed = JSON.parse(result.stdout.trim());
    assert.notEqual(observed.pid, process.pid);
    assert.equal(observed.databaseId, sql.binding.databaseId);
    assert.equal(observed.sequence, 2);
    assert.notEqual(observed.runId, firstRun);
    assert.equal(observed.sha, image.sha);
    assert.equal(observed.bytes, image.bytes);
    assert.deepEqual(observed.attachment, image.saved);
    f.allowConfirmedNativeCleanup();
    const inspect = await f.open();
    assert.deepEqual(
      (
        await inspect.db.query(
          'SELECT (SELECT count(*)::int FROM app_private.owned_floor_plan_native_runs) AS runs,(SELECT count(*)::int FROM app_private.owned_floor_plan_native_stops) AS stops,(SELECT count(*)::int FROM app_private.synthetic_floor_plan_registrations) AS registrations,(SELECT count(*)::int FROM app_private.synthetic_floor_plan_attachments) AS attachments',
        )
      ).rows[0],
      { runs: 2, stops: 2, registrations: 1, attachments: 1 },
    );
    t.diagnostic(
      JSON.stringify({
        ownedNativeCore: {
          actualNewWindowsProcess: true,
          protectedOwnerKey: 'windows-current-user-dpapi-v1',
          genuineSupervisedPng: true,
          originalDatabaseIdAndImageAndAttachmentPreserved: true,
          extraRegistrations: 0,
          extraAttachments: 0,
          gracefulRuns: 2,
          protectedStopRecords: 2,
          coreNativeProcessResumeVerified: true,
          opaquePermitsReconstructed: false,
          httpNextBrowserRestartVerified: false,
          outputBytes: image.bytes,
          outputSha256: image.sha,
        },
      }),
    );
  },
);

test(
  'native history refuses stale stop replay, missing originals and orphan forks before a replacement supervisor',
  { skip: process.platform !== 'win32', timeout: 120000 },
  async (t) => {
    const f = await fixture(t, false, id(11), true);
    const runs = [];
    for (let i = 0; i < 2; i++) {
      const sql = await f.open(i === 0),
        n = await admitOwnedNativeFloorPlan(sql, nativeConfig());
      runs.push(n.runId);
      await n.close();
      f.allowConfirmedNativeCleanup();
    }
    const first = nativeInput(f, runs[0], 'stopped').file,
      last = nativeInput(f, runs[1], 'stopped').file,
      original = await readFile(last);
    async function denied() {
      const sql = await f.open();
      await assert.rejects(admitOwnedNativeFloorPlan(sql, nativeConfig()));
      await sql.close();
    }
    await writeFile(last, await readFile(first));
    await denied();
    await writeFile(last, original);
    await rename(last, last + '.held');
    await denied();
    await rename(last + '.held', last);
    const orphan = nativeInput(f, randomUUID(), 'claimed').file;
    await writeFile(orphan, await readFile(nativeInput(f, runs[0], 'claimed').file));
    await denied();
    await rm(orphan);
    const sql = await f.open();
    assert.equal(
      (
        await sql.db.query(
          'SELECT count(*)::int AS n FROM app_private.owned_floor_plan_native_runs',
        )
      ).rows[0].n,
      2,
    );
  },
);

test(
  'native core refuses an uncertain worker without adding a claim or changing its retained journal',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const f = await fixture(t),
      sql = await f.open(true),
      resources = await reopenFloorPlanResources(f.identity);
    const binding = {
        jobId: randomUUID(),
        claimId: randomUUID(),
        attempt: 1,
        leaseNonce: randomUUID(),
      },
      worker = await resources.worker.reserve({ jobId: binding.jobId, claimId: binding.claimId }),
      attempt = await resources.journal.reserve(binding);
    await resources.worker.arm(worker.permit, attempt);
    await resources.close();
    const before = await tree(f.capsuleInput.nativeRoot);
    await assert.rejects(admitOwnedNativeFloorPlan(sql, nativeConfig()));
    await sql.close();
    assert.deepEqual(await tree(f.capsuleInput.nativeRoot), before);
    assert.equal(
      (await readdir(f.root)).filter((n) => n.startsWith('floor-plan-native-')).length,
      0,
    );
  },
);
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

test('owned runtime shares restricted API/media roles and queues original owner verification without stale-handle privilege reuse', async (t) => {
  const f = await fixture(t),
    session = await f.open(true);
  await assert.rejects(admitOwnedFloorPlanRuntimeDatabase({ ...session }));
  await assert.rejects(admitOwnedFloorPlanRuntimeDatabase(session));
  await admitOwnedFloorPlanResources(session);
  const pending = admitOwnedFloorPlanRuntimeDatabase(session);
  await assert.rejects(admitOwnedFloorPlanRuntimeDatabase(session));
  const runtime = await pending;
  assert.deepEqual(Object.keys(runtime), [
    'policy',
    'database',
    'mediaPool',
    'revalidate',
    'close',
  ]);
  const ctx = { tenantId: id(1), actorId: id(11), correlationId: randomUUID() };
  const role = await runtime.database.transaction(
    ctx,
    async (q) => (await q.query('SELECT current_user AS role,session_user AS login')).rows[0],
  );
  assert.deepEqual(role, { role: 'api_runtime', login: 'synthetic_staff_login' });
  await assert.rejects(
    runtime.database.transaction(ctx, (q) =>
      q.query('SELECT * FROM app_private.owned_floor_plan_rehearsal'),
    ),
  );
  let enter, release, stale;
  const entered = new Promise((r) => {
      enter = r;
    }),
    released = new Promise((r) => {
      release = r;
    });
  t.after(() => release());
  const held = runtime.database.transaction(ctx, async (q) => {
    stale = q;
    enter();
    await released;
    return 'committed';
  });
  await entered;
  let verified = false;
  const verification = runtime.revalidate().then((x) => {
    verified = true;
    return x;
  });
  await Promise.resolve();
  assert.equal(verified, false);
  release();
  assert.equal(await held, 'committed');
  assert.deepEqual(await verification, session.current);
  // The actual PGlite session now has the privileged owner login. The old API
  // lease must refuse rather than execute a private query under that identity.
  await assert.rejects(stale.query('SELECT * FROM app_private.owned_floor_plan_rehearsal'));
  const media = await runtime.mediaPool.connect();
  try {
    assert.deepEqual(
      (await media.query('SELECT current_user AS role,session_user AS login')).rows[0],
      { role: 'synthetic_staff_media_login', login: 'synthetic_staff_media_login' },
    );
  } finally {
    media.release();
  }
  assert.deepEqual(await runtime.revalidate(), session.current);
  await runtime.close();
  assert.equal((await f.open()).binding.databaseId, session.binding.databaseId);
});

test('owned runtime shutdown drains an active API transaction before releasing SQL ownership', async (t) => {
  const f = await fixture(t),
    session = await f.open(true);
  await admitOwnedFloorPlanResources(session);
  const runtime = await admitOwnedFloorPlanRuntimeDatabase(session);
  let enter, release;
  const entered = new Promise((r) => {
      enter = r;
    }),
    released = new Promise((r) => {
      release = r;
    });
  t.after(() => release());
  const held = runtime.database.transaction(
    { tenantId: id(1), actorId: id(11), correlationId: randomUUID() },
    async (q) => {
      enter();
      await released;
      return (await q.query('SELECT 1 AS value')).rows[0].value;
    },
  );
  await entered;
  let closed = false;
  const closing = runtime.close().then(() => {
    closed = true;
  });
  await Promise.resolve();
  assert.equal(closed, false);
  await assert.rejects(runtime.revalidate());
  assert.ok((await readdir(f.root)).includes('floor-plan-sql.lock'));
  release();
  assert.equal(await held, 1);
  await closing;
  assert.ok(!(await readdir(f.root)).includes('floor-plan-sql.lock'));
  await assert.rejects(runtime.database.checkConnection());
  await assert.rejects(admitOwnedFloorPlanRuntimeDatabase(session));
});

test('queued owner revalidation refuses current revocation and fences later runtime requests without restoring authority', async (t) => {
  const f = await fixture(t),
    session = await f.open(true);
  await admitOwnedFloorPlanResources(session);
  const runtime = await admitOwnedFloorPlanRuntimeDatabase(session);
  // Explicit privileged synthetic fixture mutation, with no admitted API/media
  // lease; this is not a signed membership workflow or production control.
  await session.db.exec('SET SESSION AUTHORIZATION postgres; RESET ROLE;');
  await session.db.query(
    'UPDATE app_private.memberships SET active=false,revoked_at=now() WHERE user_id=$1',
    [id(11)],
  );
  await assert.rejects(runtime.revalidate());
  await assert.rejects(runtime.database.checkConnection());
  await runtime.close();
  await assert.rejects(f.open());
});

test(
  'shared services genuinely process an owned-fixture PNG and preserve exact image/SQL receipts after same-process SQL and resource reopen without another supervisor',
  { skip: process.platform !== 'win32', timeout: 120000 },
  async (t) => {
    // Explicit fresh disposable composition proof, not a historical native-runtime
    // adoption API. The extra resource handle is test-only, never returned by admission.
    const f = await fixture(t, false, id(11), true),
      session = await f.open(true);
    await admitOwnedFloorPlanResources(session);
    const runtime = await admitOwnedFloorPlanRuntimeDatabase(session);
    const resources = await reopenFloorPlanResources(f.identity);
    let supervisor, services;
    try {
      supervisor = await createWindowsSyntheticSupervisor({
        attemptParent: f.identity.attemptParent,
        powerShellPath:
          process.env.REALTOR_TEST_POWERSHELL ??
          path.join(
            os.homedir(),
            '.cache',
            'codex-runtimes',
            'codex-primary-runtime',
            'dependencies',
            'native',
            'powershell',
            'pwsh.exe',
          ),
      });
      services = await createSyntheticFloorPlanServices({
        tenantId: id(1),
        database: runtime.database,
        mediaPool: runtime.mediaPool,
        resources,
        supervisor,
      });
      const context = { tenantId: id(1), actorId: id(11), correlationId: randomUUID() };
      const command = {
        listingId: id(400),
        revision: 1,
        requestId: randomUUID(),
        expectedVersion: '3',
      };
      let seed = 123;
      const source = syntheticPng(256, 256, () => {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        return [seed & 255, (seed >>> 8) & 255, (seed >>> 16) & 255, 255];
      });
      assert.ok(source.length > 65536);
      const prepared = await services.prepare(context, command, source);
      assert.equal(prepared.state, 'prepared');
      assert.equal(prepared.prepared.width, 256);
      assert.deepEqual(await services.recover(context, command), prepared);
      const attachment = {
        policy: 'synthetic-floor-plan-attachment-command-v1',
        ...command,
        operationId: randomUUID(),
      };
      const saved = await runtime.database.transaction(
        context,
        async (q) =>
          (
            await q.query(
              'SELECT app_api.save_synthetic_floor_plan_attachment($1::jsonb) AS value',
              [JSON.stringify(attachment)],
            )
          ).rows[0].value,
      );
      const image = await services.readImage(context, command.listingId, 1);
      assert.equal(image.state, 'ready');
      assert.equal(image.data.length, prepared.prepared.bytes);
      const outputSha = createHash('sha256').update(image.data).digest('hex');
      assert.equal(outputSha, prepared.prepared.sha256);
      const registration = await runtime.database.transaction(
        context,
        async (q) =>
          (
            await q.query('SELECT app_api.read_synthetic_floor_plan_registration($1,$2) AS value', [
              command.listingId,
              command.requestId,
            ])
          ).rows[0].value,
      );
      assert.equal(registration.source.sha256, createHash('sha256').update(source).digest('hex'));
      assert.equal(registration.source.bytes, source.length);
      await runtime.revalidate();
      const countSql =
        'SELECT (SELECT count(*)::int FROM app_private.synthetic_floor_plan_registrations) AS registrations,(SELECT count(*)::int FROM app_private.synthetic_floor_plan_outputs) AS outputs,(SELECT count(*)::int FROM app_private.synthetic_floor_plan_attachments) AS attachments';
      const counts = (await session.db.query(countSql)).rows[0];
      assert.deepEqual(counts, { registrations: 1, outputs: 1, attachments: 1 });
      const closed = await services.close();
      assert.equal(closed.workerState, 'idle');
      assert.equal(ownsWindowsSyntheticParent(supervisor, f.identity.attemptParent), true);
      assert.equal(ownsWindowsSyntheticParent(supervisor, f.root), false);
      assert.equal(ownsWindowsSyntheticParent({ ...supervisor }, f.identity.attemptParent), false);
      assert.equal(ownsWindowsSyntheticRetirement(supervisor, closed.retirement), true);
      assert.equal(
        ownsWindowsSyntheticRetirement(supervisor, JSON.parse(JSON.stringify(closed.retirement))),
        false,
      );
      assert.throws(() =>
        services.prepare(context, { ...command, requestId: randomUUID() }, source),
      );
      f.allowConfirmedNativeCleanup();
      await runtime.close();
      const next = await f.open();
      const admitted = await admitOwnedFloorPlanResources(next);
      const nextRuntime = await admitOwnedFloorPlanRuntimeDatabase(next);
      assert.equal(next.binding.databaseId, session.binding.databaseId);
      assert.deepEqual(admitted.identity, f.identity);
      const original = await nextRuntime.database.transaction(
        context,
        async (q) =>
          (
            await q.query('SELECT app_api.read_synthetic_floor_plan_registration($1,$2) AS value', [
              command.listingId,
              command.requestId,
            ])
          ).rows[0].value,
      );
      assert.deepEqual(original, registration);
      const originalAttachment = await nextRuntime.database.transaction(
        context,
        async (q) =>
          (
            await q.query(
              'SELECT app_api.read_synthetic_floor_plan_attachment_original($1,$2) AS value',
              [command.listingId, attachment.operationId],
            )
          ).rows[0].value,
      );
      assert.deepEqual(originalAttachment, saved);
      const retained = await reopenFloorPlanResources(admitted.identity);
      try {
        const lease = saved.output.lease;
        const bytes = await retained.outputStore.read({
          jobId: lease.registration.binding.jobId,
          objectId: lease.outputObjectId,
          generationId: lease.leaseNonce,
          kind: 'output',
        });
        assert.equal(bytes.data.length, image.data.length);
        assert.equal(createHash('sha256').update(bytes.data).digest('hex'), outputSha);
        assert.equal(bytes.receipt.sha256, outputSha);
      } finally {
        await retained.close();
      }
      await nextRuntime.revalidate();
      assert.deepEqual((await next.db.query(countSql)).rows[0], counts);
      await nextRuntime.close();
      t.diagnostic(
        JSON.stringify({
          ownedFloorPlanServices: {
            genuineSupervisedPng: true,
            sourceBytes: source.length,
            outputBytes: image.data.length,
            outputSha256: outputSha,
            originalDatabaseAndResourceIdsPreserved: true,
            originalRegistrationAndAttachmentPreserved: true,
            extraRegistrations: 0,
            extraAttachments: 0,
            secondSupervisorCreated: false,
            sameNodeProcessSqlAndResourceReopen: true,
            originalRetirementPermitVerified: true,
            historicalPermitReconstructed: false,
            protectedNativeHandoffVerified: false,
            httpNextBrowserRestartVerified: false,
          },
        }),
      );
    } finally {
      const permit = services
        ? (await services.close()).retirement
        : supervisor
          ? await retireWindowsSyntheticSupervisor(supervisor)
          : null;
      if (supervisor && ownsWindowsSyntheticRetirement(supervisor, permit)) {
        f.allowConfirmedNativeCleanup();
        await resources.close();
        await session.close();
      }
    }
  },
);
