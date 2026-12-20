/** Ordinary signed creation/upload/review. No accepted-media SQL seeding. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { publishNativeGallery } from '../apps/api/dev/public-gallery-fixture.mjs';

export async function createNativePilotGallery(preview, api, tenantSlug) {
  const listingId = randomUUID();
  const created = await api.createListingV2(
    {
      listingId,
      operationId: randomUUID(),
      slug: 'native-gallery-' + tenantSlug + '-' + listingId,
      content: {
        title: 'New fictional gallery studio ' + tenantSlug,
        description: 'A newly created synthetic studio with four actually processed images.',
        purpose: 'rent',
        propertyType: 'studio',
        currency: 'KES',
        amountMinor: 2000001,
        rentPeriod: 'month',
        bedrooms: 0,
        privateBathrooms: 1,
        country: 'KE',
        locality: 'Nairobi',
        publicPrecision: 'area',
        privateAddress: 'SYNTHETIC PRIVATE GALLERY ADDRESS',
        pricing: { declaration: 'complete', charges: [] },
        location: { county: 'Nairobi', town: 'Nairobi', area: 'Fictional gallery area' },
      },
    },
    { bearerToken: preview.enquiryStaff.agent.bearerToken },
  );
  assert.equal(created.outcome, 'created');
  const { property } = await publishNativeGallery(preview, {
    listingId,
    author: preview.enquiryStaff.agent.bearerToken,
    reviewer: preview.enquiryStaff.admin.bearerToken,
  });
  assert.equal(property.photos.length, 4);
  return property;
}
