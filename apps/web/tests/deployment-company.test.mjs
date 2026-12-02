import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveDeploymentCompany } from '../dist/tests/lib/deployment-company.js';
import { readApprovedCompany } from '../dist/tests/lib/approved-company.js';
import { publicCompanyInfo } from '../dist/tests/lib/public-company.js';
import { resolveCatalogueConfig, createCatalogueLoader } from '../dist/tests/lib/catalogue.js';
const manifest = () => ({
  policy: 'realtor-tenant-manifest-v1',
  slug: 'third-synthetic-company',
  brand: {
    tenantId: '00000000-0000-4000-8000-000000051201',
    slug: 'third-synthetic-company',
    companyName: 'Third Synthetic Company',
    colors: { primary: '#16425b', secondary: '#246246', accent: '#9e6b12', background: '#ffffff' },
    logo: { url: '/brands/third/logo.svg', alt: 'Synthetic third company' },
    contact: { email: 'third@example.invalid', phone: '0700000000' },
    locale: 'en-KE',
    currency: 'KES',
    features: { viewings: false, customerAccounts: false },
  },
  features: { advisorProfiles: true, contactActions: true },
});
const env = () => ({
  TENANT_SLUG: 'third-synthetic-company',
  TENANT_MANIFEST_JSON: JSON.stringify(manifest()),
  WEB_CATALOGUE_MODE: 'connected',
  WEB_CATALOGUE_DATA: 'synthetic',
  API_ORIGIN: 'https://third-api.example.invalid',
});
test('a third server-configured company uses its validated brand and connected empty catalogue without synthetic demo stock or advisors', async () => {
  const environment = env(),
    deployment = resolveDeploymentCompany(environment);
  assert.equal(deployment.demoSlug, null);
  assert.equal(deployment.manifest.status, 'configured');
  assert.equal(deployment.manifest.manifest.brand.tenantId, manifest().brand.tenantId);
  assert.equal(Object.isFrozen(deployment), true);
  const info = publicCompanyInfo(environment);
  assert.equal(info.slug, environment.TENANT_SLUG);
  assert.equal(info.name, 'Third Synthetic Company');
  assert.deepEqual(info.advisors, []);
  assert.equal(info.testEnquiry, false);
  let calls = 0;
  const loader = createCatalogueLoader(resolveCatalogueConfig(environment), {
    fetch: async (url, options) => {
      calls++;
      assert.equal(new URL(url).origin, environment.API_ORIGIN);
      const headers = new Headers(options.headers);
      assert.equal(headers.has('authorization'), false);
      assert.equal(headers.has('x-tenant-id'), false);
      assert.equal(headers.has('x-actor-id'), false);
      return Response.json({ items: [], limit: 100 });
    },
  });
  const result = await loader.list({});
  assert.equal(result.mode, 'connected');
  assert.deepEqual(result.items, []);
  assert.equal(calls, 1);
});
test('new companies reject absent, crossed and malformed manifests and cannot fall back to a demo catalogue', () => {
  for (const patch of [
    { TENANT_MANIFEST_JSON: undefined },
    { TENANT_MANIFEST_JSON: '{}' },
    { TENANT_MANIFEST_JSON: JSON.stringify({ ...manifest(), slug: 'sample-homes' }) },
    { TENANT_SLUG: '../sample-homes' },
    { TENANT_SLUG: ' Third-Synthetic-Company ' },
  ]) {
    const environment = { ...env(), ...patch };
    assert.throws(() => resolveDeploymentCompany(environment));
    assert.equal(resolveCatalogueConfig(environment).status, 'error');
  }
  assert.equal(resolveCatalogueConfig({ ...env(), WEB_CATALOGUE_MODE: 'demo' }).status, 'error');
  assert.equal(
    resolveCatalogueConfig({ TENANT_SLUG: 'sample-homes', TENANT_MANIFEST_JSON: '{}' }).status,
    'error',
  );
  assert.equal(resolveDeploymentCompany({}).demoSlug, 'realtime-estates');
  assert.equal(resolveCatalogueConfig({ TENANT_SLUG: 'sample-homes' }).config.mode, 'demo');
});

test('third-company approved settings require the manifest UUID and never accept a demo company projection', async () => {
  const environment = {
    ...env(),
    NODE_ENV: 'development',
    WEB_COMPANY_SETTINGS_MODE: 'synthetic-v1',
    WEB_COMPANY_SETTINGS_ORIGIN: 'http://127.0.0.1:4101',
  };
  const content = {
    companyName: 'Third approved synthetic agency',
    summary: 'Synthetic third summary',
    about: 'Synthetic test only.',
    officeAddress: null,
    openingHours: null,
    colors: manifest().brand.colors,
  };
  const result = await readApprovedCompany(environment, async (url, init) => {
    assert.deepEqual(init.headers, { Accept: 'application/json' });
    return Response.json({
      policy: 'public-company-settings-v1',
      tenantId: manifest().brand.tenantId,
      content,
    });
  });
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.content, content);
  const crossed = await readApprovedCompany(environment, async () =>
    Response.json({
      policy: 'public-company-settings-v1',
      tenantId: '00000000-0000-4000-8000-000000000001',
      content,
    }),
  );
  assert.equal(crossed.status, 'unavailable');
  const invalid = manifest();
  invalid.brand.tenantId = 'synthetic-non-uuid';
  const malformed = await readApprovedCompany(
    { ...environment, TENANT_MANIFEST_JSON: JSON.stringify(invalid) },
    async () => {
      assert.fail('Invalid binding must not fetch');
    },
  );
  assert.equal(malformed.status, 'unavailable');
  assert.equal(
    (
      await readApprovedCompany(
        { ...environment, TENANT_SLUG: 'sample-homes', TENANT_MANIFEST_JSON: '{}' },
        async () => {
          assert.fail('Malformed manifest must not fetch');
        },
      )
    ).status,
    'unavailable',
  );
});
