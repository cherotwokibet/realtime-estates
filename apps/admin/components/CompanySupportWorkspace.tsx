'use client';
import { useEffect, useRef, useState } from 'react';
import {
  PLATFORM_SUPPORT_UUID,
  type validateCompanySupportBrowserAudit,
  type validateCompanySupportBrowserView,
} from '@realtor/domain';
import { createBrowserSignInClient } from '@realtor/browser-auth/client';
import { authChange, authChangeEffect } from '@realtor/browser-auth/events';
import {
  createCompanySupportClient,
  type CompanySupportAccess,
} from '../lib/company-support-client';

type View = ReturnType<typeof validateCompanySupportBrowserView>;
export default function CompanySupportWorkspace() {
  const client = useRef(createCompanySupportClient());
  const [access, setAccess] = useState<CompanySupportAccess | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [audit, setAudit] = useState<ReturnType<typeof validateCompanySupportBrowserAudit> | null>(
    null,
  );
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [operator, setOperator] = useState('');
  const [duration, setDuration] = useState('300');
  const [reason, setReason] = useState('');
  const [consent, setConsent] = useState(false);
  const [reference, setReference] = useState('');
  const [message, setMessage] = useState('Check company access before approving support.');
  const epoch = useRef(0),
    active = useRef<AbortController | null>(null);
  const channel = useRef<BroadcastChannel | null>(null),
    writing = useRef(false),
    logoutPending = useRef(false);
  function clear(text: string) {
    epoch.current++;
    active.current?.abort();
    setAccess(null);
    setView(null);
    setAudit(null);
    setReady(false);
    setBusy(false);
    setOperator('');
    setReason('');
    setConsent(false);
    setReference('');
    setDuration('300');
    setMessage(text);
  }
  useEffect(() => {
    channel.current =
      typeof BroadcastChannel === 'undefined'
        ? null
        : new BroadcastChannel('realtor-hosted-auth-v1');
    if (channel.current)
      channel.current.onmessage = (e) => {
        if (authChangeEffect(e.data) !== 'ignore')
          clear('Company sign-in changed. Check access again.');
      };
    const hide = () => clear('Check company access again.');
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', hide);
    return () => {
      epoch.current++;
      active.current?.abort();
      channel.current?.close();
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', hide);
    };
  }, []);
  // Only refresh current access. Commands and approval status are never replayed by this timer.
  useEffect(() => {
    if (!access) return;
    const version = epoch.current,
      controller = new AbortController();
    const expire = setTimeout(
      () => {
        if (epoch.current === version) clear('Company access expired. Check access again.');
      },
      Math.max(0, access.authority.expiresAt - Date.now()),
    );
    const refresh = setTimeout(async () => {
      if (writing.current || logoutPending.current) return;
      try {
        const next = await client.current.access(controller.signal);
        if (
          next.authority.actorId !== access.authority.actorId ||
          next.authority.tenantId !== access.authority.tenantId ||
          next.csrf !== access.csrf
        )
          throw Error();
        if (epoch.current === version && !controller.signal.aborted) setAccess(next);
      } catch {
        if (epoch.current === version && !controller.signal.aborted)
          clear('Company access could not be confirmed.');
      }
    }, 5000);
    return () => {
      controller.abort();
      clearTimeout(expire);
      clearTimeout(refresh);
    };
  }, [access]);
  useEffect(() => {
    if (!view) return;
    const timer = setTimeout(
      () => setView(null),
      Math.max(0, view.authority.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [view]);
  useEffect(() => {
    if (!audit) return;
    const timer = setTimeout(
      () => setAudit(null),
      Math.max(0, Math.min(audit.authority.expiresAt, audit.page.checkedAt + 15000) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [audit]);
  async function history(after: string | null) {
    if (writing.current || logoutPending.current) return;
    const grant = reference.trim();
    if (!access || !PLATFORM_SUPPORT_UUID.test(grant)) return;
    writing.current = true;
    active.current?.abort();
    const version = ++epoch.current,
      controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setAudit(null);
    setMessage('Reading company support audit�');
    try {
      const current = await client.current.access(controller.signal);
      if (
        current.authority.actorId !== access.authority.actorId ||
        current.authority.tenantId !== access.authority.tenantId ||
        current.csrf !== access.csrf
      )
        throw Error();
      const page = await client.current.audit(current, grant, after, controller.signal);
      if (version !== epoch.current || controller.signal.aborted) return;
      setAccess(current);
      setAudit(page);
      setMessage('Audit page loaded. History reads do not create support-access events.');
    } catch {
      if (version === epoch.current)
        clear('Current audit access could not be confirmed. Check company access again.');
    } finally {
      writing.current = false;
      if (version === epoch.current) setBusy(false);
    }
  }
  async function run(
    action: 'check' | 'submit' | 'recover' | 'retry' | 'acknowledge' | 'read' | 'revoke',
  ) {
    if (writing.current || logoutPending.current) return;
    writing.current = true;
    active.current?.abort();
    const version = ++epoch.current,
      controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setReady(false);
    setMessage('Checking current company access…');
    try {
      const current = await client.current.access(controller.signal);
      if (
        action !== 'check' &&
        access &&
        (current.authority.actorId !== access.authority.actorId ||
          current.authority.tenantId !== access.authority.tenantId ||
          current.csrf !== access.csrf)
      )
        throw Error();
      let next: View;
      if (action === 'check') next = await client.current.original(current, controller.signal);
      else if (action === 'submit') {
        if (!ready || view?.original || !consent || !PLATFORM_SUPPORT_UUID.test(operator.trim()))
          throw Error();
        next = await client.current.submit(
          current,
          {
            operationId: crypto.randomUUID(),
            operatorId: operator.trim(),
            durationSeconds: Number(duration),
            reason: reason.trim(),
          },
          controller.signal,
        );
      } else if (['recover', 'retry', 'acknowledge'].includes(action)) {
        if (
          !view?.original ||
          (action === 'retry' && view.resolution !== 'missing') ||
          (action === 'acknowledge' && view.resolution !== 'found')
        )
          throw Error();
        next = await client.current.resolve(
          current,
          view.original.operationId,
          action as 'recover' | 'retry' | 'acknowledge',
          controller.signal,
        );
      } else {
        const grant = reference.trim();
        if (!PLATFORM_SUPPORT_UUID.test(grant)) throw Error();
        next =
          action === 'revoke'
            ? await client.current.revoke(current, grant, controller.signal)
            : await client.current.read(current, grant, controller.signal);
      }
      if (version !== epoch.current || controller.signal.aborted) return;
      setAccess(current);
      setView(next);
      // Only a journal read or explicit resolved acknowledgement enables a new approval.
      setReady((action === 'check' && next.resolution === 'empty') || action === 'acknowledge');
      if (next.state) setReference(next.state.original.grantId);
      if (action === 'submit') {
        setReason('');
        setConsent(false);
      }
      setMessage(
        next.original
          ? 'The original approval is retained. Recover its receipt before starting another approval.'
          : 'Current company access confirmed.',
      );
    } catch {
      if (version === epoch.current) {
        setAccess(null);
        setView(null);
        setReady(false);
        setReason('');
        setConsent(false);
        setMessage(
          'The result could not be confirmed. Check company access to recover the saved original before approving again.',
        );
      }
    } finally {
      writing.current = false;
      if (version === epoch.current) setBusy(false);
    }
  }
  async function logout() {
    if (logoutPending.current) return;
    logoutPending.current = true;
    if (writing.current) {
      // Abort the local display; a command already accepted by the server is recoverable later.
      clear('Signing out…');
    }
    writing.current = true;
    clear('Signing out…');
    setBusy(true);
    channel.current?.postMessage(authChange('signing-out'));
    try {
      const auth = createBrowserSignInClient(() => {
        throw Error('No sign-in adapter needed.');
      });
      await auth.logout(await auth.getSession());
      channel.current?.postMessage(authChange('signed-out'));
      setMessage('Signed out.');
    } catch {
      setMessage('Sign-out could not be confirmed. Check your sign-in.');
    } finally {
      writing.current = false;
      logoutPending.current = false;
      setBusy(false);
    }
  }
  return (
    <section aria-label="Company support approvals">
      <p>
        <a href="/company/support/sign-in">Company sign-in</a>
      </p>
      <p role="status">{message}</p>
      <button disabled={busy} onClick={() => void run('check')}>
        Check company access
      </button>{' '}
      <button onClick={() => void logout()}>Sign out</button>
      {access && <p>Company: {access.authority.tenantId}</p>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run('submit');
        }}
      >
        <fieldset disabled={!access || !ready || busy || !!view?.original}>
          <legend>Approve a named support operator</legend>
          <label>
            Operator reference{' '}
            <input
              required
              maxLength={36}
              value={operator}
              onChange={(e) => setOperator(e.target.value)}
            />
          </label>
          <label>
            Duration in seconds{' '}
            <input
              required
              type="number"
              min={60}
              max={3600}
              step={1}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
            />
          </label>
          <label>
            Reason{' '}
            <textarea
              required
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <label>
            <input
              type="checkbox"
              required
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            I approve this operator to read this company’s support summary for this duration.
          </label>
          <button type="submit">Approve support</button>
        </fieldset>
      </form>
      {view?.original && (
        <section aria-label="Original approval recovery">
          <h2>Original approval recovery</h2>
          <p>Approval reference: {view.original.operationId}</p>
          <p>Operator: {view.original.operatorId}</p>
          <p>Reason: {view.original.reason}</p>
          <p>Duration: {view.original.durationSeconds} seconds</p>
          <button disabled={busy} onClick={() => void run('recover')}>
            Recover original receipt
          </button>
          {view.resolution === 'missing' && (
            <button disabled={busy} onClick={() => void run('retry')}>
              Retry this exact original
            </button>
          )}
          {view.resolution === 'found' && (
            <button disabled={busy} onClick={() => void run('acknowledge')}>
              Finish approval recovery
            </button>
          )}
        </section>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run('read');
        }}
      >
        <label>
          Approval reference{' '}
          <input
            required
            disabled={busy}
            maxLength={36}
            value={reference}
            onChange={(e) => {
              setView(null);
              setAudit(null);
              setReference(e.target.value);
            }}
          />
        </label>
        <button disabled={busy || !access}>Read approval and audit</button>
        <button
          type="button"
          disabled={busy || !access || !PLATFORM_SUPPORT_UUID.test(reference.trim())}
          onClick={() => void history(null)}
        >
          Read audit history
        </button>
        <button
          type="button"
          disabled={
            busy ||
            !access ||
            !view?.state ||
            view.state.original.grantId !== reference.trim() ||
            !view.state.current.available
          }
          onClick={() => void run('revoke')}
        >
          Revoke support approval
        </button>
      </form>
      {audit && (
        <section aria-label="Support audit history">
          <h2>Support audit history</h2>
          <p>Approval reference: {audit.page.grantId}</p>
          <ol>
            {audit.page.items.map((a) => (
              <li key={a.eventId}>
                {a.kind} � {new Date(a.occurredAt).toISOString()} � {a.eventId}
              </li>
            ))}
          </ol>
          {audit.page.items.length === 0 && <p>No audit events in this page.</p>}
          {audit.page.next !== null ? (
            <button disabled={busy} onClick={() => void history(audit.page.next)}>
              Older audit events
            </button>
          ) : (
            <p>End of audit history.</p>
          )}
          <button disabled={busy} onClick={() => void history(null)}>
            Latest audit events
          </button>
        </section>
      )}
      {view?.state && (
        <section aria-label="Approval and audit">
          <h2>Approval and audit</h2>
          <p>Approval reference: {view.state.original.grantId}</p>
          <p>Operator: {view.state.original.request.operatorId}</p>
          <p>Reason: {view.state.original.request.reason}</p>
          <p>Original expiry: {new Date(view.state.original.expiresAt).toISOString()}</p>
          <p>Support available: {view.state.current.available ? 'Yes' : 'No'}</p>
          <ul>
            {view.state.audit.map((a) => (
              <li key={a.eventId}>
                {a.kind} — {new Date(a.occurredAt).toISOString()} — {a.eventId}
              </li>
            ))}
          </ul>
          {view.state.auditTruncated && <p>Showing the latest 50 audit events.</p>}
        </section>
      )}
    </section>
  );
}
