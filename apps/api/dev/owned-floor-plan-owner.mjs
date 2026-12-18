/** Private SQL/HTTP owner and held web-port foundation. No Next/browser child is launched. */
import { isProxy } from 'node:util/types';
import { reserveLoopbackPort } from '../../../scripts/loopback-port.mjs';
import { openOwnedFloorPlanSql, snapshotOwnedFloorPlanCapsule } from './owned-floor-plan-sql.mjs';
import { startOwnedFloorPlanHttp } from './owned-floor-plan-http.mjs';
const fail = () => {
  throw Error('Explicit owned floor-plan owner unavailable.');
};
const keys = [
  'mode',
  'capsuleInput',
  'initialize',
  'powerShellPath',
  'authorityPort',
  'apiPort',
  'nextPort',
];
function configuration(input, env) {
  if (
    !input ||
    typeof input !== 'object' ||
    isProxy(input) ||
    Object.getPrototypeOf(input) !== Object.prototype ||
    Reflect.ownKeys(input).length !== keys.length ||
    !env ||
    typeof env !== 'object' ||
    isProxy(env)
  )
    fail();
  const selected = {},
    capturedEnv = {};
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(input, key);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail();
    selected[key] = d.value;
  }
  selected.capsuleInput = snapshotOwnedFloorPlanCapsule(selected.capsuleInput);
  for (const key of [
    'NODE_ENV',
    'PRIVATE_RECOVERY_CUSTODY_MODE',
    'PRIVATE_RECOVERY_MODE',
    'PRIVATE_RECOVERY_STORAGE_KEY',
  ]) {
    const d = Object.getOwnPropertyDescriptor(env, key);
    if (d && (!d.enumerable || !Object.hasOwn(d, 'value'))) fail();
    capturedEnv[key] = d?.value;
  }
  if (
    process.env.NODE_ENV === 'production' ||
    capturedEnv.NODE_ENV === 'production' ||
    capturedEnv.PRIVATE_RECOVERY_CUSTODY_MODE !== 'synthetic-windows-owner-v1' ||
    capturedEnv.PRIVATE_RECOVERY_MODE !== undefined ||
    capturedEnv.PRIVATE_RECOVERY_STORAGE_KEY !== undefined ||
    selected.mode !== 'owned-native-floor-plan-owner-v1' ||
    typeof selected.initialize !== 'boolean' ||
    typeof selected.powerShellPath !== 'string' ||
    !selected.powerShellPath.length ||
    ![selected.authorityPort, selected.apiPort, selected.nextPort].every(
      (p) => Number.isInteger(p) && p >= 0 && p <= 65535,
    ) ||
    new Set([selected.authorityPort, selected.apiPort, selected.nextPort].filter((p) => p !== 0))
      .size !==
      [selected.authorityPort, selected.apiPort, selected.nextPort].filter((p) => p !== 0).length
  )
    fail();
  return { selected: Object.freeze(selected), env: Object.freeze(capturedEnv) };
}
export function startOwnedFloorPlanOwner(input, env = process.env, options) {
  let captured;
  try {
    captured = configuration(input, env);
  } catch (error) {
    return Promise.reject(error);
  }
  return (async () => {
    const { selected, env } = captured;
    let webReservation, sql, http, stopping;
    const close = () =>
      (stopping ??= (async () => {
        // The HTTP facade fences and drains network before verified native retirement.
        // Any uncertain HTTP/native close retains SQL and the reserved web port.
        if (http) await http.close();
        else await sql?.close();
        await webReservation?.release();
      })());
    try {
      webReservation = await reserveLoopbackPort(selected.nextPort);
      if (process.platform !== 'win32') fail();
      sql = await openOwnedFloorPlanSql(
        {
          mode: 'owned-floor-plan-sql-fixture-v1',
          capsuleInput: selected.capsuleInput,
          initialize: selected.initialize,
        },
        env,
        options,
      );
      http = await startOwnedFloorPlanHttp(sql, {
        mode: 'owned-native-floor-plan-http-v1',
        powerShellPath: selected.powerShellPath,
        authorityPort: selected.authorityPort,
        apiPort: selected.apiPort,
      });
      // Export facts and one complete close path, never the SQL or HTTP control handles.
      return Object.freeze(
        Object.defineProperty(
          {
            policy: selected.mode,
            origin: http.origin,
            issuer: http.issuer,
            expiresAt: http.expiresAt,
            databaseId: sql.binding.databaseId,
            runId: http.runId,
            sequence: http.sequence,
            reservedNextPort: webReservation.port,
            nextStarted: false,
            close,
          },
          'bearerToken',
          { value: http.bearerToken, enumerable: false },
        ),
      );
    } catch (error) {
      try {
        await close();
      } catch (cleanup) {
        throw new AggregateError(
          [error, cleanup],
          'Owned floor-plan owner retirement unconfirmed.',
        );
      }
      throw error;
    }
  })();
}
