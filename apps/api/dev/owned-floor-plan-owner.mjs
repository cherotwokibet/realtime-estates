/** Private SQL/HTTP owner and held web-port foundation. No Next/browser child is launched. */
import { isProxy } from 'node:util/types';
import path from 'node:path';
import { reserveLoopbackPort } from '../../../scripts/loopback-port.mjs';
import {
  openOwnedFloorPlanSql,
  snapshotOwnedFloorPlanCapsule,
  admitOwnedFloorPlanResources,
  admitOwnedFloorPlanRuntimeDatabase,
} from './owned-floor-plan-sql.mjs';
import { startOwnedFloorPlanHttp } from './owned-floor-plan-http.mjs';
import {
  OWNED_FLOOR_PLAN_TRANSPORT_FILE,
  assertOwnedFloorPlanTransportAbsent,
  sealOwnedFloorPlanTransport,
  loadOwnedFloorPlanTransport,
} from '../../../scripts/floor-plan-resource-custody.mjs';
const transportMode = 'owned-native-floor-plan-transport-owner-v1';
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
    !['owned-native-floor-plan-owner-v1', transportMode].includes(selected.mode) ||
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
    let webReservation, authorityReservation, apiReservation, sql, http, stopping;
    const close = () =>
      (stopping ??= (async () => {
        // The HTTP facade fences and drains network before verified native retirement.
        // Any uncertain HTTP/native close retains SQL and the reserved web port.
        if (http) await http.close();
        else await sql?.close();
        await apiReservation?.release();
        await authorityReservation?.release();
        await webReservation?.release();
      })());
    try {
      const protectedTransport = selected.mode === transportMode;
      let ports = {
        nextPort: selected.nextPort,
        authorityPort: selected.authorityPort,
        apiPort: selected.apiPort,
      };
      let transportInput, transport;
      if (protectedTransport) {
        transportInput = {
          ...selected.capsuleInput,
          file: path.join(
            path.dirname(selected.capsuleInput.file),
            OWNED_FLOOR_PLAN_TRANSPORT_FILE,
          ),
        };
        if (selected.initialize) await assertOwnedFloorPlanTransportAbsent(transportInput, env);
        else {
          const original = await loadOwnedFloorPlanTransport(transportInput, env, options);
          transport = original.transport;
          for (const key of ['nextPort', 'authorityPort', 'apiPort']) {
            if (ports[key] !== 0 && ports[key] !== transport[key]) fail();
            ports[key] = transport[key];
          }
        }
      }
      webReservation = await reserveLoopbackPort(ports.nextPort);
      if (protectedTransport) {
        authorityReservation = await reserveLoopbackPort(ports.authorityPort);
        apiReservation = await reserveLoopbackPort(ports.apiPort);
        ports = {
          nextPort: webReservation.port,
          authorityPort: authorityReservation.port,
          apiPort: apiReservation.port,
        };
      }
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
      let databaseView;
      if (protectedTransport) {
        await admitOwnedFloorPlanResources(sql);
        databaseView = await admitOwnedFloorPlanRuntimeDatabase(sql);
      }
      // The maintained HTTP constructor reacquires these exact ports before its core claim.
      // A handoff collision refuses without choosing another port or starting a supervisor.
      await authorityReservation?.release();
      await apiReservation?.release();
      http = await startOwnedFloorPlanHttp(sql, {
        mode: 'owned-native-floor-plan-http-v1',
        powerShellPath: selected.powerShellPath,
        authorityPort: ports.authorityPort,
        apiPort: ports.apiPort,
      });
      if (protectedTransport) {
        if (selected.initialize) {
          const facts = {
            version: 1,
            databaseId: sql.binding.databaseId,
            resourceDigest: sql.binding.resourceDigest,
            ...ports,
          };
          await sealOwnedFloorPlanTransport(transportInput, facts, env, options);
        }
        const original = await loadOwnedFloorPlanTransport(transportInput, env, options);
        transport = original.transport;
        if (
          transport.databaseId !== sql.binding.databaseId ||
          transport.resourceDigest !== sql.binding.resourceDigest ||
          transport.nextPort !== webReservation.port ||
          http.issuer !== `http://127.0.0.1:${transport.authorityPort}` ||
          http.origin !== `http://127.0.0.1:${transport.apiPort}`
        )
          fail();
        // Custody IO must not restore authority revoked while transport was authenticated.
        await databaseView.revalidate();
      }
      // Export facts and one complete close path, never the SQL or HTTP control handles.
      const facade = {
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
      };
      if (protectedTransport) facade.transportPolicy = 'owned-floor-plan-transport-custody-v1';
      return Object.freeze(
        Object.defineProperty(facade, 'bearerToken', {
          value: http.bearerToken,
          enumerable: false,
        }),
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
