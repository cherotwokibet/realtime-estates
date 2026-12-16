import { assertFloorPlanClear } from './floor-plan-original-key.ts';
import { referenceModerationSession } from './reference-moderation-workspace.ts';
import { referenceDraftSession, type ReferenceDraftScope } from './reference-draft-workspace.ts';
import type { SyntheticReferenceAction } from '@realtor/domain';
import { assertListingVideoClear } from './listing-video-session.ts';
export type ReferenceTransitionPurpose = 'review' | 'author';
import { assertEncryptedReferenceClear } from './reference-sealed-barrier.ts';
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
export function assertReferenceAuthorDraftDependenciesClear(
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
  assertEncryptedReferenceClear(store, draft.scope, ['reference-draft']);
  if (draft.load() !== null)
    throw Error('Finish the retained draft original before a submission or withdrawal.');
}

/** Initial transition preparation also requires the transition actor slot to be empty. */
export function assertReferenceAuthorDraftClear(
  store: Parameters<typeof referenceDraftSession>[0],
  scope: ReferenceDraftScope,
): void {
  assertReferenceAuthorDraftDependenciesClear(store, scope);
  assertEncryptedReferenceClear(store, scope, ['reference-transition']);
}

/** Reciprocally keep draft writes locked while a transition original is retained. Recovery stays separate. */
export function assertReferenceDraftDependenciesClear(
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
  assertEncryptedReferenceClear(store, scope, ['reference-transition']);
  if (referenceModerationSession(store, { ...scope, revision }, 'author').load() !== null)
    throw Error('Finish the retained submission or withdrawal before editing.');
}

/** A new draft also requires every encrypted slot in this actor scope to be empty. */
export function assertReferenceDraftAuthorClear(
  store: Parameters<typeof referenceDraftSession>[0],
  scope: ReferenceDraftScope,
  revision: number,
): void {
  assertReferenceDraftDependenciesClear(store, scope, revision);
  const draft = referenceDraftSession(store, scope);
  assertEncryptedReferenceClear(store, draft.scope);
}
