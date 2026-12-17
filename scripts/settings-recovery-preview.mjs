/** Explicit owned loopback settings rehearsal. No production/provider or existing-owner database. */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { createServer } from 'node:net';
import { mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import {
  marker,
  startRecoveryLedgerFixture,
  ownedLedgerRoot,
} from '../apps/api/dev/recovery-ledger-preview.mjs';
import { createSyntheticRecoveryCustody } from './private-recovery-custody.mjs';
import { syntheticRecoveryLaunchEnvironment } from './synthetic-recovery-launch.mjs';
import { supportAuthorityDiagnostic } from './support-authority-diagnostics.mjs';
const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
const mode = {
  NODE_ENV: 'development',
  PRIVATE_RECOVERY_CUSTODY_MODE: 'synthetic-windows-owner-v1',
};
const fail = () => {
  throw Error('Owned settings recovery preview unavailable.');
};
export async function initializeOwnedSettingsRecovery(custodyOptions) {
  if (process.env.NODE_ENV === 'production') fail();
  const root = await realpath(await mkdtemp(join(tmpdir(), 'realtor-ledger490-')));
  await writeFile(join(root, 'owner.txt'), marker, { flag: 'wx' });
  const file = join(root, 'custody.json'),
    info = await createSyntheticRecoveryCustody(file, 'realtime-estates', mode, custodyOptions);
  return Object.freeze({ root, file, custodyId: info.custodyId });
}
async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const done = once(child, 'exit');
  child.kill();
  let timer;
  try {
    await Promise.race([
      done,
      new Promise((r) => {
        timer = setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
          r();
        }, 5000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export async function startSettingsRecoveryPreview(options) {
  return startOwnedRecoveryPreview(options, false);
}
export async function startSupportRecoveryPreview(options) {
  return startOwnedRecoveryPreview(options, true);
}
export async function startAllocationRecoveryPreview(options) {
  return startOwnedRecoveryPreview(options, false, true);
}
export async function startReferenceRecoveryPreview(options) {
  return startOwnedRecoveryPreview(options, false, false, 'successor');
}
export async function startReferenceCreationRecoveryPreview(options) {
  return startOwnedRecoveryPreview(options, false, false, 'creation');
}
export async function startReferenceDraftRecoveryPreview(options) {
  return startOwnedRecoveryPreview(options, false, false, 'draft');
}
export async function startReferenceTransitionRecoveryPreview(options) {
  return startOwnedRecoveryPreview(options, false, false, 'transition');
}
export async function startReferenceReviewMediaPreview(options) {
  return startOwnedRecoveryPreview(options, false, false, 'review-media');
}
async function startOwnedRecoveryPreview(
  options,
  supportConsent,
  allocation = false,
  reference = false,
) {
  if (
    process.env.NODE_ENV === 'production' ||
    options?.policy !==
      (reference === 'review-media'
        ? 'owned-reference-review-media-rehearsal-v1'
        : reference === 'transition'
          ? 'owned-reference-transition-rehearsal-v1'
          : reference === 'draft'
            ? 'owned-reference-draft-rehearsal-v1'
            : reference === 'creation'
              ? 'owned-reference-creation-rehearsal-v1'
              : reference
                ? 'owned-reference-rehearsal-v1'
                : allocation
                  ? 'owned-allocation-rehearsal-v1'
                  : supportConsent
                    ? 'owned-support-rehearsal-v1'
                    : 'owned-settings-rehearsal-v1') ||
    !Number.isInteger(options.port) ||
    options.port < 1024 ||
    options.port > 65535
  )
    fail();
  if (reference === 'review-media' && options.referenceAuthor !== 'admin') fail();
  if (
    reference
      ? !['admin', 'agent'].includes(options.referenceAuthor)
      : options.referenceAuthor !== undefined
  )
    fail();
  if (
    options.referenceAssignment !== undefined &&
    (!reference ||
      options.referenceAuthor !== 'agent' ||
      !['author', 'other-agent'].includes(options.referenceAssignment))
  )
    fail();
  if (
    (!supportConsent &&
      (options.holdFirstSupportReply !== undefined ||
        options.companyCredentialLifetimeSeconds !== undefined ||
        options.operatorCredentialLifetimeSeconds !== undefined ||
        options.bufferOperatorTransport !== undefined)) ||
    (options.holdFirstSupportReply !== undefined &&
      typeof options.holdFirstSupportReply !== 'boolean')
  )
    fail();
  if (
    allocation
      ? !['creation', 'successor'].includes(options.allocation)
      : options.allocation !== undefined
  )
    fail();
  await ownedLedgerRoot(options.root);
  let fixture,
    child,
    closed = false,
    queue = Promise.resolve();
  const origin = 'http://127.0.0.1:' + options.port;
  const diagnostics = [];
  async function stop() {
    try {
      await stopChild(child);
    } finally {
      child = null;
      const active = fixture;
      fixture = null;
      await active?.close();
    }
  }
  async function launch(initialize, controls = {}) {
    await stop();
    // Refuse occupied listeners before opening custody/SQL; never mistake another app for this child.
    await new Promise((resolvePort, rejectPort) => {
      const probe = createServer();
      probe.once('error', () => rejectPort(Error('Owned settings port unavailable.')));
      probe.listen(options.port, '127.0.0.1', () => probe.close(resolvePort));
    });
    const custody = await syntheticRecoveryLaunchEnvironment(
      {
        ...mode,
        PRIVATE_RECOVERY_CUSTODY_FILE: options.file,
        PRIVATE_RECOVERY_CUSTODY_ID: options.custodyId,
      },
      'realtime-estates',
      options.custodyOptions,
    );
    fixture = await startRecoveryLedgerFixture({
      root: options.root,
      initialize,
      corruptFirstReply: initialize && options.loseFirstReply === true,
      supportConsent,
      ...(allocation ? { allocation: options.allocation } : {}),
      ...(reference
        ? {
            reference,
            referenceAuthor: options.referenceAuthor,
            ...(options.referenceAssignment === undefined
              ? {}
              : { referenceAssignment: options.referenceAssignment }),
          }
        : {}),
      ...(supportConsent
        ? {
            holdFirstSupportReply: initialize && options.holdFirstSupportReply === true,
            companyCredentialLifetimeSeconds: options.companyCredentialLifetimeSeconds,
            operatorCredentialLifetimeSeconds: options.operatorCredentialLifetimeSeconds,
            bufferOperatorTransport: options.bufferOperatorTransport,
          }
        : {}),
      ...controls,
    });
    const inherited = Object.fromEntries(
      Object.entries(process.env).filter(
        ([k]) =>
          !/^(?:SUPPORT_|STAFF_|WEB_|PRIVATE_RECOVERY_|API_ORIGIN$|ALLOW_LOOPBACK_API$)/i.test(k),
      ),
    );
    child = spawn(
      process.execPath,
      [
        join(sourceRoot, 'node_modules/next/dist/bin/next'),
        'start',
        '-p',
        String(options.port),
        '-H',
        '127.0.0.1',
      ],
      {
        cwd: join(sourceRoot, 'apps/admin'),
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...inherited,
          NODE_ENV: 'development',
          NEXT_TELEMETRY_DISABLED: '1',
          TENANT_SLUG: 'realtime-estates',
          STAFF_PREVIEW_MODE: 'synthetic',
          STAFF_PREVIEW_API_ORIGIN: fixture.origin,
          STAFF_PREVIEW_TOKEN: fixture.bearerToken,
          STAFF_PREVIEW_INSTANCE: custody.instances.staff,
          ...custody.environment,
          ...(allocation
            ? { PRIVATE_RECOVERY_ALLOCATION_MODE: 'synthetic-allocation-original-v1' }
            : {}),
          ...(reference
            ? {
                STAFF_PREVIEW_REFERENCE: 'synthetic-reference-draft-v1',
                STAFF_PREVIEW_MEDIA: 'synthetic',
                PRIVATE_RECOVERY_REFERENCE_DRAFT_MODE: 'synthetic-reference-draft-original-v1',
                PRIVATE_RECOVERY_REFERENCE_TRANSITION_MODE:
                  'synthetic-reference-transition-original-v1',
                PRIVATE_RECOVERY_REFERENCE_TRANSITION_EXECUTION_MODE:
                  'synthetic-reference-transition-execution-v1',
                STAFF_PREVIEW_REFERENCE_MODERATION: 'synthetic-reference-transition-v1',
                ...(reference === 'creation'
                  ? {
                      STAFF_PREVIEW_REFERENCE_CREATION: 'synthetic-reference-creation-v1',
                      PRIVATE_RECOVERY_REFERENCE_CREATION_MODE:
                        'synthetic-reference-creation-original-v1',
                    }
                  : reference === 'successor'
                    ? { STAFF_PREVIEW_REFERENCE_SUCCESSOR: 'synthetic-reference-successor-v1' }
                    : {}),
                PRIVATE_RECOVERY_REFERENCE_MODE: 'synthetic-reference-original-v1',
              }
            : {}),
          ...(supportConsent
            ? {
                SUPPORT_PREVIEW_MODE: 'synthetic',
                SUPPORT_PREVIEW_INSTANCE: custody.instances.staff,
                SUPPORT_COMPANY_ORIGIN: fixture.origin,
                SUPPORT_OPERATOR_ORIGIN: fixture.operatorOrigin,
                SUPPORT_COMPANY_TOKEN: fixture.bearerToken,
                SUPPORT_OPERATOR_TOKEN: fixture.operatorBearerToken,
                SUPPORT_RECOVERY_DIAGNOSTICS: '1',
              }
            : {}),
        },
      },
    );
    // Consume logs without printing runtime environment, keys, bearer or private page data.
    child.stdout.on('data', () => {});
    let diagnosticBuffer = '';
    child.stderr.on('data', (chunk) => {
      diagnosticBuffer += chunk.toString('utf8');
      let end;
      while ((end = diagnosticBuffer.indexOf('\n')) !== -1) {
        const line = diagnosticBuffer.slice(0, end).trim();
        diagnosticBuffer = diagnosticBuffer.slice(end + 1);
        const item = supportAuthorityDiagnostic(line);
        if (item) {
          diagnostics.push(item);
          if (diagnostics.length > 32) diagnostics.shift();
        }
      }
      if (diagnosticBuffer.length > 2048) diagnosticBuffer = '';
    });
    let spawnFailure = false;
    child.once('error', () => {
      spawnFailure = true;
    });
    const deadline = Date.now() + 45000;
    let ready = false;
    while (Date.now() < deadline) {
      if (spawnFailure || child.exitCode !== null) break;
      try {
        const response = await fetch(origin + (supportConsent ? '/support' : '/settings'), {
          signal: AbortSignal.timeout(3000),
        });
        if (response.status === 200) {
          // A 200 unavailable screen is not readiness for an intended authorized support rehearsal.
          // Explicit agent-denial rehearsals still need their refused page to be reachable.
          if (supportConsent && controls.membershipRole !== 'agent') {
            const html = await response.text();
            if (html.length > 256000 || !html.includes('Checking current support admin access')) {
              await new Promise((r) => setTimeout(r, 100));
              continue;
            }
          } else await response.body?.cancel();
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) {
      await stop();
      fail();
    }
    return Object.freeze({
      origin,
      instanceId: custody.instances.staff,
      signingFingerprint: fixture.signingFingerprint,
      nextPid: child.pid,
      companyCredentialExpiresAt: fixture.companyCredentialExpiresAt,
      operatorCredentialExpiresAt: fixture.operatorCredentialExpiresAt,
    });
  }
  let current;
  try {
    current = await launch(
      options.initialize === true,
      options.membershipRole === undefined ? {} : { membershipRole: options.membershipRole },
    );
  } catch (e) {
    await stop();
    throw e;
  }
  return Object.freeze({
    get current() {
      return current;
    },
    inspect: () => fixture?.inspect(),
    diagnostics: () => structuredClone(diagnostics),
    writes: () => fixture?.writeRequests(),
    setReviewMediaMembershipRole: (role) => {
      if (reference !== 'review-media') fail();
      return fixture.setReviewMediaMembershipRole(role);
    },
    heldSupportReply: () => fixture?.heldSupportReply() ?? false,
    releaseSupportReply: () => fixture?.releaseSupportReply() ?? false,
    armBufferedOperatorReply: () => fixture?.armBufferedOperatorReply(),
    bufferedOperatorReply: () => fixture?.bufferedOperatorReply() ?? null,
    releaseBufferedOperatorReply: () => fixture?.releaseBufferedOperatorReply() ?? false,
    armOperatorReply: () => fixture?.armOperatorReply(),
    heldOperatorReply: () => fixture?.heldOperatorReply() ?? false,
    releaseOperatorReply: () => fixture?.releaseOperatorReply() ?? false,
    restart(controls = {}) {
      if (
        !controls ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(controls)) ||
        Reflect.ownKeys(controls).some(
          (k) => k !== 'membershipRole' && (!reference || k !== 'referenceAssignment'),
        )
      )
        return Promise.reject(Error('Unsupported owned rehearsal control.'));
      const role = Object.getOwnPropertyDescriptor(controls, 'membershipRole');
      if (
        role &&
        (!Object.hasOwn(role, 'value') ||
          !role.enumerable ||
          !(reference ? ['admin', 'agent', 'customer'] : ['admin', 'agent']).includes(role.value))
      )
        return Promise.reject(Error('Unsupported owned rehearsal control.'));
      const assignment = Object.getOwnPropertyDescriptor(controls, 'referenceAssignment');
      if (
        assignment &&
        (!reference ||
          options.referenceAuthor !== 'agent' ||
          !Object.hasOwn(assignment, 'value') ||
          !assignment.enumerable ||
          !['author', 'other-agent'].includes(assignment.value))
      )
        return Promise.reject(Error('Unsupported owned rehearsal control.'));
      controls = {
        ...(role ? { membershipRole: role.value } : {}),
        ...(assignment ? { referenceAssignment: assignment.value } : {}),
      };
      if (closed) return Promise.reject(Error('Rehearsal closed.'));
      queue = queue.then(async () => {
        if (closed) fail();
        current = await launch(false, controls);
        return current;
      });
      return queue;
    },
    async close() {
      closed = true;
      await queue.catch(() => {});
      await stop();
    },
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let preview, input;
  const interrupt = () => {
    input?.close();
    void preview?.close().finally(() => process.exit(130));
  };
  try {
    const args = process.argv.slice(2),
      flags = new Map();
    for (let i = 0; i < args.length; i += 2) {
      if (
        ![
          '--mode',
          '--root',
          '--file',
          '--custody-id',
          '--port',
          '--initialize',
          '--allocation',
          '--reference-author',
        ].includes(args[i]) ||
        flags.has(args[i]) ||
        typeof args[i + 1] !== 'string'
      )
        fail();
      flags.set(args[i], args[i + 1]);
    }
    const selectedMode = flags.get('--mode');
    if (
      ![
        'owned-settings-rehearsal-v1',
        'owned-support-rehearsal-v1',
        'owned-allocation-rehearsal-v1',
        'owned-reference-rehearsal-v1',
        'owned-reference-creation-rehearsal-v1',
        'owned-reference-draft-rehearsal-v1',
      ].includes(selectedMode)
    )
      fail();
    if (
      [
        'owned-reference-rehearsal-v1',
        'owned-reference-creation-rehearsal-v1',
        'owned-reference-draft-rehearsal-v1',
      ].includes(selectedMode)
        ? !['admin', 'agent'].includes(flags.get('--reference-author'))
        : flags.has('--reference-author')
    )
      fail();
    const initialize = flags.get('--initialize');
    if (
      selectedMode === 'owned-allocation-rehearsal-v1'
        ? !['creation', 'successor'].includes(flags.get('--allocation'))
        : flags.has('--allocation')
    )
      fail();
    if (initialize !== undefined && initialize !== 'new-disposable-v1') fail();
    let bundle;
    if (initialize) {
      if (['--root', '--file', '--custody-id'].some((k) => flags.has(k))) fail();
      bundle = await initializeOwnedSettingsRecovery();
    } else
      bundle = {
        root: flags.get('--root'),
        file: flags.get('--file'),
        custodyId: flags.get('--custody-id'),
      };
    const start =
      selectedMode === 'owned-reference-draft-rehearsal-v1'
        ? startReferenceDraftRecoveryPreview
        : selectedMode === 'owned-reference-creation-rehearsal-v1'
          ? startReferenceCreationRecoveryPreview
          : selectedMode === 'owned-reference-rehearsal-v1'
            ? startReferenceRecoveryPreview
            : selectedMode === 'owned-support-rehearsal-v1'
              ? startSupportRecoveryPreview
              : selectedMode === 'owned-allocation-rehearsal-v1'
                ? startAllocationRecoveryPreview
                : startSettingsRecoveryPreview;
    preview = await start({
      ...bundle,
      policy: selectedMode,
      ...(flags.has('--allocation') ? { allocation: flags.get('--allocation') } : {}),
      ...(flags.has('--reference-author')
        ? { referenceAuthor: flags.get('--reference-author') }
        : {}),
      port: Number(flags.get('--port') ?? '3001'),
      initialize: !!initialize,
    });
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', interrupt);
    console.log(
      JSON.stringify({
        policy: selectedMode,
        ...(flags.has('--allocation') ? { allocation: flags.get('--allocation') } : {}),
        ...(flags.has('--reference-author')
          ? { referenceAuthor: flags.get('--reference-author') }
          : {}),
        ...bundle,
        origin: preview.current.origin,
      }),
    );
    input = createInterface({ input: process.stdin });
    for await (const line of input) {
      if (line === 'restart') {
        await preview.restart();
        console.log('Owned settings preview restarted with fresh signed authority.');
      } else if (line === 'stop') break;
      else console.log('Available commands: restart, stop.');
    }
  } catch {
    console.error(
      'Owned settings recovery preview unavailable. No replacement ledger was created.',
    );
    process.exitCode = 1;
  } finally {
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
    input?.close();
    await preview?.close();
  }
}
