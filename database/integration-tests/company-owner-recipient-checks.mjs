import { launchOwnerBrowserBackend } from '../../apps/api/tests/owner-browser-backend-process.mjs';
import { reserveLoopbackPort } from '../../scripts/loopback-port.mjs';
import { invokeCompanyOwnerEntry } from '../../apps/api/tests/company-owner-command-process.mjs';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, realpath, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createDurableCompanyOnboarding } from '../../apps/api/dist/durable-company-onboarding.js';
import { createCompanyNamespaceRoot } from '../../apps/api/dist/company-namespace.js';
import { createCompanyOwnerRecipientEntry } from '../../apps/api/dist/company-owner-recipient-entry.js';
import { createCompanyOwnerRecipientHttp } from '../../apps/api/dist/company-owner-recipient-http.js';
import { openCompanyMediaRuntime } from '../../apps/api/dist/company-media-runtime.js';
import { createCompanyRuntimePlan } from '../../apps/api/dist/company-runtime-plan.js';
import {
  ownedFirebaseSigner,
  projectId,
  issuer,
} from '../../apps/api/tests/company-owner-firebase-fixture.mjs';
import { onboarding, id } from '../../apps/api/tests/company-onboarding-fixture.mjs';
/** Actual isolated CI profiles + owned signatures/injected SDK policy, not real Google enrollment. */
export async function verifyCompanyOwnerRecipientPostgres(
  t,
  owner,
  provision,
  company,
  provisionUrl,
) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.REALTOR_POSTGRES_TEST_POLICY, 'owned-disposable-ci-v1');
  const prepare = async (n, useCli = false) => {
    const parent = await realpath(
      await mkdtemp(path.join(tmpdir(), 'realtor-owner-recipient-test-')),
    );
    let flow;
    try {
      const request = onboarding(n),
        encryptionKeyHex = randomBytes(32).toString('hex'),
        owned = await createCompanyNamespaceRoot(parent);
      let challenge;
      flow = createDurableCompanyOnboarding({
        mode: 'synthetic-durable-company-onboarding-v1',
        database: provision,
        encryptionKeyHex,
        issuer,
        namespace: owned.namespace,
        lookupTxt: async () => [
          `realtor-platform-verification=${request.tenantId}:${request.operationId}:${challenge}`,
        ],
      });
      const envelope = {
        policy: 'synthetic-company-owner-entry-v1',
        databaseUrl: provisionUrl,
        encryptionKeyHex,
        issuer,
        namespaceDirectory: owned.rootDirectory,
        namespaceRootId: owned.rootId,
      };
      const cli = async (action, runtime, patch = {}, dnsEvidence) =>
        invokeCompanyOwnerEntry({
          ...envelope,
          ...patch,
          command: {
            policy: 'synthetic-company-owner-command-v1',
            action,
            request,
            decision: null,
            ...(runtime ? { runtime } : {}),
            ...(dnsEvidence ? { dnsEvidence } : {}),
          },
        });
      if (useCli) {
        const registered = await cli('register');
        assert.equal(registered.code, 0, registered.stderr);
        challenge = JSON.parse(registered.stdout).receipt.challenge;
        assert.equal((await flow.register(request)).challenge, challenge);
      } else challenge = (await flow.register(request)).challenge;
      if (useCli) {
        const prepared = await cli('prepare-namespace');
        assert.equal(prepared.code, 0, prepared.stderr);
        const verified = await cli(
          'verify-hostname-owned-rehearsal',
          undefined,
          {},
          {
            policy: 'owned-synthetic-txt-rehearsal-v1',
            queryName: '_realtor-platform.' + request.hostname,
            records: [
              `realtor-platform-verification=${request.tenantId}:${request.operationId}:${challenge}`,
            ],
          },
        );
        assert.equal(verified.code, 0, verified.stderr);
        assert.equal(JSON.parse(verified.stdout).receipt.realDnsOwnershipVerified, false);
      } else {
        await flow.prepareNamespace(request);
        await flow.verifyHostname(request);
      }
      const signer = ownedFirebaseSigner(request.ownerEmail);
      return {
        request,
        encryptionKeyHex,
        cli,
        signer,
        rootDirectory: owned.rootDirectory,
        makeHttp: (origin) =>
          createCompanyOwnerRecipientHttp({
            mode: 'synthetic-owner-recipient-http-v1',
            origin,
            recipient: {
              mode: 'synthetic-owner-recipient-original-v1',
              request,
              encryptionKeyHex,
              identity: { projectId },
              identityOptions: signer.identityOptions,
              provisioningDatabase: provision,
              companyDatabase: company,
            },
          }),
        make: (patch = {}) =>
          createCompanyOwnerRecipientEntry({
            mode: 'synthetic-owner-recipient-original-v1',
            request,
            encryptionKeyHex,
            identity: { projectId },
            identityOptions: signer.identityOptions,
            provisioningDatabase: provision,
            companyDatabase: company,
            ...patch,
          }),
        async close() {
          flow.close();
          const resolved = await realpath(parent);
          assert.equal(path.dirname(resolved), await realpath(tmpdir()));
          assert.ok(path.basename(resolved).startsWith('realtor-owner-recipient-test-'));
          await rm(resolved, { recursive: true, force: false });
        },
      };
    } catch (error) {
      flow?.close();
      const resolved = await realpath(parent);
      assert.equal(path.dirname(resolved), await realpath(tmpdir()));
      assert.ok(path.basename(resolved).startsWith('realtor-owner-recipient-test-'));
      await rm(resolved, { recursive: true, force: false });
      throw error;
    }
  };
  await t.test(
    'actual recipient entry verifies identity before read-only encrypted recovery and reconstructs the same claim after a lost committed reply',
    async () => {
      const f = await prepare(12),
        trace = [];
      let one, two;
      try {
        let lost = true;
        const provisioningDatabase = {
          transaction: (fn) =>
            provision.transaction((q) =>
              fn({
                query: (sql, values) => {
                  trace.push({ sql, values });
                  return q.query(sql, values);
                },
              }),
            ),
        };
        one = f.make({
          provisioningDatabase,
          companyDatabase: {
            transaction: async (context, fn) => {
              const value = await company.transaction(context, fn);
              if (lost) {
                lost = false;
                throw Error('Synthetic lost recipient claim reply');
              }
              return value;
            },
          },
        });
        await assert.rejects(
          one.claim(
            await f.signer.token('network-recipient-12', { email: 'other@example.invalid' }),
          ),
        );
        assert.equal(trace.length, 0);
        const token = await f.signer.token('network-recipient-12');
        await assert.rejects(one.claim(token));
        const committed = (
          await owner.query(
            'SELECT owner_claimed_by FROM app_private.company_onboarding WHERE operation_id=$1',
            [f.request.operationId],
          )
        ).rows[0].owner_claimed_by;
        one.close();
        two = f.make({ provisioningDatabase });
        const receipt = await two.claim(await f.signer.token('network-recipient-12'));
        assert.equal(receipt.ownerClaimedBy, committed);
        assert.equal(
          trace.filter((x) => x.sql.includes('reserve_company_owner_original')).length,
          0,
        );
        assert.ok(trace.some((x) => x.sql.includes('read_company_owner_original')));
        for (const hidden of [f.encryptionKeyHex, token]) {
          assert.equal(JSON.stringify(trace).includes(hidden), false);
          assert.equal(JSON.stringify(receipt).includes(hidden), false);
        }
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int n FROM app_private.company_owner_originals WHERE tenant_id=$1',
              [f.request.tenantId],
            )
          ).rows[0].n,
          1,
        );
      } finally {
        one?.close();
        two?.close();
        await f.close();
      }
    },
  );
  await t.test(
    'actual recipient closure rolls back a held API membership write and a fresh entry reuses its original enrolled actor',
    async () => {
      const f = await prepare(13);
      let release, seen, rejectSeen, one, two;
      const held = new Promise((resolve) => (release = resolve)),
        captured = new Promise((resolve, reject) => {
          seen = resolve;
          rejectSeen = reject;
        });
      try {
        one = f.make({
          companyDatabase: {
            transaction: (context, fn) =>
              company.transaction(context, (q) =>
                fn({
                  query: async (sql, values) => {
                    const value = await q.query(sql, values);
                    seen();
                    await held;
                    return value;
                  },
                }),
              ),
          },
        });
        const pending = one.claim(await f.signer.token('network-recipient-13'));
        pending.catch(rejectSeen);
        await captured;
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1',
              [f.request.tenantId],
            )
          ).rows[0].n,
          0,
        );
        one.close();
        release();
        await assert.rejects(pending);
        assert.equal(
          (
            await owner.query('SELECT enabled FROM app_private.tenants WHERE id=$1', [
              f.request.tenantId,
            ])
          ).rows[0].enabled,
          false,
        );
        const actor = (
          await owner.query(
            'SELECT actor_id FROM identity.firebase_actor_bindings WHERE project_id=$1 AND firebase_uid=$2',
            [projectId, 'network-recipient-13'],
          )
        ).rows[0].actor_id;
        two = f.make();
        assert.equal(
          (await two.claim(await f.signer.token('network-recipient-13'))).ownerClaimedBy,
          actor,
        );
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1',
              [f.request.tenantId],
            )
          ).rows[0].n,
          1,
        );
      } finally {
        release();
        one?.close();
        two?.close();
        await f.close();
      }
    },
  );
  await t.test(
    'actual loopback recipient HTTP joins verified identity, encrypted original and isolated PostgreSQL claim without exposing private receipt fields',
    async () => {
      const f = await prepare(14);
      let handler, origin;
      const server = createServer(async (incoming, outgoing) => {
        try {
          const headers = new Headers();
          for (let i = 0; i < incoming.rawHeaders.length; i += 2)
            headers.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1]);
          const chunks = [];
          for await (const chunk of incoming) chunks.push(chunk);
          const result = await handler.handle(
            new Request(origin + incoming.url, {
              method: incoming.method,
              headers,
              ...(incoming.method === 'POST' ? { body: Buffer.concat(chunks) } : {}),
            }),
          );
          outgoing.writeHead(result.status, Object.fromEntries(result.headers));
          outgoing.end(await result.text());
        } catch {
          outgoing.writeHead(500);
          outgoing.end();
        }
      });
      try {
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        origin = 'http://127.0.0.1:' + server.address().port;
        handler = f.makeHttp(origin);
        const token = await f.signer.token('network-http-recipient-14');
        const send = (body = '{}', requestOrigin = origin) =>
          fetch(handler.url, {
            method: 'POST',
            headers: {
              origin: requestOrigin,
              'content-type': 'application/json',
              authorization: 'Bearer ' + token,
            },
            body,
          });
        assert.equal((await send('{}', 'https://other.example.invalid')).status, 403);
        assert.equal((await send('{"actorId":"caller"}')).status, 403);
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int n FROM app_private.company_owner_firebase_originals WHERE operation_id=$1',
              [f.request.operationId],
            )
          ).rows[0].n,
          0,
        );
        const first = await send();
        assert.equal(first.status, 200);
        const receipt = await first.json();
        assert.deepEqual(receipt, {
          receipt: {
            policy: 'company-owner-http-receipt-v1',
            invitationId: f.request.operationId,
            tenantId: f.request.tenantId,
            ownerActivated: true,
          },
        });
        assert.equal(first.headers.get('cache-control'), 'private, no-store');
        for (const secret of [token, f.encryptionKeyHex, f.request.ownerEmail])
          assert.equal(JSON.stringify(receipt).includes(secret), false);
        handler.close();
        handler = f.makeHttp(origin);
        assert.deepEqual(await (await send()).json(), receipt);
        assert.equal(
          (
            await owner.query(
              'SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1',
              [f.request.tenantId],
            )
          ).rows[0].n,
          1,
        );
      } finally {
        handler?.close();
        server.closeAllConnections();
        if (server.listening) await new Promise((resolve) => server.close(resolve));
        await f.close();
      }
    },
  );
  await t.test(
    'actual activated PostgreSQL company receipt binds retained media bytes to the same owned namespace across runtime replacement',
    async () => {
      const f = await prepare(15),
        entry = f.make();
      let one, two;
      try {
        const receipt = await entry.claim(await f.signer.token('network-media-owner-15'));
        const options = {
          mode: 'synthetic-company-media-runtime-v1',
          request: f.request,
          receipt,
          rootDirectory: f.rootDirectory,
        };
        await assert.rejects(
          openCompanyMediaRuntime({ ...options, receipt: { ...receipt, ownerClaimedBy: null } }),
        );
        one = await openCompanyMediaRuntime(options);
        const reference = {
          jobId: id(621001),
          objectId: id(621002),
          generationId: id(621003),
          kind: 'quarantine',
        };
        const bytes = Buffer.from('Owned network synthetic media');
        const original = await one.store.install(reference, bytes);
        await one.store.close();
        two = await openCompanyMediaRuntime(options);
        assert.equal(two.store.storeId, original.storeId);
        assert.deepEqual((await two.store.read(reference)).data, bytes);
        assert.deepEqual(await two.store.install(reference, bytes), original);
        assert.equal(
          path.dirname(path.dirname(two.store.rootDirectory)),
          path.join(f.rootDirectory, f.request.tenantId),
        );
        assert.equal(
          (
            await owner.query(
              'SELECT storage_root_id FROM app_private.company_onboarding WHERE operation_id=$1',
              [f.request.operationId],
            )
          ).rows[0].storage_root_id,
          receipt.storageRootId,
        );
      } finally {
        entry.close();
        await one?.store.close();
        await two?.store.close();
        await f.close();
      }
    },
  );
  await t.test(
    'actual activated PostgreSQL company produces matching web/admin/private API and native gateway deployment bindings',
    async () => {
      const f = await prepare(16),
        entry = f.make();
      try {
        const receipt = await entry.claim(await f.signer.token('network-plan-owner-16'));
        const plan = createCompanyRuntimePlan({
          policy: 'synthetic-company-runtime-plan-v1',
          request: f.request,
          receipt,
          projectId,
          privacyNoticeVersion: 'synthetic-notice-v1',
          apiOrigin: 'https://private-api.example.invalid',
          adminOrigin: 'https://staff.example.invalid',
          features: { advisorProfiles: false, contactActions: true },
        });
        const api = JSON.parse(plan.serverEnvironment.api.HOSTED_API_CONFIG);
        const gateway = JSON.parse(plan.serverEnvironment.web.NATIVE_CUSTOMER_GATEWAY_CONFIG);
        const web = JSON.parse(plan.serverEnvironment.web.FIREBASE_BROWSER_CONFIG);
        const admin = JSON.parse(plan.serverEnvironment.admin.FIREBASE_BROWSER_CONFIG);
        for (const config of [api, gateway, web, admin]) {
          assert.equal(config.tenantId, f.request.tenantId);
          assert.equal(config.projectId, projectId);
        }
        assert.equal(api.applicationOrigin, gateway.apiOrigin);
        assert.equal(web.applicationOrigin, gateway.applicationOrigin);
        assert.equal(plan.mobilePublicBinding.gatewayOrigin, web.applicationOrigin);
        assert.equal(
          JSON.parse(plan.presentationEnvironment.TENANT_MANIFEST_JSON).brand.tenantId,
          api.tenantId,
        );
        const stored = (
          await owner.query(
            'SELECT request, storage_root_id FROM app_private.company_onboarding WHERE operation_id=$1',
            [f.request.operationId],
          )
        ).rows[0];
        assert.equal(plan.ownerNamespaceBinding.rootId, stored.storage_root_id);
        assert.deepEqual(plan.ownerNamespaceBinding.quotas, stored.request.quotas);
        for (const original of [
          f.encryptionKeyHex,
          receipt.challenge,
          f.request.ownerEmail,
          receipt.ownerClaimedBy,
        ])
          assert.equal(JSON.stringify(plan).includes(original), false);
      } finally {
        entry.close();
        await f.close();
      }
    },
  );

  await t.test(
    'actual maintained private-stdin commands register a Firebase owner and recover project-pinned runtime and media across fresh PostgreSQL processes',
    async () => {
      await owner.query(
        await readFile(
          new URL('../proposals/company-owner-runtime-binding.sql', import.meta.url),
          'utf8',
        ),
      );
      const f = await prepare(17, true),
        entry = f.make();
      const settings = {
        projectId,
        privacyNoticeVersion: 'synthetic-notice-v1',
        apiOrigin: 'https://private-api.example.invalid',
        adminOrigin: 'https://staff.example.invalid',
        features: { advisorProfiles: false, contactActions: true },
      };
      const success = async (action, runtime) => {
        const output = await f.cli(action, runtime);
        assert.equal(output.code, 0, output.stderr);
        assert.equal(output.stderr, '');
        for (const hidden of [f.encryptionKeyHex, provisionUrl, f.request.ownerEmail])
          assert.equal(output.stdout.includes(hidden), false);
        return JSON.parse(output.stdout).receipt;
      };
      const refused = async (action, runtime, patch) => {
        const output = await f.cli(action, runtime, patch);
        assert.equal(output.code, 1);
        assert.equal(output.stdout, '');
        assert.equal(
          output.stderr,
          'Synthetic company owner command failed. No secret output was produced.\n',
        );
      };
      try {
        await refused('runtime-plan', settings);
        await entry.claim(await f.signer.token('network-command-owner-17'));
        const plan = await success('runtime-plan', settings);
        assert.equal(JSON.parse(plan.serverEnvironment.api.HOSTED_API_CONFIG).projectId, projectId);
        assert.equal(
          plan.ownerNamespaceBinding.rootId,
          (
            await owner.query(
              'SELECT storage_root_id FROM app_private.company_onboarding WHERE operation_id=$1',
              [f.request.operationId],
            )
          ).rows[0].storage_root_id,
        );
        assert.deepEqual(await success('runtime-plan', settings), plan);
        const media = await success('prepare-media');
        assert.deepEqual(await success('prepare-media'), media);
        await refused('runtime-plan', { ...settings, projectId: 'other-synthetic-project' });
        await refused(
          'runtime-plan',
          { ...settings, projectId: 'other-synthetic-project' },
          { issuer: 'https://securetoken.google.com/other-synthetic-project' },
        );
        await assert.rejects(
          company.transaction(
            {
              tenantId: f.request.tenantId,
              actorId: null,
              correlationId: 'owner-runtime525-permission',
            },
            (q) =>
              q.query('SELECT app_provision.read_company_owner_runtime_binding($1)', [
                f.request.operationId,
              ]),
          ),
          (e) => e.code === '42501',
        );
        await owner.query(
          'UPDATE app_private.memberships SET active=false,revoked_at=now() WHERE tenant_id=$1',
          [f.request.tenantId],
        );
        await refused('runtime-plan', settings);
        await refused('prepare-media');
      } finally {
        entry.close();
        await f.close();
      }
    },
  );
  await t.test(
    'actual private-stdin owner backend starts with three isolated PostgreSQL logins and preserves opaque login state across a fresh process restart without owner activation',
    async () => {
      const f = await prepare(18),
        app = await reserveLoopbackPort(),
        listener = await reserveLoopbackPort();
      let one, two;
      const apiUrl = new URL(provisionUrl),
        identityUrl = new URL(provisionUrl);
      apiUrl.username = 'staging_ci_runtime';
      apiUrl.password = 'synthetic-ci-runtime-only';
      identityUrl.username = 'staging_ci_identity_auth';
      identityUrl.password = 'synthetic-ci-browser-only';
      const envelope = {
        policy: 'synthetic-owner-browser-backend-entry-v1',
        applicationOrigin: 'http://127.0.0.1:' + app.port,
        backendOrigin: 'http://127.0.0.1:' + listener.port,
        transportToken: randomBytes(32).toString('hex'),
        projectId,
        request: f.request,
        invitationDecision: null,
        encryptionKeyHex: f.encryptionKeyHex,
        browserEncryptionKeyHex: randomBytes(32).toString('hex'),
        provisioningDatabaseUrl: provisionUrl,
        apiDatabaseUrl: apiUrl.href,
        identityDatabaseUrl: identityUrl.href,
      };
      const headers = {
        origin: envelope.applicationOrigin,
        'x-owner-application-origin': envelope.applicationOrigin,
        'x-owner-preview-token': envelope.transportToken,
        'content-type': 'application/json',
      };
      try {
        await listener.release();
        one = await launchOwnerBrowserBackend(envelope);
        assert.equal(one.receipt.policy, 'synthetic-owner-browser-backend-ready-v1');
        assert.equal(one.receipt.tenantId, f.request.tenantId);
        assert.equal(
          (
            await fetch(envelope.backendOrigin + '/auth/login', {
              method: 'POST',
              headers: { ...headers, 'x-owner-preview-token': '0'.repeat(64) },
              body: '{}',
            })
          ).status,
          503,
        );
        const login = await fetch(envelope.backendOrigin + '/auth/login', {
          method: 'POST',
          headers,
          body: '{}',
        });
        assert.equal(login.status, 200);
        assert.equal((await login.json()).policy, 'firebase-browser-login-v1');
        assert.ok(login.headers.getSetCookie().some((x) => x.includes('HttpOnly')));
        const saved = (
          await owner.query(
            "SELECT key,sealed,state_hash,expires_at FROM identity.browser_state WHERE kind='login' ORDER BY key",
          )
        ).rows;
        assert.ok(saved.length > 0);
        await one.stop();
        two = await launchOwnerBrowserBackend(envelope);
        assert.deepEqual(two.receipt, one.receipt);
        assert.deepEqual(
          (
            await owner.query(
              "SELECT key,sealed,state_hash,expires_at FROM identity.browser_state WHERE kind='login' ORDER BY key",
            )
          ).rows,
          saved,
        );
        assert.equal(
          (await fetch(envelope.backendOrigin + '/auth/session', { headers })).status,
          200,
        );
        assert.equal(
          (
            await owner.query(
              'SELECT owner_claimed_by FROM app_private.company_onboarding WHERE operation_id=$1',
              [f.request.operationId],
            )
          ).rows[0].owner_claimed_by,
          null,
        );
        for (const child of [one, two]) {
          const output = child.output();
          assert.equal(output.stderr, '');
          for (const secret of [
            envelope.encryptionKeyHex,
            envelope.browserEncryptionKeyHex,
            envelope.transportToken,
            provisionUrl,
            apiUrl.href,
            identityUrl.href,
            f.request.ownerEmail,
          ])
            assert.equal(output.stdout.includes(secret), false);
        }
        const activeIdentity = await owner.query(
          "SELECT pid FROM pg_stat_activity WHERE usename='staging_ci_identity_auth' AND pid<>pg_backend_pid()",
        );
        assert.equal(activeIdentity.rows.length, 1);
        await owner.query('SELECT pg_terminate_backend($1)', [activeIdentity.rows[0].pid]);
        let timeout;
        try {
          assert.equal(
            await Promise.race([
              two.exited,
              new Promise((_resolve, reject) => {
                timeout = setTimeout(
                  () => reject(Error('Owned backend failure shutdown deadline')),
                  15000,
                );
              }),
            ]),
            1,
          );
        } finally {
          clearTimeout(timeout);
        }
        assert.equal(
          two.output().stderr,
          'Synthetic owner browser backend unavailable. No secret output was produced.\n',
        );
      } finally {
        await one?.stop();
        await two?.stop();
        await listener.release();
        await app.release();
        await f.close();
      }
    },
  );
}
