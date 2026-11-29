import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import pg from 'pg';
import { seedGuardedListingDraft } from '../test-helpers/guarded-listing-fixture.mjs';
import { createApiService } from '../../apps/api/dist/service.js';
import { createIdentityVerifier, parseBearerHeader } from '../../apps/api/dist/auth.js';
import { createDevelopmentServer } from '../../apps/api/dist/http.js';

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
// COPY is a real wire-protocol export, not an in-memory SELECT substitute.
function copyCsv(client, sql) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const query = new pg.Query(sql, (error) =>
      error ? reject(error) : resolve(Buffer.concat(chunks).toString('utf8')),
    );
    query.handleCopyData = ({ chunk }) => {
      size += chunk.length;
      if (size > 65536) {
        reject(Error('Synthetic export exceeded bound'));
        return;
      }
      chunks.push(chunk);
    };
    client.query(query);
  });
}

/** Invoked only after the owned disposable PostgreSQL runner has checked its database policy. */
export async function verifyTenantSecurityMatrix(t, owner, database, context, id) {
  const tenants = [id(1), id(2)],
    listings = [id(60001), id(60002)];
  const actors = tenants.map((_, i) => ({
    admin: id(i ? 20 : 10),
    agent: id(i ? 60021 : 60011),
    peer: id(i ? 60022 : 60012),
    customer: id(i ? 60023 : 60013),
    revoked: id(i ? 60024 : 60014),
  }));
  const ctx = (company, actor) => ({ ...context, tenantId: tenants[company], actorId: actor });
  const content = (company) => ({
    title: 'Synthetic security matrix ' + company,
    description: 'Independent synthetic security acceptance fixture.',
    purpose: 'rent',
    propertyType: 'apartment',
    currency: 'KES',
    amountMinor: 2000000,
    rentPeriod: 'month',
    bedrooms: 2,
    privateBathrooms: 1,
    sharedBathrooms: null,
    country: 'KE',
    locality: 'Synthetic area',
    publicPrecision: 'area',
    latitude: null,
    longitude: null,
    privateAddress: 'PRIVATE-MATRIX-' + company,
    pricing: { declaration: 'not_declared', charges: [] },
    location: { county: null, town: null, area: null },
  });
  for (const company of [0, 1]) {
    for (const [kind, actor] of Object.entries(actors[company]).filter(
      ([kind]) => kind !== 'admin',
    )) {
      await owner.query(
        'INSERT INTO app_private.memberships(tenant_id,user_id,role,active,revoked_at) VALUES($1,$2,$3,$4,CASE WHEN $4 THEN NULL ELSE now() END)',
        [tenants[company], actor, kind === 'customer' ? 'customer' : 'agent', kind !== 'revoked'],
      );
    }
    await database.transaction(ctx(company, actors[company].agent), (q) =>
      seedGuardedListingDraft(q, {
        listingId: listings[company],
        slug: 'security-matrix-' + company,
        actorId: actors[company].agent,
        content: content(company),
      }),
    );
  }
  const tableNames = (
    await owner.query(
      "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='app_private' AND c.relkind='r' ORDER BY c.relname",
    )
  ).rows.map((r) => r.relname);
  for (const name of tableNames) assert.match(name, /^[a-z_][a-z0-9_]*$/);
  async function snapshot() {
    return (
      await owner.query(
        tableNames
          .map(
            (name) =>
              `SELECT '${name}' AS name,md5(coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text)::text FROM app_private."${name}" r),'[]')) AS digest`,
          )
          .join(' UNION ALL '),
      )
    ).rows;
  }
  const servers = [];
  try {
    const keys = await generateKeyPair('RS256');
    const jwk = {
      ...(await exportJWK(keys.publicKey)),
      alg: 'RS256',
      kid: 'tenant-matrix492',
      use: 'sig',
    };
    const jwks = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
    });
    servers.push(jwks);
    const issuer = await listen(jwks);
    const verify = createIdentityVerifier({
      issuer,
      audience: 'tenant-matrix492',
      jwksUrl: issuer + '/jwks',
      allowLoopbackHttpForTests: true,
    });
    const origins = [];
    for (const tenantId of tenants) {
      const server = createDevelopmentServer(
        createApiService({
          tenantId,
          privacyNoticeVersion: 'synthetic-matrix492',
          verifyAuthorization: (r) =>
            verify(parseBearerHeader(r.headers.get('authorization') ?? undefined)),
          database,
        }),
      );
      servers.push(server);
      origins.push(await listen(server));
    }
    async function request(company, actor, path, body, headers = {}) {
      // These deliberately false, correctly signed claims must never override SQL membership or the configured company.
      const token =
        actor === null
          ? null
          : await new SignJWT({
              role: 'admin',
              tenantId: tenants[1 - company],
              actorId: actors[company].admin,
            })
              .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
              .setIssuer(issuer)
              .setAudience('tenant-matrix492')
              .setSubject(actor)
              .setIssuedAt()
              .setExpirationTime('5m')
              .sign(keys.privateKey);
      return fetch(origins[company] + path, {
        method: body === undefined ? 'GET' : 'PUT',
        headers: {
          ...(token ? { authorization: 'Bearer ' + token } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error',
      });
    }
    await t.test(
      'signed HTTP two-company matrix denies guest/customer/revoked/peer/foreign reads and writes without any private-table mutation',
      async () => {
        const before = await snapshot();
        for (const company of [0, 1]) {
          const path = '/v2/staff/listings/' + listings[company] + '/drafts/1';
          for (const [actor, expected] of [
            [null, 401],
            [actors[company].customer, 403],
            [actors[company].revoked, 403],
            [actors[company].peer, 404],
            [actors[1 - company].admin, 403],
          ]) {
            for (const body of [undefined, { expectedVersion: 2, content: content(company) }]) {
              const result = await request(company, actor, path, body, {
                'x-actor-id': actors[company].admin,
                'x-tenant-id': tenants[company],
                'x-role': 'admin',
              });
              assert.equal(
                result.status,
                expected,
                company + ':' + actor + ':' + (body ? 'write' : 'read'),
              );
              const text = await result.text();
              assert.ok(
                !text.includes('PRIVATE-MATRIX-') &&
                  !text.includes('app_private') &&
                  !text.includes('Synthetic security matrix'),
              );
            }
          }
          for (const body of [undefined, { expectedVersion: 2, content: content(company) }]) {
            const result = await request(1 - company, actors[1 - company].admin, path, body);
            assert.equal(result.status, 404);
            assert.ok(!(await result.text()).includes('PRIVATE-MATRIX-'));
          }
        }
        assert.deepEqual(
          await snapshot(),
          before,
          'Every private row, audit and version remains identical after all denials.',
        );
      },
    );
    await t.test(
      'real COPY exports enforce current owner, company and membership, including private revision canaries',
      async () => {
        const before = await snapshot();
        for (const company of [0, 1]) {
          for (const [kind, actor] of Object.entries(actors[company])) {
            const csv = await database.transaction(ctx(company, actor), (q) =>
              copyCsv(
                q,
                `COPY (SELECT l.id,r.private_address FROM app_private.listings l JOIN app_private.listing_revisions r ON r.tenant_id=l.tenant_id AND r.listing_id=l.id WHERE l.id IN ('${listings[0]}','${listings[1]}') ORDER BY l.id) TO STDOUT WITH (FORMAT csv)`,
              ),
            );
            if (['admin', 'agent'].includes(kind)) {
              assert.ok(
                csv.includes(listings[company]) && csv.includes('PRIVATE-MATRIX-' + company),
              );
              assert.ok(
                !csv.includes(listings[1 - company]) &&
                  !csv.includes('PRIVATE-MATRIX-' + (1 - company)),
              );
            } else assert.equal(csv, '', company + ':' + kind);
          }
          const foreign = await database.transaction(ctx(company, actors[1 - company].admin), (q) =>
            copyCsv(q, 'COPY (SELECT id FROM app_private.listings) TO STDOUT WITH (FORMAT csv)'),
          );
          assert.equal(foreign, '');
        }
        assert.deepEqual(await snapshot(), before);
      },
    );
    await t.test(
      'runtime cannot mutate private tables, grant itself owner powers or enter privileged roles',
      async () => {
        const before = await snapshot();
        for (const company of [0, 1]) {
          for (const sql of [
            "UPDATE app_private.memberships SET role='admin'",
            'UPDATE app_private.listings SET assigned_agent_id=NULL',
            'DELETE FROM app_private.audit_events',
            'GRANT realtor_owner TO staging_ci_runtime',
            ...[
              'realtor_owner',
              'staging_ci_migration',
              'media_coordinator',
              'media_maintenance',
              'postgres',
              'pg_read_server_files',
              'pg_write_server_files',
            ].map((role) => 'SET LOCAL ROLE ' + role),
          ]) {
            await assert.rejects(
              database.transaction(ctx(company, actors[company].customer), (q) => q.query(sql)),
              (e) => e.code === '42501',
              sql,
            );
          }
        }
        assert.deepEqual(await snapshot(), before);
        const attrs = (
          await owner.query(
            "SELECT rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication FROM pg_roles WHERE rolname='staging_ci_runtime'",
          )
        ).rows[0];
        assert.ok(Object.values(attrs).every((v) => v === false));
      },
    );
    await t.test(
      'positive owner saves, reassignment and live membership revocation change access immediately',
      async () => {
        for (const company of [0, 1]) {
          const path = '/v2/staff/listings/' + listings[company] + '/drafts/1';
          const read = await request(company, actors[company].agent, path);
          assert.equal(read.status, 200);
          assert.equal((await read.json()).content.privateAddress, content(company).privateAddress);
          const saved = await request(company, actors[company].agent, path, {
            expectedVersion: 2,
            content: { ...content(company), title: 'Synthetic owner update ' + company },
          });
          assert.equal(saved.status, 200);
          const version = (
            await owner.query('SELECT version FROM app_private.listings WHERE id=$1', [
              listings[company],
            ])
          ).rows[0].version;
          await database.transaction(ctx(company, actors[company].admin), (q) =>
            q.query('SELECT app_api.reassign_listing($1,$2,$3)', [
              listings[company],
              version,
              actors[company].peer,
            ]),
          );
          assert.equal((await request(company, actors[company].agent, path)).status, 404);
          assert.equal((await request(company, actors[company].peer, path)).status, 200);
          await owner.query(
            'UPDATE app_private.memberships SET active=false,revoked_at=now() WHERE tenant_id=$1 AND user_id=$2',
            [tenants[company], actors[company].peer],
          );
          const before = await snapshot();
          assert.equal((await request(company, actors[company].peer, path)).status, 403);
          assert.equal(
            (
              await request(company, actors[company].peer, path, {
                expectedVersion: 3,
                content: content(company),
              })
            ).status,
            403,
          );
          assert.deepEqual(await snapshot(), before);
        }
      },
    );
  } finally {
    for (const server of servers.reverse()) await close(server);
  }
}
