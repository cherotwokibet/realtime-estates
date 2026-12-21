import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMobilePilotSearchStore,
  defaultMobilePilotFilters,
  prepareMobilePilotSearch,
} from '../src/pilot-search.ts';
import {
  createMobileReferenceSearchStore,
  emptyMobileReferenceFilters,
} from '../src/reference-search.ts';
import { readMobilePilotConfig } from '../src/pilot-catalogue.ts';
const config = (company = 'realtime-estates', port = 4101) =>
  readMobilePilotConfig(
    {
      mode: 'synthetic-public-pilot-v1',
      apiOrigin: `http://127.0.0.1:${port}`,
      allowLoopbackHttp: true,
    },
    company,
    true,
  );
const filters = {
  ...defaultMobilePilotFilters,
  min: '20000.01',
  max: '20000.01',
  beds: '0',
  location: 'Fictional gallery area',
};
function memory() {
  const map = new Map();
  return {
    map,
    getItem: async (key) => map.get(key) ?? null,
    setItem: async (key, value) => {
      map.set(key, value);
    },
    removeItem: async (key) => {
      map.delete(key);
    },
  };
}

test('current pilot restores exact cents and studio zero across store remounts, scoped by company, origin and mode', async () => {
  const storage = memory(),
    first = createMobilePilotSearchStore(storage, config());
  assert.equal(await first.save(filters), true);
  assert.deepEqual(await createMobilePilotSearchStore(storage, config()).load(), {
    status: 'ready',
    filters,
  });
  assert.equal(
    (await createMobilePilotSearchStore(storage, config('sample-homes')).load()).status,
    'empty',
  );
  assert.equal(
    (await createMobilePilotSearchStore(storage, config('realtime-estates', 4102)).load()).status,
    'empty',
  );
  const oldReference = createMobileReferenceSearchStore(storage, {
    ...config(),
    mode: 'synthetic-reference-public-v1',
  });
  assert.equal((await oldReference.load()).status, 'empty');
  const prepared = prepareMobilePilotSearch(filters);
  assert.equal(prepared.status, 'ready');
  assert.deepEqual(prepared.input, {
    offset: 0,
    sort: 'catalogue',
    location: filters.location,
    purpose: 'rent',
    period: 'month',
    min: '20000.01',
    max: '20000.01',
    beds: '0',
  });
  const raw = JSON.parse([...storage.map.values()][0]);
  assert.deepEqual(Object.keys(raw).sort(), [
    'apiOrigin',
    'filters',
    'mode',
    'tenantSlug',
    'version',
  ]);
  assert([...storage.map.keys()][0].startsWith('realtor:pilot-search:v1:'));
  assert.equal(await first.clear(), true);
  assert.equal((await createMobilePilotSearchStore(storage, config()).load()).status, 'empty');
});

test('invalid, private, accessor and unsupported filters never write or become a public query', async () => {
  const storage = memory(),
    store = createMobilePilotSearchStore(storage, config());
  let getterCalls = 0;
  const accessor = { ...filters };
  Object.defineProperty(accessor, 'location', {
    enumerable: true,
    get() {
      getterCalls++;
      throw Error();
    },
  });
  for (const value of [
    accessor,
    { ...filters, contactPhone: '+254000000000' },
    { ...filters, min: '20001', max: '20000' },
    { ...filters, beds: '-1' },
    { ...filters, location: 'bad\u0000input' },
    { ...filters, purpose: 'other' },
    { ...filters, period: 'forever' },
  ]) {
    assert.equal(await store.save(value), false);
    assert.equal(prepareMobilePilotSearch(value).status, 'invalid');
  }
  assert.equal(getterCalls, 0);
  assert.equal(storage.map.size, 0);
  const sale = prepareMobilePilotSearch({ ...filters, purpose: 'sale', period: 'day' });
  assert.equal(sale.status, 'ready');
  assert.equal(sale.input.period, undefined);
});

test('malformed, foreign and unknown criteria are discarded rather than silently restored', async () => {
  const storage = memory(),
    scope = config(),
    store = createMobilePilotSearchStore(storage, scope);
  const key = `realtor:pilot-search:v1:${scope.tenantSlug}:${encodeURIComponent(scope.apiOrigin)}`;
  for (const raw of [
    '{',
    'x'.repeat(4097),
    JSON.stringify({
      version: 1,
      mode: scope.mode,
      tenantSlug: 'sample-homes',
      apiOrigin: scope.apiOrigin,
      filters: { ...emptyMobileReferenceFilters, ...filters },
    }),
    JSON.stringify({
      version: 1,
      mode: scope.mode,
      tenantSlug: scope.tenantSlug,
      apiOrigin: scope.apiOrigin,
      filters: { ...emptyMobileReferenceFilters, ...filters, type: 'unknown-kind' },
    }),
  ]) {
    storage.map.set(key, raw);
    assert.equal((await store.load()).status, 'discarded');
    assert.equal(storage.map.has(key), false);
  }
});

test('a timed-out old save cannot overtake clear across a current-pilot remount', async () => {
  const storage = memory();
  let release;
  storage.setItem = async (key, value) => {
    await new Promise((resolve) => {
      release = resolve;
    });
    storage.map.set(key, value);
  };
  const first = createMobilePilotSearchStore(storage, config(), 10);
  assert.equal(await first.save(filters), false);
  const second = createMobilePilotSearchStore(storage, config(), 10);
  const cleared = second.clear();
  release();
  assert.equal(await cleared, true);
  assert.equal((await second.load()).status, 'empty');
});

test('unavailable storage returns bounded outcomes while the valid public search remains usable', async () => {
  const storage = {
    getItem: () => new Promise(() => {}),
    setItem: async () => {
      throw Error();
    },
    removeItem: async () => {
      throw Error();
    },
  };
  const store = createMobilePilotSearchStore(storage, config(), 10);
  assert.equal((await store.load()).status, 'unavailable');
  assert.equal(await store.save(filters), false);
  assert.equal(await store.clear(), false);
  assert.equal(prepareMobilePilotSearch(filters).status, 'ready');
});

test('complete visible filters retain exact cents, canonical type, comparison modes, bathroom zero and ordering through storage remount', async () => {
  const storage = memory();
  const all = {
    ...filters,
    type: 'studio',
    min: '20000.01',
    max: '30000.02',
    minMode: 'over',
    bedsMode: 'at_least',
    privateBaths: '0',
    sharedBaths: '2',
    sort: 'price_low',
  };
  const store = createMobilePilotSearchStore(storage, config());
  assert.equal(await store.save(all), true);
  const restored = await createMobilePilotSearchStore(storage, config()).load();
  assert.deepEqual(restored, { status: 'ready', filters: all });
  assert.deepEqual(prepareMobilePilotSearch(restored.filters), {
    status: 'ready',
    input: {
      offset: 0,
      sort: 'price_low',
      location: all.location,
      purpose: 'rent',
      type: 'studio',
      period: 'month',
      min: '20000.01',
      max: '30000.02',
      minMode: 'over',
      beds: '0',
      bedsMode: 'at_least',
      privateBaths: '0',
      sharedBaths: '2',
    },
  });
  assert.equal(await store.clear(), true);
  assert.equal((await createMobilePilotSearchStore(storage, config()).load()).status, 'empty');
});

test('new visible criteria reject invented enum values and ambiguous price comparison without saving', async () => {
  const storage = memory(),
    store = createMobilePilotSearchStore(storage, config());
  for (const value of [
    { ...filters, type: 'invented' },
    { ...filters, minMode: 'at_least' },
    { ...filters, bedsMode: 'over' },
    { ...filters, sort: 'private' },
    { ...filters, privateBaths: '-1' },
    { ...filters, sharedBaths: '101' },
    { ...filters, purpose: '', period: '', sort: 'price_low' },
  ]) {
    assert.equal(prepareMobilePilotSearch(value).status, 'invalid');
    assert.equal(await store.save(value), false);
  }
  assert.equal(storage.map.size, 0);
  const anyPurpose = { ...defaultMobilePilotFilters, purpose: '', period: '' };
  assert.equal(await store.save(anyPurpose), true);
  assert.deepEqual((await store.load()).filters, anyPurpose);
  assert.deepEqual(prepareMobilePilotSearch(anyPurpose), {
    status: 'ready',
    input: { offset: 0, sort: 'catalogue' },
  });
});

test('existing v1 public records restore newly visible filters without changing their storage namespace', async () => {
  const storage = memory(),
    scope = config();
  const existing = {
    ...defaultMobilePilotFilters,
    type: 'bedsitter',
    minMode: 'over',
    min: '10000.01',
    beds: '0',
    bedsMode: 'at_least',
    privateBaths: '1',
    sharedBaths: '0',
    sort: 'title',
  };
  assert.equal(await createMobileReferenceSearchStore(storage, scope).save(existing), true);
  const key = [...storage.map.keys()][0],
    before = storage.map.get(key);
  assert.deepEqual(await createMobilePilotSearchStore(storage, scope).load(), {
    status: 'ready',
    filters: existing,
  });
  assert.equal(storage.map.get(key), before);
  assert.equal(
    (await createMobilePilotSearchStore(storage, config('sample-homes')).load()).status,
    'empty',
  );
});
