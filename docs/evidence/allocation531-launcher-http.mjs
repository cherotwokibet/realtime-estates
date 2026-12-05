import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { rm } from 'node:fs/promises';
import { initializeOwnedSettingsRecovery, startAllocationRecoveryPreview } from '../../scripts/settings-recovery-preview.mjs';
import { ownedLedgerRoot } from '../../apps/api/dev/recovery-ledger-preview.mjs';
import { command as creation, id } from '../../packages/api-client/tests/fixtures/reference-creation.mjs';
import { command as successor } from '../../packages/api-client/tests/fixtures/reference-successor.mjs';
const results = [];
for (const [allocation, factory] of [['creation', creation], ['successor', successor]]) {
  const bundle = await initializeOwnedSettingsRecovery();
  let preview;
  try {
    const server = createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const port = server.address().port; await new Promise(r => server.close(r));
    preview = await startAllocationRecoveryPreview({ ...bundle, policy: 'owned-allocation-rehearsal-v1', allocation, port, initialize: true, loseFirstReply: true });
    const initial = preview.current, kind = 'allocation-' + allocation;
    const scope = { instanceId: initial.instanceId, tenantId: id(1), actorId: id(10) };
    const { policy, selection, listingId, operationId, ...body } = factory();
    const command = { listingId, operationId, ...body };
    const call = (path, input, method = 'POST') => fetch(preview.current.origin + path, { method, headers: { origin: preview.current.origin, 'x-preview-instance': preview.current.instanceId, ...(input === undefined ? {} : { 'content-type': 'application/json' }) }, ...(input === undefined ? {} : { body: JSON.stringify(input) }), redirect: 'error', signal: AbortSignal.timeout(15000) });
    const path = `/api/staff/listings/${listingId}/${allocation === 'creation' ? 'creation' : 'revision'}-operations/${operationId}`;
    const sealed = await call(`/api/private-workspace/recovery/${kind}/seal`, { scope, command }); assert.equal(sealed.status, 200);
    const envelope = await sealed.json();
    const committed = await call(path, body); assert.equal(committed.status, 502); await committed.body.cancel();
    const before = await preview.inspect(); assert.equal(preview.writes(), 1);
    await preview.restart();
    assert.notEqual(preview.current.nextPid, initial.nextPid); assert.notEqual(preview.current.signingFingerprint, initial.signingFingerprint); assert.equal(preview.current.instanceId, initial.instanceId);
    const opened = await call(`/api/private-workspace/recovery/${kind}/open`, { scope, envelope }); assert.equal(opened.status, 200);
    assert.deepEqual(await opened.json(), command); assert.equal(preview.writes(), 0);
    const recovered = await call(path, undefined, 'GET'); assert.equal(recovered.status, 200); const receipt = await recovered.json();
    const replayed = await call(path, body); assert.equal(replayed.status, 200); assert.deepEqual(await replayed.json(), receipt);
    assert.deepEqual(await preview.inspect(), before); assert.equal(preview.writes(), 1);
    await preview.restart({ membershipRole: 'agent' });
    const denied = await call(`/api/private-workspace/recovery/${kind}/open`, { scope, envelope }); assert.equal(denied.status, 403); await denied.body.cancel();
    assert.equal(preview.writes(), 0); assert.deepEqual(await preview.inspect(), before);
    results.push({ allocation, compiledNextHttpPassed: true, freshNextAndApiAuthority: true, openOnlyWrites: 0, immutableLedgerUnchanged: true, roleLossDenied: true, protection: 'windows-current-user-dpapi-v1' });
  } finally {
    await preview?.close(); await ownedLedgerRoot(bundle.root); await rm(bundle.root, { recursive: true, force: false });
  }
}
console.log(JSON.stringify({ checkpoint: 531, authority: 'real signed loopback API and persistent disposable PGlite; no HTTP interception', results, browserUiVerified: false, legacyMigrationVerified: false }, null, 2));
