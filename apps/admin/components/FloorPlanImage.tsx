'use client';
import { useEffect, useState } from 'react';
import type { FloorPlanState } from '@realtor/domain';
import type { VideoScope } from '../lib/listing-video-session.ts';
import {
  loadFloorPlanImage,
  loadReviewFloorPlanImage,
  FloorPlanImageAccessDenied,
} from '../lib/floor-plan-image.ts';
import { usePrivateWorkspaceClear } from './PrivateWorkspaceBoundary.tsx';
export default function FloorPlanImage({
  scope,
  state,
  audience = 'author',
}: {
  scope: VideoScope;
  state: FloorPlanState;
  audience?: 'author' | 'reviewer';
}) {
  const clearPrivateWorkspace = usePrivateWorkspaceClear();
  const [url, setUrl] = useState<string | null>(null),
    [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let live = true,
      owned: string | null = null;
    setUrl(null);
    setFailed(false);
    if (state.floorPlan)
      void (audience === 'reviewer' ? loadReviewFloorPlanImage : loadFloorPlanImage)(
        scope,
        state,
        controller.signal,
      ).then(
        (blob) => {
          if (!live || controller.signal.aborted) return;
          owned = URL.createObjectURL(blob);
          setUrl(owned);
        },
        (error) => {
          if (live) {
            if (error instanceof FloorPlanImageAccessDenied) clearPrivateWorkspace();
            else setFailed(true);
          }
        },
      );
    return () => {
      live = false;
      controller.abort();
      if (owned) URL.revokeObjectURL(owned);
    };
  }, [scope, state, audience, clearPrivateWorkspace]);
  if (!state.floorPlan) return null;
  return (
    <figure aria-label="Saved private floor plan" style={{ margin: '1rem 0' }}>
      {url ? (
        <img
          src={url}
          alt="Saved floor plan"
          width={state.floorPlan.width}
          height={state.floorPlan.height}
          style={{ maxWidth: '100%', height: 'auto' }}
          onError={() => {
            URL.revokeObjectURL(url);
            setUrl(null);
            setFailed(true);
          }}
        />
      ) : (
        <p role="status">
          {failed
            ? 'Private image unavailable. Reload fresh access to try again.'
            : 'Loading the saved private floor plan…'}
        </p>
      )}
      <figcaption>
        Saved floor plan · {state.floorPlan.width} × {state.floorPlan.height} pixels
      </figcaption>
    </figure>
  );
}
