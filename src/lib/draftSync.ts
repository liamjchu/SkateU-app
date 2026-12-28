import { isAddSpotFormValid } from './addSpotForm';
import { draftsPendingSync } from './spotDraft';
import {
  beginDraftSubmission,
  finishDraftSubmission,
  isSpotSubmissionCancelledError,
} from './spotSubmission';
import { CONNECTION_REQUIRED_SAVE } from './readCache';
import { toMutationError } from './userFacingError';
import type { SpotDraft } from '../types/spotDraft';
import type { NewSpotInput, Spot } from '../types/spot';

type DraftSyncDeps = {
  getDrafts: () => SpotDraft[];
  setDraftStatus: (
    id: string,
    status: SpotDraft['status'],
    lastError?: string | null,
    options?: { pendingSync?: boolean }
  ) => void;
  deleteDraft: (id: string) => Promise<void>;
  addSpot: (
    input: NewSpotInput,
    accessToken: string,
    options?: { signal?: AbortSignal }
  ) => Promise<Spot>;
  resolvePlace?: (
    latitude: number,
    longitude: number
  ) => Promise<{
    city?: string | null;
    state?: string | null;
    country?: string | null;
    isoCountryCode?: string | null;
  } | null>;
};

let syncInFlight = false;
const attemptedDraftIds = new Set<string>();

export function resetDraftSyncAttemptsForTests(): void {
  attemptedDraftIds.clear();
  syncInFlight = false;
}

export function selectDraftsForAutoSync(
  drafts: SpotDraft[],
  userId: string
): SpotDraft[] {
  return draftsPendingSync(drafts, userId).filter(
    (draft) => !attemptedDraftIds.has(draft.id)
  );
}

/**
 * Publish drafts that failed due to connection loss. Call when the app
 * foregrounds or after a successful authenticated network request.
 * Attempts each pending draft at most once per session until success/clear.
 */
export async function syncPendingDrafts(options: {
  userId: string;
  accessToken: string;
  deps: DraftSyncDeps;
}): Promise<{ attempted: number; published: number }> {
  if (syncInFlight) {
    return { attempted: 0, published: 0 };
  }

  const pending = selectDraftsForAutoSync(options.deps.getDrafts(), options.userId);
  if (pending.length === 0) {
    return { attempted: 0, published: 0 };
  }

  syncInFlight = true;
  let published = 0;
  let attempted = 0;

  try {
    for (const draft of pending) {
      if (
        !isAddSpotFormValid(draft.images.length, draft.name, draft.description)
      ) {
        continue;
      }

      attempted += 1;
      attemptedDraftIds.add(draft.id);
      options.deps.setDraftStatus(draft.id, 'submitting', null, {
        pendingSync: false,
      });

      const signal = beginDraftSubmission(draft.id);
      try {
        const place = options.deps.resolvePlace
          ? await options.deps.resolvePlace(draft.latitude, draft.longitude)
          : null;
        await options.deps.addSpot(
          {
            schoolId: draft.schoolId,
            name: draft.name.trim(),
            description: draft.description.trim(),
            latitude: draft.latitude,
            longitude: draft.longitude,
            images: draft.images,
            ...(place?.city ? { city: place.city } : {}),
            ...(place?.state ? { state: place.state } : {}),
            ...(place?.country ? { country: place.country } : {}),
            ...(place?.isoCountryCode
              ? { isoCountryCode: place.isoCountryCode }
              : {}),
          },
          options.accessToken,
          { signal }
        );
        finishDraftSubmission(draft.id, signal);
        await options.deps.deleteDraft(draft.id);
        published += 1;
      } catch (error) {
        finishDraftSubmission(draft.id, signal);
        if (isSpotSubmissionCancelledError(error)) {
          options.deps.setDraftStatus(draft.id, 'draft', null, {
            pendingSync: true,
          });
          attemptedDraftIds.delete(draft.id);
          continue;
        }
        const message = toMutationError(
          error,
          'We couldn’t submit this spot. Please try again.'
        );
        const stillOffline =
          message === CONNECTION_REQUIRED_SAVE ||
          message.toLowerCase().includes('connection');
        options.deps.setDraftStatus(draft.id, 'draft', message, {
          pendingSync: stillOffline,
        });
        if (stillOffline) {
          // Allow another attempt after the next online signal.
          attemptedDraftIds.delete(draft.id);
        }
      }
    }
  } finally {
    syncInFlight = false;
  }

  return { attempted, published };
}
