import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { createPlatformOperationsService } from '../dist/platform-service.js';
import { createIdentityVerifier, parseBearerHeader } from '../dist/auth.js';
import { createDevelopmentServer } from '../dist/http.js';
import {
  fixture,
  asActor,
  T,
  OTHER,
  ADMIN,
} from '../../../database/tests/public-media-fixtures.mjs';
const OTHERADMIN = '00000000-0000-4000-8000-000000000020';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const listen = (s) =>
  new Promise((resolve, reject) => {
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + s.address().port));
  });
const close = (s) =>
  new Promise((resolve) => {
    s.closeAllConnections();
    s.close(resolve);
  });
test('separate RS256 operator HTTP service binds live SQL consent, ignores signed role claims and suppresses post-commit revocation', async (t) => {
  const db = await fixture(),
    servers = [];
  try {
    await db.exec(
      await readFile(
        new URL('../../../database/proposals/platform-operations.sql', import.meta.url),
        'utf8',
      ),
    );
    await db.query('INSERT INTO platform_private.operators(user_id) VALUES($1),($2)', [
      id(80),
      id(81),
    ]);
    for (const [tenant, listing, actor] of [
      [T, 500, ADMIN],
      [T, 501, ADMIN],
      [OTHER, 502, OTHERADMIN],
    ])
      await db.query(
        'INSERT INTO app_private.listings(tenant_id,id,slug,created_by_id,assigned_agent_id) VALUES($1,$2,$3,$4,$4)',
        [tenant, id(listing), 'synthetic-platform-' + listing, actor],
      );
    const approve = (grant) =>
      asActor(db, T, ADMIN, () =>
        db.query('SELECT app_api.approve_platform_support($1,$2,900,$3)', [
          id(grant),
          id(80),
          'Synthetic explicit support consent',
        ]),
      );
    await approve(100);
    await approve(101);
    const keys = await generateKeyPair('RS256'),
      jwk = { ...(await exportJWK(keys.publicKey)), alg: 'RS256', kid: 'platform494', use: 'sig' };
    const jwks = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
    });
    servers.push(jwks);
    const issuer = await listen(jwks);
    const verify = createIdentityVerifier({
      issuer,
      audience: 'synthetic-platform-operator494',
      jwksUrl: issuer + '/jwks',
      allowLoopbackHttpForTests: true,
    });
    const token = (subject = id(80), audience = 'synthetic-platform-operator494') =>
      new SignJWT({ role: 'admin', tenantId: OTHER, actorId: ADMIN })
        .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
        .setIssuer(issuer)
        .setAudience(audience)
        .setSubject(subject)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(keys.privateKey);
    let revokeAfterCommit = false,
      first = true,
      transactions = 0;
    // PGlite access is serialized; real network login fencing remains a separate PostgreSQL runner.
    let tail = Promise.resolve();
    const database = {
      transaction: (ctx, fn) => {
        const result = tail.then(async () => {
          transactions++;
          await db.exec('BEGIN; SET LOCAL ROLE platform_runtime');
          let value;
          try {
            await db.query(
              "SELECT set_config('realtor.platform_actor_id',$1,true),set_config('realtor.tenant_id','',true),set_config('realtor.actor_id','',true)",
              [ctx.operatorId],
            );
            value = await fn(db);
            await db.exec('COMMIT');
          } catch (e) {
            await db.exec('ROLLBACK');
            throw e;
          }
          if (revokeAfterCommit && first) {
            first = false;
            await asActor(db, T, ADMIN, () =>
              db.query('SELECT app_api.revoke_platform_support($1)', [id(101)]),
            );
          }
          return value;
        });
        tail = result.then(
          () => {},
          () => {},
        );
        return result;
      },
    };
    const service = createPlatformOperationsService({
      mode: 'synthetic-platform-operations-v1',
      verifyAuthorization: (r) =>
        verify(parseBearerHeader(r.headers.get('authorization') ?? undefined)),
      database,
    });
    const http = createDevelopmentServer(service);
    servers.push(http);
    const origin = await listen(http);
    const request = async (path, subject = id(80), audience) =>
      fetch(origin + path, {
        headers: { authorization: 'Bearer ' + (await token(subject, audience)) },
        redirect: 'error',
      });
    await t.test(
      'live signed operator gets bounded metadata and only a consented audited summary',
      async () => {
        const directory = await request('/v1/platform/tenants?limit=1');
        assert.equal(directory.status, 200);
        const page = await directory.json();
        assert.equal(page.items.length, 1);
        assert.equal(page.items[0].tenantId, T);
        const r = await request('/v1/platform/support/' + id(100));
        assert.equal(r.status, 200);
        assert.equal(r.headers.get('cache-control'), 'no-store');
        const body = await r.json();
        assert.equal(body.summary.listingCount, 2);
        assert.equal(body.summary.tenantId, T);
        assert.equal(body.summary.grantId, id(100));
        assert.ok(body.validUntil > Date.now());
        assert.deepEqual(Object.keys(body.summary).sort(), [
          'auditId',
          'grantId',
          'listingCount',
          'pendingReviewCount',
          'tenantId',
        ]);
        assert.equal(
          (
            await db.query(
              "SELECT count(*)::int AS n FROM platform_private.audit_events WHERE kind='support_summary_read'",
            )
          ).rows[0].n,
          1,
        );
      },
    );
    await t.test(
      'wrong audience never reaches SQL; signed company-admin claims confer no operator authority or foreign grant',
      async () => {
        const before = transactions;
        assert.equal(
          (await request('/v1/platform/tenants', ADMIN, 'synthetic-company-admin494')).status,
          401,
        );
        assert.equal(transactions, before);
        assert.equal((await request('/v1/platform/tenants', ADMIN)).status, 403);
        assert.equal((await request('/v1/platform/support/' + id(100), id(81))).status, 404);
        assert.equal((await request('/v1/platform/support/' + id(999))).status, 404);
      },
    );
    await t.test(
      'current SQL revocation after audited commit withholds captured counts at the service boundary',
      async () => {
        revokeAfterCommit = true;
        const r = await request('/v1/platform/support/' + id(101));
        assert.equal(r.status, 403);
        const body = await r.text();
        assert.ok(
          !body.includes('listingCount') &&
            !body.includes('app_private') &&
            !body.includes('platform_private'),
        );
        assert.equal(
          (
            await db.query(
              "SELECT count(*)::int AS n FROM platform_private.audit_events WHERE kind='support_summary_read'",
            )
          ).rows[0].n,
          2,
          'Audit records the authorized SQL attempt, not proof that a client received it.',
        );
        assert.equal((await request('/v1/platform/support/' + id(101))).status, 403);
      },
    );
  } finally {
    for (const s of servers.reverse()) await close(s);
    await db.close();
  }
});
