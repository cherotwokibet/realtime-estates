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
  type SyntheticReferenceCreationReceipt,
} from '@realtor/domain';
import { draftToForm, formToDraft, type DraftForm } from '../lib/editor-model.ts';
import ReferenceCreationOriginal from './ReferenceCreationOriginal.tsx';
import type { CreationIdentity } from '../lib/reference-creation-entry.ts';
import { buildReferenceCreationCommand } from '../lib/reference-creation-workspace.ts';
import { createReferenceCreationClient } from '../lib/reference-creation-client.ts';
import {
  buildReferenceCreationRecoveryOriginal,
  referenceCreationRecoveryOriginal,
  type ReferenceCreationRecoveryOriginal,
} from '../lib/reference-creation-sealed-original.ts';
import {
  inspectLegacyReferenceCreation,
  migrateLegacyReferenceCreationOriginal,
  releaseLegacyReferenceCreationTarget,
} from '../lib/reference-creation-sealed-migration.ts';
import { executeVerifiedReferenceCreation } from '../lib/reference-creation-sealed-execute.ts';
import { createPrivateRecoveryClient } from '../lib/private-recovery-client.ts';
import { useSealedRecovery } from '../lib/use-sealed-recovery.ts';
import RecoveryFileControls from './RecoveryFileControls.tsx';
export interface ReferenceCreationWorkspaceProps {
  identity: CreationIdentity;
  catalogue: ListingReferenceCatalogue | null;
}
const emptyForm = () =>
  draftToForm(
    normalizeStaffDraftContentV2({
      pricing: { declaration: 'not_declared', charges: [] },
      location: { county: null, town: null, area: null },
    }),
  );
export default function ReferenceCreationWorkspace(props: ReferenceCreationWorkspaceProps) {
  return (
    <PrivateWorkspaceBoundary
      key={[props.identity.instanceId, props.identity.tenantId, props.identity.actorId].join(':')}
      access={{ profile: 'staff', ...props.identity }}
    >
      <ReferenceCreationContent {...props} />
    </PrivateWorkspaceBoundary>
  );
}
function ReferenceCreationContent(props: ReferenceCreationWorkspaceProps) {
  const clearPrivate = usePrivateWorkspaceClear(),
    scope = props.identity,
    recovery = useSealedRecovery(scope, 'reference-creation');
  const catalogue = useMemo(
    () => (props.catalogue ? validateListingReferenceCatalogue(props.catalogue) : null),
    [props.catalogue],
  );
  const [form, setForm] = useState<DraftForm>(emptyForm),
    [slug, setSlug] = useState(''),
    [confirmed, setConfirmed] = useState(false);
  const [selected, setSelected] = useState<ListingReferenceSelection>(() => ({
    catalogueVersion: catalogue?.version ?? '',
    location: { countyId: null, localityId: null, neighbourhoodId: null },
    amenityIds: [],
  }));
  const [legacyState, setLegacyState] = useState<
      'checking' | 'empty' | 'target' | 'original' | 'blocked'
    >('checking'),
    [legacyTarget, setLegacyTarget] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<ReferenceCreationRecoveryOriginal | null>(null),
    [received, setReceived] = useState<{
      original: ReferenceCreationRecoveryOriginal;
      receipt: SyntheticReferenceCreationReceipt;
    } | null>(null),
    [working, setWorking] = useState(false),
    [message, setMessage] = useState(
      'Checking encrypted and legacy originals before enabling a creation.',
    );
  const alive = useRef(true),
    flight = useRef(false),
    safeToLeave = useRef(false),
    navigating = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    let current = true;
    setLegacyState('checking');
    if (recovery.ready)
      void recovery
        .read(async (signal) => {
          if (signal.aborted) throw Error();
          return inspectLegacyReferenceCreation(window.sessionStorage, scope);
        })
        .then((old) => {
          if (current) {
            setLegacyState(old.status);
            setLegacyTarget(old.status === 'empty' ? null : old.listingId);
          }
        })
        .catch(() => {
          if (current) setLegacyState('blocked');
        });
    return () => {
      current = false;
    };
  }, [recovery.ready, scope.instanceId, scope.tenantId, scope.actorId]);
  const pending = recovery.pending ? referenceCreationRecoveryOriginal(recovery.pending) : null,
    original = pending ?? prepared;
  const targetConflict = !!original && legacyTarget !== null && legacyTarget !== original.listingId;
  const legacyAllowsWrite =
    (legacyState === 'empty' || legacyState === 'target') && !targetConflict;
  const locked =
    !alive.current ||
    !recovery.ready ||
    recovery.busy ||
    working ||
    !legacyAllowsWrite ||
    pending !== null ||
    prepared !== null ||
    received !== null ||
    catalogue === null;
  const canRecover = recovery.ready && !recovery.busy && !working && pending !== null;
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
  safeToLeave.current =
    navigating.current ||
    (!working &&
      !recovery.busy &&
      recovery.ready &&
      (legacyState === 'empty' || legacyState === 'target') &&
      !pending &&
      !prepared);
  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => {
        if (!safeToLeave.current) {
          e.preventDefault();
          e.returnValue = '';
        }
      },
      click = (e: MouseEvent) => {
        const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
        if (
          a instanceof HTMLAnchorElement &&
          a.hasAttribute('download') &&
          a.href.startsWith('blob:')
        )
          return;
        if (!safeToLeave.current && a) e.preventDefault();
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
    if (catalogue)
      selectListingReferenceAttributes(selected, catalogue, formToDraft(form).propertyType);
  } catch {
    invalid = true;
  }
  const update = (field: keyof DraftForm, value: string) => {
    if (!locked) setForm((old) => ({ ...old, [field]: value }));
  };
  const choose = (kind: 'countyId' | 'localityId' | 'neighbourhoodId', value: string) => {
    if (!locked)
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
  const rows = (kind: string, parent: string | null) => {
    const items = (catalogue?.locations ?? []).filter(
      (r) => r.kind === kind && (kind === 'county' || r.parentId === parent),
    );
    return items.map((r) => ({
      ...r,
      label:
        items.filter((x) => x.label === r.label).length > 1
          ? `${r.label} (${r.id.slice(-8)})`
          : r.label,
    }));
  };
  function checkWritable(expected: ReferenceCreationRecoveryOriginal) {
    const old = inspectLegacyReferenceCreation(window.sessionStorage, scope);
    if (old.status !== 'empty' && (old.status !== 'target' || old.listingId !== expected.listingId))
      throw Error('Keep competing creation metadata.');
  }
  async function migrate() {
    if (
      !alive.current ||
      flight.current ||
      working ||
      recovery.busy ||
      !recovery.ready ||
      legacyState !== 'original'
    )
      return;
    flight.current = true;
    setWorking(true);
    try {
      await recovery.read((signal) => {
        const old = inspectLegacyReferenceCreation(window.sessionStorage, scope);
        if (old.status !== 'original') throw Error();
        const client = createReferenceCreationClient(
          { ...scope, listingId: old.listingId },
          undefined,
          clearPrivate,
        );
        return migrateLegacyReferenceCreationOriginal({
          policy: 'owned-synthetic-reference-creation-migration-v1',
          scope,
          storage: window.sessionStorage,
          codec: createPrivateRecoveryClient(scope, 'reference-creation'),
          signal,
          readCatalogue: (version, checked) => client.catalogue(version, checked),
        });
      });
      if (alive.current) {
        setPrepared(null);
        setReceived(null);
        setMessage(
          'The complete historical creation was encrypted and verified. Inspect it before recovery.',
        );
        recovery.retry();
      }
    } catch {
      if (alive.current)
        setMessage(
          'Migration was not confirmed. Available originals remain preserved; restore access and retry.',
        );
    } finally {
      flight.current = false;
      if (alive.current) setWorking(false);
    }
  }
  async function run(mode: 'submit' | 'send' | 'recover' | 'replay') {
    if (!alive.current || flight.current) return;
    if (mode === 'submit') {
      if (locked || !confirmed || invalid || !slug || !catalogue) return;
      try {
        const old = inspectLegacyReferenceCreation(window.sessionStorage, scope);
        if (old.status !== 'empty' && old.status !== 'target') throw Error();
        const command = buildReferenceCreationCommand(
          {
            listingId: old.status === 'target' ? old.listingId : crypto.randomUUID(),
            operationId: crypto.randomUUID(),
            slug,
            content: formToDraft(form),
            selection: selected,
          },
          catalogue,
        );
        setPrepared(buildReferenceCreationRecoveryOriginal(command, catalogue));
        setMessage('Review the complete creation and its historical references before sending.');
      } catch {
        setMessage('Review current facts and retained originals before preparing a creation.');
      }
      return;
    }
    if (
      !original ||
      !recovery.ready ||
      recovery.busy ||
      working ||
      received ||
      (mode === 'recover' ? !canRecover : !legacyAllowsWrite) ||
      (mode === 'send' && (!prepared || pending)) ||
      (mode === 'replay' && !pending)
    )
      return;
    const expected = original;
    flight.current = true;
    setWorking(true);
    try {
      const result = await recovery.execute(expected, async (value, signal) => {
        const verified = referenceCreationRecoveryOriginal(value);
        if (!alive.current || JSON.stringify(verified) !== JSON.stringify(expected)) throw Error();
        if (mode !== 'recover') checkWritable(verified);
        return executeVerifiedReferenceCreation({
          storage: window.sessionStorage,
          scope,
          original: verified,
          codec: createPrivateRecoveryClient(scope, 'reference-creation'),
          signal,
          task: async (retained, checked) => {
            if (!alive.current || checked.aborted) throw Error();
            if (mode !== 'recover') checkWritable(retained);
            const client = createReferenceCreationClient(
              { ...scope, listingId: retained.listingId },
              undefined,
              clearPrivate,
            );
            const receipt = await (mode === 'recover'
              ? client.recover(retained.command, retained.catalogue, scope.actorId, checked)
              : client.create(retained.command, retained.catalogue, scope.actorId, checked));
            if (!alive.current || checked.aborted) throw Error();
            // Retire confirmed target-only metadata before the hook releases ciphertext.
            // A reload must never lose the receipt while retaining an already-created target.
            releaseLegacyReferenceCreationTarget(window.sessionStorage, scope, retained, receipt);
            return receipt;
          },
        });
      });
      if (alive.current) {
        setReceived({ original: expected, receipt: result as SyntheticReferenceCreationReceipt });
        setPrepared(null);
        setMessage(
          'The exact composite creation is confirmed. Open its current draft for a fresh read.',
        );
      }
    } catch {
      if (alive.current) {
        setPrepared(null);
        setMessage(
          'Result unconfirmed. Keep the encrypted creation and check its exact receipt before another allocation.',
        );
      }
    } finally {
      flight.current = false;
      if (alive.current) setWorking(false);
    }
  }
  async function reloadOriginal() {
    if (!alive.current || flight.current || working || recovery.busy || !pending || !recovery.ready)
      return;
    const expected = pending;
    flight.current = true;
    setWorking(true);
    try {
      const verified = referenceCreationRecoveryOriginal(await recovery.inspectRetained());
      if (!alive.current || JSON.stringify(verified) !== JSON.stringify(expected)) throw Error();
      navigating.current = true;
      safeToLeave.current = true;
      window.location.reload();
    } catch {
      if (alive.current)
        setMessage('The retained workspace could not be verified. Keep its bytes and retry.');
    } finally {
      flight.current = false;
      if (alive.current) setWorking(false);
    }
  }
  function finish() {
    if (!alive.current || flight.current || working || recovery.busy) return;
    if (received) {
      if (pending) return;
      try {
        releaseLegacyReferenceCreationTarget(
          window.sessionStorage,
          scope,
          received.original,
          received.receipt,
        );
        const target = received.receipt.creation.result;
        if (!target) throw Error();
        navigating.current = true;
        safeToLeave.current = true;
        window.location.assign(
          `/drafts/${received.original.listingId}/${target.revision}/references`,
        );
      } catch {
        setLegacyState('blocked');
        setMessage(
          'The confirmed creation is preserved. Competing legacy metadata prevents handoff; keep it and retry loading.',
        );
      }
    } else if (prepared && !pending) {
      setPrepared(null);
      setConfirmed(false);
    }
  }
  return (
    <section className="draft-panel" aria-label="Reference creation workspace">
      <nav aria-label="Creation navigation">
        <a href="/listings">Listing queue</a>
      </nav>
      <h1>Create a listing with references</h1>
      <p>
        Private synthetic preview. The complete original is encrypted and verified before sending.
        Photos, availability and publication are separate steps.
      </p>
      {catalogue && (
        <fieldset disabled={locked}>
          <legend>Initial listing facts</legend>
          <label className="draft-field">
            Listing slug
            <input
              value={slug}
              maxLength={160}
              autoComplete="off"
              onChange={(e) => setSlug(e.target.value)}
            />
          </label>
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
          <fieldset className="reference-costs">
            <legend>Additional fees and refundable deposits</legend>
            {form.charges.map((charge, index) => (
              <div className="reference-charge" key={charge.id}>
                <label className="draft-field">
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
                <label className="draft-field">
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
                <label className="draft-field">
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
                <label className="draft-field">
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
                <label className="draft-field">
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
                <label className="draft-checkbox">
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
            Create with these explicit facts, including unknown values.
          </label>
        </fieldset>
      )}
      {!catalogue && (
        <p role="status">
          Current references are unavailable. A retained historical creation can still be checked;
          new allocations stay locked.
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
        <ReferenceCreationOriginal command={original.command} catalogue={original.catalogue} />
      )}
      {legacyState === 'original' && (
        <section aria-label="Legacy reference creation">
          <p>
            An older creation is retained. Encrypt and verify it before resuming; migration sends no
            business request.
          </p>
          <button
            disabled={!recovery.ready || working || recovery.busy}
            onClick={() => void migrate()}
          >
            Encrypt retained legacy original
          </button>
        </section>
      )}
      {(legacyState === 'blocked' || targetConflict) && (
        <p role="alert">
          Older or competing creation metadata could not be verified. Keep its bytes and retry; new
          allocations are blocked.
        </p>
      )}
      <RecoveryFileControls
        kind="reference-creation"
        label="Reference creation"
        recovery={recovery}
        busy={
          working ||
          prepared !== null ||
          (!pending && legacyState !== 'empty' && legacyState !== 'target')
        }
      />
      {(working || recovery.busy) && (
        <button onClick={() => recovery.cancel()}>Stop reference recovery</button>
      )}
      <div className="draft-actions">
        <button
          type="button"
          disabled={locked || !confirmed || invalid || !slug}
          onClick={() => void run('submit')}
        >
          Review creation
        </button>
        {status === 'reviewing' && (
          <>
            <button onClick={() => void run('send')}>Send reviewed creation</button>
            <button onClick={finish}>Revise unsent facts</button>
          </>
        )}
        {pending && !received && (
          <>
            <button onClick={() => void reloadOriginal()}>Reload retained workspace</button>
            <button disabled={!canRecover} onClick={() => void run('recover')}>
              Recover original
            </button>
            <button disabled={!canRecover || !legacyAllowsWrite} onClick={() => void run('replay')}>
              Replay identical original
            </button>
          </>
        )}
        {received && (
          <button
            disabled={
              working ||
              recovery.busy ||
              pending !== null ||
              legacyState === 'original' ||
              legacyState === 'blocked' ||
              targetConflict
            }
            onClick={finish}
          >
            Finish and open current draft
          </button>
        )}
        {(!recovery.ready || legacyState === 'blocked') && (
          <button disabled={working || recovery.busy} onClick={() => recovery.retry()}>
            Retry loading original
          </button>
        )}
      </div>
    </section>
  );
}
