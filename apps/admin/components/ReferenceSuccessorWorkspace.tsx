'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import PrivateWorkspaceBoundary, { usePrivateWorkspaceClear } from './PrivateWorkspaceBoundary.tsx';
import {
  PROPERTY_TYPES,
  RENTAL_PERIODS,
  normalizeStaffDraftContentV2,
  validateListingReferenceCatalogue,
  selectListingReferenceAttributes,
  type ListingReferenceCatalogue,
  type ListingReferenceSelection,
} from '@realtor/domain';
import { draftToForm, formToDraft, type DraftForm } from '../lib/editor-model.ts';
import ReferenceSuccessorOriginal from './ReferenceSuccessorOriginal.tsx';
import RecoveryFileControls from './RecoveryFileControls.tsx';
import { useSealedRecovery } from '../lib/use-sealed-recovery.ts';
import { createPrivateRecoveryClient } from '../lib/private-recovery-client.ts';
import { executeVerifiedReferenceSuccessor } from '../lib/reference-successor-sealed-execute.ts';
import {
  buildReferenceSuccessorRecoveryOriginal,
  referenceSuccessorRecoveryOriginal,
  type ReferenceSuccessorRecoveryOriginal,
} from '../lib/reference-successor-sealed-original.ts';
import { migrateLegacyReferenceSuccessorOriginal } from '../lib/reference-successor-sealed-migration.ts';
import {
  buildReferenceSuccessorCommand,
  referenceSuccessorSession,
} from '../lib/reference-successor-workspace.ts';
import type { ReferenceSuccessorScope } from '../lib/reference-successor-workspace.ts';
import type { StaffListingSummary } from '@realtor/domain';
import { createReferenceSuccessorClient } from '../lib/reference-successor-client.ts';
import type { SyntheticReferenceSuccessorReceipt } from '@realtor/domain';
export interface ReferenceSuccessorWorkspaceProps {
  scope: ReferenceSuccessorScope;
  listing: StaffListingSummary;
  catalogue: ListingReferenceCatalogue | null;
}
const emptyForm = () =>
  draftToForm(
    normalizeStaffDraftContentV2({
      pricing: { declaration: 'not_declared', charges: [] },
      location: { county: null, town: null, area: null },
    }),
  );
export default function ReferenceSuccessorWorkspace(props: ReferenceSuccessorWorkspaceProps) {
  return (
    <PrivateWorkspaceBoundary
      key={[
        props.scope.instanceId,
        props.scope.tenantId,
        props.scope.actorId,
        props.scope.listingId,
      ].join(':')}
      access={{
        profile: 'staff',
        instanceId: props.scope.instanceId,
        tenantId: props.scope.tenantId,
        actorId: props.scope.actorId,
      }}
    >
      <ReferenceSuccessorContent {...props} />
    </PrivateWorkspaceBoundary>
  );
}
function ReferenceSuccessorContent(props: ReferenceSuccessorWorkspaceProps) {
  const clearPrivate = usePrivateWorkspaceClear();
  const scope = {
    instanceId: props.scope.instanceId,
    tenantId: props.scope.tenantId,
    actorId: props.scope.actorId,
  };
  const recovery = useSealedRecovery(scope, 'reference-successor');
  const catalogue = useMemo(
    () => (props.catalogue ? validateListingReferenceCatalogue(props.catalogue) : null),
    [props.catalogue],
  );
  const [form, setForm] = useState<DraftForm>(emptyForm),
    [selected, setSelected] = useState<ListingReferenceSelection>(() => ({
      catalogueVersion: catalogue?.version ?? '',
      location: { countyId: null, localityId: null, neighbourhoodId: null },
      amenityIds: [],
    }));
  const [confirmed, setConfirmed] = useState(false),
    [prepared, setPrepared] = useState<ReferenceSuccessorRecoveryOriginal | null>(null),
    [received, setReceived] = useState<SyntheticReferenceSuccessorReceipt | null>(null),
    [working, setWorking] = useState(false),
    [legacyState, setLegacyState] = useState<'checking' | 'empty' | 'present' | 'blocked'>(
      'checking',
    ),
    [message, setMessage] = useState(
      'Checking encrypted and legacy originals before enabling a revision.',
    );
  const alive = useRef(true),
    flight = useRef(false),
    safeToLeave = useRef(false),
    navigating = useRef(false),
    client = useRef<ReturnType<typeof createReferenceSuccessorClient> | null>(null);
  useEffect(() => {
    alive.current = true;
    client.current = createReferenceSuccessorClient(props.scope, undefined, clearPrivate);
    return () => {
      alive.current = false;
      client.current = null;
    };
  }, [
    props.scope.instanceId,
    props.scope.tenantId,
    props.scope.actorId,
    props.scope.listingId,
    clearPrivate,
  ]);
  useEffect(() => {
    let current = true;
    setLegacyState('checking');
    if (recovery.ready)
      void recovery
        .read(async (signal) => {
          if (signal.aborted) throw Error();
          return referenceSuccessorSession(window.sessionStorage, props.scope).load() !== null;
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
    props.scope.instanceId,
    props.scope.tenantId,
    props.scope.actorId,
    props.scope.listingId,
  ]);
  const pending = recovery.pending ? referenceSuccessorRecoveryOriginal(recovery.pending) : null;
  const conflict = pending !== null && pending.listingId !== props.scope.listingId;
  const original = conflict ? null : (pending ?? prepared);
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
  const latest = props.listing.latest,
    eligible = latest !== null && (latest.state === 'approved' || latest.state === 'rejected');
  const locked =
    !alive.current ||
    !recovery.ready ||
    recovery.busy ||
    working ||
    legacyState !== 'empty' ||
    pending !== null ||
    prepared !== null ||
    received !== null ||
    !eligible ||
    catalogue === null;
  const canRecover = recovery.ready && !recovery.busy && !working && !conflict && pending !== null;
  safeToLeave.current =
    navigating.current ||
    (!working &&
      !recovery.busy &&
      recovery.ready &&
      legacyState === 'empty' &&
      !pending &&
      !prepared);
  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => {
      if (!safeToLeave.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    const click = (e: MouseEvent) => {
      const anchor = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (
        anchor instanceof HTMLAnchorElement &&
        anchor.hasAttribute('download') &&
        anchor.href.startsWith('blob:')
      )
        return;
      if (!safeToLeave.current && e.target instanceof Element && e.target.closest('a[href]'))
        e.preventDefault();
    };
    window.addEventListener('beforeunload', unload);
    document.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('beforeunload', unload);
      document.removeEventListener('click', click, true);
    };
  }, []);
  let invalid = false;
  try {
    if (catalogue) {
      const content = formToDraft(form);
      selectListingReferenceAttributes(selected, catalogue, content.propertyType);
    }
  } catch {
    invalid = true;
  }
  const update = (field: keyof DraftForm, value: string) => {
    if (!locked) setForm((old) => ({ ...old, [field]: value }));
  };
  const choose = (kind: 'countyId' | 'localityId' | 'neighbourhoodId', value: string) => {
    if (locked) return;
    setSelected((old) => ({
      ...old,
      location:
        kind === 'countyId'
          ? { countyId: value || null, localityId: null, neighbourhoodId: null }
          : kind === 'localityId'
            ? { ...old.location, localityId: value || null, neighbourhoodId: null }
            : { ...old.location, neighbourhoodId: value || null },
    }));
  };
  const rows = (kind: string, parent: string | null = null) => {
    const items = (catalogue?.locations ?? []).filter(
      (r) => r.kind === kind && (kind === 'county' || r.parentId === parent),
    );
    return items.map((row) => ({
      ...row,
      label:
        items.filter((r) => r.label === row.label).length > 1
          ? `${row.label} (${row.id.slice(-8)})`
          : row.label,
    }));
  };
  async function migrate() {
    if (
      !alive.current ||
      flight.current ||
      working ||
      recovery.busy ||
      !recovery.ready ||
      legacyState !== 'present'
    )
      return;
    flight.current = true;
    setWorking(true);
    try {
      await recovery.read((signal) =>
        migrateLegacyReferenceSuccessorOriginal({
          policy: 'owned-synthetic-reference-successor-migration-v1',
          storage: window.sessionStorage,
          scope,
          listingId: props.scope.listingId,
          codec: createPrivateRecoveryClient(scope, 'reference-successor'),
          signal,
        }),
      );
      if (alive.current) {
        setPrepared(null);
        setReceived(null);
        setMessage(
          'The complete historical original was encrypted and verified. Inspect it before recovery.',
        );
        recovery.retry();
      }
    } catch {
      if (alive.current)
        setMessage(
          'Migration was not confirmed. Both available originals were preserved; restore access and retry.',
        );
    } finally {
      flight.current = false;
      if (alive.current) setWorking(false);
    }
  }
  async function run(mode: 'submit' | 'send' | 'recover' | 'replay') {
    if (!alive.current || flight.current || !client.current) return;
    if (mode === 'submit') {
      if (locked || !confirmed || invalid || !catalogue || !latest || !eligible) return;
      try {
        if (referenceSuccessorSession(window.sessionStorage, props.scope).load() !== null)
          throw Error();
        const c = buildReferenceSuccessorCommand(
          {
            operationId: crypto.randomUUID(),
            listingId: props.scope.listingId,
            expectedListingVersion: props.listing.version,
            predecessor: {
              revision: latest.revision,
              version: latest.version,
              state: latest.state as 'approved' | 'rejected',
            },
            content: formToDraft(form),
            selection: selected,
          },
          catalogue,
        );
        setPrepared(buildReferenceSuccessorRecoveryOriginal(c, catalogue));
        setMessage('Review the complete original and historical references before sending.');
      } catch {
        setMessage('Review current facts and retained originals before preparing a revision.');
      }
      return;
    }
    if (
      !original ||
      conflict ||
      !recovery.ready ||
      recovery.busy ||
      working ||
      received ||
      (mode === 'recover' ? !canRecover : legacyState !== 'empty') ||
      (mode === 'send' && (!prepared || pending)) ||
      (mode === 'replay' && !pending)
    )
      return;
    const expected = original;
    flight.current = true;
    setWorking(true);
    try {
      const result = await recovery.execute(expected, async (value, signal) => {
        const verified = referenceSuccessorRecoveryOriginal(value);
        if (
          !alive.current ||
          verified.listingId !== props.scope.listingId ||
          JSON.stringify(verified) !== JSON.stringify(expected)
        )
          throw Error();
        if (
          mode !== 'recover' &&
          referenceSuccessorSession(window.sessionStorage, props.scope).load() !== null
        )
          throw Error();
        const current = client.current;
        if (!current) throw Error();
        return executeVerifiedReferenceSuccessor({
          storage: window.sessionStorage,
          scope,
          original: verified,
          codec: createPrivateRecoveryClient(scope, 'reference-successor'),
          signal,
          task: (retained, checked) =>
            mode === 'recover'
              ? current.recover(retained.command, retained.catalogue, scope.actorId, checked)
              : current.create(retained.command, retained.catalogue, scope.actorId, checked),
        });
      });
      if (alive.current) {
        setReceived(result as SyntheticReferenceSuccessorReceipt);
        setPrepared(null);
        setMessage(
          'The exact composite revision is confirmed. Open its current draft for a fresh read.',
        );
      }
    } catch {
      if (alive.current) {
        setPrepared(null);
        setMessage(
          'Result unconfirmed. Keep the encrypted original; check its exact receipt before another revision.',
        );
      }
    } finally {
      flight.current = false;
      if (alive.current) setWorking(false);
    }
  }
  async function navigateOriginal(reload = false) {
    if (!alive.current || flight.current || working || recovery.busy || !pending || !recovery.ready)
      return;
    const expected = pending;
    flight.current = true;
    setWorking(true);
    try {
      const verified = referenceSuccessorRecoveryOriginal(await recovery.inspectRetained());
      if (!alive.current || JSON.stringify(verified) !== JSON.stringify(expected)) throw Error();
      navigating.current = true;
      safeToLeave.current = true;
      if (reload) window.location.reload();
      else window.location.assign(`/listings/${verified.listingId}/successor`);
    } catch {
      if (alive.current)
        setMessage(
          'Retained workspace could not be verified. Both originals remain; retry recovery explicitly.',
        );
    } finally {
      flight.current = false;
      if (alive.current) setWorking(false);
    }
  }
  function finish() {
    if (!alive.current || flight.current || working || recovery.busy) return;
    if (received) {
      if (pending || legacyState !== 'empty') return;
      const target = received.successor.decision.result;
      if (!target) return;
      navigating.current = true;
      safeToLeave.current = true;
      window.location.assign(`/drafts/${props.scope.listingId}/${target.revision}/references`);
    } else if (prepared && !pending) {
      setPrepared(null);
      setConfirmed(false);
    }
  }
  return (
    <section className="draft-panel" aria-label="Reference successor workspace">
      <nav aria-label="Successor navigation">
        <a href="/listings">Listing queue</a>
      </nav>
      <h1>Start a successor with references</h1>
      <p>
        Private synthetic preview. The complete original is encrypted and verified before sending.
        Photos, availability and publication are separate steps.
      </p>
      {catalogue && (
        <fieldset disabled={locked}>
          <legend>Successor listing facts</legend>
          {(
            [
              'title',
              'description',
              'privateAddress',
              'bedrooms',
              'privateBathrooms',
              'sharedBathrooms',
            ] as const
          ).map((field) => (
            <label className="draft-field" key={field}>
              {
                {
                  title: 'Title',
                  description: 'Description',
                  privateAddress: 'Private address (staff only)',
                  bedrooms: 'Bedrooms',
                  privateBathrooms: 'Private bathrooms',
                  sharedBathrooms: 'Shared bathrooms',
                }[field]
              }
              <input
                value={form[field]}
                onChange={(e) => update(field, e.target.value)}
                maxLength={
                  field === 'description' ? 10000 : field === 'privateAddress' ? 1000 : 320
                }
              />
            </label>
          ))}
          <label className="draft-field">
            Property type
            <select
              value={form.propertyType}
              onChange={(e) => update('propertyType', e.target.value)}
            >
              <option value="">Unknown type</option>
              {PROPERTY_TYPES.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="draft-field">
            Purpose
            <select value={form.purpose} onChange={(e) => update('purpose', e.target.value)}>
              <option value="">Unknown purpose</option>
              <option value="rent">Rent</option>
              <option value="sale">Sale</option>
            </select>
          </label>
          <label className="draft-field">
            Base price (KES; blank is unknown)
            <input
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => update('amount', e.target.value)}
            />
          </label>
          <label className="draft-field">
            Rental period
            <select value={form.rentPeriod} onChange={(e) => update('rentPeriod', e.target.value)}>
              <option value="">Unknown / not applicable</option>
              {RENTAL_PERIODS.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="draft-field">
            Cost declaration
            <select
              value={form.declaration}
              onChange={(e) =>
                setForm((old) => ({
                  ...old,
                  declaration: e.target.value as DraftForm['declaration'],
                }))
              }
            >
              {['not_declared', 'incomplete', 'complete'].map((v) => (
                <option key={v} value={v}>
                  {v.replaceAll('_', ' ')}
                </option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend>Additional fees and refundable deposits</legend>
            {form.charges.map((charge, index) => (
              <div key={charge.id}>
                <label>
                  Charge name
                  <input
                    value={charge.name}
                    maxLength={160}
                    onChange={(e) =>
                      setForm((old) => ({
                        ...old,
                        charges: old.charges.map((c, i) =>
                          i === index ? { ...c, name: e.target.value } : c,
                        ),
                      }))
                    }
                  />
                </label>
                <label>
                  Amount status
                  <select
                    value={charge.amountStatus}
                    onChange={(e) =>
                      setForm((old) => ({
                        ...old,
                        charges: old.charges.map((c, i) =>
                          i === index
                            ? { ...c, amountStatus: e.target.value as 'known' | 'quote_required' }
                            : c,
                        ),
                      }))
                    }
                  >
                    <option value="known">Known</option>
                    <option value="quote_required">Quote required</option>
                  </select>
                </label>
                <label>
                  KES amount
                  <input
                    value={charge.amount}
                    inputMode="decimal"
                    disabled={charge.amountStatus === 'quote_required'}
                    onChange={(e) =>
                      setForm((old) => ({
                        ...old,
                        charges: old.charges.map((c, i) =>
                          i === index ? { ...c, amount: e.target.value } : c,
                        ),
                      }))
                    }
                  />
                </label>
                <label>
                  Timing
                  <select
                    value={charge.timing}
                    onChange={(e) =>
                      setForm((old) => ({
                        ...old,
                        charges: old.charges.map((c, i) =>
                          i === index
                            ? { ...c, timing: e.target.value as 'one_off' | 'per_rental_period' }
                            : c,
                        ),
                      }))
                    }
                  >
                    <option value="one_off">One off</option>
                    <option value="per_rental_period">Per rental period</option>
                  </select>
                </label>
                <label>
                  Classification
                  <select
                    value={charge.classification}
                    onChange={(e) =>
                      setForm((old) => ({
                        ...old,
                        charges: old.charges.map((c, i) =>
                          i === index
                            ? {
                                ...c,
                                classification: e.target.value as 'fee' | 'refundable_deposit',
                              }
                            : c,
                        ),
                      }))
                    }
                  >
                    <option value="fee">Fee</option>
                    <option value="refundable_deposit">Refundable deposit</option>
                  </select>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={charge.mandatory}
                    onChange={(e) =>
                      setForm((old) => ({
                        ...old,
                        charges: old.charges.map((c, i) =>
                          i === index ? { ...c, mandatory: e.target.checked } : c,
                        ),
                      }))
                    }
                  />
                  Mandatory
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setForm((old) => ({
                      ...old,
                      charges: old.charges.filter((_, i) => i !== index),
                    }))
                  }
                >
                  Remove charge
                </button>
              </div>
            ))}
            <button
              type="button"
              disabled={form.charges.length >= 32}
              onClick={() =>
                setForm((old) => ({
                  ...old,
                  charges: [
                    ...old.charges,
                    {
                      id: crypto.randomUUID(),
                      name: '',
                      amountStatus: 'quote_required',
                      amount: '',
                      timing: 'one_off',
                      classification: 'fee',
                      mandatory: false,
                    },
                  ],
                }))
              }
            >
              Add charge
            </button>
          </fieldset>
          {(['countyId', 'localityId', 'neighbourhoodId'] as const).map((kind, i) => (
            <label className="draft-field" key={kind}>
              {['County', 'Town / locality', 'Neighbourhood'][i]}
              <select
                value={selected.location[kind] ?? ''}
                onChange={(e) => choose(kind, e.target.value)}
              >
                <option value="">Unknown</option>
                {rows(
                  ['county', 'locality', 'neighbourhood'][i]!,
                  i === 0
                    ? null
                    : i === 1
                      ? selected.location.countyId
                      : selected.location.localityId,
                ).map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.label}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <fieldset>
            <legend>Explicit amenities</legend>
            {catalogue.amenities.map((row) => (
              <label key={row.id}>
                <input
                  type="checkbox"
                  checked={selected.amenityIds.includes(row.id)}
                  disabled={
                    !selected.amenityIds.includes(row.id) &&
                    !row.propertyTypes.some((type) => type === form.propertyType)
                  }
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
              </label>
            ))}
          </fieldset>
          <label>
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            Review these explicit successor facts, including unknown values.
          </label>
        </fieldset>
      )}
      {!catalogue && (
        <p role="status">
          Current references are unavailable. A retained historical original can still be checked;
          new revisions stay locked.
        </p>
      )}
      {invalid && (
        <p role="alert">
          Review the exact price, fees, property type and compatible reference choices.
        </p>
      )}
      <p role="status" aria-live="polite">
        {message}
      </p>
      <p role="status">{recovery.error}</p>
      {original && (
        <ReferenceSuccessorOriginal command={original.command} catalogue={original.catalogue} />
      )}
      {legacyState === 'present' && (
        <section aria-label="Legacy reference original">
          <p>
            An older reference original is retained. Encrypt and verify it before resuming; no
            business request is sent by migration.
          </p>
          <button
            disabled={!recovery.ready || working || recovery.busy}
            onClick={() => void migrate()}
          >
            Encrypt retained legacy original
          </button>
        </section>
      )}
      {legacyState === 'blocked' && (
        <p role="alert">
          The older original could not be verified. Keep its bytes and retry; new revisions are
          blocked.
        </p>
      )}
      {conflict && (
        <section aria-label="Another reference original is retained">
          <p>
            A retained original belongs to listing {pending!.listingId}. Export it or return to its
            verified workspace.
          </p>
          <button
            disabled={!recovery.ready || working || recovery.busy}
            onClick={() => void navigateOriginal()}
          >
            Open retained original workspace
          </button>
        </section>
      )}
      <RecoveryFileControls
        kind="reference-successor"
        label="Reference successor"
        recovery={recovery}
        busy={working || prepared !== null || (!pending && legacyState !== 'empty')}
      />
      {(working || recovery.busy) && (
        <button onClick={() => recovery.cancel()}>Stop reference recovery</button>
      )}
      <div className="draft-actions">
        <button
          type="button"
          disabled={locked || !confirmed || invalid}
          onClick={() => void run('submit')}
        >
          Review successor
        </button>
        {status === 'reviewing' && (
          <>
            <button type="button" onClick={() => void run('send')}>
              Send reviewed successor
            </button>
            <button type="button" onClick={finish}>
              Revise unsent facts
            </button>
          </>
        )}
        {pending && !conflict && !received && (
          <>
            <button type="button" onClick={() => void navigateOriginal(true)}>
              Reload retained workspace
            </button>
            <button type="button" disabled={!canRecover} onClick={() => void run('recover')}>
              Recover original
            </button>
            <button
              type="button"
              disabled={!canRecover || legacyState !== 'empty'}
              onClick={() => void run('replay')}
            >
              Replay identical original
            </button>
          </>
        )}
        {received && (
          <button
            type="button"
            disabled={working || recovery.busy || pending !== null || legacyState !== 'empty'}
            onClick={finish}
          >
            Finish and open current draft
          </button>
        )}
        {!recovery.ready && (
          <button disabled={working || recovery.busy} onClick={() => recovery.retry()}>
            Retry loading original
          </button>
        )}
      </div>
    </section>
  );
}
