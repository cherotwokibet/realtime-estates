import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { startStaffPreview } from './staff-preview.mjs';
import { publishNativeGallery, publicGalleryImageUrl } from './public-gallery-fixture.mjs';
import { loadMobilePhoto } from '../../mobile/src/published-photos.ts';
import { readMobilePilotConfig } from '../../mobile/src/pilot-catalogue.ts';

const enabled =
  process.platform === 'linux' &&
  process.env.GITHUB_ACTIONS === 'true' &&
  process.env.REALTOR_LINUX_MEDIA_POLICY === 'owned-disposable-ci-v1';

for (const tenantSlug of ['realtime-estates', 'sample-homes']) {
  test(
    `actual Linux ${tenantSlug} upload, conversion, approval and anonymous gallery bytes stop on a signed pause`,
    { skip: !enabled, timeout: 120000 },
    async () => {
      const root = await mkdtemp(
        path.join(process.env.RUNNER_TEMP ?? tmpdir(), 'realtor-linux-gallery-'),
      );
      const preview = await startStaffPreview({
        port: 0,
        actor: 'admin',
        tenantSlug,
        nativeUploads: {
          mode: 'synthetic-linux-container-v1',
          rootDirectory: root,
          imageId: process.env.REALTOR_LINUX_MEDIA_IMAGE_ID,
        },
      });
      try {
        const { api, options, property } = await publishNativeGallery(preview);
        const config = readMobilePilotConfig(
          { mode: 'synthetic-public-pilot-v1', apiOrigin: preview.origin, allowLoopbackHttp: true },
          tenantSlug,
          true,
        );
        const output = [],
          evidence = path.join(process.env.RUNNER_TEMP, 'realtor-linux-photo-evidence');
        await mkdir(evidence, { recursive: true });
        for (let n = 0; n < 4; n++) {
          const url = publicGalleryImageUrl(preview, property, property.photos[n]);
          const response = await fetch(url);
          assert.equal(response.status, 200, await response.clone().text());
          assert.equal(response.headers.get('content-type'), 'image/webp');
          assert.match(response.headers.get('cache-control'), /no-store/);
          const bytes = Buffer.from(await response.arrayBuffer());
          const mobile = await loadMobilePhoto(config, property, n, new AbortController().signal);
          assert.equal(mobile.status, 'ready');
          assert.equal(mobile.uri, 'data:image/webp;base64,' + bytes.toString('base64'));
          const decoded = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
          assert.equal(decoded.info.width, 320 + n * 8);
          assert.equal(decoded.info.height, 240);
          const sha256 = createHash('sha256').update(bytes).digest('hex');
          output.push({
            index: n,
            sha256,
            bytes: bytes.length,
            width: decoded.info.width,
            height: decoded.info.height,
          });
          await writeFile(path.join(evidence, `${tenantSlug}-public-${n}.webp`), bytes, {
            flag: 'wx',
          });
          assert.equal(
            (await fetch(url, { headers: { Authorization: `Bearer ${preview.bearerToken}` } }))
              .status,
            400,
          );
        }
        assert.equal(new Set(output.map((x) => x.sha256)).size, 4);
        const current = await api.getStaffListingV2(property.id, options);
        const paused = await api.controlListingV2(
          {
            operationId: randomUUID(),
            kind: 'set_publication',
            listingId: property.id,
            expectedListingVersion: current.version,
            publicationStatus: 'paused',
          },
          options,
        );
        assert.equal(paused.decision.outcome, 'applied');
        assert.equal(
          (await api.listPropertiesV2({ limit: 100 })).items.some((p) => p.id === property.id),
          false,
        );
        const refused = await fetch(publicGalleryImageUrl(preview, property, property.photos[0]));
        assert.equal(refused.status, 404);
        assert.equal(
          (await loadMobilePhoto(config, property, 0, new AbortController().signal)).status,
          'unavailable',
        );
        assert.equal((await refused.text()).includes(root), false);
        await writeFile(
          path.join(evidence, `${tenantSlug}-public-gallery.json`),
          JSON.stringify(
            {
              sourceCommit: process.env.GITHUB_SHA,
              tenantSlug,
              listingId: property.id,
              nativeMode: 'synthetic-linux-container-v1',
              actualUploadConversionAttachReviewPublication: true,
              anonymousPublicImages: output,
              mobileAdapterByteIdentityVerified: true,
              signedPauseRemovedListingAndImage: true,
              refusedAfterPauseStatus: 404,
              androidScreenVerified: false,
              windowsAdapterChanged: false,
              providerVerified: false,
            },
            null,
            2,
          ) + '\n',
          { flag: 'wx' },
        );
      } finally {
        await preview.close();
      }
    },
  );
}
