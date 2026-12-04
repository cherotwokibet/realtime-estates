import test from 'node:test';
import assert from 'node:assert/strict';
import { getConfig } from '@expo/config';
import { fileURLToPath } from 'node:url';
import { deploymentManifest } from '../../../packages/domain/tests/deployment-brand-fixture.mjs';
import { resolveMobileCompany } from '../dist/tests/src/deployment-company.js';
import {
  resolveMobileReferenceConfig,
  loadMobileReferenceCatalogue,
} from '../dist/tests/src/reference-catalogue.js';

test('third mobile company presentation matches its UUID/slug and cannot resolve to a demo without a validated brand', () => {
  const m = deploymentManifest(),
    company = resolveMobileCompany(m.slug, m.brand);
  assert.equal(company.demoSlug, null);
  assert.equal(company.tenantId, m.brand.tenantId);
  assert.equal(company.brand.name, m.brand.companyName);
  assert.equal(company.brand.primary, m.brand.colors.primary);
  assert.ok(Object.isFrozen(company));
  assert.ok(Object.isFrozen(company.brandConfig));
  assert.throws(() => resolveMobileCompany(m.slug));
  assert.throws(() => resolveMobileCompany('other-company', m.brand));
  assert.throws(() => resolveMobileCompany(m.slug, { ...m.brand, role: 'admin' }));
  assert.throws(() => resolveMobileCompany(m.slug, { ...m.brand, tenantId: 'label-only' }));
  assert.equal(resolveMobileCompany(undefined).demoSlug, 'realtime-estates');
});
test('third connected mobile catalogue makes an anonymous fixed-origin read with no demo fallback or synthetic customer preset', async () => {
  const m = deploymentManifest(),
    input = {
      mode: 'synthetic-reference-public-v1',
      apiOrigin: 'https://third-api.example.invalid',
      allowLoopbackHttp: false,
    };
  const config = resolveMobileReferenceConfig(input, m.slug, true, m.brand);
  assert.equal(config.mode, 'synthetic-reference-public-v1');
  assert.equal(config.companyBrand.tenantId, m.brand.tenantId);
  let calls = 0;
  const result = await loadMobileReferenceCatalogue(config, {
    fetch: async (input, options) => {
      calls++;
      assert.equal(new URL(String(input)).origin, 'https://third-api.example.invalid');
      const headers = new Headers(options?.headers);
      for (const name of ['authorization', 'cookie', 'x-tenant-id', 'x-actor-id'])
        assert.equal(headers.has(name), false);
      return Response.json({ policy: 'synthetic-reference-public-v1', items: [], limit: 100 });
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.items, []);
  assert.equal(
    (
      await loadMobileReferenceCatalogue(config, {
        fetch: async () => Response.json({}, { status: 503 }),
      })
    ).status,
    'error',
  );
  assert.equal(resolveMobileReferenceConfig(input, m.slug, true).mode, 'error');
  assert.equal(
    resolveMobileReferenceConfig(
      {
        ...input,
        allowLoopbackHttp: true,
        apiOrigin: 'http://127.0.0.1:3000',
        customerMode: 'synthetic-mobile-customer-v1',
      },
      m.slug,
      true,
      m.brand,
    ).mode,
    'error',
  );
});
test('actual Expo third-company config requires explicit assets and connected mode, binds native account UUID and exposes only validated public brand', () => {
  const m = deploymentManifest(),
    root = fileURLToPath(new URL('../', import.meta.url));
  const known = [
    'TENANT_SLUG',
    'TENANT_MANIFEST_JSON',
    'MOBILE_APP_ICON',
    'MOBILE_APP_FOREGROUND_ICON',
    'MOBILE_CATALOGUE_MODE',
    'MOBILE_API_ORIGIN',
    'MOBILE_FIREBASE_CUSTOMER_CONFIG',
  ];
  const keys = [
    ...new Set([
      'NODE_ENV',
      ...known,
      ...Object.keys(process.env).filter((k) => /^(MOBILE_|TENANT_)/.test(k)),
    ]),
  ];
  const original = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const base = {
    NODE_ENV: 'development',
    TENANT_SLUG: m.slug,
    TENANT_MANIFEST_JSON: JSON.stringify(m),
    MOBILE_APP_ICON: './assets/icons/sample-homes.png',
    MOBILE_APP_FOREGROUND_ICON: './assets/icons/sample-homes-foreground.png',
  };
  const read = (patch = {}) => {
    for (const k of keys) delete process.env[k];
    Object.assign(process.env, base, patch);
    return getConfig(root, { skipSDKVersionRequirement: true }).exp;
  };
  try {
    assert.throws(() => read());
    const reference = {
      MOBILE_CATALOGUE_MODE: 'synthetic-reference-public-v1',
      MOBILE_API_ORIGIN: 'https://third-api.example.invalid',
    };
    const built = read(reference);
    assert.equal(built.name, m.brand.companyName + ' Preview');
    assert.equal(built.android.package, 'com.boniface.realtor.preview.third.synthetic.company');
    assert.equal(built.ios.bundleIdentifier, built.android.package);
    assert.equal(built.icon, base.MOBILE_APP_ICON);
    assert.deepEqual(built.extra.companyBrand, resolveMobileCompany(m.slug, m.brand).brandConfig);
    assert.equal(built.extra.tenantSlug, m.slug);
    assert.equal(built.extra.nativeFirebase, undefined);
    assert.throws(() => read({ ...reference, MOBILE_APP_ICON: undefined }));
    assert.throws(() => read({ ...reference, MOBILE_APP_ICON: '../outside.png' }));
    assert.throws(() =>
      read({ ...reference, TENANT_MANIFEST_JSON: JSON.stringify({ ...m, slug: 'other-company' }) }),
    );
    assert.throws(() => read({ ...reference, NODE_ENV: 'production' }));
    const native = {
      mode: 'firebase-native-customer-v1',
      tenantId: m.brand.tenantId,
      apiOrigin: 'https://third-gateway.example.invalid',
      firebase: {
        projectId: 'synthetic-realtor-demo',
        authDomain: 'synthetic-realtor-demo.firebaseapp.com',
        apiKey: 'AIza' + 'A'.repeat(35),
        appId: '1:123456:web:abcdef1234',
      },
    };
    assert.equal(
      read({ MOBILE_FIREBASE_CUSTOMER_CONFIG: JSON.stringify(native) }).extra.nativeFirebase
        .tenantId,
      m.brand.tenantId,
    );
    assert.throws(() =>
      read({
        MOBILE_FIREBASE_CUSTOMER_CONFIG: JSON.stringify({
          ...native,
          tenantId: '00000000-0000-4000-8000-000000051602',
        }),
      }),
    );
  } finally {
    for (const k of keys) {
      if (original[k] === undefined) delete process.env[k];
      else process.env[k] = original[k];
    }
  }
});
