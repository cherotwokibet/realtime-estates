import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { validateCompanyOwnerIssuer } from '../dist/company-owner-issuer.js';
import {
  runCompanyOwnerCommand,
  validateCompanyOwnerCommand,
} from '../dist/company-owner-automation.js';
import { openCompanyNamespaceRoot } from '../dist/company-namespace.js';
import { createFirebaseCompanyOwnerClaim } from '../dist/company-owner-firebase-bootstrap.js';
import {
  firebaseOwnerFixture,
  ownedFirebaseSigner,
  projectId,
  issuer,
} from './company-owner-firebase-fixture.mjs';

test('owner issuer validation accepts only canonical fixed Firebase project or legacy owned issuers', () => {
  assert.deepEqual(validateCompanyOwnerIssuer(issuer), { issuer, firebaseProjectId: projectId });
  assert.equal(validateCompanyOwnerIssuer('https://owned.example.invalid').firebaseProjectId, null);
  for (const bad of [
    'https://securetoken.google.com/WRONG',
    issuer + '/',
    issuer + '?other=project',
    'https://securetoken.google.com.evil.invalid/realtor-synthetic-owner?x=1',
    'https://google.com/realtor-synthetic-owner',
    'http://securetoken.google.com/' + projectId,
    'https://user:password@securetoken.google.com/' + projectId,
  ])
    assert.throws(() => validateCompanyOwnerIssuer(bad));
});

test('maintained owner commands use active SQL Firebase binding for runtime settings and recover the same prepared media store', async () => {
  const journalKey = randomBytes(32).toString('hex'),
    f = await firebaseOwnerFixture({ journalKey, companyNumber: 25 });
  try {
    await f.db.exec(
      await readFile(
        new URL('../../../database/proposals/company-owner-runtime-binding.sql', import.meta.url),
        'utf8',
      ),
    );
    const current = await f.flow.read(f.request),
      namespace = await openCompanyNamespaceRoot(f.namespaceRootDirectory, current.storageRootId);
    const options = {
      mode: 'synthetic-durable-company-onboarding-v1',
      database: f.provisioningDatabase,
      encryptionKeyHex: journalKey,
      issuer,
      namespace,
      namespaceDirectory: f.namespaceRootDirectory,
    };
    const runtime = {
      projectId,
      privacyNoticeVersion: 'synthetic-notice-v1',
      apiOrigin: 'https://private-api.example.invalid',
      adminOrigin: 'https://admin.example.invalid',
      features: { advisorProfiles: false, contactActions: true },
    };
    const command = (action) => ({
      policy: 'synthetic-company-owner-command-v1',
      action,
      request: f.request,
      decision: null,
      ...(action === 'runtime-plan' ? { runtime } : {}),
    });
    assert.deepEqual(
      validateCompanyOwnerCommand(validateCompanyOwnerCommand(command('runtime-plan'))),
      validateCompanyOwnerCommand(command('runtime-plan')),
    );
    await assert.rejects(runCompanyOwnerCommand(command('runtime-plan'), options));
    assert.equal(
      (await readdir(path.join(f.namespaceRootDirectory, f.request.tenantId))).length,
      1,
    );
    const signer = ownedFirebaseSigner(f.request.ownerEmail);
    await createFirebaseCompanyOwnerClaim({
      mode: 'synthetic-firebase-company-owner-v1',
      tenantId: f.request.tenantId,
      identity: { projectId },
      identityOptions: signer.identityOptions,
      provisioningDatabase: f.provisioningDatabase,
      companyDatabase: f.companyDatabase,
    })(f.request, f.request.operationId, f.secret, await signer.token('command-owner-25'));
    const plan = await runCompanyOwnerCommand(command('runtime-plan'), options);
    assert.equal(JSON.parse(plan.serverEnvironment.api.HOSTED_API_CONFIG).projectId, projectId);
    assert.equal(plan.ownerNamespaceBinding.rootId, current.storageRootId);
    for (const secret of [journalKey, f.secret, f.request.ownerEmail, current.challenge])
      assert.equal(JSON.stringify(plan).includes(secret), false);
    const first = await runCompanyOwnerCommand(command('prepare-media'), options);
    assert.equal(first.policy, 'company-owner-media-receipt-v1');
    assert.deepEqual(await runCompanyOwnerCommand(command('prepare-media'), options), first);
    const media = path.join(f.namespaceRootDirectory, f.request.tenantId, 'media');
    assert.equal(
      (await readdir(media)).filter((x) => x.startsWith('realtor-durable-synthetic-')).length,
      1,
    );
    await assert.rejects(
      runCompanyOwnerCommand(command('prepare-media'), {
        ...options,
        namespaceDirectory: f.parent,
      }),
    );
    await assert.rejects(
      runCompanyOwnerCommand(
        {
          ...command('runtime-plan'),
          runtime: { ...runtime, projectId: 'other-synthetic-project' },
        },
        options,
      ),
    );
    await assert.rejects(
      runCompanyOwnerCommand(
        {
          ...command('runtime-plan'),
          runtime: { ...runtime, projectId: 'other-synthetic-project' },
        },
        { ...options, issuer: 'https://securetoken.google.com/other-synthetic-project' },
      ),
    );
    await assert.rejects(
      f.asActor(f.request.tenantId, null, (q) =>
        q.query('SELECT app_provision.read_company_owner_runtime_binding($1)', [
          f.request.operationId,
        ]),
      ),
    );
    await f.db.query(
      'UPDATE app_private.memberships SET active=false, revoked_at=now() WHERE tenant_id=$1',
      [f.request.tenantId],
    );
    await assert.rejects(runCompanyOwnerCommand(command('runtime-plan'), options));
    await assert.rejects(runCompanyOwnerCommand(command('prepare-media'), options));
    assert.equal(
      (await readdir(media)).filter((x) => x.startsWith('realtor-durable-synthetic-')).length,
      1,
    );
  } finally {
    await f.close();
  }
});
