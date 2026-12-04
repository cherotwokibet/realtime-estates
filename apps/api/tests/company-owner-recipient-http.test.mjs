import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createCompanyOwnerRecipientHttp } from '../dist/company-owner-recipient-http.js';
import {
  firebaseOwnerFixture,
  ownedFirebaseSigner,
  projectId,
} from './company-owner-firebase-fixture.mjs';

async function fixture() {
  const encryptionKeyHex = randomBytes(32).toString('hex');
  const f = await firebaseOwnerFixture({ journalKey: encryptionKeyHex });
  const signer = ownedFirebaseSigner(f.request.ownerEmail);
  let queries = 0;
  const options = {
    mode: 'synthetic-owner-recipient-http-v1',
    origin: 'https://owner.example.invalid',
    recipient: {
      mode: 'synthetic-owner-recipient-original-v1',
      request: f.request,
      encryptionKeyHex,
      identity: { projectId },
      identityOptions: signer.identityOptions,
      provisioningDatabase: {
        transaction: (fn) => {
          queries++;
          return f.provisioningDatabase.transaction(fn);
        },
      },
      companyDatabase: f.companyDatabase,
    },
  };
  return { f, signer, options, queries: () => queries };
}
const post = (h, token, patch = {}) =>
  new Request(h.url, {
    method: 'POST',
    headers: {
      origin: new URL(h.url).origin,
      'content-type': 'application/json',
      authorization: 'Bearer ' + token,
    },
    body: '{}',
    ...patch,
  });

test('recipient HTTP exposes only public metadata and refuses malformed authority before any SQL', async () => {
  const x = await fixture(),
    h = createCompanyOwnerRecipientHttp(x.options);
  try {
    const token = await x.signer.token('http-owner');
    const metadata = await h.handle(new Request(h.url));
    assert.deepEqual(await metadata.json(), {
      companyName: x.f.request.brand.companyName,
      signInRequired: true,
    });
    for (const patch of [
      {
        headers: {
          origin: 'https://other.example.invalid',
          'content-type': 'application/json',
          authorization: 'Bearer ' + token,
        },
      },
      { body: '{"actorId":"chosen"}' },
      { body: '{"role":"owner","role":"owner"}' },
      { body: ' '.repeat(65) },
      { body: new Uint8Array([0xff]) },
      {
        headers: {
          origin: x.options.origin,
          'content-type': 'application/json',
          authorization: 'Bearer ' + token,
          'x-forwarded-host': 'owner.example.invalid',
        },
      },
      {
        headers: {
          origin: x.options.origin,
          'content-type': 'application/json',
          authorization: 'Bearer ' + token,
          'content-length': '1',
        },
      },
      {
        headers: {
          origin: x.options.origin,
          'content-type': 'application/json',
          authorization: 'Bearer bad',
        },
      },
    ])
      assert.equal((await h.handle(post(h, token, patch))).status, 403);
    assert.equal((await h.handle(new Request(h.url + '?tenantId=other'))).status, 404);
    assert.equal((await h.handle(new Request(h.url, { method: 'OPTIONS' }))).status, 405);
    assert.equal(x.queries(), 0);
    assert.throws(() =>
      createCompanyOwnerRecipientHttp({ ...x.options, origin: 'https://real.example.com' }),
    );
    assert.throws(() => createCompanyOwnerRecipientHttp({ ...x.options, mode: undefined }));
  } finally {
    h.close();
    await x.f.close();
  }
});

test('real loopback HTTP verifies an owned signed recipient, recovers its receipt and omits originals from responses', async () => {
  const x = await fixture();
  let h;
  const server = createServer(async (incoming, outgoing) => {
    try {
      const headers = new Headers();
      for (let i = 0; i < incoming.rawHeaders.length; i += 2)
        headers.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1]);
      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const request = new Request(x.options.origin + incoming.url, {
        method: incoming.method,
        headers,
        ...(incoming.method === 'POST' ? { body: Buffer.concat(chunks) } : {}),
      });
      const result = await h.handle(request);
      outgoing.writeHead(result.status, Object.fromEntries(result.headers));
      outgoing.end(await result.text());
    } catch {
      outgoing.writeHead(500);
      outgoing.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  x.options.origin = 'http://127.0.0.1:' + server.address().port;
  h = createCompanyOwnerRecipientHttp(x.options);
  try {
    const token = await x.signer.token('non-uuid-http-owner');
    const denied = await fetch(
      post(h, await x.signer.token('other', { email: 'other@example.invalid' })),
    );
    assert.equal(denied.status, 403);
    assert.equal(x.queries(), 0);
    const first = await fetch(post(h, token));
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('cache-control'), 'private, no-store');
    assert.equal(first.headers.get('access-control-allow-origin'), null);
    const original = await first.json();
    for (const secret of [
      token,
      x.options.recipient.encryptionKeyHex,
      x.f.secret,
      x.f.request.ownerEmail,
    ])
      assert.equal(JSON.stringify(original).includes(secret), false);
    h.close();
    h = createCompanyOwnerRecipientHttp(x.options);
    assert.deepEqual(await (await fetch(post(h, token))).json(), original);
    assert.equal(
      (
        await x.f.db.query(
          'SELECT count(*)::int n FROM app_private.company_owner_firebase_originals',
        )
      ).rows[0].n,
      1,
    );
  } finally {
    h.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await x.f.close();
  }
});

test('owner closure and pre-aborted requests refuse work without granting caller lifecycle authority', async () => {
  const x = await fixture(),
    h = createCompanyOwnerRecipientHttp(x.options);
  try {
    const token = await x.signer.token('http-owner'),
      controller = new AbortController();
    controller.abort();
    assert.equal((await h.handle(post(h, token, { signal: controller.signal }))).status, 403);
    assert.equal(x.queries(), 0);
    const slowAbort = new AbortController();
    let started;
    const reading = new Promise((resolve) => {
      started = resolve;
    });
    const held = h.handle(
      post(h, token, {
        signal: slowAbort.signal,
        duplex: 'half',
        body: new ReadableStream({
          pull() {
            started();
          },
        }),
      }),
    );
    await reading;
    slowAbort.abort();
    assert.equal((await held).status, 403);
    assert.equal(x.queries(), 0);
    assert.equal((await h.handle(post(h, token))).status, 200);
    h.close();
    assert.equal((await h.handle(post(h, token))).status, 403);
    assert.equal((await h.handle(new Request(h.url))).status, 403);
  } finally {
    h.close();
    await x.f.close();
  }
});
