import test from 'node:test';
import assert from 'node:assert/strict';
import { deploymentManifest } from '../../../packages/domain/tests/deployment-brand-fixture.mjs';
import {
  adminDeploymentCompany,
  getAdminBrand,
  assertHostedCompanyBinding,
} from '../dist/tests/lib/deployment-company.js';
const configured = () => {
  const m = deploymentManifest();
  return { TENANT_SLUG: m.slug, TENANT_MANIFEST_JSON: JSON.stringify(m) };
};
test('a third admin company uses validated deployment brand and theme while hosted identity must match its exact UUID', () => {
  const env = configured(),
    company = adminDeploymentCompany(env),
    request = deploymentManifest();
  assert.equal(company.demoSlug, null);
  assert.equal(company.tenantId, request.brand.tenantId);
  assert.equal(getAdminBrand(env).name, 'Third Synthetic Company');
  assert.equal(company.brand.initials, 'TS');
  assert.equal(company.brand.primary, '#16425b');
  assert.equal(company.themeCss['--color-primary'], '#16425b');
  assert.ok(Object.isFrozen(company));
  assert.ok(Object.isFrozen(company.brand));
  assert.equal(
    assertHostedCompanyBinding(env, request.brand.tenantId).tenantId,
    request.brand.tenantId,
  );
  assert.throws(() => assertHostedCompanyBinding(env, '00000000-0000-4000-8000-000000051602'));
});
test('admin preserves explicit synthetic demo presentation and cannot silently substitute a demo for a new company', () => {
  assert.equal(adminDeploymentCompany({}).demoSlug, 'realtime-estates');
  assert.equal(adminDeploymentCompany({ TENANT_SLUG: 'sample-homes' }).brand.initials, 'SH');
  assert.throws(() => adminDeploymentCompany({ TENANT_SLUG: 'third-synthetic-company' }));
  assert.throws(() =>
    adminDeploymentCompany({
      TENANT_SLUG: 'sample-homes',
      TENANT_MANIFEST_JSON: configured().TENANT_MANIFEST_JSON,
    }),
  );
});
test('admin deployment refuses invalid or oversized JSON, duplicate keys, non-UUID company binding and extra credentials', () => {
  const env = configured(),
    manifest = deploymentManifest();
  for (const source of [
    'not-json',
    'x'.repeat(65537),
    env.TENANT_MANIFEST_JSON.replace('"policy":', '"policy":"duplicate","policy":'),
    JSON.stringify({ ...manifest, brand: { ...manifest.brand, tenantId: 'arbitrary-label' } }),
    JSON.stringify({ ...manifest, secret: 'untrusted' }),
  ])
    assert.throws(() => adminDeploymentCompany({ ...env, TENANT_MANIFEST_JSON: source }));
});
