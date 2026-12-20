import test from 'node:test';
import assert from 'node:assert/strict';
import { getConfig } from '@expo/config';
import { fileURLToPath } from 'node:url';
import {
  readMobilePilotConfig,
  loadMobilePilotCatalogue,
} from '../dist/tests/src/pilot-catalogue.js';

test('mobile pilot selects the shared V2 public search and cannot enable a production, foreign or credential configuration', async () => {
  const input = {
    mode: 'synthetic-public-pilot-v1',
    apiOrigin: 'http://127.0.0.1:4101',
    allowLoopbackHttp: true,
  };
  assert.equal(readMobilePilotConfig(undefined, 'realtime-estates', true), null);
  for (const tenant of ['realtime-estates', 'sample-homes'])
    assert.equal(readMobilePilotConfig(input, tenant, true).tenantSlug, tenant);
  let getters = 0;
  const accessor = { ...input };
  Object.defineProperty(accessor, 'apiOrigin', {
    enumerable: true,
    get() {
      getters++;
      return input.apiOrigin;
    },
  });
  for (const [value, tenant, development] of [
    [input, 'realtime-estates', false],
    [input, 'foreign', true],
    [{ ...input, bearerToken: 'secret' }, 'realtime-estates', true],
    [{ ...input, apiOrigin: 'https://example.invalid' }, 'realtime-estates', true],
    [{ ...input, apiOrigin: 'http://127.0.0.1:65536' }, 'realtime-estates', true],
    [accessor, 'realtime-estates', true],
  ])
    assert.throws(() => readMobilePilotConfig(value, tenant, development));
  assert.equal(getters, 0);
  const config = readMobilePilotConfig(input, 'realtime-estates', true);
  let calls = 0;
  await assert.rejects(
    loadMobilePilotCatalogue(
      config,
      { purpose: 'rent', period: 'month', min: '20000.01', max: '20000.01', beds: '0' },
      undefined,
      async (url, options) => {
        calls++;
        assert.equal(new URL(url).pathname, '/v2/properties/search');
        assert.equal(new URL(url).searchParams.get('beds'), '0');
        assert.equal(new URL(url).searchParams.get('min'), '20000.01');
        assert(!new Headers(options.headers).has('authorization'));
        return new Response('{}', { status: 503 });
      },
    ),
  );
  assert.equal(calls, 1);
});

test('actual Expo build selects only the guest pilot and refuses mixed reference, account and provider flags', () => {
  const keys = [
    'NODE_ENV',
    'TENANT_SLUG',
    'MOBILE_CATALOGUE_MODE',
    'MOBILE_API_ORIGIN',
    'MOBILE_ALLOW_LOOPBACK_API',
    'MOBILE_CUSTOMER_MODE',
    'MOBILE_FIREBASE_CUSTOMER_CONFIG',
    'MOBILE_CATALOGUE_PHOTOS',
    'MOBILE_PILOT_BUILD_VARIANT',
  ];
  const previous = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const root = fileURLToPath(new URL('../', import.meta.url));
  const read = (patch = {}) => {
    for (const k of keys) delete process.env[k];
    Object.assign(
      process.env,
      {
        NODE_ENV: 'development',
        TENANT_SLUG: 'sample-homes',
        MOBILE_CATALOGUE_MODE: 'synthetic-public-pilot-v1',
        MOBILE_API_ORIGIN: 'http://127.0.0.1:4101',
        MOBILE_ALLOW_LOOPBACK_API: 'true',
      },
      patch,
    );
    return getConfig(root, { skipSDKVersionRequirement: true }).exp;
  };
  try {
    const c = read();
    assert.equal(c.extra.mobilePilot.mode, 'synthetic-public-pilot-v1');
    assert.equal(c.extra.mobileReference, undefined);
    assert.equal(c.extra.nativeFirebase, undefined);
    const candidate = read({ MOBILE_PILOT_BUILD_VARIANT: 'owned-debug-v1' });
    assert.equal(candidate.android.package, c.android.package + '.connected');
    assert.equal(candidate.ios.bundleIdentifier, c.ios.bundleIdentifier + '.connected');
    assert.equal(candidate.name, 'Sample Homes — test company Connected Preview');
    assert.notEqual(candidate.scheme, c.scheme);
    assert.equal(read().android.package, c.android.package);
    const other = read({
      TENANT_SLUG: 'realtime-estates',
      MOBILE_PILOT_BUILD_VARIANT: 'owned-debug-v1',
    });
    assert.notEqual(other.android.package, candidate.android.package);
    assert.match(other.android.package, /^com\.boniface\.realtor\.preview\..+\.connected$/);
    for (const patch of [
      { NODE_ENV: 'production' },
      { MOBILE_ALLOW_LOOPBACK_API: 'false' },
      { MOBILE_CUSTOMER_MODE: 'synthetic-mobile-customer-v1' },
      { MOBILE_CATALOGUE_PHOTOS: 'synthetic-native-v1' },
      { MOBILE_FIREBASE_CUSTOMER_CONFIG: '{}' },
      { MOBILE_PILOT_BUILD_VARIANT: 'unknown' },
      { MOBILE_PILOT_BUILD_VARIANT: 'owned-debug-v1', NODE_ENV: 'production' },
      { MOBILE_PILOT_BUILD_VARIANT: 'owned-debug-v1', MOBILE_CATALOGUE_MODE: 'invalid' },
    ])
      assert.throws(() => read(patch));
  } finally {
    for (const k of keys) {
      if (previous[k] === undefined) delete process.env[k];
      else process.env[k] = previous[k];
    }
  }
});
