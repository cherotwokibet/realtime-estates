import { PLATFORM_SUPPORT_UUID, supportFields, parseCustomerFavouriteJson } from '@realtor/domain';
import { readHostedBrowserJson } from './hosted-browser-request.js';

/** Owned loopback composition only. No production/provider backend or public target is accepted. */
export function createOwnerBrowserPreview(input: unknown, transport: typeof fetch = fetch) {
  const c = supportFields(input, [
    'policy',
    'applicationOrigin',
    'upstreamOrigin',
    'invitationId',
    'tenantId',
    'transportToken',
  ]);
  const loopback = (v: unknown) => {
    if (typeof v !== 'string') throw Error('Owned loopback required.');
    const u = new URL(v);
    if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || !u.port || u.origin !== v)
      throw Error('Owned loopback required.');
    return u.origin;
  };
  if (
    c.policy !== 'owned-loopback-owner-browser-v1' ||
    typeof c.invitationId !== 'string' ||
    !PLATFORM_SUPPORT_UUID.test(c.invitationId) ||
    typeof c.tenantId !== 'string' ||
    !PLATFORM_SUPPORT_UUID.test(c.tenantId) ||
    typeof c.transportToken !== 'string' ||
    !/^[0-9a-f]{64}$/.test(c.transportToken)
  )
    throw Error('Explicit owner preview required.');
  const origin = loopback(c.applicationOrigin),
    upstream = loopback(c.upstreamOrigin);
  if (origin === upstream) throw Error('Separate owned backend required.');
  const invitationId = c.invitationId,
    tenantId = c.tenantId,
    token = c.transportToken;
  const path = '/owner-invitation/' + invitationId;
  const binding = Object.freeze({
    policy: 'owner-invitation-browser-v1' as const,
    invitationId,
    tenantId,
  });
  const reply = (status: number, value: unknown, cookies: string[] = []) => {
    const headers = new Headers({
      'Content-Type': 'application/json',
      'Cache-Control': 'private, no-store',
      Vary: 'Cookie',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    for (const cookie of cookies) headers.append('Set-Cookie', cookie);
    return new Response(JSON.stringify(value), { status, headers });
  };
  const unavailable = () => reply(503, { error: 'OWNER_SIGN_IN_UNAVAILABLE' });
  return Object.freeze({
    binding,
    async handle(request: Request) {
      try {
        const u = new URL(request.url),
          owner = u.pathname === path;
        const canonical = new URL(origin),
          host = request.headers.get('host');
        const sameOrigin =
          u.origin === origin ||
          (u.protocol === 'http:' &&
            u.hostname === 'localhost' &&
            u.port === canonical.port &&
            host === canonical.host);
        if (
          request.signal.aborted ||
          !sameOrigin ||
          u.search ||
          u.hash ||
          !(
            owner ||
            ['/auth/login', '/auth/firebase', '/auth/session', '/auth/logout'].includes(u.pathname)
          )
        )
          return reply(404, { error: 'UNAVAILABLE' });
        const get = u.pathname === '/auth/session';
        if (request.method !== (get ? 'GET' : 'POST')) return reply(405, { error: 'UNAVAILABLE' });
        if (
          (!get && request.headers.get('origin') !== origin) ||
          (request.headers.has('origin') && request.headers.get('origin') !== origin) ||
          (request.headers.has('host') && request.headers.get('host') !== new URL(origin).host) ||
          request.headers.get('sec-fetch-site') === 'cross-site'
        )
          return reply(403, { error: 'UNAVAILABLE' });
        for (const name of [
          'x-actor-id',
          'x-tenant-id',
          'x-role',
          'x-company-id',
          'x-serverless-authorization',
          'x-owner-preview-token',
        ])
          if (request.headers.has(name)) return reply(400, { error: 'UNAVAILABLE' });
        const authorization = request.headers.get('authorization');
        if (
          owner
            ? !authorization ||
              authorization.length > 8192 ||
              !/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization)
            : authorization !== null
        )
          return reply(403, { error: 'UNAVAILABLE' });
        let body: string | undefined;
        if (!get) {
          const parsed = await readHostedBrowserJson(request, owner ? 64 : 9999);
          if (owner) supportFields(parsed, []);
          body = JSON.stringify(parsed);
        }
        const headers = new Headers({
          'X-Owner-Preview-Token': token,
          'X-Owner-Application-Origin': origin,
          Origin: origin,
        });
        if (body !== undefined) headers.set('Content-Type', 'application/json');
        for (const name of owner ? ['authorization'] : ['cookie', 'x-csrf-token']) {
          const value = request.headers.get(name);
          if (value !== null) headers.set(name, value);
        }
        const response = await transport(upstream + u.pathname, {
          method: request.method,
          headers,
          body,
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)]),
          redirect: 'error',
          cache: 'no-store',
        });
        const cookies = response.headers.getSetCookie();
        if (
          (owner && cookies.length !== 0) ||
          cookies.length > 2 ||
          cookies.some((v) => v.length > 4096 || /[\r\n]/.test(v) || /;\s*Domain=/i.test(v))
        )
          throw Error('Invalid owned response.');
        if (!response.ok) {
          await response.body?.cancel();
          return reply(response.status === 401 ? 401 : 403, { error: 'SIGN_IN_FAILED' }, cookies);
        }
        const reader = response.body?.getReader();
        if (!reader) throw Error('Unavailable');
        const chunks: Uint8Array[] = [];
        let size = 0;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const deadline = new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(Error('Unavailable')), 5000);
        });
        try {
          while (true) {
            const next = await Promise.race([reader.read(), deadline]);
            if (next.done) break;
            size += next.value.length;
            if (size > 8192) throw Error('Unavailable');
            chunks.push(next.value);
          }
        } finally {
          clearTimeout(timer);
          void reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
        const value = parseCustomerFavouriteJson(
          new TextDecoder('utf-8', { fatal: true }).decode(bytes),
        );
        if (owner) {
          const root = supportFields(value, ['receipt']),
            r = supportFields(root.receipt, [
              'policy',
              'tenantId',
              'invitationId',
              'ownerActivated',
            ]);
          if (
            r.policy !== 'company-owner-http-receipt-v1' ||
            r.tenantId !== tenantId ||
            r.invitationId !== invitationId ||
            r.ownerActivated !== true
          )
            throw Error('Unavailable');
        } else if (get) {
          const s = supportFields(value, ['account', 'csrf']);
          if (
            s.account === null
              ? s.csrf !== null
              : typeof s.csrf !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(s.csrf)
          )
            throw Error('Unavailable');
          if (s.account !== null) {
            const a = supportFields(s.account, ['actorId', 'tenantId', 'expiresAt']);
            if (
              a.tenantId !== tenantId ||
              typeof a.actorId !== 'string' ||
              !PLATFORM_SUPPORT_UUID.test(a.actorId) ||
              typeof a.expiresAt !== 'string' ||
              !Number.isFinite(Date.parse(a.expiresAt)) ||
              Date.parse(a.expiresAt) <= Date.now()
            )
              throw Error('Unavailable');
          }
        } else if (u.pathname === '/auth/login') {
          const s = supportFields(value, ['policy', 'state']);
          if (
            s.policy !== 'firebase-browser-login-v1' ||
            typeof s.state !== 'string' ||
            !/^[A-Za-z0-9_-]{43}$/.test(s.state)
          )
            throw Error('Unavailable');
        } else if (u.pathname === '/auth/firebase') {
          if (supportFields(value, ['signedIn']).signedIn !== true) throw Error('Unavailable');
        } else if (supportFields(value, ['account']).account !== null) throw Error('Unavailable');
        if (request.signal.aborted) throw Error('Unavailable');
        return reply(200, value, cookies);
      } catch {
        return unavailable();
      }
    },
  });
}
