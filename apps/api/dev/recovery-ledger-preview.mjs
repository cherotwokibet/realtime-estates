/** Owned disposable file-backed SQL test fixture. Never a deployable database/login adapter. */
import { realpath, readFile, lstat } from 'node:fs/promises';
import { join, basename, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { applyTestMigrations } from '../../../database/test-helpers/migrations.mjs';
import { asActor } from '../../../database/tests/public-media-fixtures.mjs';
import { createApiService } from '../dist/service.js';
import { createDevelopmentServer } from '../dist/http.js';
import { createIdentityVerifier, parseBearerHeader } from '../dist/auth.js';
import { createCompanySupportService } from '../dist/company-support-service.js';
import { createPlatformOperationsService } from '../dist/platform-service.js';
import { seedGuardedListingDraft } from '../../../database/test-helpers/guarded-listing-fixture.mjs';
import { seedSyntheticSealedMedia } from '../../../database/test-helpers/synthetic-sealed-media.mjs';
import {
  initializeReferenceRecoveryFixture,
  verifyReferenceRecoveryFixture,
  inspectReferenceRecoveryFixture,
  advanceReferenceRecoveryCatalogue,
  initializeReferenceCreationRecoveryFixture,
  verifyReferenceCreationRecoveryFixture,
  inspectReferenceCreationRecoveryFixture,
  initializeReferenceDraftRecoveryFixture,
  verifyReferenceDraftRecoveryFixture,
  inspectReferenceDraftRecoveryFixture,
} from './reference-recovery-fixture.mjs';
import {
  initializeReferenceTransitionRecoveryFixture,
  verifyReferenceTransitionRecoveryFixture,
  inspectReferenceTransitionRecoveryFixture,
} from './reference-transition-recovery-fixture.mjs';
import {
  initializeReferenceReviewMediaFixture,
  verifyReferenceReviewMediaFixture,
  inspectReferenceReviewMediaFixture,
  openReferenceReviewMediaStores,
} from './reference-review-media-fixture.mjs';
import { createDevelopmentMediaPreviewPair } from '../dist/media-preview.js';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const marker = 'owned-disposable-recovery-ledger-v1\n';
export async function ownedLedgerRoot(root) {
  const physical = await realpath(root),
    temp = await realpath(tmpdir());
  if (
    process.env.NODE_ENV === 'production' ||
    physical !== root ||
    dirname(physical) !== temp ||
    !/^realtor-ledger490-[a-zA-Z0-9]+$/.test(basename(physical)) ||
    (await lstat(root)).isSymbolicLink() ||
    (await readFile(join(root, 'owner.txt'), 'utf8')) !== marker
  )
    throw Error('Owned recovery ledger unavailable.');
  return physical;
}
const listen = (s) =>
  new Promise((resolve, reject) => {
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + s.address().port));
  });
const closeServer = (s) =>
  new Promise((resolve) => {
    s.closeAllConnections();
    s.close(resolve);
  });
export async function startRecoveryLedgerFixture(input) {
  if (
    input.reference !== undefined &&
    (!['creation', 'successor', 'draft', 'transition', 'review-media'].includes(input.reference) ||
      input.supportConsent === true ||
      input.allocation !== undefined)
  )
    throw Error('Unsupported owned reference profile.');
  if (
    input.reference !== undefined
      ? !['admin', 'agent'].includes(input.referenceAuthor)
      : input.referenceAuthor !== undefined
  )
    throw Error('Unsupported owned reference author.');
  if (
    input.referenceAssignment !== undefined &&
    (!['creation', 'successor', 'draft', 'transition', 'review-media'].includes(input.reference) ||
      input.referenceAuthor !== 'agent' ||
      !['author', 'other-agent'].includes(input.referenceAssignment))
  )
    throw Error('Unsupported owned reference assignment.');
  if (
    input.allocation !== undefined &&
    (!['creation', 'successor'].includes(input.allocation) || input.supportConsent === true)
  )
    throw Error('Unsupported owned allocation profile.');
  if (
    input.bufferOperatorTransport !== undefined &&
    (typeof input.bufferOperatorTransport !== 'boolean' || input.supportConsent !== true)
  )
    throw Error('Unsupported owned transport buffer.');
  if (
    (input.holdFirstSupportReply !== undefined &&
      typeof input.holdFirstSupportReply !== 'boolean') ||
    ((input.holdFirstSupportReply === true ||
      input.companyCredentialLifetimeSeconds !== undefined) &&
      input.supportConsent !== true) ||
    (input.companyCredentialLifetimeSeconds !== undefined &&
      (!Number.isInteger(input.companyCredentialLifetimeSeconds) ||
        input.companyCredentialLifetimeSeconds < 15 ||
        input.companyCredentialLifetimeSeconds > 120))
  )
    throw Error('Unsupported owned support control.');
  if (
    input.operatorCredentialLifetimeSeconds !== undefined &&
    (input.supportConsent !== true ||
      !Number.isInteger(input.operatorCredentialLifetimeSeconds) ||
      input.operatorCredentialLifetimeSeconds < 15 ||
      input.operatorCredentialLifetimeSeconds > 120)
  )
    throw Error('Unsupported owned operator control.');
  if (input.reference === 'review-media' && input.referenceAuthor !== 'admin')
    throw Error('Owned review media requires an explicit admin.');
  const root = await ownedLedgerRoot(input.root),
    path = join(root, 'pgdata'),
    servers = [];
  if (input.initialize === true) {
    try {
      await lstat(path);
      throw Error('Existing recovery ledger cannot be initialized.');
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  } else {
    // Never create a new empty database when the original directory has gone missing.
    const version = await lstat(join(path, 'PG_VERSION'));
    if (
      !version.isFile() ||
      version.isSymbolicLink() ||
      (await lstat(path)).isSymbolicLink() ||
      (await realpath(path)) !== path
    )
      throw Error('Recovery ledger missing.');
  }
  const db = new PGlite(path);
  let mediaStores, previewImages;
  try {
    if (input.initialize === true) {
      await applyTestMigrations(db);
      await db.query(
        "INSERT INTO app_private.tenants(id,slug,display_name) VALUES($1,'realtime-estates','Synthetic owned recovery ledger')",
        [id(1)],
      );
      for (const [actor, role] of [
        [10, 'admin'],
        [11, 'agent'],
        [15, 'admin'],
      ])
        await db.query(
          'INSERT INTO app_private.memberships(tenant_id,user_id,role) VALUES($1,$2,$3)',
          [id(1), id(actor), role],
        );
      if (input.reference === 'successor') await initializeReferenceRecoveryFixture(db);
      if (input.reference === 'creation') await initializeReferenceCreationRecoveryFixture(db);
      if (input.reference === 'draft') await initializeReferenceDraftRecoveryFixture(db);
      if (input.reference === 'transition') await initializeReferenceTransitionRecoveryFixture(db);
      if (input.reference === 'review-media') await initializeReferenceReviewMediaFixture(db, root);
      if (input.allocation === 'successor') {
        const content = {
          title: 'Synthetic allocation predecessor',
          description: 'Owned restart fixture only.',
          purpose: 'rent',
          propertyType: 'apartment',
          currency: 'KES',
          amountMinor: 2000000,
          rentPeriod: 'month',
          bedrooms: 1,
          privateBathrooms: 1,
          sharedBathrooms: null,
          country: 'KE',
          locality: 'Synthetic area',
          publicPrecision: 'area',
          latitude: null,
          longitude: null,
          privateAddress: 'FICTIONAL ALLOCATION ADDRESS',
          pricing: { declaration: 'not_declared', charges: [] },
          location: { county: null, town: null, area: null },
        };
        for (const listingNumber of [100, 101]) {
          await asActor(db, id(1), id(10), () =>
            seedGuardedListingDraft(db, {
              listingId: id(listingNumber),
              slug: 'synthetic-allocation-predecessor-' + listingNumber,
              content,
              actorId: id(10),
            }),
          );
          for (let position = 0; position < 4; position++)
            await seedSyntheticSealedMedia(db, {
              tenantId: id(1),
              listingId: id(listingNumber),
              revision: 1,
              position,
              mediaId: id(listingNumber * 100 + position),
            });
          await asActor(db, id(1), id(10), () =>
            db.query('SELECT app_api.submit_revision($1,1,2)', [id(listingNumber)]),
          );
          await asActor(db, id(1), id(10), () =>
            db.query(
              "SELECT app_api.decide_revision($1,1,3,false,'Synthetic restart changes required')",
              [id(listingNumber)],
            ),
          );
        }
      }
      if (input.supportConsent === true) {
        await db.exec(
          await readFile(
            new URL('../../../database/proposals/platform-operations.sql', import.meta.url),
            'utf8',
          ),
        );
        await db.query('INSERT INTO platform_private.operators(user_id) VALUES($1)', [id(80)]);
      }
    }
    if (
      input.reference !== 'creation' &&
      (
        await db.query(
          "SELECT to_regclass('app_private.owned_reference_creation_rehearsal') IS NOT NULL AS creation",
        )
      ).rows[0]?.creation
    )
      throw Error('Owned creation profile cannot be adopted.');
    if (
      input.reference !== 'draft' &&
      (
        await db.query(
          "SELECT to_regclass('app_private.owned_reference_draft_rehearsal') IS NOT NULL AS draft",
        )
      ).rows[0]?.draft
    )
      throw Error('Owned draft profile cannot be adopted.');
    if (
      input.reference !== 'transition' &&
      (
        await db.query(
          "SELECT to_regclass('app_private.owned_reference_transition_rehearsal') IS NOT NULL AS transition",
        )
      ).rows[0]?.transition
    )
      throw Error('Owned transition profile cannot be adopted.');
    if (
      input.reference !== 'review-media' &&
      (
        await db.query(
          "SELECT to_regclass('app_private.owned_reference_review_media_rehearsal') IS NOT NULL AS present",
        )
      ).rows[0].present
    )
      throw Error('Owned stored reviewer profile cannot be adopted.');
    if (input.supportConsent === true) {
      const exists = await db.query(
        "SELECT to_regprocedure('app_api.platform_support_state(uuid)') IS NOT NULL AS installed",
      );
      if (exists.rows[0]?.installed !== true) throw Error('Owned support ledger unavailable.');
    }
    if (input.reference === 'successor') await verifyReferenceRecoveryFixture(db);
    if (input.reference === 'creation') await verifyReferenceCreationRecoveryFixture(db);
    if (input.reference === 'draft') await verifyReferenceDraftRecoveryFixture(db);
    if (input.reference === 'transition') await verifyReferenceTransitionRecoveryFixture(db);
    if (input.reference === 'review-media') await verifyReferenceReviewMediaFixture(db);
    const selectedSubject = input.referenceAuthor === 'agent' ? 11 : (input.subject ?? 10);
    if (input.referenceAssignment !== undefined) {
      const row = (
        await db.query('SELECT version FROM app_private.listings WHERE tenant_id=$1 AND id=$2', [
          id(1),
          id(100),
        ])
      ).rows[0];
      if (!row) throw Error('Owned reference listing unavailable.');
      await asActor(db, id(1), id(10), () =>
        db.query('SELECT app_api.reassign_listing($1,$2,$3)', [
          id(100),
          row.version,
          id(input.referenceAssignment === 'author' ? 11 : 15),
        ]),
      );
    }
    if (input.membershipRole !== undefined) {
      if (
        !(
          input.reference !== undefined ? ['admin', 'agent', 'customer'] : ['admin', 'agent']
        ).includes(input.membershipRole)
      )
        throw Error('Invalid fixture role');
      await db.query(
        'UPDATE app_private.memberships SET role=$1 WHERE tenant_id=$2 AND user_id=$3',
        [input.membershipRole, id(1), id(selectedSubject)],
      );
    }
    const keys = await generateKeyPair('RS256'),
      kid = randomUUID(),
      jwk = { ...(await exportJWK(keys.publicKey)), kid, alg: 'RS256', use: 'sig' };
    const jwks = createServer((req, res) => {
      if (req.method !== 'GET' || req.url !== '/jwks') {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
    });
    servers.push(jwks);
    const issuer = await listen(jwks),
      audience = 'owned-recovery-ledger490';
    const verify = createIdentityVerifier({
      issuer,
      audience,
      jwksUrl: issuer + '/jwks',
      allowLoopbackHttpForTests: true,
    });
    const companyCredentialExpiresAt =
      (Math.floor(Date.now() / 1000) + (input.companyCredentialLifetimeSeconds ?? 300)) * 1000;
    const subject = id(selectedSubject),
      bearerToken = await new SignJWT({})
        .setProtectedHeader({ alg: 'RS256', kid })
        .setIssuer(issuer)
        .setAudience(audience)
        .setSubject(subject)
        .setIssuedAt()
        .setExpirationTime(companyCredentialExpiresAt / 1000)
        .sign(keys.privateKey);
    let queue = Promise.resolve(),
      corrupt = input.corruptFirstReply === true,
      writeRequests = 0,
      holdNextSupportReply = input.holdFirstSupportReply === true,
      heldSupportRelease = null;
    let holdNextOperatorReply = false,
      heldOperatorRelease = null;
    const database = {
      transaction: (context, fn) => {
        const run = queue.then(() => asActor(db, context.tenantId, context.actorId, () => fn(db)));
        queue = run.catch(() => {});
        return run;
      },
    };
    const support =
      input.supportConsent === true
        ? createCompanySupportService({
            mode: 'synthetic-platform-operations-v1',
            tenantId: id(1),
            verifyAuthorization: (r) =>
              verify(parseBearerHeader(r.headers.get('authorization') ?? undefined)),
            database,
          })
        : null;
    const operatorAudience = 'owned-support-operator497';
    const operatorVerifier = createIdentityVerifier({
      issuer,
      audience: operatorAudience,
      jwksUrl: issuer + '/jwks',
      allowLoopbackHttpForTests: true,
    });
    const operatorCredentialExpiresAt =
      (Math.floor(Date.now() / 1000) + (input.operatorCredentialLifetimeSeconds ?? 300)) * 1000;
    const operatorBearerToken =
      input.supportConsent === true
        ? await new SignJWT({})
            .setProtectedHeader({ alg: 'RS256', kid })
            .setIssuer(issuer)
            .setAudience(operatorAudience)
            .setSubject(id(80))
            .setIssuedAt()
            .setExpirationTime(operatorCredentialExpiresAt / 1000)
            .sign(keys.privateKey)
        : null;
    const operator =
      input.supportConsent === true
        ? createPlatformOperationsService({
            mode: 'synthetic-platform-operations-v1',
            verifyAuthorization: (r) =>
              operatorVerifier(parseBearerHeader(r.headers.get('authorization') ?? undefined)),
            database: {
              transaction: (context, fn) => {
                const run = queue.then(async () => {
                  await db.exec('BEGIN;SET LOCAL ROLE platform_runtime');
                  try {
                    await db.query(
                      "SELECT set_config('realtor.platform_actor_id',$1,true),set_config('realtor.tenant_id','',true),set_config('realtor.actor_id','',true)",
                      [context.operatorId],
                    );
                    const value = await fn(db);
                    await db.exec('COMMIT');
                    return value;
                  } catch (e) {
                    await db.exec('ROLLBACK');
                    throw e;
                  }
                });
                queue = run.catch(() => {});
                return run;
              },
            },
          })
        : null;
    const scopedDatabase = {
      transaction: (context, fn) => {
        const run = queue.then(() =>
          asActor(db, context.tenantId, context.actorId, async () => {
            await db.query("SELECT set_config('realtor.correlation_id',$1,true)", [
              context.correlationId,
            ]);
            return fn(db);
          }),
        );
        queue = run.catch(() => {});
        return run;
      },
    };
    const service = createApiService({
      ...(input.reference !== undefined
        ? {
            referenceDraftMode: 'synthetic-reference-draft-v1',
            referenceModerationMode: 'synthetic-reference-transition-v1',
            ...(input.reference === 'creation'
              ? { referenceCreationMode: 'synthetic-reference-creation-v1' }
              : input.reference === 'successor'
                ? { referenceSuccessorMode: 'synthetic-reference-successor-v1' }
                : {}),
          }
        : {}),
      tenantId: id(1),
      privacyNoticeVersion: audience,
      privateOperationResolutionMode: 'synthetic-serialized-original-v1',
      verifyAuthorization: (r) =>
        verify(parseBearerHeader(r.headers.get('authorization') ?? undefined)),
      database: scopedDatabase,
    });
    if (input.reference === 'review-media') {
      mediaStores = await openReferenceReviewMediaStores(db, root);
      previewImages = createDevelopmentMediaPreviewPair({
        tenant: {
          tenantId: id(1),
          slug: 'realtime-estates',
          hostnames: ['127.0.0.1', 'localhost'],
        },
        database: scopedDatabase,
        verifyBearer: verify,
        processingRequests: mediaStores.requests,
        outputStore: mediaStores.output,
      });
    }
    const server = createDevelopmentServer(
      async (request, source) => {
        const path = new URL(request.url).pathname;
        const isWrite =
          request.method === 'POST' &&
          (input.supportConsent === true
            ? /^\/v1\/company\/support\/[0-9a-f-]+$/.test(path)
            : input.reference === 'successor'
              ? /^\/v3\/staff\/listings\/[0-9a-f-]+\/reference-successor-operations\/[0-9a-f-]+$/.test(
                  path,
                )
              : input.reference === 'creation'
                ? /^\/v3\/staff\/listings\/[0-9a-f-]+\/reference-creation-operations\/[0-9a-f-]+$/.test(
                    path,
                  )
                : ['transition', 'review-media'].includes(input.reference)
                  ? /^\/v3\/staff\/listings\/[0-9a-f-]+\/reference-transition-operations\/[0-9a-f-]+$/.test(
                      path,
                    )
                  : input.reference === 'draft'
                    ? /^\/v3\/staff\/listings\/[0-9a-f-]+\/reference-draft-operations\/[0-9a-f-]+$/.test(
                        path,
                      )
                    : input.allocation
                      ? /^\/v2\/staff\/listings\/[0-9a-f-]+\/(creation|revision)-operations\/[0-9a-f-]+$/.test(
                          path,
                        )
                      : path.startsWith('/v2/staff/company-settings/operations/'));
        if (isWrite) writeRequests++;
        const response = await (support && path.startsWith('/v1/company/')
          ? support(request)
          : operator && path.startsWith('/v1/platform/')
            ? operator(request)
            : service(request, source));
        if (input.reference !== undefined && isWrite && response.status === 200) {
          // Owned fixture transition only: make the committed original historical before its
          // deliberately lost reply. Runtime callers cannot install a catalogue.
          const advance = queue.then(async () => {
            if (['creation', 'draft', 'transition', 'review-media'].includes(input.reference)) {
              const current = (
                await db.query(
                  'SELECT version::text FROM app_private.synthetic_reference_catalogue_current',
                )
              ).rows[0]?.version;
              if (current === '3') return; // Exact receipt replay cannot reinstall/advance history.
              if (current !== '2') throw Error('Owned reference catalogue unavailable.');
            }
            await advanceReferenceRecoveryCatalogue(db);
          });
          queue = advance.catch(() => {});
          await advance;
        }
        if (
          holdNextOperatorReply &&
          request.method === 'GET' &&
          (path === '/v1/platform/tenants' || /^\/v1\/platform\/support\/[0-9a-f-]+$/.test(path)) &&
          response.status === 200
        ) {
          holdNextOperatorReply = false;
          await new Promise((resolve) => {
            heldOperatorRelease = resolve;
          });
          return response;
        }
        if (holdNextSupportReply && isWrite && response.status === 200) {
          holdNextSupportReply = false;
          await new Promise((resolve) => {
            heldSupportRelease = resolve;
          });
          return response;
        }
        if (corrupt && isWrite && response.status === 200) {
          corrupt = false;
          await response.body?.cancel();
          return Response.json(
            { syntheticReplyCorruption: true },
            {
              status: input.supportConsent === true ? 503 : 200,
              headers: { 'Cache-Control': 'no-store' },
            },
          );
        }
        return response;
      },
      new WeakMap(),
      undefined,
      previewImages ? (request) => previewImages.handle(request) : undefined,
    );
    servers.push(server);
    const origin = await listen(server);
    let bufferedRelease = null,
      bufferArmed = false,
      bufferedResult = null;
    let operatorOrigin = origin;
    if (input.bufferOperatorTransport === true) {
      const relay = createDevelopmentServer(async (request) => {
        const u = new URL(request.url);
        if (request.method !== 'GET' || !u.pathname.startsWith('/v1/platform/'))
          return new Response(null, { status: 404 });
        const headers = new Headers(request.headers);
        headers.delete('host');
        headers.delete('connection');
        const incoming = await fetch(origin + u.pathname + u.search, {
          headers,
          signal: request.signal,
          redirect: 'error',
          cache: 'no-store',
        });
        // Receiving the complete body proves the original API Node release has already run.
        const bytes = await incoming.arrayBuffer();
        if (
          bufferArmed &&
          incoming.status === 200 &&
          /^\/v1\/platform\/support\/[0-9a-f-]+$/.test(u.pathname)
        ) {
          bufferArmed = false;
          bufferedResult = {
            upstreamStatus: incoming.status,
            bodyBytes: bytes.byteLength,
            originalApiNodeReleaseCompleted: true,
          };
          await new Promise((resolve) => {
            bufferedRelease = resolve;
          });
        }
        const outgoing = new Headers(incoming.headers);
        for (const name of ['connection', 'transfer-encoding', 'content-length'])
          outgoing.delete(name);
        return new Response(bytes, { status: incoming.status, headers: outgoing });
      });
      servers.push(relay);
      operatorOrigin = await listen(relay);
    }
    return {
      operatorOrigin,
      armBufferedOperatorReply: () => {
        if (input.bufferOperatorTransport !== true || bufferArmed || bufferedRelease)
          throw Error('Owned transport buffer unavailable.');
        bufferedResult = null;
        bufferArmed = true;
      },
      bufferedOperatorReply: () => (bufferedRelease ? structuredClone(bufferedResult) : null),
      releaseBufferedOperatorReply: () => {
        const release = bufferedRelease;
        bufferedRelease = null;
        release?.();
        return !!release;
      },
      origin,
      bearerToken,
      operatorBearerToken,
      subject,
      companyCredentialExpiresAt,
      operatorCredentialExpiresAt,
      armOperatorReply: () => {
        if (input.supportConsent !== true || holdNextOperatorReply || heldOperatorRelease)
          throw Error('Owned operator hold unavailable.');
        holdNextOperatorReply = true;
      },
      heldOperatorReply: () => heldOperatorRelease !== null,
      releaseOperatorReply: () => {
        const release = heldOperatorRelease;
        heldOperatorRelease = null;
        release?.();
        return !!release;
      },
      heldSupportReply: () => heldSupportRelease !== null,
      releaseSupportReply: () => {
        const release = heldSupportRelease;
        heldSupportRelease = null;
        release?.();
        return !!release;
      },
      signingFingerprint: createHash('sha256').update(JSON.stringify(jwk)).digest('hex'),
      writeRequests: () => writeRequests,
      setReviewMediaMembershipRole: (role) => {
        if (input.reference !== 'review-media' || !['admin', 'customer'].includes(role))
          throw Error('Owned stored reviewer authority control unavailable.');
        const work = queue.then(() =>
          db.query(
            'UPDATE app_private.memberships SET role=$1,active=true,revoked_at=NULL WHERE tenant_id=$2 AND user_id=$3',
            [role, id(1), id(10)],
          ),
        );
        queue = work.catch(() => {});
        return work.then(() => ({ changed: true }));
      },
      inspect: async () => {
        await queue;
        if (input.reference === 'successor') return inspectReferenceRecoveryFixture(db);
        if (input.reference === 'creation') return inspectReferenceCreationRecoveryFixture(db);
        if (input.reference === 'draft') return inspectReferenceDraftRecoveryFixture(db);
        if (input.reference === 'transition') return inspectReferenceTransitionRecoveryFixture(db);
        if (input.reference === 'review-media') return inspectReferenceReviewMediaFixture(db);
        if (input.allocation) {
          const prefix = input.allocation === 'creation' ? 'listing_creation' : 'listing_successor';
          // Prefix is an allowlisted fixture constant, never caller SQL.
          const requests = (
            await db.query(`SELECT * FROM app_private.${prefix}_requests ORDER BY operation_id`)
          ).rows;
          const rows = (
            await db.query(`SELECT * FROM app_private.${prefix}_results ORDER BY operation_id`)
          ).rows;
          return {
            count: rows.length,
            requestCount: requests.length,
            receiptDigest: createHash('sha256')
              .update(JSON.stringify({ requests, rows }))
              .digest('hex'),
          };
        }
        if (input.supportConsent === true) {
          const rows = (
            await db.query(
              'SELECT id,tenant_id,operator_id,approver_id,duration_seconds,reason,approved_at,expires_at,revoked_at FROM platform_private.support_grants ORDER BY id',
            )
          ).rows;
          const audits = (
            await db.query(
              'SELECT kind,count(*)::int AS count FROM platform_private.audit_events GROUP BY kind ORDER BY kind',
            )
          ).rows;
          return {
            count: rows.length,
            receiptDigest: rows.length
              ? createHash('sha256').update(JSON.stringify(rows[0])).digest('hex')
              : null,
            audits,
          };
        }
        const rows = (
          await db.query(
            'SELECT app_private.company_settings_record_json(r) AS receipt FROM app_private.company_settings_records r ORDER BY version',
          )
        ).rows;
        return {
          count: rows.length,
          receiptDigest: rows.length
            ? createHash('sha256').update(JSON.stringify(rows[0].receipt)).digest('hex')
            : null,
        };
      },
      close: async () => {
        const buffered = bufferedRelease;
        bufferedRelease = null;
        buffered?.();
        const operatorRelease = heldOperatorRelease;
        heldOperatorRelease = null;
        operatorRelease?.();
        const release = heldSupportRelease;
        heldSupportRelease = null;
        release?.();
        for (const s of servers.reverse()) await closeServer(s);
        await previewImages?.close();
        await mediaStores?.close();
        await queue;
        await db.close();
      },
    };
  } catch (e) {
    for (const s of servers.reverse()) await closeServer(s);
    await previewImages?.close();
    await mediaStores?.close();
    await db.close();
    throw e;
  }
}
