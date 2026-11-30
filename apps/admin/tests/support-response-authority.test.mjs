import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setTimeout as pause } from 'node:timers/promises';
import { supportPreviewBoundary } from '../dist/tests/lib/support-preview-server.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
// Controlled HTTP authority only: no hosted identity or SQL/concurrent-revocation claim.
for (const mode of [
  'stable',
  'role-denied',
  'actor-changed',
  'tenant-changed',
  'initial-expired',
  'aborted',
  'wrong-ledger-tenant',
]) {
  test(
    'buffered company support success is released only under current bounded authority: ' + mode,
    async () => {
      let reads = 0,
        writes = 0,
        release,
        held;
      const reached = new Promise((r) => (held = r)),
        initialTime = Date.now();
      const original = {
        grantId: id(100),
        tenantId: mode === 'wrong-ledger-tenant' ? id(2) : id(1),
        approverId: id(10),
        request: {
          operatorId: id(80),
          durationSeconds: 900,
          reason: 'PRIVATE_HELD_SUPPORT_CANARY',
        },
        approvedAt: initialTime,
        expiresAt: initialTime + 900000,
      };
      const server = createServer((req, res) => {
        req.resume();
        req.on('end', () => {
          assert.equal(req.headers.authorization, 'Bearer company.header.signature');
          if (req.url === '/v1/company/support-session') {
            reads++;
            if (reads > 1 && mode === 'role-denied') {
              res.writeHead(403, { 'content-type': 'application/json' });
              res.end('{"private":"ROLE_CANARY"}');
              return;
            }
            const now = Date.now();
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
              JSON.stringify({
                policy: 'synthetic-company-support-session-v1',
                tenantId: reads > 1 && mode === 'tenant-changed' ? id(2) : id(1),
                actorId: reads > 1 && mode === 'actor-changed' ? id(11) : id(10),
                checkedAt: now,
                expiresAt: now + (reads === 1 && mode === 'initial-expired' ? 200 : 14000),
              }),
            );
            return;
          }
          assert.equal(req.url, '/v1/company/support/' + id(100));
          writes++;
          release = () => {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
              JSON.stringify({
                policy: 'synthetic-company-support-v1',
                state: {
                  original,
                  current: { available: true, revokedAt: null, checkedAt: Date.now() },
                  audit: [],
                  auditTruncated: false,
                },
              }),
            );
          };
          held();
        });
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      const abort = new AbortController(),
        env = {
          NODE_ENV: 'development',
          SUPPORT_PREVIEW_MODE: 'synthetic',
          SUPPORT_PREVIEW_INSTANCE: id(99),
          SUPPORT_COMPANY_ORIGIN: 'http://127.0.0.1:' + server.address().port,
          SUPPORT_COMPANY_TOKEN: 'company.header.signature',
        };
      try {
        const pending = supportPreviewBoundary(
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
              command: original.request,
            }),
            signal: abort.signal,
          }),
          'company',
          env,
        );
        await Promise.race([
          reached,
          pause(3000).then(() => {
            throw Error('controlled upstream was not reached');
          }),
        ]);
        if (mode === 'initial-expired') await pause(240);
        if (mode === 'aborted') abort.abort();
        release();
        const response = await pending,
          body = await response.text();
        assert.equal(writes, 1, 'no retry or replacement write');
        if (mode === 'stable') {
          assert.equal(response.status, 200);
          assert.deepEqual(JSON.parse(body).state.original, original);
          assert.equal(reads, 2);
        } else {
          assert.equal(response.status, mode === 'aborted' ? 502 : 403);
          assert.doesNotMatch(body, /PRIVATE_HELD|ROLE_CANARY|signature|expiresAt|approverId/);
          assert.match(body, /READ_ORIGINAL_BEFORE_RETRY/);
        }
        assert.equal(response.headers.get('cache-control'), 'private, no-store');
      } finally {
        server.closeAllConnections();
        await new Promise((r) => server.close(r));
      }
    },
  );
}
