import { timingSafeEqual } from 'node:crypto';
import {
  PLATFORM_SUPPORT_UUID,
  parsePlatformSupportJson,
  supportFields,
  validateSupportApprovalOriginalCommand,
  validateSupportApproval,
  validateSupportState,
  validateSupportSession,
  validateCompanySupportBrowserAccess,
  validateCompanySupportBrowserView,
  validateCompanySupportBrowserAudit,
  validateSupportAuditPage,
  type SupportApprovalOriginalCommand,
} from '@realtor/domain';
import type { createFirebaseBrowserIdentity } from './firebase-browser-identity.js';
import type { CompanySupportOriginals } from './company-support-browser-originals.js';
type Bridge = ReturnType<typeof createFirebaseBrowserIdentity>;
type Identity = Awaited<ReturnType<Bridge['authenticateSession']>>;
type Env = Readonly<Record<string, string | undefined>>;
const hopHeader = 'x-realtor-company-support-hop',
  opaque = /^[A-Za-z0-9_-]{43}$/;
const authPaths = new Set(['/auth/login', '/auth/firebase', '/auth/session', '/auth/logout']);
const privatePaths = new Set([
  '/company/support/api/session',
  '/company/support/api/original',
  '/company/support/api/approvals',
]);
const grantPath = (path: string) =>
  /^\/company\/support\/api\/grants\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(\/revoke|\/audit(?:\/([0-9a-f-]{36}))?)?$/.exec(
    path,
  );
export interface CompanySupportGatewayConfig {
  readonly applicationOrigin: string;
  readonly gatewayOrigin: string;
  readonly hopKey: string;
  readonly projectId: string;
  readonly authTenantId?: string;
  readonly tenantId: string;
}
export function readCompanySupportGatewayEnvironment(env: Env): CompanySupportGatewayConfig | null {
  const raw = env.COMPANY_SUPPORT_GATEWAY_CONFIG;
  if (raw === undefined) return null;
  if (
    env.NODE_ENV !== 'development' ||
    env.APP_ENV !== 'staging' ||
    env.FIREBASE_AUTH_EMULATOR_HOST !== undefined ||
    raw.length > 4096
  )
    throw Error('Company support gateway unavailable.');
  const c = JSON.parse(raw);
  if (
    !c ||
    typeof c !== 'object' ||
    Array.isArray(c) ||
    Object.keys(c).some(
      (k) =>
        ![
          'mode',
          'applicationOrigin',
          'gatewayOrigin',
          'projectId',
          'authTenantId',
          'tenantId',
        ].includes(k),
    ) ||
    c.mode !== 'synthetic-company-support-gateway-v1' ||
    typeof c.projectId !== 'string' ||
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(c.projectId) ||
    typeof c.tenantId !== 'string' ||
    !PLATFORM_SUPPORT_UUID.test(c.tenantId) ||
    (c.authTenantId !== undefined &&
      (typeof c.authTenantId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(c.authTenantId)))
  )
    throw Error('Invalid company support gateway.');
  const app = new URL(c.applicationOrigin),
    gateway = new URL(c.gatewayOrigin),
    key = env.COMPANY_SUPPORT_HOP_KEY;
  for (const u of [app, gateway])
    if (
      u.protocol !== 'http:' ||
      u.hostname !== '127.0.0.1' ||
      u.pathname !== '/' ||
      u.username ||
      u.password ||
      u.search ||
      u.hash
    )
      throw Error('Owned loopback origins required.');
  if (
    app.origin !== c.applicationOrigin ||
    gateway.origin !== c.gatewayOrigin ||
    app.origin === gateway.origin ||
    !key ||
    !/^[0-9a-f]{64}$/.test(key) ||
    key === env.OPERATOR_BROWSER_HOP_KEY
  )
    throw Error('Separate company support gateway required.');
  return Object.freeze({
    applicationOrigin: app.origin,
    gatewayOrigin: gateway.origin,
    hopKey: key,
    projectId: c.projectId,
    tenantId: c.tenantId,
    ...(c.authTenantId ? { authTenantId: c.authTenantId } : {}),
  });
}
class Refusal extends Error {
  constructor(readonly status: number) {
    super('Company support unavailable.');
  }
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
function forged(r: Request) {
  let bad = r.headers.has('authorization');
  r.headers.forEach((_v, k) => {
    if (
      k === 'x-role' ||
      k.startsWith('x-actor') ||
      k.startsWith('x-tenant') ||
      k.startsWith('x-company') ||
      k.startsWith('x-platform')
    )
      bad = true;
  });
  return bad;
}
function clean(r: Request) {
  const h = new Headers();
  for (const k of ['cookie', 'origin', 'content-type', 'sec-fetch-site', 'x-csrf-token']) {
    const v = r.headers.get(k);
    if (v !== null) h.set(k, v);
  }
  return h;
}
async function text(body: Request | Response, max: number) {
  const reader = body.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let count = 0;
  try {
    for (;;) {
      const n = await reader.read();
      if (n.done) break;
      count += n.value.length;
      if (count > max) throw new Refusal(413);
      chunks.push(n.value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(count);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.length;
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
async function json(response: Response, max = 65536) {
  if (
    response.redirected ||
    response.headers.get('content-type')?.split(';')[0] !== 'application/json'
  )
    throw new Refusal(502);
  return parsePlatformSupportJson(await text(response, max));
}
function sessionEqual(a: Identity, b: Identity) {
  return (
    a.actorId === b.actorId &&
    a.tenantId === b.tenantId &&
    a.csrf === b.csrf &&
    a.generation === b.generation &&
    a.expiresAt === b.expiresAt
  );
}
/** Separate company opaque session + current SQL admin authority; durable encrypted originals. */
export function createCompanySupportBrowserGatewayBackend(
  input: { readonly mode?: 'synthetic-company-support-gateway-v1'; readonly hopKey: string },
  bridge: Bridge,
  originals: CompanySupportOriginals,
  service: (
    identity: Identity,
    path: string,
    method: 'GET' | 'POST',
    command?: unknown,
  ) => Promise<Response>,
) {
  const key = input.hopKey;
  if (
    input.mode !== 'synthetic-company-support-gateway-v1' ||
    process.env.NODE_ENV === 'production' ||
    !/^[0-9a-f]{64}$/.test(key)
  )
    throw Error('Company support gateway not activated.');
  async function access(request: Request) {
    const authenticate = async () => {
      try {
        return await bridge.authenticateSession(request);
      } catch {
        throw new Refusal(401);
      }
    };
    const before = await authenticate(),
      response = await service(before, '/v1/company/support-session', 'GET');
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new Refusal(response.status === 401 ? 401 : 403);
    }
    const authority = validateSupportSession(await json(response, 4096), Date.now()),
      after = await authenticate();
    if (
      !sessionEqual(before, after) ||
      authority.tenantId !== bridge.tenantId ||
      authority.tenantId !== after.tenantId ||
      authority.actorId !== after.actorId ||
      authority.expiresAt > after.expiresAt ||
      Date.now() >= authority.expiresAt
    )
      throw new Refusal(403);
    return { identity: after, authority, csrf: after.csrf };
  }
  return async (request: Request): Promise<Response> => {
    let write = false;
    try {
      const url = new URL(request.url),
        supplied = request.headers.get(hopHeader),
        grant = grantPath(url.pathname);
      if (
        process.env.NODE_ENV === 'production' ||
        !supplied ||
        !/^[0-9a-f]{64}$/.test(supplied) ||
        !timingSafeEqual(Buffer.from(supplied), Buffer.from(key)) ||
        forged(request) ||
        url.search ||
        url.hash ||
        (!authPaths.has(url.pathname) && !privatePaths.has(url.pathname) && !grant)
      )
        return reply(404, { error: 'UNAVAILABLE' });
      const normalized = new Request(bridge.applicationOrigin + url.pathname, {
        method: request.method,
        headers: clean(request),
        signal: request.signal,
        ...(request.method === 'POST'
          ? { body: await text(request, authPaths.has(url.pathname) ? 16384 : 4096) }
          : {}),
      });
      if (authPaths.has(url.pathname)) return await bridge.handle(normalized);
      if (
        !['GET', 'POST'].includes(request.method) ||
        (url.pathname.endsWith('/session') && request.method !== 'GET') ||
        (url.pathname.endsWith('/approvals') && request.method !== 'POST') ||
        (grant && request.method !== (grant[2] === '/revoke' ? 'POST' : 'GET'))
      )
        throw new Refusal(405);
      if (request.method === 'GET' && (request.body || request.headers.has('content-type')))
        throw new Refusal(400);
      const initial = await access(normalized),
        scope = { tenantId: initial.identity.tenantId, actorId: initial.identity.actorId };
      if (
        request.method === 'POST' &&
        (request.headers.get('x-csrf-token') !== initial.csrf ||
          request.headers.get('origin') !== bridge.applicationOrigin ||
          request.headers.get('content-type') !== 'application/json')
      )
        throw new Refusal(403);
      if (url.pathname.endsWith('/session'))
        return reply(200, {
          policy: 'synthetic-company-browser-access-v1',
          authority: initial.authority,
          csrf: initial.csrf,
        });
      let auditPage: unknown;
      let original = await originals.read(scope),
        state: ReturnType<typeof validateSupportState> | null = null,
        resolution: 'empty' | 'pending' | 'missing' | 'found' | 'read' = original
          ? 'pending'
          : 'empty';
      const checkOriginal = (
        candidate: ReturnType<typeof validateSupportState>,
        command: SupportApprovalOriginalCommand,
      ) => {
        if (
          candidate.original.tenantId !== scope.tenantId ||
          candidate.original.grantId !== command.operationId ||
          candidate.original.approverId !== scope.actorId ||
          JSON.stringify(candidate.original.request) !==
            JSON.stringify(
              validateSupportApproval({
                operatorId: command.operatorId,
                durationSeconds: command.durationSeconds,
                reason: command.reason,
              }),
            )
        )
          throw new Refusal(409);
      };
      const lookup = async (command: SupportApprovalOriginalCommand) => {
        const response = await service(
          initial.identity,
          '/v1/company/support/' + command.operationId,
          'GET',
        );
        if (response.status === 404) {
          await response.body?.cancel();
          return null;
        }
        if (response.status !== 200) {
          await response.body?.cancel();
          throw new Refusal([401, 403, 409].includes(response.status) ? response.status : 502);
        }
        const v = supportFields(await json(response), ['policy', 'state']);
        if (v.policy !== 'synthetic-company-support-v1') throw new Refusal(502);
        const found = validateSupportState(v.state);
        checkOriginal(found, command);
        return found;
      };
      const send = async (command: SupportApprovalOriginalCommand) => {
        if (request.signal.aborted) throw new Refusal(403);
        const current = await access(normalized);
        if (!sessionEqual(initial.identity, current.identity) || request.signal.aborted)
          throw new Refusal(403);
        write = true;
        const response = await service(
          initial.identity,
          '/v1/company/support/' + command.operationId,
          'POST',
          validateSupportApproval({
            operatorId: command.operatorId,
            durationSeconds: command.durationSeconds,
            reason: command.reason,
          }),
        );
        if (response.status !== 200) {
          await response.body?.cancel();
          throw new Refusal(
            [400, 401, 403, 409, 413].includes(response.status) ? response.status : 502,
          );
        }
        const v = supportFields(await json(response), ['policy', 'state']);
        if (v.policy !== 'synthetic-company-support-v1') throw new Refusal(502);
        const found = validateSupportState(v.state);
        checkOriginal(found, command);
        return found;
      };
      if (url.pathname.endsWith('/approvals')) {
        let command: SupportApprovalOriginalCommand;
        try {
          command = validateSupportApprovalOriginalCommand(
            parsePlatformSupportJson(await text(normalized, 4096)),
          );
        } catch {
          throw new Refusal(400);
        }
        if (request.signal.aborted) throw new Refusal(403);
        if (!(await originals.reserve(scope, command))) throw new Refusal(409);
        original = command;
        state = await send(command);
        resolution = 'found';
      } else if (url.pathname.endsWith('/original') && request.method === 'POST') {
        let action: Record<string, unknown>;
        try {
          action = supportFields(parsePlatformSupportJson(await text(normalized, 4096)), [
            'action',
            'operationId',
          ]);
        } catch {
          throw new Refusal(400);
        }
        if (
          !original ||
          action.operationId !== original.operationId ||
          !['recover', 'retry', 'acknowledge'].includes(action.action as string)
        )
          throw new Refusal(409);
        state = await lookup(original);
        resolution = state ? 'found' : 'missing';
        if (action.action === 'retry' && !state) {
          await originals.missing(scope, original.operationId);
          if (!(await originals.retry(scope, original.operationId))) throw new Refusal(409);
          state = await send(original);
          resolution = 'found';
        } else if (action.action === 'acknowledge') {
          if (!state) throw new Refusal(409);
          const current = await access(normalized);
          if (!sessionEqual(initial.identity, current.identity)) throw new Refusal(403);
          await originals.clear(scope, original.operationId);
          original = null;
          resolution = 'read';
        }
      } else if (grant?.[2]?.startsWith('/audit')) {
        const cursor = grant[3] ?? null;
        if (cursor !== null && !PLATFORM_SUPPORT_UUID.test(cursor)) throw new Refusal(400);
        const response = await service(
          initial.identity,
          '/v1/company/support/' + grant[1] + grant[2],
          'GET',
        );
        if (response.status !== 200) {
          await response.body?.cancel();
          throw new Refusal([401, 403, 404].includes(response.status) ? response.status : 502);
        }
        auditPage = await json(response);
        validateSupportAuditPage(auditPage, scope.tenantId, grant[1]!, cursor, Date.now());
      } else if (grant) {
        if (grant[2]) {
          try {
            supportFields(parsePlatformSupportJson(await text(normalized, 4096)), []);
          } catch {
            throw new Refusal(400);
          }
        }
        write = !!grant[2];
        const response = await service(
          initial.identity,
          '/v1/company/support/' + grant[1] + (grant[2] ? '/revoke' : ''),
          grant[2] ? 'POST' : 'GET',
          grant[2] ? {} : undefined,
        );
        if (response.status !== 200) {
          await response.body?.cancel();
          throw new Refusal(
            [400, 401, 403, 404, 409].includes(response.status) ? response.status : 502,
          );
        }
        const v = supportFields(await json(response), ['policy', 'state']);
        if (v.policy !== 'synthetic-company-support-v1') throw new Refusal(502);
        state = validateSupportState(v.state);
        if (state.original.tenantId !== scope.tenantId || state.original.grantId !== grant[1])
          throw new Refusal(502);
        resolution = 'read';
      }
      let current: Awaited<ReturnType<typeof access>>;
      try {
        current = await access(normalized);
      } catch {
        throw new Refusal(403);
      }
      if (
        !sessionEqual(initial.identity, current.identity) ||
        request.signal.aborted ||
        Date.now() >= Math.min(initial.authority.expiresAt, current.authority.expiresAt)
      )
        throw new Refusal(403);
      if (auditPage !== undefined && grant) {
        const payload = {
          policy: 'synthetic-company-browser-support-audit-v1',
          authority: current.authority,
          page: auditPage,
        };
        validateCompanySupportBrowserAudit(
          payload,
          scope.tenantId,
          grant[1]!,
          grant[3] ?? null,
          Date.now(),
        );
        return reply(200, payload);
      }
      const payload = {
        policy: 'synthetic-company-browser-support-v1',
        authority: current.authority,
        original,
        resolution,
        state,
      };
      validateCompanySupportBrowserView(payload, scope.tenantId, Date.now(), grant?.[1]);
      return reply(200, payload);
    } catch (error) {
      return reply(error instanceof Refusal ? error.status : 502, {
        error: 'COMPANY_SUPPORT_UNAVAILABLE',
        ...(write ? { outcome: 'READ_ORIGINAL_BEFORE_RETRY' } : {}),
      });
    }
  };
}

/** Next boundary validates current company/actor/CSRF before and after buffering a response. */
export function createCompanySupportBrowserGatewayFrontend(
  input: CompanySupportGatewayConfig,
  transport: typeof fetch = fetch,
) {
  const c = Object.freeze({ ...input });
  async function call(path: string, request: Request) {
    const h = clean(request);
    h.set(hopHeader, c.hopKey);
    const response = await transport(c.gatewayOrigin + path, {
      method: request.method,
      headers: h,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
      ...(request.method === 'POST'
        ? { body: await text(request, authPaths.has(path) ? 16384 : 4096) }
        : {}),
    });
    return { response, value: await json(response) };
  }
  const sessionRequest = (r: Request) => {
    const h = clean(r);
    h.delete('content-type');
    return new Request(c.applicationOrigin + '/company/support/api/session', {
      headers: h,
      signal: r.signal,
    });
  };
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url),
      grant = grantPath(url.pathname),
      privateRequest = !authPaths.has(url.pathname),
      write = privateRequest && request.method === 'POST';
    try {
      if (
        (!authPaths.has(url.pathname) && !privatePaths.has(url.pathname) && !grant) ||
        url.search ||
        url.hash ||
        url.protocol !== 'http:' ||
        !['127.0.0.1', 'localhost'].includes(url.hostname) ||
        request.headers.get('host') !== new URL(c.applicationOrigin).host ||
        request.headers.has(hopHeader) ||
        forged(request) ||
        request.headers.get('sec-fetch-site') === 'cross-site' ||
        (request.headers.get('origin') !== null &&
          request.headers.get('origin') !== c.applicationOrigin) ||
        (request.method === 'POST' && request.headers.get('origin') !== c.applicationOrigin)
      )
        throw new Refusal(400);
      let initial: ReturnType<typeof validateCompanySupportBrowserAccess> | null = null;
      if (privateRequest) {
        const before = await call('/company/support/api/session', sessionRequest(request));
        if (before.response.status !== 200)
          throw new Refusal(before.response.status === 401 ? 401 : 403);
        initial = validateCompanySupportBrowserAccess(before.value, Date.now());
        if (
          initial.authority.tenantId !== c.tenantId ||
          (write && request.headers.get('x-csrf-token') !== initial.csrf)
        )
          throw new Refusal(403);
      }
      const upstream = await call(url.pathname, request);
      if (!upstream.response.ok)
        throw new Refusal(
          [400, 401, 403, 404, 405, 409, 413, 429].includes(upstream.response.status)
            ? upstream.response.status
            : 502,
        );
      const value = upstream.value;
      if (privateRequest) {
        if (url.pathname.endsWith('/session'))
          validateCompanySupportBrowserAccess(value, Date.now());
        else if (grant?.[2]?.startsWith('/audit'))
          validateCompanySupportBrowserAudit(
            value,
            c.tenantId,
            grant[1]!,
            grant[3] ?? null,
            Date.now(),
          );
        else validateCompanySupportBrowserView(value, c.tenantId, Date.now(), grant?.[1]);
        const after = await call('/company/support/api/session', sessionRequest(request));
        if (after.response.status !== 200) throw new Refusal(403);
        const current = validateCompanySupportBrowserAccess(after.value, Date.now());
        if (
          !initial ||
          current.csrf !== initial.csrf ||
          current.authority.tenantId !== initial.authority.tenantId ||
          current.authority.actorId !== initial.authority.actorId ||
          request.signal.aborted ||
          Date.now() >= Math.min(initial.authority.expiresAt, current.authority.expiresAt)
        )
          throw new Refusal(403);
        if (!url.pathname.endsWith('/session')) {
          const view = grant?.[2]?.startsWith('/audit')
            ? validateCompanySupportBrowserAudit(
                value,
                c.tenantId,
                grant[1]!,
                grant[3] ?? null,
                Date.now(),
              )
            : validateCompanySupportBrowserView(value, c.tenantId, Date.now(), grant?.[1]);
          if (view.authority.actorId !== current.authority.actorId) throw new Refusal(403);
        }
      } else {
        const v = value as Record<string, unknown>;
        if (url.pathname === '/auth/login') {
          if (
            Object.keys(v).sort().join(',') !== 'policy,state' ||
            v.policy !== 'firebase-browser-login-v1' ||
            typeof v.state !== 'string' ||
            !opaque.test(v.state)
          )
            throw new Refusal(502);
        } else if (url.pathname === '/auth/firebase') {
          if (Object.keys(v).join(',') !== 'signedIn' || v.signedIn !== true)
            throw new Refusal(502);
        } else if (url.pathname === '/auth/logout') {
          if (Object.keys(v).join(',') !== 'account' || v.account !== null) throw new Refusal(502);
        } else {
          const session = supportFields(v, ['account', 'csrf']);
          if (session.account !== null || session.csrf !== null) {
            const a = supportFields(session.account, ['actorId', 'tenantId', 'expiresAt']);
            if (
              typeof a.actorId !== 'string' ||
              !PLATFORM_SUPPORT_UUID.test(a.actorId) ||
              a.tenantId !== c.tenantId ||
              typeof a.expiresAt !== 'string' ||
              !Number.isFinite(Date.parse(a.expiresAt)) ||
              new Date(a.expiresAt).toISOString() !== a.expiresAt ||
              Date.parse(a.expiresAt) <= Date.now() ||
              typeof session.csrf !== 'string' ||
              !opaque.test(session.csrf)
            )
              throw new Refusal(502);
          }
        }
      }
      const response = reply(200, value);
      if (!privateRequest)
        for (const cookie of upstream.response.headers.getSetCookie())
          response.headers.append('set-cookie', cookie);
      return response;
    } catch (error) {
      return reply(error instanceof Refusal ? error.status : 502, {
        error: 'COMPANY_SUPPORT_UNAVAILABLE',
        ...(write ? { outcome: 'READ_ORIGINAL_BEFORE_RETRY' } : {}),
      });
    }
  };
}
