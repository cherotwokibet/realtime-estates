/** Guest mobile path against the same published pilot listing and signed staff API. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { RealtorApiClient } from '../packages/api-client/dist/index.js';
import {
  readMobilePilotConfig,
  loadMobilePilotCatalogue,
  mobilePilotPhotoUrl,
} from '../apps/mobile/src/pilot-catalogue.ts';
import { prepareSyntheticMobileEnquiry } from '../apps/mobile/src/property-enquiry.ts';

export async function runMobilePilotViewing(preview, tenantSlug, property) {
  const config = readMobilePilotConfig(
    { mode: 'synthetic-public-pilot-v1', apiOrigin: preview.origin, allowLoopbackHttp: true },
    tenantSlug,
    true,
  );
  const page = await loadMobilePilotCatalogue(config, {
    purpose: 'rent',
    period: 'month',
    type: 'studio',
    min: '20000.01',
    max: '20000.01',
    beds: '0',
  });
  assert(page.items.some((p) => p.id === property.id));
  const image = await fetch(mobilePilotPhotoUrl(config, property, 0));
  assert.equal(image.status, 200);
  assert.match(image.headers.get('content-type'), /^image\/webp/);
  assert((await image.arrayBuffer()).byteLength > 0);
  let lost = false;
  const attempt = prepareSyntheticMobileEnquiry(
    config,
    property.id,
    'viewing',
    randomUUID(),
    async (url, options) => {
      const result = await fetch(url, options);
      if (!lost && options?.method === 'POST' && result.ok) {
        lost = true;
        await result.arrayBuffer();
        throw Error('Synthetic lost enquiry acknowledgement');
      }
      return result;
    },
  );
  await assert.rejects(attempt.submit());
  assert.equal(attempt.state.status, 'uncertain');
  const received = await attempt.retryOriginal();
  const api = new RealtorApiClient({
    baseUrl: preview.origin,
    allowLoopbackHttp: true,
    privacyNoticeVersion: 'synthetic-staff-notice-v1',
  });
  const admin = { bearerToken: preview.enquiryStaff.admin.bearerToken },
    agent = { bearerToken: preview.enquiryStaff.agent.bearerToken };
  const enquiry = await api.getStaffEnquiryV2(received.id, admin);
  assert.equal(enquiry.origin, 'mobile');
  assert.equal(enquiry.listingId, property.id);
  assert.deepEqual((await api.listViewingsV2(received.id, admin)).items, []);
  const assignment = await api.applyEnquiryOperationV2(
    received.id,
    {
      kind: 'assign',
      operationId: randomUUID(),
      expectedVersion: enquiry.version,
      assignedAgentId: preview.enquiryStaff.agent.actorId,
      status: null,
      nextActionAt: null,
      reason: null,
    },
    admin,
  );
  const requested = await api.requestViewingV2(
    received.id,
    {
      operationId: randomUUID(),
      expectedEnquiryVersion: assignment.result.version,
      listingId: property.id,
      preferredSlots: [],
      notes: 'Synthetic mobile pilot follow-up.',
    },
    agent,
  );
  const slot = {
    startAt: '2090-01-01T09:00:00.123Z',
    endAt: '2090-01-01T10:00:00.456Z',
    timeZone: 'Africa/Nairobi',
  };
  const proposed = await api.proposeViewingV2(
    received.id,
    requested.viewingId,
    { operationId: randomUUID(), expectedVersion: requested.result.version, slot },
    agent,
  );
  const confirmation = {
    operationId: randomUUID(),
    expectedVersion: proposed.result.version,
    slot,
    channel: 'phone',
    agreedAt: proposed.completedAt,
    notes: 'Synthetic explicit agreement; no actual phone call.',
  };
  const confirmed = await api.confirmViewingV2(
    received.id,
    requested.viewingId,
    confirmation,
    agent,
  );
  assert.deepEqual(
    await api.getViewingConfirmationReceiptV2(
      received.id,
      requested.viewingId,
      confirmation,
      agent,
    ),
    confirmed,
  );
  const read = await api.getViewingV2(received.id, requested.viewingId, admin);
  assert.equal(read.schedule.status, 'confirmed');
  assert.deepEqual(read.schedule.proposedSlot, slot);
  return {
    config,
    attempt,
    enquiryId: received.id,
    viewingId: requested.viewingId,
    listingId: property.id,
    slot,
    confirmed: true,
    lostAcknowledgementReconciled: true,
  };
}
