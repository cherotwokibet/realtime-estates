/** Loopback-only synthetic consent workflow. No provider account, cloud resource or stored credential. */
import { randomUUID, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { fixture, asActor, T, ADMIN } from '../database/tests/public-media-fixtures.mjs';
import { createCompanySupportService } from '../apps/api/dist/company-support-service.js';
import { createPlatformOperationsService } from '../apps/api/dist/platform-service.js';
import { createIdentityVerifier, parseBearerHeader } from '../apps/api/dist/auth.js';
import { createDevelopmentServer } from '../apps/api/dist/http.js';
if (process.env.NODE_ENV === 'production') throw Error('Synthetic preview refuses production.');
const port = Number(process.env.SUPPORT_PREVIEW_PORT ?? 3007);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw Error('Invalid loopback preview port.');
const db = await fixture(),
  servers = [];
let child,
  closing = false;
const close = async () => {
  if (closing) return;
  closing = true;
  child?.kill();
  for (const s of servers.reverse())
    await new Promise((r) => {
      s.closeAllConnections();
      s.close(r);
    });
  await db.close();
};
const listen = (s) =>
  new Promise((resolve, reject) => {
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + s.address().port));
  });
try {
  await db.exec(
    await readFile(
      new URL('../database/proposals/platform-operations.sql', import.meta.url),
      'utf8',
    ),
  );
  const operator = '00000000-0000-4000-8000-000000000080';
  await db.query('INSERT INTO platform_private.operators(user_id) VALUES($1)', [operator]);
  const keys = await generateKeyPair('RS256'),
    jwk = {
      ...(await exportJWK(keys.publicKey)),
      kid: 'support-preview495',
      use: 'sig',
      alg: 'RS256',
    };
  const jwks = createServer((_r, s) => {
    s.writeHead(200, { 'content-type': 'application/json' });
    s.end(JSON.stringify({ keys: [jwk] }));
  });
  servers.push(jwks);
  const issuer = await listen(jwks);
  const verifier = (audience) => {
    const check = createIdentityVerifier({
      issuer,
      audience,
      jwksUrl: issuer + '/jwks',
      allowLoopbackHttpForTests: true,
    });
    return (r) => check(parseBearerHeader(r.headers.get('authorization') ?? undefined));
  };
  let tail = Promise.resolve();
  const serial = (fn) => {
    const v = tail.then(fn);
    tail = v.catch(() => {});
    return v;
  };
  const company = createCompanySupportService({
    mode: 'synthetic-platform-operations-v1',
    tenantId: T,
    verifyAuthorization: verifier('synthetic-company-preview495'),
    database: {
      transaction: (c, fn) => serial(() => asActor(db, c.tenantId, c.actorId, () => fn(db))),
    },
  });
  const ops = createPlatformOperationsService({
    mode: 'synthetic-platform-operations-v1',
    verifyAuthorization: verifier('synthetic-operator-preview495'),
    database: {
      transaction: (c, fn) =>
        serial(async () => {
          await db.exec('BEGIN;SET LOCAL ROLE platform_runtime');
          try {
            await db.query(
              "SELECT set_config('realtor.platform_actor_id',$1,true),set_config('realtor.tenant_id','',true),set_config('realtor.actor_id','',true)",
              [c.operatorId],
            );
            const v = await fn(db);
            await db.exec('COMMIT');
            return v;
          } catch (e) {
            await db.exec('ROLLBACK');
            throw e;
          }
        }),
    },
  });
  let withheld = false;
  const server = createDevelopmentServer(async (r) => {
    const path = new URL(r.url).pathname;
    const reply = await (path.startsWith('/v1/platform/') ? ops(r) : company(r));
    // Explicit disposable rehearsal: the write has committed, but its successful reply is withheld.
    if (
      process.env.SUPPORT_PREVIEW_WITHHOLD_FIRST_APPROVAL === '1' &&
      !withheld &&
      r.method === 'POST' &&
      /^\/v1\/company\/support\/[0-9a-f-]+$/.test(path) &&
      reply.status === 200
    ) {
      withheld = true;
      await reply.body?.cancel();
      return Response.json(
        { error: 'SYNTHETIC_ACK_WITHHELD' },
        { status: 503, headers: { 'cache-control': 'no-store' } },
      );
    }
    return reply;
  });
  servers.push(server);
  const origin = await listen(server);
  const token = (subject, audience) =>
    new SignJWT({})
      .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(keys.privateKey);
  child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url)),
      'dev',
      '-p',
      String(port),
      '-H',
      '127.0.0.1',
    ],
    {
      cwd: fileURLToPath(new URL('../apps/admin', import.meta.url)),
      env: {
        ...process.env,
        NODE_ENV: 'development',
        PRIVATE_RECOVERY_MODE: 'synthetic-sealed-original-v1',
        PRIVATE_RECOVERY_STORAGE_KEY:
          process.env.PRIVATE_RECOVERY_STORAGE_KEY ?? randomBytes(32).toString('hex'),
        SUPPORT_PREVIEW_MODE: 'synthetic',
        SUPPORT_PREVIEW_INSTANCE: randomUUID(),
        SUPPORT_COMPANY_ORIGIN: origin,
        SUPPORT_OPERATOR_ORIGIN: origin,
        SUPPORT_COMPANY_TOKEN: await token(ADMIN, 'synthetic-company-preview495'),
        SUPPORT_OPERATOR_TOKEN: await token(operator, 'synthetic-operator-preview495'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  child.stdout.pipe(process.stdout);
  child.stderr.pipe(process.stderr);
  child.once('exit', () => void close());
  console.log(
    JSON.stringify({
      preview: 'http://127.0.0.1:' + port + '/support',
      operatorId: operator,
      scope:
        'synthetic memory-only database; separate company/operator audiences; expires in one hour',
    }),
  );
  process.once('SIGINT', () => void close());
  process.once('SIGTERM', () => void close());
} catch (e) {
  await close();
  throw e;
}
