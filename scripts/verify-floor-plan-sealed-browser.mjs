/** Owned Windows rehearsal. Real supervised floor-plan preparation; seeded property/photo metadata. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import {
  mkdtemp,
  mkdir,
  access,
  readFile,
  writeFile,
  readdir,
  lstat,
  unlink,
  rmdir,
} from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID, randomBytes } from 'node:crypto';
import { startStaffPreview } from '../apps/api/dev/staff-preview.mjs';
import { RealtorApiClient } from '@realtor/api-client';
import { normalizeStaffDraftContentV2 } from '@realtor/domain';
import { syntheticPng } from '../packages/media/tests/fixtures.mjs';
assert.equal(
  process.platform,
  'win32',
  'Supervised Windows fixture required; no silent native skip.',
);
const revocation = false;
const retryUnapplied = process.argv.includes('--unapplied-attachment'),
  adminAuthor = process.argv.includes('--admin-author');
assert.ok(
  process.argv.slice(2).every((x) => ['--unapplied-attachment', '--admin-author'].includes(x)),
);
assert.equal(new Set(process.argv.slice(2)).size, process.argv.length - 2);
assert.ok(!adminAuthor || retryUnapplied);
assert.ok(process.env.REALTOR_TEST_POWERSHELL, 'Explicit installed PowerShell required.');
await access(process.env.REALTOR_TEST_POWERSHELL);
const sourceRoot = fileURLToPath(new URL('..', import.meta.url));
const root = await mkdtemp(
  join(tmpdir(), retryUnapplied ? 'realtor-floor-retry555-' : 'realtor-floor-sealed554-'),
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
        PRIVATE_RECOVERY_MODE: 'synthetic-sealed-original-v1',
        PRIVATE_RECOVERY_STORAGE_KEY: storageKey,
        PRIVATE_RECOVERY_FLOOR_PLAN_MODE: 'synthetic-floor-plan-original-v1',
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
const instance = randomUUID(),
  storageKey = randomBytes(32).toString('hex');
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
    staffMembershipMode: 'synthetic-existing-members-v1',
    floorPlanReplyFault: 'invalid-first-floor-plan-v1',
  });
  assert.equal(fixture.nativeFloorPlan, true);
  const api = new RealtorApiClient({
    baseUrl: fixture.origin,
    allowLoopbackHttp: true,
    privacyNoticeVersion: 'synthetic',
  });
  const options = { bearerToken: fixture.bearerToken, timeoutMs: 60000 },
    admin = { bearerToken: fixture.floorPlanStaff.admin.bearerToken };
  if (adminAuthor) {
    const member = fixture.floorPlanStaff.agent.actorId,
      current = await api.getStaffMembership(member, admin);
    const command = {
      policy: 'staff-membership-command-v1',
      operationId: randomUUID(),
      memberId: member,
      expectedVersion: current.version,
      requestedRole: 'admin',
      active: true,
      reason: 'Owned explicit floor-plan retry admin author rehearsal.',
    };
    const result = await api.saveStaffMembership(command, admin);
    assert.equal(result.outcome, 'applied');
    assert.deepEqual(await api.getStaffMembershipOperation(command.operationId, admin), result);
  }
  assert.equal(
    (await api.getCurrentStaffAccessLeaseV2(options)).role,
    adminAuthor ? 'admin' : 'agent',
  );
  const requestWindowCheckedAt = Date.now();
  let requestBudgetWaitMs = 0;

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
          loaderId: m.params.loaderId,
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
  const route = `/drafts/${fixture.listingId}/1/floor-plan`;
  const business = () =>
    mutations.filter(
      (x) =>
        x.path.includes('/floor-plan-inputs/') ||
        (x.path.includes('/floor-plan-operations/') && !x.path.endsWith('/recover')),
    );
  async function navigate() {
    await send('Page.navigate', { url: origin + route });
    await until(
      () =>
        evaluate(
          "document.body.innerText.includes('Choose a PNG or JPEG floor plan') || document.body.innerText.includes('Encrypted original retained')",
        ),
      'floor-plan recovery ready',
    );
  }
  async function click(label) {
    await evaluate(
      `(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)});if(!b||b.disabled)throw Error('Unavailable button');b.click()})()`,
    );
  }
  async function text(value) {
    await until(
      () => evaluate(`document.body.innerText.includes(${JSON.stringify(value)})`),
      value,
    );
  }
  async function file(selector, path) {
    const doc = await send('DOM.getDocument');
    const input = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
    assert.ok(input.nodeId);
    await send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [path] });
  }
  async function retained() {
    return evaluate(
      "(()=>{const k=Object.keys(sessionStorage).filter(k=>k.startsWith('realtor.sealed-recovery.v1:floor-plan:'));if(k.length!==1)throw Error('One ciphertext required');return sessionStorage.getItem(k[0])})()",
    );
  }
  const inputFile = join(root, 'synthetic-floor.png');
  await writeFile(inputFile, source);
  await send(
    'Browser.setDownloadBehavior',
    { behavior: 'allow', downloadPath: root, eventsEnabled: true },
    null,
  );
  await navigate();
  await file('#floor-plan-file', inputFile);
  await click('Review file preparation');
  await text('File preparation reviewed.');
  assert.equal(
    await evaluate(
      "Object.keys(sessionStorage).some(k=>k.startsWith('synthetic-floor-plan-original-v1:'))",
    ),
    false,
  );
  await click('Confirm reviewed request');
  await text('Result unconfirmed.');
  const original = await retained(),
    envelope = JSON.parse(original);
  assert.ok(!original.includes('expectedVersion'));
  assert.ok(!original.includes('sha256'));
  assert.equal(business().length, 1);
  assert.equal(business()[0].method, 'PUT');
  const preparation = { ...prep, requestId: envelope.operationId };
  const prepared = await api.getFloorPlanPreparationOriginal(preparation, options);
  assert.ok(prepared.bytes > 0);
  checks.push(
    'Mounted author reviews an ordinary >64KiB PNG, seals command before one real supervised PUT, and keeps ciphertext after the genuine malformed first acknowledgement. No plaintext legacy original or image bytes persisted.',
  );
  await click('Save encrypted recovery file');
  const exported = join(root, 'realtor-floor-plan-recovery.json');
  await until(async () => {
    try {
      return (await readFile(exported, 'utf8')) === original;
    } catch {
      return false;
    }
  }, 'exact downloaded encrypted original');
  const preparedExport = join(root, 'prepared-recovery.json');
  await writeFile(preparedExport, await readFile(exported));
  await send('Page.reload', { ignoreCache: true });
  await text('Encrypted original retained.');
  assert.equal(
    await evaluate(
      "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Confirm reviewed request')",
    ),
    false,
  );
  await click('Check original result');
  await text('Floor plan prepared.');
  assert.equal(business().length, 1);
  checks.push(
    'Actual encrypted file download preserves exact ciphertext. A fresh document checks the existing prepared receipt without a second upload and exposes no implicit replay control.',
  );
  await click('Review attachment to draft');
  await text('Attachment reviewed.');
  const attachmentOriginal = await retained(),
    attachmentEnvelope = JSON.parse(attachmentOriginal);
  assert.notEqual(attachmentEnvelope.operationId, envelope.operationId);
  assert.notEqual(attachmentOriginal, original);
  assert.equal(business().length, 1);
  assert.equal(
    await evaluate(
      "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Cancel unsent review')",
    ),
    false,
  );
  if (retryUnapplied) {
    await unlink(exported);
    await click('Save encrypted recovery file');
    await until(async () => {
      try {
        return (await readFile(exported, 'utf8')) === attachmentOriginal;
      } catch {
        return false;
      }
    }, 'encrypted unapplied attachment download');
    await send('Target.closeTarget', { targetId: target }, null);
    const restoredTarget = (await send('Target.createTarget', { url: 'about:blank' }, null))
      .targetId;
    session = (
      await send('Target.attachToTarget', { targetId: restoredTarget, flatten: true }, null)
    ).sessionId;
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await navigate();
    await file('input[accept=".json,application/json"]', exported);
    await text('Encrypted original restored.');
    assert.equal(await retained(), attachmentOriginal);
    assert.equal(business().length, 1);
    await click('Check original result');
    await text('Result unconfirmed.');
    assert.equal(await retained(), attachmentOriginal);
    assert.equal(business().length, 1);
    checks.push(
      'An unapplied encrypted attachment is downloaded, its actual tab closed, and the file imported into a fresh tab. Its missing receipt check stays read-only and retains the exact ciphertext/operation; no automatic attachment is sent.',
    );
    await click('Retry original attachment');
  } else await click('Confirm reviewed request');
  await text('Result unconfirmed.');
  assert.equal(business().length, 2);
  assert.equal(business()[1].method, 'POST');
  await send('Page.reload', { ignoreCache: true });
  await text('Encrypted original retained.');
  await click('Check original result');
  await text('Saved floor-plan change verified.');
  assert.equal(business().length, 2);
  const attachment = {
    policy: 'synthetic-floor-plan-attachment-command-v1',
    operationId: attachmentEnvelope.operationId,
    listingId: fixture.listingId,
    revision: 1,
    expectedVersion: preparation.expectedVersion,
    requestId: preparation.requestId,
  };
  const attached = await api.getFloorPlanAttachmentOriginal(attachment, options);
  assert.equal(attached.floorPlan.sha256, prepared.sha256);
  assert.equal(attached.resultVersion, String(BigInt(preparation.expectedVersion) + 1n));
  checks.push(
    retryUnapplied
      ? 'The explicit retry checks the missing receipt and current signed authority, then sends the same attachment operation exactly once. Its malformed first reply is recovered by a fresh document without another attachment write.'
      : 'Confirmed preparation hands off to a distinct encrypted attachment in one guarded slot replacement. The real first attachment reply is lost; a fresh document confirms its exact immutable SQL receipt without another attachment write.',
  );
  await click('Clear settled original');
  await text('Settled original cleared.');
  assert.equal(
    await evaluate(
      "Object.keys(sessionStorage).filter(k=>k.startsWith('realtor.sealed-recovery.v1:floor-plan:')).length",
    ),
    0,
  );
  await navigate();
  await until(
    () =>
      evaluate(
        '(()=>{const i=document.querySelector(\'[aria-label="Saved private floor plan"] img\');return !!i&&i.complete&&i.naturalWidth===256&&i.naturalHeight===256})()',
      ),
    'genuine attached image',
  );
  const image = await evaluate(
    "(async()=>{const u=document.querySelector('[aria-label=\"Saved private floor plan\"] img').src,b=await(await fetch(u)).arrayBuffer();return {bytes:b.byteLength,sha256:[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(v=>v.toString(16).padStart(2,'0')).join('')}})()",
  );
  assert.equal(image.bytes, prepared.bytes);
  assert.equal(image.sha256, prepared.sha256);
  checks.push(
    'Only exact confirmation releases the encrypted attachment original. A fresh author document decodes the genuinely prepared and attached image with saved SHA and length.',
  );
  if (!retryUnapplied) {
    requestBudgetWaitMs = Math.max(0, requestWindowCheckedAt + 60000 - Date.now());
    if (requestBudgetWaitMs > 0)
      await new Promise((resolve) => setTimeout(resolve, requestBudgetWaitMs));
    const attachmentSnapshot = await api.getFloorPlan(fixture.listingId, 1, options);
    await file('input[accept=".json,application/json"]', preparedExport);
    await text('Encrypted original restored.');
    assert.equal(await retained(), original);
    assert.equal(business().length, 2);
    const member = fixture.floorPlanStaff.agent.actorId;
    async function membership(active) {
      const current = await api.getStaffMembership(member, admin);
      const cmd = {
        policy: 'staff-membership-command-v1',
        operationId: randomUUID(),
        memberId: member,
        expectedVersion: current.version,
        requestedRole: current.role,
        reason: 'Owned sealed floor-plan recovery rehearsal.',
        active,
      };
      const result = await api.saveStaffMembership(cmd, admin);
      assert.equal(result.outcome, 'applied');
      assert.deepEqual(await api.getStaffMembershipOperation(cmd.operationId, admin), result);
      const after = await api.getStaffMembership(member, admin);
      assert.equal(after.active, active);
      assert.equal(after.role, current.role);
      return result;
    }
    await membership(false);
    await until(
      () => evaluate("document.body.innerText.includes('Private view closed')"),
      'signed membership loss clears private screen',
    );
    assert.equal(await retained(), original);
    assert.equal(business().length, 2);
    checks.push(
      'Actual signed owner-admin membership deactivation clears the mounted private workspace while preserving encrypted recovery facts. No logout notification or new floor-plan write is used.',
    );
    await membership(true);
    assert.equal(
      (await api.getCurrentStaffAccessLeaseV2(options)).role,
      adminAuthor ? 'admin' : 'agent',
    );
    await click('Reload current access');
    await text('Encrypted original retained.');
    await click('Check original result');
    await text('Floor plan prepared.');
    assert.equal(business().length, 2);
    assert.equal(
      await evaluate(
        "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Review attachment to draft'&&!b.disabled)",
      ),
      false,
    );
    await click('Clear settled original');
    await text('Settled original cleared.');
    assert.deepEqual(await api.getFloorPlan(fixture.listingId, 1, options), attachmentSnapshot);
    assert.equal(
      (await api.getFloorPlan(fixture.listingId, 1, options)).version,
      attached.resultVersion,
    );
    checks.push(
      'Signed restoration enables fresh authorized recovery of the imported historical preparation. The changed saved version prevents attachment replay and the immutable attachment/version remain unchanged.',
    );
  }
  if (retryUnapplied) {
    // Respect the unchanged 240-request/60-second development budget. This
    // fixture deliberately runs several complete UI lifecycles in one burst;
    // start removal in the next normal window rather than raising the limit.
    requestBudgetWaitMs = Math.max(0, requestWindowCheckedAt + 60000 - Date.now());
    if (requestBudgetWaitMs > 0)
      await new Promise((resolve) => setTimeout(resolve, requestBudgetWaitMs));
    await send('Page.reload', { ignoreCache: true });
    await text('Choose a PNG or JPEG floor plan');
    await click('Review removal');
    await text('Removal reviewed.');
    await click('Confirm reviewed request');
    await text('Saved floor-plan change verified.');
    const removalEnvelope = JSON.parse(await retained()),
      removalCommand = {
        policy: 'synthetic-floor-plan-attachment-command-v1',
        operationId: removalEnvelope.operationId,
        listingId: fixture.listingId,
        revision: 1,
        expectedVersion: attached.resultVersion,
        requestId: null,
      };
    const removal = await api.getFloorPlanAttachmentOriginal(removalCommand, options);
    assert.equal(removal.floorPlan, null);
    assert.deepEqual(removal.command, removalCommand);
    assert.equal(removal.resultVersion, String(BigInt(attached.resultVersion) + 1n));
    assert.equal(business().length, 3);
    await click('Clear settled original');
    await text('Settled original cleared.');
    assert.equal((await api.getFloorPlan(fixture.listingId, 1, options)).floorPlan, null);
    checks.push(
      'A fresh explicit removal keeps requestId null, uses a distinct immutable operation and updates signed SQL once; exact confirmation releases only that ciphertext original.',
    );
  }
  console.log(
    JSON.stringify({
      policy: retryUnapplied
        ? 'owned-next-floor-plan-unapplied-retry-browser-v1'
        : 'owned-next-sealed-floor-plan-recovery-browser-v1',
      authorRole: adminAuthor ? 'admin' : 'agent',
      explicitUnappliedAttachmentRetryVerified: retryUnapplied,
      sameAttachmentOperationIdPreserved: retryUnapplied,
      removalVerified: retryUnapplied,
      requestBudgetWaitMs,
      requestLimiterUnchanged: true,
      platform: process.platform,
      tests: checks,
      realSupervisedPreparationVerified: true,
      realSignedSqlAttachmentReceiptVerified: true,
      compiledControllerMounted: true,
      encryptedDownloadAndImportVerified: true,
      actualUnappliedAttachmentTabClosureVerified: retryUnapplied,
      preparationBusinessUploads: 1,
      attachmentBusinessWrites: retryUnapplied ? 2 : 1,
      reloadResends: 0,
      currentSignedMembershipClearVerified: !retryUnapplied,
      attachmentVersion: attached.resultVersion,
      networkInterceptionUsed: false,
      syntheticLogoutNotificationUsed: false,
      propertyAndPhotoMetadataSeeded: true,
      physicalDeviceVerified: false,
      managedProviderVerified: false,
    }),
  );
} catch (error) {
  console.error('Owned floor wire:', JSON.stringify(wire.slice(-15)));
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
