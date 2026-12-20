import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { loadMobilePhoto } from '../src/published-photos.ts';
import { readMobilePilotConfig } from '../src/pilot-catalogue.ts';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const bytes = await sharp({ create: { width: 48, height: 32, channels: 3, background: '#248ba3' } })
  .webp()
  .toBuffer();
const property = {
  id: id(1),
  revision: 2,
  photos: [{ key: `synthetic/${id(2)}/${id(3)}/${id(4)}.webp`, alt: 'Fictional gallery fixture' }],
};
const headers = {
  'content-type': 'image/webp',
  'content-length': String(bytes.length),
  'cache-control': 'private, no-store',
  'x-content-type-options': 'nosniff',
};
const config = (company = 'realtime-estates') =>
  readMobilePilotConfig(
    {
      mode: 'synthetic-public-pilot-v1',
      apiOrigin: 'http://127.0.0.1:4101',
      allowLoopbackHttp: true,
    },
    company,
    true,
  );

test('both connected brands load bounded anonymous bytes from the exact configured listing revision', async () => {
  for (const company of ['realtime-estates', 'sample-homes']) {
    let calls = 0;
    const result = await loadMobilePhoto(
      config(company),
      property,
      0,
      new AbortController().signal,
      async (url, options) => {
        calls++;
        assert.equal(
          url,
          `http://127.0.0.1:4101/v2/public/listings/${id(1)}/revisions/2/photos/${id(3)}/${id(4)}.webp`,
        );
        assert.equal(options.credentials, 'omit');
        assert.equal(options.cache, 'no-store');
        assert.equal(options.redirect, 'error');
        assert.deepEqual([...new Headers(options.headers).keys()], ['accept']);
        return new Response(bytes, { headers });
      },
    );
    assert.equal(calls, 1);
    assert.equal(result.status, 'ready');
    assert.equal(result.uri, 'data:image/webp;base64,' + bytes.toString('base64'));
    assert.equal(result.alt, property.photos[0].alt);
  }
});

test('connected gallery keeps loopback and configured-company restrictions before any request', async () => {
  const invalid = [
    { ...config(), apiOrigin: 'https://outside.invalid' },
    { ...config(), apiOrigin: 'http://127.0.0.1:4101/other' },
    { ...config(), allowLoopbackHttp: false },
    { ...config(), tenantSlug: 'other-company' },
  ];
  for (const value of invalid) {
    const result = await loadMobilePhoto(value, property, 0, new AbortController().signal, () =>
      assert.fail('Invalid pilot must not dispatch'),
    );
    assert.equal(result.status, 'unavailable');
  }
});

test('missing, denied and malformed connected photos expose no bytes and never retry', async () => {
  let calls = 0;
  assert.equal(
    (
      await loadMobilePhoto(
        config(),
        { ...property, photos: [] },
        0,
        new AbortController().signal,
        () => assert.fail('Empty gallery must not dispatch'),
      )
    ).status,
    'empty',
  );
  for (const response of [
    new Response('{}', { status: 403 }),
    new Response('{}', { status: 404 }),
    new Response(bytes, { headers: { ...headers, 'cache-control': 'public' } }),
  ]) {
    assert.equal(
      (
        await loadMobilePhoto(config(), property, 0, new AbortController().signal, async () => {
          calls++;
          return response;
        })
      ).status,
      'unavailable',
    );
  }
  assert.equal(calls, 3);
});

test('leaving a connected photo aborts a held reply and cancels its eventual body', async () => {
  const controller = new AbortController();
  let release,
    cancelled = 0;
  const pending = loadMobilePhoto(
    config(),
    property,
    0,
    controller.signal,
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  controller.abort();
  assert.equal((await pending).status, 'unavailable');
  release(
    new Response(
      new ReadableStream({
        cancel() {
          cancelled++;
        },
      }),
      { headers },
    ),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(cancelled, 1);
});
