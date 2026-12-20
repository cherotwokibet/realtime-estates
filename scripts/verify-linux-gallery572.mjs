/** Independently decode original public HTTP artifact bytes; no new API/device run. */
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import sharp from 'sharp';
const e = new URL('../docs/evidence/', import.meta.url);
const read = (name) => readFile(new URL(name, e));
const json = async (name) => JSON.parse(await read(name));
const hash = (b) => createHash('sha256').update(b).digest('hex');
const artifact = await json('linux572-http-artifact.json');
const zip = await read('linux572-http.zip');
assert.equal(zip.length, artifact.size_in_bytes);
assert.equal(hash(zip), artifact.digest.replace('sha256:', ''));
const run = await json('linux572-http-run.json');
assert(run.jobs.length > 0 && run.jobs.every((j) => j.conclusion === 'success'));
const image = await json('linux572-http-image-inspection.json');
assert.equal(image.length, 1);
assert.equal(image[0].Os, 'linux');
assert.equal(image[0].Architecture, 'amd64');
assert(image[0].RepoDigests.some((d) => /^node@sha256:[a-f0-9]{64}$/.test(d)));
const worker = await json('linux572-http-proof.json');
assert.equal(worker.sourceCommit, artifact.workflow_run.head_sha);
assert.equal(worker.realConversions.length, 4);
assert(
  worker.independentDecodeVerified &&
    !worker.sqlPublicationVerified &&
    !worker.androidGalleryVerified,
);
for (const r of worker.realConversions) {
  assert.equal(r.outcome.state, 'exited');
  assert.equal(r.outcome.termination, 'container_stopped');
  assert.equal(r.outcome.imageId, image[0].Id);
  assert.equal(r.outcome.observed.running, false);
  assert.equal(r.outcome.observed.pid, 0);
  assert.equal(r.outcome.observedRestrictions.networkMode, 'none');
  assert.equal(r.outcome.observedRestrictions.readOnlyRoot, true);
  assert.equal(r.outcome.observedRestrictions.memoryBytes, 268435456);
  assert.equal(r.outcome.observedRestrictions.memoryAndSwapBytes, 268435456);
  assert.equal(r.outcome.observedRestrictions.tasks, 32);
  assert.equal(r.outcome.observedRestrictions.privileged, false);
  assert(r.outcome.observedRestrictions.droppedCapabilities.includes('ALL'));
  assert(r.outcome.observedRestrictions.securityOptions.includes('no-new-privileges'));
}
const companies = [];
for (const company of ['realtime-estates', 'sample-homes']) {
  const proof = await json(`linux572-http-${company}-public-gallery.json`);
  assert.equal(proof.sourceCommit, artifact.workflow_run.head_sha);
  assert.equal(proof.tenantSlug, company);
  assert(
    proof.actualUploadConversionAttachReviewPublication &&
      proof.mobileAdapterByteIdentityVerified &&
      proof.signedPauseRemovedListingAndImage,
  );
  assert.equal(proof.refusedAfterPauseStatus, 404);
  assert(!proof.androidScreenVerified && !proof.providerVerified);
  assert.equal(proof.anonymousPublicImages.length, 4);
  for (const item of proof.anonymousPublicImages) {
    const bytes = await read(`linux572-http-${company}-public-${item.index}.webp`);
    assert.equal(hash(bytes), item.sha256);
    assert.equal(bytes.length, item.bytes);
    const metadata = await sharp(bytes).metadata();
    const decoded = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
    assert.equal(metadata.format, 'webp');
    assert.equal(metadata.exif, undefined);
    assert.equal(decoded.info.width, 320 + item.index * 8);
    assert.equal(decoded.info.height, 240);
    assert(decoded.data.length > 0);
  }
  companies.push(proof);
}
const result = {
  checkpoint: 572,
  verifiedAtUtc: new Date().toISOString(),
  sourceCommit: artifact.workflow_run.head_sha,
  runId: 50628092645,
  artifact,
  immutableImageId: image[0].Id,
  officialImageRepoDigests: image[0].RepoDigests,
  realStandaloneConversions: 4,
  actualSignedPublicationPipelines: 2,
  independentPublicWebpDecodes: 8,
  companies,
  androidGalleryVerified: false,
  managedProviderVerified: false,
  acceptedTasks: 59,
  totalTasks: 97,
  acceptedLaunchGates: 0,
  billingChanged: false,
};
await writeFile(
  new URL('2026-12-20-linux572-http.json', e),
  JSON.stringify(result, null, 2) + '\n',
);
console.log(
  JSON.stringify({
    actualSignedPublications: 2,
    publicWebpDecodes: 8,
    imageId: image[0].Id,
    androidGalleryVerified: false,
  }),
);
