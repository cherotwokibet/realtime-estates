import { timingSafeEqual } from 'node:crypto';
import {
  validateOperatorDirectory,
  parsePlatformSupportJson,
  validateOperatorSupportRead,
  validateOperatorSupportAuthority,
} from '@realtor/domain';
import type { createFirebaseOperatorBrowserIdentity } from './firebase-browser-identity.js';
type Bridge = ReturnType<typeof createFirebaseOperatorBrowserIdentity>;
const hopHeader = 'x-realtor-operator-hop';
const paths = new Set([
  '/operator/auth/login',
  '/operator/auth/firebase',
  '/operator/auth/session',
  '/operator/auth/logout',
  '/operator/api/directory',
]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const opaque = /^[A-Za-z0-9_-]{43}$/;
const supportGrant = (path: string) =>
  /^\/operator\/api\/support\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.exec(
    path,
  )?.[1] ?? null;
const authorityGrant = (path: string) =>
  /^\/operator\/internal\/support\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/authority$/.exec(
    path,
  )?.[1] ?? null;
type Env = Readonly<Record<string, string | undefined>>;
export interface OperatorGatewayConfig {
  readonly applicationOrigin: string;
  readonly gatewayOrigin: string;
  readonly hopKey: string;
  readonly projectId: string;
  readonly authTenantId?: string;
}
/** Owned nonproduction transport only. No company config, role/token fallback or paid provisioning. */
export function readOperatorGatewayEnvironment(env: Env): OperatorGatewayConfig | null {
  if (env.OPERATOR_BROWSER_GATEWAY_CONFIG === undefined) return null;
  if (
    env.NODE_ENV !== 'development' ||
    env.APP_ENV !== 'staging' ||
    env.FIREBASE_AUTH_EMULATOR_HOST !== undefined
  )
    throw Error('Operator gateway is unavailable.');
  if (env.OPERATOR_BROWSER_GATEWAY_CONFIG.length > 4096) throw Error('Invalid operator gateway.');
  const c = JSON.parse(env.OPERATOR_BROWSER_GATEWAY_CONFIG);
  if (
    !c ||
    typeof c !== 'object' ||
    Array.isArray(c) ||
    Object.keys(c).some(
      (k) =>
        !['mode', 'applicationOrigin', 'gatewayOrigin', 'projectId', 'authTenantId'].includes(k),
    ) ||
    c.mode !== 'synthetic-operator-gateway-v1' ||
    typeof c.projectId !== 'string' ||
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(c.projectId) ||
    (c.authTenantId !== undefined &&
      (typeof c.authTenantId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(c.authTenantId)))
  )
    throw Error('Invalid operator gateway.');
  const origin = new URL(c.applicationOrigin),
    gateway = new URL(c.gatewayOrigin),
    hopKey = env.OPERATOR_BROWSER_HOP_KEY;
  for (const u of [origin, gateway])
    if (
      u.protocol !== 'http:' ||
      u.hostname !== '127.0.0.1' ||
      u.pathname !== '/' ||
      u.search ||
      u.hash ||
      u.username ||
      u.password
    )
      throw Error('Owned loopback origins required.');
  if (
    origin.origin !== c.applicationOrigin ||
    gateway.origin !== c.gatewayOrigin ||
    origin.origin === gateway.origin ||
    !hopKey ||
    !/^[0-9a-f]{64}$/.test(hopKey)
  )
    throw Error('Invalid operator gateway.');
  return Object.freeze({
    applicationOrigin: origin.origin,
    gatewayOrigin: gateway.origin,
    hopKey,
    projectId: c.projectId,
    ...(c.authTenantId ? { authTenantId: c.authTenantId } : {}),
  });
}
function reply(status: number, value: unknown) {
  return Response.json(value, {
    status,
    headers: {
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      vary: 'Cookie',
    },
  });
}
async function bytes(body: Request | Response, max: number) {
  const reader = body.body?.getReader();
  if (!reader) return '';
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.length;
      if (length > max) throw Error();
      parts.push(next.value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const all = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(all);
}
function publicSession(value: unknown) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(',') !== 'account,csrf'
  )
    throw Error();
  const v = value as Record<string, unknown>;
  if (v.account === null && v.csrf === null) return { account: null, csrf: null };
  if (
    !v.account ||
    typeof v.account !== 'object' ||
    Array.isArray(v.account) ||
    Object.keys(v.account).sort().join(',') !== 'expiresAt,operatorId' ||
    typeof v.csrf !== 'string' ||
    !opaque.test(v.csrf)
  )
    throw Error();
  const a = v.account as Record<string, unknown>;
  if (
    typeof a.operatorId !== 'string' ||
    !uuid.test(a.operatorId) ||
    typeof a.expiresAt !== 'string' ||
    !Number.isFinite(Date.parse(a.expiresAt)) ||
    new Date(a.expiresAt).toISOString() !== a.expiresAt ||
    Date.parse(a.expiresAt) <= Date.now()
  )
    throw Error();
  return { account: { operatorId: a.operatorId, expiresAt: a.expiresAt }, csrf: v.csrf };
}
function forged(request: Request) {
  let bad = false;
  request.headers.forEach((_value, name) => {
    if (
      name === 'x-role' ||
      name.startsWith('x-actor') ||
      name.startsWith('x-tenant') ||
      name.startsWith('x-company') ||
      name.startsWith('x-platform')
    )
      bad = true;
  });
  return bad;
}
function cleanHeaders(request: Request) {
  const h = new Headers();
  for (const name of ['cookie', 'origin', 'content-type', 'sec-fetch-site', 'x-csrf-token']) {
    const v = request.headers.get(name);
    if (v !== null) h.set(name, v);
  }
  return h;
}
/** Mount in the isolated operator service. The ordinary tenant API must not receive its hop key. */
export function createOperatorBrowserGatewayBackend(
  input: { readonly mode?: 'synthetic-operator-gateway-v1'; readonly hopKey: string },
  bridge: Bridge,
  directory: (
    identity: Awaited<ReturnType<Bridge['authenticate']>>,
    request: Request,
  ) => Promise<Response>,
  support?: {
    read: (
      identity: Awaited<ReturnType<Bridge['authenticate']>>,
      grant: string,
      request: Request,
    ) => Promise<Response>;
    authority: (
      identity: Awaited<ReturnType<Bridge['authenticate']>>,
      grant: string,
      request: Request,
    ) => Promise<Response>;
  },
) {
  const hopKey = input.hopKey;
  if (
    input.mode !== 'synthetic-operator-gateway-v1' ||
    process.env.NODE_ENV === 'production' ||
    !/^[0-9a-f]{64}$/.test(hopKey)
  )
    throw Error('Operator gateway is not activated.');
  return async (request: Request): Promise<Response> => {
    try {
      const supplied = request.headers.get(hopHeader),
        url = new URL(request.url);
      if (
        process.env.NODE_ENV === 'production' ||
        !supplied ||
        !/^[0-9a-f]{64}$/.test(supplied) ||
        !timingSafeEqual(Buffer.from(supplied), Buffer.from(hopKey)) ||
        (!paths.has(url.pathname) &&
          !supportGrant(url.pathname) &&
          !authorityGrant(url.pathname)) ||
        url.search ||
        url.hash ||
        request.headers.has('authorization') ||
        forged(request)
      )
        return reply(404, { error: 'UNAVAILABLE' });
      const normalized = new Request(bridge.applicationOrigin + url.pathname, {
        method: request.method,
        headers: cleanHeaders(request),
        signal: request.signal,
        ...(request.method === 'POST' ? { body: await bytes(request, 16384) } : {}),
      });
      const grant = supportGrant(url.pathname),
        authority = authorityGrant(url.pathname);
      if (grant || authority) {
        if (request.method !== 'GET' || request.body || request.headers.has('content-type'))
          throw Error();
        if (!support) return reply(404, { error: 'UNAVAILABLE' });
        const identity = await bridge.authenticate(normalized);
        // Preserve the exact service Response so its Node private-release guard remains attached.
        return await (grant
          ? support.read(identity, grant, normalized)
          : support.authority(identity, authority!, normalized));
      }
      if (url.pathname === '/operator/api/directory') {
        if (request.method !== 'GET' || request.body || request.headers.has('content-type'))
          throw Error();
        return await directory(await bridge.authenticate(normalized), normalized);
      }
      return await bridge.handle(normalized);
    } catch {
      return reply(401, { error: 'OPERATOR_UNAVAILABLE' });
    }
  };
}
/** Maintained Next boundary: cookie/session public DTO only, no provider token response. */
export function createOperatorBrowserGatewayFrontend(
  config: OperatorGatewayConfig,
  transport: typeof fetch = fetch,
) {
  const c = Object.freeze({ ...config });
  async function call(path: string, request: Request) {
    const h = cleanHeaders(request);
    h.set(hopHeader, c.hopKey);
    const response = await transport(c.gatewayOrigin + path, {
      method: request.method,
      headers: h,
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
      ...(request.method === 'POST' ? { body: await bytes(request, 16384) } : {}),
    });
    if (
      response.redirected ||
      response.headers.get('content-type')?.split(';')[0] !== 'application/json'
    )
      throw Error();
    const value = parsePlatformSupportJson(
      await bytes(response, path.startsWith('/operator/auth/') ? 8192 : 65536),
    );
    return { response, value };
  }
  const sessionRequest = (request: Request) =>
    new Request(c.applicationOrigin + '/operator/auth/session', {
      headers: cleanHeaders(request),
      signal: request.signal,
    });
  return async (request: Request): Promise<Response> => {
    try {
      const url = new URL(request.url),
        host = request.headers.get('host');
      // Next can normalize its internal URL to localhost while retaining the exact incoming Host.
      if (
        (!paths.has(url.pathname) && !supportGrant(url.pathname)) ||
        url.search ||
        url.hash ||
        url.protocol !== 'http:' ||
        !['127.0.0.1', 'localhost'].includes(url.hostname) ||
        host !== new URL(c.applicationOrigin).host ||
        request.headers.has(hopHeader) ||
        request.headers.has('authorization') ||
        forged(request) ||
        (request.headers.get('origin') !== null &&
          request.headers.get('origin') !== c.applicationOrigin) ||
        request.headers.get('sec-fetch-site') === 'cross-site' ||
        (request.method === 'POST' && request.headers.get('origin') !== c.applicationOrigin)
      )
        return reply(400, { error: 'INVALID_REQUEST' });
      if (
        !['GET', 'POST'].includes(request.method) ||
        ((url.pathname === '/operator/api/directory' || !!supportGrant(url.pathname)) &&
          request.method !== 'GET')
      )
        return reply(405, { error: 'METHOD_NOT_ALLOWED' });
      let initial: ReturnType<typeof publicSession> | undefined;
      const grant = supportGrant(url.pathname);
      if (url.pathname === '/operator/api/directory' || grant) {
        const before = await call('/operator/auth/session', sessionRequest(request));
        if (before.response.status !== 200 || !(initial = publicSession(before.value)).account)
          return reply(401, { error: 'SIGN_IN_REQUIRED' });
      }
      const upstream = await call(url.pathname, request);
      if (!upstream.response.ok)
        return reply(
          [400, 401, 403, 404, 409, 429].includes(upstream.response.status)
            ? upstream.response.status
            : 502,
          { error: 'OPERATOR_UNAVAILABLE' },
        );
      let value = upstream.value as Record<string, unknown>;
      if (url.pathname === '/operator/auth/session') publicSession(value);
      else if (url.pathname === '/operator/auth/login') {
        if (
          Object.keys(value).sort().join(',') !== 'policy,state' ||
          value.policy !== 'firebase-operator-browser-login-v1' ||
          typeof value.state !== 'string' ||
          !opaque.test(value.state)
        )
          throw Error();
      } else if (url.pathname === '/operator/auth/firebase') {
        if (Object.keys(value).join(',') !== 'signedIn' || value.signedIn !== true) throw Error();
      } else if (url.pathname === '/operator/auth/logout') {
        if (Object.keys(value).join(',') !== 'account' || value.account !== null) throw Error();
      } else {
        let observation: { validUntil: number; observedUntil: number } | undefined;
        if (grant) {
          const captured = validateOperatorSupportRead(value, grant, Date.now());
          const authority = await call(
            '/operator/internal/support/' + grant + '/authority',
            sessionRequest(request),
          );
          if (authority.response.status !== 200)
            return reply(403, { error: 'OPERATOR_UNAVAILABLE' });
          observation = validateOperatorSupportAuthority(authority.value, captured, Date.now());
          value = {
            policy: 'synthetic-operator-browser-support-v1',
            summary: captured.summary,
            validUntil: captured.validUntil,
            observedUntil: observation.observedUntil,
          };
        } else validateOperatorDirectory(value, Date.now());
        const after = await call('/operator/auth/session', sessionRequest(request));
        const current = after.response.status === 200 ? publicSession(after.value) : null;
        if (
          !initial?.account ||
          !current?.account ||
          current.account.operatorId !== initial.account.operatorId ||
          current.account.expiresAt !== initial.account.expiresAt ||
          current.csrf !== initial.csrf ||
          request.signal.aborted
        )
          return reply(403, { error: 'OPERATOR_UNAVAILABLE' });
        if (grant) {
          if (
            !observation ||
            Date.now() >= Math.min(observation.validUntil, observation.observedUntil)
          )
            return reply(403, { error: 'OPERATOR_UNAVAILABLE' });
        } else validateOperatorDirectory(value, Date.now());
      }
      const response = reply(200, value);
      if (url.pathname.startsWith('/operator/auth/'))
        for (const cookie of upstream.response.headers.getSetCookie())
          response.headers.append('set-cookie', cookie);
      return response;
    } catch {
      return reply(502, { error: 'OPERATOR_UNAVAILABLE' });
    }
  };
}
