import { createPublicSearchInvocationTransport } from '../dist/cloud-run-invocation.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { fixture, publish, T, LISTING } from '../../../database/tests/public-media-fixtures.mjs';
import { PostgresTransactionDatabase } from '../dist/database.js';
import {
  createHostedApiHandler,
  validateHostedApiConfig,
  isHostedApiPath,
} from '../dist/hosted-api.js';
import { createHostedApiServer } from '../dist/hosted-http.js';
const base = {
  policy: 'realtor-staging-api-v1',
  projectId: 'realtor-synthetic-staging',
  tenantId: T,
  applicationOrigin: 'https://synthetic-api-123456.africa-south1.run.app',
  privacyNoticeVersion: 'synthetic-public-580',
};
const selected = { ...base, publicSearchMode: 'hosted-public-search-v1' };

test('anonymous public search stays default-off and admits only the exact explicit mode', () => {
  assert.equal(isHostedApiPath('/v2/properties/search'), false);
  assert.equal(isHostedApiPath('/v2/properties/search', selected.publicSearchMode), true);
  for (const path of [
    '/v2/properties',
    '/v3/properties/search',
    '/v2/properties/search/',
    '/v2/staff/listings',
  ])
    assert.equal(isHostedApiPath(path, selected.publicSearchMode), false);
  assert.equal(validateHostedApiConfig(selected).publicSearchMode, selected.publicSearchMode);
  for (const value of [true, 'public', 'all', {}, null])
    assert.throws(() => validateHostedApiConfig({ ...base, publicSearchMode: value }));
  let evaluated = 0;
  assert.throws(() =>
    createHostedApiServer(
      base.applicationOrigin,
      async () => new Response(),
      Object.defineProperty({}, 'publicSearchMode', {
        enumerable: true,
        get() {
          evaluated++;
          return selected.publicSearchMode;
        },
      }),
    ),
  );
  assert.equal(evaluated, 0);
  assert.throws(() =>
    createHostedApiServer(base.applicationOrigin, async () => new Response(), {
      publicSearchMode: 'all',
    }),
  );
});

test('opted-in private HTTP envelope reads current fixed-company SQL anonymously without granting any identity or write path', async (t) => {
  const db = await fixture();
  let server;
  let authorizations = 0;
  let tail = Promise.resolve();
  const database = new PostgresTransactionDatabase({
    async connect() {
      const previous = tail;
      let unlock;
      tail = new Promise((resolve) => {
        unlock = resolve;
      });
      await previous;
      return { query: (sql, params) => db.query(sql, params), release: () => unlock() };
    },
  });
  const verify = async () => {
    authorizations++;
    throw Error('Public search must not acquire a user identity');
  };
  const wire = (path, headers = {}, method = 'GET') =>
    new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          hostname: '127.0.0.1',
          port: server.address().port,
          path,
          method,
          headers: { Host: new URL(base.applicationOrigin).host, ...headers },
        },
        (r) => {
          const parts = [];
          r.on('data', (x) => parts.push(x));
          r.on('error', reject);
          r.on('end', () =>
            resolve({
              status: r.statusCode,
              headers: r.headers,
              body: Buffer.concat(parts).toString(),
            }),
          );
        },
      );
      req.on('error', reject);
      req.end();
    });
  try {
    await publish(db);
    await db.exec(
      'CREATE ROLE hosted_public580 LOGIN NOINHERIT;GRANT api_runtime TO hosted_public580;SET SESSION AUTHORIZATION hosted_public580;',
    );
    await database.checkConnection();
    const handler = createHostedApiHandler(selected, database, verify);
    // A selected handler cannot override a default-closed transport envelope.
    const closedOptions = {};
    server = createHostedApiServer(base.applicationOrigin, handler, closedOptions);
    closedOptions.publicSearchMode = selected.publicSearchMode;
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    assert.equal((await wire('/v2/properties/search')).status, 404);
    await new Promise((resolve) => server.close(resolve));
    server = createHostedApiServer(base.applicationOrigin, handler, {
      publicSearchMode: selected.publicSearchMode,
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const result = await wire('/v2/properties/search?id=' + LISTING + '&limit=1');
    assert.equal(result.status, 200);
    const page = JSON.parse(result.body);
    assert.equal(page.policy, 'public-search-v1');
    assert.equal(page.total, 1);
    assert.equal(page.items[0].id, LISTING);
    assert.equal(result.headers['cache-control'], 'no-store');
    assert.equal(result.headers['x-content-type-options'], 'nosniff');
    assert(!result.body.includes('PRIVATE TEST ADDRESS'));
    assert(!result.body.includes('actorId'));
    assert(!result.headers['set-cookie']);
    assert.equal(authorizations, 0);
    let workloadRequests = 0;
    const invoke = createPublicSearchInvocationTransport(
      { policy: 'cloud-run-invocation-v1', audience: base.applicationOrigin },
      {
        client: async () => ({
          getRequestHeaders: async () =>
            new Headers({ Authorization: 'Bearer synthetic.workload.signature' }),
        }),
        transport: async (request) => {
          workloadRequests++;
          assert.equal(request.headers.get('authorization'), null);
          assert.equal(
            request.headers.get('x-serverless-authorization'),
            'Bearer synthetic.workload.signature',
          );
          const target = new URL(request.url);
          const actual = await wire(
            target.pathname + target.search,
            Object.fromEntries(request.headers),
          );
          return new Response(actual.body, { status: actual.status, headers: actual.headers });
        },
      },
    );
    const invoked = await invoke(
      base.applicationOrigin + '/v2/properties/search?id=' + LISTING + '&limit=1',
      { headers: { Accept: 'application/json' } },
    );
    assert.equal(invoked.status, 200);
    assert.equal((await invoked.json()).items[0].id, LISTING);
    assert.equal(workloadRequests, 1);
    assert.equal(authorizations, 0);
    const foreign = await wire(
      '/v2/properties/search?id=00000000-0000-4000-8000-000000000200&limit=1',
    );
    assert.equal(foreign.status, 200);
    assert.equal(JSON.parse(foreign.body).total, 0);
    for (const suffix of ['?limit=1&limit=2', '?tenantId=' + T, '?limit=101', '?offset=10001'])
      assert.equal((await wire('/v2/properties/search' + suffix)).status, 400);
    for (const headers of [
      { Authorization: 'Bearer synthetic.user.signature' },
      { Cookie: 'session=synthetic' },
      { 'X-Tenant-Id': T },
      { 'X-Actor-Id': T },
    ])
      assert.equal((await wire('/v2/properties/search', headers)).status, 400);
    assert.equal((await wire('/v2/properties/search', {}, 'POST')).status, 405);
    for (const path of ['/v2/properties', '/v3/properties/search', '/v2/staff/listings'])
      assert.equal((await wire(path)).status, 404);
    const defaultHandler = createHostedApiHandler(base, database, verify);
    assert.equal(
      (await defaultHandler(new Request(base.applicationOrigin + '/v2/properties/search'))).status,
      404,
    );
    assert.equal(authorizations, 0);
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await db.close();
  }
});
