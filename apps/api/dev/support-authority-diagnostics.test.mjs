import test from 'node:test';
import assert from 'node:assert/strict';
import { supportAuthorityDiagnostic } from '../../../scripts/support-authority-diagnostics.mjs';
test('owned authority diagnostics retain relative timing and fixed codes without arbitrary payload fields', () => {
  const v = { phase: 'clock', reason: 'settle-budget', leadMs: 2, elapsedMs: 31, status: 200 };
  assert.deepEqual(
    supportAuthorityDiagnostic('Owned support authority refusal: ' + JSON.stringify(v)),
    v,
  );
  for (const bad of [
    { ...v, token: 'PRIVATE_TOKEN' },
    { ...v, phase: 'PRIVATE_PHASE' },
    { ...v, reason: 'PRIVATE_REASON' },
    { ...v, status: '200' },
    { ...v, leadMs: 'PRIVATE' },
  ])
    assert.equal(
      supportAuthorityDiagnostic('Owned support authority refusal: ' + JSON.stringify(bad)),
      null,
    );
  assert.equal(supportAuthorityDiagnostic('PRIVATE_ORDINARY_LOG'), null);
  assert.equal(
    supportAuthorityDiagnostic('Owned support authority refusal: ' + 'x'.repeat(2050)),
    null,
  );
});
