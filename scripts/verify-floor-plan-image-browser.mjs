/** Owned Windows rehearsal. Real supervised floor-plan preparation; seeded property/photo metadata. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { mkdtemp, mkdir, access, readFile, readdir, lstat, unlink, rmdir } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import { startStaffPreview } from '../apps/api/dev/staff-preview.mjs';
import { RealtorApiClient } from '@realtor/api-client';
import { normalizeStaffDraftContentV2 } from '@realtor/domain';
import { syntheticPng } from '../packages/media/tests/fixtures.mjs';
assert.equal(
  process.platform,
  'win32',
  'Supervised Windows fixture required; no silent native skip.',
);
const revocation = process.argv[2] === '--membership-revocation';
assert.ok(process.argv.length === 2 || (process.argv.length === 3 && revocation));
assert.ok(process.env.REALTOR_TEST_POWERSHELL, 'Explicit installed PowerShell required.');
await access(process.env.REALTOR_TEST_POWERSHELL);
const sourceRoot = fileURLToPath(new URL('..', import.meta.url));
const root = await mkdtemp(
  join(tmpdir(), revocation ? 'realtor-floor-browser552-' : 'realtor-floor-browser551-'),
);
let fixture,
  next,
  chrome,
  socket,
  session,
  serial = 0,
  origin,
  relay,
  apiOrigin;
let armed = false,
  held = null,
  releaseHeld = () => {};
const pending = new Map(),
  checks = [],
  wire = [],
  mutations = [],
  revocationEvidence = [];
async function until(fn, label, ms = 45000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error('Timed out: ' + label);
}
async function port() {
  const s = createServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}
async function stop(child) {
  if (!child || child.exitCode !== null) return;
  const done = once(child, 'exit').catch(() => {});
  child.kill();
  await done;
}
async function startNext(actor, p) {
  await stop(next);
  next = spawn(
    process.execPath,
    [
      join(sourceRoot, 'node_modules/next/dist/bin/next'),
      'start',
      join(sourceRoot, 'apps/admin'),
      '-p',
      String(p),
      '-H',
      '127.0.0.1',
    ],
    {
      cwd: sourceRoot,
      windowsHide: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        NODE_ENV: 'development',
        NEXT_TELEMETRY_DISABLED: '1',
        TENANT_SLUG: 'realtime-estates',
        STAFF_PREVIEW_MODE: 'synthetic',
        STAFF_PREVIEW_API_ORIGIN: apiOrigin ?? fixture.origin,
        STAFF_PREVIEW_TOKEN: fixture.floorPlanStaff[actor].bearerToken,
        STAFF_PREVIEW_INSTANCE: instance,
        STAFF_PREVIEW_REFERENCE: 'synthetic-reference-draft-v1',
        STAFF_PREVIEW_FLOOR_PLAN: 'synthetic-private-floor-plan-v1',
      },
    },
  );
  origin = `http://127.0.0.1:${p}`;
  await until(async () => {
    try {
      return (await fetch(origin)).status < 500;
    } catch {
      return false;
    }
  }, 'compiled Next listener');
}
function send(method, params = {}, sid = session) {
  return new Promise((resolve, reject) => {
    const id = ++serial,
      timer = setTimeout(() => {
        pending.delete(id);
        reject(Error('Owned CDP deadline: ' + method));
      }, 30000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params, ...(sid ? { sessionId: sid } : {}) }));
  });
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (r.exceptionDetails) throw Error('Owned browser evaluation failed.');
  return r.result.value;
}
const instance = randomUUID();
try {
  fixture = await startStaffPreview({
    port: 0,
    actor: 'agent',
    referenceDraftMode: 'synthetic-reference-draft-v1',
    nativeFloorPlan: {
      mode: 'synthetic-native-v1',
      rootDirectory: root,
      powerShellPath: process.env.REALTOR_TEST_POWERSHELL,
    },
    floorPlanPublicationMode: 'synthetic-floor-plan-publication-v1',
    floorPlanReferenceJourney: 'synthetic-floor-plan-reference-journey-v1',
    referenceModerationMode: 'synthetic-reference-transition-v1',
    referencePublicMode: 'synthetic-reference-public-v1',
    ...(revocation ? { staffMembershipMode: 'synthetic-existing-members-v1' } : {}),
  });
  assert.equal(fixture.nativeFloorPlan, true);
  if (revocation) {
    // An explicitly owned transport buffer, not an intercepted browser request
    // or fabricated API reply. Business mutations use the original signed API.
    relay = createHttpServer(async (incoming, outgoing) => {
      try {
        if (incoming.method !== 'GET') {
          outgoing.writeHead(405);
          outgoing.end();
          return;
        }
        const headers = new Headers();
        for (const name of ['authorization', 'x-revision-version']) {
          const value = incoming.headers[name];
          if (typeof value === 'string') headers.set(name, value);
        }
        const response = await fetch(fixture.origin + incoming.url, {
          headers,
          redirect: 'error',
          cache: 'no-store',
          signal: AbortSignal.timeout(15000),
        });
        assert.ok(!response.headers.has('content-encoding'));
        const chunks = [];
        let total = 0;
        for await (const chunk of response.body ?? []) {
          total += chunk.byteLength;
          assert.ok(total <= 10485760);
          chunks.push(Buffer.from(chunk));
        }
        const body = Buffer.concat(chunks, total);
        if (armed && response.status === 200 && /\/floor-plan-image(?:s)?\//.test(incoming.url)) {
          armed = false;
          held = {
            path: incoming.url,
            status: response.status,
            bytes: body.length,
            sha256: createHash('sha256').update(body).digest('hex'),
          };
          const captured = held;
          await new Promise((resolve) => {
            const timer = setTimeout(() => {
              captured.expired = true;
              resolve();
            }, 10000);
            releaseHeld = () => {
              captured.releasedByOwner = true;
              clearTimeout(timer);
              resolve();
            };
          });
        }
        const copied = Object.fromEntries(response.headers);
        delete copied['transfer-encoding'];
        outgoing.writeHead(response.status, copied);
        outgoing.end(body);
      } catch {
        if (!outgoing.headersSent) outgoing.writeHead(502);
        outgoing.end();
      }
    });
    relay.listen(0, '127.0.0.1');
    await once(relay, 'listening');
    apiOrigin = `http://127.0.0.1:${relay.address().port}`;
  }
  const api = new RealtorApiClient({
    baseUrl: fixture.origin,
    allowLoopbackHttp: true,
    privacyNoticeVersion: 'synthetic',
  });
  const options = { bearerToken: fixture.bearerToken, timeoutMs: 60000 },
    admin = { bearerToken: fixture.floorPlanStaff.admin.bearerToken };
  const initial = await api.getStaffDraftWorkspaceV2(fixture.listingId, 1, options),
    catalogue = await api.getSyntheticReferenceCatalogueV3('current', options),
    actor = await api.getCurrentStaffSessionV2(options);
  const county = catalogue.locations.find((r) => r.kind === 'county'),
    town = catalogue.locations.find((r) => r.kind === 'locality'),
    area = catalogue.locations.find((r) => r.kind === 'neighbourhood');
  assert.ok(county && town && area);
  await api.saveSyntheticReferenceDraftV3(
    {
      policy: 'synthetic-reference-draft-v1',
      operationId: randomUUID(),
      listingId: fixture.listingId,
      revision: 1,
      expectedVersion: initial.draft.version,
      content: normalizeStaffDraftContentV2({
        ...initial.draft.content,
        locality: area.label,
        location: { county: county.label, town: town.label, area: area.label },
      }),
      selection: {
        catalogueVersion: catalogue.version,
        location: { countyId: county.id, localityId: town.id, neighbourhoodId: area.id },
        amenityIds: [],
      },
    },
    catalogue,
    actor.actorId,
    options,
  );
  const draft = await api.getStaffDraftWorkspaceV2(fixture.listingId, 1, options);
  const prep = {
    policy: 'synthetic-floor-plan-preparation-command-v1',
    listingId: fixture.listingId,
    revision: 1,
    expectedVersion: draft.draft.version,
    requestId: randomUUID(),
  };
  let seed = 551;
  const source = syntheticPng(256, 256, () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return [seed & 255, (seed >>> 8) & 255, (seed >>> 16) & 255, 255];
  });
  assert.ok(source.length > 65536);
  const prepared = await api.prepareFloorPlan(prep, source, options);
  const attached = await api.saveFloorPlanAttachment(
    {
      policy: 'synthetic-floor-plan-attachment-command-v1',
      listingId: fixture.listingId,
      revision: 1,
      expectedVersion: prep.expectedVersion,
      operationId: randomUUID(),
      requestId: prep.requestId,
    },
    options,
  );
  assert.equal(attached.floorPlan.sha256, prepared.sha256);
  checks.push(
    'A real >64KiB synthetic PNG passes the existing supervised Windows floor-plan preparation and explicit signed SQL attachment; saved manifest/hash is read from the maintained API. Property/photo provenance remains seeded.',
  );
  const p = await port();
  await startNext('agent', p);
  let executable;
  for (const path of [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean)) {
    try {
      await access(path);
      executable = path;
      break;
    } catch {}
  }
  assert.ok(executable, 'Installed Chromium required.');
  const profile = join(root, 'owned-chromium');
  await mkdir(profile);
  chrome = spawn(
    executable,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      '--user-data-dir=' + profile,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-sync',
      '--disable-extensions',
      'about:blank',
    ],
    { windowsHide: true, stdio: 'ignore' },
  );
  let endpoint;
  await until(async () => {
    try {
      const a = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
      endpoint = 'ws://127.0.0.1:' + a[0] + a[1];
      return true;
    } catch {
      return false;
    }
  }, 'owned Chromium');
  socket = new WebSocket(endpoint);
  await once(socket, 'open');
  socket.addEventListener('message', (event) => {
    const m = JSON.parse(event.data);
    if (m.id) {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      clearTimeout(p.timer);
      m.error ? p.reject(Error('Owned CDP refused.')) : p.resolve(m.result);
    } else if (m.method === 'Network.requestWillBeSent') {
      const u = new URL(m.params.request.url);
      if (
        u.origin === origin &&
        u.pathname.startsWith('/api/') &&
        m.params.request.method !== 'GET'
      )
        mutations.push({ path: u.pathname, method: m.params.request.method });
    } else if (m.method === 'Network.responseReceived') {
      const u = new URL(m.params.response.url);
      if (
        u.origin === origin &&
        (u.pathname.includes('/floor-plan-images/') ||
          u.pathname === '/api/private-workspace/lease/staff')
      )
        wire.push({
          path: u.pathname,
          status: m.params.response.status,
          standardLength:
            m.params.response.headers['content-length'] ??
            m.params.response.headers['Content-Length'] ??
            null,
          boundedLength:
            m.params.response.headers['x-preview-bytes'] ??
            m.params.response.headers['X-Preview-Bytes'] ??
            null,
        });
    }
  });
  const target = (await send('Target.createTarget', { url: 'about:blank' }, null)).targetId;
  session = (await send('Target.attachToTarget', { targetId: target, flatten: true }, null))
    .sessionId;
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  const memberId = fixture.floorPlanStaff.agent.actorId;
  async function changeMembership(role, active) {
    const current = await api.getStaffMembership(memberId, admin);
    const command = {
      policy: 'staff-membership-command-v1',
      operationId: randomUUID(),
      memberId,
      expectedVersion: current.version,
      requestedRole: role,
      active,
      reason: 'Owned synthetic floor-plan revocation rehearsal.',
    };
    const receipt = await api.saveStaffMembership(command, admin);
    assert.equal(receipt.outcome, 'applied');
    assert.deepEqual(await api.getStaffMembershipOperation(command.operationId, admin), receipt);
    const after = await api.getStaffMembership(memberId, admin);
    assert.equal(after.active, active);
    assert.equal(after.role, role);
    assert.equal(after.version, receipt.version);
    return receipt;
  }
  async function verifyRevocation(path, audience, role) {
    const snapshot = await api.getFloorPlan(fixture.listingId, 1, admin);
    const start = wire.length;
    held = null;
    armed = true;
    await send('Page.navigate', { url: origin + path });
    await until(() => held !== null, audience + ' genuine image held by owned relay');
    await until(
      () => evaluate('!!document.querySelector(\'[aria-label="Private floor plan"]\')'),
      audience + ' current private lease ready',
    );
    assert.equal(held.status, 200);
    assert.equal(held.bytes, prepared.bytes);
    assert.equal(held.sha256, prepared.sha256);
    assert.ok(
      wire
        .slice(start)
        .some((r) => r.path === '/api/private-workspace/lease/staff' && r.status === 200),
    );
    await evaluate('globalThis.__floor552Document=crypto.randomUUID()');
    const marker = await evaluate('globalThis.__floor552Document');
    checks.push(
      audience +
        ' real authorized upstream image is fully read and hash/length checked in an explicitly owned HTTP relay while the current document has a successful signed lease. No browser interception or reply fabrication.',
    );
    const deactivation = await changeMembership(role, false);
    await assert.rejects(
      () => api.getCurrentStaffSessionV2(options),
      (e) => e.status === 403,
    );
    checks.push(
      audience +
        ' owner-admin signed membership deactivation commits and exact immutable receipt GET matches; unchanged credential is now refused by current SQL. Last-admin safeguards remain intact.',
    );
    releaseHeld();
    assert.equal(held.releasedByOwner, true);
    assert.ok(!held.expired);
    await until(
      () =>
        evaluate(
          "document.body.innerText.includes('Private view closed') && document.querySelectorAll('img,input').length===0",
        ),
      audience + ' image-denial driven clear',
    );
    assert.equal(await evaluate('globalThis.__floor552Document'), marker);
    const events = wire.slice(start),
      denied = events.findIndex((r) => r.path.includes('/floor-plan-images/') && r.status === 403);
    assert.ok(denied >= 0, 'Current BFF image denial required.');
    assert.ok(
      !events
        .slice(0, denied)
        .some((r) => r.path === '/api/private-workspace/lease/staff' && r.status >= 400),
      'A prior lease denial must not substitute for image-driven clear.',
    );
    assert.deepEqual(await api.getFloorPlan(fixture.listingId, 1, admin), snapshot);
    checks.push(
      audience +
        ' releasing genuine old bytes produces a current BFF403 after its authority recheck; same document clears without a logout event or preceding lease denial, and no late image is inserted. Attachment/version are immutable.',
    );
    const restoration = await changeMembership(role, true);
    await send('Page.navigate', { url: origin + path });
    await until(
      () =>
        evaluate(
          '(()=>{const i=document.querySelector(\'[aria-label="Saved private floor plan"] img\');return !!i&&i.complete&&i.naturalWidth===256&&i.naturalHeight===256})()',
        ),
      audience + ' fresh restored image',
    );
    const restored = await evaluate(
      "(async()=>{const b=await(await fetch(document.querySelector('[aria-label=\"Saved private floor plan\"] img').src)).arrayBuffer();return {bytes:b.byteLength,sha:[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(v=>v.toString(16).padStart(2,'0')).join('')}})()",
    );
    assert.equal(restored.bytes, prepared.bytes);
    assert.equal(restored.sha, prepared.sha256);
    assert.deepEqual(await api.getFloorPlan(fixture.listingId, 1, admin), snapshot);
    revocationEvidence.push({
      audience,
      role,
      originalApiImage: {
        path: held.path,
        status: held.status,
        bytes: held.bytes,
        sha256: held.sha256,
      },
      bffImageStatus: events[denied].status,
      precedingLeaseDenied: false,
      releasedBeforeBufferDeadline: !held.expired,
      documentChangedBeforeClear: false,
      deactivation: {
        operationId: deactivation.operationId,
        version: deactivation.version,
        outcome: deactivation.outcome,
      },
      restoration: {
        operationId: restoration.operationId,
        version: restoration.version,
        outcome: restoration.outcome,
      },
      unchangedAttachmentVersion: snapshot.version,
    });
    checks.push(
      audience +
        ' signed membership restoration is confirmed by exact receipt; a fresh authorized document decodes original bytes with matching SHA/length and unchanged attachment/version. No browser business POST.',
    );
  }
  async function verifyImage(path, audience) {
    await send('Page.navigate', { url: origin + path });
    await until(
      () =>
        evaluate(
          "(()=>{const i=document.querySelector('[aria-label=\"Saved private floor plan\"] img');return !!i&&i.complete&&i.naturalWidth===256&&i.naturalHeight===256&&i.src.startsWith('blob:')})()",
        ),
      audience + ' actual decoded floor plan',
    );
    const data = await evaluate(
      "(async()=>{const u=document.querySelector('[aria-label=\"Saved private floor plan\"] img').src,b=await(await fetch(u)).arrayBuffer();return {url:u,bytes:b.byteLength,sha256:[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(v=>v.toString(16).padStart(2,'0')).join('')}})()",
    );
    assert.equal(data.bytes, prepared.bytes);
    assert.equal(data.sha256, prepared.sha256);
    const response = wire.findLast((r) => r.path.includes('/floor-plan-images/'));
    assert.equal(response.status, 200);
    assert.equal(response.standardLength, null);
    assert.equal(response.boundedLength, String(prepared.bytes));
    checks.push(
      audience +
        ' compiled Next component decodes the genuine 256x256 private WebP, matching saved SHA/length despite removed standard Content-Length; no network interception.',
    );
    await evaluate(
      "globalThis.__floor551=crypto.randomUUID();globalThis.__floor551Channel=new BroadcastChannel('realtor-hosted-auth-v1');globalThis.__floor551Channel.postMessage({type:'auth-changed',reason:'signed-out'})",
    );
    const marker = await evaluate('globalThis.__floor551');
    await until(
      () =>
        evaluate(
          "document.body.innerText.includes('Private view closed') && document.querySelectorAll('img,input').length===0",
        ),
      audience + ' account-notification clear',
    );
    assert.equal(await evaluate('globalThis.__floor551'), marker);
    assert.equal(
      await evaluate(`fetch(${JSON.stringify(data.url)}).then(()=>false,()=>true)`),
      true,
    );
    checks.push(
      audience +
        ' actual same-document account notification clears private controls and revokes the rendered blob. Notification is invalidation only, not authority or SQL revocation evidence.',
    );
    await evaluate('globalThis.__floor551Channel.close()');
  }
  if (revocation)
    await verifyRevocation(`/drafts/${fixture.listingId}/1/floor-plan`, 'Assigned author', 'agent');
  else await verifyImage(`/drafts/${fixture.listingId}/1/floor-plan`, 'Assigned author');
  const before = await api.getRevisionProtocolV3(fixture.listingId, 1, options);
  assert.equal(
    (
      await api.controlListingV2(
        {
          kind: 'confirm_availability',
          operationId: randomUUID(),
          listingId: fixture.listingId,
          expectedListingVersion: before.listingVersion,
          availability: 'available',
        },
        options,
      )
    ).decision.outcome,
    'applied',
  );
  const context = await api.getSyntheticReferenceRevisionContextV3(
    fixture.listingId,
    1,
    attached.resultVersion,
    options,
  );
  const submitted = await api.transitionSyntheticReferenceRevisionV3(
    {
      policy: 'synthetic-reference-transition-v1',
      operationId: randomUUID(),
      listingId: fixture.listingId,
      revision: 1,
      review: context.review,
      action: 'submit',
      reason: null,
    },
    context.catalogue,
    actor.actorId,
    options,
  );
  await api.getReviewFloorPlan(fixture.listingId, 1, submitted.revisionVersion, admin);
  if (revocation) {
    await changeMembership('admin', true);
    // A separate owner admin remains active; no last-admin or self-revocation bypass.
    await startNext('agent', p);
    await verifyRevocation(
      `/reviews/${fixture.listingId}/1/floor-plan`,
      'Promoted current admin reviewer',
      'admin',
    );
    await changeMembership('agent', true);
  } else {
    await startNext('admin', p);
    await verifyImage(`/reviews/${fixture.listingId}/1/floor-plan`, 'Current admin reviewer');
  }
  const after = await api.getReviewFloorPlan(
    fixture.listingId,
    1,
    submitted.revisionVersion,
    admin,
  );
  assert.equal(after.floorPlan.sha256, prepared.sha256);
  assert.equal(after.version, submitted.revisionVersion);
  assert.deepEqual(mutations, []);
  checks.push(
    'Read/clear rehearsals preserve the exact attached manifest and pending revision version; browser performs no preparation, attachment or moderation POST.',
  );
  console.log(
    JSON.stringify({
      policy: revocation
        ? 'owned-next-supervised-floor-plan-sql-revocation-browser-v1'
        : 'owned-next-supervised-floor-plan-browser-v1',
      platform: process.platform,
      browser: (await send('Browser.getVersion', {}, null)).product,
      tests: checks,
      nativeFloorPreparationVerified: true,
      actualCompiledAuthorAndReviewerImagesVerified: true,
      sameDocumentAccountNotificationClearVerified: !revocation,
      signedSqlMembershipRevocationVerified: revocation,
      ownedGenuineHttpBufferingUsed: revocation,
      imageDenialPrecedesLeaseDenialVerified: revocation,
      explicitSignedRestorationVerified: revocation,
      ...(revocation
        ? { revocationEvidence, syntheticLogoutNotificationUsed: false, bufferDeadlineMs: 10000 }
        : {}),
      propertyAndPhotoMetadataSeeded: true,
      networkInterceptionUsed: false,
      managedProviderVerified: false,
      nativeMobileDeviceVerified: false,
      physicalDeviceVerified: false,
    }),
  );
} catch (error) {
  if (socket?.readyState === WebSocket.OPEN && session)
    try {
      console.error('Owned floor diagnostic:', await evaluate('document.body.innerText'));
    } catch {}
  throw error;
} finally {
  releaseHeld();
  if (socket?.readyState === WebSocket.OPEN) {
    await send('Browser.close', {}, null).catch(() => {});
    socket.close();
  }
  await stop(chrome);
  await stop(next);
  if (relay) {
    relay.closeAllConnections();
    await new Promise((resolve) => relay.close(resolve));
  }
  await fixture?.close();
  for (const p of pending.values()) {
    clearTimeout(p.timer);
    p.reject(Error('Owned browser closed.'));
  }
  async function clean(dir) {
    assert.ok(resolve(dir) === root || resolve(dir).startsWith(root + sep));
    assert.ok(!(await lstat(dir)).isSymbolicLink());
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = join(dir, e.name),
        s = await lstat(p);
      assert.ok(!s.isSymbolicLink());
      if (s.isDirectory()) await clean(p);
      else {
        assert.ok(s.isFile() && s.nlink === 1);
        await unlink(p);
      }
    }
    await rmdir(dir);
  }
  if (fixture) await clean(root);
}
