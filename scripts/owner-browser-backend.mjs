// Explicit local owner-controlled backend; secrets enter only through bounded private stdin.
import { Pool } from 'pg';
import { once } from 'node:events';
import {
  parseCompanySettingsJson,
  supportFields,
  validateCompanyOnboarding,
  validateOnboardingReceipt,
  validateOwnerInvitationDecision,
} from '@realtor/domain';
import { RestrictedProvisioningDatabase } from '../apps/api/dist/provisioning-database.js';
import { PostgresTransactionDatabase } from '../apps/api/dist/database.js';
import { assertSafeIdentityConnection } from '../apps/api/dist/identity-database.js';
import { createPostgresBrowserIdentityStore } from '../apps/api/dist/browser-identity-store.js';
import {
  createOwnerBrowserBackend,
  ownerLoopbackOrigin,
} from '../apps/api/dist/owner-browser-backend.js';
import { createDevelopmentServer } from '../apps/api/dist/http.js';
const pools = [];
let server, backend, closing;
async function close() {
  if (closing) return closing;
  closing = (async () => {
    backend?.close();
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await Promise.all(pools.map((p) => p.end()));
  })();
  return closing;
}
try {
  if (
    process.argv.length !== 2 ||
    process.stdin.isTTY ||
    process.env.NODE_ENV === 'production' ||
    process.env.APP_ENV !== 'synthetic' ||
    process.env.K_SERVICE !== undefined ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== undefined
  )
    throw Error('Explicit synthetic backend required.');
  const chunks = [];
  let size = 0,
    timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      process.stdin.destroy();
      reject(Error('Input deadline'));
    }, 10000);
  });
  let value;
  try {
    await Promise.race([
      deadline,
      (async () => {
        for await (const chunk of process.stdin) {
          size += chunk.length;
          if (size > 131072) throw Error('Bounded input required.');
          chunks.push(chunk);
        }
      })(),
    ]);
    const bytes = Buffer.concat(chunks);
    try {
      value = supportFields(
        parseCompanySettingsJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
        [
          'policy',
          'applicationOrigin',
          'backendOrigin',
          'transportToken',
          'projectId',
          'request',
          'invitationDecision',
          'encryptionKeyHex',
          'browserEncryptionKeyHex',
          'provisioningDatabaseUrl',
          'apiDatabaseUrl',
          'identityDatabaseUrl',
        ],
      );
    } finally {
      bytes.fill(0);
    }
  } finally {
    clearTimeout(timer);
    for (const chunk of chunks) chunk.fill(0);
  }
  if (
    value.policy !== 'synthetic-owner-browser-backend-entry-v1' ||
    ![value.transportToken, value.encryptionKeyHex, value.browserEncryptionKeyHex].every(
      (x) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x),
    ) ||
    new Set([value.transportToken, value.encryptionKeyHex, value.browserEncryptionKeyHex]).size !==
      3 ||
    typeof value.projectId !== 'string' ||
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(value.projectId)
  )
    throw Error('Pinned input required.');
  const applicationOrigin = ownerLoopbackOrigin(value.applicationOrigin),
    backendOrigin = ownerLoopbackOrigin(value.backendOrigin),
    request = validateCompanyOnboarding(value.request);
  if (
    applicationOrigin === backendOrigin ||
    !request.hostname.endsWith('.invalid') ||
    !request.ownerEmail.endsWith('.invalid')
  )
    throw Error('Synthetic company required.');
  const invitationDecision =
    value.invitationDecision === null
      ? null
      : validateOwnerInvitationDecision(value.invitationDecision);
  if (
    invitationDecision &&
    (invitationDecision.operationId !== request.operationId ||
      invitationDecision.kind !== 'reissue')
  )
    throw Error('Matching reissue required.');
  const urls = [value.provisioningDatabaseUrl, value.apiDatabaseUrl, value.identityDatabaseUrl].map(
    (raw) => {
      if (typeof raw !== 'string') throw Error('Explicit database required.');
      const u = new URL(raw);
      if (
        u.protocol !== 'postgresql:' ||
        u.hostname !== '127.0.0.1' ||
        !u.port ||
        !u.username ||
        !u.password ||
        u.hash ||
        u.search ||
        !['/realtor_synthetic_owner', '/realtor_synthetic_ci'].includes(u.pathname)
      )
        throw Error('Owned local database required.');
      return u;
    },
  );
  if (
    new Set(urls.map((u) => u.host + u.pathname)).size !== 1 ||
    new Set(urls.map((u) => u.username)).size !== 3
  )
    throw Error('Separate profiles in one owned database required.');
  for (const u of urls) {
    const pool = new Pool({
      connectionString: u.href,
      max: 2,
      connectionTimeoutMillis: 5000,
      statement_timeout: 10000,
    });
    pool.on('error', () => {
      process.stderr.write(
        'Synthetic owner browser backend unavailable. No secret output was produced.\n',
      );
      process.exitCode = 1;
      void close().catch(() => {});
    });
    pools.push(pool);
  }

  const provisioningDatabase = new RestrictedProvisioningDatabase(pools[0]),
    companyDatabase = new PostgresTransactionDatabase(pools[1]);
  const identityDatabase = {
    async query(sql, values) {
      const client = await pools[2].connect();
      let unsafe = false;
      try {
        await assertSafeIdentityConnection(client, 'auth', decodeURIComponent(urls[2].username));
        return await client.query(sql, values);
      } catch {
        unsafe = true;
        throw Error('Identity unavailable.');
      } finally {
        client.release(unsafe);
      }
    },
  };
  await provisioningDatabase.transaction(async (q) => {
    const r = await q.query('SELECT app_provision.read_company_onboarding($1) AS value', [
      request.operationId,
    ]);
    if (r.rows.length !== 1) throw Error('Original missing');
    validateOnboardingReceipt(r.rows[0].value, request);
  });
  await companyDatabase.transaction(
    { tenantId: request.tenantId, actorId: null, correlationId: 'owner-backend-startup' },
    (q) => q.query('SELECT 1'),
  );
  await identityDatabase.query('SELECT 1', []);
  backend = createOwnerBrowserBackend({
    mode: 'synthetic-owner-browser-backend-v1',
    applicationOrigin,
    backendOrigin,
    transportToken: value.transportToken,
    recipient: {
      mode: 'synthetic-owner-recipient-original-v1',
      request,
      ...(invitationDecision === null ? {} : { invitationDecision }),
      encryptionKeyHex: value.encryptionKeyHex,
      identity: { projectId: value.projectId },
      provisioningDatabase,
      companyDatabase,
    },
    store: createPostgresBrowserIdentityStore(identityDatabase, value.browserEncryptionKeyHex),
  });
  server = createDevelopmentServer(backend.handle);
  const listening = once(server, 'listening');
  server.listen(Number(new URL(backendOrigin).port), '127.0.0.1');
  await listening;
  process.stdout.write(
    JSON.stringify({
      policy: 'synthetic-owner-browser-backend-ready-v1',
      backendOrigin,
      tenantId: request.tenantId,
      invitationId: invitationDecision?.decisionId ?? request.operationId,
      projectId: value.projectId,
    }) + '\n',
  );
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, () => {
      void close().catch(() => {
        process.exitCode = 1;
      });
    });
} catch {
  process.stderr.write(
    'Synthetic owner browser backend unavailable. No secret output was produced.\n',
  );
  process.exitCode = 1;
  await close();
}
