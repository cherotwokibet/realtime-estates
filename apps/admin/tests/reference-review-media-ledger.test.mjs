import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, writeFile, rm, unlink, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import {
  marker,
  ownedLedgerRoot,
  startRecoveryLedgerFixture as start,
} from '../../api/dev/recovery-ledger-preview.mjs';
import { startReferenceReviewMediaPreview as launch } from '../../../scripts/settings-recovery-preview.mjs';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
async function root(t) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'realtor-ledger490-')));
  await writeFile(join(directory, 'owner.txt'), marker, { flag: 'wx' });
  t.after(async () => {
    await ownedLedgerRoot(directory);
    await rm(directory, { recursive: true, force: false });
  });
  return directory;
}
const options = { reference: 'review-media', referenceAuthor: 'admin' };
const photo = (f, m, version = '4', headers = {}) =>
  fetch(f.origin + `/v2/staff/reviews/${id(100)}/1/media/${m}/preview`, {
    headers: {
      authorization: 'Bearer ' + f.bearerToken,
      'x-revision-version': version,
      ...headers,
    },
  });

test('stored reviewer policy requires explicit admin and refuses foreign modes before opening custody', async () => {
  for (const extra of [
    {},
    { referenceAuthor: 'agent' },
    { referenceAuthor: 'admin', policy: 'owned-reference-transition-rehearsal-v1' },
    { referenceAuthor: 'admin', referenceAssignment: 'other-agent' },
  ])
    await assert.rejects(() =>
      launch({
        policy: 'owned-reference-review-media-rehearsal-v1',
        root: 'missing',
        port: 49001,
        ...extra,
      }),
    );
});

test(
  'real durable synthetic image files cross signed HTTP and restricted SQL with exact bytes, version and current admin checks',
  { timeout: 120000 },
  async (t) => {
    const directory = await root(t);
    let f = await start({ root: directory, initialize: true, ...options });
    t.after(() => f?.close());
    const initial = await f.inspect();
    assert.equal(initial.photos.length, 4);
    assert.equal(initial.count, 1);
    for (const image of initial.photos) {
      const r = await photo(f, image.id);
      assert.equal(r.status, 200);
      assert.match(r.headers.get('cache-control'), /private.*no-store/);
      assert.equal(r.headers.get('content-type'), 'image/webp');
      const bytes = Buffer.from(await r.arrayBuffer());
      assert.equal(createHash('sha256').update(bytes).digest('hex'), image.sha256);
      assert.equal(bytes.length, image.bytes);
      const decoded = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
      assert.equal(decoded.info.width, 64);
      assert.equal(decoded.info.height, 48);
    }
    const path = f.origin + `/v2/staff/reviews/${id(100)}/1/media/${initial.photos[0].id}/preview`;
    assert.equal((await fetch(path, { headers: { 'x-revision-version': '4' } })).status, 401);
    assert.equal((await photo(f, initial.photos[0].id, '3')).status, 409);
    assert.equal((await photo(f, id(999999))).status, 404);
    assert.equal(f.writeRequests(), 0);
    assert.equal((await f.inspect()).receiptDigest, initial.receiptDigest);
    await f.setReviewMediaMembershipRole('customer');
    assert.equal((await photo(f, initial.photos[0].id)).status, 404);
    await f.setReviewMediaMembershipRole('admin');
    assert.equal((await photo(f, initial.photos[0].id)).status, 200);
    await f.close();
    f = null;
    await assert.rejects(
      () => start({ root: directory, reference: 'transition', referenceAuthor: 'admin' }),
      /cannot be adopted/,
    );
    f = await start({ root: directory, ...options, membershipRole: 'customer' });
    assert.equal((await photo(f, initial.photos[0].id)).status, 404);
    await f.close();
    f = null;
    f = await start({ root: directory, ...options, membershipRole: 'admin' });
    assert.equal((await photo(f, initial.photos[0].id)).status, 200);
    assert.equal((await f.inspect()).receiptDigest, initial.receiptDigest);
    assert.equal(f.writeRequests(), 0);
  },
);

test(
  'missing stored reviewer files and ordinary ledgers cannot be repaired or adopted on resume',
  { timeout: 120000 },
  async (t) => {
    const ordinary = await root(t);
    let f = await start({ root: ordinary, initialize: true });
    await f.close();
    await assert.rejects(() => start({ root: ordinary, ...options }));
    const directory = await root(t);
    f = await start({ root: directory, initialize: true, ...options });
    await f.close();
    await unlink(join(directory, 'owned-review-media.json'));
    await assert.rejects(() => start({ root: directory, ...options }));
    await assert.rejects(() => access(join(directory, 'owned-review-media.json')));
  },
);
