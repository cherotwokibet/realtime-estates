/** Owned test IPC only. Signing keys and bearer remain in memory, never stdout. */
import { startRecoveryLedgerFixture } from './recovery-ledger-preview.mjs';
let fixture,
  queue = Promise.resolve();
process.on('message', (message) => {
  queue = queue.then(async () => {
    const { id, action } = message;
    try {
      let value;
      if (action === 'start' && !fixture) {
        fixture = await startRecoveryLedgerFixture({ ...message.options, reference: 'creation' });
        value = {
          origin: fixture.origin,
          bearerToken: fixture.bearerToken,
          fingerprint: fixture.signingFingerprint,
          pid: process.pid,
        };
      } else if (action === 'inspect' && fixture)
        value = { ...(await fixture.inspect()), writes: fixture.writeRequests() };
      else if (action === 'close') {
        await fixture?.close();
        fixture = null;
        value = { closed: true };
      } else throw Error('Unsupported owned creation command.');
      process.send({ id, ok: true, value });
    } catch {
      process.send({ id, ok: false, error: 'OWNED_CREATION_WORKER_UNAVAILABLE' });
    }
  });
});
process.once('disconnect', () => {
  void queue.finally(() => fixture?.close());
});
