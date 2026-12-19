/** Guest-only fault bridge over the maintained signed HTTP/SQL synthetic preview. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { startStaffPreview } from '../apps/api/dev/staff-preview.mjs';
import { RealtorApiClient } from '@realtor/api-client';

export async function openNativePilotFixture(tenantSlug, port = 4101) {
  assert(process.env.NODE_ENV !== 'production');
  assert(['realtime-estates', 'sample-homes'].includes(tenantSlug));
  assert(Number.isInteger(port) && port >= 0 && port <= 65535);
  const preview = await startStaffPreview({
    port: 0,
    tenantSlug,
    enquiryPreview: 'synthetic-v1',
    enquiryCatalogue: 'synthetic-v1',
  });
  const api = new RealtorApiClient({
    baseUrl: preview.origin,
    allowLoopbackHttp: true,
    privacyNoticeVersion: 'synthetic-staff-notice-v1',
  });
  const admin = { bearerToken: preview.enquiryStaff.admin.bearerToken };
  let lost = false;
  let repliesReleased = false;
  const attempts = [],
    receipts = new Set();
  const searches = [];
  let originalBody;
  const page = await api.searchPropertiesV2({ purpose: 'rent', period: 'month', beds: '0' });
  assert(page.items.length);
  const target = page.items[0];
  const amount = BigInt(target.amountMinor);
  const publicTarget = {
    id: target.id,
    title: target.title,
    price: `${amount / 100n}.${String(amount % 100n).padStart(2, '0')}`,
    bedrooms: target.bedrooms,
  };
  const server = createServer(async (request, response) => {
    try {
      const raw = request.url ?? '';
      const url = new URL(raw, 'http://127.0.0.1');
      const search = request.method === 'GET' && url.pathname === '/v2/properties/search';
      const enquiry = request.method === 'POST' && url.pathname === '/v1/enquiries';
      if (
        !raw.startsWith('/') ||
        raw.startsWith('//') ||
        url.origin !== 'http://127.0.0.1' ||
        request.headers.authorization ||
        !(search || enquiry)
      ) {
        response.writeHead(403, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        });
        response.end('{}');
        return;
      }
      const chunks = [];
      let length = 0;
      for await (const chunk of request) {
        length += chunk.length;
        if (length > 16384) throw Error('Fixture request too large.');
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      if (search) searches.push(Object.fromEntries(url.searchParams));
      const headers = { 'content-type': 'application/json' };
      if (enquiry) {
        const key = request.headers['idempotency-key'];
        assert.equal(typeof key, 'string');
        const captured = JSON.parse(body.toString('utf8'));
        if (originalBody === undefined) originalBody = captured;
        else
          assert.deepEqual(
            captured,
            originalBody,
            'Only the original native enquiry can be replayed.',
          );
        attempts.push(key);
        headers['idempotency-key'] = key;
      }
      const upstream = await fetch(preview.origin + url.pathname + url.search, {
        method: request.method,
        headers,
        ...(enquiry ? { body } : {}),
      });
      const bytes = Buffer.from(await upstream.arrayBuffer());
      if (enquiry && upstream.ok) {
        const receipt = JSON.parse(bytes.toString('utf8'));
        assert.match(receipt.id, /^[0-9a-f-]{36}$/);
        receipts.add(receipt.id);
        if (!repliesReleased) {
          lost = true;
          response.destroy();
          return;
        }
      }
      response.writeHead(upstream.status, {
        'Content-Type': upstream.headers.get('content-type') ?? 'application/json',
        'Cache-Control': 'no-store',
      });
      response.end(bytes);
    } catch {
      if (!response.destroyed) {
        response.writeHead(500, { 'Cache-Control': 'no-store' });
        response.end('{}');
      }
    }
  });
  try {
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
  } catch (error) {
    await preview.close();
    throw error;
  }
  const origin = 'http://127.0.0.1:' + server.address().port;
  return {
    origin,
    target: publicTarget,
    tenantSlug,
    releaseReplies() {
      repliesReleased = true;
    },
    async state() {
      const ids = [...receipts];
      const detail = ids.length === 1 ? await api.getStaffEnquiryV2(ids[0], admin) : null;
      const viewings = detail ? await api.listViewingsV2(detail.id, admin) : null;
      return {
        submittedAttempts: attempts.length,
        distinctOperationKeys: new Set(attempts).size,
        distinctReceipts: ids.length,
        firstReplyLostAfterCommit: lost,
        enquiry: detail
          ? {
              id: detail.id,
              listingId: detail.listingId,
              origin: detail.origin,
              version: detail.version,
            }
          : null,
        viewingCount: viewings?.items.length ?? 0,
        lastSearch: searches.at(-1) ?? null,
      };
    },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await preview.close();
    },
  };
}
