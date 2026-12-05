import test from 'node:test';
import assert from 'node:assert/strict';
import { createCompanyRuntimePlan } from '../dist/company-runtime-plan.js';
import { createFirebaseCompanyOwnerClaim } from '../dist/company-owner-firebase-bootstrap.js';
import { validateHostedApiConfig, readHostedApiEnvironment } from '../dist/hosted-api.js';
import { readFirebaseBrowserEnvironment } from '../dist/browser-identity-runtime.js';
import { validateNativeCustomerGatewayConfig } from '../dist/native-customer-gateway.js';
import { validateDeploymentBrandCore } from '@realtor/domain';
import {
  firebaseOwnerFixture,
  ownedFirebaseSigner,
  projectId,
} from './company-owner-firebase-fixture.mjs';
import { id } from './company-onboarding-fixture.mjs';

async function fixture() {
  const f = await firebaseOwnerFixture({ companyNumber: 96 });
  try {
    const signer = ownedFirebaseSigner(f.request.ownerEmail);
    const receipt = await createFirebaseCompanyOwnerClaim({
      mode: 'synthetic-firebase-company-owner-v1',
      tenantId: f.request.tenantId,
      identity: { projectId },
      identityOptions: signer.identityOptions,
      provisioningDatabase: f.provisioningDatabase,
      companyDatabase: f.companyDatabase,
    })(f.request, f.request.operationId, f.secret, await signer.token('plan-owner'));
    return {
      f,
      input: {
        policy: 'synthetic-company-runtime-plan-v1',
        request: f.request,
        receipt,
        projectId,
        privacyNoticeVersion: 'synthetic-notice-v1',
        apiOrigin: 'https://private-api.example.invalid',
        adminOrigin: 'https://staff.example.invalid',
        features: { advisorProfiles: false, contactActions: true },
      },
    };
  } catch (error) {
    await f.close();
    throw error;
  }
}

test('activated company generates one shared public brand and separately scoped server/native gateway configuration without originals', async () => {
  const { f, input } = await fixture();
  try {
    const before = { ...process.env },
      plan = createCompanyRuntimePlan(input);
    assert.deepEqual({ ...process.env }, before);
    const presentation = plan.presentationEnvironment;
    assert.deepEqual(Object.keys(presentation).sort(), ['TENANT_MANIFEST_JSON', 'TENANT_SLUG']);
    assert.equal(
      validateDeploymentBrandCore(
        JSON.parse(presentation.TENANT_MANIFEST_JSON),
        presentation.TENANT_SLUG,
      ).brand.tenantId,
      f.request.tenantId,
    );
    const api = validateHostedApiConfig(JSON.parse(plan.serverEnvironment.api.HOSTED_API_CONFIG));
    assert.equal(api.applicationOrigin, input.apiOrigin);
    assert.equal(api.tenantId, f.request.tenantId);
    const web = JSON.parse(plan.serverEnvironment.web.FIREBASE_BROWSER_CONFIG),
      admin = JSON.parse(plan.serverEnvironment.admin.FIREBASE_BROWSER_CONFIG);
    const apiEnv = readHostedApiEnvironment({
      ...plan.serverEnvironment.api,
      NODE_ENV: 'production',
      APP_ENV: 'staging',
      HOSTED_API_DATABASE_URL:
        'postgresql://api_runtime:synthetic-only@db.example.invalid/realtor?sslmode=verify-full',
    });
    assert.deepEqual(apiEnv.config, api);
    for (const profile of ['web', 'admin']) {
      const parsed = readFirebaseBrowserEnvironment({
        ...plan.serverEnvironment[profile],
        APP_ENV: 'staging',
        BROWSER_IDENTITY_DATABASE_URL:
          'postgresql://identity_runtime:synthetic-only@db.example.invalid/realtor?sslmode=verify-full',
        BROWSER_IDENTITY_STORAGE_KEY: '01'.repeat(32),
      });
      assert.equal(parsed.config.tenantId, f.request.tenantId);
      assert.equal(
        parsed.config.applicationOrigin,
        profile === 'web' ? web.applicationOrigin : admin.applicationOrigin,
      );
    }
    assert.equal(web.applicationOrigin, 'https://' + f.request.hostname);
    assert.equal(admin.applicationOrigin, input.adminOrigin);
    assert.equal(web.tenantId, api.tenantId);
    assert.equal(admin.tenantId, api.tenantId);
    assert.equal(web.projectId, api.projectId);
    assert.equal(admin.projectId, api.projectId);
    const native = validateNativeCustomerGatewayConfig(
      JSON.parse(plan.serverEnvironment.web.NATIVE_CUSTOMER_GATEWAY_CONFIG),
    );
    assert.equal(native.applicationOrigin, web.applicationOrigin);
    assert.equal(native.apiOrigin, api.applicationOrigin);
    assert.equal(plan.mobilePublicBinding.gatewayOrigin, web.applicationOrigin);
    assert.equal(JSON.stringify(presentation).includes(input.apiOrigin), false);
    assert.equal(JSON.stringify(plan.mobilePublicBinding).includes(input.apiOrigin), false);
    for (const privateValue of [
      f.secret,
      input.receipt.challenge,
      f.request.ownerEmail,
      input.receipt.ownerClaimedBy,
    ])
      assert.equal(JSON.stringify(plan).includes(privateValue), false);
    assert.deepEqual(plan.ownerNamespaceBinding, {
      rootId: input.receipt.storageRootId,
      tenantId: f.request.tenantId,
      operationId: f.request.operationId,
      quotas: f.request.quotas,
    });
    input.features.contactActions = false;
    assert.equal(
      JSON.parse(plan.presentationEnvironment.TENANT_MANIFEST_JSON).features.contactActions,
      true,
    );
    assert.ok(Object.isFrozen(plan.serverEnvironment.web));
  } finally {
    await f.close();
  }
});

test('runtime planning refuses incomplete or changed company originals, ambiguous origins and authority/credential fields', async () => {
  const { f, input } = await fixture();
  try {
    for (const patch of [
      { policy: undefined },
      { databasePassword: 'synthetic-credential-extra' },
      { projectId: 'WRONG-project' },
      { features: { advisorProfiles: false, contactActions: true, role: 'owner' } },
      { receipt: { ...input.receipt, ownerClaimedBy: null } },
      { receipt: { ...input.receipt, storageReadyAt: null, storageRootId: null } },
      { receipt: { ...input.receipt, hostnameVerifiedAt: null } },
      { receipt: { ...input.receipt, tenantId: id(888888) } },
      { apiOrigin: 'https://private-api.example.invalid?authority=other' },
      { apiOrigin: 'https://actual.example.com' },
      { adminOrigin: input.apiOrigin },
      { apiOrigin: 'https://' + f.request.hostname },
    ])
      assert.throws(() => createCompanyRuntimePlan({ ...input, ...patch }));
    const previous = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      assert.throws(() => createCompanyRuntimePlan(input));
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  } finally {
    await f.close();
  }
});
