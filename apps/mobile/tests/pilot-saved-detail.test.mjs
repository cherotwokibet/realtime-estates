import test from 'node:test';
import assert from 'node:assert/strict';
import { readMobilePilotProperty, readMobilePilotConfig } from '../src/pilot-catalogue.ts';
const id = '00000000-0000-4000-8000-000000000100';
const property = {
  id,
  slug: 'synthetic-studio',
  revision: 1,
  title: 'Synthetic studio',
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
    key: `synthetic/detail-${i}.webp`,
    alt: `Synthetic view ${i}`,
  })),
  location: { county: null, town: null, area: null },
  pricing: { declaration: 'complete', charges: [] },
};
const config = readMobilePilotConfig(
  {
    mode: 'synthetic-public-pilot-v1',
    apiOrigin: 'http://127.0.0.1:4101',
    allowLoopbackHttp: true,
  },
  'realtime-estates',
  true,
);
const page = (items) =>
  Response.json({
    policy: 'public-search-v1',
    items,
    total: items.length,
    limit: 1,
    offset: 0,
    sort: 'catalogue',
    hasMore: false,
    maxOffset: 10000,
  });
test('saved detail uses a fresh anonymous ID-only public query and keeps exact cents and studio zero', async () => {
  let calls = 0,
    observed;
  const result = await readMobilePilotProperty(
    config,
    id,
    new AbortController().signal,
    async (url, options) => {
      calls++;
      observed = { url: new URL(url), headers: new Headers(options.headers) };
      return page([property]);
    },
  );
  assert.equal(calls, 1);
  assert.equal(observed.url.pathname, '/v2/properties/search');
  assert.equal(observed.url.searchParams.get('id'), id);
  assert.equal(observed.url.searchParams.get('limit'), '1');
  assert.deepEqual([...observed.url.searchParams.keys()].sort(), ['id', 'limit', 'offset']);
  assert(!observed.headers.has('authorization'));
  assert.equal(result.status, 'found');
  assert.equal(result.property.id, id);
  assert.equal(result.property.amountMinor, 2000001);
  assert.equal(result.property.bedrooms, 0);
});
test('unavailable, foreign, cancelled and malformed saved detail never opens old cached stock', async () => {
  assert.equal(
    (await readMobilePilotProperty(config, id, new AbortController().signal, async () => page([])))
      .status,
    'unavailable',
  );
  assert.equal(
    (
      await readMobilePilotProperty(config, id, new AbortController().signal, async () =>
        page([{ ...property, id: '00000000-0000-4000-8000-000000000101' }]),
      )
    ).status,
    'error',
  );
  const c = new AbortController();
  c.abort();
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return page([property]);
  };
  assert.equal((await readMobilePilotProperty(config, id, c.signal, fetcher)).status, 'error');
  assert.equal(
    (await readMobilePilotProperty(config, 'not-an-id', new AbortController().signal, fetcher))
      .status,
    'error',
  );
  assert.equal(calls, 0);
  const late = new AbortController();
  assert.equal(
    (
      await readMobilePilotProperty(config, id, late.signal, async () => {
        late.abort();
        return page([property]);
      })
    ).status,
    'error',
  );
});
