'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiClientError } from '@realtor/api-client';
import { validateSyntheticReferenceContext, formatKes, kesFromMinor } from '@realtor/domain';
import type { ReferenceModerationScreen } from '../lib/reference-moderation-screen.ts';
import { createReferenceModerationClient } from '../lib/reference-moderation-client.ts';
import { referenceModerationSession } from '../lib/reference-moderation-workspace.ts';
import { useSealedRecovery } from '../lib/use-sealed-recovery.ts';
import { createPrivateRecoveryClient } from '../lib/private-recovery-client.ts';
import { createSealedRecoveryStore } from '../lib/private-recovery-store.ts';
import {
  buildReferenceTransitionRecoveryOriginal,
  referenceTransitionRecoveryOriginal,
  type ReferenceTransitionRecoveryOriginal,
} from '../lib/reference-transition-sealed-original.ts';
import { migrateLegacyReferenceTransitionOriginal } from '../lib/reference-transition-sealed-migration.ts';
import { executeVerifiedReferenceTransition } from '../lib/reference-transition-sealed-execute.ts';
import { releaseVerifiedReferenceTransitionRefusal } from '../lib/reference-transition-refusal-release.ts';
import type { ReferenceTransitionRefusalProof } from '../lib/reference-transition-refusal-contract.ts';
import {
  validateSyntheticReferenceTransitionReceipt,
  type SyntheticReferenceTransitionReceipt,
} from '@realtor/domain';
import RecoveryFileControls from './RecoveryFileControls.tsx';
import { useDepartureWarning } from '../lib/use-departure-warning.ts';
import ReviewImages from './ReviewImages.tsx';
import PrivateWorkspaceBoundary, { usePrivateWorkspaceClear } from './PrivateWorkspaceBoundary.tsx';
import ReviewListingVideo from './ReviewListingVideo.tsx';
import {
  referenceTransitionActions,
  assertReferenceAuthorDraftClear,
  assertReferenceAuthorDraftDependenciesClear,
  type ReferenceTransitionPurpose,
} from '../lib/reference-author-policy.ts';
import type { SyntheticReferenceAction } from '@realtor/domain';
type WorkspaceProps = ReferenceModerationScreen & { purpose?: ReferenceTransitionPurpose };

/** Private candidate workspace; restore a retained original before enabling any new decision. */
export default function ReferenceReviewWorkspace(props: WorkspaceProps) {
  // Replace all local state when server-bound identity or saved versions change.
  const key = [
    props.purpose ?? 'review',
    props.scope.instanceId,
    props.scope.tenantId,
    props.scope.actorId,
    props.scope.listingId,
    props.scope.revision,
    props.context?.review.revisionVersion ?? 'recovery',
    props.context?.review.listingVersion ?? 'recovery',
  ].join(':');
  return (
    <PrivateWorkspaceBoundary
      access={{
        profile: 'staff',
        instanceId: props.scope.instanceId,
        tenantId: props.scope.tenantId,
        actorId: props.scope.actorId,
        role: props.purpose === 'author' ? undefined : 'admin',
      }}
      key={key}
    >
      <ReferenceReview {...props} />
    </PrivateWorkspaceBoundary>
  );
}
function ReferenceReview(props: WorkspaceProps) {
  const clearPrivateWorkspace = usePrivateWorkspaceClear();
  const context = useMemo(
    () =>
      props.context === null
        ? null
        : validateSyntheticReferenceContext(
            props.context,
            props.scope.listingId,
            props.scope.revision,
            props.context.review.revisionVersion,
            props.purpose === 'author' ? 'revision' : 'review',
          ),
    [props.context, props.scope.listingId, props.scope.revision, props.purpose],
  );
  const purpose = props.purpose ?? 'review';
  const recoveryScope = useMemo(
    () => ({
      instanceId: props.scope.instanceId,
      tenantId: props.scope.tenantId,
      actorId: props.scope.actorId,
    }),
    [props.scope.instanceId, props.scope.tenantId, props.scope.actorId],
  );
  const recovery = useSealedRecovery(recoveryScope, 'reference-transition');
  const codec = useMemo(
    () =>
      createPrivateRecoveryClient(
        recoveryScope,
        'reference-transition',
        undefined,
        clearPrivateWorkspace,
      ),
    [recoveryScope, clearPrivateWorkspace],
  );
  const client = useMemo(
    () => createReferenceModerationClient(props.scope, undefined, clearPrivateWorkspace),
    [
      props.scope.instanceId,
      props.scope.tenantId,
      props.scope.actorId,
      props.scope.listingId,
      props.scope.revision,
      clearPrivateWorkspace,
    ],
  );
  const alive = useRef(true),
    flight = useRef(false);
  const [legacy, setLegacy] = useState<'checking' | 'empty' | 'original' | 'blocked'>('checking');
  const [phase, setPhase] = useState('restoring');
  const [message, setMessage] = useState('Checking this tab for an original decision…');
  const [reason, setReason] = useState(''),
    [ack, setAck] = useState(false);
  const [received, setReceived] = useState<{
    original: ReferenceTransitionRecoveryOriginal;
    receipt: SyntheticReferenceTransitionReceipt;
  } | null>(null);
  const [refusal, setRefusal] = useState<{
    original: ReferenceTransitionRecoveryOriginal;
    proof: ReferenceTransitionRefusalProof;
  } | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!recovery.ready) {
      setLegacy('checking');
      return;
    }
    try {
      const saved = referenceModerationSession(window.sessionStorage, props.scope, purpose).load();
      setLegacy(saved ? 'original' : 'empty');
    } catch {
      setLegacy('blocked');
    }
  }, [recovery.ready, recovery.pending, props.scope, purpose]);
  const original = recovery.pending
    ? referenceTransitionRecoveryOriginal(recovery.pending)
    : (received?.original ?? null);
  const unsent = !original && !received && (reason.length > 0 || ack);
  useDepartureWarning(unsent);
  const targetConflict =
    !!original &&
    (original.listingId !== props.scope.listingId ||
      original.command.revision !== props.scope.revision ||
      original.purpose !== purpose);
  const reviewed = targetConflict ? context?.review : (original?.command.review ?? context?.review);
  const ready =
    recovery.ready &&
    !recovery.busy &&
    legacy === 'empty' &&
    !original &&
    phase !== 'received' &&
    phase !== 'settled';
  const actions = referenceTransitionActions(purpose, context?.review.state);
  useEffect(() => {
    if (phase !== 'restoring' || !recovery.ready || legacy !== 'empty') return;
    setPhase(recovery.pending ? 'uncertain' : context ? 'ready' : 'unavailable');
    setMessage(
      recovery.pending
        ? 'An encrypted original is retained. Check its exact result before another decision.'
        : context
          ? 'Inspect this saved revision before taking an action.'
          : 'No current saved review is available. Encrypted file recovery remains available.',
    );
  }, [phase, recovery.ready, recovery.pending, legacy, context]);

  const receipt = received?.receipt;
  const fileControls = (
    <RecoveryFileControls
      kind="reference-transition"
      label="decision"
      recovery={recovery}
      busy={flight.current || legacy !== 'empty'}
    />
  );
  function failed(error: unknown) {
    if (!alive.current) return;
    if (error instanceof ApiClientError && [401, 403].includes(error.status ?? 0))
      clearPrivateWorkspace();
    setPhase('uncertain');
    setMessage(
      'The original remains encrypted and retained. Check its exact result before another decision.',
    );
  }
  async function migrate() {
    if (
      flight.current ||
      !recovery.ready ||
      recovery.busy ||
      legacy !== 'original' ||
      targetConflict
    )
      return;
    flight.current = true;
    setPhase('sending');
    try {
      await recovery.read((signal) =>
        migrateLegacyReferenceTransitionOriginal({
          policy: 'owned-synthetic-reference-transition-recheck-migration-v1',
          storage: window.sessionStorage,
          scope: recoveryScope,
          listingId: props.scope.listingId,
          revision: props.scope.revision,
          purpose,
          catalogue: (version, signal) => client.catalogue(version, signal),
          codec,
          signal,
        }),
      );
      if (!alive.current) return;
      setLegacy('empty');
      recovery.retry();
      setPhase('uncertain');
      setMessage(
        'Historical original encrypted after full readback. Its old outcome flag grants no release. Check the exact receipt or explicitly replay the identical original.',
      );
    } catch (error) {
      failed(error);
    } finally {
      flight.current = false;
    }
  }
  class RefusedDecision extends Error {
    constructor(
      readonly retained: ReferenceTransitionRecoveryOriginal,
      readonly proof: ReferenceTransitionRefusalProof,
    ) {
      super('Exact refusal needs explicit settlement.');
    }
  }
  async function run(mode: 'send' | 'recover' | 'replay', action?: SyntheticReferenceAction) {
    if (flight.current || recovery.busy || !recovery.ready || legacy !== 'empty' || targetConflict)
      return;
    if (mode === 'send' && (!ready || !ack || !context || !action || !actions.includes(action)))
      return;
    if (mode !== 'send' && !recovery.pending) return;
    flight.current = true;
    setPhase('sending');
    setMessage(
      mode === 'recover'
        ? 'Checking the exact retained result…'
        : 'Verifying and sending this exact decision once…',
    );
    try {
      if (mode === 'send' && purpose === 'author')
        assertReferenceAuthorDraftClear(window.sessionStorage, {
          ...recoveryScope,
          listingId: props.scope.listingId,
        });
      const candidate =
        mode === 'send'
          ? buildReferenceTransitionRecoveryOriginal(
              purpose,
              {
                policy: 'synthetic-reference-transition-v1',
                operationId: crypto.randomUUID(),
                action,
                listingId: props.scope.listingId,
                revision: props.scope.revision,
                review: context!.review,
                reason: action === 'reject' ? reason : null,
              },
              context!.catalogue,
            )
          : referenceTransitionRecoveryOriginal(await recovery.inspectRetained());
      const result = await recovery.execute(candidate, (command, signal) =>
        executeVerifiedReferenceTransition({
          storage: window.sessionStorage,
          scope: recoveryScope,
          original: referenceTransitionRecoveryOriginal(command),
          codec,
          signal,
          task: async (saved, currentSignal) => {
            if (
              saved.purpose !== purpose ||
              saved.listingId !== props.scope.listingId ||
              saved.command.revision !== props.scope.revision
            )
              throw Error('Original target changed.');
            if (mode === 'recover')
              return client.recover(saved.command, saved.catalogue, currentSignal);
            if (purpose === 'author')
              assertReferenceAuthorDraftDependenciesClear(window.sessionStorage, {
                ...recoveryScope,
                listingId: saved.listingId,
              });
            const store = createSealedRecoveryStore(
              window.sessionStorage,
              recoveryScope,
              'reference-transition',
              codec,
            );
            try {
              const envelope = JSON.parse(await store.exportRetained(currentSignal));
              const outcome = await codec.executeTransition(saved, envelope, currentSignal);
              if (outcome.outcome === 'refused') throw new RefusedDecision(saved, outcome.proof);
              return outcome.receipt;
            } finally {
              store.dispose();
            }
          },
        }),
      );
      const confirmed = validateSyntheticReferenceTransitionReceipt(
        result,
        candidate.command,
        candidate.catalogue,
        recoveryScope.actorId,
      );
      if (!alive.current) return;
      setReceived({ original: candidate, receipt: confirmed });
      setRefusal(null);
      setAck(false);
      setReason('');
      setPhase('received');
      setMessage(
        'The exact result is confirmed and its encrypted original released. Read the current saved revision before another action.',
      );
    } catch (error) {
      if (alive.current && error instanceof RefusedDecision) {
        setRefusal({ original: error.retained, proof: error.proof });
        setPhase('refused');
        setMessage(
          'The server authenticated this exact refusal. Explicitly verify and settle it before another decision.',
        );
      } else failed(error);
    } finally {
      flight.current = false;
    }
  }
  async function settle() {
    if (
      flight.current ||
      recovery.busy ||
      !refusal ||
      !recovery.pending ||
      targetConflict ||
      legacy !== 'empty'
    )
      return;
    flight.current = true;
    setPhase('sending');
    try {
      await recovery.read((signal) =>
        releaseVerifiedReferenceTransitionRefusal({
          storage: window.sessionStorage,
          scope: recoveryScope,
          original: refusal.original,
          proof: refusal.proof,
          codec,
          signal,
        }),
      );
      if (!alive.current) return;
      setRefusal(null);
      recovery.retry();
      setPhase('settled');
      setAck(false);
      setReason('');
      setMessage(
        'The exact refusal was freshly verified and its encrypted original cleared. No decision was sent during settlement. Read the current revision before another action.',
      );
    } catch (error) {
      failed(error);
    } finally {
      flight.current = false;
    }
  }
  const recoveryControls = (
    <>
      {fileControls}
      {targetConflict && original && (
        <p role="alert">
          A different original locks this decision.{' '}
          <a
            href={
              original.purpose === 'author'
                ? `/drafts/${original.listingId}/${original.command.revision}/submission`
                : `/reviews/${original.listingId}/${original.command.revision}/references/${original.command.review.revisionVersion}`
            }
          >
            Open its original workspace
          </a>
          .
        </p>
      )}
      <p role="status">{recovery.error}</p>
      {legacy === 'original' && (
        <button
          type="button"
          disabled={recovery.busy || !recovery.ready || targetConflict}
          onClick={() => void migrate()}
        >
          Encrypt historical decision for outcome check
        </button>
      )}
      {(!recovery.ready || legacy === 'blocked') && (
        <button type="button" onClick={() => recovery.retry()}>
          Retry original restoration
        </button>
      )}
      {recovery.pending && !targetConflict && legacy === 'empty' && (
        <>
          <button type="button" disabled={recovery.busy} onClick={() => void run('recover')}>
            Check original result
          </button>
          <button type="button" disabled={recovery.busy} onClick={() => void run('replay')}>
            Replay identical original
          </button>
          {refusal && (
            <button type="button" disabled={recovery.busy} onClick={() => void settle()}>
              Verify and settle exact refusal
            </button>
          )}
        </>
      )}
      {recovery.busy && (
        <button type="button" onClick={() => recovery.cancel()}>
          Stop recovery wait
        </button>
      )}
    </>
  );
  const display = (value: unknown): string =>
    value === null
      ? 'Not supplied'
      : typeof value === 'object'
        ? JSON.stringify(value)
        : String(value);
  const label = (key: string) =>
    key === 'amountMinor'
      ? 'Advertised price'
      : key
          .replace(/([A-Z])/g, ' $1')
          .toLowerCase()
          .replace(/^./, (c) => c.toUpperCase());
  if (!reviewed)
    return (
      <section
        className="reference-review draft-panel"
        aria-label={
          props.purpose === 'author' ? 'Saved reference submission' : 'Saved reference review'
        }
      >
        <h1>
          {props.purpose === 'author' ? 'Submit or withdraw saved listing' : 'Review saved listing'}
        </h1>
        <p role="status">{message}</p>
        {recoveryControls}
        {phase === 'unavailable' &&
          (props.purpose === 'author' ? (
            <a href={`/drafts/${props.scope.listingId}/${props.scope.revision}`}>
              Read current draft
            </a>
          ) : (
            <a href="/reviews">Return to pending reviews</a>
          ))}
      </section>
    );
  return (
    <section
      className="reference-review draft-panel"
      aria-label={
        props.purpose === 'author' ? 'Saved reference submission' : 'Saved reference review'
      }
      data-phase={phase}
    >
      <h1>
        {props.purpose === 'author' ? 'Submit or withdraw saved listing' : 'Review saved listing'}
      </h1>
      <p role="status" aria-live="polite">
        {message}
      </p>
      {props.purpose !== 'author' && !original && context && props.video && (
        <ReviewListingVideo state={props.video} />
      )}
      <p>
        Listing {reviewed.listingId} · revision {reviewed.revision} · editorial version{' '}
        {reviewed.revisionVersion}
      </p>
      {props.purpose === 'author' && (
        <p>
          <a href={`/drafts/${props.scope.listingId}/${props.scope.revision}`}>
            Return to draft recovery
          </a>
        </p>
      )}
      {unsent && (
        <p role="status">These edits have not been sent. Leaving this page may discard them.</p>
      )}
      <h2>Complete private content</h2>
      <dl className="reference-review-facts">
        {Object.entries(reviewed.content).map(([key, value]) => (
          <div
            key={key}
            className={
              ['description', 'pricing', 'location'].includes(key)
                ? 'reference-review-wide'
                : undefined
            }
          >
            <dt>{label(key)}</dt>
            <dd style={{ whiteSpace: 'pre-wrap' }}>
              {key === 'amountMinor' ? (
                reviewed.content.amountMinor === null ? (
                  'Not supplied'
                ) : (
                  formatKes(kesFromMinor(reviewed.content.amountMinor))
                )
              ) : key === 'location' ? (
                Object.entries(reviewed.content.location)
                  .map(([name, v]) => `${label(name)}: ${v ?? 'Not supplied'}`)
                  .join(' · ')
              ) : key === 'pricing' ? (
                <>
                  <p>Disclosure: {reviewed.content.pricing.declaration.replaceAll('_', ' ')}</p>
                  <ul>
                    {reviewed.content.pricing.charges.map((charge) => (
                      <li key={charge.id}>
                        <strong>{charge.name}</strong>:{' '}
                        {charge.amountStatus === 'known'
                          ? formatKes(kesFromMinor(charge.amountMinor))
                          : 'Quote required'}
                        {' · '}
                        {charge.timing.replaceAll('_', ' ')}
                        {' · '}
                        {charge.classification.replaceAll('_', ' ')}
                        {' · '}
                        {charge.mandatory ? 'Mandatory' : 'Optional'}
                      </li>
                    ))}
                  </ul>
                  {reviewed.content.pricing.charges.length === 0 && (
                    <p>
                      {reviewed.content.pricing.declaration === 'complete'
                        ? 'No additional charges declared.'
                        : 'Charges not fully declared.'}
                    </p>
                  )}
                </>
              ) : (
                display(value)
              )}
            </dd>
          </div>
        ))}
      </dl>
      <h2>Saved historical references</h2>
      <p>Catalogue version {reviewed.attributes.catalogueVersion}</p>
      <dl className="reference-review-facts">
        {Object.entries(reviewed.attributes.location).map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{value ? `${value.label} (${value.id})` : 'Unknown'}</dd>
          </div>
        ))}
      </dl>
      <ul>
        {reviewed.attributes.amenities.map((a) => (
          <li key={a.id}>
            {a.label} ({a.id})
          </li>
        ))}
      </ul>
      {props.purpose === 'author' && (
        <p>
          Only the current saved revision is submitted or withdrawn. Submission rechecks current
          access, content completeness and required accepted photos. It does not publish the
          listing. Photo acceptance below is synthetic saved metadata; image bytes were not loaded
          here. Finish any retained draft-save original in its editor first.
        </p>
      )}
      <h2>Operational context</h2>
      <p>
        Listing version {reviewed.listingVersion}; state {reviewed.state}; availability{' '}
        {reviewed.availability}; confirmed {reviewed.availabilityConfirmedAt ?? 'Not recorded'};
        publication {reviewed.publicationStatus}; published revision{' '}
        {reviewed.publishedRevision ?? 'None'}.
      </p>
      <h2>Saved photo order</h2>
      <ol>
        {reviewed.photos.map((p) => (
          <li key={p.id}>
            {p.position + 1}. {p.altText ?? 'No alternative text'} · {p.id} · accepted{' '}
            {String(p.accepted)} · sealed {String(p.sealed)} · SHA-256 {p.sha256 ?? 'Not recorded'}
          </li>
        ))}
      </ol>
      {props.purpose !== 'author' &&
        !original &&
        recovery.ready &&
        legacy === 'empty' &&
        !targetConflict && (
          <ReviewImages
            onDenied={clearPrivateWorkspace}
            instanceId={props.scope.instanceId}
            listingId={reviewed.listingId}
            revision={reviewed.revision}
            version={reviewed.revisionVersion}
          />
        )}
      {original && !targetConflict && (
        <p>
          Retained photo metadata belongs to the original decision. Live pending-review images are
          not requested during historical outcome recovery.
        </p>
      )}
      {original && !targetConflict && (
        <p>
          Retained action: {original.command.action}; reason: {original.command.reason ?? 'None'};
          operation: {original.operationId}.
        </p>
      )}
      {receipt && (
        <p>
          Confirmed result: {receipt.state}; editorial version {receipt.revisionVersion}.
        </p>
      )}
      <fieldset disabled={!ready}>
        <legend>
          {props.purpose === 'author'
            ? 'Action on this exact saved revision'
            : 'Decision on this saved review'}
        </legend>
        <label>
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />I
          reviewed the saved content, historical references, operational context and photo order,
          including any unavailable-image warning in this synthetic preview.
        </label>
        {props.purpose !== 'author' && (
          <label>
            Rejection reason
            <textarea value={reason} maxLength={2000} onChange={(e) => setReason(e.target.value)} />
          </label>
        )}
        {actions.includes('approve') && (
          <button type="button" disabled={!ack} onClick={() => void run('send', 'approve')}>
            Approve saved review
          </button>
        )}
        {actions.includes('reject') && (
          <button
            type="button"
            disabled={!ack || reason.trim().length === 0 || reason !== reason.trim()}
            onClick={() => void run('send', 'reject')}
          >
            Reject with reason
          </button>
        )}
        {actions.includes('submit') && (
          <button type="button" disabled={!ack} onClick={() => void run('send', 'submit')}>
            Submit saved revision for review
          </button>
        )}
        {actions.includes('withdraw') && (
          <button type="button" disabled={!ack} onClick={() => void run('send', 'withdraw')}>
            Withdraw saved revision
          </button>
        )}
      </fieldset>
      {recoveryControls}
      {['settled', 'received'].includes(phase) &&
        (props.purpose === 'author' ? (
          <a href={`/drafts/${props.scope.listingId}/${props.scope.revision}`}>
            Read current draft
          </a>
        ) : (
          <a href="/reviews">Return to pending reviews</a>
        ))}
    </section>
  );
}
