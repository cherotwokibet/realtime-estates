/** Anonymous guest bridge with a separate explicit synthetic customer extension. */
import { routePilotCustomerRequest } from './native-pilot-customer-bridge.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createNativePilotGallery } from './native-pilot-gallery-fixture.mjs';
import { publicGalleryImageUrl } from '../apps/api/dev/public-gallery-fixture.mjs';
import { startStaffPreview } from '../apps/api/dev/staff-preview.mjs';
import { RealtorApiClient } from '@realtor/api-client';

export async function openNativePilotFixture(tenantSlug, port = 4101, options = {}) {
  assert(process.env.NODE_ENV !== 'production');
  assert(['realtime-estates', 'sample-homes'].includes(tenantSlug));
  assert(Number.isInteger(port) && port >= 0 && port <= 65535);
  const nativeGallery = options.nativeGallery === true;
  const customerPilot = options.customerPilot === true;
  assert.deepEqual(Object.keys(options).sort(), [
    ...(customerPilot ? ['customerPilot'] : []),
    ...(nativeGallery ? ['imageId', 'nativeGallery'] : []),
  ]);
  if (customerPilot)
    assert(
      process.platform === 'linux' &&
        process.env.GITHUB_ACTIONS === 'true' &&
        process.env.REALTOR_ANDROID_CUSTOMER_PILOT_MODE === 'synthetic-mobile-customer-v1',
    );
  if (nativeGallery)
    assert(
      process.platform === 'linux' &&
        process.env.GITHUB_ACTIONS === 'true' &&
        process.env.REALTOR_LINUX_MEDIA_POLICY === 'owned-disposable-ci-v1',
    );
  const root = nativeGallery ? await mkdtemp(path.join(tmpdir(), 'realtor-native-gallery-')) : null;
  const preview = await startStaffPreview({
    port: 0,
    tenantSlug,
    enquiryPreview: 'synthetic-v1',
    enquiryCatalogue: 'synthetic-v1',
    ...(customerPilot ? { customerPilotMode: 'synthetic-mobile-customer-v1' } : {}),
    ...(nativeGallery
      ? {
          journeyFixture: 'web-admin-pilot-v1',
          nativeUploads: {
            mode: 'synthetic-linux-container-v1',
            rootDirectory: root,
            imageId: options.imageId,
          },
        }
      : {}),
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
  const searchResults = [];
  const refusedEnquiries = [];
  const refusedPhotoRequests = [];
  const photoReads = [],
    capturedPhotos = new Set();
  let originalBody;
  let target;
  if (nativeGallery) {
    // The compatible real-media fixture deliberately starts without fabricated
    // published catalogue rows. Create and approve before selecting the target.
    target = await createNativePilotGallery(preview, api, tenantSlug);
  } else {
    const page = await api.searchPropertiesV2({ purpose: 'rent', period: 'month', beds: '0' });
    assert(page.items.length);
    target = page.items[0];
  }
  const photoPaths = nativeGallery
    ? target.photos.map((photo) => new URL(publicGalleryImageUrl(preview, target, photo)).pathname)
    : [];
  async function nativeEnquiryCount() {
    const queue = await api.listStaffEnquiriesV2({ ...admin, limit: 50 });
    assert.equal(queue.truncated, false, 'The disposable fixture queue must be complete.');
    return queue.items.filter((item) => item.listingId === target.id && item.origin === 'mobile')
      .length;
  }
  const initialNativeEnquiries = await nativeEnquiryCount();
  const amount = BigInt(target.amountMinor);
  const publicTarget = {
    id: target.id,
    title: target.title,
    price: `${amount / 100n}.${String(amount % 100n).padStart(2, '0')}`,
    bedrooms: target.bedrooms,
    photoCount: target.photos.length,
    photoAlts: target.photos.map((p) => p.alt),
    actualGallery: nativeGallery,
    linuxMediaImageId: nativeGallery ? options.imageId : null,
  };
  const server = createServer(async (request, response) => {
    try {
      if (customerPilot && (await routePilotCustomerRequest(request, response, preview.origin)))
        return;
      const raw = request.url ?? '';
      const url = new URL(raw, 'http://127.0.0.1');
      const search = request.method === 'GET' && url.pathname === '/v2/properties/search';
      const enquiry = request.method === 'POST' && url.pathname === '/v1/enquiries';
      const photo =
        nativeGallery &&
        request.method === 'GET' &&
        url.search === '' &&
        photoPaths.includes(url.pathname);
      if (
        !raw.startsWith('/') ||
        raw.startsWith('//') ||
        url.origin !== 'http://127.0.0.1' ||
        request.headers.authorization ||
        !(search || enquiry || photo)
      ) {
        if (
          request.method === 'GET' &&
          /^\/v2\/public\/listings\/[^/]+\/revisions\/[^/]+\/photos\/[^/]+\/[^/]+\.webp$/.test(
            url.pathname,
          )
        )
          refusedPhotoRequests.push(url.pathname);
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
      const headers = photo ? { accept: 'image/webp' } : { 'content-type': 'application/json' };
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
      if (photo) {
        assert(bytes.length <= 10485760);
        const hash =
          upstream.status === 200 ? createHash('sha256').update(bytes).digest('hex') : null;
        photoReads.push({
          path: url.pathname,
          status: upstream.status,
          bytes: bytes.length,
          sha256: hash,
        });
        if (upstream.status === 200 && !capturedPhotos.has(url.pathname)) {
          assert.equal(upstream.headers.get('content-type'), 'image/webp');
          await writeFile(
            path.join(
              process.env.RUNNER_TEMP,
              'realtor-native-pilot-evidence',
              `${tenantSlug}-public-gallery-${photoPaths.indexOf(url.pathname)}.webp`,
            ),
            bytes,
            { flag: 'wx' },
          );
          capturedPhotos.add(url.pathname);
        }
      }
      if (search && upstream.ok) {
        const result = JSON.parse(bytes.toString('utf8'));
        assert(Array.isArray(result.items));
        searchResults.push(result.items.map((item) => item.id));
      }
      if (enquiry && !upstream.ok) refusedEnquiries.push(upstream.status);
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
        'Content-Length': String(bytes.length),
        'X-Content-Type-Options': 'nosniff',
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
    async pausePublication() {
      const current = await api.getStaffListingV2(target.id, admin);
      assert.equal(current.publicationStatus, 'published');
      const receipt = await api.controlListingV2(
        {
          operationId: randomUUID(),
          kind: 'set_publication',
          listingId: target.id,
          expectedListingVersion: current.version,
          publicationStatus: 'paused',
        },
        admin,
      );
      assert.equal(receipt.decision.outcome, 'applied');
      const paused = await api.getStaffListingV2(target.id, admin);
      assert.equal(paused.publicationStatus, 'paused');
      let publicPhotoRefusedAfterPause = false;
      if (nativeGallery) {
        const refused = await fetch(origin + photoPaths[0]);
        assert.equal(refused.status, 404);
        publicPhotoRefusedAfterPause = true;
      }
      return {
        paused: true,
        listingId: target.id,
        listingVersion: paused.version,
        publicPhotoRefusedAfterPause,
      };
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
        searchCount: searches.length,
        lastSearchResultIds: searchResults.at(-1) ?? null,
        publicationStatus: (await api.getStaffListingV2(target.id, admin)).publicationStatus,
        refusedEnquiryStatuses: [...refusedEnquiries],
        refusedPhotoRequests: [...refusedPhotoRequests],
        photoReads: [...photoReads],
        actualGallery: nativeGallery,
        addedNativeEnquiries: (await nativeEnquiryCount()) - initialNativeEnquiries,
      };
    },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await preview.close();
    },
  };
}
