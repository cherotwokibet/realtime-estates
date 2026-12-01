import test from 'node:test';
import assert from 'node:assert/strict';
import { readSupportRecoveryScope } from '../dist/tests/lib/support-authority-server.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
test('support authority diagnostics are development opt-in and omit payload, credentials and identifiers', async () => {
  const warnings = [],
    prior = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  const env = {
    NODE_ENV: 'development',
    SUPPORT_PREVIEW_MODE: 'synthetic',
    SUPPORT_PREVIEW_INSTANCE: id(99),
    SUPPORT_COMPANY_ORIGIN: 'http://127.0.0.1:3005',
    SUPPORT_COMPANY_TOKEN: 'PRIVATE_TOKEN.header.signature',
    SUPPORT_RECOVERY_DIAGNOSTICS: '1',
  };
  const transport = async () => {
    const now = Date.now();
    return Response.json({
      policy: 'synthetic-company-support-session-v1',
      tenantId: id(1),
      actorId: id(10),
      checkedAt: now + 2000,
      expiresAt: now + 15000,
      privateCanary: 'PRIVATE_PAYLOAD',
    });
  };
  try {
    await assert.rejects(readSupportRecoveryScope(env, transport));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /"phase":"clock"/);
    assert.match(warnings[0], /"reason":"clock-lead"/);
    assert.doesNotMatch(warnings[0], /PRIVATE_|00000000|tenantId|actorId|expiresAt|checkedAt/);
    warnings.length = 0;
    await assert.rejects(
      readSupportRecoveryScope({ ...env, SUPPORT_RECOVERY_DIAGNOSTICS: '0' }, transport),
    );
    await assert.rejects(readSupportRecoveryScope({ ...env, NODE_ENV: 'production' }, transport));
    assert.deepEqual(warnings, []);
  } finally {
    console.warn = prior;
  }
});
