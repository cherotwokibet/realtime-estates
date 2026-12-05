import { timingSafeEqual } from 'node:crypto';
import { validateCompanyOnboarding } from '@realtor/domain';
import type { BrowserIdentityStore } from './browser-identity.js';
import { createCompanyOwnerRecipientHttp } from './company-owner-recipient-http.js';
import { createFirebaseBrowserIdentity } from './firebase-browser-identity.js';
import { createFirebaseTokenVerifier } from './firebase-identity.js';
import { createFirebaseApiActorResolver } from './hosted-api.js';
import { readHostedBrowserJson } from './hosted-browser-request.js';

export function ownerLoopbackOrigin(value: unknown): string {
  if (typeof value !== 'string') throw Error('Owned loopback required.');
  const u = new URL(value);
  if (u.origin !== value || u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || !u.port)
    throw Error('Owned loopback required.');
  return u.origin;
}
/** Owner-pinned backend. Dependency injection is code-only; the launcher exposes no verifier override. */
export function createOwnerBrowserBackend(options: {
  mode: 'synthetic-owner-browser-backend-v1';
  applicationOrigin: string;
  backendOrigin: string;
  transportToken: string;
  recipient: Parameters<typeof createCompanyOwnerRecipientHttp>[0]['recipient'];
  store: BrowserIdentityStore;
}) {
  if (
    options.mode !== 'synthetic-owner-browser-backend-v1' ||
    process.env.NODE_ENV === 'production' ||
    process.env.K_SERVICE !== undefined
  )
    throw Error('Owned backend disabled.');
  const origin = ownerLoopbackOrigin(options.applicationOrigin),
    backend = ownerLoopbackOrigin(options.backendOrigin);
  const company = validateCompanyOnboarding(options.recipient.request);
  if (
    origin === backend ||
    !/^[a-f0-9]{64}$/.test(options.transportToken) ||
    !company.hostname.endsWith('.invalid') ||
    !company.ownerEmail.endsWith('.invalid')
  )
    throw Error('Explicit synthetic owner backend required.');
  const key = Buffer.from(options.transportToken, 'hex');
  const owner = createCompanyOwnerRecipientHttp({
    mode: 'synthetic-owner-recipient-http-v1',
    origin,
    recipient: options.recipient,
  });
  const ownerPath = new URL(owner.url).pathname;
  const bridge = createFirebaseBrowserIdentity(
    {
      ...options.recipient.identity,
      tenantId: company.tenantId,
      applicationOrigin: origin,
      allowLoopbackHttpForTests: true,
    },
    options.store,
    createFirebaseTokenVerifier(
      options.recipient.identity,
      createFirebaseApiActorResolver(options.recipient.companyDatabase, company.tenantId),
      options.recipient.identityOptions,
    ),
  );
  let closed = false;
  const unavailable = () =>
    Response.json(
      { error: 'OWNER_SIGN_IN_UNAVAILABLE' },
      {
        status: 503,
        headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
      },
    );
  return Object.freeze({
    async handle(request: Request) {
      try {
        if (
          closed ||
          process.env.NODE_ENV === 'production' ||
          process.env.K_SERVICE !== undefined ||
          request.signal.aborted
        )
          throw Error('Unavailable');
        const u = new URL(request.url),
          supplied = request.headers.get('x-owner-preview-token') ?? '';
        if (
          u.origin !== backend ||
          u.search ||
          u.hash ||
          supplied.length !== 64 ||
          !/^[a-f0-9]{64}$/.test(supplied) ||
          !timingSafeEqual(Buffer.from(supplied, 'hex'), key) ||
          request.headers.get('x-owner-application-origin') !== origin ||
          request.headers.get('origin') !== origin ||
          (request.headers.has('host') && request.headers.get('host') !== new URL(backend).host)
        )
          throw Error('Unavailable');
        request.headers.forEach((_v, k) => {
          if (
            k === 'forwarded' ||
            k.startsWith('x-forwarded-') ||
            [
              'x-actor-id',
              'x-tenant-id',
              'x-role',
              'x-company-id',
              'x-serverless-authorization',
            ].includes(k)
          )
            throw Error('Unavailable');
        });
        const activation = u.pathname === ownerPath,
          get = u.pathname === '/auth/session';
        if (
          (!activation &&
            !['/auth/login', '/auth/firebase', '/auth/session', '/auth/logout'].includes(
              u.pathname,
            )) ||
          request.method !== (get ? 'GET' : 'POST')
        )
          throw Error('Unavailable');
        const headers = new Headers({ origin });
        for (const name of activation
          ? ['content-type', 'authorization']
          : ['content-type', 'cookie', 'x-csrf-token']) {
          const value = request.headers.get(name);
          if (value !== null) headers.set(name, value);
        }
        if (
          (!activation && request.headers.has('authorization')) ||
          request.headers.has('content-encoding')
        )
          throw Error('Unavailable');
        const body = get
          ? undefined
          : JSON.stringify(await readHostedBrowserJson(request, activation ? 64 : 9999));
        if (closed || request.signal.aborted) throw Error('Unavailable');
        const normalized = new Request(origin + u.pathname, {
          method: request.method,
          headers,
          body,
          signal: request.signal,
        });
        const result = await (activation ? owner.handle(normalized) : bridge.handle(normalized));
        if (closed || request.signal.aborted) throw Error('Unavailable');
        return result;
      } catch {
        return unavailable();
      }
    },
    close() {
      closed = true;
      owner.close();
      key.fill(0);
    },
  });
}
