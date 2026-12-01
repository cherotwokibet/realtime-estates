/** Read-only bounded synthetic Next/API authority probe. No browser/provider/device acceptance. */
import {
  initializeOwnedSettingsRecovery,
  startSupportRecoveryPreview,
} from './settings-recovery-preview.mjs';
import { ledgerTestProtection } from '../apps/admin/tests/helpers/recovery-ledger-protection.mjs';
import { ownedLedgerRoot } from '../apps/api/dev/recovery-ledger-preview.mjs';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import assert from 'node:assert/strict';
assert.equal(process.argv.length, 2, 'No external target or account inputs accepted.');
let bundle, preview;
try {
  const custodyOptions = ledgerTestProtection(
    process.platform === 'win32' ? undefined : randomBytes(32).toString('hex'),
  );
  bundle = await initializeOwnedSettingsRecovery(custodyOptions);
  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise((r) => listener.close(r));
  preview = await startSupportRecoveryPreview({
    ...bundle,
    custodyOptions,
    policy: 'owned-support-rehearsal-v1',
    port,
    initialize: true,
  });
  const origin = preview.current.origin,
    headers = { 'x-preview-instance': preview.current.instanceId };
  const lease = await fetch(origin + '/api/support-preview/company/lease', {
    headers,
    cache: 'no-store',
  });
  assert.equal(lease.status, 200, 'Initial current signed authority required.');
  const { scope } = await lease.json(),
    statuses = [];
  const targetChecks = 120,
    started = performance.now();
  for (let n = 0; n < targetChecks && performance.now() - started < 30000; n++) {
    const response = await fetch(origin + '/api/private-workspace/recovery/support-consent/check', {
      method: 'POST',
      headers: { ...headers, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ scope }),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    statuses.push(response.status);
    await response.body?.cancel();
    if (response.status !== 200) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  await new Promise((r) => setTimeout(r, 20));
  const diagnostics = preview.diagnostics();
  const ledger = await preview.inspect();
  assert.equal(ledger.count, 0);
  assert.equal(preview.writes(), 0);
  console.log(
    JSON.stringify({
      policy: 'owned-support-authority-probe-v1',
      statuses,
      targetChecks,
      maximumProbeDurationMs: 30000,
      diagnostics,
      allChecksPassed: statuses.length === targetChecks && statuses.every((n) => n === 200),
      grantRows: ledger.count,
      approvalRequests: preview.writes(),
      browserVerified: false,
      managedProviderVerified: false,
      clockSubstitutionUsed: false,
      networkInterceptionUsed: false,
    }),
  );
  if (statuses.length !== targetChecks || statuses.some((n) => n !== 200)) process.exitCode = 1;
} catch (error) {
  await new Promise((r) => setTimeout(r, 20));
  console.log(
    JSON.stringify({
      policy: 'owned-support-authority-probe-failure-v1',
      diagnostics: preview?.diagnostics() ?? [],
      browserVerified: false,
      managedProviderVerified: false,
    }),
  );
  throw error;
} finally {
  await preview?.close();
  if (bundle) {
    await ownedLedgerRoot(bundle.root);
    await rm(bundle.root, { recursive: true, force: false });
  }
}
