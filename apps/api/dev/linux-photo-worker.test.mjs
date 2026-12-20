import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, readdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { syntheticGalleryPng } from '../../../packages/media/tests/fixtures.mjs';
import { createLinuxPhotoWorker } from './linux-photo-worker.mjs';

const enabled =
  process.platform === 'linux' &&
  process.env.GITHUB_ACTIONS === 'true' &&
  process.env.REALTOR_LINUX_MEDIA_POLICY === 'owned-disposable-ci-v1';
const actual = { skip: !enabled, timeout: 120000 };
const sourceDirectory = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');
const digest = (b) => createHash('sha256').update(b).digest('hex');

test(
  'Linux codec worker cannot enable itself outside its explicit owned disposable CI policy',
  { skip: enabled },
  async () => {
    let getters = 0;
    await assert.rejects(
      createLinuxPhotoWorker({
        get sourceDirectory() {
          getters++;
          throw Error();
        },
      }),
      /INVALID_CONFIGURATION/,
    );
    assert.equal(getters, 0);
  },
);

async function fixture() {
  const root = await mkdtemp(
    path.join(process.env.RUNNER_TEMP ?? tmpdir(), 'realtor-linux-codec-'),
  );
  const attemptParent = path.join(root, 'attempts');
  await mkdir(attemptParent, { mode: 0o700 });
  const worker = await createLinuxPhotoWorker({
    sourceDirectory,
    attemptParent,
    imageId: process.env.REALTOR_LINUX_MEDIA_IMAGE_ID,
  });
  async function attempt(input) {
    const directoryName = randomUUID(),
      location = path.join(attemptParent, directoryName);
    await mkdir(location, { mode: 0o700 });
    await writeFile(path.join(location, 'source.input'), input, { flag: 'wx', mode: 0o600 });
    return { directoryName, location };
  }
  return { root, attemptParent, worker, attempt };
}

test(
  'actual Linux isolated photo codec converts four owned PNGs into independently decoded WebP bytes',
  actual,
  async () => {
    const f = await fixture(),
      results = [];
    try {
      for (let n = 0; n < 4; n++) {
        const input = syntheticGalleryPng(n),
          a = await f.attempt(input);
        const outcome = await f.worker.run({ directoryName: a.directoryName, timeoutMs: 10000 });
        assert.equal(outcome.state, 'exited', JSON.stringify(outcome));
        assert.equal(outcome.termination, 'container_stopped');
        assert.equal(outcome.exitCode, 0);
        assert.equal(outcome.observed.running, false);
        assert.equal(outcome.observed.pid, 0);
        assert.equal(outcome.observedRestrictions.networkMode, 'none');
        assert.equal(outcome.observedRestrictions.readOnlyRoot, true);
        assert.equal(outcome.observedRestrictions.memoryBytes, 268435456);
        assert.equal(outcome.observedRestrictions.tasks, 32);
        const bytes = await readFile(path.join(a.location, 'converted.webp'));
        const manifest = JSON.parse(await readFile(path.join(a.location, 'manifest.json'), 'utf8'));
        assert.equal(manifest.inputSha256, digest(input));
        assert.equal(manifest.sha256, digest(bytes));
        assert.equal(manifest.bytes, bytes.length);
        const decoded = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
        assert.equal(decoded.info.width, manifest.width);
        assert.equal(decoded.info.height, manifest.height);
        assert(decoded.data.length > 0);
        assert.deepEqual((await readdir(a.location)).sort(), [
          'converted.webp',
          'manifest.json',
          'source.input',
        ]);
        await assert.rejects(
          f.worker.run({ directoryName: a.directoryName, timeoutMs: 10000 }),
          /INVALID_REQUEST/,
        );
        results.push({
          fixture: n,
          inputSha256: digest(input),
          outputSha256: digest(bytes),
          outputBytes: bytes.length,
          manifest,
          outcome,
        });
      }
      const evidence = path.join(process.env.RUNNER_TEMP, 'realtor-linux-photo-evidence');
      await mkdir(evidence, { recursive: true });
      await writeFile(
        path.join(evidence, 'proof.json'),
        JSON.stringify(
          {
            sourceCommit: process.env.GITHUB_SHA,
            policy: f.worker.policy,
            root: f.root,
            realConversions: results,
            independentDecodeVerified: true,
            sqlPublicationVerified: false,
            androidGalleryVerified: false,
            windowsAdapterChanged: false,
            providerVerified: false,
            productionVerified: false,
          },
          null,
          2,
        ) + '\n',
        { flag: 'wx' },
      );
      console.log(
        JSON.stringify({
          realLinuxConversions: results.length,
          independentDecodeVerified: true,
          imageId: f.worker.imageId,
          root: f.root,
        }),
      );
    } finally {
      await f.worker.close();
    }
  },
);

test(
  'actual Linux codec retains a corrupt attempt, confirms deadline termination and refuses pre-cancelled work',
  actual,
  async () => {
    const f = await fixture();
    try {
      const corrupt = await f.attempt(Buffer.from('not an image'));
      const failed = await f.worker.run({ directoryName: corrupt.directoryName, timeoutMs: 10000 });
      assert.equal(failed.state, 'failed', JSON.stringify(failed));
      assert.equal(failed.termination, 'container_stopped');
      assert.notEqual(failed.exitCode, 0);
      assert.deepEqual(await readdir(corrupt.location), ['source.input']);
      const slow = await f.attempt(syntheticGalleryPng(0));
      const timed = await f.worker.run({ directoryName: slow.directoryName, timeoutMs: 1 });
      assert.equal(timed.state, 'timed_out', JSON.stringify(timed));
      assert.equal(timed.termination, 'container_stopped');
      assert.equal(timed.observed.pid, 0);
      const abandoned = await f.attempt(syntheticGalleryPng(1)),
        controller = new AbortController();
      controller.abort();
      const cancelled = await f.worker.run(
        { directoryName: abandoned.directoryName, timeoutMs: 10000 },
        { signal: controller.signal },
      );
      assert.equal(cancelled.state, 'cancelled');
      assert.equal(cancelled.termination, 'not_started');
      assert.equal(cancelled.containerId, null);
      const evidence = path.join(process.env.RUNNER_TEMP, 'realtor-linux-photo-evidence');
      await mkdir(evidence, { recursive: true });
      await writeFile(
        path.join(evidence, 'failure-and-cancellation.json'),
        JSON.stringify({ failed, timed, cancelled, retainedRoot: f.root }, null, 2) + '\n',
        { flag: 'wx' },
      );
    } finally {
      await f.worker.close();
    }
  },
);

test(
  'Linux worker refuses traversal, aliases, changed input shape and parallel dispatch before executing another codec',
  actual,
  async () => {
    const f = await fixture();
    try {
      for (const bad of [
        { directoryName: '../elsewhere', timeoutMs: 10000 },
        { directoryName: randomUUID(), timeoutMs: 10001 },
        { directoryName: randomUUID(), timeoutMs: 10000, executable: '/bin/sh' },
      ])
        await assert.rejects(f.worker.run(bad));
      const a = await f.attempt(syntheticGalleryPng(0));
      const alias = randomUUID();
      await symlink(a.location, path.join(f.attemptParent, alias));
      await assert.rejects(f.worker.run({ directoryName: alias, timeoutMs: 10000 }));
      const pending = f.worker.run({ directoryName: a.directoryName, timeoutMs: 10000 });
      await assert.rejects(
        f.worker.run({ directoryName: randomUUID(), timeoutMs: 10000 }),
        /UNAVAILABLE/,
      );
      assert.equal((await pending).state, 'exited');
    } finally {
      await f.worker.close();
    }
  },
);
