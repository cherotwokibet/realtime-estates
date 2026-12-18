/** Explicit synthetic HTTP adapter over an original owned native core. No Next/browser. */
import { isProxy } from 'node:util/types';
import { reserveLoopbackPort } from '../../../scripts/loopback-port.mjs';
import { admitOwnedNativeFloorPlan } from './owned-floor-plan-sql.mjs';
import { createApiService } from '../dist/service.js';
import { createDevelopmentServer } from '../dist/http.js';
import { parseBearerHeader } from '../dist/auth.js';
import {
  startSyntheticStaffAuthority,
  listenSyntheticLoopback,
  closeSyntheticServer,
  guardSyntheticStaffRequest,
} from './staff-loopback-authority.mjs';
const sessions = new WeakSet();
export function startOwnedFloorPlanHttp(session, configuration) {
  if (!session || typeof session !== 'object' || isProxy(session) || sessions.has(session))
    return Promise.reject(Error('Original owned HTTP session required.'));
  const keys = ['mode', 'powerShellPath', 'authorityPort', 'apiPort'],
    selected = {};
  if (
    !configuration ||
    typeof configuration !== 'object' ||
    isProxy(configuration) ||
    Object.getPrototypeOf(configuration) !== Object.prototype ||
    Reflect.ownKeys(configuration).length !== keys.length
  )
    return Promise.reject(Error('Explicit owned HTTP configuration required.'));
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(configuration, key);
    if (!d?.enumerable || !Object.hasOwn(d, 'value'))
      return Promise.reject(Error('Invalid HTTP configuration.'));
    selected[key] = d.value;
  }
  if (
    process.env.NODE_ENV === 'production' ||
    selected.mode !== 'owned-native-floor-plan-http-v1' ||
    typeof selected.powerShellPath !== 'string' ||
    ![selected.authorityPort, selected.apiPort].every(
      (p) => Number.isInteger(p) && p >= 0 && p <= 65535,
    )
  )
    return Promise.reject(Error('Invalid HTTP configuration.'));
  sessions.add(session);
  return (async () => {
    let authorityReservation, apiReservation, core, authority, server, origin, closing;
    let fenced = true;
    const close = () => {
      fenced = true;
      return (closing ??= (async () => {
        // Never release core SQL ownership through a generic cleanup finally.
        await closeSyntheticServer(server);
        await authority?.close();
        await core?.close();
        await apiReservation?.release();
        await authorityReservation?.release();
      })());
    };
    try {
      authorityReservation = await reserveLoopbackPort(selected.authorityPort);
      apiReservation = await reserveLoopbackPort(selected.apiPort);
      core = await admitOwnedNativeFloorPlan(session, {
        mode: 'owned-native-floor-plan-core-v1',
        powerShellPath: selected.powerShellPath,
      });
      await authorityReservation.release();
      authority = await startSyntheticStaffAuthority(authorityReservation.port);
      const bearerToken = await authority.issueToken(session.scope.actorId);
      await authority.verify(bearerToken);
      const service = createApiService({
        database: core.database,
        tenantId: '00000000-0000-4000-8000-000000000001',
        privacyNoticeVersion: 'synthetic-staff-notice-v1',
        privateOperationResolutionMode: 'synthetic-serialized-original-v1',
        floorPlanMode: 'synthetic-private-floor-plan-v1',
        floorPlanPreparation: {
          prepare: (...args) => core.prepare(...args),
          recover: (...args) => core.recover(...args),
        },
        floorPlanImageRead: (...args) => core.readImage(...args),
        verifyAuthorization: (request) =>
          authority.verify(parseBearerHeader(request.headers.get('authorization') ?? undefined)),
      });
      const handle = async (request, source) => {
        if (fenced)
          return Response.json(
            { error: { code: 'UNAVAILABLE' } },
            { status: 503, headers: { 'Cache-Control': 'no-store' } },
          );
        const denied = guardSyntheticStaffRequest(request, origin);
        if (denied) return denied;
        const url = new URL(request.url);
        if (
          url.search ||
          !/^\/v2\/staff\/listings\/[0-9a-f-]{36}\/floor-plan-(?:inputs|images|operations|revisions)\//.test(
            url.pathname,
          )
        )
          return Response.json(
            { error: { code: 'NOT_FOUND' } },
            { status: 404, headers: { 'Cache-Control': 'no-store' } },
          );
        const response = await service(request, source);
        response.headers.set('X-Synthetic-Staff-Preview', 'true');
        return response;
      };
      server = createDevelopmentServer(
        (request) => handle(request),
        new WeakMap(),
        undefined,
        undefined,
        handle,
      );
      await apiReservation.release();
      origin = await listenSyntheticLoopback(server, apiReservation.port);
      await core.database.transaction(
        { tenantId: '00000000-0000-4000-8000-000000000001', actorId: session.scope.actorId },
        (q) => q.query('SELECT 1'),
      );
      fenced = false;
      return Object.freeze(
        Object.defineProperty(
          {
            policy: selected.mode,
            origin,
            issuer: authority.issuer,
            expiresAt: authority.expiresAt,
            runId: core.runId,
            sequence: core.sequence,
            close,
          },
          'bearerToken',
          { value: bearerToken, enumerable: false },
        ),
      );
    } catch (error) {
      try {
        await close();
      } catch (cleanup) {
        throw new AggregateError([error, cleanup], 'Owned HTTP startup/retirement unconfirmed.');
      }
      throw error;
    }
  })();
}
