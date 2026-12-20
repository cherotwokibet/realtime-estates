/** Private stdin control is only for the disposable GitHub Android test runner. */
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { openNativePilotFixture } from './native-pilot-fixture.mjs';
assert(
  process.platform === 'linux' &&
    process.env.GITHUB_ACTIONS === 'true' &&
    process.env.REALTOR_ANDROID_PILOT_POLICY === 'owned-disposable-ci-v1',
);
assert.equal(process.argv.length, 3);
const actualGallery =
  process.env.REALTOR_ANDROID_NATIVE_GALLERY_MODE === 'owned-linux-publication-v1';
assert(process.env.REALTOR_ANDROID_NATIVE_GALLERY_MODE === undefined || actualGallery);
const fixture = await openNativePilotFixture(process.argv[2], 4101, {
  ...(actualGallery
    ? { nativeGallery: true, imageId: process.env.REALTOR_LINUX_MEDIA_IMAGE_ID }
    : {}),
  ...(process.env.REALTOR_ANDROID_CUSTOMER_PILOT_MODE === 'synthetic-mobile-customer-v1'
    ? { customerPilot: true }
    : {}),
});
console.log(
  JSON.stringify({
    ready: true,
    origin: fixture.origin,
    target: fixture.target,
    tenantSlug: fixture.tenantSlug,
  }),
);
const lines = createInterface({ input: process.stdin });
try {
  for await (const line of lines) {
    const command = JSON.parse(line);
    if (command.kind === 'state') console.log(JSON.stringify(await fixture.state()));
    else if (command.kind === 'release') {
      fixture.releaseReplies();
      console.log(JSON.stringify({ released: true }));
    } else if (command.kind === 'pause') {
      console.log(JSON.stringify(await fixture.pausePublication()));
    } else if (command.kind === 'close') break;
    else throw Error('Unknown owned fixture command.');
  }
} finally {
  lines.close();
  await fixture.close();
}
