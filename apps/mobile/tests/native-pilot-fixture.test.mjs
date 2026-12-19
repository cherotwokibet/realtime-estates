import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openNativePilotFixture } from '../../../scripts/native-pilot-fixture.mjs';
import { prepareSyntheticMobileEnquiry } from '../src/property-enquiry.ts';
import { loadMobilePilotCatalogue } from '../dist/tests/src/pilot-catalogue.js';

test('native rehearsal guest bridge holds committed replies until restored and preserves the original mobile enquiry in both actual signed SQL company contexts', async () => {
  for (const company of ['realtime-estates', 'sample-homes']) {
    const fixture = await openNativePilotFixture(company, 0);
    try {
      const config = {
        mode: 'synthetic-public-pilot-v1',
        tenantSlug: company,
        apiOrigin: fixture.origin,
        allowLoopbackHttp: true,
      };
      const page = await loadMobilePilotCatalogue(config, {
        purpose: 'rent',
        period: 'month',
        beds: '0',
        min: fixture.target.price,
        max: fixture.target.price,
      });
      assert(page.items.some((x) => x.id === fixture.target.id));
      assert.equal((await fetch(fixture.origin + '/v2/staff/enquiries')).status, 403);
      assert.equal(
        (
          await fetch(fixture.origin + '/v2/properties/search', {
            headers: { authorization: 'Bearer synthetic-refused' },
          })
        ).status,
        403,
      );
      const attempt = prepareSyntheticMobileEnquiry(
        config,
        fixture.target.id,
        'viewing',
        randomUUID(),
        fetch,
      );
      await assert.rejects(attempt.submit());
      assert.equal(attempt.state.status, 'uncertain');
      await assert.rejects(attempt.retryOriginal());
      fixture.releaseReplies();
      const receipt = await attempt.retryOriginal();
      const state = await fixture.state();
      assert.equal(state.submittedAttempts, 3);
      assert.equal(state.distinctOperationKeys, 1);
      assert.equal(state.distinctReceipts, 1);
      assert.equal(state.enquiry.id, receipt.id);
      assert.equal(state.enquiry.listingId, fixture.target.id);
      assert.equal(state.enquiry.origin, 'mobile');
      assert.equal(state.enquiry.version, '1');
      assert.equal(state.viewingCount, 0);
    } finally {
      await fixture.close();
    }
  }
});
