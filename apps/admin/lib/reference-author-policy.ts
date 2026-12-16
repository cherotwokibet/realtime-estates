import { assertFloorPlanClear } from './floor-plan-original-key.ts';
import { referenceModerationSession } from './reference-moderation-workspace.ts';
import { referenceDraftSession, type ReferenceDraftScope } from './reference-draft-workspace.ts';
import type { SyntheticReferenceAction } from '@realtor/domain';
import { assertListingVideoClear } from './listing-video-session.ts';
export type ReferenceTransitionPurpose = 'review' | 'author';
/** Ciphertext hides the listing. Any retained slot in this actor's scope blocks a competing write.
 * Presence grants no recovery permission; even malformed bytes remain blocked and untouched. */
function assertEncryptedReferenceClear(
  store: { getItem(key: string): string | null },
  scope: ReferenceDraftScope,
) {
  for (const kind of ['reference-draft', 'reference-transition']) {
    const key = [
      'realtor.sealed-recovery.v1',
      kind,
      scope.instanceId,
      scope.tenantId,
      scope.actorId,
    ].join(':');
    if (store.getItem(key) !== null)
      throw Error('Finish the retained reference original before another change.');
  }
}
/** Presentation eligibility only. The API/SQL still decide current permissions and completeness. */
export function referenceTransitionActions(
  purpose: ReferenceTransitionPurpose,
  state: string | undefined,
): readonly SyntheticReferenceAction[] {
  return Object.freeze(
    purpose === 'author'
      ? state === 'draft'
        ? ['submit']
        : state === 'pending'
          ? ['withdraw']
          : []
      : purpose === 'review' && state === 'pending'
        ? ['approve', 'reject']
        : [],
  );
}
/** A different saved draft original must be settled in its own recovery workspace first. */
export function assertReferenceAuthorDraftClear(
  store: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  },
  scope: ReferenceDraftScope,
): void {
  assertListingVideoClear(store, scope.instanceId, scope.listingId);
  assertFloorPlanClear(store, scope.instanceId, scope.listingId);
  const draft = referenceDraftSession(store, scope);
  assertEncryptedReferenceClear(store, draft.scope);
  if (draft.load() !== null)
    throw Error('Finish the retained draft original before a submission or withdrawal.');
}

/** Reciprocally keep draft writes locked while a transition original is retained. Recovery stays separate. */
export function assertReferenceDraftAuthorClear(
  store: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  },
  scope: ReferenceDraftScope,
  revision: number,
): void {
  assertListingVideoClear(store, scope.instanceId, scope.listingId);
  assertFloorPlanClear(store, scope.instanceId, scope.listingId);
  const draft = referenceDraftSession(store, scope);
  assertEncryptedReferenceClear(store, draft.scope);
  if (referenceModerationSession(store, { ...scope, revision }, 'author').load() !== null)
    throw Error('Finish the retained submission or withdrawal before editing.');
}
