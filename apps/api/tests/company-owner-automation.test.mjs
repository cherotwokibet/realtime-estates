import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, realpath, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { onboardingFixture, onboarding, id } from './company-onboarding-fixture.mjs';
import { createCompanyNamespaceRoot } from '../dist/company-namespace.js';
import {
  runCompanyOwnerCommand,
  validateCompanyOwnerCommand,
} from '../dist/company-owner-automation.js';
import { invokeCompanyOwnerEntry } from './company-owner-command-process.mjs';

test('one-command owner automation persists originals across invocations, prepares its pinned empty namespace and explicitly revokes with no authority activation', async () => {
  const f = await onboardingFixture(),
    parent = await realpath(await mkdtemp(path.join(tmpdir(), 'realtor-owner-command-test-')));
  try {
    for (const name of ['company-owner-invitations.sql', 'company-owner-originals.sql'])
      await f.db.exec(
        await readFile(new URL('../../../database/proposals/' + name, import.meta.url), 'utf8'),
      );
    const owned = await createCompanyNamespaceRoot(parent),
      request = onboarding(8);
    const options = {
      mode: 'synthetic-durable-company-onboarding-v1',
      database: { transaction: (fn) => f.asProvision(fn) },
      encryptionKeyHex: randomBytes(32).toString('hex'),
      issuer: 'https://synthetic-owner.example.invalid',
      namespace: owned.namespace,
    };
    const command = (action, decision = null) => ({
      policy: 'synthetic-company-owner-command-v1',
      action,
      request,
      decision,
    });
    const initial = await runCompanyOwnerCommand(command('register'), options);
    assert.deepEqual(await runCompanyOwnerCommand(command('register'), options), initial);
    assert.equal(
      (await runCompanyOwnerCommand(command('prepare-namespace'), options)).storageRootId,
      owned.rootId,
    );
    await runCompanyOwnerCommand(command('verify-hostname'), {
      ...options,
      lookupTxt: async () => [
        `realtor-platform-verification=${request.tenantId}:${request.operationId}:${initial.challenge}`,
      ],
    });
    const decision = {
      policy: 'company-owner-invitation-change-v1',
      operationId: request.operationId,
      decisionId: id(515208),
      expectedHeadId: request.operationId,
      kind: 'reissue',
    };
    const changed = await runCompanyOwnerCommand(command('change-invitation', decision), options);
    assert.deepEqual(
      await runCompanyOwnerCommand(command('change-invitation', decision), options),
      changed,
    );
    await runCompanyOwnerCommand(
      command('change-invitation', {
        ...decision,
        decisionId: id(515308),
        expectedHeadId: decision.decisionId,
        kind: 'revoke',
      }),
      options,
    );
    assert.equal(
      (await runCompanyOwnerCommand(command('read-invitation'), options)).invitationId,
      null,
    );
    assert.equal(
      (await runCompanyOwnerCommand(command('read'), options)).invitationExpiresAt,
      initial.invitationExpiresAt,
    );
    assert.equal(
      (await f.db.query('SELECT enabled FROM app_private.tenants WHERE id=$1', [request.tenantId]))
        .rows[0].enabled,
      false,
    );
    assert.equal(
      (
        await f.db.query('SELECT count(*)::int n FROM app_private.memberships WHERE tenant_id=$1', [
          request.tenantId,
        ])
      ).rows[0].n,
      0,
    );
  } finally {
    await f.db.close();
    const resolved = await realpath(parent);
    assert.equal(path.dirname(resolved), await realpath(tmpdir()));
    assert.ok(path.basename(resolved).startsWith('realtor-owner-command-test-'));
    await rm(resolved, { recursive: true, force: false });
  }
});

test('owner commands refuse real recipients, crossed decisions, implicit actions and credential extras before resource use', async () => {
  const request = onboarding(8),
    valid = {
      policy: 'synthetic-company-owner-command-v1',
      action: 'register',
      request,
      decision: null,
    };
  let called = 0;
  const options = {
    database: {
      transaction: () => {
        called++;
        throw Error('Should not open');
      },
    },
  };
  for (const value of [
    { ...valid, action: 'activate' },
    { ...valid, secret: 'untrusted' },
    { ...valid, request: { ...request, hostname: 'real.example.com' } },
    { ...valid, request: { ...request, ownerEmail: 'owner@example.com' } },
    { ...valid, decision: {} },
    {
      ...valid,
      action: 'change-invitation',
      decision: {
        policy: 'company-owner-invitation-change-v1',
        operationId: id(512009),
        decisionId: id(515208),
        expectedHeadId: id(512009),
        kind: 'reissue',
      },
    },
  ])
    await assert.rejects(runCompanyOwnerCommand(value, options));
  assert.equal(called, 0);
  assert.equal(validateCompanyOwnerCommand(valid).request.tenantId, request.tenantId);
});

test('actual owner CLI refuses malformed, duplicate, oversized, production and argument input without echoing a secret or opening resources', async () => {
  const secret = 'sentinel-private-database-key-do-not-echo';
  const inputs = [
    { value: { policy: secret } },
    { value: '{"policy":"' + secret + '","policy":"duplicate"}' },
    { value: 'x'.repeat(131073) + secret },
    { value: { policy: secret }, nodeEnv: 'production' },
    { value: { policy: secret }, args: ['--not-stdin'] },
  ];
  for (const value of inputs) {
    const result = await invokeCompanyOwnerEntry(value.value, value);
    assert.equal(result.code, 1);
    assert.equal(result.stdout, '');
    assert.equal(
      result.stderr,
      'Synthetic company owner command failed. No secret output was produced.\n',
    );
    assert.equal(result.stderr.includes(secret), false);
  }
});
