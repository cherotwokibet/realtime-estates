import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import pg from 'pg';
import { createPlatformOperationsService } from '../../apps/api/dist/platform-service.js';
import { createDevelopmentServer } from '../../apps/api/dist/http.js';
const latch = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
async function bounded(promise) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Owned socket barrier deadline.')), 8000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
function rawGet(url, bearer) {
  let headers = 0;
  const promise = new Promise((resolve, reject) => {
    const req = httpRequest(url, { headers: { authorization: 'Bearer ' + bearer } }, (res) => {
      headers++;
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () =>
        resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }),
      );
      res.on('error', reject);
    });
    req.setTimeout(10000, () => req.destroy(Error('Owned raw HTTP deadline.')));
    req.on('error', reject);
    req.end();
  });
  void promise.catch(() => {});
  return { promise, headers: () => headers };
}
/** Invoked only by the existing schema-empty, restricted-login disposable PostgreSQL CI runner. */
export async function verifyPlatformSocketRelease(
  t,
  { owner, ownerUrl, runtime, runner, db, id, verify, token, listen, close },
) {
  for (const ordering of ['revoke-before-enqueue', 'enqueue-before-revoke'])
    await t.test(
      'real PostgreSQL locks order operator Node enqueue and concurrent revocation: ' + ordering,
      async () => {
        const grant = id(ordering === 'revoke-before-enqueue' ? 107 : 108);
        await runner('api_runtime', id(1), id(10), () =>
          db.query('SELECT app_api.approve_platform_support($1,$2,900,$3)', [
            grant,
            id(80),
            'Synthetic socket release barrier',
          ]),
        );
        const expiry = (
          await owner.query('SELECT expires_at FROM platform_private.support_grants WHERE id=$1', [
            grant,
          ])
        ).rows[0].expires_at.toISOString();
        const captured = latch(),
          locked = latch(),
          proceed = latch(),
          events = [];
        let transactions = 0;
        const service = createPlatformOperationsService({
          mode: 'synthetic-platform-operations-v1',
          verifyAuthorization: verify,
          database: {
            transaction: (ctx, fn) =>
              runtime.transaction(ctx, async (q) => {
                const number = ++transactions;
                const result = await fn({
                  query: async (sql, args) => {
                    const rows = await q.query(sql, args);
                    if (
                      ordering === 'enqueue-before-revoke' &&
                      number === 3 &&
                      sql.includes('support_authority')
                    ) {
                      locked.resolve();
                      await bounded(proceed.promise);
                    }
                    return rows;
                  },
                });
                if (number === 3) events.push('enqueue-callback-returned');
                return result;
              }),
          },
        });
        const server = createDevelopmentServer(async (request) => {
          const response = await service(request);
          assert.equal(response.status, 200);
          captured.resolve();
          if (ordering === 'revoke-before-enqueue') await bounded(proceed.promise);
          return response;
        });
        const origin = await listen(server);
        const url = new URL(ownerUrl);
        url.username = 'staging_ci_runtime';
        url.password = 'synthetic-ci-runtime-only';
        const revoker = new pg.Client({
          connectionString: url.href,
          connectionTimeoutMillis: 5000,
          statement_timeout: 10000,
        });
        let revoke;
        try {
          await revoker.connect();
          await revoker.query('BEGIN; SET LOCAL ROLE api_runtime');
          await revoker.query(
            "SELECT set_config('realtor.tenant_id',$1,true),set_config('realtor.actor_id',$2,true)",
            [id(1), id(10)],
          );
          const pid = (await revoker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
          const wire = rawGet(origin + '/v1/platform/support/' + grant, await token());
          await bounded(ordering === 'revoke-before-enqueue' ? captured.promise : locked.promise);
          assert.equal(wire.headers(), 0, 'No success headers before the release barrier.');
          revoke = (async () => {
            await revoker.query('SELECT app_api.revoke_platform_support($1)', [grant]);
            await revoker.query('COMMIT');
            events.push('revocation-committed');
          })();
          void revoke.catch(() => {});
          if (ordering === 'revoke-before-enqueue') await bounded(revoke);
          else {
            let blocked = false;
            const end = Date.now() + 4000;
            while (Date.now() < end) {
              const row = (
                await owner.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1', [
                  pid,
                ])
              ).rows[0];
              if (row?.wait_event_type === 'Lock') {
                blocked = true;
                break;
              }
              await pause(20);
            }
            assert.equal(
              blocked,
              true,
              'Separate restricted revoker must actually wait on PostgreSQL locks.',
            );
            assert.ok(!events.includes('revocation-committed'));
          }
          proceed.resolve();
          const response = await bounded(wire.promise);
          await bounded(revoke);
          assert.equal(response.status, ordering === 'revoke-before-enqueue' ? 403 : 200);
          if (response.status === 403)
            assert.doesNotMatch(
              response.body,
              /listingCount|pendingReviewCount|auditId|Synthetic socket/,
            );
          else {
            assert.equal(JSON.parse(response.body).summary.grantId, grant);
            assert.ok(
              events.indexOf('enqueue-callback-returned') < events.indexOf('revocation-committed'),
            );
          }
          const audit = (
            await owner.query(
              'SELECT kind,count(*)::int AS count FROM platform_private.audit_events WHERE grant_id=$1 GROUP BY kind ORDER BY kind',
              [grant],
            )
          ).rows;
          assert.deepEqual(audit, [
            { kind: 'approved', count: 1 },
            { kind: 'revoked', count: 1 },
            { kind: 'support_summary_read', count: 1 },
          ]);
          const row = (
            await owner.query(
              'SELECT expires_at,revoked_at FROM platform_private.support_grants WHERE id=$1',
              [grant],
            )
          ).rows[0];
          assert.equal(row.expires_at.toISOString(), expiry);
          assert.ok(row.revoked_at);
          t.diagnostic(
            JSON.stringify({
              ordering,
              rawHttpStatus: response.status,
              releaseTransactions: transactions,
              auditedCapturedRead: 1,
              approvalWrites: 1,
              revocationCommitted: true,
              remoteReceiptAtomicityClaimed: false,
              managedProviderVerified: false,
            }),
          );
        } finally {
          proceed.resolve();
          await revoke?.catch(() => {});
          await revoker.query('ROLLBACK').catch(() => {});
          await revoker.end();
          await close(server);
        }
      },
    );
}
