import test from 'node:test';
import assert from 'node:assert/strict';
import { startRecoveryLedgerFixture } from './recovery-ledger-preview.mjs';
import { startSettingsRecoveryPreview } from '../../../scripts/settings-recovery-preview.mjs';

test('operator expiry controls refuse non-support modes and invalid lifetimes before opening any ledger', async () => {
  for (const input of [
    { operatorCredentialLifetimeSeconds: 30 },
    ...[0, 14, 121, 30.5, '30', NaN, Infinity].map((operatorCredentialLifetimeSeconds) => ({
      supportConsent: true,
      operatorCredentialLifetimeSeconds,
    })),
  ])
    await assert.rejects(startRecoveryLedgerFixture(input), /Unsupported owned operator control/);
  await assert.rejects(
    startSettingsRecoveryPreview({
      policy: 'owned-settings-rehearsal-v1',
      port: 3006,
      operatorCredentialLifetimeSeconds: 30,
    }),
    /Owned settings recovery preview unavailable/,
  );
});
