/** Shared synthetic loopback authority. No provider identity or persisted key. */
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createIdentityVerifier } from '../dist/auth.js';
export const STAFF_PREVIEW_AUDIENCE = 'synthetic-realtor-staff-preview';
export async function listenSyntheticLoopback(server, port) {
  await new Promise((resolve, reject) => {
    const error = (e) => reject(e);
    server.once('error', error);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', error);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Expected loopback TCP listener.');
  return `http://127.0.0.1:${address.port}`;
}
export async function closeSyntheticServer(server) {
  if (!server?.listening) return;
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeIdleConnections();
  });
}
function failure(status, code, message) {
  const requestId = randomUUID();
  return Response.json(
    { error: { code, message }, requestId },
    {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Synthetic-Staff-Preview': 'true',
        'X-Request-Id': requestId,
      },
    },
  );
}
export function guardSyntheticStaffRequest(request, origin) {
  const url = new URL(request.url),
    allowed = origin
      ? new Set([new URL(origin).host, `localhost:${new URL(origin).port}`])
      : new Set();
  if (!allowed.has(url.host) || !allowed.has(request.headers.get('host') ?? ''))
    return failure(404, 'NOT_FOUND', 'Staff preview host is unavailable.');
  if (request.headers.has('origin') && request.headers.get('origin') !== origin)
    return failure(403, 'FORBIDDEN', 'Staff preview origin is unavailable.');
  if (request.headers.has('cookie'))
    return failure(400, 'INVALID_INPUT', 'Staff preview does not accept cookie credentials.');
}
export async function startSyntheticStaffAuthority(port = 0) {
  if (process.env.NODE_ENV === 'production' || !Number.isInteger(port) || port < 0 || port > 65535)
    throw Error('Explicit synthetic loopback authority required.');
  const { publicKey, privateKey } = await generateKeyPair('RS256'),
    kid = randomUUID(),
    keys = { keys: [{ ...(await exportJWK(publicKey)), kid, alg: 'RS256', use: 'sig' }] };
  let issuer, closing;
  const server = createServer({ maxHeaderSize: 8192 }, (incoming, outgoing) => {
    if (
      !issuer ||
      closing ||
      incoming.headers.host !== new URL(issuer).host ||
      (incoming.headers.origin !== undefined && incoming.headers.origin !== issuer) ||
      incoming.method !== 'GET' ||
      incoming.url !== '/.well-known/jwks.json' ||
      (incoming.headers['content-length'] !== undefined &&
        incoming.headers['content-length'] !== '0') ||
      incoming.headers['transfer-encoding']
    ) {
      outgoing.writeHead(404, { 'Cache-Control': 'no-store', Connection: 'close' });
      outgoing.end();
      incoming.resume();
      return;
    }
    outgoing.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    outgoing.end(JSON.stringify(keys));
  });
  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  server.keepAliveTimeout = 1000;
  server.maxHeadersCount = 20;
  try {
    issuer = await listenSyntheticLoopback(server, port);
    const verifier = createIdentityVerifier({
      issuer,
      audience: STAFF_PREVIEW_AUDIENCE,
      jwksUrl: issuer + '/.well-known/jwks.json',
      allowLoopbackHttpForTests: true,
    });
    const now = Math.floor(Date.now() / 1000),
      expires = now + 1800;
    return Object.freeze({
      issuer,
      expiresAt: new Date(expires * 1000).toISOString(),
      async issueShortToken(subject) {
        if (closing) throw Error('Synthetic authority is closed.');
        const issued = Math.floor(Date.now() / 1000),
          end = Math.min(issued + 120, expires);
        if (end <= issued) throw Error('Synthetic authority expired.');
        const bearerToken = await new SignJWT({ synthetic: true })
          .setProtectedHeader({ alg: 'RS256', kid, typ: 'JWT' })
          .setIssuer(issuer)
          .setAudience(STAFF_PREVIEW_AUDIENCE)
          .setSubject(subject)
          .setIssuedAt(issued)
          .setExpirationTime(end)
          .sign(privateKey);
        if (closing) throw Error('Synthetic authority is closed.');
        return { bearerToken, expiresAt: new Date(end * 1000).toISOString() };
      },
      async issueToken(subject, claims = { synthetic: true }) {
        if (closing) throw Error('Synthetic authority is closed.');
        const token = await new SignJWT(claims)
          .setProtectedHeader({ alg: 'RS256', kid, typ: 'JWT' })
          .setIssuer(issuer)
          .setAudience(STAFF_PREVIEW_AUDIENCE)
          .setSubject(subject)
          .setIssuedAt(now)
          .setExpirationTime(expires)
          .sign(privateKey);
        if (closing) throw Error('Synthetic authority is closed.');
        return token;
      },
      async verify(token) {
        if (closing) throw Error('Synthetic authority is closed.');
        const identity = await verifier(token);
        if (closing) throw Error('Synthetic authority is closed.');
        return identity;
      },
      close: () => (closing ??= closeSyntheticServer(server)),
    });
  } catch (error) {
    await closeSyntheticServer(server);
    throw error;
  }
}
