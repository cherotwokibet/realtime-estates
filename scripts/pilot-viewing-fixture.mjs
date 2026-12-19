/** Actual signed HTTP/SQL fixture for the explicit synthetic viewing form rehearsal. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { RealtorApiClient } from '@realtor/api-client';
export async function preparePilotViewing(preview) {
  const api = new RealtorApiClient({
    baseUrl: preview.origin,
    allowLoopbackHttp: true,
    privacyNoticeVersion: 'synthetic-staff-notice-v1',
  });
  const agent = { bearerToken: preview.enquiryStaff.agent.bearerToken };
  const enquiryId = preview.enquiryFixtures.assigned;
  const enquiry = await api.getStaffEnquiryV2(enquiryId, agent);
  const page = await api.searchPropertiesV2({ purpose: 'rent', period: 'month' });
  assert(page.items.length, 'A current synthetic publication is required.');
  const listingId = page.items[0].id;
  const requested = await api.requestViewingV2(
    enquiryId,
    {
      operationId: randomUUID(),
      expectedEnquiryVersion: enquiry.version,
      listingId,
      preferredSlots: [],
      notes: 'Synthetic browser viewing rehearsal.',
    },
    agent,
  );
  const slot = {
    startAt: '2090-01-01T09:00:00.123Z',
    endAt: '2090-01-01T10:00:00.456Z',
    timeZone: 'Africa/Nairobi',
  };
  const proposed = await api.proposeViewingV2(
    enquiryId,
    requested.viewingId,
    { operationId: randomUUID(), expectedVersion: requested.result.version, slot },
    agent,
  );
  assert.equal(proposed.outcome, 'applied');
  const before = await api.getViewingV2(enquiryId, requested.viewingId, agent);
  assert.equal(before.schedule.status, 'proposed');
  assert.deepEqual(before.schedule.proposedSlot, slot);
  return {
    api,
    agent,
    enquiryId,
    viewingId: requested.viewingId,
    listingId,
    slot,
    proposed,
    before,
  };
}
