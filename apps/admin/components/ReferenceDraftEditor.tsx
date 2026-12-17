'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { draftToForm, formToDraft, type DraftForm } from '../lib/editor-model.ts';
import { referenceFormCommand } from '../lib/reference-draft-form.ts';
import { usePrivateWorkspaceClear } from './PrivateWorkspaceBoundary.tsx';
import { ApiClientError } from '@realtor/api-client';
import ReferencePropertyFields from './ReferencePropertyFields.tsx';
import ReferenceDraftOriginal from './ReferenceDraftOriginal.tsx';
import {
  assertReferenceDraftAuthorClear,
  assertReferenceDraftDependenciesClear,
} from '../lib/reference-author-policy.ts';
import {
  validateListingReferenceCatalogue,
  selectListingReferenceAttributes,
  type ListingReferenceCatalogue,
  type ListingReferenceSelection,
  type StaffDraftContentV2,
  type SyntheticReferenceDraftReceipt,
} from '@realtor/domain';
import {
  referenceDraftSession,
  type ReferenceDraftClient,
  type ReferenceDraftScope,
} from '../lib/reference-draft-workspace.ts';
import { useSealedRecovery } from '../lib/use-sealed-recovery.ts';
import RecoveryFileControls from './RecoveryFileControls.tsx';
import { useDepartureWarning } from '../lib/use-departure-warning.ts';
import { createPrivateRecoveryClient } from '../lib/private-recovery-client.ts';
import {
  buildReferenceDraftRecoveryOriginal,
  referenceDraftRecoveryOriginal,
  type ReferenceDraftRecoveryOriginal,
} from '../lib/reference-draft-sealed-original.ts';
import { migrateLegacyReferenceDraftOriginal } from '../lib/reference-draft-sealed-migration.ts';
import { executeVerifiedReferenceDraft } from '../lib/reference-draft-sealed-execute.ts';
export interface ReferenceDraftEditorProps {
  scope: ReferenceDraftScope;
  revision: number;
  expectedVersion: string;
  content: StaffDraftContentV2;
  catalogue: ListingReferenceCatalogue | null;
  initialSelection?: ListingReferenceSelection;
  /** Keep original recovery available after a terminal transition or catalogue replacement. */
  editingDisabled?: boolean;
  /** Construct only in a current-authorized client adapter; no bearer credential is a component prop. */
  client?: ReferenceDraftClient;
  onReceipt?: (receipt: SyntheticReferenceDraftReceipt) => void;
}
/** Reference picker mounted only through the current-authorized synthetic workspace route. */
export default function ReferenceDraftEditor(props: ReferenceDraftEditorProps) {
  const clearPrivateWorkspace = usePrivateWorkspaceClear();
  const recoveryScope = useMemo(
    () => ({
      instanceId: props.scope.instanceId,
      tenantId: props.scope.tenantId,
      actorId: props.scope.actorId,
    }),
    [props.scope.instanceId, props.scope.tenantId, props.scope.actorId],
  );
  const recovery = useSealedRecovery(recoveryScope, 'reference-draft');
  const catalogue = useMemo(
    () => (props.catalogue ? validateListingReferenceCatalogue(props.catalogue) : null),
    [props.catalogue],
  );
  const unknown = (): ListingReferenceSelection => ({
    catalogueVersion: catalogue?.version ?? '',
    location: { countyId: null, localityId: null, neighbourhoodId: null },
    amenityIds: [],
  });
  const initialSelection = useMemo(
    () =>
      props.initialSelection && catalogue
        ? selectListingReferenceAttributes(
            props.initialSelection,
            catalogue,
            props.content.propertyType,
          )
        : unknown(),
    [props.initialSelection, catalogue, props.content.propertyType],
  );
  const [selected, setSelected] = useState<ListingReferenceSelection>(() => initialSelection),
    [form, setForm] = useState<DraftForm>(() => draftToForm(props.content)),
    [confirmed, setConfirmed] = useState(false),
    [legacy, setLegacy] = useState<'checking' | 'empty' | 'original' | 'blocked'>('checking'),
    [prepared, setPrepared] = useState<ReferenceDraftRecoveryOriginal | null>(null),
    [received, setReceived] = useState<{
      original: ReferenceDraftRecoveryOriginal;
      receipt: SyntheticReferenceDraftReceipt;
    } | null>(null),
    [working, setWorking] = useState(false),
    [needsRefresh, setNeedsRefresh] = useState(false),
    [message, setMessage] = useState('Checking encrypted and legacy draft originals...');
  const alive = useRef(true),
    flight = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    let current = true;
    setLegacy('checking');
    if (recovery.ready)
      void recovery
        .read(async (signal) => {
          if (signal.aborted) throw Error();
          return referenceDraftSession(window.sessionStorage, props.scope).load();
        })
        .then((old) => {
          if (current) {
            setLegacy(old ? 'original' : 'empty');
            if (!old && !recovery.pending)
              setMessage(
                props.editingDisabled
                  ? 'This snapshot is read-only. Original recovery remains available.'
                  : 'Choose explicit reference facts.',
              );
          }
        })
        .catch(() => {
          if (current) setLegacy('blocked');
        });
    return () => {
      current = false;
    };
  }, [
    recovery.ready,
    props.scope.instanceId,
    props.scope.tenantId,
    props.scope.actorId,
    props.scope.listingId,
  ]);
  const pending = recovery.pending ? referenceDraftRecoveryOriginal(recovery.pending) : null;
  const targetConflict = pending !== null && pending.listingId !== props.scope.listingId;
  const original = targetConflict ? null : (pending ?? prepared ?? received?.original ?? null);
  const status =
    working || recovery.busy
      ? 'sending'
      : received
        ? 'received'
        : pending
          ? 'uncertain'
          : prepared
            ? 'reviewing'
            : 'ready';
  let selectionError = false;
  try {
    if (!catalogue) throw Error();
    selectListingReferenceAttributes(selected, catalogue, formToDraft(form).propertyType);
  } catch {
    selectionError = true;
  }
  const locked =
    !recovery.ready ||
    recovery.busy ||
    working ||
    legacy !== 'empty' ||
    pending !== null ||
    prepared !== null ||
    received !== null ||
    needsRefresh ||
    !props.client ||
    props.editingDisabled === true ||
    !catalogue;
  const fingerprint = (value: DraftForm, selection: ListingReferenceSelection) =>
    JSON.stringify({
      form: value,
      catalogueVersion: selection.catalogueVersion,
      location: selection.location,
      amenityIds: [...selection.amenityIds].sort(),
    });
  const baseline = useRef(fingerprint(draftToForm(props.content), initialSelection));
  const unsent = !pending && !received && fingerprint(form, selected) !== baseline.current;
  useDepartureWarning(
    unsent ||
      !(
        recovery.ready &&
        !recovery.busy &&
        !working &&
        legacy === 'empty' &&
        !pending &&
        !prepared
      ),
  );
  const choose = (kind: 'countyId' | 'localityId' | 'neighbourhoodId', value: string) =>
    setSelected((old) => ({
      ...old,
      location:
        kind === 'countyId'
          ? { countyId: value || null, localityId: null, neighbourhoodId: null }
          : kind === 'localityId'
            ? { ...old.location, localityId: value || null, neighbourhoodId: null }
            : { ...old.location, neighbourhoodId: value || null },
    }));
  async function migrate() {
    if (
      flight.current ||
      !props.client ||
      !recovery.ready ||
      recovery.busy ||
      legacy !== 'original' ||
      targetConflict ||
      prepared
    )
      return;
    flight.current = true;
    setWorking(true);
    try {
      await recovery.read((signal) =>
        migrateLegacyReferenceDraftOriginal({
          policy: 'owned-synthetic-reference-draft-migration-v1',
          storage: window.sessionStorage,
          scope: recoveryScope,
          listingId: props.scope.listingId,
          catalogue: (version, checked) => props.client!.catalogue(version, checked),
          codec: createPrivateRecoveryClient(recoveryScope, 'reference-draft'),
          signal,
        }),
      );
      if (alive.current) {
        setMessage('Historical original encrypted and verified. Reload its recovery.');
        recovery.retry();
      }
    } catch {
      if (alive.current)
        setMessage('Migration unconfirmed. Keep the known legacy original and retry recovery.');
    } finally {
      flight.current = false;
      if (alive.current) setWorking(false);
    }
  }
  async function run(mode: 'prepare' | 'submit' | 'recover' | 'replay') {
    if (
      flight.current ||
      !props.client ||
      !recovery.ready ||
      recovery.busy ||
      working ||
      received ||
      needsRefresh ||
      legacy !== 'empty' ||
      targetConflict
    )
      return;
    if (mode === 'prepare') {
      if (locked || !confirmed || selectionError || !catalogue) return;
      try {
        assertReferenceDraftAuthorClear(window.sessionStorage, props.scope, props.revision);
        const command = referenceFormCommand(form, selected, catalogue, {
          operationId: crypto.randomUUID(),
          listingId: props.scope.listingId,
          revision: props.revision,
          expectedVersion: props.expectedVersion,
        });
        setPrepared(buildReferenceDraftRecoveryOriginal(command, catalogue));
        setMessage(
          'Review the full original below before sending. It has not been sent or retained yet.',
        );
      } catch {
        setMessage('Review current facts and retained originals before preparing a draft.');
      }
      return;
    }
    if (
      !original ||
      (mode === 'submit' && (!prepared || pending || props.editingDisabled || !catalogue)) ||
      (mode !== 'submit' && !pending)
    )
      return;
    const expected = original;
    flight.current = true;
    setWorking(true);
    try {
      if (mode === 'submit')
        assertReferenceDraftAuthorClear(window.sessionStorage, props.scope, props.revision);
      const result = await recovery.execute(expected, (value, signal) => {
        const retained = referenceDraftRecoveryOriginal(value);
        if (
          !alive.current ||
          JSON.stringify(retained) !== JSON.stringify(expected) ||
          retained.listingId !== props.scope.listingId
        )
          throw Error();
        // Legacy or moderation facts must never be bypassed by a retained encrypted command.
        const old = referenceDraftSession(window.sessionStorage, props.scope).load();
        if (old !== null) throw Error('Resolve the legacy original first.');
        return executeVerifiedReferenceDraft({
          storage: window.sessionStorage,
          scope: recoveryScope,
          original: retained,
          codec: createPrivateRecoveryClient(recoveryScope, 'reference-draft'),
          signal,
          task: (verified, checked) => {
            if (!alive.current || checked.aborted) throw Error();
            if (mode !== 'recover')
              assertReferenceDraftDependenciesClear(
                window.sessionStorage,
                props.scope,
                verified.command.revision,
              );
            return (mode === 'recover' ? props.client!.recover : props.client!.create)(
              verified.command,
              verified.catalogue,
              props.scope.actorId,
              checked,
            );
          },
        });
      });
      if (alive.current) {
        setReceived({ original: expected, receipt: result as SyntheticReferenceDraftReceipt });
        setPrepared(null);
        setMessage('The exact original draft is confirmed. Refresh before another change.');
      }
    } catch (error) {
      if (error instanceof ApiClientError && [401, 403].includes(error.status ?? 0))
        clearPrivateWorkspace();
      if (alive.current) {
        setPrepared(null);
        setMessage(
          'Result unconfirmed. Keep the encrypted original and check its exact receipt before editing.',
        );
      }
    } finally {
      flight.current = false;
      if (alive.current) setWorking(false);
    }
  }
  function lockedForSend() {
    return (
      !recovery.ready ||
      recovery.busy ||
      working ||
      legacy !== 'empty' ||
      !!pending ||
      !!received ||
      needsRefresh ||
      !props.client ||
      !!props.editingDisabled ||
      !catalogue
    );
  }
  function finish() {
    if (flight.current || recovery.busy || !received) return;
    setNeedsRefresh(true);
    setConfirmed(false);
    props.onReceipt?.(received.receipt);
  }
  function revise() {
    if (flight.current || recovery.busy || !prepared || pending) return;
    setPrepared(null);
    setConfirmed(false);
    setMessage('Revise the unsent facts and review again.');
  }
  const rows = (kind: string, parent: string | null) => {
    const selectedRows = (catalogue?.locations ?? []).filter(
      (row) => row.kind === kind && (kind === 'county' || row.parentId === parent),
    );
    const counts = new Map<string, number>();
    for (const row of selectedRows) counts.set(row.label, (counts.get(row.label) ?? 0) + 1);
    return selectedRows.map((row) => ({
      ...row,
      displayLabel:
        (counts.get(row.label) ?? 0) > 1 ? `${row.label} (${row.id.slice(-8)})` : row.label,
    }));
  };
  return (
    <section className="draft-panel" aria-label="Reference draft editor">
      <h2>Property, location and amenities</h2>
      {unsent && (
        <p role="status">These edits have not been sent. Leaving this page may discard them.</p>
      )}
      {props.editingDisabled && (
        <p role="status">
          Fresh editing is unavailable for this saved snapshot. Retained original recovery remains
          available.
        </p>
      )}
      <p>
        Save property and reference facts together. Submission and publication require separate
        checks.
      </p>
      {!catalogue && (
        <p role="status">
          Current catalogue unavailable. Only retained historical recovery is available.
        </p>
      )}
      {recovery.error && <p role="status">{recovery.error}</p>}
      {targetConflict && pending && (
        <p role="alert">
          A retained draft belongs to another listing.{' '}
          <a href={`/drafts/${pending.listingId}/${pending.command.revision}`}>
            Open its original draft
          </a>{' '}
          before editing here.
        </p>
      )}
      <RecoveryFileControls
        kind="reference-draft"
        label="Draft"
        recovery={recovery}
        busy={working || !!prepared || !!received || (legacy !== 'empty' && !pending)}
      />
      <ReferencePropertyFields form={form} setForm={setForm} disabled={locked} />
      <p>
        Current draft location:{' '}
        {[props.content.location.county, props.content.location.town, props.content.location.area]
          .filter(Boolean)
          .join(' / ') || 'Unknown'}
        . Saving applies your explicit selection, including unknown values.
      </p>
      <fieldset disabled={locked}>
        <legend>Selected reference facts</legend>
        <label className="draft-field">
          County
          <select
            value={selected.location.countyId ?? ''}
            onChange={(e) => choose('countyId', e.target.value)}
            style={{ minHeight: 48 }}
          >
            <option value="">Unknown county</option>
            {rows('county', null).map((row) => (
              <option key={row.id} value={row.id}>
                {row.displayLabel}
              </option>
            ))}
          </select>
        </label>
        <label className="draft-field">
          Town or locality
          <select
            disabled={locked || !selected.location.countyId}
            value={selected.location.localityId ?? ''}
            onChange={(e) => choose('localityId', e.target.value)}
            style={{ minHeight: 48 }}
          >
            <option value="">Unknown locality</option>
            {rows('locality', selected.location.countyId).map((row) => (
              <option key={row.id} value={row.id}>
                {row.displayLabel}
              </option>
            ))}
          </select>
        </label>
        <label className="draft-field">
          Neighbourhood
          <select
            disabled={locked || !selected.location.localityId}
            value={selected.location.neighbourhoodId ?? ''}
            onChange={(e) => choose('neighbourhoodId', e.target.value)}
            style={{ minHeight: 48 }}
          >
            <option value="">Unknown neighbourhood</option>
            {rows('neighbourhood', selected.location.localityId).map((row) => (
              <option key={row.id} value={row.id}>
                {row.displayLabel}
              </option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend>Amenities</legend>
          {(catalogue?.amenities ?? []).map((row) => {
            const checked = selected.amenityIds.includes(row.id),
              applicable = row.propertyTypes.some((type) => type === form.propertyType);
            return (
              <label key={row.id}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={locked || (!checked && !applicable)}
                  onChange={(e) =>
                    setSelected((old) => ({
                      ...old,
                      amenityIds: e.target.checked
                        ? [...old.amenityIds, row.id]
                        : old.amenityIds.filter((id) => id !== row.id),
                    }))
                  }
                />
                {row.label}
                {!applicable ? ' — unavailable for this property type' : ''}
              </label>
            );
          })}
        </fieldset>
        <label>
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          Apply this selection, including unknown values, and review all property facts.
        </label>
      </fieldset>
      {selectionError && (
        <p role="alert">
          Correct invalid property facts, exact costs or reference choices before reviewing. Clear
          incompatible amenities explicitly.
        </p>
      )}
      <p role="status" aria-live="polite">
        {message}
      </p>
      {original && (
        <ReferenceDraftOriginal command={original.command} catalogue={original.catalogue} />
      )}
      <div className="draft-actions">
        <button
          type="button"
          className="draft-primary"
          disabled={locked || !confirmed || selectionError}
          onClick={() => void run('prepare')}
        >
          Review reference draft
        </button>
        {status === 'reviewing' && !lockedForSend() && (
          <>
            <button type="button" className="draft-primary" onClick={() => void run('submit')}>
              Send reviewed draft
            </button>
            <button type="button" className="draft-secondary" onClick={revise}>
              Revise unsent facts
            </button>
          </>
        )}
        {status === 'uncertain' && !targetConflict && legacy === 'empty' && recovery.ready && (
          <>
            <button type="button" className="draft-secondary" onClick={() => void run('recover')}>
              Recover original
            </button>
            <button type="button" className="draft-secondary" onClick={() => void run('replay')}>
              Replay identical original
            </button>
          </>
        )}
        {status === 'received' && (
          <button type="button" className="draft-secondary" onClick={finish}>
            Use saved result
          </button>
        )}
        {(!recovery.ready || legacy === 'blocked') && props.client && (
          <button type="button" className="draft-secondary" onClick={() => recovery.retry()}>
            Retry loading original
          </button>
        )}
        {legacy === 'original' && (
          <button
            type="button"
            disabled={working || recovery.busy || !recovery.ready || targetConflict}
            onClick={() => void migrate()}
          >
            Encrypt historical draft original
          </button>
        )}
        {(working || recovery.busy) && (
          <button type="button" onClick={() => recovery.cancel()}>
            Stop recovery wait
          </button>
        )}
      </div>
    </section>
  );
}
