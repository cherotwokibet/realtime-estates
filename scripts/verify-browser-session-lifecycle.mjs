// Actual headless Chromium + production Next clients; synthetic intercepted API authority only.
// Never uses a personal browser profile, provider, account, database or paid service.
import assert from 'node:assert/strict';
import { syntheticRecoveryEnvironment } from './synthetic-recovery-env.mjs';
import { spawn } from 'node:child_process';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { once } from 'node:events';
import { reserveLoopbackPort } from './loopback-port.mjs';
import { createServer as httpServer } from 'node:http';
import * as creationFixture from '../packages/api-client/tests/fixtures/reference-creation.mjs';
import * as successorFixture from '../packages/api-client/tests/fixtures/reference-successor.mjs';
import { staffListingFixture } from '../packages/domain/test-helpers/staff-listing-fixtures.mjs';
import { openReferenceCreationEntry } from '../apps/admin/lib/reference-creation-entry.ts';
import { referenceSuccessorSession } from '../apps/admin/lib/reference-successor-workspace.ts';

import {
  prepareStaffWrite,
  markStaffWriteUncertain,
  serializeStaffWrite,
} from '../apps/admin/lib/staff-write-attempt.ts';
import { mkdtemp, readFile, access, mkdir, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
// Fixture-only loading of source store protocols; no test-dist build or application bypass.
// Transpile TS parameter properties using the repository's installed compiler, without writing files.
const fixtureLibRoot = new URL('../apps/admin/lib/', import.meta.url).href;
registerHooks({
  load(url, context, next) {
    if (url.startsWith(fixtureLibRoot) && url.endsWith('.ts'))
      return {
        format: 'module',
        shortCircuit: true,
        source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
          compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
        }).outputText,
      };
    return next(url, context);
  },
});
const { creationAllocationSession, successorAllocationSession } =
  await import('../apps/admin/lib/allocation-recovery.ts');

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await pause(70);
  }
  throw Error('Timed out: ' + label);
}
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const tenant = id(1),
  actor = id(13),
  listing = id(200),
  csrf = 'c'.repeat(43);
const evidence = {
  policy: 'synthetic-browser-session-lifecycle-v1',
  tests: [],
  realProviderVerified: false,
  realDatabaseVerified: false,
  nativeDeviceVerified: false,
};
const children = [];
const portReservations = new Set();
let socket, referenceServer;
const pending = new Map(),
  handlers = new Map();
const intentionallyClosedSessions = new Set();
let sequence = 0;
function send(method, params = {}, sessionId) {
  return new Promise((res, rej) => {
    const n = ++sequence;
    const timer = setTimeout(() => {
      pending.delete(n);
      rej(Error('CDP timeout ' + method));
    }, 20000);
    pending.set(n, { res, rej, timer });
    socket.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
// Owned mutable HTTP fixtures, not SQL/provider evidence. Recovery still uses the real Node BFF cipher.
let supportWrites = 0;
const supportOriginal = {
  grantId: id(7880),
  tenantId: tenant,
  approverId: actor,
  request: { operatorId: id(80), durationSeconds: 900, reason: 'PRIVATE_SUPPORT499_CANARY' },
  approvedAt: Date.now(),
  expiresAt: Date.now() + 900000,
};
supportOriginal.expiresAt = supportOriginal.approvedAt + 900000;
const sealedReceipts = new Map(),
  sealedCancellations = new Map();
let wireLeaseExpiresAt = null;
let wireRecoveryAuthority530 = null,
  wireRecoveryChecks530 = 0;
let wireCreationAccessStatus539 = null;
let captureWrites = 0,
  capturePosts = 0;
const captureReceipts = new Map();
let sealedWrites = 0,
  summaryReads = 0;
const settingsState = {
  policy: 'company-settings-state-v1',
  version: '0',
  current: null,
  history: [],
  hasMore: false,
};
async function sealedFixture(req, res) {
  const path = new URL(req.url, 'http://fixture.invalid').pathname;
  const reply = (status, body) => {
    res.writeHead(status, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      'x-request-id': id(1888),
    });
    res.end(JSON.stringify(body));
  };
  if (path === '/v1/company/support-session') {
    if (wireRecoveryAuthority530) {
      wireRecoveryChecks530++;
      if (wireRecoveryAuthority530.role) {
        reply(403, { error: 'Synthetic support access removed' });
        return true;
      }
    }
    const checkedAt = Date.now();
    reply(200, {
      policy: 'synthetic-company-support-session-v1',
      tenantId: wireRecoveryAuthority530?.tenantId ?? tenant,
      actorId: wireRecoveryAuthority530?.actorId ?? actor,
      checkedAt,
      expiresAt: checkedAt + 15000,
    });
    return true;
  }
  if (path === '/v1/company/support/' + id(7880)) {
    if (req.method !== 'GET') {
      supportWrites++;
      reply(405, { error: 'read-only fixture' });
      return true;
    }
    reply(200, {
      policy: 'synthetic-company-support-v1',
      state: {
        original: supportOriginal,
        current: {
          available: Date.now() < supportOriginal.expiresAt,
          revokedAt: null,
          checkedAt: Date.now(),
        },
        audit: [],
        auditTruncated: false,
      },
    });
    return true;
  }
  if (
    path === '/v2/staff/invitation-recipient-lease' ||
    path === '/v2/staff/invitation-recipient-session'
  ) {
    const when = Date.now();
    reply(200, {
      policy: path.endsWith('-lease')
        ? 'invitation-recipient-lease-v1'
        : 'synthetic-staff-invitation-recipient-session-v1',
      tenantId: tenant,
      actorId: id(50),
      recipientEmail: 'private_recipient_canary@example.invalid',
      authority: 'identity_only',
      ...(path.endsWith('-lease')
        ? {
            checkedAt: new Date(when).toISOString(),
            expiresAt: new Date(when + 30000).toISOString(),
          }
        : {}),
    });
    return true;
  }
  if (path.startsWith('/v2/staff/invitation-redemptions/')) {
    const parts = path.split('/');
    reply(200, {
      policy: 'staff-invitation-redemption-record-v1',
      invitationId: parts[4],
      operationId: parts[6],
      memberId: id(50),
      requestedRole: 'agent',
      branchId: null,
      recordedAt: '2026-11-22T09:00:00.000Z',
      membershipGranted: true,
    });
    return true;
  }
  if (path === '/v2/staff/audit-events' || path === '/v2/staff/synthetic-push-queue-summary') {
    summaryReads++;
    reply(
      200,
      path.includes('/audit-events')
        ? {
            policy: 'admin-audit-page-v1',
            tenantId: tenant,
            items: [
              {
                id: '9007199254740994',
                actorId: actor,
                action: 'private.audit.canary',
                objectType: 'company',
                objectId: tenant,
                objectVersion: '9007199254740993',
                occurredAt: '2026-11-22T04:00:00.000Z',
              },
            ],
            nextBefore: null,
          }
        : {
            policy: 'synthetic-push-queue-summary-v1',
            tenantId: tenant,
            asOf: '2026-11-22T04:00:00.000Z',
            due: 93847,
            scheduled: 0,
            waitingForRetry: 0,
            captured: 0,
            suppressed: 0,
            oldestDueAgeSeconds: 12,
            oldestRetryAgeSeconds: null,
            nextRetryAt: null,
          },
    );
    return true;
  }
  if (/^\/v2\/staff\/customer-deletion-(triage|follow-up|privacy)/.test(path)) {
    const url = new URL(req.url, 'http://fixture.invalid'),
      privacy = path.includes('-privacy'),
      follow = path.includes('-follow-up');
    const stamp = '2026-11-22T03:00:00.000Z';
    if (!path.includes('/requests/')) {
      reply(200, {
        policy: privacy
          ? 'synthetic-deletion-privacy-queue-v1'
          : follow
            ? 'synthetic-customer-deletion-follow-up-v1'
            : 'synthetic-customer-deletion-triage-v1',
        tenantId: tenant,
        ...(privacy
          ? { reviewerId: actor }
          : follow
            ? { disposition: url.searchParams.get('disposition') }
            : {}),
        items: [
          {
            customerId: id(840),
            requestId: id(841),
            [privacy ? 'readyAt' : follow ? 'reviewedAt' : 'requestedAt']: stamp,
          },
        ],
        hasMore: false,
      });
      return true;
    }
    if (req.method === 'POST') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const original = JSON.parse(raw);
      if (!sealedReceipts.has(path)) {
        sealedWrites++;
        sealedReceipts.set(path, {
          policy: privacy
            ? 'synthetic-deletion-privacy-decision-v1'
            : follow
              ? 'synthetic-customer-deletion-return-v1'
              : 'synthetic-customer-deletion-review-v1',
          tenantId: tenant,
          reviewerId: actor,
          customerId: original.customerId,
          requestId: original.requestId,
          operationId: original.operationId,
          ...(privacy
            ? {
                retentionProfile: 'synthetic-retention-review-v1',
                decision: original.decision,
                decidedAt: stamp,
              }
            : follow
              ? { returnedAt: stamp }
              : { disposition: original.disposition, reviewedAt: stamp }),
        });
      }
    }
    reply(
      sealedReceipts.has(path) ? 200 : 404,
      sealedReceipts.get(path) ?? {
        error: { code: 'NOT_FOUND', message: 'No synthetic receipt.' },
      },
    );
    return true;
  }
  if (/^\/v2\/staff\/capture-originals\/[^/]+$/.test(path)) {
    const agent = req.headers.authorization === 'Bearer synthetic.capture-agent.signature',
      who = agent ? id(14) : actor;
    if (req.method === 'POST') {
      capturePosts++;
      let raw = '';
      for await (const b of req) raw += b;
      const request = JSON.parse(raw);
      if (!captureReceipts.has(path)) {
        captureWrites++;
        captureReceipts.set(path, {
          policy: 'staff-capture-receipt-v1',
          tenantId: tenant,
          actorId: who,
          operationId: request.operationId,
          request,
          enquiryId: id(98000 + captureWrites),
          recordedAt: '2026-11-22T07:00:00.000Z',
        });
      }
    }
    const saved = captureReceipts.get(path);
    reply(
      saved && saved.actorId === who ? 200 : 404,
      saved && saved.actorId === who
        ? saved
        : { error: { code: 'NOT_FOUND', message: 'Original unavailable.' } },
    );
    return true;
  }
  if (path === '/v2/staff/session-lease') {
    if (wireRecoveryAuthority530) wireRecoveryChecks530++;
    const now = Date.now();
    reply(200, {
      policy: 'staff-access-lease-v1',
      tenantId: wireRecoveryAuthority530?.tenantId ?? tenant,
      actorId:
        wireRecoveryAuthority530?.actorId ??
        (req.headers.authorization === 'Bearer synthetic.capture-agent.signature' ? id(14) : actor),
      role:
        wireRecoveryAuthority530?.role ??
        (req.headers.authorization === 'Bearer synthetic.capture-agent.signature'
          ? 'agent'
          : 'admin'),
      checkedAt: new Date(now).toISOString(),
      expiresAt: new Date(Math.min(now + 30000, wireLeaseExpiresAt ?? now + 30000)).toISOString(),
    });
    return true;
  }
  const resolution = /^\/v2\/staff\/private-operations\/(settings|report)\/([^/]+)\/resolve$/.exec(
    path,
  );
  if (resolution) {
    let text = '';
    for await (const chunk of req) text += chunk;
    const original = JSON.parse(text),
      kind = resolution[1],
      slot = kind + ':' + original.operationId,
      savedPath =
        kind === 'settings'
          ? '/v2/staff/company-settings/operations/' + original.operationId
          : '/v2/staff/listing-reports/' +
            original.reportId +
            '/operations/' +
            original.operationId,
      receipt = sealedReceipts.get(savedPath);
    if (!receipt && !sealedCancellations.has(slot))
      sealedCancellations.set(slot, {
        policy: 'private-operation-resolution-v1',
        tenantId: tenant,
        actorId: actor,
        kind,
        operationId: original.operationId,
        request: original,
        outcome: 'cancelled',
        receipt: null,
        recordedAt: '2026-11-22T00:00:01.000Z',
      });
    reply(
      200,
      receipt
        ? {
            policy: 'private-operation-resolution-v1',
            tenantId: tenant,
            actorId: actor,
            kind,
            operationId: original.operationId,
            request: original,
            outcome: 'completed',
            receipt,
            recordedAt: receipt.recordedAt,
          }
        : sealedCancellations.get(slot),
    );
    return true;
  }
  if (path === '/v2/staff/company-settings') {
    reply(200, settingsState);
    return true;
  }
  if (path === '/v2/staff/listing-reports') {
    reply(200, {
      policy: 'listing-report-queue-v1',
      limit: 20,
      status: 'new',
      hasMore: false,
      items: [
        {
          reportId: id(210),
          listingId: listing,
          revision: 1,
          reason: 'other',
          details: 'PRIVATE_SEALED_QUEUE_CANARY',
          noticeVersion: 'synthetic-v1',
          recordedAt: '2026-11-22T00:00:00.000Z',
          version: '1',
          status: 'new',
          decision: null,
        },
      ],
    });
    return true;
  }
  if (/^\/v2\/staff\/(company-settings|listing-reports).*\/operations\//.test(path)) {
    if (req.method === 'POST') {
      let text = '';
      for await (const chunk of req) text += chunk;
      const command = JSON.parse(text);
      if (
        sealedCancellations.has(
          (path.includes('/company-settings/') ? 'settings' : 'report') + ':' + command.operationId,
        )
      ) {
        reply(409, {
          error: { code: 'CONFLICT', message: 'Original permanently retired' },
          requestId: id(1888),
        });
        return true;
      }
      if (!sealedReceipts.has(path)) {
        sealedWrites++;
        sealedReceipts.set(
          path,
          path.includes('/company-settings/')
            ? {
                version: '1',
                operationId: command.operationId,
                actorId: actor,
                recordedAt: '2026-11-22T00:00:01.000Z',
                request: command,
              }
            : {
                policy: 'listing-report-decision-receipt-v1',
                operationId: command.operationId,
                reportId: command.reportId,
                version: '2',
                decision: command.decision,
                reason: command.reason,
                actorId: actor,
                recordedAt: '2026-11-22T00:00:01.000Z',
              },
        );
      }
      if (path.includes('/company-settings/')) {
        const receipt = sealedReceipts.get(path);
        Object.assign(settingsState, {
          version: receipt.version,
          current: receipt.request.content,
          history: [receipt],
          hasMore: false,
        });
      }
    }
    reply(sealedReceipts.has(path) ? 200 : 404, sealedReceipts.get(path) ?? { error: 'missing' });
    return true;
  }
  return false;
}
async function start(app, review = false) {
  const reserved = await reserveLoopbackPort();
  portReservations.add(reserved);
  const p = reserved.port,
    env = { ...process.env, NODE_ENV: 'production', APP_ENV: 'staging' };
  for (const k of Object.keys(env))
    if (
      /^(FIREBASE_|BROWSER_IDENTITY_|STAFF_PREVIEW_|PRIVATE_RECOVERY_|WEB_CUSTOMER_PREVIEW_CONFIG|HOSTED_CUSTOMER_|HOSTED_STAFF_|HOSTED_API_INVOCATION_|SUPPORT_)/.test(
        k,
      )
    )
      delete env[k];
  const projectId = 'realtor-synthetic-staging';
  env.FIREBASE_BROWSER_CONFIG = JSON.stringify({
    projectId,
    applicationOrigin: 'https://synthetic-browser.example',
    tenantId: tenant,
  });
  env.FIREBASE_WEB_CONFIG = JSON.stringify({
    projectId,
    apiKey: 'AIza' + 'x'.repeat(35),
    authDomain: projectId + '.firebaseapp.com',
    appId: '1:123456:web:abcdef123456',
  });
  env.BROWSER_IDENTITY_DATABASE_URL =
    'postgres://synthetic:synthetic-database-secret@127.0.0.1:1/identity?sslmode=verify-full';
  env.BROWSER_IDENTITY_STORAGE_KEY = 'ec'.repeat(32);
  if (!review)
    env[app === 'web' ? 'HOSTED_CUSTOMER_API_ORIGIN' : 'HOSTED_STAFF_API_ORIGIN'] =
      'https://synthetic-api.example';
  env.PRIVACY_NOTICE_VERSION = 'synthetic-staff-v1';
  if (review) env.STAFF_PREVIEW_INSTANCE = id(900); // Fixture scope only; production preview BFF stays disabled.
  if (review === 'references' || review === 'ordinary' || review === 'sealed') {
    // Production client bundle, explicitly developer-mode fixture server/BFF policy.
    // No production-policy override is added to application code.
    if (!referenceServer) {
      referenceServer = httpServer(async (req, res) => {
        if (await sealedFixture(req, res)) return;
        let body;
        if (req.method !== 'GET') {
          res.writeHead(405);
          res.end();
          return;
        }
        if (req.url === '/v2/staff/session')
          body = { policy: 'current-staff-session-v2', tenantId: tenant, actorId: actor };
        else if (req.url?.startsWith('/v2/staff/branches?'))
          body = { policy: 'staff-branch-page-v1', items: [], nextAfter: null };
        else if (req.url?.startsWith('/v2/staff/invitation-requests?'))
          body = { policy: 'staff-invitation-page-v1', items: [], nextAfter: null };
        else if (req.url === '/v3/staff/reference-session')
          body = { policy: 'synthetic-reference-session-v1', tenantId: tenant, actorId: actor };
        else if (
          /^\/v3\/staff\/listings\/[^/]+\/reference-creation-operations\/[^/]+\/recovery-access$/.test(
            req.url ?? '',
          )
        ) {
          if (wireCreationAccessStatus539 !== null) {
            res.writeHead(wireCreationAccessStatus539, {
              'content-type': 'application/json',
              'cache-control': 'no-store',
            });
            res.end(JSON.stringify({ error: 'Resource unavailable' }));
            return;
          }
          const parts = req.url.split('/');
          body = {
            policy: 'synthetic-reference-creation-recovery-access-v1',
            tenantId: tenant,
            actorId: actor,
            listingId: parts[4],
            operationId: parts[6],
          };
        } else if (req.url?.includes('/reference-catalogues/')) body = creationFixture.catalogue();
        else if (
          ['/v2/staff/listings/' + listing, '/v2/staff/listings/' + id(201)].includes(req.url)
        ) {
          const row = staffListingFixture(req.url.endsWith(id(201)) ? 201 : 200);
          body = {
            ...row,
            version: '1',
            publicationStatus: 'unpublished',
            publishedRevision: null,
            latest: { ...row.latest, revision: 1, version: '4', state: 'rejected' },
          };
        } else {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(body));
      });
      referenceServer.listen(0, '127.0.0.1');
      await once(referenceServer, 'listening');
    }
    Object.assign(env, {
      NODE_ENV: 'development',
      STAFF_PREVIEW_MODE: 'synthetic',
      STAFF_PREVIEW_API_ORIGIN: 'http://127.0.0.1:' + referenceServer.address().port,
      STAFF_PREVIEW_TOKEN: 'synthetic.fixture.signature',
      STAFF_PREVIEW_INSTANCE: id(900),
      ...(review === 'ordinary'
        ? {
            ...syntheticRecoveryEnvironment({}),
            PRIVATE_RECOVERY_ALLOCATION_MODE: 'synthetic-allocation-original-v1',
          }
        : {}),
      ...(review === 'references'
        ? {
            STAFF_PREVIEW_REFERENCE: 'synthetic-reference-draft-v1',
            STAFF_PREVIEW_REFERENCE_MODERATION: 'synthetic-reference-transition-v1',
            STAFF_PREVIEW_REFERENCE_CREATION: 'synthetic-reference-creation-v1',
            STAFF_PREVIEW_REFERENCE_SUCCESSOR: 'synthetic-reference-successor-v1',
            ...syntheticRecoveryEnvironment({}),
            PRIVATE_RECOVERY_REFERENCE_MODE: 'synthetic-reference-original-v1',
            PRIVATE_RECOVERY_REFERENCE_DRAFT_MODE: 'synthetic-reference-draft-original-v1',
            PRIVATE_RECOVERY_REFERENCE_CREATION_MODE: 'synthetic-reference-creation-original-v1',
          }
        : review === 'sealed'
          ? {
              SUPPORT_PREVIEW_MODE: 'synthetic',
              SUPPORT_PREVIEW_INSTANCE: id(900),
              SUPPORT_COMPANY_ORIGIN: 'http://127.0.0.1:' + referenceServer.address().port,
              SUPPORT_OPERATOR_ORIGIN: 'http://127.0.0.1:' + referenceServer.address().port,
              SUPPORT_COMPANY_TOKEN: 'synthetic.company.signature',
              SUPPORT_OPERATOR_TOKEN: 'synthetic.operator.signature',
              STAFF_DIRECTORY_PREVIEW_MODE: 'synthetic-v1',
              STAFF_INVITATION_RECIPIENT_PREVIEW_MODE: 'synthetic-verified-recipient-v1',
              STAFF_INVITATION_RECIPIENT_TOKEN: 'synthetic.recipient.signature',
              STAFF_REPORT_PREVIEW_MODE: 'synthetic-v1',
              STAFF_AUDIT_PREVIEW_MODE: 'synthetic-admin-audit-v1',
              STAFF_AUDIT_WEB_ORIGIN: 'http://127.0.0.1:' + p,
              STAFF_PUSH_QUEUE_MODE: 'synthetic-v1',
              STAFF_PUSH_QUEUE_TENANT: tenant,
              STAFF_ENQUIRY_PREVIEW_MODE: 'synthetic-v1',
              STAFF_ENQUIRY_ADMIN_TOKEN: 'synthetic.capture-admin.signature',
              STAFF_ENQUIRY_ADMIN_ID: actor,
              STAFF_ENQUIRY_ADMIN_INSTANCE: id(900),
              STAFF_ENQUIRY_AGENT_TOKEN: 'synthetic.capture-agent.signature',
              STAFF_ENQUIRY_AGENT_ID: id(14),
              STAFF_ENQUIRY_AGENT_INSTANCE: id(901),
              STAFF_DELETION_TRIAGE_MODE: 'synthetic-v1',
              STAFF_DELETION_TRIAGE_TENANT: tenant,
              STAFF_DELETION_TRIAGE_REVIEWER: actor,
              STAFF_DELETION_FOLLOW_UP: 'synthetic-v1',
              STAFF_DELETION_PRIVACY_MODE: 'synthetic-v1',
              STAFF_DELETION_PRIVACY_TOKEN: 'synthetic.privacy.signature',
              STAFF_DELETION_PRIVACY_REVIEWER: actor,
              ...syntheticRecoveryEnvironment({}),
            }
          : { STAFF_DIRECTORY_PREVIEW_MODE: 'synthetic-v1' }),
    });
  }
  await reserved.release();
  portReservations.delete(reserved);
  const child = spawn(
    process.execPath,
    [resolve(root, 'node_modules/next/dist/bin/next'), 'start', '-p', String(p), '-H', '127.0.0.1'],
    { cwd: resolve(root, 'apps', app), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  children.push(child);
  let log = '';
  child.stdout.on('data', (b) => (log = (log + b).slice(-2000)));
  child.stderr.on('data', (b) => (log = (log + b).slice(-2000)));
  const origin = 'http://127.0.0.1:' + p;
  await until(
    async () => {
      if (child.exitCode !== null) throw Error(log);
      try {
        return (await fetch(origin + (review ? '/reviews' : '/sign-in'))).ok;
      } catch {
        return false;
      }
    },
    app + ' ready',
    40000,
  );
  return origin;
}
async function tab(origin, path, kind, model) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true });
  const cmd = (m, p = {}) => send(m, p, s);
  const evaljs = async (expression) => {
    const r = await cmd('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  let reads = 0,
    held = null,
    leaseHeld = null;
  const errors = [];
  async function fulfil(requestId, body, status = 200) {
    await cmd('Fetch.fulfillRequest', {
      requestId,
      responseCode: status,
      responseHeaders: [
        { name: 'content-type', value: 'application/json' },
        { name: 'cache-control', value: 'no-store' },
      ],
      body: Buffer.from(JSON.stringify(body)).toString('base64'),
    });
  }
  function data(path) {
    const expiresAt = new Date(model.expiresAt).toISOString();
    if (path === '/auth/session')
      return { account: { actorId: actor, tenantId: tenant, expiresAt }, csrf };
    if (path === '/api/customer/session')
      return {
        policy: 'hosted-customer-browser-session-v1',
        account: {
          tenantId: tenant,
          customerId: actor,
          label: 'Your account',
          generation: 'a'.repeat(64),
          expiresAt,
        },
        csrf,
        pending: null,
        choices: [],
      };
    if (path === '/api/customer/favourites')
      return {
        page: {
          policy: 'customer-favourites-page-v1',
          tenantId: tenant,
          customerId: actor,
          items: [{ listingId: listing, version: '1', available: true }],
          hasMore: false,
        },
        summaries: [
          {
            listingId: listing,
            title: 'PRIVATE_HOME_CANARY',
            priceMinor: 100000,
            purpose: 'rent',
            rentalPeriod: 'month',
          },
        ],
      };
    if (path === '/api/hosted-staff/session')
      return {
        policy: 'hosted-staff-session-v1',
        account: { tenantId: tenant, actorId: actor, generation: 'a'.repeat(64), expiresAt },
        csrf,
        pending: null,
      };
    if (path === '/api/hosted-staff/branches')
      return {
        page: {
          policy: 'staff-branch-page-v1',
          items: [
            {
              policy: 'staff-branch-current-v1',
              branchId: id(300),
              version: '1',
              name: 'PRIVATE_BRANCH_CANARY',
              active: true,
              recordedAt: '2026-11-20T00:00:00.000Z',
            },
          ],
          nextAfter: null,
        },
      };
    if (path === '/api/staff/reviews')
      return {
        items: [
          {
            listingId: listing,
            revision: 1,
            version: '1',
            title: 'PRIVATE_QUEUE_CANARY',
            amountMinor: null,
            rentPeriod: null,
            submittedAt: null,
          },
        ],
      };
    if (path === '/api/staff/reviews/' + listing + '/1')
      return {
        listingId: listing,
        revision: 1,
        version: '1',
        listingVersion: '1',
        slug: 'private-fixture',
        state: 'pending',
        publicationStatus: 'draft',
        publishedRevision: null,
        availability: 'available',
        lastAvailabilityConfirmedAt: null,
        submittedAt: null,
        submittedBy: actor,
        decidedAt: null,
        decidedBy: null,
        decisionReason: null,
        acceptedPhotoCount: model.liveMedia ? 4 : 0,
        photos: model.liveMedia
          ? Array.from({ length: 4 }, (_, i) => ({
              key: 'synthetic/fixture/' + i + '.webp',
              alt: 'Private fixture ' + i,
            }))
          : [],
        content: {
          title: 'PRIVATE_REVIEW_CANARY',
          description: 'Private submitted description',
          purpose: null,
          propertyType: null,
          bedrooms: null,
          privateBathrooms: null,
          sharedBathrooms: null,
          location: { area: null, town: null, county: null },
          locality: null,
          country: 'KE',
          publicPrecision: 'area',
          latitude: null,
          longitude: null,
          privateAddress: 'PRIVATE_ADDRESS_CANARY',
          amountMinor: null,
          rentPeriod: null,
          pricing: { declaration: 'incomplete', charges: [] },
        },
      };
    throw Error('Unexpected synthetic endpoint ' + path);
  }
  handlers.set(s, async (m) => {
    if (m.method === 'Network.responseReceived') {
      if (model.directPrivate) {
        const r = m.params.response,
          u = new URL(r.url);
        if (u.origin === origin && u.pathname.startsWith('/api/')) {
          model.wireResponses ??= [];
          model.wireResponses.push({
            path: u.pathname,
            status: r.status,
            encoding:
              Object.entries(r.headers).find(
                ([k]) => k.toLowerCase() === 'content-encoding',
              )?.[1] ?? null,
          });
        }
      }
      return;
    }

    if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails.text);
      return;
    }
    if (m.method !== 'Fetch.requestPaused') return;
    const { requestId, request } = m.params;
    const u = new URL(request.url);
    if (u.origin !== origin) {
      await cmd('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
      return;
    }

    if (/^\/api\/private-workspace\/recovery\/[^/]+\/open$/.test(u.pathname)) {
      model.fileOpenRequests530 = (model.fileOpenRequests530 ?? 0) + 1;
      if (model.holdFileOpen530) {
        model.releaseFileOpen530 = () => cmd('Fetch.continueRequest', { requestId });
        return;
      }
    }
    if (
      model.directPrivate &&
      (u.pathname.startsWith('/api/private-workspace/lease/') ||
        u.pathname.startsWith('/api/private-summary/'))
    ) {
      reads++;
      await cmd('Fetch.continueRequest', { requestId });
      return;
    }
    if (model.support && u.pathname === '/api/support-preview/company/lease') {
      reads++;
      const response = await fetch(request.url, { headers: { 'x-preview-instance': id(900) } }),
        body = await response.json();
      if (model.leaseExpiresAt) body.expiresAt = Math.min(model.leaseExpiresAt, Date.now() + 15000);
      const complete = () =>
        fulfil(
          requestId,
          model.leaseStatus ? { error: 'synthetic-denial' } : body,
          model.leaseStatus ?? response.status,
        );
      if (model.holdLease) leaseHeld = complete;
      else await complete();
      return;
    }
    if (model.support && u.pathname === '/api/support-preview/company') {
      reads++;
      const response = await fetch(request.url, { headers: { 'x-preview-instance': id(900) } }),
        body = await response.json();
      const complete = () => fulfil(requestId, body, response.status);
      if (model.holdSupport) held = complete;
      else await complete();
      return;
    }
    if (model.recipient && u.pathname === '/api/invitation-acceptance/lease') {
      reads++;
      const result = await fetch(request.url, { headers: { 'x-preview-instance': id(900) } }),
        body = await result.json();
      if (model.recipientActor) body.actorId = model.recipientActor;
      if (model.recipientEmail) body.recipientEmail = model.recipientEmail;
      if (model.leaseExpiresAt)
        body.expiresAt = new Date(Math.min(model.leaseExpiresAt, Date.now() + 30000)).toISOString();
      const complete = () =>
        fulfil(
          requestId,
          model.leaseStatus ? { error: 'synthetic-recipient-denied' } : body,
          model.leaseStatus ?? result.status,
        );
      if (model.holdLease) leaseHeld = complete;
      else await complete();
      return;
    }
    if (
      model.recipient &&
      u.pathname.startsWith('/api/invitation-acceptance/') &&
      u.pathname.includes('/operations/')
    ) {
      reads++;
      const result = await fetch(request.url, {
          method: request.method,
          headers: {
            'x-preview-instance': id(900),
            ...(request.method === 'POST' ? { 'content-type': 'application/json', origin } : {}),
          },
          ...(request.postData ? { body: request.postData } : {}),
        }),
        body = await result.json();
      const complete = () => fulfil(requestId, body, result.status);
      if (model.holdRecipient) held = complete;
      else await complete();
      return;
    }
    if (u.pathname.startsWith('/api/private-workspace/lease/')) {
      reads++;
      const when = Date.now();
      const body = {
        policy: 'staff-access-lease-v1',
        tenantId: model.leaseTenant ?? tenant,
        actorId: model.leaseActor ?? actor,
        role: model.leaseRole ?? 'admin',
        checkedAt: new Date(when).toISOString(),
        expiresAt: new Date(
          Math.min(model.leaseExpiresAt ?? when + 30000, when + 30000),
        ).toISOString(),
      };
      const complete = () =>
        fulfil(
          requestId,
          model.leaseStatus ? { error: 'synthetic-lease-denied' } : body,
          model.leaseStatus ?? 200,
        );
      if (model.holdLease) leaseHeld = complete;
      else await complete();
      return;
    }
    if (
      model.captureRole &&
      /^\/api\/enquiry-preview\/(admin|agent)\/capture-originals\//.test(u.pathname)
    ) {
      reads++;
      if (model.captureStatus) {
        await fulfil(requestId, { error: 'Synthetic capture unavailable.' }, model.captureStatus);
        return;
      }
      const nonce = model.captureRole === 'agent' ? id(901) : id(900);
      if (request.method === 'POST') {
        const retained = await evaljs(
          'Object.entries(sessionStorage).filter(([k])=>k.startsWith("realtor.sealed-recovery.v1:"))',
        );
        assert.equal(retained.length, 1);
        assert.doesNotMatch(
          JSON.stringify(retained),
          /PRIVATE_CAPTURE_CANARY|synthetic@example.test/,
        );
        model.retainedBeforeDispatch = true;
      }
      const response = await fetch(request.url, {
        method: request.method,
        headers: {
          'x-preview-instance': nonce,
          ...(request.method === 'POST' ? { 'content-type': 'application/json', origin } : {}),
        },
        ...(request.postData ? { body: request.postData } : {}),
      });
      const body = await response.json();
      if (model.captureWrongActor) body.actorId = id(99);
      const complete = () => fulfil(requestId, body, response.status);
      if (model.holdCapture) held = complete;
      else await complete();
      return;
    }
    if (model.summaryKind && u.pathname === '/api/private-summary/' + model.summaryKind) {
      reads++;
      if (model.summaryStatus) {
        await fulfil(requestId, { error: 'Synthetic private read denied.' }, model.summaryStatus);
        return;
      }
      const result = await fetch(request.url, {
        headers: {
          'x-preview-instance': id(900),
          'x-preview-tenant': tenant,
          'x-preview-actor': actor,
        },
      });
      const body = await result.json();
      if (model.summaryWrongScope) body.scope.actorId = id(99);
      const complete = () => fulfil(requestId, body, result.status);
      if (model.holdSummary) held = complete;
      else await complete();
      return;
    }
    if (
      model.sealedKind &&
      u.pathname === '/api/private-workspace/recovery/' + model.sealedKind + '/resolve'
    ) {
      reads++;
      if (model.resolutionStatus) {
        await fulfil(requestId, { error: 'synthetic-denial' }, model.resolutionStatus);
        return;
      }
      const response = await fetch(request.url, {
        method: 'POST',
        headers: { origin, 'x-preview-instance': id(900), 'content-type': 'application/json' },
        body: request.postData,
      });
      const body = await response.json();
      if (model.resolveWrongActor) body.actorId = id(99);
      const complete = () => fulfil(requestId, body, response.status);
      if (model.holdResolution) held = complete;
      else await complete();
      return;
    }
    if (model.recoveryUnavailable && u.pathname.startsWith('/api/private-workspace/recovery/')) {
      await fulfil(requestId, { error: 'synthetic-recovery-unavailable' }, 503);
      return;
    }
    if (
      model.sealedKind &&
      (/^(\/api\/company-settings|\/api\/listing-reports).*\/operations\//.test(u.pathname) ||
        /^\/api\/deletion-(triage|privacy)\/[^/]+\/[^/]+\/[^/]+/.test(u.pathname))
    ) {
      reads++;
      if (model.sealedStatus) {
        await fulfil(requestId, { error: 'unavailable' }, model.sealedStatus);
        return;
      }
      // Assert encrypted retention already exists at the mutation dispatch boundary.
      if (request.method === 'POST') {
        const slots = await evaljs(
          'Object.entries(sessionStorage).filter(([k])=>k.startsWith("realtor.sealed-recovery.v1:"))',
        );
        assert.equal(slots.length, 1);
        assert.doesNotMatch(
          JSON.stringify(slots),
          /PRIVATE_SEALED_ORIGINAL_CANARY|companyName|reason/,
        );
        model.retainedBeforeDispatch = true;
      }
      // Forward to the actual Next BFF/owned HTTP fixture, then withhold only its browser reply.
      const reply = await fetch(request.url, {
        method: request.method,
        headers: {
          'x-preview-instance': id(900),
          ...(request.method === 'POST' ? { 'content-type': 'application/json', origin } : {}),
        },
        ...(request.postData ? { body: request.postData } : {}),
      });
      const body = await reply.json();
      if (model.wrongActor) {
        if (model.sealedKind === 'settings') body.actorId = id(99);
        else if (model.sealedKind.startsWith('deletion-')) body.reviewerId = id(99);
        else body.receipt.actorId = id(99);
      }
      const complete = () => fulfil(requestId, body, reply.status);
      if (model.holdSealed) held = complete;
      else await complete();
      return;
    }
    if (
      model.ordinaryKind &&
      (/^\/api\/staff\/listings\//.test(u.pathname) ||
        u.pathname.startsWith('/api/staff-directory/'))
    ) {
      reads++;
      if (request.method === 'POST') model.ordinaryWrites = (model.ordinaryWrites ?? 0) + 1;
      const command = model.ordinaryCommand;
      let body;
      if (model.ordinaryKind === 'directory')
        body = {
          record: {
            ...command,
            policy: 'staff-branch-record-v1',
            actorId: actor,
            version: '1',
            outcome: 'applied',
            recordedAt: '2026-11-21T17:00:00.000Z',
          },
        };
      else if (model.ordinaryKind === 'allocation-creation')
        body = {
          listingId: command.listingId,
          operationId: command.operationId,
          actorId: actor,
          kind: 'create_listing',
          request: { slug: command.slug, content: command.content },
          outcome: 'created',
          reason: null,
          result: { listingVersion: '1', revision: 1, revisionVersion: '2' },
          completedAt: '2026-11-21T17:00:00.000Z',
        };
      else
        body = {
          listingId: command.listingId,
          operationId: command.operationId,
          actorId: actor,
          kind: 'start_revision',
          request: {
            expectedListingVersion: command.expectedListingVersion,
            predecessor: command.predecessor,
            content: command.content,
          },
          decision: {
            outcome: 'applied',
            reason: null,
            result: { listingVersion: '2', revision: 2, revisionVersion: '2' },
          },
          completedAt: '2026-11-21T17:00:00.000Z',
        };
      const complete = () =>
        fulfil(
          requestId,
          model.ordinaryStatus
            ? { error: 'SYNTHETIC_ACCESS_DENIED', submissionUncertain: false }
            : body,
          model.ordinaryStatus ?? 200,
        );
      if (model.holdOrdinary) held = complete;
      else await complete();
      return;
    }
    if (
      model.referenceKind &&
      /^\/api\/staff\/(reference-catalogues|listings)\//.test(u.pathname)
    ) {
      reads++;
      let body = creationFixture.catalogue();
      if (u.pathname.includes('-operations/')) {
        const input = JSON.parse(request.postData);
        model.referenceCalls535 ??= [];
        model.referenceCalls535.push({
          path: u.pathname,
          input,
          openChecks: model.fileOpenRequests530 ?? 0,
        });

        body = (model.referenceKind === 'creation' ? creationFixture : successorFixture).receipt(
          input,
          creationFixture.catalogue(),
          actor,
        );
      }
      const complete = () =>
        fulfil(
          requestId,
          model.referenceStatus ? { submissionUncertain: true } : body,
          model.referenceStatus ?? 200,
        );
      if (model.holdReference) held = complete;
      else await complete();
      return;
    }
    if (!/^\/(auth\/|api\/customer\/|api\/hosted-staff\/|api\/staff\/reviews)/.test(u.pathname)) {
      await cmd('Fetch.continueRequest', { requestId });
      return;
    }
    if (/sign-out|logout/.test(u.pathname)) {
      model.logouts.push(() => fulfil(requestId, { error: 'synthetic-unconfirmed' }, 503));
      return;
    }
    reads++;
    if (/\/media\/[^/]+\/preview$/.test(u.pathname)) {
      const image = () =>
        cmd('Fetch.fulfillRequest', {
          requestId,
          responseCode: 200,
          responseHeaders: [
            { name: 'content-type', value: 'image/webp' },
            {
              name: 'content-length',
              value: String(
                Buffer.from(
                  'UklGRjQAAABXRUJQVlA4ICgAAACQAQCdASoCAAIAAUAmJYgCdLoAA5gA/vmo7+1Niqnnd+hRsol8wAAA',
                  'base64',
                ).length,
              ),
            },
            { name: 'x-revision-version', value: '1' },
            { name: 'cache-control', value: 'no-store' },
          ],
          body: 'UklGRjQAAABXRUJQVlA4ICgAAACQAQCdASoCAAIAAUAmJYgCdLoAA5gA/vmo7+1Niqnnd+hRsol8wAAA',
        });
      if (model.holdImages) model.imageWaiters.push(image);
      else await image();
      return;
    }
    if (u.pathname.endsWith('/media-gallery')) {
      if (model.liveMedia)
        await fulfil(requestId, {
          kind: 'review_media_gallery',
          listingId: listing,
          revision: 1,
          version: '1',
          state: 'pending',
          photos: Array.from({ length: 4 }, (_, i) => ({
            id: id(100 + i),
            alt: 'Private fixture ' + i,
            position: i,
          })),
        });
      else
        await fulfil(
          requestId,
          { error: 'synthetic-gallery-unavailable' },
          model.galleryStatus ?? 503,
        );
      return;
    }
    if (model.reviewStatus && u.pathname.startsWith('/api/staff/reviews')) {
      await fulfil(requestId, { error: 'synthetic-access-denied' }, model.reviewStatus);
      return;
    }
    const body = data(u.pathname);
    if (model.hold && /favourites|branches|auth\/session|staff\/reviews\//.test(u.pathname)) {
      held = () => fulfil(requestId, body);
      return;
    }
    await fulfil(requestId, body);
  });
  await cmd('Runtime.enable');
  await cmd('Page.enable');
  await cmd('Network.enable');
  await cmd('Emulation.setFocusEmulationEnabled', { enabled: true });
  await cmd('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  let originalScript;
  if (model.originalEntries)
    originalScript = await cmd('Page.addScriptToEvaluateOnNewDocument', {
      source: `for(const [k,v] of ${JSON.stringify(model.originalEntries)})sessionStorage.setItem(k,v);`,
    });
  await cmd('Page.navigate', { url: origin + path });
  // Navigation acknowledgement precedes DOM creation; wait for the requested document's body.
  await until(async () => {
    try {
      return await evaljs(
        `location.href === ${JSON.stringify(new URL(origin + path).href)} && !!document.body && document.readyState !== 'loading'`,
      );
    } catch {
      // The old execution context can disappear while navigation commits.
      return false;
    }
  }, 'requested document body');
  const selector =
    kind === 'support'
      ? 'section[aria-label="Company admin consent"]'
      : kind === 'recipient'
        ? '.staff-workspace'
        : kind.startsWith('capture-')
          ? 'section.intake-card'
          : kind === 'audit'
            ? 'section[aria-label="Private company activity"]'
            : kind === 'push'
              ? 'section[aria-label="Synthetic notification queue"]'
              : kind.startsWith('deletion-')
                ? 'section[aria-labelledby="' +
                  (kind === 'deletion-triage' ? 'triage-heading' : 'privacy-queue') +
                  '"]'
                : kind === 'settings'
                  ? '.settings-grid'
                  : kind === 'report'
                    ? 'section[aria-label="Private report review"]'
                    : kind === 'directory'
                      ? '.staff-workspace'
                      : kind.startsWith('allocation-')
                        ? '.draft-panel[aria-label="Retained listing allocation workspace"]'
                        : kind === 'creation' || kind === 'successor'
                          ? '.draft-panel[aria-label="Reference ' + kind + ' workspace"]'
                          : kind === 'review'
                            ? '.review-workspace-layout'
                            : kind === 'staff'
                              ? '.hosted-staff'
                              : kind === 'customer'
                                ? '.customer-account'
                                : '.hosted-sign-in';
  const privateText =
    kind === 'support'
      ? id(7880)
      : kind === 'recipient'
        ? 'private_recipient_canary@example.invalid'
        : kind.startsWith('capture-')
          ? 'PRIVATE_CAPTURE_CANARY'
          : kind === 'audit'
            ? '9007199254740993'
            : kind === 'push'
              ? '93847'
              : kind === 'settings' || kind === 'report'
                ? 'PRIVATE_SEALED_ORIGINAL_CANARY'
                : kind === 'directory' || kind.startsWith('allocation-')
                  ? 'PRIVATE_STAFF_ORIGINAL_CANARY'
                  : kind === 'creation' || kind === 'successor'
                    ? 'PRIVATE_ORIGINAL_CANARY'
                    : kind === 'review'
                      ? 'PRIVATE_REVIEW_CANARY'
                      : kind === 'staff'
                        ? 'PRIVATE_BRANCH_CANARY'
                        : kind === 'customer'
                          ? 'PRIVATE_HOME_CANARY'
                          : 'You are signed in.';
  const text = () => evaljs(`document.querySelector(${JSON.stringify(selector)})?.innerText || ''`);
  const visible = async () =>
    kind.startsWith('capture-')
      ? evaljs(
          "document.querySelector('section.intake-card textarea')?.value==='PRIVATE_CAPTURE_CANARY'",
        )
      : kind === 'settings' || kind === 'report'
        ? evaljs(
            `document.querySelector(${JSON.stringify(selector + ' pre')})?.textContent.includes(${JSON.stringify(privateText)}) || false`,
          )
        : (await text()).includes(privateText);
  if (
    !model.allowChecking &&
    (kind.startsWith('allocation-') || kind === 'successor' || kind === 'creation') &&
    model.originalEntries?.some(
      ([key]) =>
        key.startsWith('staff-allocation-original-v2:') ||
        key.startsWith('synthetic-reference-successor-original-v1:') ||
        key.startsWith('synthetic-reference-creation-workspace-v1:'),
    )
  ) {
    await until(
      () =>
        evaljs(
          "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Encrypt retained legacy original'&&!b.disabled)",
        ),
      kind + ' explicit migration ready',
    );
    await evaljs(
      "[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Encrypt retained legacy original').click()",
    );
    await until(
      () =>
        evaljs(
          "!Object.keys(sessionStorage).some(k=>k.startsWith('staff-allocation-original-v2:')||k.startsWith('synthetic-reference-successor-original-v1:')||k.startsWith('synthetic-reference-creation-workspace-v1:')) && Object.keys(sessionStorage).some(k=>k.startsWith('realtor.sealed-recovery.v1:'))",
        ),
      kind + ' encrypted migration readback',
    );
    assert.doesNotMatch(
      await evaljs('JSON.stringify(Object.entries(sessionStorage))'),
      /PRIVATE_(?:STAFF_)?ORIGINAL(?:_ADDRESS)?_CANARY/,
    );
    model.migratedLegacyOriginal = true;
  }
  if (!model.allowChecking) await until(visible, kind + ' private initial render');
  return {
    cmd,
    unseed: () =>
      originalScript
        ? cmd('Page.removeScriptToEvaluateOnNewDocument', { identifier: originalScript.identifier })
        : Promise.resolve(),
    evaljs,
    text,
    visible,
    reads: () => reads,
    errors,
    held: () => held,
    leaseHeld: () => leaseHeld,
    click: async (label) =>
      evaljs(
        `(()=>{const b=[...document.querySelectorAll(${JSON.stringify(selector + ' button')})].find(x=>x.textContent.trim()===${JSON.stringify(label)});if(!b||b.disabled)throw Error('Button unavailable');b.click();})()`,
      ),
    close: async () => {
      intentionallyClosedSessions.add(s);
      handlers.delete(s);
      await send('Target.closeTarget', { targetId });
    },
  };
}
async function verifyCrossListingRecovery533(origin, seed, entries, original) {
  const scope = { instanceId: id(900), tenantId: tenant, actorId: actor },
    map = new Map();
  const storage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
  const competing = { ...structuredClone(original), listingId: id(201), operationId: id(99533) };
  successorAllocationSession(storage, scope, id(201)).retain(competing);
  const all = [...entries, ...map].sort(([a], [b]) => a.localeCompare(b)),
    wrongPath = '/listings/' + id(201) + '/successor';
  const snap = (p) => p.evaljs('JSON.stringify(Object.entries(sessionStorage).sort())');
  const enabled = (p, label) =>
    p.evaljs(
      `!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.matches(':disabled'))`,
    );
  async function open() {
    const model = { ...seed, originalEntries: all, allowChecking: true, logouts: [] };
    const page = await tab(origin, wrongPath, 'allocation-successor', model);
    await until(
      () => enabled(page, 'Open retained original workspace'),
      'cross-listing return ready',
    );
    await until(() => enabled(page, 'Save encrypted recovery file'), 'cross-listing export ready');
    assert.equal(await snap(page), JSON.stringify(all));
    assert.ok(!(await page.text()).includes('PRIVATE_STAFF_ORIGINAL_CANARY'));
    assert.equal(await enabled(page, 'Prepare original revision'), false);
    return { page, model };
  }
  const downloads = await mkdtemp(resolve(root, '.staging-artifacts/recovery-cross533-'));
  const first = await open();
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  await first.page.cmd('Runtime.evaluate', {
    expression:
      "[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Save encrypted recovery file').click()",
    userGesture: true,
  });
  await until(async () => {
    const names = (await readdir(downloads)).filter((n) => n.endsWith('.json'));
    return (
      names.length === 1 && (await readFile(resolve(downloads, names[0]), 'utf8')) === entries[0][1]
    );
  }, 'cross-listing exact encrypted download');
  assert.equal(await snap(first.page), JSON.stringify(all));
  assert.equal(first.model.ordinaryWrites ?? 0, 0);
  evidence.tests.push(
    'admin/allocation-successor: wrong-target workspace exports exact ciphertext while preserving the competing legacy original and blocking new allocation',
  );
  await first.page.unseed();
  await first.page.click('Open retained original workspace');
  await until(
    () =>
      first.page.evaljs(
        `location.pathname===${JSON.stringify('/listings/' + listing + '/successor')}&&!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Recover exact original with GET'&&!b.matches(':disabled'))`,
      ),
    'verified original workspace navigation',
  );
  assert.equal(await snap(first.page), JSON.stringify(all));
  assert.equal(first.model.ordinaryWrites ?? 0, 0);
  assert.deepEqual(first.page.errors, []);
  await first.page.close();
  evidence.tests.push(
    'admin/allocation-successor: explicit current-authorized return opens the retained listing workspace without clearing either original or dispatching an allocation',
  );
  async function held() {
    const item = await open();
    item.model.holdFileOpen530 = true;
    await item.page.click('Open retained original workspace');
    await until(() => item.model.releaseFileOpen530, 'cross-listing inspection held');
    return item;
  }
  async function release(item) {
    try {
      await item.model.releaseFileOpen530();
    } catch (e) {
      assert.deepEqual(JSON.parse(e.message), { code: -32602, message: 'Invalid InterceptionId.' });
    }
    await pause(100);
  }
  const sameMap = new Map(),
    sameStore = {
      getItem: (k) => sameMap.get(k) ?? null,
      setItem: (k, v) => sameMap.set(k, v),
      removeItem: (k) => sameMap.delete(k),
    };
  successorAllocationSession(sameStore, scope, listing).retain({
    ...original,
    operationId: id(99535),
  });
  const sameModel = {
    ...seed,
    originalEntries: [...entries, ...sameMap],
    allowChecking: true,
    logouts: [],
  };
  const samePage = await tab(
    origin,
    '/listings/' + listing + '/successor',
    'allocation-successor',
    sameModel,
  );
  await until(
    () => enabled(samePage, 'Encrypt retained legacy original'),
    'same-listing legacy found',
  );
  await until(
    () => enabled(samePage, 'Recover exact original with GET'),
    'same-listing encrypted outcome read enabled',
  );
  assert.equal(await enabled(samePage, 'Replay same original'), false);
  await samePage.click('Recover exact original with GET');
  await until(
    () =>
      samePage.evaljs(
        'Object.keys(sessionStorage).filter(k=>k.startsWith("realtor.sealed-recovery.v1:")).length===0',
      ),
    'same-listing exact receipt releases ciphertext',
  );
  assert.equal(
    await samePage.evaljs(`sessionStorage.getItem(${JSON.stringify([...sameMap.keys()][0])})`),
    [...sameMap.values()][0],
  );
  assert.equal(sameModel.ordinaryWrites ?? 0, 0);
  assert.deepEqual(samePage.errors, []);
  await samePage.close();
  evidence.tests.push(
    'admin/allocation-successor: exact GET recovery releases only the confirmed encrypted original while a same-listing competing legacy original remains unchanged and replay is blocked',
  );
  const cancelled = await held();
  await cancelled.page.click('Stop opening retained workspace');
  await until(
    async () =>
      !(await cancelled.page.evaljs(
        "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Stop opening retained workspace')",
      )),
    'navigation cancellation settled',
  );
  await release(cancelled);
  assert.equal(await snap(cancelled.page), JSON.stringify(all));
  assert.equal(await cancelled.page.evaljs('location.pathname'), wrongPath);
  assert.equal(cancelled.model.ordinaryWrites ?? 0, 0);
  await cancelled.page.close();
  evidence.tests.push(
    'admin/allocation-successor: cancelling a held cross-listing authority check preserves both originals and refuses late navigation',
  );
  const logout = await held();
  await logout.page.evaljs(
    "(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signing-out'});c.close()})()",
  );
  await until(
    () =>
      logout.page.evaljs('!!document.querySelector(\'section[aria-label="Private view closed"]\')'),
    'cross-listing logout closed',
  );
  await release(logout);
  assert.equal(await snap(logout.page), JSON.stringify(all));
  assert.equal(await logout.page.evaljs('location.pathname'), wrongPath);
  assert.equal(logout.model.ordinaryWrites ?? 0, 0);
  await logout.page.close();
  evidence.tests.push(
    'admin/allocation-successor: logout clears a held cross-listing return and its late authority reply cannot navigate or repopulate private content',
  );
  for (const field of ['actorId', 'tenantId', 'role']) {
    const denied = await open(),
      count = wireRecoveryChecks530;
    try {
      assert.equal(wireRecoveryAuthority530, null);
      wireRecoveryAuthority530 = field === 'role' ? { role: 'agent' } : { [field]: id(99534) };
      await denied.page.click('Open retained original workspace');
      await until(
        () => wireRecoveryChecks530 > count,
        'cross-listing actual current authority check',
      );
      await until(
        () =>
          denied.page.evaljs(
            '!!document.querySelector(\'section[aria-label="Private view closed"]\')',
          ),
        'cross-listing settled current denial',
      );
      assert.equal(await snap(denied.page), JSON.stringify(all));
      assert.equal(await denied.page.evaljs('location.pathname'), wrongPath);
      assert.equal(denied.model.ordinaryWrites ?? 0, 0);
    } finally {
      wireRecoveryAuthority530 = null;
      await denied.page.close();
    }
    evidence.tests.push(
      'admin/allocation-successor: current HTTP ' +
        field +
        ' change refuses cross-listing navigation and preserves both original records',
    );
  }
  const changed = await held(),
    cipherKey = entries[0][0];
  const response = await fetch(
    origin + '/api/private-workspace/recovery/allocation-successor/seal',
    {
      method: 'POST',
      headers: {
        origin,
        'x-preview-instance': scope.instanceId,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ scope, command: { ...original, listingId: id(201) } }),
    },
  );
  assert.equal(response.status, 200);
  const replacement = JSON.stringify(await response.json());
  await changed.page.evaljs(
    `sessionStorage.setItem(${JSON.stringify(cipherKey)},${JSON.stringify(replacement)})`,
  );
  await release(changed);
  await until(
    () => enabled(changed.page, 'Retry loading retained original'),
    'changed-original explicit retry offered',
  );
  assert.equal(await changed.page.evaljs('location.pathname'), wrongPath);
  assert.equal(
    await changed.page.evaljs(`sessionStorage.getItem(${JSON.stringify(cipherKey)})`),
    replacement,
  );
  assert.equal(
    await changed.page.evaljs(`sessionStorage.getItem(${JSON.stringify([...map.keys()][0])})`),
    [...map.values()][0],
  );
  assert.equal(changed.model.ordinaryWrites ?? 0, 0);
  await changed.page.close();
  evidence.tests.push(
    'admin/allocation-successor: valid same-operation ciphertext replacement during inspection blocks stale navigation and preserves the new ciphertext plus competing legacy record',
  );
}
async function verifyRecoveryFileTransfer529(origin, path, kind, model, entries, label = kind) {
  const before = [sealedWrites, captureWrites, capturePosts, supportWrites];
  const base = {
    ...model,
    originalEntries: undefined,
    holdLease: false,
    holdSealed: false,
    holdCapture: false,
    holdSupport: false,
    allowChecking: true,
    logouts: [],
  };
  const seeded = await tab(origin, path, kind, { ...base, originalEntries: entries });
  const snapshot = (page) =>
    page.evaljs(
      'JSON.stringify(Object.entries(sessionStorage).filter(([k])=>k.startsWith("realtor.sealed-recovery.v1:")).sort())',
    );
  const ready = (page) =>
    until(
      () => page.evaljs("!!document.querySelector('input[type=file]:not(:disabled)')"),
      label + ' file chooser ready',
    );
  const downloads = await mkdtemp(resolve(root, '.staging-artifacts/recovery-file529-'));
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  await until(
    () =>
      seeded.evaljs(
        "!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Save encrypted recovery file'&&!b.disabled)",
      ),
    label + ' export ready',
  );
  await seeded.cmd('Runtime.evaluate', {
    expression:
      "[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Save encrypted recovery file').click()",
    userGesture: true,
  });
  let file;
  await until(async () => {
    const files = (await readdir(downloads)).filter((n) => n.endsWith('.json'));
    if (files.length !== 1) return false;
    file = resolve(downloads, files[0]);
    try {
      return (await readFile(file, 'utf8')) === entries[0][1];
    } catch {
      return false;
    }
  }, label + ' actual encrypted file download');
  assert.equal(await snapshot(seeded), JSON.stringify(entries));
  await seeded.close();
  const fresh = await tab(origin, path, kind, { ...base });
  await ready(fresh);
  assert.equal(await snapshot(fresh), '[]');
  async function choose(page) {
    const dom = await page.cmd('DOM.getDocument');
    const input = await page.cmd('DOM.querySelector', {
      nodeId: dom.root.nodeId,
      selector: 'input[type=file]',
    });
    assert.ok(input.nodeId);
    await page.cmd('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [file] });
  }
  await choose(fresh);
  await until(
    async () => (await snapshot(fresh)) === JSON.stringify(entries),
    label + ' explicit same ciphertext import',
  );
  await until(
    () =>
      fresh.evaljs(
        "document.body.innerText.includes('Encrypted original restored for inspection. No change was sent.')",
      ),
    label + ' import settled',
  );
  assert.equal(await fresh.evaljs("document.querySelector('input[type=file]').disabled"), true);
  assert.deepEqual([sealedWrites, captureWrites, capturePosts, supportWrites], before);
  assert.deepEqual(fresh.errors, []);
  await fresh.close();
  evidence.tests.push(
    'admin/' +
      label +
      ': actual ciphertext download survives target closure and explicit new-target file import with no mutation or replacement',
  );
  const late = await tab(origin, path, kind, { ...base });
  await ready(late);
  await late.evaljs(
    '(()=>{const original=File.prototype.text;File.prototype.text=function(){return original.call(this).then(raw=>new Promise(resolve=>{globalThis.__releaseFile529=()=>resolve(raw)}))}})()',
  );
  await choose(late);
  await until(
    () => late.evaljs("typeof globalThis.__releaseFile529==='function'"),
    label + ' file text held',
  );
  await late.evaljs(
    "(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signing-out'});c.close()})()",
  );
  await until(
    () => late.evaljs("!document.querySelector('input[type=file]')"),
    label + ' file reader unmounted on logout',
  );
  await late.evaljs('globalThis.__releaseFile529()');
  await pause(100);
  assert.equal(await snapshot(late), '[]');
  assert.equal(
    await late.evaljs(
      "document.body.innerText.includes('Encrypted original restored for inspection')",
    ),
    false,
  );
  assert.deepEqual([sealedWrites, captureWrites, capturePosts, supportWrites], before);
  assert.deepEqual(late.errors, []);
  await late.close();
  evidence.tests.push(
    'admin/' +
      label +
      ': logout aborts held File.text and late completion cannot populate storage or repaint recovery',
  );

  // Explicit cancellation belongs to the file operation, outside its disabled fieldset.
  const cancellation = await tab(origin, path, kind, { ...base });
  await ready(cancellation);
  await cancellation.evaljs(
    '(()=>{const original=File.prototype.text;File.prototype.text=function(){return original.call(this).then(raw=>new Promise(resolve=>{globalThis.__releaseFile530=()=>resolve(raw)}))}})()',
  );
  await choose(cancellation);
  await until(
    () => cancellation.evaljs("typeof globalThis.__releaseFile530==='function'"),
    label + ' cancellable file held',
  );
  await until(
    () =>
      cancellation.evaljs(
        "!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Stop file recovery'&&!b.disabled)",
      ),
    label + ' usable file stop action',
  );
  await cancellation.click('Stop file recovery');
  await until(
    () =>
      cancellation.evaljs(
        "![...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Stop file recovery')",
      ),
    label + ' file cancellation settled',
  );
  await cancellation.evaljs('globalThis.__releaseFile530()');
  await pause(100);
  assert.equal(await snapshot(cancellation), '[]');
  assert.equal(
    await cancellation.evaljs(
      "document.body.innerText.includes('Encrypted original restored for inspection')",
    ),
    false,
  );
  assert.deepEqual([sealedWrites, captureWrites, capturePosts, supportWrites], before);
  assert.deepEqual(cancellation.errors, []);
  await cancellation.close();
  evidence.tests.push(
    'admin/' +
      label +
      ': explicit file read cancellation stays usable outside disabled controls and rejects late text without storage or mutation',
  );
  const exportModel = { ...base, originalEntries: entries };
  const exporting = await tab(origin, path, kind, exportModel);
  await until(
    () =>
      exporting.evaljs(
        "!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Save encrypted recovery file'&&!b.disabled)",
      ),
    label + ' cancel export ready',
  );
  const noDownloads = await mkdtemp(resolve(root, '.staging-artifacts/recovery-cancel530-'));
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: noDownloads });
  exportModel.holdFileOpen530 = true;
  await exporting.click('Save encrypted recovery file');
  await until(() => exportModel.releaseFileOpen530, label + ' export authority held');
  await exporting.click('Stop file recovery');
  await until(
    () =>
      exporting.evaljs(
        "![...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Stop file recovery')",
      ),
    label + ' export cancellation settled',
  );
  try {
    await exportModel.releaseFileOpen530();
  } catch (error) {
    assert.deepEqual(JSON.parse(error.message), {
      code: -32602,
      message: 'Invalid InterceptionId.',
    });
  }
  exportModel.holdFileOpen530 = false;
  await pause(100);
  assert.equal(await snapshot(exporting), JSON.stringify(entries));
  assert.deepEqual(await readdir(noDownloads), []);
  assert.deepEqual([sealedWrites, captureWrites, capturePosts, supportWrites], before);
  evidence.tests.push(
    'admin/' +
      label +
      ': cancelled encrypted export keeps its original and cannot download after a late authority reply',
  );
  // A separate valid ciphertext must not replace the pending original even via forced file events.
  const envelope = JSON.parse(entries[0][1]);
  async function codec(action, value) {
    const response = await fetch(
      origin + '/api/private-workspace/recovery/' + envelope.kind + '/' + action,
      {
        method: 'POST',
        headers: {
          origin,
          'x-preview-instance': envelope.scope.instanceId,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          scope: envelope.scope,
          [action === 'open' ? 'envelope' : 'command']: value,
        }),
      },
    );
    assert.equal(response.status, 200);
    return response.json();
  }
  const command = await codec('open', envelope),
    competingCommand =
      command.policy === 'reference-successor-recovery-original-v1' ||
      command.policy === 'reference-creation-recovery-original-v1'
        ? {
            ...command,
            operationId: id(99530),
            command: { ...command.command, operationId: id(99530) },
          }
        : { ...command, operationId: id(99530) },
    competing = await codec('seal', competingCommand);
  const competingFile = resolve(noDownloads, 'competing-original.json');
  await writeFile(competingFile, JSON.stringify(competing));
  const openCount = exportModel.fileOpenRequests530;
  const dom = await exporting.cmd('DOM.getDocument'),
    node = await exporting.cmd('DOM.querySelector', {
      nodeId: dom.root.nodeId,
      selector: 'input[type=file]',
    });
  assert.equal(await exporting.evaljs("document.querySelector('input[type=file]').disabled"), true);
  await exporting.cmd('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [competingFile] });
  await pause(100);
  assert.equal(await snapshot(exporting), JSON.stringify(entries));
  assert.equal(exportModel.fileOpenRequests530, openCount);
  assert.deepEqual([sealedWrites, captureWrites, capturePosts, supportWrites], before);
  assert.deepEqual(exporting.errors, []);
  await exporting.close();
  evidence.tests.push(
    'admin/' +
      label +
      ': another valid encrypted original cannot replace a pending original or trigger an authority open or mutation',
  );
  // Reference authors may currently be either agent or admin. Mid-BFF role changes are
  // rejected by the captured-role BFF tests; a role changed before a new check is not an admin-only denial.
  for (const field of label === 'reference-successor' || label === 'reference-creation'
    ? ['actorId', 'tenantId']
    : ['actorId', 'tenantId', 'role']) {
    const denied = await tab(origin, path, kind, { ...base });
    await ready(denied);
    await denied.evaljs(
      '(()=>{const original=File.prototype.text;File.prototype.text=function(){return original.call(this).then(raw=>new Promise(resolve=>{globalThis.__releaseAuthority530=()=>resolve(raw)}))}})()',
    );
    await choose(denied);
    await until(
      () => denied.evaljs("typeof globalThis.__releaseAuthority530==='function'"),
      label + ' authority file held',
    );
    const checked = wireRecoveryChecks530;
    assert.equal(wireRecoveryAuthority530, null);
    try {
      wireRecoveryAuthority530 =
        field === 'role'
          ? { role: kind === 'capture-agent' ? 'admin' : 'agent' }
          : { [field]: id(99531) };
      await denied.evaljs('globalThis.__releaseAuthority530()');
      await until(
        () => wireRecoveryChecks530 > checked,
        label + ' actual BFF rechecks changed ' + field,
      );
      await until(
        () =>
          denied.evaljs(
            "![...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Stop file recovery') && (!document.querySelector('input[type=file]')||document.querySelector('input[type=file]').disabled)",
          ),
        label + ' changed authority refusal',
      );
      assert.equal(await snapshot(denied), '[]');
      assert.equal(
        await denied.evaljs(
          "document.body.innerText.includes('Encrypted original restored for inspection')",
        ),
        false,
      );
      assert.deepEqual([sealedWrites, captureWrites, capturePosts, supportWrites], before);
      assert.equal(await readFile(file, 'utf8'), entries[0][1]);
    } finally {
      wireRecoveryAuthority530 = null;
      await denied.close();
    }
    evidence.tests.push(
      'admin/' +
        label +
        ': real BFF current HTTP ' +
        field +
        ' change during file reading refuses restoration and preserves the saved ciphertext without mutation',
    );
  }
}
try {
  await mkdir(resolve(root, '.staging-artifacts'), { recursive: true });
  const profile = await mkdtemp(resolve(root, '.staging-artifacts/session-browser470-'));
  let chrome = process.env.REALTOR_CHROME_PATH;
  if (!chrome) {
    for (const c of process.platform === 'win32'
      ? [
          'C:/Program Files/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        ]
      : ['/usr/bin/google-chrome', '/usr/bin/chromium'])
      try {
        await access(c);
        chrome = c;
        break;
      } catch {}
  }
  assert.ok(chrome, 'An installed Chromium is required; this check must never silently skip.');
  const child = spawn(
    chrome,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      '--user-data-dir=' + profile,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--disable-extensions',
      'about:blank',
    ],
    { cwd: root, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  children.push(child);
  child.stderr.on('data', () => {});
  let endpoint;
  await until(async () => {
    try {
      const v = (await readFile(resolve(profile, 'DevToolsActivePort'), 'utf8'))
        .trim()
        .split(/\r?\n/);
      endpoint = 'ws://127.0.0.1:' + v[0] + v[1];
      return true;
    } catch {
      return false;
    }
  }, 'owned headless browser');
  socket = new WebSocket(endpoint);
  await once(socket, 'open');
  socket.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id) {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      clearTimeout(p.timer);
      m.error ? p.rej(Error(JSON.stringify(m.error))) : p.res(m.result);
    } else {
      const h = handlers.get(m.sessionId);
      if (h)
        h(m).catch((e) => {
          if (
            intentionallyClosedSessions.has(m.sessionId) &&
            e.message === '{"code":-32001,"message":"Session with given id not found."}'
          ) {
            evidence.cancelledDetachedReplies = (evidence.cancelledDetachedReplies ?? 0) + 1;
            return;
          }
          console.error(e);
          process.exitCode = 1;
        });
    }
  });
  evidence.browser = (await send('Browser.getVersion')).product;
  for (const app of ['web', 'admin']) {
    const origin = await start(app);
    if (app === 'admin') {
      const recoveryPath = '/api/private-workspace/recovery/settings/seal';
      const closed = await fetch(origin + recoveryPath, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin, 'x-preview-instance': id(900) },
        body: JSON.stringify({
          scope: { instanceId: id(900), tenantId: tenant, actorId: actor },
          command: { private: 'PRIVATE_PRODUCTION_RECOVERY_CANARY' },
        }),
      });
      assert.equal(closed.status, 503);
      assert.match(closed.headers.get('cache-control'), /no-store/);
      assert.doesNotMatch(await closed.text(), /PRIVATE_PRODUCTION_RECOVERY_CANARY/);
      assert.equal((await fetch(origin + recoveryPath)).status, 405);
      assert.equal(
        (await fetch(origin + '/api/private-workspace/recovery/unknown/seal', { method: 'POST' }))
          .status,
        404,
      );
      evidence.productionRecoveryRouteCasesPassed = 3; // HTTP route checks, not additional browser workflow cases.
    }

    for (const kind of app === 'web' ? ['customer', 'signin'] : ['staff', 'signin']) {
      const path = kind === 'customer' ? '/account' : kind === 'staff' ? '/' : '/sign-in';
      const model = { expiresAt: Date.now() + 120000, logouts: [], hold: false };
      const a = await tab(origin, path, kind, model),
        b = await tab(origin, path, kind, model);
      if (kind === 'staff') {
        await b.click('Edit branch');
        await b.evaljs(
          `(()=>{const inputs=[...document.querySelectorAll('.hosted-staff input')];for(const x of inputs.filter(x=>x.type==='text')){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(x,'PRIVATE_DRAFT_CANARY');x.dispatchEvent(new Event('input',{bubbles:true}));}})()`,
        );
      }
      if (kind === 'staff')
        assert.equal(
          await b.evaljs(
            `!![...document.querySelectorAll('.hosted-staff input')].find(x=>x.value==='PRIVATE_DRAFT_CANARY')`,
          ),
          true,
        );
      await a.click('Sign out');
      await until(async () => !(await b.visible()), kind + ' peer clear');
      await until(() => model.logouts.length === 1, 'pending logout request');
      const n = b.reads();
      await b.evaljs(
        `window.dispatchEvent(new Event('focus'));window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));document.dispatchEvent(new Event('visibilitychange'));`,
      );
      await pause(300);
      assert.equal(b.reads(), n, 'logout barrier must prevent background reauthentication');
      assert.equal(await b.visible(), false);
      assert.equal(await a.visible(), false);
      await model.logouts.shift()();
      await pause(300);
      assert.equal(await b.visible(), false);
      assert.equal(await a.visible(), false, 'failed logout stays cleared');
      assert.doesNotMatch(await b.text(), /PRIVATE_(HOME|BRANCH|DRAFT)_CANARY/);
      assert.equal(
        await b.evaljs(
          `!![...document.querySelectorAll('input,textarea')].find(x=>/PRIVATE_.*_CANARY/.test(x.value))`,
        ),
        false,
      );
      evidence.tests.push(
        app +
          '/' +
          kind +
          ': pending and failed logout clear both tabs; foreground/BFCache events do not reload',
      );
      const refresh =
        kind === 'customer'
          ? 'Refresh account'
          : kind === 'staff'
            ? 'Refresh branches and retained action'
            : 'Check sign-in';
      const clearedPeerReads = a.reads();
      await b.click(refresh);
      await until(b.visible, 'deliberate recheck');
      await pause(250);
      assert.equal(
        a.reads(),
        clearedPeerReads,
        'a deliberate check in one tab must not automatically reopen a cleared peer',
      );
      assert.equal(
        await a.visible(),
        false,
        'cleared peer remains locked until its own deliberate check',
      );
      // A notification never unlocks a cleared tab. Explicit recheck is local to its caller.
      await a.evaljs(
        `(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed'});c.close();})()`,
      );
      await until(async () => !(await b.visible()), 'legacy invalidation');
      const reads = b.reads();
      await pause(150);
      assert.equal(b.reads(), reads);
      await a.evaljs(
        `(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signed-in'});c.close();})()`,
      );
      await pause(250);
      assert.equal(
        await b.visible(),
        false,
        'sign-in notification must not unlock an invalidated tab',
      );
      assert.equal(b.reads(), reads, 'cleared tab does not automatically recheck');
      await b.click(refresh);
      await until(b.visible, 'explicit recheck after sign-in notification');
      assert.ok(b.reads() > reads);
      const activeReads = b.reads();
      await a.evaljs(
        `(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signed-in'});c.close();})()`,
      );
      await until(
        async () => b.reads() > activeReads && (await b.visible()),
        'active view rechecks changed authority',
      );
      {
        model.hold = true;
        await b.click(refresh);
        await until(() => b.held(), 'held private response');
        await a.evaljs(
          `(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signing-out'});c.close();})()`,
        );
        await pause(150);
        await b
          .held()()
          .catch(() => {});
        await pause(250);
        assert.equal(await b.visible(), false, 'late private response cannot repaint');
        model.hold = false;
        evidence.tests.push(
          app + '/' + kind + ': late private response discarded after logout invalidation',
        );
      }
      assert.deepEqual(a.errors, []);
      assert.deepEqual(b.errors, []);
      await a.close();
      await b.close();
      model.expiresAt = Date.now() + 3000;
      const exp = await tab(origin, path, kind, model);
      await until(async () => !(await exp.visible()), kind + ' session expiry', 10000);
      const count = exp.reads();
      await exp.evaljs(
        `window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));`,
      );
      await pause(200);
      assert.equal(exp.reads(), count);
      assert.equal(await exp.visible(), false);
      await exp.close();
      evidence.tests.push(
        app +
          '/' +
          kind +
          ': expiry and sign-in notifications cannot unlock cleared views; legacy messages fail closed; explicit checks are local',
      );
    }
    if (app === 'admin') {
      const reviewOrigin = await start('admin', true);
      const path = '/reviews?listingId=' + listing + '&revision=1';
      const model = { expiresAt: Date.now() + 120000, logouts: [], hold: false };
      const a = await tab(reviewOrigin, path, 'review', model),
        b = await tab(reviewOrigin, path, 'review', model);
      await b.evaljs(
        `(()=>{const x=document.querySelector('.review-workspace-layout textarea');if(!x)throw Error('Missing review reason');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(x,'PRIVATE_REASON_CANARY');x.dispatchEvent(new Event('input',{bubbles:true}));})()`,
      );
      assert.equal(
        await b.evaljs(`document.querySelector('textarea').value`),
        'PRIVATE_REASON_CANARY',
      );
      model.hold = true;
      await b.click('Check latest review');
      await until(() => b.held(), 'held review refresh');
      await a.evaljs(
        `(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signing-out'});c.close();})()`,
      );
      await until(
        async () => !(await a.visible()) && !(await b.visible()),
        'review tabs clear immediately',
      );
      await b
        .held()()
        .catch(() => {});
      await pause(200);
      const count = b.reads();
      await b.evaljs(
        `window.dispatchEvent(new Event('focus'));window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signed-in'});c.close();})()`,
      );
      await pause(200);
      assert.equal(b.reads(), count);
      assert.doesNotMatch(await b.text(), /PRIVATE_(REVIEW|QUEUE|ADDRESS|REASON)_CANARY/);
      assert.equal(
        await b.evaljs(`!!document.querySelector('.review-workspace-layout textarea')`),
        false,
      );
      assert.equal(
        await b.evaljs(
          `!![...document.querySelectorAll('.review-workspace-layout button')].find(x=>x.textContent.includes('Approve synthetic'))`,
        ),
        false,
      );
      assert.deepEqual(a.errors, []);
      assert.deepEqual(b.errors, []);
      await a.close();
      await b.close();
      evidence.tests.push(
        'admin/review: two-tab logout clears cards/address/reason/media subtree; late refresh and sign-in hints cannot restore or dispatch cached decisions',
      );
      for (const status of [401, 403]) {
        const denied = { expiresAt: Date.now() + 120000, logouts: [], hold: false };
        const c = await tab(reviewOrigin, path, 'review', denied);
        denied.reviewStatus = status;
        await c.click('Check latest review');
        await until(async () => !(await c.visible()), 'review denial ' + status);
        assert.doesNotMatch(await c.text(), /PRIVATE_(REVIEW|QUEUE|ADDRESS)_CANARY/);
        const n = c.reads();
        await c.click('Refresh queue');
        await pause(150);
        assert.equal(c.reads(), n, 'locked preview cannot dispatch another private request');
        assert.deepEqual(c.errors, []);
        await c.close();
        evidence.tests.push(
          'admin/review: HTTP ' +
            status +
            ' clears loaded private content and blocks further preview requests',
        );
      }
      const media = { expiresAt: Date.now() + 120000, logouts: [], hold: false };
      const c = await tab(reviewOrigin, path, 'review', media);
      media.galleryStatus = 403;
      await c.click('Check latest review');
      await until(async () => !(await c.visible()), 'gallery denial clears parent review');
      assert.doesNotMatch(await c.text(), /PRIVATE_(REVIEW|QUEUE|ADDRESS)_CANARY/);
      assert.deepEqual(c.errors, []);
      await c.close();
      evidence.tests.push('admin/review: denied gallery clears the containing private review');
      const shownMedia = {
        expiresAt: Date.now() + 120000,
        logouts: [],
        hold: false,
        liveMedia: true,
      };
      const loaded = await tab(reviewOrigin, path, 'review', shownMedia);
      await until(
        () =>
          loaded.evaljs(
            `(()=>{const a=[...document.querySelectorAll('.review-image-grid img')];return a.length===4&&a.every(x=>x.complete&&x.naturalWidth===2);})()`,
          ),
        'four decoded private WebP fixtures',
      );
      const urls = await loaded.evaljs(
        `(()=>{window.revokedPrivateUrls=[];const revoke=URL.revokeObjectURL.bind(URL);URL.revokeObjectURL=u=>{window.revokedPrivateUrls.push(u);revoke(u)};return [...document.querySelectorAll('.review-image-grid img')].map(x=>x.src)})()`,
      );
      await loaded.evaljs(
        `(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signed-out'});c.close()})()`,
      );
      await until(
        async () => !(await loaded.visible()),
        'shared boundary removes decoded private media',
      );
      await until(
        async () => (await loaded.evaljs('window.revokedPrivateUrls')).length === 4,
        'all owned private blob URLs revoked',
      );
      assert.deepEqual((await loaded.evaljs('window.revokedPrivateUrls')).sort(), urls.sort());
      assert.equal(
        await loaded.evaljs(`document.querySelectorAll('.review-image-grid img').length`),
        0,
      );
      assert.deepEqual(loaded.errors, []);
      await loaded.close();
      evidence.tests.push(
        'admin/private boundary: account change unmounts private media and revokes all four decoded WebP blob URLs',
      );
      const waitingMedia = {
        expiresAt: Date.now() + 120000,
        logouts: [],
        hold: false,
        liveMedia: true,
        holdImages: true,
        imageWaiters: [],
      };
      const waiting = await tab(reviewOrigin, path, 'review', waitingMedia);
      await until(
        () => waitingMedia.imageWaiters.length === 2,
        'two concurrent private image reads held',
      );
      await waiting.evaljs(
        `(()=>{window.latePrivateUrls=0;const create=URL.createObjectURL.bind(URL);URL.createObjectURL=b=>{window.latePrivateUrls++;return create(b)};const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signed-out'});c.close()})()`,
      );
      await until(
        async () => !(await waiting.visible()),
        'shared boundary removes pending private image subscriptions',
      );
      for (const release of waitingMedia.imageWaiters) await release().catch(() => {});
      await pause(200);
      assert.equal(
        await waiting.evaljs('window.latePrivateUrls'),
        0,
        'late image replies cannot create private blob URLs after unmount',
      );
      assert.deepEqual(waiting.errors, []);
      await waiting.close();
      evidence.tests.push(
        'admin/private boundary: pending private image reads cancel and late replies create no blob URL',
      );
      const checking = {
        expiresAt: Date.now() + 120000,
        logouts: [],
        hold: false,
        holdLease: true,
        allowChecking: true,
      };
      const gate = await tab(reviewOrigin, path, 'review', checking);
      await until(() => gate.leaseHeld(), 'initial current-access read held');
      assert.equal(await gate.visible(), false);
      assert.equal(gate.reads(), 1, 'private data reads must not start before current access');
      assert.equal(
        await gate.evaljs(`document.querySelectorAll('.review-workspace-layout textarea').length`),
        0,
      );
      await gate.leaseHeld()();
      await until(gate.visible, 'initial server lease permits the current view');
      await gate.close();
      evidence.tests.push(
        'admin/private lease: initial private children and data requests wait for fresh scoped server access',
      );
      const idle = {
        expiresAt: Date.now() + 120000,
        logouts: [],
        hold: false,
        leaseExpiresAt: Date.now() + 5000,
      };
      const expiry = await tab(reviewOrigin, path, 'review', idle);
      await until(async () => !(await expiry.visible()), 'private view idle expiry', 10000);
      const expiryReads = expiry.reads();
      await expiry.evaljs(
        `window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'))`,
      );
      await pause(200);
      assert.equal(expiry.reads(), expiryReads);
      assert.deepEqual(expiry.errors, []);
      await expiry.close();
      evidence.tests.push(
        'admin/private lease: verified deadline closes an idle private view and foreground events cannot reopen it',
      );
      const forbidden = { expiresAt: Date.now() + 120000, logouts: [], hold: false };
      const deniedLease = await tab(reviewOrigin, path, 'review', forbidden);
      forbidden.leaseStatus = 403;
      await deniedLease.evaljs(`window.dispatchEvent(new Event('focus'))`);
      await until(async () => !(await deniedLease.visible()), 'current lease denied');
      const deniedCount = deniedLease.reads();
      forbidden.leaseStatus = undefined;
      await deniedLease.evaljs(`window.dispatchEvent(new Event('focus'))`);
      await pause(150);
      assert.equal(deniedLease.reads(), deniedCount);
      await deniedLease.close();
      evidence.tests.push(
        'admin/private lease: fresh access denial closes the view without automatic reauthorization',
      );
      const changed = { expiresAt: Date.now() + 120000, logouts: [], hold: false };
      const roleChange = await tab(reviewOrigin, path, 'review', changed);
      changed.leaseRole = 'agent';
      await roleChange.evaljs(`window.dispatchEvent(new Event('focus'))`);
      await until(async () => !(await roleChange.visible()), 'current role changed');
      await roleChange.close();
      evidence.tests.push(
        'admin/private lease: changed current role cannot retain the prior moderation view',
      );
      const delayed = {
        expiresAt: Date.now() + 120000,
        logouts: [],
        hold: false,
        leaseExpiresAt: Date.now() + 3500,
      };
      const lateLease = await tab(reviewOrigin, path, 'review', delayed);
      delayed.holdLease = true;
      await lateLease.evaljs(`window.dispatchEvent(new Event('focus'))`);
      await until(() => lateLease.leaseHeld(), 'renewal held before deadline');
      await until(
        async () => !(await lateLease.visible()),
        'held lease cannot outlive private deadline',
        10000,
      );
      await lateLease
        .leaseHeld()()
        .catch(() => {});
      await pause(200);
      assert.equal(await lateLease.visible(), false);
      await lateLease.close();
      evidence.tests.push(
        'admin/private lease: late renewal response cannot extend or reopen an expired view',
      );
      const hidden = { expiresAt: Date.now() + 120000, logouts: [], hold: false };
      const d = await tab(reviewOrigin, path, 'review', hidden);
      await d.evaljs(`window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));`);
      await until(async () => !(await d.visible()), 'review pagehide clear');
      assert.doesNotMatch(await d.text(), /PRIVATE_(REVIEW|QUEUE|ADDRESS)_CANARY/);
      assert.deepEqual(d.errors, []);
      await d.close();
      evidence.tests.push(
        'admin/review: pagehide removes private rendering before a persisted-page restore',
      );
    }
  }
  const referenceOrigin = await start('admin', 'references');
  for (const kind of ['creation', 'successor']) {
    const fixture = kind === 'creation' ? creationFixture : successorFixture;
    const original = structuredClone(fixture.command(200));
    original.content.title = 'PRIVATE_ORIGINAL_CANARY';
    original.content.privateAddress = 'PRIVATE_ORIGINAL_ADDRESS_CANARY';
    const map = new Map(),
      store = {
        getItem: (k) => map.get(k) ?? null,
        setItem: (k, v) => map.set(k, v),
        removeItem: (k) => map.delete(k),
      };
    const identity = { instanceId: id(900), tenantId: tenant, actorId: actor };
    if (kind === 'creation')
      openReferenceCreationEntry(store, identity, () => listing).session.retain(
        original,
        fixture.catalogue(),
      );
    else
      referenceSuccessorSession(store, { ...identity, listingId: listing }).retain(
        original,
        fixture.catalogue(),
      );
    const seed = () => ({
      referenceKind: kind,
      originalEntries: [...map],
      expiresAt: Date.now() + 120000,
      logouts: [],
      hold: false,
    });
    const route = kind === 'creation' ? '/listings/new' : '/listings/' + listing + '/successor';
    const snapshot = (t) => t.evaljs('JSON.stringify(Object.entries(sessionStorage).sort())');
    const closeCheck = async (t, before) => {
      await until(async () => !(await t.visible()), kind + ' private view cleared');
      assert.equal(await snapshot(t), before, 'uncertain original must remain byte-for-byte');
      assert.equal(await t.evaljs("document.querySelectorAll('input,textarea,select').length"), 0);
      assert.doesNotMatch(await t.evaljs('document.body.innerText'), /PRIVATE_ORIGINAL/);
    };
    const m = seed(),
      t = await tab(referenceOrigin, route, kind, m),
      before = await snapshot(t);
    m.holdReference = true;
    await t.click('Recover original');
    await until(() => t.held(), kind + ' recovery held');
    await t.evaljs(
      "(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signing-out'});c.close()})()",
    );
    await closeCheck(t, before);
    await t
      .held()()
      .catch(() => {});
    await pause(150);
    await closeCheck(t, before);
    const count = t.reads();
    await t.evaljs(
      "window.dispatchEvent(new Event('focus'));window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))",
    );
    await pause(100);
    assert.equal(t.reads(), count);
    assert.deepEqual(t.errors, []);
    await t.close();
    evidence.tests.push(
      'admin/' +
        kind +
        ': logout removes private form/original, cancels held recovery and refuses its late success while retaining exact original storage',
    );
    if (kind === 'creation') {
      assert.equal(m.migratedLegacyOriginal, true);
      let deniedCreation;
      try {
        wireCreationAccessStatus539 = 404;
        const deniedModel = { ...seed(), originalEntries: JSON.parse(before), allowChecking: true };
        deniedCreation = await tab(referenceOrigin, route, kind, deniedModel);
        await deniedCreation.unseed();
        await until(
          () =>
            deniedCreation.evaljs(
              "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Retry loading original'&&!b.disabled)",
            ),
          'current resource refusal preserves encrypted creation',
        );
        assert.equal(await snapshot(deniedCreation), before);
        assert.doesNotMatch(
          await deniedCreation.evaljs('document.body.innerText'),
          /PRIVATE_ORIGINAL/,
        );
        assert.equal(await deniedCreation.visible(), false);
        assert.equal(deniedModel.referenceCalls535?.length ?? 0, 0);
        wireCreationAccessStatus539 = null;
        await deniedCreation.click('Retry loading original');
        await until(deniedCreation.visible, 'fresh resource check restores retained original');
        assert.equal(await snapshot(deniedCreation), before);
        assert.equal(deniedModel.referenceCalls535?.length ?? 0, 0);
        assert.deepEqual(deniedCreation.errors, []);
      } finally {
        wireCreationAccessStatus539 = null;
        if (deniedCreation) await deniedCreation.close();
      }
      evidence.tests.push(
        'admin/reference-creation: actual BFF resource-access refusal prevents original rendering and preserves ciphertext; explicit retry after a fresh allowed check restores it without a creation or replay',
      );
      evidence.tests.push(
        'admin/reference-creation: explicit canonical outer/inner migration verifies the complete historical original in ciphertext before known legacy removal without allocating identifiers or sending a creation',
      );
      await verifyRecoveryFileTransfer529(
        referenceOrigin,
        route,
        kind,
        seed(),
        JSON.parse(before),
        'reference-creation',
      );
      const authorModel = {
        ...seed(),
        originalEntries: undefined,
        allowChecking: true,
        referenceStatus: 503,
      };
      const authorPage = await tab(referenceOrigin, route, kind, authorModel);
      const enabled = (label) =>
        authorPage.evaljs(
          `[...document.querySelectorAll('button')].some(x=>x.textContent.trim()===${JSON.stringify(label)}&&!x.matches(':disabled'))`,
        );
      await until(
        () => authorPage.evaljs("!!document.querySelector('fieldset:not(:disabled) input')"),
        'reference form ready',
      );
      await authorPage.evaljs(
        `(()=>{for(const [label,value] of [['Listing slug','synthetic-sealed-creation537'],['Title','PRIVATE_REFERENCE_NEW_CANARY'],['Private address (staff only)','PRIVATE_REFERENCE_NEW_ADDRESS']]){const l=[...document.querySelectorAll('label')].find(x=>x.textContent.trim()===label);const input=l.querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));}const l=[...document.querySelectorAll('label')].find(x=>x.textContent.includes('Create with these explicit facts'));l.querySelector('input').click();})()`,
      );
      await until(() => enabled('Review creation'), 'reference facts reviewed');
      await authorPage.click('Review creation');
      await until(() => enabled('Send reviewed creation'), 'reference original prepared');
      assert.equal(authorModel.referenceCalls535?.length ?? 0, 0);
      assert.equal(
        await authorPage.evaljs(
          "Object.keys(sessionStorage).filter(x=>x.startsWith('synthetic-reference-creation-workspace-v1:')).length",
        ),
        0,
      );
      await authorPage.click('Send reviewed creation');
      await until(() => enabled('Recover original'), 'reference uncertain encrypted original');
      assert.equal(authorModel.referenceCalls535.length, 1);
      assert.ok(authorModel.referenceCalls535[0].openChecks > 0);
      const cipherBefore = await authorPage.evaljs(
        'JSON.stringify(Object.entries(sessionStorage).sort())',
      );
      assert.doesNotMatch(cipherBefore, /PRIVATE_REFERENCE_NEW/);
      const sent = authorModel.referenceCalls535[0].input;
      assert.equal(sent.content.title, 'PRIVATE_REFERENCE_NEW_CANARY');
      authorModel.referenceStatus = undefined;
      await authorPage.click('Recover original');
      await until(
        () => enabled('Finish and open current draft'),
        'reference exact receipt confirmed',
      );
      assert.equal(authorModel.referenceCalls535.length, 2);
      assert.ok(authorModel.referenceCalls535[1].path.endsWith('/recover'));
      assert.deepEqual(authorModel.referenceCalls535[1].input, sent);
      assert.equal(
        await authorPage.evaljs(
          "Object.keys(sessionStorage).filter(x=>x.startsWith('realtor.sealed-recovery.v1:reference-creation:')).length",
        ),
        0,
      );
      assert.deepEqual(authorPage.errors, []);
      await authorPage.close();
      evidence.tests.push(
        'admin/reference-creation: new reviewed facts remain in memory until explicit send, full encrypted readback precedes dispatch, and uncertain original survives without plaintext fallback',
      );
      evidence.tests.push(
        'admin/reference-creation: explicit original GET checks the identical historical command and complete receipt before ciphertext release, with no replay or new identifiers',
      );
      const targetOnly = new Map(),
        committedTarget = id(99538);
      openReferenceCreationEntry(
        {
          getItem: (key) => targetOnly.get(key) ?? null,
          setItem: (key, value) => targetOnly.set(key, value),
          removeItem: (key) => targetOnly.delete(key),
        },
        identity,
        () => committedTarget,
      );
      const targetModel = { ...seed(), originalEntries: [...targetOnly], allowChecking: true },
        targetPage = await tab(referenceOrigin, route, kind, targetModel);
      await targetPage.unseed();
      const targetEnabled = (label) =>
        targetPage.evaljs(
          `[...document.querySelectorAll('button')].some(x=>x.textContent.trim()===${JSON.stringify(label)}&&!x.matches(':disabled'))`,
        );
      const fillTargetFacts = (page = targetPage, slug = 'synthetic-target-only538') =>
        page.evaljs(
          `(()=>{for(const [label,value] of [['Listing slug',${JSON.stringify(slug)}],['Title','PRIVATE_TARGET_ONLY538']]){const l=[...document.querySelectorAll('label')].find(x=>x.textContent.trim()===label);const input=l.querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));}const l=[...document.querySelectorAll('label')].find(x=>x.textContent.includes('Create with these explicit facts'));l.querySelector('input').click();})()`,
        );
      await until(
        () => targetPage.evaljs("!!document.querySelector('fieldset:not(:disabled) input')"),
        'target-only creation facts available',
      );
      await fillTargetFacts();
      await until(() => targetEnabled('Review creation'), 'target-only review available');
      await targetPage.click('Review creation');
      await until(() => targetEnabled('Send reviewed creation'), 'target-only creation reviewed');
      await targetPage.click('Send reviewed creation');
      await until(
        () => targetEnabled('Finish and open current draft'),
        'target-only exact confirmation before handoff',
      );
      assert.equal(targetModel.referenceCalls535.length, 1);
      assert.equal(targetModel.referenceCalls535[0].input.listingId, committedTarget);
      assert.equal(
        await targetPage.evaljs(
          "Object.keys(sessionStorage).filter(k=>k.startsWith('synthetic-reference-creation-workspace-v1:')||k.startsWith('realtor.sealed-recovery.v1:reference-creation:')).length",
        ),
        0,
        'Exact confirmation must retire matching target metadata before ciphertext release, without waiting for Finish.',
      );
      const documentBeforeReload = await targetPage.evaljs('performance.timeOrigin');
      await targetPage.cmd('Page.reload');
      await until(async () => {
        try {
          return await targetPage.evaljs(
            `performance.timeOrigin!==${JSON.stringify(documentBeforeReload)} && document.readyState==='complete' && !!document.querySelector('section[aria-label="Reference creation workspace"] fieldset:not(:disabled) input') && ['Listing slug','Title'].every(label=>[...document.querySelectorAll('label')].some(x=>x.textContent.trim()===label))`,
          );
        } catch {
          // Reload can replace the execution context before the new document is ready.
          return false;
        }
      }, 'reload after confirmation permits fresh creation facts');
      await fillTargetFacts(targetPage, 'synthetic-target-after-reload538');
      await until(() => targetEnabled('Review creation'), 'fresh creation review after reload');
      await targetPage.click('Review creation');
      await until(
        () => targetEnabled('Send reviewed creation'),
        'fresh original prepared after reload',
      );
      assert.equal(
        targetModel.referenceCalls535.length,
        1,
        'Reload and fresh review do not send another creation.',
      );
      await targetPage.click('Send reviewed creation');
      await until(
        () => targetEnabled('Finish and open current draft'),
        'explicit next creation confirms a fresh target',
      );
      assert.equal(targetModel.referenceCalls535.length, 2);
      assert.notEqual(targetModel.referenceCalls535[1].input.listingId, committedTarget);
      assert.notEqual(
        targetModel.referenceCalls535[1].input.operationId,
        targetModel.referenceCalls535[0].input.operationId,
      );
      assert.deepEqual(targetPage.errors, []);
      await targetPage.close();
      evidence.tests.push(
        'admin/reference-creation: exact confirmation retires matching target-only metadata before ciphertext release; reload and review send no duplicate, and an explicit next send uses fresh target and operation IDs',
      );
      const blockedModel = {
          ...seed(),
          originalEntries: [...targetOnly],
          allowChecking: true,
          holdReference: true,
        },
        blockedPage = await tab(referenceOrigin, route, kind, blockedModel);
      await blockedPage.unseed();
      await until(
        () => blockedPage.evaljs("!!document.querySelector('fieldset:not(:disabled) input')"),
        'competing-target creation form available',
      );
      await fillTargetFacts(blockedPage);
      await until(
        () =>
          blockedPage.evaljs(
            "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Review creation'&&!b.matches(':disabled'))",
          ),
        'competing-target review ready',
      );
      await blockedPage.click('Review creation');
      await until(
        () =>
          blockedPage.evaljs(
            "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Send reviewed creation'&&!b.matches(':disabled'))",
          ),
        'competing-target reviewed original ready',
      );
      await blockedPage.click('Send reviewed creation');
      await until(() => blockedPage.held(), 'committed creation reply held before target cleanup');
      const [targetKey, targetRaw] = [...targetOnly][0],
        competingRaw = JSON.stringify({ ...JSON.parse(targetRaw), listingId: id(99539) });
      await blockedPage.evaljs(
        `sessionStorage.setItem(${JSON.stringify(targetKey)},${JSON.stringify(competingRaw)})`,
      );
      await blockedPage.held()();
      await until(
        () =>
          blockedPage.evaljs(
            "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Recover original'&&!b.matches(':disabled'))",
          ),
        'blocked target cleanup preserves recoverable original',
      );
      assert.equal(
        await blockedPage.evaljs(`sessionStorage.getItem(${JSON.stringify(targetKey)})`),
        competingRaw,
      );
      assert.equal(
        await blockedPage.evaljs(
          "Object.keys(sessionStorage).filter(k=>k.startsWith('realtor.sealed-recovery.v1:reference-creation:')).length",
        ),
        1,
      );
      assert.equal(
        await blockedPage.evaljs(
          "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Finish and open current draft')",
        ),
        false,
      );
      assert.equal(blockedModel.referenceCalls535.length, 1);
      assert.deepEqual(blockedPage.errors, []);
      await blockedPage.close();
      evidence.tests.push(
        'admin/reference-creation: competing target metadata inserted during a held successful reply blocks confirmation cleanup and preserves both the exact ciphertext and competing record without another creation',
      );
    }
    if (kind === 'successor') {
      assert.equal(m.migratedLegacyOriginal, true);
      evidence.tests.push(
        'admin/reference-successor: explicit legacy migration preserves the full historical command/catalogue in ciphertext, verifies readback before known plaintext removal and sends no revision',
      );
      await verifyRecoveryFileTransfer529(
        referenceOrigin,
        route,
        kind,
        seed(),
        JSON.parse(before),
        'reference-successor',
      );
      const authorModel = {
        ...seed(),
        originalEntries: undefined,
        allowChecking: true,
        referenceStatus: 503,
      };
      const authorPage = await tab(referenceOrigin, route, kind, authorModel);
      const enabled = (label) =>
        authorPage.evaljs(
          `[...document.querySelectorAll('button')].some(x=>x.textContent.trim()===${JSON.stringify(label)}&&!x.matches(':disabled'))`,
        );
      await until(
        () => authorPage.evaljs("!!document.querySelector('fieldset:not(:disabled) input')"),
        'reference form ready',
      );
      await authorPage.evaljs(
        `(()=>{for(const [label,value] of [['Title','PRIVATE_REFERENCE_NEW_CANARY'],['Private address (staff only)','PRIVATE_REFERENCE_NEW_ADDRESS']]){const l=[...document.querySelectorAll('label')].find(x=>x.textContent.trim()===label);const input=l.querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));}const l=[...document.querySelectorAll('label')].find(x=>x.textContent.includes('Review these explicit successor facts'));l.querySelector('input').click();})()`,
      );
      await until(() => enabled('Review successor'), 'reference facts reviewed');
      await authorPage.click('Review successor');
      await until(() => enabled('Send reviewed successor'), 'reference original prepared');
      assert.equal(authorModel.referenceCalls535?.length ?? 0, 0);
      assert.equal(
        await authorPage.evaljs(
          "Object.keys(sessionStorage).filter(x=>x.startsWith('synthetic-reference-successor-original-v1:')).length",
        ),
        0,
      );
      await authorPage.click('Send reviewed successor');
      await until(() => enabled('Recover original'), 'reference uncertain encrypted original');
      assert.equal(authorModel.referenceCalls535.length, 1);
      assert.ok(authorModel.referenceCalls535[0].openChecks > 0);
      const cipherBefore = await authorPage.evaljs(
        'JSON.stringify(Object.entries(sessionStorage).sort())',
      );
      assert.doesNotMatch(cipherBefore, /PRIVATE_REFERENCE_NEW/);
      const sent = authorModel.referenceCalls535[0].input;
      assert.equal(sent.content.title, 'PRIVATE_REFERENCE_NEW_CANARY');
      authorModel.referenceStatus = undefined;
      await authorPage.click('Recover original');
      await until(
        () => enabled('Finish and open current draft'),
        'reference exact receipt confirmed',
      );
      assert.equal(authorModel.referenceCalls535.length, 2);
      assert.ok(authorModel.referenceCalls535[1].path.endsWith('/recover'));
      assert.deepEqual(authorModel.referenceCalls535[1].input, sent);
      assert.equal(
        await authorPage.evaljs(
          "Object.keys(sessionStorage).filter(x=>x.startsWith('realtor.sealed-recovery.v1:reference-successor:')).length",
        ),
        0,
      );
      assert.deepEqual(authorPage.errors, []);
      await authorPage.close();
      evidence.tests.push(
        'admin/reference-successor: new reviewed facts remain in memory until explicit send, full encrypted readback precedes dispatch, and uncertain original survives without plaintext fallback',
      );
      evidence.tests.push(
        'admin/reference-successor: explicit original GET checks the identical historical command and complete receipt before ciphertext release, with no replay or new identifiers',
      );
      const foreignMap = new Map(),
        foreignStore = {
          getItem: (k) => foreignMap.get(k) ?? null,
          setItem: (k, v) => foreignMap.set(k, v),
          removeItem: (k) => foreignMap.delete(k),
        };
      referenceSuccessorSession(foreignStore, { ...identity, listingId: id(201) }).retain(
        successorFixture.command(201, 99535),
        successorFixture.catalogue(),
      );
      const crossEntries = [...JSON.parse(before), ...foreignMap].sort(),
        crossPath = '/listings/' + id(201) + '/successor';
      const crossModel = { ...seed(), allowChecking: true, originalEntries: crossEntries };
      const cross = await tab(referenceOrigin, crossPath, kind, crossModel);
      const crossReady = (page) =>
        until(
          () =>
            page.evaljs(
              "[...document.querySelectorAll('button')].some(x=>x.textContent.trim()==='Open retained original workspace'&&!x.matches(':disabled'))",
            ),
          'reference competing listing ready',
        );
      await crossReady(cross);
      assert.equal(await snapshot(cross), JSON.stringify(crossEntries));
      assert.equal(
        await cross.evaljs(
          "[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='Review successor').matches(':disabled')",
        ),
        true,
      );
      const crossDownloads = await mkdtemp(resolve(root, '.staging-artifacts/reference-file535-'));
      await send('Browser.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath: crossDownloads,
      });
      await cross.click('Save encrypted recovery file');
      await until(async () => {
        const files = (await readdir(crossDownloads)).filter((x) => x.endsWith('.json'));
        return (
          files.length === 1 &&
          (await readFile(resolve(crossDownloads, files[0]), 'utf8')) === JSON.parse(before)[0][1]
        );
      }, 'reference cross-listing exact export');
      assert.equal(await snapshot(cross), JSON.stringify(crossEntries));
      assert.equal(crossModel.referenceCalls535?.length ?? 0, 0);
      evidence.tests.push(
        'admin/reference-successor: wrong-listing encrypted export preserves both complete originals and blocks new preparation without a revision request',
      );
      await cross.unseed();
      await cross.click('Open retained original workspace');
      await until(
        () =>
          cross.evaljs(
            `location.pathname===${JSON.stringify(route)}&&[...document.querySelectorAll('button')].some(x=>x.textContent.trim()==='Recover original'&&!x.matches(':disabled'))`,
          ),
        'reference verified original return',
      );
      assert.equal(await snapshot(cross), JSON.stringify(crossEntries));
      assert.equal(crossModel.referenceCalls535?.length ?? 0, 0);
      assert.deepEqual(cross.errors, []);
      await cross.close();
      evidence.tests.push(
        'admin/reference-successor: explicit current-authorized return opens the original listing with both records unchanged and no replay',
      );
      const deniedModel = { ...seed(), allowChecking: true, originalEntries: crossEntries },
        deniedCross = await tab(referenceOrigin, crossPath, kind, deniedModel);
      await crossReady(deniedCross);
      deniedModel.holdFileOpen530 = true;
      await deniedCross.click('Open retained original workspace');
      await until(
        () => typeof deniedModel.releaseFileOpen530 === 'function',
        'reference return authority held',
      );
      try {
        wireRecoveryAuthority530 = { actorId: id(99536) };
        await deniedModel.releaseFileOpen530();
        await until(
          () => deniedCross.evaljs("document.body.innerText.includes('Private view closed')"),
          'reference current actor refusal',
        );
        assert.equal(await snapshot(deniedCross), JSON.stringify(crossEntries));
        assert.equal(await deniedCross.evaljs('location.pathname'), crossPath);
        assert.equal(deniedModel.referenceCalls535?.length ?? 0, 0);
      } finally {
        wireRecoveryAuthority530 = null;
        await deniedCross.close();
      }
      evidence.tests.push(
        'admin/reference-successor: current actor change during held return closes private rendering, preserves both originals and prevents late navigation or replay',
      );
    }
    for (const status of [401, 403]) {
      const denied = seed(),
        d = await tab(referenceOrigin, route, kind, denied),
        saved = await snapshot(d);
      denied.referenceStatus = status;
      await d.click('Recover original');
      await closeCheck(d, saved);
      assert.deepEqual(d.errors, []);
      await d.close();
      evidence.tests.push(
        'admin/' +
          kind +
          ': raw HTTP ' +
          status +
          ' closes private rendering and preserves the uncertain original',
      );
    }
    const idle = seed();
    idle.leaseExpiresAt = Date.now() + 5000;
    const exp = await tab(referenceOrigin, route, kind, idle),
      saved = await snapshot(exp);
    await closeCheck(exp, saved);
    const n = exp.reads();
    await exp.evaljs("window.dispatchEvent(new Event('focus'))");
    await pause(100);
    assert.equal(exp.reads(), n);
    assert.deepEqual(exp.errors, []);
    await exp.close();
    evidence.tests.push(
      'admin/' +
        kind +
        ': idle credential deadline removes private forms/original and foreground does not reopen them',
    );
  }
  const ordinaryOrigin = await start('admin', 'ordinary');
  for (const kind of ['allocation-creation', 'allocation-successor', 'directory']) {
    const identity = { instanceId: id(900), tenantId: tenant, actorId: actor },
      map = new Map(),
      store = {
        getItem: (k) => map.get(k) ?? null,
        setItem: (k, v) => map.set(k, v),
        removeItem: (k) => map.delete(k),
      };
    let command;
    if (kind === 'directory') {
      command = {
        policy: 'staff-branch-command-v1',
        operationId: id(1000),
        branchId: id(201),
        expectedVersion: '0',
        name: 'PRIVATE_STAFF_ORIGINAL_CANARY',
        active: true,
        reason: 'Synthetic original',
      };
      map.set(
        'realtor.staff-write.v1:' + identity.instanceId + ':' + tenant + ':' + actor,
        serializeStaffWrite(
          markStaffWriteUncertain(prepareStaffWrite(identity, 'branch', command), identity),
        ),
      );
    } else {
      const { policy, selection, ...raw } = structuredClone(
        (kind === 'allocation-creation' ? creationFixture : successorFixture).command(200),
      );
      command = raw;
      command.content.title = 'PRIVATE_STAFF_ORIGINAL_CANARY';
      if (kind === 'allocation-creation')
        creationAllocationSession(store, identity).retain(command);
      else successorAllocationSession(store, identity, listing).retain(command);
    }
    const seed = () => ({
      ordinaryKind: kind,
      ordinaryCommand: command,
      originalEntries: [...map],
      expiresAt: Date.now() + 120000,
      logouts: [],
      hold: false,
    });
    const path =
      kind === 'directory'
        ? '/staff'
        : kind === 'allocation-creation'
          ? '/listings/new'
          : '/listings/' + listing + '/successor';
    const label =
      kind === 'directory' ? 'Recover original by GET' : 'Recover exact original with GET';
    const snapshot = (t) => t.evaljs('JSON.stringify(Object.entries(sessionStorage).sort())');
    const cleared = async (t, saved) => {
      await until(async () => !(await t.visible()), kind + ' cleared');
      assert.equal(await snapshot(t), saved);
      assert.equal(await t.evaljs("document.querySelectorAll('input,textarea,select').length"), 0);
      assert.doesNotMatch(
        await t.evaljs('document.body.innerText'),
        /PRIVATE_STAFF_ORIGINAL_CANARY/,
      );
    };
    const model = seed(),
      tabbed = await tab(ordinaryOrigin, path, kind, model),
      before = await snapshot(tabbed);
    if (kind.startsWith('allocation-')) {
      assert.equal(model.migratedLegacyOriginal, true);
      evidence.tests.push(
        'admin/' +
          kind +
          ': explicit legacy migration verifies ciphertext readback before known plaintext removal; no allocation request is sent',
      );
    }
    model.holdOrdinary = true;
    await tabbed.click(label);
    await until(() => tabbed.held(), kind + ' held recovery');
    await tabbed.evaljs(
      "(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signing-out'});c.close()})()",
    );
    await cleared(tabbed, before);
    await tabbed
      .held()()
      .catch(() => {});
    await pause(150);
    await cleared(tabbed, before);
    const count = tabbed.reads();
    await tabbed.evaljs("window.dispatchEvent(new Event('focus'))");
    await pause(100);
    assert.equal(tabbed.reads(), count);
    assert.deepEqual(tabbed.errors, []);
    await tabbed.close();
    evidence.tests.push(
      'admin/' +
        kind +
        ': logout clears private fields/original, cancels held recovery and suppresses late success without changing retained bytes',
    );
    if (kind.startsWith('allocation-'))
      await verifyRecoveryFileTransfer529(
        ordinaryOrigin,
        path,
        kind,
        seed(),
        JSON.parse(before),
        kind,
      );
    if (kind === 'allocation-successor')
      await verifyCrossListingRecovery533(ordinaryOrigin, seed(), JSON.parse(before), command);
    for (const status of [401, 403]) {
      const denied = seed(),
        t = await tab(ordinaryOrigin, path, kind, denied),
        saved = await snapshot(t);
      denied.ordinaryStatus = status;
      await t.click(label);
      await cleared(t, saved);
      assert.deepEqual(t.errors, []);
      await t.close();
      evidence.tests.push(
        'admin/' +
          kind +
          ': raw HTTP ' +
          status +
          ' closes private rendering while preserving uncertain original',
      );
    }
    const idle = seed();
    idle.leaseExpiresAt = Date.now() + 5000;
    const t = await tab(ordinaryOrigin, path, kind, idle),
      saved = await snapshot(t);
    await cleared(t, saved);
    const n = t.reads();
    await t.evaljs("window.dispatchEvent(new Event('focus'))");
    await pause(100);
    assert.equal(t.reads(), n);
    assert.deepEqual(t.errors, []);
    await t.close();
    evidence.tests.push(
      'admin/' +
        kind +
        ': verified idle expiry closes private rendering and focus cannot reopen it',
    );
  }
  const sealedOrigin = await start('admin', 'sealed');
  const readiness = await fetch(sealedOrigin + '/api/private-workspace/recovery/settings/check', {
    method: 'POST',
    headers: {
      origin: sealedOrigin,
      'content-type': 'application/json',
      'x-preview-instance': id(900),
    },
    body: JSON.stringify({ scope: { instanceId: id(900), tenantId: tenant, actorId: actor } }),
  });
  assert.equal(readiness.status, 200, await readiness.text());
  for (const kind of ['settings', 'report']) {
    const path = kind === 'settings' ? '/settings' : '/reports';
    const label = kind === 'settings' ? 'Inspect original result' : 'Check original review';
    const unavailableWrites = sealedWrites;
    const unavailable = await tab(sealedOrigin, path, kind, {
      sealedKind: kind,
      allowChecking: true,
      recoveryUnavailable: true,
      logouts: [],
      expiresAt: Date.now() + 120000,
    });
    await until(
      () =>
        unavailable.evaljs("document.body.innerText.includes('Encrypted recovery is unavailable')"),
      kind + ' readiness refusal',
    );
    assert.equal(
      await unavailable.evaljs(
        `document.querySelector(${JSON.stringify(kind === 'settings' ? '.settings-grid fieldset' : 'section[aria-label="Private report review"] select')})?.disabled`,
      ),
      true,
    );
    assert.equal(sealedWrites, unavailableWrites);
    assert.deepEqual(unavailable.errors, []);
    await unavailable.close();
    evidence.tests.push(
      'admin/' +
        kind +
        ': empty browser storage does not bypass unavailable encrypted recovery; write controls stay disabled',
    );
    const model = {
      sealedKind: kind,
      allowChecking: true,
      logouts: [],
      expiresAt: Date.now() + 120000,
    };
    const t = await tab(sealedOrigin, path, kind, model);
    await until(
      () =>
        t.evaljs(
          `document.querySelector(${JSON.stringify(kind === 'settings' ? '.settings-grid fieldset' : 'section[aria-label="Private report review"] select')})?.disabled === false`,
        ),
      kind + ' encrypted readiness',
    );
    if (kind === 'report') {
      await t.click('Load current reports');
      await until(
        () =>
          t.evaljs(
            "!![...document.querySelectorAll('button')].find(b=>b.textContent==='Review this report')",
          ),
        'report queue',
      );
      await t.click('Review this report');
    }
    await t.evaljs(
      `(()=>{const e=document.querySelector(${JSON.stringify(kind === 'settings' ? '.settings-grid input' : 'section[aria-label="Private report review"] textarea')});Object.getOwnPropertyDescriptor(${kind === 'settings' ? 'HTMLInputElement' : 'HTMLTextAreaElement'}.prototype,'value').set.call(e,'PRIVATE_SEALED_ORIGINAL_CANARY');e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
    );
    if (kind === 'settings')
      await t.evaljs("document.querySelector('.settings-grid input[type=checkbox]').click()");
    model.holdSealed = true;
    const writesBefore = sealedWrites;
    await t.click(kind === 'settings' ? 'Approve and save content' : 'Save report review');
    await until(() => t.held(), kind + ' actual persisted reply held');
    assert.equal(sealedWrites, writesBefore + 1);
    assert.equal(model.retainedBeforeDispatch, true);
    const snapshot = (page) =>
      page.evaljs(
        'JSON.stringify(Object.entries(sessionStorage).filter(([k])=>k.startsWith("realtor.sealed-recovery.v1:")).sort())',
      );
    const saved = await snapshot(t);
    assert.doesNotMatch(saved, /PRIVATE_SEALED_ORIGINAL_CANARY|companyName|reason/);
    const entries = JSON.parse(saved);
    assert.equal(entries.length, 1);
    const clearCheck = async (page) => {
      await until(
        () => page.evaljs('!!document.querySelector(\'[aria-label="Private view closed"]\')'),
        kind + ' closed',
      );
      assert.equal(await snapshot(page), saved);
      assert.equal(
        await page.evaljs("document.querySelectorAll('input,textarea,select').length"),
        0,
      );
      assert.doesNotMatch(await page.evaljs('document.body.innerText'), /PRIVATE_SEALED_.*CANARY/);
    };
    await t.evaljs(
      "(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signing-out'});c.close()})()",
    );
    await clearCheck(t);
    await t
      .held()()
      .catch(() => {});
    await pause(100);
    await clearCheck(t);
    model.holdSealed = false;
    await t.cmd('Page.reload');
    await until(() => t.visible(), kind + ' authorized original restored on reload');
    assert.equal(sealedWrites, writesBefore + 1, 'Reload must not dispatch another mutation');
    assert.equal(await snapshot(t), saved);
    await t.click(label);
    await until(async () => (await snapshot(t)) === '[]', kind + ' exact receipt release');
    assert.equal(sealedWrites, writesBefore + 1);
    assert.deepEqual(t.errors, []);
    await t.close();
    await verifyRecoveryFileTransfer529(sealedOrigin, path, kind, model, entries);
    evidence.tests.push(
      'admin/' +
        kind +
        ': real BFF seals before write; lost reply/logout preserves opaque original; authorized reload and exact GET receipt release it without a duplicate write',
    );
    for (const status of [401, 403, 404, 409]) {
      const denied = { ...model, originalEntries: entries, sealedStatus: status },
        page = await tab(sealedOrigin, path, kind, denied);
      await until(() => page.visible(), kind + ' retained original restored');
      await page.click(label);
      if (status === 401 || status === 403) await clearCheck(page);
      else {
        await until(
          () =>
            page.evaljs(
              `!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.disabled)`,
            ),
          kind + ' unresolved read settled',
        );
        assert.equal(await snapshot(page), saved);
        assert.equal(await page.visible(), true);
      }
      assert.equal(sealedWrites, writesBefore + 1);
      assert.deepEqual(page.errors, []);
      await page.close();
      evidence.tests.push(
        'admin/' +
          kind +
          ': outcome HTTP ' +
          status +
          ' preserves encrypted original' +
          (status < 404 ? ' and closes private rendering' : ' and blocks replacement'),
      );
    }
    const wrong = await tab(sealedOrigin, path, kind, {
      ...model,
      originalEntries: entries,
      wrongActor: true,
    });
    await until(() => wrong.visible(), kind + ' actor mismatch original');
    await wrong.click(label);
    await until(
      () =>
        wrong.evaljs(
          `!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.disabled)`,
        ),
      kind + ' mismatched actor settled',
    );
    assert.equal(await snapshot(wrong), saved);
    assert.equal(await wrong.visible(), true);
    await wrong.close();
    evidence.tests.push(
      'admin/' + kind + ': valid-shaped receipt for another actor cannot release the original',
    );
    const idle = await tab(sealedOrigin, path, kind, {
      ...model,
      originalEntries: entries,
      leaseExpiresAt: Date.now() + 5000,
    });
    await until(() => idle.visible(), kind + ' expiry original');
    await clearCheck(idle);
    const reads = idle.reads();
    await idle.evaljs("window.dispatchEvent(new Event('focus'))");
    await pause(100);
    assert.equal(idle.reads(), reads);
    await idle.close();
    evidence.tests.push(
      'admin/' +
        kind +
        ': idle access expiry removes private forms without deleting encrypted intent or reopening on focus',
    );
    const completed = await tab(sealedOrigin, path, kind, { ...model, originalEntries: entries });
    await until(() => completed.visible(), kind + ' completed original restored');
    const cancellationsBefore = sealedCancellations.size;
    await completed.click('Close this original safely');
    await until(
      async () => (await snapshot(completed)) === '[]',
      kind + ' existing applied original resolved',
    );
    assert.equal(sealedCancellations.size, cancellationsBefore);
    assert.equal(sealedWrites, writesBefore + 1);
    if (kind === 'settings')
      await until(
        () => completed.evaljs("document.body.innerText.includes('Current saved content loaded.')"),
        'settings current version after resolution',
      );
    assert.deepEqual(completed.errors, []);
    await completed.close();
    evidence.tests.push(
      'admin/' +
        kind +
        ': explicit safe close confirms an applied original without cancelling or duplicating it',
    );
    const scope = { instanceId: id(900), tenantId: tenant, actorId: actor };
    const codec = async (action, value) => {
      const response = await fetch(
        sealedOrigin + '/api/private-workspace/recovery/' + kind + '/' + action,
        {
          method: 'POST',
          headers: {
            origin: sealedOrigin,
            'x-preview-instance': id(900),
            'content-type': 'application/json',
          },
          body: JSON.stringify({ scope, [action === 'open' ? 'envelope' : 'command']: value }),
        },
      );
      assert.equal(response.status, 200);
      return response.json();
    };
    const old = await codec('open', JSON.parse(entries[0][1])),
      original = { ...old, operationId: id(kind === 'settings' ? 1700 : 1701) },
      capsule = await codec('seal', original),
      newEntries = [[entries[0][0], JSON.stringify(capsule)]];
    const pendingModel = { ...model, originalEntries: newEntries, holdResolution: true },
      retired = await tab(sealedOrigin, path, kind, pendingModel);
    await until(() => retired.visible(), kind + ' unapplied original restored');
    await retired.unseed();
    const retained = await snapshot(retired);
    await retired.click('Close this original safely');
    await until(() => retired.held(), kind + ' committed retirement reply held');
    assert.equal(sealedCancellations.size, cancellationsBefore + 1);
    await retired.evaljs(
      "(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signing-out'});c.close()})()",
    );
    await until(
      () => retired.evaljs('!!document.querySelector(\'[aria-label="Private view closed"]\')'),
      kind + ' retirement logout',
    );
    assert.equal(await snapshot(retired), retained);
    await retired
      .held()()
      .catch(() => {});
    await pause(100);
    assert.equal(await snapshot(retired), retained);
    pendingModel.holdResolution = false;
    await retired.cmd('Page.reload');
    await until(() => retired.visible(), kind + ' encrypted retirement original restored');
    await retired.click('Close this original safely');
    await until(
      async () => (await snapshot(retired)) === '[]',
      kind + ' idempotent safe close recovered',
    );
    assert.equal(sealedCancellations.size, cancellationsBefore + 1);
    assert.equal(sealedWrites, writesBefore + 1);
    const latePath =
      kind === 'settings'
        ? '/api/company-settings/operations/' + original.operationId
        : '/api/listing-reports/' + original.reportId + '/operations/' + original.operationId;
    const late = await fetch(sealedOrigin + latePath, {
      method: 'POST',
      headers: {
        origin: sealedOrigin,
        'x-preview-instance': id(900),
        'content-type': 'application/json',
      },
      body: JSON.stringify(original),
    });
    assert.equal(late.status, 409);
    assert.equal(sealedWrites, writesBefore + 1);
    assert.deepEqual(retired.errors, []);
    await retired.close();
    evidence.tests.push(
      'admin/' +
        kind +
        ': lost retirement reply/logout keeps ciphertext; authorized reload recovers exact cancellation once and delayed original writes remain blocked',
    );
    for (const status of [401, 403]) {
      const denied = await tab(sealedOrigin, path, kind, {
        ...model,
        originalEntries: newEntries,
        resolutionStatus: status,
      });
      await until(() => denied.visible(), kind + ' denied resolution restored');
      const saved = await snapshot(denied);
      await denied.click('Close this original safely');
      await until(
        () => denied.evaljs('!!document.querySelector(\'[aria-label="Private view closed"]\')'),
        kind + ' resolution denial closes',
      );
      assert.equal(await snapshot(denied), saved);
      assert.deepEqual(denied.errors, []);
      await denied.close();
      evidence.tests.push(
        'admin/' +
          kind +
          ': explicit resolution HTTP ' +
          status +
          ' closes private view without erasing encrypted intent',
      );
    }
    const wrongResolution = await tab(sealedOrigin, path, kind, {
      ...model,
      originalEntries: newEntries,
      resolveWrongActor: true,
    });
    await until(() => wrongResolution.visible(), kind + ' mismatched resolution restored');
    const savedWrong = await snapshot(wrongResolution);
    await wrongResolution.click('Close this original safely');
    await until(
      () =>
        wrongResolution.evaljs(
          "!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Close this original safely'&&!b.disabled)",
        ),
      kind + ' mismatched resolution settled',
    );
    assert.equal(await snapshot(wrongResolution), savedWrong);
    assert.deepEqual(wrongResolution.errors, []);
    await wrongResolution.close();
    evidence.tests.push(
      'admin/' + kind + ': a changed resolution actor cannot clear encrypted intent',
    );
  }
  // Real Node encryption + BFFs, controlled reviewer HTTP fixtures; no provider/SQL browser claim.
  for (const variant of ['triage', 'return', 'privacy']) {
    const kind = variant === 'privacy' ? 'deletion-privacy' : 'deletion-triage';
    const path = '/' + kind,
      model = { sealedKind: kind, allowChecking: true, logouts: [] };
    const t = await tab(sealedOrigin, path, kind, model);
    const waitButton = (page, label) =>
      until(
        () =>
          page.evaljs(
            `!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.disabled)`,
          ),
        variant + ' ' + label,
      );
    const check =
      variant === 'privacy'
        ? 'Check original receipt'
        : variant === 'return'
          ? 'Check original return'
          : 'Check original decision';
    const load =
      variant === 'privacy'
        ? 'Load eligible requests'
        : variant === 'return'
          ? 'Needs information'
          : 'Load unreviewed requests';
    await waitButton(t, load);
    await t.click(load);
    const select =
      variant === 'privacy'
        ? 'Review request ' + id(841)
        : variant === 'return'
          ? 'Return request ' + id(841) + ' to privacy review'
          : 'Review request for ' + id(840);
    await waitButton(t, select);
    await t.click(select);
    if (variant === 'triage')
      await t.evaljs(
        `(()=>{const e=document.querySelector('#triage-decision');e.value='needs_information';e.dispatchEvent(new Event('change',{bubbles:true}));})()`,
      );
    if (variant === 'privacy')
      await t.evaljs(
        `document.querySelector('input[type=radio]').click();document.querySelector('input[type=checkbox]').click()`,
      );
    const submit =
      variant === 'privacy'
        ? 'Record privacy decision'
        : variant === 'return'
          ? 'Confirm return to privacy review'
          : 'Confirm triage decision';
    await waitButton(t, submit);
    model.holdSealed = true;
    const before = sealedWrites;
    await t.click(submit);
    await until(() => t.held(), variant + ' held saved reply');
    assert.equal(sealedWrites, before + 1);
    assert.equal(model.retainedBeforeDispatch, true);
    const snapshot = (page) =>
      page.evaljs(
        'JSON.stringify(Object.entries(sessionStorage).filter(([k])=>k.startsWith("realtor.sealed-recovery.v1:")).sort())',
      );
    const saved = await snapshot(t),
      entries = JSON.parse(saved);
    assert.equal(entries.length, 1);
    assert.doesNotMatch(saved, /customerId|requestId|decision|disposition/);
    await t.evaljs(
      "(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signing-out'});c.close()})()",
    );
    await until(
      () => t.evaljs(`!!document.querySelector('[aria-label="Private view closed"]')`),
      variant + ' logout closes',
    );
    assert.equal(await snapshot(t), saved);
    assert.equal(await t.evaljs("document.querySelectorAll('input,select,fieldset').length"), 0);
    await t
      .held()()
      .catch(() => {});
    model.holdSealed = false;
    await t.cmd('Page.reload');
    await waitButton(t, check);
    assert.equal(sealedWrites, before + 1);
    assert.equal(await snapshot(t), saved);
    await t.click(check);
    await until(async () => (await snapshot(t)) === '[]', variant + ' exact receipt release');
    assert.equal(sealedWrites, before + 1);
    assert.deepEqual(t.errors, []);
    await t.close();
    await verifyRecoveryFileTransfer529(sealedOrigin, path, kind, model, entries, variant);
    evidence.tests.push(
      'admin/' +
        variant +
        ': retained before write; lost reply/logout leaves opaque original; authorized reload confirms exact GET receipt without duplicate write',
    );
    for (const status of [401, 403, 404, 409]) {
      const page = await tab(sealedOrigin, path, kind, {
        sealedKind: kind,
        originalEntries: entries,
        sealedStatus: status,
        allowChecking: true,
        logouts: [],
      });
      await page.unseed();
      await waitButton(page, check);
      await page.click(check);
      if (status === 401 || status === 403)
        await until(
          () => page.evaljs(`!!document.querySelector('[aria-label="Private view closed"]')`),
          variant + ' denied closes',
        );
      else
        await until(
          () =>
            page.evaljs(
              `document.body.innerText.includes(${JSON.stringify(status === 404 ? 'No original' : 'could not be confirmed')})`,
            ),
          variant + ' uncertain status',
        );
      assert.equal(await snapshot(page), saved);
      assert.equal(sealedWrites, before + 1);
      assert.deepEqual(page.errors, []);
      await page.close();
      evidence.tests.push(
        'admin/' +
          variant +
          ': outcome HTTP ' +
          status +
          ' preserves encrypted original' +
          (status < 404 ? ' and closes private view' : ''),
      );
    }
    const wrong = await tab(sealedOrigin, path, kind, {
      sealedKind: kind,
      originalEntries: entries,
      wrongActor: true,
      allowChecking: true,
      logouts: [],
    });
    await wrong.unseed();
    await waitButton(wrong, check);
    await wrong.click(check);
    await until(
      () => wrong.evaljs("document.body.innerText.includes('could not be confirmed')"),
      variant + ' changed reviewer refused',
    );
    assert.equal(await snapshot(wrong), saved);
    assert.equal(sealedWrites, before + 1);
    assert.deepEqual(wrong.errors, []);
    await wrong.close();
    evidence.tests.push('admin/' + variant + ': changed reviewer receipt cannot release original');
    const idle = await tab(sealedOrigin, path, kind, {
      sealedKind: kind,
      originalEntries: entries,
      allowChecking: true,
      logouts: [],
      leaseExpiresAt: Date.now() + 5000,
    });
    await idle.unseed();
    await waitButton(idle, check);
    await until(
      () => idle.evaljs(`!!document.querySelector('[aria-label="Private view closed"]')`),
      variant + ' expired private view',
    );
    assert.equal(await snapshot(idle), saved);
    const reads = idle.reads();
    await idle.evaljs("window.dispatchEvent(new Event('focus'))");
    await pause(100);
    assert.equal(idle.reads(), reads);
    assert.equal(await idle.evaljs("document.querySelectorAll('input,select,fieldset').length"), 0);
    assert.deepEqual(idle.errors, []);
    await idle.close();
    evidence.tests.push(
      'admin/' +
        variant +
        ': idle expiry removes private controls while preserving encrypted original; focus cannot reopen',
    );
    const changed = await tab(sealedOrigin, path, kind, {
      sealedKind: kind,
      originalEntries: entries,
      allowChecking: true,
      logouts: [],
      leaseRole: 'agent',
    });
    await changed.unseed();
    await until(
      () => changed.evaljs(`!!document.querySelector('[aria-label="Private view closed"]')`),
      variant + ' changed reviewer role',
    );
    assert.equal(await snapshot(changed), saved);
    assert.equal(
      await changed.evaljs("document.querySelectorAll('input,select,fieldset').length"),
      0,
    );
    assert.deepEqual(changed.errors, []);
    await changed.close();
    evidence.tests.push(
      'admin/' +
        variant +
        ': changed initial SQL lease role blocks mounting private controls without deleting original',
    );
  }
  for (const kind of ['audit', 'push']) {
    const path = kind === 'audit' ? '/audit' : '/push-queue',
      button = kind === 'audit' ? 'Load company activity' : 'Refresh queue summary';
    const before = summaryReads;
    for (const headers of [{}, { RSC: '1' }]) {
      const response = await fetch(sealedOrigin + path, { headers });
      assert.equal(response.status, 200);
      if (headers.RSC) assert.match(response.headers.get('content-type'), /text\/x-component/);
      const text = await response.text();
      assert.doesNotMatch(
        text,
        /private.audit.canary|9007199254740993|93847|admin-audit-page-v1|synthetic-push-queue-summary-v1/,
      );
    }
    assert.equal(summaryReads, before, 'Neither HTML nor RSC may fetch private rows/counts');
    evidence.tests.push(
      'admin/' +
        kind +
        ': HTML and actual RSC responses contain no private rows/counts and make no private data read',
    );
    const waitButton = (page) =>
      until(
        () =>
          page.evaljs(
            `!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(button)}&&!b.disabled)`,
          ),
        kind + ' readiness',
      );
    const closed = (page) =>
      until(
        () => page.evaljs(`!!document.querySelector('[aria-label="Private view closed"]')`),
        kind + ' closed',
      );
    const notify = (page) =>
      page.evaljs(
        "(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signing-out'});c.close()})()",
      );
    const model = { summaryKind: kind, allowChecking: true, logouts: [] },
      page = await tab(sealedOrigin, path, kind, model);
    await waitButton(page);
    await page.click(button);
    await until(() => page.visible(), kind + ' loaded');
    model.holdSummary = true;
    await page.click(kind === 'audit' ? 'Refresh company activity' : button);
    await until(() => page.held(), kind + ' held response');
    assert.equal(await page.visible(), false);
    await notify(page);
    await closed(page);
    await page
      .held()()
      .catch(() => {});
    await pause(80);
    assert.equal(await page.visible(), false);
    assert.deepEqual(page.errors, []);
    await page.close();
    evidence.tests.push(
      'admin/' +
        kind +
        ': sign-out clears loaded data and a held successful refresh cannot repopulate it',
    );
    for (const status of [401, 403, 503]) {
      const m = { summaryKind: kind, allowChecking: true, logouts: [] },
        t = await tab(sealedOrigin, path, kind, m);
      await waitButton(t);
      await t.click(button);
      await until(() => t.visible(), kind + ' denied baseline');
      m.summaryStatus = status;
      await t.click(kind === 'audit' ? 'Refresh company activity' : button);
      if (status === 503)
        await until(
          () =>
            t.evaljs("document.body.innerText.includes('Could not load current private data.')"),
          kind + ' failed read cleared',
        );
      else await closed(t);
      assert.equal(await t.visible(), false);
      assert.deepEqual(t.errors, []);
      await t.close();
      evidence.tests.push('admin/' + kind + ': HTTP ' + status + ' clears loaded private data');
    }
    const idle = await tab(sealedOrigin, path, kind, {
      summaryKind: kind,
      allowChecking: true,
      logouts: [],
      leaseExpiresAt: Date.now() + 5000,
    });
    await waitButton(idle);
    await idle.click(button);
    await until(() => idle.visible(), kind + ' idle baseline');
    await closed(idle);
    assert.equal(await idle.visible(), false);
    const reads = idle.reads();
    await idle.evaljs("window.dispatchEvent(new Event('focus'))");
    await pause(80);
    assert.equal(idle.reads(), reads);
    assert.deepEqual(idle.errors, []);
    await idle.close();
    evidence.tests.push(
      'admin/' +
        kind +
        ': idle expiry clears rows/counts and focus cannot reopen the closed lifetime',
    );
    const wrong = await tab(sealedOrigin, path, kind, {
      summaryKind: kind,
      summaryWrongScope: true,
      allowChecking: true,
      logouts: [],
    });
    await waitButton(wrong);
    await wrong.click(button);
    await until(
      () =>
        wrong.evaljs("document.body.innerText.includes('Could not load current private data.')"),
      kind + ' wrong scope rejected',
    );
    assert.equal(await wrong.visible(), false);
    assert.deepEqual(wrong.errors, []);
    await wrong.close();
    evidence.tests.push('admin/' + kind + ': another actor envelope never renders');
    const historyModel = { summaryKind: kind, allowChecking: true, logouts: [] },
      history = await tab(sealedOrigin, path, kind, historyModel);
    await waitButton(history);
    await history.click(button);
    await until(() => history.visible(), kind + ' history baseline');
    await history.cmd('Page.navigate', { url: sealedOrigin + '/sign-in' });
    await until(() => history.evaljs('location.pathname==="/sign-in"'), kind + ' navigate away');
    const historyReads = summaryReads;
    await history.evaljs('window.history.back()');
    await until(
      () => history.evaljs('location.pathname===' + JSON.stringify(path)),
      kind + ' history back',
    );
    await pause(350);
    assert.equal(await history.visible(), false);
    assert.equal(summaryReads, historyReads);
    assert.deepEqual(history.errors, []);
    await history.close();
    evidence.tests.push(
      'admin/' +
        kind +
        ': actual back navigation does not restore rows/counts or automatically fetch private data',
    );
    const changed = await tab(sealedOrigin, path, kind, {
      summaryKind: kind,
      leaseRole: 'agent',
      allowChecking: true,
      logouts: [],
    });
    await closed(changed);
    assert.equal(await changed.visible(), false);
    assert.deepEqual(changed.errors, []);
    await changed.close();
    evidence.tests.push(
      'admin/' + kind + ': changed initial role prevents mounting private read controls',
    );
  }
  for (const role of ['admin', 'agent']) {
    const kind = 'capture-' + role,
      path = '/enquiries/' + role + '/new',
      base = {
        captureRole: role,
        allowChecking: true,
        logouts: [],
        leaseActor: role === 'agent' ? id(14) : actor,
        leaseRole: role,
      };
    const waitButton = (page, label) =>
      until(
        () =>
          page.evaljs(
            `!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.disabled)`,
          ),
        kind + ' ' + label,
      );
    const snap = (page) =>
      page.evaljs(
        'JSON.stringify(Object.entries(sessionStorage).filter(([k])=>k.startsWith("realtor.sealed-recovery.v1:")).sort())',
      );
    const model = { ...base, holdCapture: true },
      page = await tab(sealedOrigin, path, kind, model);
    await until(
      () => page.evaljs("!!document.querySelector('section.intake-card textarea')"),
      kind + ' form ready',
    );
    await page.evaljs(
      `(()=>{const values=['Synthetic Capture','synthetic@example.test'];document.querySelectorAll('section.intake-card input:not([type=checkbox]):not([type=file])').forEach((e,i)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,values[i]);e.dispatchEvent(new Event('input',{bubbles:true}));});const e=document.querySelector('section.intake-card textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'PRIVATE_CAPTURE_CANARY');e.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('section.intake-card input[type=checkbox]').click();})()`,
    );
    await waitButton(page, 'Save synthetic enquiry →');
    const before = captureWrites,
      posts = capturePosts;
    await page.click('Save synthetic enquiry →');
    await until(() => page.held(), kind + ' committed reply held');
    assert.equal(model.retainedBeforeDispatch, true);
    assert.equal(captureWrites, before + 1);
    assert.equal(capturePosts, posts + 1);
    const saved = await snap(page),
      entries = JSON.parse(saved);
    assert.equal(entries.length, 1);
    assert.doesNotMatch(saved, /PRIVATE_CAPTURE_CANARY|synthetic@example.test/);
    await page.evaljs(
      "(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signing-out'});c.close()})()",
    );
    const closed = (p) =>
      until(
        () => p.evaljs(`!!document.querySelector('[aria-label="Private view closed"]')`),
        kind + ' closed',
      );
    await closed(page);
    assert.equal(await page.visible(), false);
    assert.equal(await snap(page), saved);
    await page
      .held()()
      .catch(() => {});
    model.holdCapture = false;
    await page.cmd('Page.reload');
    await waitButton(page, 'Check original enquiry');
    assert.equal(await page.visible(), true);
    assert.equal(capturePosts, posts + 1);
    await page.click('Check original enquiry');
    await until(async () => (await snap(page)) === '[]', kind + ' GET receipt releases');
    assert.equal(capturePosts, posts + 1);
    assert.equal(captureWrites, before + 1);
    assert.deepEqual(page.errors, []);
    await page.close();
    await verifyRecoveryFileTransfer529(sealedOrigin, path, kind, base, entries);
    evidence.tests.push(
      'admin/' +
        kind +
        ': real BFF seals before write; lost reply/logout preserves ciphertext; authorized reload and exact GET receipt recover without duplicate capture',
    );
    for (const status of [401, 403, 404, 409]) {
      const m = { ...base, originalEntries: entries, captureStatus: status },
        p = await tab(sealedOrigin, path, kind, m);
      await p.unseed();
      await waitButton(p, 'Check original enquiry');
      await p.click('Check original enquiry');
      if (status < 404) await closed(p);
      else
        await until(
          () =>
            p.evaljs(
              'document.body.innerText.includes(' +
                JSON.stringify(
                  status === 404 ? 'No original receipt found.' : 'The result is unconfirmed.',
                ) +
                ')',
            ),
          kind + ' result retained',
        );
      assert.equal(await snap(p), saved);
      assert.equal(captureWrites, before + 1);
      if (status === 404) {
        m.captureStatus = 0;
        await waitButton(p, 'Retry the same original enquiry');
        await p.click('Retry the same original enquiry');
        await until(async () => (await snap(p)) === '[]', kind + ' explicit same-original replay');
        assert.equal(captureWrites, before + 1);
      }
      assert.deepEqual(p.errors, []);
      await p.close();
      evidence.tests.push(
        'admin/' +
          kind +
          ': outcome HTTP ' +
          status +
          ' preserves encrypted original' +
          (status === 404
            ? '; only explicit same-original replay releases the matched receipt'
            : ''),
      );
    }
    const wrong = await tab(sealedOrigin, path, kind, {
      ...base,
      originalEntries: entries,
      captureWrongActor: true,
    });
    await wrong.unseed();
    await waitButton(wrong, 'Check original enquiry');
    await wrong.click('Check original enquiry');
    await until(
      () => wrong.evaljs("document.body.innerText.includes('The result is unconfirmed.')"),
      kind + ' wrong creator',
    );
    assert.equal(await snap(wrong), saved);
    assert.deepEqual(wrong.errors, []);
    await wrong.close();
    evidence.tests.push(
      'admin/' + kind + ': another creator receipt cannot release the retained contact original',
    );
    const idle = await tab(sealedOrigin, path, kind, {
      ...base,
      originalEntries: entries,
      leaseExpiresAt: Date.now() + 5000,
    });
    await idle.unseed();
    await waitButton(idle, 'Check original enquiry');
    await closed(idle);
    assert.equal(await snap(idle), saved);
    assert.equal(await idle.visible(), false);
    const reads = idle.reads();
    await idle.evaljs("window.dispatchEvent(new Event('focus'))");
    await pause(80);
    assert.equal(idle.reads(), reads);
    assert.deepEqual(idle.errors, []);
    await idle.close();
    evidence.tests.push(
      'admin/' +
        kind +
        ': expiry removes contact details but preserves encrypted original and focus cannot reopen',
    );
    const changed = await tab(sealedOrigin, path, kind, {
      ...base,
      originalEntries: entries,
      leaseRole: role === 'admin' ? 'agent' : 'admin',
    });
    await changed.unseed();
    await closed(changed);
    assert.equal(await snap(changed), saved);
    assert.equal(await changed.visible(), false);
    assert.deepEqual(changed.errors, []);
    await changed.close();
    evidence.tests.push(
      'admin/' +
        kind +
        ': changed initial role blocks private form mounting without deleting original',
    );
  }
  {
    const path = '/invitations/accept',
      recipient = 'private_recipient_canary@example.invalid',
      original = markStaffWriteUncertain(
        prepareStaffWrite(
          { instanceId: id(900), tenantId: tenant, actorId: id(50) },
          'acceptance',
          {
            policy: 'staff-invitation-redemption-command-v1',
            invitationId: id(880),
            operationId: id(881),
          },
        ),
        { instanceId: id(900), tenantId: tenant, actorId: id(50) },
      ),
      storageKey = 'realtor.staff-write.v1:' + id(900) + ':' + tenant + ':' + id(50),
      originalValue = serializeStaffWrite(original),
      entries = [[storageKey, originalValue]],
      base = { recipient: true, allowChecking: true, logouts: [], originalEntries: entries },
      snap = (page) => page.evaljs(`sessionStorage.getItem(${JSON.stringify(storageKey)})`),
      closed = (page) =>
        until(
          () => page.evaljs(`!!document.querySelector('[aria-label="Recipient view closed"]')`),
          'recipient closed',
        ),
      ready = (page) => until(() => page.visible(), 'recipient current identity'),
      notify = (page) =>
        page.evaljs(
          "(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signing-out'});c.close()})()",
        );
    const html = await (await fetch(sealedOrigin + path)).text(),
      rsc = await (await fetch(sealedOrigin + path, { headers: { RSC: '1' } })).text();
    assert.ok(!html.includes(recipient) && !rsc.includes(recipient));
    for (const operationFact of [id(880), id(881)])
      assert.ok(!html.includes(operationFact) && !rsc.includes(operationFact));
    evidence.tests.push(
      'admin/recipient: actual HTML and RSC contain no recipient email or acceptance command',
    );
    const model = { ...base, holdLease: true },
      page = await tab(sealedOrigin, path, 'recipient', model);
    await page.unseed();
    await until(() => page.leaseHeld(), 'recipient initial lease held');
    assert.equal(await page.visible(), false);
    assert.equal(await page.evaljs('!!document.querySelector("input[type=password]")'), false);
    model.holdLease = false;
    await page.leaseHeld()();
    await ready(page);
    assert.equal(await snap(page), originalValue);
    assert.deepEqual(page.errors, []);
    await page.close();
    evidence.tests.push(
      'admin/recipient: private identity, retained operation and code form wait for fresh identity-only lease',
    );
    const pending = { ...base, holdRecipient: true },
      late = await tab(sealedOrigin, path, 'recipient', pending);
    await late.unseed();
    await ready(late);
    await late.evaljs(
      `(()=>{const e=document.querySelector('input[type=password]');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(e,'PRIVATE_CODE_CANARY');e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
    );
    const precheck = await late.evaljs(
      `fetch('/api/invitation-acceptance/session',{credentials:'omit',cache:'no-store',headers:{'X-Preview-Instance':${JSON.stringify(id(900))}}}).then(async r=>({status:r.status,headers:Object.fromEntries(r.headers),body:await r.json()}))`,
    );
    assert.equal(precheck.status, 200, JSON.stringify(precheck));
    assert.equal(precheck.headers['content-encoding'], undefined, JSON.stringify(precheck.headers));
    await late.click('Recover original acceptance by GET');
    try {
      await until(() => late.held(), 'held recipient receipt');
    } catch (error) {
      throw Error(
        'Recipient recovery diagnostic: ' +
          JSON.stringify({
            reads: late.reads(),
            closed: await late.evaljs(
              `!!document.querySelector('[aria-label="Recipient view closed"]')`,
            ),
            message: await late.evaljs(`document.querySelector('[role="status"]')?.textContent`),
            headings: await late.evaljs(
              `Array.from(document.querySelectorAll('h2')).map(n=>n.textContent)`,
            ),
          }),
      );
    }
    await notify(late);
    await closed(late);
    await late
      .held()()
      .catch(() => {});
    await pause(80);
    assert.equal(await late.visible(), false);
    assert.equal(await late.evaljs('!!document.querySelector("input[type=password]")'), false);
    assert.equal(await snap(late), originalValue);
    assert.deepEqual(late.errors, []);
    await late.close();
    evidence.tests.push(
      'admin/recipient: logout removes identity/code/forms, suppresses late receipt and preserves uncertain metadata',
    );
    for (const status of [401, 403, 503]) {
      const state = { ...base },
        p = await tab(sealedOrigin, path, 'recipient', state);
      await p.unseed();
      await ready(p);
      state.leaseStatus = status;
      await p.evaljs("window.dispatchEvent(new Event('focus'))");
      await closed(p);
      assert.equal(await p.visible(), false);
      assert.equal(await snap(p), originalValue);
      assert.deepEqual(p.errors, []);
      await p.close();
      evidence.tests.push(
        'admin/recipient: fresh lease HTTP ' +
          status +
          ' closes private rendering and retains original metadata',
      );
    }
    const expiry = { ...base, leaseExpiresAt: Date.now() + 3500 },
      idle = await tab(sealedOrigin, path, 'recipient', expiry);
    await idle.unseed();
    await ready(idle);
    await closed(idle);
    const before = idle.reads();
    await idle.evaljs("window.dispatchEvent(new Event('focus'))");
    await pause(80);
    assert.equal(idle.reads(), before);
    assert.equal(await snap(idle), originalValue);
    assert.deepEqual(idle.errors, []);
    await idle.close();
    evidence.tests.push(
      'admin/recipient: bounded idle expiry closes private form and foreground cannot reopen it',
    );
    for (const field of ['recipientActor', 'recipientEmail']) {
      const state = { ...base },
        p = await tab(sealedOrigin, path, 'recipient', state);
      await p.unseed();
      await ready(p);
      state[field] = field === 'recipientActor' ? id(99) : 'changed@example.invalid';
      await p.evaljs("window.dispatchEvent(new Event('focus'))");
      await closed(p);
      assert.equal(await snap(p), originalValue);
      assert.deepEqual(p.errors, []);
      await p.close();
      evidence.tests.push(
        'admin/recipient: renewed ' + field + ' change cannot switch the captured identity',
      );
    }
    const hidden = await tab(sealedOrigin, path, 'recipient', { ...base });
    await hidden.unseed();
    await ready(hidden);
    await hidden.evaljs(
      "window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))",
    );
    await closed(hidden);
    assert.equal(await hidden.visible(), false);
    assert.equal(await snap(hidden), originalValue);
    assert.deepEqual(hidden.errors, []);
    await hidden.close();
    evidence.tests.push(
      'admin/recipient: persisted-page lifecycle events clear private rendering before restore',
    );
  }

  {
    const ready = (page) =>
        until(
          () =>
            page.evaljs(
              `!![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Load company activity'&&!b.disabled)`,
            ),
          'unproxied audit readiness',
        ),
      closed = (page) =>
        until(
          () => page.evaljs(`!!document.querySelector('[aria-label="Private view closed"]')`),
          'unproxied audit closed',
        );
    evidence.unproxiedPrivateWire = [];
    const state = {
        directPrivate: true,
        summaryKind: 'audit',
        allowChecking: true,
        logouts: [],
        wireResponses: [],
      },
      page = await tab(sealedOrigin, '/audit', 'audit', state);
    await ready(page);
    await page.click('Load company activity');
    await until(() => page.visible(), 'unproxied actual compressed audit');
    for (const path of ['/api/private-workspace/lease/staff', '/api/private-summary/audit'])
      assert.ok(
        state.wireResponses.some(
          (r) => r.path === path && r.status === 200 && r.encoding === 'gzip',
        ),
        JSON.stringify(state.wireResponses),
      );
    await page.evaljs(
      "(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signing-out'});c.close()})()",
    );
    await closed(page);
    assert.equal(await page.visible(), false);
    assert.deepEqual(page.errors, []);
    evidence.unproxiedPrivateWire.push(...state.wireResponses);
    await page.close();
    evidence.tests.push(
      'admin/actual-wire: unproxied compressed staff lease and audit response pass bounded Fetch readers; logout clears the rendered data',
    );
    wireLeaseExpiresAt = Date.now() + 7000;
    try {
      const state = {
          directPrivate: true,
          summaryKind: 'audit',
          allowChecking: true,
          logouts: [],
          wireResponses: [],
        },
        page = await tab(sealedOrigin, '/audit', 'audit', state);
      await ready(page);
      await page.click('Load company activity');
      await until(() => page.visible(), 'actual short-lease audit');
      await closed(page);
      assert.equal(await page.visible(), false);
      const reads = page.reads();
      await page.evaljs("window.dispatchEvent(new Event('focus'))");
      await pause(80);
      assert.equal(page.reads(), reads);
      assert.deepEqual(page.errors, []);
      assert.ok(
        state.wireResponses.some(
          (r) =>
            r.path === '/api/private-workspace/lease/staff' &&
            r.status === 200 &&
            r.encoding === 'gzip',
        ),
      );
      evidence.unproxiedPrivateWire.push(...state.wireResponses);
      await page.close();
    } finally {
      wireLeaseExpiresAt = null;
    }
    evidence.tests.push(
      'admin/actual-wire: actual short server lease expires a view opened through compressed Next responses and cannot reopen on focus',
    );
  }
  {
    // Start this independent synthetic grant when its own cases begin, not at whole-suite startup.
    // Its 900-second grant and short current-session/expiry checks keep their original limits.
    supportOriginal.approvedAt = Date.now();
    supportOriginal.expiresAt =
      supportOriginal.approvedAt + supportOriginal.request.durationSeconds * 1000;
    console.log('support499: beginning explicit bounded support browser cases');
    const scope = { instanceId: id(900), tenantId: tenant, actorId: actor },
      command = { operationId: id(7880), ...supportOriginal.request };
    const response = await fetch(
      sealedOrigin + '/api/private-workspace/recovery/support-consent/seal',
      {
        method: 'POST',
        headers: {
          origin: sealedOrigin,
          'x-preview-instance': id(900),
          'content-type': 'application/json',
        },
        body: JSON.stringify({ scope, command }),
      },
    );
    assert.equal(response.status, 200);
    const envelope = await response.json();
    const key = ['realtor.sealed-recovery.v1', 'support-consent', id(900), tenant, actor].join(':'),
      bytes = JSON.stringify(envelope),
      entries = [[key, bytes]];
    assert.doesNotMatch(bytes, /PRIVATE_SUPPORT499|reason|signature/);
    const snap = (p) => p.evaljs(`sessionStorage.getItem(${JSON.stringify(key)})`),
      closed = (p) =>
        until(
          () => p.evaljs("document.body.innerText.includes('Support access closed')"),
          'support closed',
        );
    const base = { support: true, allowChecking: true, logouts: [], originalEntries: entries };
    const initial = { ...base, holdLease: true },
      first = await tab(sealedOrigin, '/support', 'support', initial);
    await first.unseed();
    await until(() => first.leaseHeld(), 'support initial observation held');
    assert.equal(await first.evaljs("!!document.querySelector('textarea')"), false);
    initial.holdLease = false;
    await first.leaseHeld()();
    await until(first.visible, 'support authorized retained original');
    assert.equal(await snap(first), bytes);
    await first.close();
    await verifyRecoveryFileTransfer529(sealedOrigin, '/support', 'support', base, entries);
    evidence.tests.push(
      'admin/support: held initial current-admin observation prevents private form and original mounting',
    );
    for (const reason of ['logout', 'expiry']) {
      const model = {
          ...base,
          holdSupport: true,
          ...(reason === 'expiry' ? { leaseExpiresAt: Date.now() + 5000 } : {}),
        },
        page = await tab(sealedOrigin, '/support', 'support', model);
      await page.unseed();
      await until(page.visible, 'support original mounted');
      await page.click('Read original approval');
      await until(() => page.held(), 'support successful original held');
      if (reason === 'logout')
        await page.evaljs(
          "(()=>{const c=new BroadcastChannel('realtor-hosted-auth-v1');c.postMessage({type:'auth-changed',reason:'signing-out'});c.close()})()",
        );
      console.log('support499: waiting for ' + reason + ' closure');
      await closed(page);
      assert.equal(await snap(page), bytes);
      try {
        await page.held()();
      } catch (error) {
        // The already-closed view aborted this exact held request; only Chromium's
        // precise cancelled interception result is expected here. All other failures propagate.
        assert.deepEqual(JSON.parse(error.message), {
          code: -32602,
          message: 'Invalid InterceptionId.',
        });
        evidence.support499CancelledLateReplies =
          (evidence.support499CancelledLateReplies ?? 0) + 1;
      }
      await pause(100);
      assert.equal(await page.visible(), false);
      assert.equal(await page.evaljs("!!document.querySelector('textarea')"), false);
      assert.equal(await snap(page), bytes);
      const reads = page.reads();
      await page.evaljs(
        "window.dispatchEvent(new Event('focus'));window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));document.dispatchEvent(new Event('visibilitychange'))",
      );
      await pause(100);
      assert.equal(page.reads(), reads);
      assert.deepEqual(page.errors, []);
      await page.close();
      evidence.tests.push(
        'admin/support: ' +
          reason +
          ' closes private originals and forms, rejects held success and preserves ciphertext without focus/BFCache reopening',
      );
    }
    // This case checks an explicit denied refresh. The separate expiry case above
    // checks the short deadline; navigation time must not pre-expire this grant.
    const model = { ...base },
      changed = await tab(sealedOrigin, '/support', 'support', model);
    await changed.unseed();
    await until(changed.visible, 'support current admin');
    model.leaseStatus = 403;
    await changed.evaljs("window.dispatchEvent(new Event('focus'))");
    await closed(changed);
    assert.equal(await snap(changed), bytes);
    assert.equal(await changed.visible(), false);
    await changed.close();
    evidence.tests.push(
      'admin/support: denied current-admin refresh closes idle private display and retains the exact envelope',
    );
    const fresh = await tab(sealedOrigin, '/support', 'support', { ...base });
    await fresh.unseed();
    try {
      await until(fresh.visible, 'fresh authorized support reopen');
    } catch (error) {
      console.error('support reopen diagnostics', {
        body: await fresh.evaljs('document.body.innerText'),
        reads: fresh.reads(),
        errors: fresh.errors,
        grantExpiresAt: supportOriginal.expiresAt,
        now: Date.now(),
      });
      throw error;
    }
    assert.equal(await snap(fresh), bytes);
    await fresh.click('Read original approval');
    await until(
      () => fresh.evaljs(`sessionStorage.getItem(${JSON.stringify(key)})===null`),
      'matching original releases envelope',
    );
    assert.match(await fresh.text(), /PRIVATE_SUPPORT499_CANARY/);
    assert.equal(supportWrites, 0);
    assert.deepEqual(fresh.errors, []);
    await fresh.close();
    evidence.tests.push(
      'admin/support: deliberate fresh authorized page recovers the same approval and expiry and releases only the matching original with zero approval writes',
    );
    evidence.support499BrowserCasesPassed = 5;
  }
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  await Promise.all([...portReservations].map((reserved) => reserved.release()));
  if (socket?.readyState === 1) {
    await send('Browser.close').catch(() => {});
    socket.close();
  }
  for (const p of children.reverse()) {
    if (p.exitCode === null) {
      p.kill();
      await Promise.race([once(p, 'exit'), pause(3000)]);
    }
  }
  if (referenceServer) {
    referenceServer.closeAllConnections();
    await new Promise((r) => referenceServer.close(r));
  }
  for (const p of pending.values()) {
    clearTimeout(p.timer);
    p.rej(Error('Browser closed'));
  }
  pending.clear();
}
