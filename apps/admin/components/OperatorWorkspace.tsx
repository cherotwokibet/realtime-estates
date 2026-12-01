'use client';
import { useEffect, useRef, useState } from 'react';
import {
  validateOperatorDirectory,
  validateOperatorBrowserSupportRead,
  PLATFORM_SUPPORT_UUID,
  parsePlatformSupportJson,
} from '@realtor/domain';
import { createOperatorBrowserSignInClient } from '@realtor/browser-auth/client';
import { authChange, authChangeEffect } from '@realtor/browser-auth/events';
type Directory = ReturnType<typeof validateOperatorDirectory>;
export default function OperatorWorkspace() {
  const [directory, setDirectory] = useState<Directory | null>(null),
    [support, setSupport] = useState<ReturnType<typeof validateOperatorBrowserSupportRead> | null>(
      null,
    ),
    [approvalReference, setApprovalReference] = useState(''),
    [message, setMessage] = useState('Read the current company directory.'),
    [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null),
    epoch = useRef(0),
    blocked = useRef(false),
    logoutPending = useRef(false),
    channel = useRef<BroadcastChannel | null>(null);
  function clear(text: string, forgetReference = false) {
    epoch.current++;
    active.current?.abort();
    setDirectory(null);
    setSupport(null);
    if (forgetReference) setApprovalReference('');
    setBusy(false);
    setMessage(text);
  }
  useEffect(() => {
    channel.current =
      typeof BroadcastChannel === 'undefined'
        ? null
        : new BroadcastChannel('realtor-operator-auth-v1');
    if (channel.current)
      channel.current.onmessage = (e) => {
        if (authChangeEffect(e.data) !== 'ignore') {
          blocked.current = true;
          clear('Operator sign-in changed. Sign in again or check your session.', true);
        }
      };
    const foreground = () => clear('Read again for current operator access.', true);
    document.addEventListener('visibilitychange', foreground);
    window.addEventListener('pagehide', foreground);
    return () => {
      epoch.current++;
      active.current?.abort();
      channel.current?.close();
      document.removeEventListener('visibilitychange', foreground);
      window.removeEventListener('pagehide', foreground);
    };
  }, []);
  useEffect(() => {
    if (!directory) return;
    const timer = setTimeout(
      () => clear('Directory display expired. Read again for current access.'),
      Math.max(0, directory.validUntil - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [directory]);
  useEffect(() => {
    if (!support) return;
    const timer = setTimeout(
      () => clear('Support display expired. Read again for current consent.'),
      Math.max(0, Math.min(support.validUntil, support.observedUntil) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [support]);
  async function read(kind: 'directory' | 'support' = 'directory') {
    if (logoutPending.current) return;
    const grant = approvalReference.trim();
    if (kind === 'support' && !PLATFORM_SUPPORT_UUID.test(grant)) {
      clear('Use the approval reference provided by the company administrator.');
      return;
    }
    clear('Checking operator access…');
    blocked.current = false;
    const version = ++epoch.current,
      controller = new AbortController();
    active.current = controller;
    setBusy(true);
    try {
      const response = await fetch(
        kind === 'support' ? '/operator/api/support/' + grant : '/operator/api/directory',
        {
          credentials: 'same-origin',
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        },
      );
      if (
        !response.ok ||
        response.headers.get('content-type')?.split(';')[0] !== 'application/json'
      )
        throw Error();
      const reader = response.body?.getReader();
      if (!reader) throw Error();
      let text = '';
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let size = 0;
      try {
        for (;;) {
          const n = await reader.read();
          if (n.done) break;
          size += n.value.length;
          if (size > 65536) throw Error();
          text += decoder.decode(n.value, { stream: true });
        }
        text += decoder.decode();
      } finally {
        void reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      const value = parsePlatformSupportJson(text);
      const loaded =
        kind === 'support'
          ? validateOperatorBrowserSupportRead(value, grant, Date.now())
          : validateOperatorDirectory(value, Date.now());
      if (version === epoch.current && !controller.signal.aborted && !blocked.current) {
        if (kind === 'support') {
          setSupport(loaded as ReturnType<typeof validateOperatorBrowserSupportRead>);
          setMessage(
            'This support read is recorded in the company audit. The displayed observation expires automatically.',
          );
        } else {
          setDirectory(loaded as Directory);
          setMessage(
            'First 25 company status records. Directory access does not grant support access.',
          );
        }
      }
    } catch {
      if (version === epoch.current) {
        setDirectory(null);
        setSupport(null);
        setMessage('Operator access could not be confirmed. Sign in or try again.');
      }
    } finally {
      if (version === epoch.current) setBusy(false);
    }
  }
  async function logout() {
    if (logoutPending.current) return;
    logoutPending.current = true;
    let result = 'Could not confirm sign-out. Check your sign-in.';
    blocked.current = true;
    clear('Signing out…', true);
    setBusy(true);
    channel.current?.postMessage(authChange('signing-out'));
    try {
      const client = createOperatorBrowserSignInClient(() => {
        throw Error('No sign-in adapter needed.');
      });
      await client.logout(await client.getSession());
      channel.current?.postMessage(authChange('signed-out'));
      result = 'You are signed out.';
    } catch {
      result = 'Could not confirm sign-out. Check your sign-in.';
    } finally {
      blocked.current = true;
      clear(result, true);
      logoutPending.current = false;
    }
  }
  return (
    <section aria-busy={busy}>
      <p>
        <a href="/operator/sign-in">Operator sign in</a>
      </p>
      <p role="status">{message}</p>
      <button disabled={busy} onClick={() => void read()}>
        Read company directory
      </button>{' '}
      <button disabled={busy} onClick={() => void logout()}>
        Sign out
      </button>
      <section aria-label="Consented support access">
        <h2>Approved support access</h2>
        <p>
          A company administrator must approve access for your operator account. Every summary read
          is audited.
        </p>
        <label htmlFor="operator-support-reference">Support approval reference</label>{' '}
        <input
          id="operator-support-reference"
          value={approvalReference}
          maxLength={36}
          disabled={busy}
          autoComplete="off"
          onChange={(event) => {
            clear('Read the approval for current support access.');
            setApprovalReference(event.target.value);
          }}
        />{' '}
        <button
          disabled={busy || !PLATFORM_SUPPORT_UUID.test(approvalReference.trim())}
          onClick={() => void read('support')}
        >
          Read approved support summary
        </button>
        {support && (
          <article aria-label="Approved support summary">
            <h3>Approved support summary</h3>
            <dl>
              <dt>Listings</dt>
              <dd>{support.summary.listingCount}</dd>
              <dt>Awaiting review</dt>
              <dd>{support.summary.pendingReviewCount}</dd>
              <dt>Company reference</dt>
              <dd>{support.summary.tenantId}</dd>
              <dt>Approval reference</dt>
              <dd>{support.summary.grantId}</dd>
              <dt>Audit reference</dt>
              <dd>{support.summary.auditId}</dd>
              <dt>Consent ends</dt>
              <dd>{new Date(support.validUntil).toISOString()}</dd>
              <dt>Display clears</dt>
              <dd>{new Date(support.observedUntil).toISOString()}</dd>
            </dl>
          </article>
        )}
      </section>
      {directory && (
        <table>
          <caption>Company status</caption>
          <thead>
            <tr>
              <th scope="col">Company</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {directory.items.map((item) => (
              <tr key={item.tenantId}>
                <td>{item.displayName}</td>
                <td>{item.enabled ? 'Enabled' : 'Disabled'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
