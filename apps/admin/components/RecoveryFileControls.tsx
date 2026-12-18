'use client';
import { useEffect, useRef, useState } from 'react';
import type { useSealedRecovery } from '../lib/use-sealed-recovery.ts';
import type { RecoveryKind } from '../lib/private-recovery-contract.ts';

type Props = {
  kind: RecoveryKind;
  label: string;
  recovery: Pick<
    ReturnType<typeof useSealedRecovery>,
    'ready' | 'busy' | 'pending' | 'exportRetained' | 'importRetained' | 'cancel'
  >;
  busy?: boolean;
};
/** Explicit file transfer only; the recovery hook owns authority, cancellation and the write lock. */
export default function RecoveryFileControls({ kind, label, recovery, busy = false }: Props) {
  const alive = useRef(true),
    active = useRef<{ cancelled: boolean } | null>(null);
  const [operation, setOperation] = useState<'saving' | 'restoring' | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function save() {
    if (active.current || !recovery.ready || recovery.busy || busy || !recovery.pending) return;
    const flight = { cancelled: false };
    active.current = flight;
    setOperation('saving');
    try {
      const raw = await recovery.exportRetained();
      if (!alive.current || flight.cancelled) return;
      const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download = 'realtor-' + kind + '-recovery.json';
        document.body.append(link);
        try {
          link.click();
        } finally {
          link.remove();
        }
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setMessage('Encrypted recovery file saved. The retained original has not been removed.');
    } catch {
      if (alive.current && !flight.cancelled)
        setMessage('Recovery file could not be saved. Keep the retained original.');
    } finally {
      if (active.current === flight) {
        active.current = null;
        if (alive.current) setOperation(null);
      }
    }
  }
  async function restore(file: File) {
    if (active.current || !recovery.ready || recovery.busy || busy || recovery.pending) return;
    const flight = { cancelled: false };
    active.current = flight;
    setOperation('restoring');
    try {
      await recovery.importRetained(file);
      if (alive.current && !flight.cancelled)
        setMessage('Encrypted original restored for inspection. No change was sent.');
    } catch {
      if (alive.current && !flight.cancelled)
        setMessage(
          'Recovery file could not be verified. Keep the file and retry after checking access and configuration.',
        );
    } finally {
      if (active.current === flight) {
        active.current = null;
        if (alive.current) setOperation(null);
      }
    }
  }
  function cancel() {
    const flight = active.current;
    if (!flight || flight.cancelled) return;
    flight.cancelled = true;
    recovery.cancel();
    setMessage(
      'Stopped waiting for file recovery. Keep the file and inspect any retained original before another change.',
    );
  }
  return (
    <>
      <fieldset
        aria-label="Encrypted recovery file"
        disabled={!recovery.ready || recovery.busy || busy}
      >
        <legend>Keep an encrypted recovery file</legend>
        <p>
          {'To recover after closing this tab, save the encrypted original first. Restoring it requires the same workspace and current ' +
            (kind === 'reference-successor' ||
            kind === 'reference-creation' ||
            kind === 'reference-draft' ||
            kind === 'floor-plan'
              ? 'author'
              : kind === 'capture-agent'
                ? 'agent'
                : 'admin') +
            ' access.'}
        </p>
        <label>
          Restore encrypted {label} recovery file
          <input
            type="file"
            accept=".json,application/json"
            disabled={!recovery.ready || recovery.busy || busy || recovery.pending !== null}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void restore(file);
            }}
          />
        </label>
        {recovery.pending && (
          <button
            type="button"
            disabled={!recovery.ready || recovery.busy || busy}
            onClick={() => void save()}
          >
            Save encrypted recovery file
          </button>
        )}
      </fieldset>
      {operation && (
        <button type="button" disabled={active.current?.cancelled === true} onClick={cancel}>
          Stop file recovery
        </button>
      )}
      <p role="status" aria-live="polite">
        {message}
      </p>
    </>
  );
}
