'use client';
import RecoveryFileControls from './RecoveryFileControls.tsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  PLATFORM_SUPPORT_UUID,
  parsePlatformSupportJson,
  supportFields,
  validateSupportApproval,
  validateSupportState,
  validateOperatorSupportRead,
  validateOperatorDirectory,
  type SupportApproval,
  type SupportState,
} from '@realtor/domain';
import { useSealedRecovery } from '../lib/use-sealed-recovery.ts';
import type { RecoveryScope } from '../lib/private-recovery-contract.ts';
import { validateSupportApprovalOriginalCommand } from '@realtor/domain';
import { currentObservationTime } from '../lib/current-observation-time.ts';
import { flushSync } from 'react-dom';
import { createBoundedPrivateLease } from '../lib/bounded-private-lease.ts';
import {
  readSupportDisplayLease,
  validateObservedSupportDisplayLease,
} from '../lib/support-display-lease-client.ts';
import { sameRecoveryScope } from '../lib/private-recovery-contract.ts';
import { authChangeEffect } from '@realtor/browser-auth/events';
type Pending = { grantId: string; command: SupportApproval };
export default function SupportWorkspace({
  instanceId,
  scope,
}: {
  instanceId: string;
  scope: RecoveryScope;
}) {
  const [closed, setClosed] = useState(false),
    [ready, setReady] = useState(false);
  const scopeKey = JSON.stringify([instanceId, scope.instanceId, scope.tenantId, scope.actorId]);
  const mountedScope = useRef(scopeKey);
  const done = useRef(false),
    cleanup = useRef<() => void>(() => {});
  const close = useCallback(() => {
    if (done.current) return;
    done.current = true;
    cleanup.current();
    setReady(false);
    setClosed(true);
  }, []);
  useEffect(() => {
    if (done.current) return;
    if (mountedScope.current !== scopeKey) {
      close();
      return;
    }
    const lease = createBoundedPrivateLease({
      read: (signal) => readSupportDisplayLease(instanceId, signal),
      validate: validateObservedSupportDisplayLease,
      matches: (value) => sameRecoveryScope(value.scope, scope),
      fingerprint: (value) => JSON.stringify(value.scope),
      onReady: () => {
        if (!done.current) setReady(true);
      },
      onClose: () => flushSync(close),
      foreground: () => document.visibilityState === 'visible',
    });
    const channel =
      typeof BroadcastChannel === 'undefined'
        ? null
        : new BroadcastChannel('realtor-hosted-auth-v1');
    if (channel)
      channel.onmessage = (event) => {
        if (authChangeEffect(event.data) !== 'ignore') lease.invalidate();
      };
    const hide = () => lease.invalidate();
    const foreground = () => {
      if (document.visibilityState === 'visible') void lease.refresh();
    };
    window.addEventListener('pagehide', hide);
    window.addEventListener('focus', foreground);
    document.addEventListener('visibilitychange', foreground);
    const dispose = () => {
      lease.dispose();
      channel?.close();
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('focus', foreground);
      document.removeEventListener('visibilitychange', foreground);
    };
    cleanup.current = dispose;
    void lease.refresh();
    return () => {
      dispose();
      if (cleanup.current === dispose) cleanup.current = () => {};
    };
  }, [instanceId, scope.instanceId, scope.tenantId, scope.actorId, scopeKey, close]);
  return closed || mountedScope.current !== scopeKey ? (
    <section role="alert">
      <h2>Support access closed</h2>
      <p>
        Private forms and pending details have been removed. Encrypted originals remain retained.
        Reload for a fresh authorized recovery check.
      </p>
    </section>
  ) : !ready ? (
    <p role="status">Checking current support admin access...</p>
  ) : (
    <SupportWorkspaceBody instanceId={instanceId} scope={scope} onDenied={close} />
  );
}
function SupportWorkspaceBody({
  instanceId,
  scope,
  onDenied,
}: {
  instanceId: string;
  scope: RecoveryScope;
  onDenied: () => void;
}) {
  const recovery = useSealedRecovery(scope, 'support-consent', onDenied);
  const retained = recovery.pending
    ? validateSupportApprovalOriginalCommand(recovery.pending)
    : null;
  const pending: Pending | null = retained
    ? {
        grantId: retained.operationId,
        command: {
          operatorId: retained.operatorId,
          durationSeconds: retained.durationSeconds,
          reason: retained.reason,
        },
      }
    : null;
  useEffect(() => {
    if (retained) setGrant(retained.operationId);
  }, [retained?.operationId]);
  const [operatorId, setOperatorId] = useState(''),
    [reason, setReason] = useState(''),
    [seconds, setSeconds] = useState('900'),
    [consent, setConsent] = useState(false),
    [grant, setGrant] = useState(''),
    [state, setState] = useState<SupportState | null>(null),
    [summary, setSummary] = useState<ReturnType<typeof validateOperatorSupportRead> | null>(null),
    [directory, setDirectory] = useState<ReturnType<typeof validateOperatorDirectory> | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('No company or operator data loaded.');
  const generation = useRef(0),
    controller = useRef<AbortController | null>(null),
    locked = useRef(false);
  const clear = () => {
    generation.current++;
    controller.current?.abort();
    locked.current = false;
    setBusy(false);
    setState(null);
    setSummary(null);
    setDirectory(null);
  };
  useEffect(() => {
    const hide = () => {
      clear();
      setMessage('Private data cleared. Read current state before continuing.');
    };
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', hide);
      generation.current++;
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (!summary) return;
    const timer = setTimeout(
      () => {
        setSummary(null);
        setMessage('Support display expired. Read again for current consent.');
      },
      Math.max(0, summary.validUntil - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [summary]);
  // Company status and audit are snapshots, cleared after 30s rather than presented as a live lease.
  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => {
      setState(null);
    }, 30000);
    return () => clearTimeout(timer);
  }, [state]);
  useEffect(() => {
    if (!directory) return;
    const timer = setTimeout(
      () => {
        setDirectory(null);
        setMessage('Directory display expired. Read again for current operator access.');
      },
      Math.max(0, directory.validUntil - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [directory]);
  async function run(
    profile: 'company' | 'operator',
    id: string | null,
    action?: 'approve' | 'revoke',
    original?: Pending,
    caller?: AbortSignal,
  ) {
    if (locked.current) throw Error('Support operation pending.');
    locked.current = true;
    setBusy(true);
    setState(null);
    setSummary(null);
    setDirectory(null);
    setMessage('Checking current signed authority…');
    const n = ++generation.current,
      abort = new AbortController();
    controller.current = abort;
    try {
      if (id !== null && !PLATFORM_SUPPORT_UUID.test(id)) throw Error();
      const res = await fetch(
        '/api/support-preview/' + profile + (action || !id ? '' : '?grant=' + id),
        {
          method: action ? 'POST' : 'GET',
          headers: {
            'x-preview-instance': instanceId,
            ...(action ? { 'content-type': 'application/json' } : {}),
          },
          ...(action
            ? {
                body: JSON.stringify({
                  grantId: id,
                  action,
                  command: action === 'approve' ? original!.command : {},
                }),
              }
            : {}),
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.any([
            abort.signal,
            ...(caller ? [caller] : []),
            AbortSignal.timeout(12000),
          ]),
        },
      );
      if (!res.ok) {
        await res.body?.cancel();
        if (res.status === 401 || res.status === 403) onDenied();
        throw Error('HTTP ' + res.status);
      }
      const raw = await res.text();
      if (new TextEncoder().encode(raw).length > 65536) throw Error();
      const data = parsePlatformSupportJson(raw);
      if (n !== generation.current || document.visibilityState === 'hidden') return;
      if (profile === 'company') {
        const v = supportFields(data, ['policy', 'state']);
        if (v.policy !== 'synthetic-company-support-v1') throw Error();
        const current = validateSupportState(v.state);
        if (current.original.grantId !== id) throw Error();
        const expected = original ?? pending;
        if (
          expected &&
          (expected.grantId !== id ||
            JSON.stringify(current.original.request) !== JSON.stringify(expected.command))
        )
          throw Error();
        setState(current);
        setMessage(
          current.current.available
            ? 'Consent observed active. Refresh after operator access to see the audit.'
            : 'Consent is inactive, expired or revoked. Original approval is unchanged.',
        );
        return current.original;
      } else if (id) {
        setSummary(validateOperatorSupportRead(data, id, Date.now()));
        setMessage('Audited support counts received. Access is rechecked on every read.');
      } else {
        const current = validateOperatorDirectory(
          data,
          await currentObservationTime(data, abort.signal),
        );
        if (n !== generation.current || document.hidden) return;
        setDirectory(current);
        setMessage(
          'First 25 company status records. This directory does not grant support access.',
        );
      }
    } catch {
      if (n === generation.current)
        setMessage(
          profile === 'company' && action
            ? 'Outcome unconfirmed. Read the original or retry the exact same approval. Do not create a replacement approval.'
            : 'Current access unavailable. Previous private data is cleared.',
        );
      if (original) throw Error('Original remains retained.');
    } finally {
      if (n === generation.current) {
        locked.current = false;
        setBusy(false);
      }
    }
  }
  function approve() {
    try {
      if (!consent || pending || locked.current || !recovery.ready || recovery.busy) return;
      const command = validateSupportApproval({
          operatorId,
          durationSeconds: Number(seconds),
          reason,
        }),
        p = { grantId: crypto.randomUUID(), command };
      setGrant(p.grantId);
      void recover(p, 'approve');
    } catch {
      setMessage(
        'Enter a named operator UUID, whole duration from 60 to 3600 seconds and a reason of 1–500 characters.',
      );
    }
  }
  async function recover(p: Pending, action?: 'approve') {
    try {
      await recovery.execute({ operationId: p.grantId, ...p.command }, async (_command, signal) => {
        const original = await run('company', p.grantId, action, p, signal);
        if (!original) throw Error('Outcome unconfirmed.');
        return original;
      });
      setConsent(false);
    } catch {
      setMessage(
        'Original remains encrypted and retained. Read its outcome before creating another approval.',
      );
    }
  }
  return (
    <div>
      <p role="status" aria-live="polite">
        {message}
      </p>
      <p role="status">{recovery.error}</p>
      {!recovery.ready && <button onClick={recovery.retry}>Retry encrypted recovery</button>}
      <section aria-label="Company admin consent">
        <h2>Company admin consent</h2>
        <p>
          Only a current company admin can approve or revoke. Approval is limited to listing counts;
          it does not permit edits or contact access.
        </p>
        <fieldset disabled={busy || recovery.busy || !recovery.ready || !!pending}>
          <legend>New approval</legend>
          <label>
            Named operator UUID
            <input value={operatorId} onChange={(e) => setOperatorId(e.target.value)} />
          </label>
          <label>
            Duration in seconds
            <input
              type="number"
              min="60"
              max="3600"
              step="1"
              value={seconds}
              onChange={(e) => setSeconds(e.target.value)}
            />
          </label>
          <label>
            Reason
            <textarea maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <label>
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            I approve this operator and duration for this company.
          </label>
          <button type="button" disabled={!consent} onClick={approve}>
            Approve limited support
          </button>
        </fieldset>
        {pending && (
          <aside role="alert">
            <h3>Approval outcome needs confirmation</h3>
            <p>
              Original grant: {pending.grantId}. This exact original is retained as authenticated
              ciphertext in this tab’s session storage before submission. Reloading rechecks current
              admin access before decrypting it. Reading or retrying never extends its expiry.
            </p>
            <button
              disabled={busy || recovery.busy || !recovery.ready}
              onClick={() => void recover(pending)}
            >
              Read original approval
            </button>
            <button
              disabled={busy || recovery.busy || !recovery.ready}
              onClick={() => void recover(pending, 'approve')}
            >
              Retry exact approval
            </button>
          </aside>
        )}
        <label>
          Grant UUID
          <input
            value={grant}
            disabled={busy || !!pending}
            onChange={(e) => {
              clear();
              setGrant(e.target.value);
            }}
          />
        </label>
        <button
          disabled={busy || !PLATFORM_SUPPORT_UUID.test(grant)}
          onClick={() => void run('company', grant)}
        >
          Read company state and audit
        </button>
        <button
          disabled={
            busy ||
            !!pending ||
            !state ||
            state.original.grantId !== grant ||
            state.current.revokedAt !== null
          }
          onClick={() => void run('company', grant, 'revoke')}
        >
          Revoke support now
        </button>
        {state && (
          <article>
            <h3>Original approval</h3>
            <dl>
              <dt>Grant</dt>
              <dd>{state.original.grantId}</dd>
              <dt>Approved by</dt>
              <dd>{state.original.approverId}</dd>
              <dt>Named operator</dt>
              <dd>{state.original.request.operatorId}</dd>
              <dt>Reason</dt>
              <dd>{state.original.request.reason}</dd>
              <dt>Expires</dt>
              <dd>{new Date(state.original.expiresAt).toISOString()}</dd>
              <dt>Current snapshot</dt>
              <dd>
                {state.current.revokedAt !== null
                  ? 'Revoked'
                  : state.current.available
                    ? 'Active at last check'
                    : 'Unavailable or expired'}
              </dd>
            </dl>
            <h3>Recent access and consent events</h3>
            <p>
              {state.auditTruncated
                ? 'Only the latest 50 events are shown.'
                : 'All available events, up to 50.'}{' '}
              An access event records an authorized database read; it does not prove final browser
              delivery.
            </p>
            <ol>
              {state.audit.map((a) => (
                <li key={a.eventId}>
                  {a.kind} · {new Date(a.occurredAt).toISOString()} · {a.actorId}
                </li>
              ))}
            </ol>
          </article>
        )}
        <RecoveryFileControls
          kind="support-consent"
          label="support approval"
          recovery={recovery}
          busy={busy}
        />
      </section>
      <section aria-label="Separate operator view">
        <h2>Separate operator view</h2>
        <p>
          The operator uses a different signed identity and database role. Company admin status
          grants no operator access.
        </p>
        <button disabled={busy} onClick={() => void run('operator', null)}>
          Read company status directory
        </button>
        <button
          disabled={busy || !PLATFORM_SUPPORT_UUID.test(grant)}
          onClick={() => void run('operator', grant)}
        >
          Read audited support counts
        </button>
        {directory && (
          <ul aria-label="Company status directory">
            {directory.items.map((t) => (
              <li key={t.tenantId}>
                {t.displayName} · {t.enabled ? 'Enabled' : 'Disabled'} · {t.tenantId}
              </li>
            ))}
          </ul>
        )}
        {summary && (
          <article>
            <h3>Company support counts</h3>
            <p>Company {summary.summary.tenantId}</p>
            <p>
              Listings: {summary.summary.listingCount} · Pending reviews:{' '}
              {summary.summary.pendingReviewCount}
            </p>
            <p>Audit receipt: {summary.summary.auditId}</p>
            <p>Display expires: {new Date(summary.validUntil).toISOString()}</p>
          </article>
        )}
      </section>
    </div>
  );
}
