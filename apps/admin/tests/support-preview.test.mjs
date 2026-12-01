import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import {
  supportPreviewBoundary,
  supportPreviewConfiguration,
} from '../dist/tests/lib/support-preview-server.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
test('support BFF keeps identities server-side, fences cross-origin writes and binds original command routes', async () => {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (v) => (body += v));
    req.on('end', () => {
      if (req.url === '/v1/company/support-session') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            policy: 'synthetic-company-support-session-v1',
            tenantId: id(1),
            actorId: id(10),
            checkedAt: Date.now(),
            expiresAt: Date.now() + 14000,
          }),
        );
        return;
      }
      seen.push({ path: req.url, bearer: req.headers.authorization, body });
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end('{"error":"private upstream detail"}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port,
    env = {
      NODE_ENV: 'development',
      SUPPORT_PREVIEW_MODE: 'synthetic',
      SUPPORT_PREVIEW_INSTANCE: id(99),
      SUPPORT_COMPANY_ORIGIN: origin,
      SUPPORT_OPERATOR_ORIGIN: origin,
      SUPPORT_COMPANY_TOKEN: 'company.header.signature',
      SUPPORT_OPERATOR_TOKEN: 'operator.header.signature',
    };
  const request = (extra = {}) =>
    new Request('http://127.0.0.1:3001/api/support-preview/company', {
      method: 'POST',
      headers: {
        host: '127.0.0.1:3001',
        origin: 'http://127.0.0.1:3001',
        'x-preview-instance': id(99),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        grantId: id(100),
        action: 'approve',
        command: { operatorId: id(80), durationSeconds: 60, reason: 'Synthetic support' },
      }),
      ...extra,
    });
  try {
    assert.throws(() => supportPreviewConfiguration('company', { ...env, NODE_ENV: 'production' }));
    assert.equal(
      (await supportPreviewBoundary(request(), 'company', { ...env, SUPPORT_PREVIEW_MODE: '' }))
        .status,
      404,
    );
    const bad = request({
      headers: {
        host: '127.0.0.1:3001',
        origin: 'https://foreign.invalid',
        'x-preview-instance': id(99),
        'content-type': 'application/json',
      },
    });
    assert.equal((await supportPreviewBoundary(bad, 'company', env)).status, 502);
    assert.equal(seen.length, 0);
    const r = await supportPreviewBoundary(request(), 'company', env);
    assert.equal(r.status, 403);
    assert.doesNotMatch(await r.text(), /private upstream detail|signature/);
    assert.equal(seen[0].bearer, 'Bearer company.header.signature');
    assert.equal(seen[0].path, '/v1/company/support/' + id(100));
    assert.equal(JSON.parse(seen[0].body).durationSeconds, 60);
    const dir = new Request('http://127.0.0.1:3001/api/support-preview/operator', {
      headers: { host: '127.0.0.1:3001', 'x-preview-instance': id(99) },
    });
    await supportPreviewBoundary(dir, 'operator', env);
    assert.equal(seen[1].bearer, 'Bearer operator.header.signature');
    assert.equal(seen[1].path, '/v1/platform/tenants?limit=25');
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('operator BFF rechecks authority after buffering and withholds private counts on revoked, crossed or renewed authority', async () => {
  let mode = 'allow';
  const seen = [];
  const expiresAt = Date.now() + 60000;
  const payload = {
    policy: 'synthetic-platform-support-v1',
    validUntil: expiresAt,
    summary: {
      tenantId: id(1),
      grantId: id(100),
      auditId: id(200),
      listingCount: 54321,
      pendingReviewCount: 12345,
    },
  };
  const server = createServer((req, res) => {
    seen.push({ path: req.url, bearer: req.headers.authorization });
    res.setHeader('content-type', 'application/json');
    if (req.url === '/v1/platform/support/' + id(100)) {
      res.end(JSON.stringify(payload));
      return;
    }
    assert.equal(req.url, '/v1/platform/support/' + id(100) + '/authority');
    if (mode === 'revoke') {
      res.statusCode = 403;
      res.end('{"error":"PRIVATE_UPSTREAM_DETAIL"}');
      return;
    }
    const now = Date.now();
    const a = {
      policy: 'synthetic-platform-support-authority-v1',
      tenantId: id(1),
      grantId: id(100),
      validUntil: expiresAt,
      checkedAt: now,
      observedUntil: now + 10000,
    };
    if (mode === 'cross-company') a.tenantId = id(2);
    if (mode === 'cross-grant') a.grantId = id(101);
    if (mode === 'renew') a.validUntil++;
    if (mode === 'future') a.checkedAt = now + 1000;
    if (mode === 'private-field') a.privateFact = 'PRIVATE_UPSTREAM_DETAIL';
    res.end(JSON.stringify(a));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const env = {
    NODE_ENV: 'development',
    SUPPORT_PREVIEW_MODE: 'synthetic',
    SUPPORT_PREVIEW_INSTANCE: id(99),
    SUPPORT_OPERATOR_ORIGIN: origin,
    SUPPORT_OPERATOR_TOKEN: 'operator.header.signature',
  };
  const request = () =>
    new Request('http://127.0.0.1:3001/api/support-preview/operator?grant=' + id(100), {
      headers: { host: '127.0.0.1:3001', 'x-preview-instance': id(99) },
    });
  try {
    const ok = await supportPreviewBoundary(request(), 'operator', env);
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), payload);
    for (mode of ['revoke', 'cross-company', 'cross-grant', 'renew', 'future', 'private-field']) {
      const r = await supportPreviewBoundary(request(), 'operator', env);
      assert.equal(r.status, 403, mode);
      assert.doesNotMatch(
        await r.text(),
        /54321|12345|auditId|listingCount|PRIVATE_UPSTREAM_DETAIL|signature/,
      );
    }
    assert.equal(seen.length, 14);
    assert.ok(seen.every((v) => v.bearer === 'Bearer operator.header.signature'));
    assert.equal(seen.filter((v) => v.path.endsWith('/authority')).length, 7);
    assert.equal(
      seen.filter((v) => !v.path.endsWith('/authority')).length,
      7,
      'only one audited summary request per attempt',
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
