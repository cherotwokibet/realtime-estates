import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { getConfig } from '@expo/config';
import { fileURLToPath } from 'node:url';
import { deploymentManifest } from '../../../packages/domain/tests/deployment-brand-fixture.mjs';
import { readNativeFirebaseConfig } from '../src/native-firebase-config.ts';
import {
  resolveHostedMobileCatalogue,
  readHostedMobileCatalogueConfig,
} from '../src/hosted-catalogue.ts';
import { loadMobilePilotCatalogue, readMobileSavedProperty } from '../src/pilot-catalogue.ts';
import { createMobilePilotSearchStore, defaultMobilePilotFilters } from '../src/pilot-search.ts';
import { loadMobilePhoto } from '../src/published-photos.ts';
import { createFirebaseMobileSignIn } from '../src/firebase-customer-sign-in.ts';
import { createNativeSavedProperties } from '../src/native-saved-properties.ts';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const native = (overrides = {}) => ({
  mode: 'firebase-native-customer-v1',
  tenantId: id(1),
  apiOrigin: 'https://accounts.example.invalid',
  publicCatalogueOrigin: 'https://public.example.invalid',
  firebase: {
    apiKey: 'AIza' + 'a'.repeat(35),
    projectId: 'synthetic-native',
    authDomain: 'synthetic-native.firebaseapp.com',
    appId: '1:123:web:abcdef123456',
  },
  ...overrides,
});
const config = () => resolveHostedMobileCatalogue(native(), 'realtime-estates');
const property = {
  id: id(200),
  slug: 'synthetic-studio',
  revision: 1,
  title: 'Fictional hosted studio',
  description: 'Synthetic public facts',
  purpose: 'rent',
  propertyType: 'studio',
  currency: 'KES',
  amountMinor: 2000001,
  rentPeriod: 'month',
  bedrooms: 0,
  privateBathrooms: 1,
  sharedBathrooms: null,
  country: 'KE',
  locality: 'Synthetic area',
  publicPrecision: 'area',
  latitude: null,
  longitude: null,
  photos: Array.from({ length: 4 }, (_, i) => ({
    key: `synthetic/${id(1)}/${id(3 + i)}/${id(10 + i)}.webp`,
    alt: `Fictional processed photo ${i + 1}`,
  })),
  location: { county: null, town: null, area: null },
  pricing: { declaration: 'complete', charges: [] },
};
const page = () =>
  Response.json({
    policy: 'public-search-v1',
    items: [property],
    total: 1,
    limit: 1,
    offset: 0,
    sort: 'catalogue',
    hasMore: false,
    maxOffset: 10000,
  });
const account = () => ({ policy: 'customer-account-v1', tenantId: id(1), customerId: id(13) });
const json = (body, url) => {
  const r = Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
  Object.defineProperty(r, 'url', { value: url });
  return r;
};
function customer(t) {
  let disposed = 0;
  const calls = [];
  const client = createFirebaseMobileSignIn(native(), {
    uuid: () => id(99),
    provider: () => ({
      password: async () => ({
        idToken: 'synthetic.private.signature',
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        emailVerified: true,
      }),
      dispose: async () => {
        disposed++;
      },
    }),
    fetch: async (url, options) => {
      calls.push({ url, options });
      assert.equal(disposed, 1);
      assert.equal(new URL(url).origin, native().apiOrigin);
      assert.equal(
        new Headers(options.headers).get('authorization'),
        'Bearer synthetic.private.signature',
      );
      const p = new URL(url).pathname;
      if (p === '/v2/customer/account') return json(account(), url);
      assert.equal(p, '/v2/customer/favourites');
      return json(
        {
          policy: 'customer-favourites-page-v1',
          tenantId: id(1),
          customerId: id(13),
          items: [{ listingId: property.id, version: '1', available: true }],
          hasMore: false,
        },
        url,
      );
    },
  });
  t.after(() => client.dispose());
  return { client, calls };
}

test('explicit hosted public configuration is default-off, detached from credentials, and bound to both brands and a third configured company', () => {
  const legacy = native();
  delete legacy.publicCatalogueOrigin;
  assert.equal(resolveHostedMobileCatalogue(legacy, 'realtime-estates'), null);
  for (const company of ['realtime-estates', 'sample-homes']) {
    const c = resolveHostedMobileCatalogue(native(), company);
    assert.equal(c.tenantSlug, company);
    assert.equal(c.apiOrigin, native().publicCatalogueOrigin);
    assert.equal(c.allowLoopbackHttp, false);
    assert(Object.isFrozen(c));
    for (const key of ['firebase', 'apiKey', 'bearerToken', 'customerMode', 'role'])
      assert(!Object.hasOwn(c, key));
  }
  const m = deploymentManifest();
  const c = resolveHostedMobileCatalogue(native({ tenantId: m.brand.tenantId }), m.slug, m.brand);
  assert.equal(c.companyBrand.tenantId, m.brand.tenantId);
  assert(Object.isFrozen(c.companyBrand));
  assert.throws(() => resolveHostedMobileCatalogue(native(), m.slug, m.brand));
  assert.throws(() => resolveHostedMobileCatalogue(native(), 'unknown-company'));
});

test('hosted config rejects insecure or ambiguous origins, foreign authority fields and unevaluated accessors', () => {
  for (const origin of [
    'http://public.example.invalid',
    'https://localhost',
    'https://sub.localhost',
    'https://127.0.0.1',
    'https://user:pass@public.example.invalid',
    'https://public.example.invalid/',
    'https://public.example.invalid/a',
    'https://public.example.invalid?x=1',
    'https://public.example.invalid:443',
    'https://public.example.invalid#x',
  ])
    assert.throws(() => readNativeFirebaseConfig(native({ publicCatalogueOrigin: origin })));
  for (const extra of [
    { bearerToken: 'private' },
    { customerMode: 'synthetic-mobile-customer-v1' },
    { allowLoopbackHttp: true },
    { tenantId: 'foreign' },
  ])
    assert.throws(() => readHostedMobileCatalogueConfig({ ...config(), ...extra }));
  let evaluated = 0;
  for (const make of [
    () => {
      const c = native();
      Object.defineProperty(c, 'publicCatalogueOrigin', {
        enumerable: true,
        get() {
          evaluated++;
          return native().publicCatalogueOrigin;
        },
      });
      return () => readNativeFirebaseConfig(c);
    },
    () => {
      const c = { ...config() };
      Object.defineProperty(c, 'apiOrigin', {
        enumerable: true,
        get() {
          evaluated++;
          return 'https://bad.invalid';
        },
      });
      return () => readHostedMobileCatalogueConfig(c);
    },
  ])
    assert.throws(make());
  assert.equal(evaluated, 0);
});

test('provider sign-in, authoritative saved list and fresh native detail use separate private and anonymous origins', async (t) => {
  const { client, calls } = customer(t);
  assert(await client.signIn('synthetic@example.invalid', 'memory-only'));
  const saved = createNativeSavedProperties(client.session, undefined, 1000, () => id(98));
  t.after(() => saved.dispose());
  await saved.first();
  assert.equal(saved.availablePropertyId(property.id), property.id);
  const result = await readMobileSavedProperty(
    config(),
    client.session,
    property.id,
    new AbortController().signal,
    async (url, options) => {
      assert.equal(new URL(url).origin, native().publicCatalogueOrigin);
      assert.deepEqual(Object.fromEntries(new URL(url).searchParams), {
        id: property.id,
        limit: '1',
        offset: '0',
      });
      const h = new Headers(options.headers);
      for (const name of [
        'authorization',
        'cookie',
        'x-tenant-id',
        'x-actor-id',
        'x-serverless-authorization',
      ])
        assert(!h.has(name));
      return page();
    },
  );
  assert.equal(result.status, 'found');
  assert.equal(result.property.amountMinor, 2000001);
  assert(calls.some((x) => new URL(x.url).pathname === '/v2/customer/favourites'));
  client.signOut();
  assert.equal(saved.availablePropertyId(property.id), null);
  assert.equal(client.session.snapshot().status, 'signed_out');
});

test('logout during a delayed anonymous saved-detail read discards the old account result without a private retry', async (t) => {
  const { client } = customer(t);
  assert(await client.signIn('synthetic@example.invalid', 'memory-only'));
  let finish;
  let calls = 0;
  const pending = readMobileSavedProperty(
    config(),
    client.session,
    property.id,
    new AbortController().signal,
    async () => {
      calls++;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  );
  await new Promise((resolve) => setImmediate(resolve));
  client.signOut();
  finish(page());
  assert.equal((await pending).status, 'error');
  assert.equal(calls, 1);
  assert.equal(
    (
      await readMobileSavedProperty(
        config(),
        client.session,
        property.id,
        new AbortController().signal,
        async () => {
          calls++;
          return page();
        },
      )
    ).status,
    'error',
  );
  assert.equal(calls, 1);
});

test('hosted search preferences persist only public inputs and remain separate across tenant UUID, origin and pilot mode', async () => {
  const items = new Map();
  const storage = {
    getItem: async (k) => items.get(k) ?? null,
    setItem: async (k, v) => items.set(k, v),
    removeItem: async (k) => items.delete(k),
  };
  const c = config(),
    f = {
      ...defaultMobilePilotFilters,
      type: 'studio',
      min: '10000.01',
      max: '30000.02',
      minMode: 'over',
      beds: '0',
      bedsMode: 'at_least',
      privateBaths: '0',
      sharedBaths: '0',
      sort: 'price_low',
    };
  const store = createMobilePilotSearchStore(storage, c);
  assert(await store.save(f));
  assert.deepEqual(await createMobilePilotSearchStore(storage, c).load(), {
    status: 'ready',
    filters: f,
  });
  for (const other of [
    { ...c, tenantId: id(2) },
    { ...c, apiOrigin: 'https://other.example.invalid' },
  ])
    assert.equal((await createMobilePilotSearchStore(storage, other).load()).status, 'empty');
  assert.equal(await store.save({ ...f, bearerToken: 'private' }), false);
  assert(![...items.values()].join('').includes('private.signature'));
  await store.clear();
  assert.equal((await createMobilePilotSearchStore(storage, c).load()).status, 'empty');
});

test('hosted gallery uses bounded anonymous public bytes and refuses a foreign company descriptor before network IO', async () => {
  const bytes = await sharp({
    create: { width: 48, height: 32, channels: 3, background: '#248ba3' },
  })
    .webp()
    .toBuffer();
  let calls = 0;
  const transport = async (url, options) => {
    calls++;
    assert.equal(new URL(url).origin, native().publicCatalogueOrigin);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.deepEqual([...new Headers(options.headers).keys()], ['accept']);
    return new Response(bytes, {
      headers: {
        'content-type': 'image/webp',
        'content-length': String(bytes.length),
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  };
  assert.equal(
    (await loadMobilePhoto(config(), property, 0, new AbortController().signal, transport)).status,
    'ready',
  );
  assert.equal(calls, 1);
  const foreign = {
    ...property,
    photos: [{ ...property.photos[0], key: `synthetic/${id(2)}/${id(3)}/${id(4)}.webp` }],
  };
  assert.equal(
    (await loadMobilePhoto(config(), foreign, 0, new AbortController().signal, transport)).status,
    'unavailable',
  );
  assert.equal(calls, 1);
});

test('actual Expo configuration keeps hosted account/catalogue inside one native config and still rejects synthetic mode mixing', () => {
  const keys = [
    'TENANT_SLUG',
    'NODE_ENV',
    'MOBILE_CATALOGUE_MODE',
    'MOBILE_FIREBASE_CUSTOMER_CONFIG',
    'MOBILE_PILOT_CUSTOMER_MODE',
  ];
  const previous = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    for (const k of keys) delete process.env[k];
    process.env.TENANT_SLUG = 'realtime-estates';
    process.env.NODE_ENV = 'production';
    process.env.MOBILE_FIREBASE_CUSTOMER_CONFIG = JSON.stringify(native());
    const c = getConfig(fileURLToPath(new URL('..', import.meta.url)), {
      skipSDKVersionRequirement: true,
    }).exp;
    assert.equal(c.extra.nativeFirebase.publicCatalogueOrigin, native().publicCatalogueOrigin);
    assert.equal(c.extra.mobilePilot, undefined);
    assert.equal(c.extra.mobileReference, undefined);
    process.env.MOBILE_CATALOGUE_MODE = 'synthetic-public-pilot-v1';
    assert.throws(() =>
      getConfig(fileURLToPath(new URL('..', import.meta.url)), { skipSDKVersionRequirement: true }),
    );
  } finally {
    for (const k of keys)
      previous[k] === undefined ? delete process.env[k] : (process.env[k] = previous[k]);
  }
});
