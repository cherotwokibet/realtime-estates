/** Test-only owned IPC worker. No tokens, signing keys or custody keys leave this process. */
import { startRecoveryLedgerFixture } from './recovery-ledger-preview.mjs';
import { syntheticRecoveryLaunchEnvironment } from '../../../scripts/synthetic-recovery-launch.mjs';
import { ledgerTestProtection } from '../../admin/tests/helpers/recovery-ledger-protection.mjs';
import { createPrivateRecoveryCipher } from '../../admin/lib/private-recovery-cipher.ts';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
let fixture,
  custody,
  queue = Promise.resolve();
process.on('message', (message) => {
  queue = queue.then(async () => {
    try {
      let value;
      if (message.action === 'start' && !fixture) {
        const o = message.options;
        custody = await syntheticRecoveryLaunchEnvironment(
          {
            NODE_ENV: 'development',
            PRIVATE_RECOVERY_CUSTODY_MODE: 'synthetic-windows-owner-v1',
            PRIVATE_RECOVERY_CUSTODY_FILE: o.file,
            PRIVATE_RECOVERY_CUSTODY_ID: o.custodyId,
          },
          'realtime-estates',
          ledgerTestProtection(o.testWrappingKey),
        );
        fixture = await startRecoveryLedgerFixture({
          root: o.root,
          initialize: o.initialize,
          supportConsent: true,
          corruptFirstReply: o.initialize === true,
          membershipRole: o.membershipRole,
        });
        value = {
          pid: process.pid,
          instanceId: custody.instances.staff,
          fingerprint: fixture.signingFingerprint,
        };
      } else if (message.action === 'inspect' && fixture)
        value = { ...(await fixture.inspect()), writes: fixture.writeRequests() };
      else if (message.action === 'invoke' && fixture) {
        const paths = {
          approve: '/v1/company/support/' + id(100),
          read: '/v1/company/support/' + id(100),
          revoke: '/v1/company/support/' + id(100) + '/revoke',
          session: '/v1/company/support-session',
          summary: '/v1/platform/support/' + id(100),
        };
        const path = paths[message.operation];
        if (!path) throw Error();
        const post = ['approve', 'revoke'].includes(message.operation),
          body =
            message.operation === 'revoke'
              ? {}
              : {
                  operatorId: id(80),
                  durationSeconds: 900,
                  reason: 'PRIVATE_OWNED_SUPPORT_RESTART_CANARY',
                };
        const r = await fetch(fixture.origin + path, {
          method: post ? 'POST' : 'GET',
          headers: {
            authorization:
              'Bearer ' +
              (message.operation === 'summary' ? fixture.operatorBearerToken : fixture.bearerToken),
            ...(post ? { 'content-type': 'application/json' } : {}),
          },
          ...(post ? { body: JSON.stringify(body) } : {}),
          redirect: 'error',
        });
        value = { status: r.status, body: await r.json() };
      } else if (['seal', 'open'].includes(message.action) && fixture) {
        const scope = { instanceId: custody.instances.staff, tenantId: id(1), actorId: id(10) },
          cipher = createPrivateRecoveryCipher(custody.environment.PRIVATE_RECOVERY_STORAGE_KEY);
        const r = await fetch(fixture.origin + '/v1/company/support-session', {
          headers: { authorization: 'Bearer ' + fixture.bearerToken },
        });
        if (r.status !== 200) {
          await r.body?.cancel();
          throw Error();
        }
        await r.body?.cancel();
        value =
          message.action === 'seal'
            ? cipher.seal(scope, 'support-consent', {
                operationId: id(100),
                operatorId: id(80),
                durationSeconds: 900,
                reason: 'PRIVATE_OWNED_SUPPORT_RESTART_CANARY',
              })
            : cipher.open(scope, 'support-consent', message.envelope);
      } else if (message.action === 'close') {
        await fixture?.close();
        fixture = null;
        custody = null;
        value = { closed: true };
      } else throw Error();
      process.send({ id: message.id, ok: true, value });
    } catch {
      process.send({ id: message.id, ok: false, error: 'OWNED_SUPPORT_WORKER_UNAVAILABLE' });
    }
  });
});
process.once('disconnect', () => {
  void queue.finally(() => fixture?.close());
});
