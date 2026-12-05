'use client';
import { useEffect, useRef, useState } from 'react';
import { normalizeStaffDraftContentV2, type StaffListingSummary } from '@realtor/domain';
import { type AllocationIdentity } from '../lib/allocation-recovery.ts';
import { createPrivateAllocationClients } from '../lib/private-allocation-client.ts';
import PrivateWorkspaceBoundary, { usePrivateWorkspaceClear } from './PrivateWorkspaceBoundary.tsx';
import AllocationOriginal from './AllocationOriginal.tsx';
import RecoveryFileControls from './RecoveryFileControls.tsx';
import { useSealedRecovery } from '../lib/use-sealed-recovery.ts';
import { createPrivateRecoveryClient } from '../lib/private-recovery-client.ts';
import {
  allocationRecoveryCommand,
  legacyAllocationSession,
  migrateLegacyAllocationOriginal,
} from '../lib/allocation-sealed-migration.ts';
import {
  validateListingCreationCommand,
  validateListingSuccessorCommand,
  validateListingCreationReceipt,
  validateListingSuccessorReceipt,
  type ListingCreationCommand,
  type ListingSuccessorCommand,
} from '@realtor/api-client';

type Props = { scope: AllocationIdentity } & (
  { kind: 'creation' } | { kind: 'revision'; listing: StaffListingSummary }
);
export default function AllocationWorkspace(props: Props) {
  return (
    <PrivateWorkspaceBoundary
      key={[
        props.scope.instanceId,
        props.scope.tenantId,
        props.scope.actorId,
        props.kind,
        props.kind === 'revision' ? props.listing.listingId : 'new',
      ].join(':')}
      access={{ profile: 'staff', ...props.scope }}
    >
      <AllocationContent {...props} />
    </PrivateWorkspaceBoundary>
  );
}
function AllocationContent(props: Props) {
  const clearPrivate = usePrivateWorkspaceClear(),
    kind = props.kind === 'creation' ? 'allocation-creation' : 'allocation-successor',
    listing = props.kind === 'revision' ? props.listing : null,
    target = listing?.listingId,
    recovery = useSealedRecovery(props.scope, kind);
  const [slug, setSlug] = useState(''),
    [title, setTitle] = useState(''),
    [legacyState, setLegacyState] = useState<'checking' | 'empty' | 'present' | 'blocked'>(
      'checking',
    ),
    [prepared, setPrepared] = useState<ListingCreationCommand | ListingSuccessorCommand | null>(
      null,
    ),
    [confirmed, setConfirmed] = useState<
      { listingId: string; revision: number } | 'no-draft' | null
    >(null),
    [message, setMessage] = useState(
      'Checking for a retained original before enabling allocation…',
    ),
    [working, setWorking] = useState(false),
    [returning, setReturning] = useState(false),
    [navigationError, setNavigationError] = useState(false);
  const clients = useRef<ReturnType<typeof createPrivateAllocationClients> | null>(null),
    alive = useRef(true),
    flight = useRef(false),
    safeToLeave = useRef(false),
    navigating = useRef(false);
  useEffect(() => {
    alive.current = true;
    const owned = createPrivateAllocationClients(props.scope, clearPrivate);
    clients.current = owned;
    return () => {
      alive.current = false;
      clients.current = null;
      owned.dispose();
    };
  }, [props.scope.instanceId, props.scope.tenantId, props.scope.actorId, clearPrivate]);
  useEffect(() => {
    let current = true;
    setLegacyState('checking');
    if (recovery.ready)
      void recovery
        .read(async (signal) => {
          if (signal.aborted) throw Error();
          const legacy = legacyAllocationSession(window.sessionStorage, props.scope, kind, target);
          const original = legacy.load();
          if (signal.aborted) throw Error();
          return original !== null;
        })
        .then((present) => {
          if (current) setLegacyState(present ? 'present' : 'empty');
        })
        .catch(() => {
          if (current) setLegacyState('blocked');
        });
    return () => {
      current = false;
    };
  }, [
    recovery.ready,
    recovery.read,
    props.scope.instanceId,
    props.scope.tenantId,
    props.scope.actorId,
    kind,
    target,
  ]);
  let pending: ListingCreationCommand | ListingSuccessorCommand | null = null,
    conflict = false;
  try {
    if (recovery.pending) pending = allocationRecoveryCommand(kind, recovery.pending, target);
  } catch {
    conflict = true;
  }
  const original = pending ?? prepared,
    eligible =
      !listing || listing.latest?.state === 'approved' || listing.latest?.state === 'rejected',
    locked = !recovery.ready || recovery.busy || working || legacyState !== 'empty' || conflict,
    canPrepare = !locked && !original && !confirmed && eligible,
    canRecover = recovery.ready && !recovery.busy && !working && !conflict && pending !== null;
  safeToLeave.current =
    navigating.current ||
    (!recovery.busy &&
      !working &&
      legacyState === 'empty' &&
      !conflict &&
      (!original || confirmed !== null));
  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => {
      if (!safeToLeave.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    const click = (e: MouseEvent) => {
      const anchor = e.target instanceof Element ? e.target.closest('a[href]') : null;
      // An owned Blob download retains the workspace; it is not navigation away.
      if (
        anchor instanceof HTMLAnchorElement &&
        anchor.hasAttribute('download') &&
        anchor.href.startsWith('blob:')
      )
        return;
      if (!safeToLeave.current && e.target instanceof Element && e.target.closest('a[href]')) {
        e.preventDefault();
        e.stopPropagation();
        setMessage(
          'Keep an encrypted recovery file or recover the original before leaving this workspace.',
        );
      }
    };
    window.addEventListener('beforeunload', unload);
    document.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('beforeunload', unload);
      document.removeEventListener('click', click, true);
    };
  }, []);
  function prepare() {
    if (!alive.current || flight.current || !canPrepare) return;
    try {
      if (
        legacyAllocationSession(window.sessionStorage, props.scope, kind, target).load() !== null
      ) {
        setLegacyState('present');
        throw Error('A legacy original appeared.');
      }
      const content = normalizeStaffDraftContentV2({
        title,
        pricing: { declaration: 'not_declared', charges: [] },
        location: { county: null, town: null, area: null },
      });
      const command =
        props.kind === 'creation'
          ? validateListingCreationCommand({
              listingId: crypto.randomUUID(),
              operationId: crypto.randomUUID(),
              slug,
              content,
            })
          : validateListingSuccessorCommand({
              listingId: props.listing.listingId,
              operationId: crypto.randomUUID(),
              expectedListingVersion: props.listing.version,
              predecessor: {
                revision: props.listing.latest!.revision,
                version: props.listing.latest!.version,
                state: props.listing.latest!.state,
              },
              content,
            });
      setPrepared(command);
      setMessage('Review the full original and send explicitly. No request has been sent.');
      safeToLeave.current = false;
    } catch {
      setMessage('Review the initial facts. No allocation was sent.');
    }
  }
  async function migrate() {
    if (
      !alive.current ||
      flight.current ||
      working ||
      !recovery.ready ||
      recovery.busy ||
      legacyState !== 'present'
    )
      return;
    flight.current = true;
    setWorking(true);
    try {
      await recovery.read((signal) =>
        migrateLegacyAllocationOriginal({
          policy: 'owned-synthetic-allocation-migration-v1',
          storage: window.sessionStorage,
          scope: props.scope,
          kind,
          target,
          codec: createPrivateRecoveryClient(props.scope, kind),
          signal,
        }),
      );
      if (!alive.current) return;
      setMessage(
        'The original was encrypted and read back before its known legacy copy was cleared. No allocation was sent.',
      );
      setPrepared(null);
      setConfirmed(null);
      recovery.retry();
    } catch {
      if (alive.current) {
        setLegacyState('blocked');
        setMessage(
          'Migration could not be confirmed. Keep this tab; retained records were not replaced. Retry recovery after checking access and storage.',
        );
      }
    } finally {
      flight.current = false;
      if (alive.current) setWorking(false);
    }
  }
  async function run(mode: 'send' | 'recover' | 'replay') {
    if (
      !alive.current ||
      flight.current ||
      (mode === 'recover' ? !canRecover : locked) ||
      !original ||
      !clients.current ||
      confirmed ||
      (mode === 'send' ? pending !== null : pending === null)
    )
      return;
    flight.current = true;
    setWorking(true);
    safeToLeave.current = false;
    const command = original,
      owned = clients.current;
    try {
      const receipt = await recovery.execute(command, async (input, signal) => {
        const exact = allocationRecoveryCommand(kind, input, target);
        if (
          mode !== 'recover' &&
          legacyAllocationSession(window.sessionStorage, props.scope, kind, target).load() !== null
        )
          throw Error('Retain the legacy original before another write.');
        return kind === 'allocation-creation'
          ? owned.creation[mode === 'recover' ? 'recover' : 'create'](
              validateListingCreationCommand(exact),
              signal,
            )
          : owned.successor[mode === 'recover' ? 'recover' : 'create'](
              validateListingSuccessorCommand(exact),
              signal,
            );
      });
      if (!alive.current) return;
      const next =
        kind === 'allocation-creation'
          ? (() => {
              const r = validateListingCreationReceipt(
                receipt,
                validateListingCreationCommand(command),
                props.scope.actorId,
              );
              return r.outcome === 'created'
                ? { listingId: r.listingId, revision: r.result!.revision }
                : null;
            })()
          : (() => {
              const r = validateListingSuccessorReceipt(
                receipt,
                validateListingSuccessorCommand(command),
                props.scope.actorId,
              );
              return r.decision.outcome === 'applied'
                ? { listingId: r.listingId, revision: r.decision.result!.revision }
                : null;
            })();
      setPrepared(command);
      setConfirmed(next ?? 'no-draft');
      setMessage(
        next
          ? 'Allocation confirmed. Open the current draft for a fresh read before editing.'
          : 'The exact original allocated no draft. Review current context before a separate attempt.',
      );
    } catch {
      if (alive.current)
        setMessage(
          'The result could not be confirmed. Keep the encrypted original and inspect its saved outcome before another change.',
        );
    } finally {
      flight.current = false;
      if (alive.current) setWorking(false);
    }
  }
  async function openRetainedWorkspace() {
    if (
      !alive.current ||
      flight.current ||
      working ||
      !recovery.ready ||
      recovery.busy ||
      !conflict ||
      kind !== 'allocation-successor' ||
      !recovery.pending
    )
      return;
    const expected = validateListingSuccessorCommand(recovery.pending);
    flight.current = true;
    setWorking(true);
    setReturning(true);
    setNavigationError(false);
    try {
      const current = validateListingSuccessorCommand(await recovery.inspectRetained());
      if (!alive.current || JSON.stringify(current) !== JSON.stringify(expected))
        throw Error('Original changed.');
      navigating.current = true;
      safeToLeave.current = true;
      window.location.assign(`/listings/${current.listingId}/successor`);
    } catch {
      if (alive.current) {
        setNavigationError(true);
        setMessage(
          'The retained workspace could not be verified. Both records are preserved. Retry recovery after checking current access.',
        );
      }
    } finally {
      flight.current = false;
      if (alive.current) {
        setWorking(false);
        setReturning(false);
      }
    }
  }
  function finish(openDraft: boolean) {
    if (!alive.current || flight.current || locked || !confirmed) return;
    safeToLeave.current = true;
    if (openDraft && confirmed !== 'no-draft')
      window.location.assign(`/drafts/${confirmed.listingId}/${confirmed.revision}`);
    else if (props.kind === 'revision') window.location.reload();
    else {
      setPrepared(null);
      setConfirmed(null);
      setMessage('Enter initial facts for a separate allocation.');
    }
  }
  return (
    <section className="draft-panel" aria-label="Retained listing allocation workspace">
      <nav aria-label="Allocation navigation">
        <a href="/listings">Listing queue</a>
      </nav>
      <h1>{props.kind === 'creation' ? 'Create a listing' : 'Start a new draft'}</h1>
      <p>
        Local synthetic preview. The complete sent original is encrypted and retained in this
        browser tab. Closing the tab can remove it. Save an encrypted recovery file before closing.
        Draft editing, photos and publication are separate steps.
      </p>
      {listing && (
        <p>
          Current listing {listing.listingId} · version {listing.version} · latest revision{' '}
          {listing.latest?.revision ?? 'Unknown'} · {listing.latest?.state ?? 'Unknown'}. A retained
          original is checked before new-revision eligibility.
        </p>
      )}
      {legacyState === 'present' && (
        <section aria-label="Legacy allocation recovery">
          <p>
            A known legacy allocation original is present. New allocation is locked until you
            explicitly encrypt and verify that original. Other records are preserved.
          </p>
          <button
            type="button"
            disabled={!recovery.ready || recovery.busy || working}
            onClick={() => void migrate()}
          >
            Encrypt retained legacy original
          </button>
        </section>
      )}
      {conflict && (
        <section aria-label="Another listing original is retained">
          <p role="alert">
            The encrypted original belongs to another listing. Save its recovery file or open its
            workspace. Other retained records stay in this tab.
          </p>
          <button
            type="button"
            disabled={!recovery.ready || recovery.busy || working}
            onClick={() => void openRetainedWorkspace()}
          >
            Open retained original workspace
          </button>
        </section>
      )}
      {returning && (
        <button type="button" onClick={() => recovery.cancel()}>
          Stop opening retained workspace
        </button>
      )}
      <fieldset disabled={!canPrepare}>
        <legend>Initial listing facts</legend>
        {props.kind === 'creation' && (
          <label>
            Listing slug
            <input
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              maxLength={160}
              autoComplete="off"
            />
          </label>
        )}
        <label>
          Initial title (optional)
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={320}
            autoComplete="off"
          />
        </label>
        <p>
          Other facts remain unknown. Enter them explicitly in the current draft editor after
          allocation; a new revision starts with an empty gallery.
        </p>
        <button className="enq-primary" type="button" onClick={prepare}>
          Prepare original {props.kind === 'creation' ? 'creation' : 'revision'}
        </button>
      </fieldset>
      {!eligible && !original && (
        <p>The latest revision is not terminal. There is no new revision to allocate here.</p>
      )}
      {original && (legacyState === 'empty' || pending !== null) && !conflict && (
        <section aria-label="Retained allocation original">
          <AllocationOriginal command={original} />
          {!pending && !confirmed && (
            <>
              <button type="button" disabled={locked} onClick={() => void run('send')}>
                Send exact original
              </button>
              <button
                type="button"
                disabled={locked}
                onClick={() => {
                  if (!alive.current || flight.current) return;
                  setPrepared(null);
                  setMessage('Prepared facts discarded. No allocation was sent.');
                }}
              >
                Discard prepared original
              </button>
            </>
          )}
          {pending && (
            <>
              <button type="button" disabled={!canRecover} onClick={() => void run('recover')}>
                Recover exact original with GET
              </button>
              <button type="button" disabled={locked} onClick={() => void run('replay')}>
                Replay same original
              </button>
            </>
          )}
          {confirmed && (
            <button type="button" disabled={locked} onClick={() => finish(false)}>
              Start a separate allocation
            </button>
          )}
          {confirmed && confirmed !== 'no-draft' && (
            <button type="button" disabled={locked} onClick={() => finish(true)}>
              Open current draft for a fresh read
            </button>
          )}
        </section>
      )}
      {working && !returning && legacyState === 'present' && (
        <button type="button" onClick={() => recovery.cancel()}>
          Stop migration
        </button>
      )}
      <RecoveryFileControls
        kind={kind}
        label="allocation"
        recovery={recovery}
        busy={
          working ||
          (prepared !== null && !pending) ||
          (legacyState !== 'empty' && recovery.pending === null)
        }
      />
      {(!recovery.ready || legacyState === 'blocked' || navigationError) && (
        <button
          type="button"
          disabled={recovery.busy || working}
          onClick={() => {
            if (!alive.current || flight.current) return;
            setNavigationError(false);
            recovery.retry();
          }}
        >
          Retry loading retained original
        </button>
      )}
      <p role="status" aria-live="polite">
        {message}
      </p>
      <p role="status" aria-live="polite">
        {recovery.error}
      </p>
    </section>
  );
}
