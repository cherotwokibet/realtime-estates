import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { createCompanySupportService } from '../../apps/api/dist/company-support-service.js';
import { createPlatformOperationsService } from '../../apps/api/dist/platform-service.js';
import { createIdentityVerifier, parseBearerHeader } from '../../apps/api/dist/auth.js';
import { createDevelopmentServer } from '../../apps/api/dist/http.js';
import { validateSupportState } from '@realtor/domain';
export async function verifyCompanySupportHttp({
  companyDatabase,
  operatorDatabase,
  tenant,
  otherTenant,
  admin,
  agent,
  operator,
  grant,
}) {
  const servers = [];
  const listen = (s) =>
    new Promise((resolve, reject) => {
      s.once('error', reject);
      s.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + s.address().port));
    });
  try {
    const keys = await generateKeyPair('RS256'),
      jwk = { ...(await exportJWK(keys.publicKey)), kid: 'company495', alg: 'RS256', use: 'sig' };
    const jwks = createServer((_r, s) => {
      s.writeHead(200, { 'content-type': 'application/json' });
      s.end(JSON.stringify({ keys: [jwk] }));
    });
    servers.push(jwks);
    const issuer = await listen(jwks);
    const verifier = (audience) => {
      const verify = createIdentityVerifier({
        issuer,
        audience,
        jwksUrl: issuer + '/jwks',
        allowLoopbackHttpForTests: true,
      });
      return (r) => verify(parseBearerHeader(r.headers.get('authorization') ?? undefined));
    };
    const company = createCompanySupportService({
      mode: 'synthetic-platform-operations-v1',
      tenantId: tenant,
      database: companyDatabase,
      verifyAuthorization: verifier('company495'),
    });
    const foreign = createCompanySupportService({
      mode: 'synthetic-platform-operations-v1',
      tenantId: otherTenant,
      database: companyDatabase,
      verifyAuthorization: verifier('company495'),
    });
    const ops = createPlatformOperationsService({
      mode: 'synthetic-platform-operations-v1',
      database: operatorDatabase,
      verifyAuthorization: verifier('operator495'),
    });
    const server = createDevelopmentServer((r) =>
      new URL(r.url).pathname.startsWith('/v1/platform/')
        ? ops(r)
        : new URL(r.url).pathname.startsWith('/foreign/')
          ? foreign(new Request(r.url.replace('/foreign/', '/'), r))
          : company(r),
    );
    servers.push(server);
    const origin = await listen(server);
    const token = (subject, aud) =>
      new SignJWT({ role: 'admin', tenantId: otherTenant, actorId: admin })
        .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
        .setIssuer(issuer)
        .setAudience(aud)
        .setSubject(subject)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(keys.privateKey);
    const auth = {
      admin: await token(admin, 'company495'),
      agent: await token(agent, 'company495'),
      operator: await token(operator, 'operator495'),
    };
    const path = '/v1/company/support/' + grant,
      command = {
        operatorId: operator,
        durationSeconds: 900,
        reason: 'Synthetic company-approved inspection',
      };
    const call = (p = path, who = 'admin', body, raw = false) =>
      fetch(origin + p, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          authorization: 'Bearer ' + auth[who],
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) }),
        redirect: 'error',
      });
    let leaseResponse = await call('/v1/company/support-session');
    assert.equal(leaseResponse.status, 200);
    const lease = await leaseResponse.json();
    assert.equal(lease.tenantId, tenant);
    assert.equal(lease.actorId, admin);
    assert.ok(lease.expiresAt > Date.now());
    assert.ok(lease.expiresAt - lease.checkedAt <= 15000);
    assert.equal((await call('/v1/company/support-session', 'agent')).status, 403);
    assert.equal((await call('/v1/company/support-session', 'operator')).status, 401);
    assert.equal((await call(path, 'agent', command)).status, 403);
    assert.equal((await call(path, 'operator', command)).status, 401);
    assert.equal(
      (
        await call(
          path,
          'admin',
          '{"operatorId":"' +
            operator +
            '","durationSeconds":900,"durationSeconds":60,"reason":"synthetic"}',
          true,
        )
      ).status,
      400,
    );
    let r = await call(path, 'admin', command);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const created = validateSupportState((await r.json()).state);
    assert.equal(created.current.available, true);
    assert.equal(created.original.approverId, admin);
    assert.equal(created.original.tenantId, tenant);
    assert.deepEqual(created.original.request, command);
    assert.equal(created.audit.length, 1);
    const original = created.original;
    r = await call(path, 'admin', command);
    assert.equal(r.status, 200);
    const retry = validateSupportState((await r.json()).state);
    assert.deepEqual(retry.original, original);
    assert.equal(retry.audit.length, 1);
    assert.equal((await call(path, 'admin', { ...command, durationSeconds: 60 })).status, 409);
    assert.equal((await call('/foreign' + path)).status, 403);
    const summary = await call('/v1/platform/support/' + grant, 'operator');
    assert.equal(summary.status, 200);
    assert.ok((await summary.json()).summary.auditId);
    r = await call();
    const audited = validateSupportState((await r.json()).state);
    assert.equal(audited.audit.filter((x) => x.kind === 'support_summary_read').length, 1);
    r = await call(path + '/revoke', 'admin', {});
    assert.equal(r.status, 200);
    const revoked = validateSupportState((await r.json()).state);
    assert.equal(revoked.current.available, false);
    assert.ok(revoked.current.revokedAt);
    assert.deepEqual(revoked.original, original);
    assert.equal((await call('/v1/platform/support/' + grant, 'operator')).status, 403);
    r = await call(path, 'admin', command);
    assert.equal(r.status, 200);
    const after = validateSupportState((await r.json()).state);
    assert.equal(after.current.available, false);
    assert.deepEqual(after.original, original);
    assert.equal(after.audit.filter((x) => x.kind === 'approved').length, 1);
    assert.equal(after.audit.filter((x) => x.kind === 'revoked').length, 1);
    r = await call(path + '/revoke', 'admin', {});
    assert.equal(r.status, 200);
    assert.equal(
      validateSupportState((await r.json()).state).audit.filter((x) => x.kind === 'revoked').length,
      1,
    );
    return {
      originalStableAfterRevocation: true,
      signedCompanyAndOperator: true,
      approvalNotRenewed: true,
    };
  } finally {
    for (const server of servers.reverse())
      await new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      });
  }
}
