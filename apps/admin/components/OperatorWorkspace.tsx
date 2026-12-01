'use client';
import { useEffect, useRef, useState } from 'react';
import { validateOperatorDirectory, parsePlatformSupportJson } from '@realtor/domain';
import { createOperatorBrowserSignInClient } from '@realtor/browser-auth/client';
import { authChange, authChangeEffect } from '@realtor/browser-auth/events';
type Directory = ReturnType<typeof validateOperatorDirectory>;
export default function OperatorWorkspace() {
  const [directory, setDirectory] = useState<Directory | null>(null),
    [message, setMessage] = useState('Read the current company directory.'),
    [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null),
    epoch = useRef(0),
    blocked = useRef(false),
    logoutPending = useRef(false),
    channel = useRef<BroadcastChannel | null>(null);
  function clear(text: string) {
    epoch.current++;
    active.current?.abort();
    setDirectory(null);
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
          clear('Operator sign-in changed. Sign in again or check your session.');
        }
      };
    const foreground = () => {
      if (document.visibilityState === 'visible') clear('Read again for current operator access.');
    };
    document.addEventListener('visibilitychange', foreground);
    return () => {
      epoch.current++;
      active.current?.abort();
      channel.current?.close();
      document.removeEventListener('visibilitychange', foreground);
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
  async function read() {
    if (logoutPending.current) return;
    clear('Checking operator access…');
    blocked.current = false;
    const version = ++epoch.current,
      controller = new AbortController();
    active.current = controller;
    setBusy(true);
    try {
      const response = await fetch('/operator/api/directory', {
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
      });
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
      const value = validateOperatorDirectory(parsePlatformSupportJson(text), Date.now());
      if (version === epoch.current && !controller.signal.aborted && !blocked.current) {
        setDirectory(value);
        setMessage(
          'First 25 company status records. Directory access does not grant support access.',
        );
      }
    } catch {
      if (version === epoch.current) {
        setDirectory(null);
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
    clear('Signing out…');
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
      clear(result);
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
