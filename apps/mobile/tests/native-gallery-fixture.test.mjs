import test from 'node:test';
import assert from 'node:assert/strict';
import { openNativePilotFixture } from '../../../scripts/native-pilot-fixture.mjs';
const enabled =
  process.platform === 'linux' &&
  process.env.GITHUB_ACTIONS === 'true' &&
  process.env.REALTOR_LINUX_MEDIA_POLICY === 'owned-disposable-ci-v1';
for (const company of ['realtime-estates', 'sample-homes']) {
  test(
    `real native ${company} backend creates and publishes its actual four-photo studio before Android starts`,
    { skip: !enabled, timeout: 120000 },
    async () => {
      const fixture = await openNativePilotFixture(company, 0, {
        nativeGallery: true,
        imageId: process.env.REALTOR_LINUX_MEDIA_IMAGE_ID,
      });
      try {
        assert.equal(fixture.target.actualGallery, true);
        assert.equal(fixture.target.photoCount, 4);
        assert.equal(fixture.target.price, '20000.01');
        assert.equal(fixture.target.bedrooms, 0);
        const response = await fetch(
          fixture.origin +
            '/v2/properties/search?purpose=rent&period=month&beds=0&min=20000.01&max=20000.01',
        );
        assert.equal(response.status, 200);
        const page = await response.json();
        assert(page.items.some((p) => p.id === fixture.target.id));
        const state = await fixture.state();
        assert.equal(state.publicationStatus, 'published');
        assert.equal(state.addedNativeEnquiries, 0);
        assert.equal(state.photoReads.length, 0);
        assert.equal((await fetch(fixture.origin + '/v2/staff/listings')).status, 403);
      } finally {
        await fixture.close();
      }
    },
  );
}
