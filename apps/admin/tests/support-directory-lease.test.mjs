import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setTimeout as pause } from 'node:timers/promises';
import { supportPreviewBoundary } from '../dist/tests/lib/support-preview-server.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
// Controlled HTTP body timing, not a signed identity/database acceptance claim.
for (const mode of ['current', 'expired-body', 'legacy-unbounded'])
  test('operator directory BFF releases only a current bounded projection: ' + mode, async () => {
    const server = createServer(async (req, res) => {
      assert.equal(req.url, '/v1/platform/tenants?limit=25');
      assert.equal(req.headers.authorization, 'Bearer operator.header.signature');
      const now = Date.now();
      const body = {
        policy: 'synthetic-platform-directory-lease-v1',
        items: [
          {
            tenantId: id(1),
            slug: 'synthetic',
            displayName: 'PRIVATE_DIRECTORY_CANARY',
            enabled: true,
          },
        ],
        after: null,
        limit: 25,
        checkedAt: now,
        validUntil: now + (mode === 'expired-body' ? 100 : 15000),
      };
      if (mode === 'legacy-unbounded') {
        body.policy = 'synthetic-platform-directory-v1';
        delete body.checkedAt;
        delete body.validUntil;
      }
      if (mode === 'expired-body') await pause(250);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      const env = {
        NODE_ENV: 'development',
        SUPPORT_PREVIEW_MODE: 'synthetic',
        SUPPORT_PREVIEW_INSTANCE: id(99),
        SUPPORT_OPERATOR_ORIGIN: 'http://127.0.0.1:' + server.address().port,
        SUPPORT_OPERATOR_TOKEN: 'operator.header.signature',
      };
      const request = new Request('http://127.0.0.1:3001/api/support-preview/operator', {
        headers: { host: '127.0.0.1:3001', 'x-preview-instance': id(99) },
      });
      const response = await supportPreviewBoundary(request, 'operator', env);
      assert.equal(response.status, mode === 'current' ? 200 : 502);
      const text = await response.text();
      if (mode === 'current') {
        assert.match(text, /PRIVATE_DIRECTORY_CANARY/);
        assert.equal(response.headers.get('cache-control'), 'private, no-store');
      } else assert.doesNotMatch(text, /PRIVATE_DIRECTORY_CANARY|signature|tenantId/);
    } finally {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
  });
