'use client';
import PrivateWorkspaceBoundary, { usePrivateWorkspaceClear } from './PrivateWorkspaceBoundary.tsx';
import { ApiClientError } from '@realtor/api-client';
import FloorPlanImage from './FloorPlanImage.tsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  reviewSealedFloorPlan,
  restoreSealedFloorPlan,
  importSealedFloorPlan,
  type FloorPlanRecoveryAttempt,
} from '../lib/floor-plan-sealed-controller.ts';
import { createPrivateRecoveryClient } from '../lib/private-recovery-client.ts';
import { readRecoveryFile } from '../lib/private-recovery-file.ts';
import { buildFloorPlanRecoveryOriginal } from '../lib/floor-plan-sealed-original.ts';
import RecoveryFileControls from './RecoveryFileControls.tsx';
import { createFloorPlanClient } from '../lib/floor-plan-client.ts';
import type { readFloorPlanScreen } from '../lib/floor-plan-server.ts';
type Screen = Awaited<ReturnType<typeof readFloorPlanScreen>>;
type Attempt = FloorPlanRecoveryAttempt;
export default function FloorPlanWorkspace(props: Screen) {
  const scope = [
    props.scope.instanceId,
    props.scope.tenantId,
    props.scope.actorId,
    props.scope.listingId,
    props.scope.revision,
  ].join(':');
  return (
    <PrivateWorkspaceBoundary
      access={{
        profile: 'staff',
        instanceId: props.scope.instanceId,
        tenantId: props.scope.tenantId,
        actorId: props.scope.actorId,
      }}
      key={scope}
    >
      <FloorPlanSession {...props} />
    </PrivateWorkspaceBoundary>
  );
}
function FloorPlanSession(props: Screen) {
  const clearPrivateWorkspace = usePrivateWorkspaceClear();
  const client = useMemo(
    () => createFloorPlanClient(props.scope),
    [
      props.scope.instanceId,
      props.scope.tenantId,
      props.scope.actorId,
      props.scope.listingId,
      props.scope.revision,
    ],
  );
  const codec = useMemo(
    () =>
      createPrivateRecoveryClient(
        {
          instanceId: props.scope.instanceId,
          tenantId: props.scope.tenantId,
          actorId: props.scope.actorId,
        },
        'floor-plan',
        undefined,
        clearPrivateWorkspace,
      ),
    [props.scope.instanceId, props.scope.tenantId, props.scope.actorId, clearPrivateWorkspace],
  );
  const current = useRef<Attempt | null>(null),
    request = useRef<AbortController | null>(null),
    generation = useRef(0);
  const [ready, setReady] = useState(false),
    [blocked, setBlocked] = useState(false),
    [busy, setBusy] = useState(false),
    [file, setFile] = useState<File | null>(null),
    [message, setMessage] = useState('Checking this tab for an original request…'),
    [, redraw] = useState(0);
  useEffect(() => {
    generation.current++;
    current.current = null;
    setReady(false);
    setBusy(false);
    request.current = null;
    setBlocked(false);
    setFile(null);
    if (!props.recoveryEnabled) {
      setBlocked(true);
      setMessage(
        'Encrypted floor-plan recovery is unavailable. Keep retained originals and check workspace configuration.',
      );
      return () => {
        generation.current++;
        request.current?.abort();
        current.current?.dispose();
        current.current = null;
      };
    }
    const turn = generation.current,
      controller = new AbortController();
    request.current = controller;
    void (async () => {
      try {
        const saved = await restoreSealedFloorPlan(
          window.sessionStorage,
          props.scope,
          codec,
          client,
          controller.signal,
          clearPrivateWorkspace,
        );
        if (turn !== generation.current || controller.signal.aborted) {
          saved?.dispose();
          return;
        }
        current.current = saved;
        setReady(true);
        setMessage(
          saved
            ? 'Encrypted original retained. Check its original result before another change.'
            : 'Choose a PNG or JPEG floor plan up to 10 MiB.',
        );
      } catch (error) {
        if (turn !== generation.current) return;
        if (error instanceof ApiClientError && [401, 403].includes(error.status ?? 0))
          clearPrivateWorkspace();
        setBlocked(true);
        setMessage(
          'Recovery access or the retained original could not be verified. Keep the original and reload after checking access.',
        );
      } finally {
        if (turn === generation.current) {
          request.current = null;
          redraw((n) => n + 1);
        }
      }
    })();
    return () => {
      generation.current++;
      controller.abort();
      request.current?.abort();
      current.current?.dispose();
      current.current = null;
    };
  }, [
    client,
    codec,
    props.scope,
    props.state.version,
    props.recoveryEnabled,
    clearPrivateWorkspace,
  ]);
  const attempt = current.current,
    active = attempt !== null,
    status = attempt?.status,
    prepared =
      attempt?.receipt?.policy === 'synthetic-floor-plan-prepared-v1' ? attempt.receipt : null;
  const fresh =
    props.editable && (!attempt || attempt.command.expectedVersion === props.state.version);
  function retain(remove = false) {
    try {
      if (!ready || blocked || busy || active || !props.editable) throw Error();
      if (!remove && (!file || file.size < 1 || file.size > 10485760)) throw Error();
      const common = {
        listingId: props.scope.listingId,
        revision: props.scope.revision,
        expectedVersion: props.state.version,
      };
      current.current = reviewSealedFloorPlan(
        window.sessionStorage,
        props.scope,
        codec,
        client,
        remove
          ? {
              ...common,
              policy: 'synthetic-floor-plan-attachment-command-v1',
              operationId: crypto.randomUUID(),
              requestId: null,
            }
          : {
              ...common,
              policy: 'synthetic-floor-plan-preparation-command-v1',
              requestId: crypto.randomUUID(),
            },
        clearPrivateWorkspace,
      );
      setMessage(
        remove
          ? 'Removal reviewed. Confirm the change to the saved draft.'
          : 'File preparation reviewed. Confirm upload to prepare the floor plan.',
      );
      redraw((n) => n + 1);
    } catch {
      setMessage(
        'Could not retain this request. Check the file and resolve other originals first.',
      );
    }
  }
  async function run(recover: boolean, retryAttachment = false) {
    const original = current.current;
    if (!original || busy) return;
    const turn = generation.current,
      controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setMessage(
      retryAttachment
        ? 'Checking the original attachment before an explicit retry…'
        : recover
          ? 'Checking the original result…'
          : 'Sending the reviewed request…',
    );
    try {
      let source: Uint8Array | undefined;
      if (!recover && original.command.policy === 'synthetic-floor-plan-preparation-command-v1') {
        if (!file || file.size < 1 || file.size > 10485760) throw Error('Choose file');
        source = new Uint8Array(await file.arrayBuffer());
        if (turn !== generation.current || controller.signal.aborted) return;
      }
      await (retryAttachment
        ? original.retryAttachment(controller.signal)
        : recover
          ? original.recover(controller.signal)
          : original.send(source, controller.signal));
      if (turn !== generation.current) return;
      setFile(null);
      setMessage(
        original.receipt?.policy === 'synthetic-floor-plan-prepared-v1'
          ? 'Floor plan prepared. Attach it to the saved draft when ready.'
          : 'Saved floor-plan change verified. Clear this settled original and reload the saved draft.',
      );
    } catch (error) {
      if (turn !== generation.current) return;
      if (error instanceof ApiClientError && [401, 403].includes(error.status ?? 0))
        clearPrivateWorkspace();
      setMessage(
        original.status === 'prepared'
          ? 'The file could not be read; this reviewed request has not been sent.'
          : 'Result unconfirmed. Keep this original and use Check original result; do not upload again.',
      );
    } finally {
      if (turn === generation.current) {
        setBusy(false);
        request.current = null;
        redraw((n) => n + 1);
      }
    }
  }
  async function handoff() {
    if (busy) return;
    const turn = generation.current,
      controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const a = current.current;
      if (!a || !prepared || !fresh) throw Error();
      const next = await a.handoff(
        {
          policy: 'synthetic-floor-plan-attachment-command-v1',
          operationId: crypto.randomUUID(),
          listingId: props.scope.listingId,
          revision: props.scope.revision,
          expectedVersion: props.state.version,
          requestId: prepared.requestId,
        },
        controller.signal,
      );
      if (turn !== generation.current) {
        next.dispose();
        return;
      }
      current.current = next;
      setMessage('Attachment reviewed. Confirm it to update the saved draft.');
      redraw((n) => n + 1);
    } catch {
      if (turn !== generation.current) return;
      setMessage(
        'Attachment could not be retained. Keep the encrypted original and reload fresh access.',
      );
    } finally {
      if (turn === generation.current) {
        setBusy(false);
        request.current = null;
        redraw((n) => n + 1);
      }
    }
  }
  async function clear() {
    if (busy) return;
    const turn = generation.current,
      controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      await current.current?.clear(controller.signal);
      if (turn !== generation.current) return;
      current.current = null;
      setFile(null);
      setMessage('Settled original cleared. Reload the saved draft before another change.');
      setReady(false);
      redraw((n) => n + 1);
    } catch {
      if (turn === generation.current)
        setMessage('This original is still unconfirmed and has been kept.');
    } finally {
      if (turn === generation.current) {
        setBusy(false);
        request.current = null;
        redraw((n) => n + 1);
      }
    }
  }
  const fileRecovery = {
    ready: ready && !blocked,
    busy: busy || Boolean(attempt && !attempt.retained),
    pending: attempt?.retained ? buildFloorPlanRecoveryOriginal(attempt.command) : null,
    cancel: () => request.current?.abort(),
    exportRetained: async () => {
      const original = current.current;
      if (!original || !original.retained || busy) throw Error('Retained original required.');
      const turn = generation.current,
        controller = new AbortController();
      request.current = controller;
      setBusy(true);
      try {
        const raw = await original.exportRetained(controller.signal);
        if (turn !== generation.current || controller.signal.aborted) throw Error('Cancelled.');
        return raw;
      } finally {
        if (turn === generation.current) {
          request.current = null;
          setBusy(false);
        }
      }
    },
    importRetained: async (input: string | File) => {
      if (current.current || busy || !ready || blocked)
        throw Error('Inspect retained original first.');
      const turn = generation.current,
        controller = new AbortController();
      request.current = controller;
      setBusy(true);
      try {
        const raw =
          typeof input === 'string'
            ? input
            : await readRecoveryFile(input, controller.signal, 'floor-plan');
        const restored = await importSealedFloorPlan(
          window.sessionStorage,
          props.scope,
          codec,
          client,
          raw,
          controller.signal,
          clearPrivateWorkspace,
        );
        if (turn !== generation.current || controller.signal.aborted) {
          restored.dispose();
          throw Error('Cancelled.');
        }
        current.current = restored;
        setFile(null);
        setMessage('Encrypted original restored. Check its original result; no change was sent.');
      } catch (error) {
        if (turn === generation.current) setBlocked(true);
        throw error;
      } finally {
        if (turn === generation.current) {
          request.current = null;
          setBusy(false);
          redraw((n) => n + 1);
        }
      }
    },
  };
  return (
    <section className="draft-panel" aria-label="Private floor plan">
      <h1>Private floor plan</h1>
      <p>
        Saved revision {props.scope.revision} · version {props.state.version}
      </p>
      <p>
        {props.state.floorPlan
          ? `Saved floor plan: ${props.state.floorPlan.width} × ${props.state.floorPlan.height} pixels · ${props.state.floorPlan.bytes} bytes.`
          : 'Saved floor plan: None.'}
      </p>
      <FloorPlanImage
        key={JSON.stringify([props.scope, props.state])}
        scope={props.scope}
        state={props.state}
        audience={props.audience}
      />
      <p>Photos are separate. Preparing a file does not attach it or publish it.</p>
      {!props.editable && <p>This saved revision is read-only.</p>}
      <p role="status" aria-live="polite">
        {message}
      </p>
      <fieldset disabled={!ready || blocked || busy || active || !props.editable}>
        <legend>Choose a floor plan</legend>
        <label htmlFor="floor-plan-file">PNG or JPEG file (maximum 10 MiB)</label>
        <input
          id="floor-plan-file"
          type="file"
          accept="image/png,image/jpeg"
          onChange={(e) => setFile(e.currentTarget.files?.[0] ?? null)}
        />
        <button className="draft-secondary" type="button" disabled={!file} onClick={() => retain()}>
          Review file preparation
        </button>
        <button
          className="draft-secondary"
          type="button"
          disabled={!props.state.floorPlan}
          onClick={() => retain(true)}
        >
          Review removal
        </button>
      </fieldset>
      {attempt && (
        <section aria-label="Original floor-plan request">
          <h2>
            {attempt.command.policy === 'synthetic-floor-plan-preparation-command-v1'
              ? 'File preparation original'
              : 'Attachment original'}
          </h2>
          <p>
            Original version {attempt.command.expectedVersion} · {status}
          </p>
          {status === 'prepared' && (
            <button
              className="draft-secondary"
              type="button"
              disabled={busy || !fresh}
              onClick={() => void run(false)}
            >
              Confirm reviewed request
            </button>
          )}
          {status === 'uncertain' && (
            <button
              className="draft-secondary"
              type="button"
              disabled={busy}
              onClick={() => void run(true)}
            >
              Check original result
            </button>
          )}
          {status === 'uncertain' &&
            attempt.command.policy === 'synthetic-floor-plan-attachment-command-v1' && (
              <>
                <p>
                  Check the saved result first. An explicit retry uses this same attachment request
                  only if it still needs to be sent.
                </p>
                <button
                  className="draft-secondary"
                  type="button"
                  disabled={busy || !fresh}
                  onClick={() => void run(true, true)}
                >
                  Retry original attachment
                </button>
              </>
            )}
          {prepared && (
            <>
              <p>
                Prepared floor plan: {prepared.width} × {prepared.height} pixels · {prepared.bytes}{' '}
                bytes.
              </p>
              <button
                className="draft-secondary"
                type="button"
                disabled={busy || !fresh}
                onClick={() => void handoff()}
              >
                Review attachment to draft
              </button>
            </>
          )}
          {!fresh && status === 'resolved' && (
            <p>The draft has changed. Inspect the latest saved revision before another write.</p>
          )}
          {attempt.canClear && (
            <button
              className="draft-secondary"
              type="button"
              disabled={busy}
              onClick={() => void clear()}
            >
              {status === 'prepared' ? 'Cancel unsent review' : 'Clear settled original'}
            </button>
          )}
        </section>
      )}
      <RecoveryFileControls kind="floor-plan" label="floor-plan" recovery={fileRecovery} />
      <p>
        <a
          href={`/${props.audience === 'reviewer' ? 'reviews' : 'drafts'}/${props.scope.listingId}/${props.scope.revision}/floor-plan`}
        >
          Reload saved floor plan
        </a>
      </p>
    </section>
  );
}
