/** Private synthetic native generation ledger. No supervisor is created here. */
import path from 'node:path';
import { readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import {
  loadOwnedFloorPlanNativeRecord,
  sealOwnedFloorPlanNativeRecord,
} from '../../../scripts/floor-plan-resource-custody.mjs';
const fail = () => {
  throw Error('Owned native floor-plan history unavailable.');
};
const file = (c, id, phase) => ({
  ...c.input,
  file: path.join(path.dirname(c.input.file), `floor-plan-native-${id}-${phase}.sealed.json`),
});
const base = (c, sequence, runId, previousRunId, previousStopDigest) => ({
  version: 1,
  sequence,
  runId,
  previousRunId,
  previousStopDigest,
  databaseId: c.binding.databaseId,
  resourceDigest: c.binding.resourceDigest,
  workerId: c.resources.identity.worker.workerId,
});
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export async function readOwnedNativeHistory(c, pending) {
  const history = await c.owner(async (q) => {
    const tables = (
      await q.query(
        "SELECT to_regclass('app_private.owned_floor_plan_native_runs') IS NOT NULL AND to_regclass('app_private.owned_floor_plan_native_stops') IS NOT NULL AS present",
      )
    ).rows[0];
    if (!tables?.present) fail();
    return {
      runs: (
        await q.query(
          'SELECT sequence::int AS sequence,run_id,previous_run_id,claim_digest FROM app_private.owned_floor_plan_native_runs ORDER BY sequence',
        )
      ).rows,
      stops: (
        await q.query('SELECT run_id,stop_digest FROM app_private.owned_floor_plan_native_stops')
      ).rows,
    };
  });
  const files = (await readdir(path.dirname(c.input.file))).filter((n) =>
    n.startsWith('floor-plan-native-'),
  );
  if (history.runs.length > 32 || history.stops.length > 32 || files.length > 64) fail();
  const expected = new Set();
  let previous = null,
    previousStop = null;
  for (let index = 0; index < history.runs.length; index++) {
    const row = history.runs[index],
      sequence = index + 1;
    if (row.sequence !== sequence || row.previous_run_id !== previous) fail();
    const claimInput = file(c, row.run_id, 'claimed'),
      claim = await loadOwnedFloorPlanNativeRecord(claimInput, c.env, c.options);
    const wanted = {
      ...base(c, sequence, row.run_id, previous, previousStop),
      phase: 'claimed',
      claimDigest: null,
    };
    if (!same(claim.record, wanted) || claim.recordDigest !== row.claim_digest) fail();
    expected.add(path.basename(claimInput.file));
    const stop = history.stops.find((s) => s.run_id === row.run_id);
    if (!stop) {
      if (
        index !== history.runs.length - 1 ||
        !pending ||
        !same(pending.record, wanted) ||
        pending.claimDigest !== row.claim_digest
      )
        fail();
      previous = row.run_id;
      previousStop = null;
      continue;
    }
    const stopInput = file(c, row.run_id, 'stopped'),
      observed = await loadOwnedFloorPlanNativeRecord(stopInput, c.env, c.options);
    if (
      !same(observed.record, { ...wanted, phase: 'stopped', claimDigest: row.claim_digest }) ||
      observed.recordDigest !== stop.stop_digest
    )
      fail();
    expected.add(path.basename(stopInput.file));
    previous = row.run_id;
    previousStop = stop.stop_digest;
  }
  if (
    history.stops.some((s) => !history.runs.some((r) => r.run_id === s.run_id)) ||
    files.length !== expected.size ||
    files.some((n) => !expected.has(n))
  )
    fail();
  if (!history.runs.length) {
    if (pending || (await readdir(c.resources.identity.attemptParent)).length) fail();
    const virgin = await c.owner(
      async (q) =>
        (
          await q.query(
            'SELECT NOT EXISTS(SELECT 1 FROM app_private.synthetic_floor_plan_registrations) AND NOT EXISTS(SELECT 1 FROM app_private.synthetic_floor_plan_leases) AND NOT EXISTS(SELECT 1 FROM app_private.synthetic_floor_plan_outputs) AS virgin',
          )
        ).rows[0]?.virgin,
    );
    if (!virgin) fail();
  }
  return Object.freeze({
    sequence: history.runs.length,
    runId: previous,
    stopDigest: previousStop,
  });
}

export async function claimOwnedNativeRun(c, head) {
  if (head.sequence >= 32) fail();
  const record = Object.freeze({
    ...base(c, head.sequence + 1, randomUUID(), head.runId, head.stopDigest),
    phase: 'claimed',
    claimDigest: null,
  });
  const sealed = await sealOwnedFloorPlanNativeRecord(
    file(c, record.runId, 'claimed'),
    record,
    c.env,
    c.options,
  );
  await c.owner((q) =>
    q.query(
      'INSERT INTO app_private.owned_floor_plan_native_runs(sequence,run_id,previous_run_id,claim_digest) VALUES($1,$2,$3,$4)',
      [record.sequence, record.runId, record.previousRunId, sealed.recordDigest],
    ),
  );
  const run = Object.freeze({ record, claimDigest: sealed.recordDigest });
  const observed = await readOwnedNativeHistory(c, run);
  if (observed.runId !== record.runId || observed.stopDigest !== null) fail();
  return run;
}

export async function stopOwnedNativeRun(c, run, supervisor, outcome) {
  if (outcome?.workerState !== 'idle') fail();
  await readOwnedNativeHistory(c, run);
  const record = Object.freeze({ ...run.record, phase: 'stopped', claimDigest: run.claimDigest });
  const sealed = await sealOwnedFloorPlanNativeRecord(
    file(c, record.runId, 'stopped'),
    record,
    c.env,
    c.options,
    { supervisor, retirement: outcome.retirement },
  );
  await c.owner((q) =>
    q.query(
      'INSERT INTO app_private.owned_floor_plan_native_stops(run_id,stop_digest) VALUES($1,$2)',
      [record.runId, sealed.recordDigest],
    ),
  );
  const head = await readOwnedNativeHistory(c);
  if (head.runId !== record.runId || head.stopDigest !== sealed.recordDigest) fail();
  return head;
}
