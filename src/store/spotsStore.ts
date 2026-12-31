import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { captureAnalyticsEvent } from '../lib/analytics';
import { getApiUrl } from '../lib/api';
import { getClientStorage } from '../lib/clientStorage';
import { isFreshTimestamp, USER_SPOTS_FRESH_MS } from '../lib/freshness';
import { HOME_SPOTS_PAGE_SIZE } from '../lib/homeFeed';
import {
  boundsQueryString,
  type MapViewportBounds,
} from '../lib/mapSpotsBounds';
import {
  boundsContainPoint,
  LAST_MAP_VIEWPORT_CACHE_KEY,
  parseCachedMapSpotsBySchool,
  pickCachedMapSpots,
  seedSpotsForSchool,
  upsertCachedMapSpotsBySchool,
  type CachedMapSpotsBySchool,
} from '../lib/mapSpotsCache';
import {
  capNewest,
  parseSchoolFilter,
  parseSpot,
  parseSpots,
  readPersistedRecord,
  SPOTS_CACHE_KEY,
  spotHasFullDetails,
} from '../lib/readCache';
import { prepareSpotUploadImages } from '../lib/prepareUploadImage';
import { buildImageOrder } from '../lib/spotMedia';
import { isRecentFeedEligibleSpot } from '../lib/spotKind';
import {
  isSpotSubmissionCancelledError,
  SPOT_SUBMISSION_TIMEOUT_MS,
  SpotSubmissionCancelledError,
} from '../lib/spotSubmission';
import { sanitizeErrorMessage } from '../lib/userFacingError';
import type { SchoolTypeFilter } from '../types/school';
import type {
  NewSpotInput,
  Spot,
  SpotImageAsset,
  UpdateSpotInput,
} from '../types/spot';
import type {
  SpotRemovalReason,
  SpotRemovalRequest,
} from '../types/spotRemovalRequest';


type SpotsState = {
  spots: Spot[];
  loading: boolean;
  error: string | null;
  schoolId: string | null;
  spotsFetchedAt: string | null;
  /** Last map viewport used for pin fetches. Null when every pin is loaded. */
  mapBounds: MapViewportBounds | null;
  /** Persisted last few campus/viewport pin sets for offline map viewing. */
  cachedMapSpotsBySchool: CachedMapSpotsBySchool;
  /** True when current `spots` were restored from cache (not a live fetch). */
  spotsFromCache: boolean;
  /**
   * Spot opened from another screen. Kept on the map pin list until the
   * destination viewport includes it, so a previous-area fetch cannot hide it.
   */
  focusedMapSpot: Spot | null;
  hasHydrated: boolean;
  sessionUserId: string | null;
  // The signed-in user's own spots (across all schools), for the profile page.
  mySpots: Spot[];
  mySpotsOwnerId: string | null;
  myLoading: boolean;
  myError: string | null;
  // Spots the signed-in user has liked, for the profile page.
  likedSpots: Spot[];
  likedLoading: boolean;
  likedError: string | null;
  recentSpots: Spot[];
  recentFilter: SchoolTypeFilter | null;
  reportedSpotIds: string[];
  reviewingSpotIds: string[];
  setHasHydrated: (hasHydrated: boolean) => void;
  setSessionUserId: (userId: string | null) => void;
  setRecentFeed: (filter: SchoolTypeFilter, spots: Spot[]) => void;
  /**
   * Restore map pins from the school/viewport cache (and optionally seed from
   * my/liked/recent spots). Returns true when pins were applied.
   */
  restoreCachedMapSpots: (options?: {
    schoolId?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  }) => boolean;
  /** Keep a navigated-to spot on the map even if the current pins are another area. */
  ensureMapSpot: (spot: Spot) => void;
  clearFocusedMapSpot: () => void;
  fetchSpots: (
    accessToken?: string,
    options?: {
      cacheSchoolId?: string | null;
      bounds?: MapViewportBounds;
      /** Unpadded camera viewport stored as `mapBounds`. */
      displayBounds?: MapViewportBounds;
    }
  ) => Promise<void>;
  fetchSpotDetails: (id: string, accessToken?: string) => Promise<Spot | null>;
  addSpot: (
    input: NewSpotInput,
    accessToken: string,
    options?: { signal?: AbortSignal }
  ) => Promise<Spot>;
  fetchMySpots: (
    accessToken: string,
    options?: { force?: boolean }
  ) => Promise<void>;
  fetchLikedSpots: (
    accessToken: string,
    options?: { force?: boolean }
  ) => Promise<void>;
  toggleSpotLike: (
    id: string,
    likedByUser: boolean,
    accessToken: string
  ) => Promise<{ likedByUser: boolean; likeCount: number }>;
  updateSpot: (
    id: string,
    input: UpdateSpotInput,
    accessToken: string
  ) => Promise<Spot>;
  contributeSkateparkPhotos: (
    id: string,
    images: SpotImageAsset[],
    accessToken: string
  ) => Promise<Spot>;
  deleteSpot: (id: string, accessToken: string) => Promise<void>;
  fetchMySpotRemovalRequest: (
    spotId: string,
    accessToken: string
  ) => Promise<boolean>;
  submitSpotRemovalRequest: (
    spotId: string,
    reason: SpotRemovalReason,
    details: string,
    accessToken: string
  ) => Promise<void>;
  replaceCreatorUsername: (previousUsername: string, username: string) => void;
  replaceCreatorAvatar: (userId: string, avatarUrl: string | null) => void;
  setSpotCommentCount: (spotId: string, commentCount: number) => void;
  hideCreatorSpots: (userId: string) => void;
  clearMySpots: () => void;
  clearLikedSpots: () => void;
  clearReportedSpotIds: () => void;
  reset: () => void;
};

function withReportedSpot(ids: string[], spotId: string): string[] {
  return ids.includes(spotId) ? ids : [...ids, spotId];
}

// Reads stay short, while mutations get enough time for moderation and image upload.
const REQUEST_TIMEOUT_MS = 10_000;
const MUTATION_TIMEOUT_MS = SPOT_SUBMISSION_TIMEOUT_MS;
const SAVE_TIMEOUT_ERROR = 'Saving this spot timed out. Please try again.';

export const ALL_SPOTS_SCOPE = 'all';
const LOAD_FAILED_ERROR = 'Couldn’t load spots right now.';
const LOAD_TIMEOUT_ERROR = 'Loading spots timed out. Please try again.';
const MY_SPOTS_LOAD_FAILED_ERROR = 'Couldn’t load your spots right now.';
const LIKED_SPOTS_LOAD_FAILED_ERROR = 'Couldn’t load liked spots right now.';

function mergeSpotRecords(base: Spot, overlay: Spot): Spot {
  if (spotHasFullDetails(base) && !spotHasFullDetails(overlay)) {
    return {
      ...base,
      ...overlay,
      description: base.description,
      imageUris: base.imageUris.length > 0 ? base.imageUris : overlay.imageUris,
      createdAt: base.createdAt,
      updatedAt: base.updatedAt,
      creatorUsername: base.creatorUsername,
      creatorAvatarUrl: base.creatorAvatarUrl,
      ...(base.creatorUserId !== undefined
        ? { creatorUserId: base.creatorUserId }
        : {}),
      ...(base.likeCount !== undefined ? { likeCount: base.likeCount } : {}),
      ...(base.commentCount !== undefined
        ? { commentCount: base.commentCount }
        : {}),
      ...(typeof base.likedByUser === 'boolean'
        ? { likedByUser: base.likedByUser }
        : {}),
      ...(base.creatorRank ? { creatorRank: base.creatorRank } : {}),
    };
  }

  return { ...base, ...overlay };
}

function upsertSpot(spots: Spot[], spot: Spot): Spot[] {
  const index = spots.findIndex((item) => item.id === spot.id);
  if (index === -1) {
    return [...spots, spot];
  }

  const next = spots.slice();
  next[index] = mergeSpotRecords(spots[index], spot);
  return next;
}

function withFocusedMapSpot(spots: Spot[], focused: Spot | null): Spot[] {
  return focused ? upsertSpot(spots, focused) : spots;
}

let spotsRequestVersion = 0;
let mySpotsRequestVersion = 0;
let likedSpotsRequestVersion = 0;
let mySpotsFetchedAtMs = 0;
let likedSpotsFetchedAtMs = 0;
let mySpotsInFlight: Promise<void> | null = null;
let likedSpotsInFlight: Promise<void> | null = null;
let spotLikeMutationVersion = 0;
let likeIntentEpoch = 0;

type SpotLikeResult = { likedByUser: boolean; likeCount: number };

type SpotLikeWaiter = {
  generation: number;
  resolve: (value: SpotLikeResult) => void;
  reject: (error: Error) => void;
};

type SpotLikeIntent = {
  generation: number;
  desiredLiked: boolean;
  confirmedLiked: boolean;
  confirmedCount: number;
  confirmedSpot: Spot | null;
  accessToken: string;
  inFlight: boolean;
  waiters: SpotLikeWaiter[];
};

type SpotCollections = {
  spots: Spot[];
  mySpots: Spot[];
  likedSpots: Spot[];
  recentSpots: Spot[];
};

const spotLikeIntents = new Map<string, SpotLikeIntent>();

// React Native serializes an object of this shape as a multipart file part.
type RNFile = { uri: string; name: string; type: string };

// The DOM `FormData` type only accepts `Blob | string`, but React Native
// expects the `{ uri, name, type }` file shape. Cast through `unknown` (never
// `any`) so the multipart part is appended without loosening the file type.
function appendFilePart(form: FormData, field: string, file: RNFile): void {
  form.append(field, file as unknown as Blob);
}

// Time out hung fetches, and also abort when the caller provides a signal.
function abortError(): Error {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

async function fetchWithTimeout(
  input: string,
  init: RequestInit,
  timeoutMs: number = REQUEST_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const externalSignal = init.signal;

  const onExternalAbort = () => {
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timeout);
      throw abortError();
    }
    externalSignal.addEventListener('abort', onExternalAbort);
  }

  try {
    const response = await fetch(input, { ...init, signal: controller.signal });

    // Keep the timeout active until the complete response body has arrived.
    // Without this, fetch() can resolve on headers while response.json() later
    // hangs forever on a partial server response.
    const responseWithClone = response as unknown as {
      clone?: () => Response;
    };
    if (typeof responseWithClone.clone === 'function') {
      await responseWithClone.clone().arrayBuffer();
    }

    return response;
  } finally {
    clearTimeout(timeout);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function fetchMutationWithTimeout(
  input: string,
  init: RequestInit
): Promise<Response> {
  try {
    return await fetchWithTimeout(input, init, MUTATION_TIMEOUT_MS);
  } catch (error) {
    if (isSpotSubmissionCancelledError(error)) {
      throw error;
    }
    if (error instanceof Error && error.name === 'AbortError') {
      if (init.signal?.aborted) {
        throw new SpotSubmissionCancelledError();
      }
      throw new Error(SAVE_TIMEOUT_ERROR);
    }
    throw error;
  }
}

// Prefer the server-provided `{ error }` message, falling back to the status.
async function readErrorMessage(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as {
      error?: string;
      reason?: string;
    };
    if (typeof data.error === 'string' && data.error.length > 0) {
      return sanitizeErrorMessage(data.error, LOAD_FAILED_ERROR);
    }
    if (typeof data.reason === 'string' && data.reason.length > 0) {
      return sanitizeErrorMessage(data.reason, LOAD_FAILED_ERROR);
    }
  } catch {
    // Body was not JSON; fall through to the status-based message.
  }

  // 5xx responses come from the transport layer (dev server rebuilding, a
  // paused backend, a flaky tunnel), not our API — which always returns a JSON
  // `{ error }`. Show a friendlier, retryable message instead of a raw status.
  if (response.status >= 500) {
    return 'The server is temporarily unavailable. Please try again.';
  }

  if (response.status === 401) {
    return 'Log in again to keep going.';
  }

  return `Request failed with status ${response.status}.`;
}

// GET reads are safe to retry. A short, bounded backoff lets transient blips
// (a 5xx from the dev server/tunnel or a dropped connection) self-heal before
// they ever reach the UI. Delays collapse to 0 under Jest so tests stay fast.
const MAX_GET_ATTEMPTS = 3;

function retryDelayMs(attempt: number): number {
  if (process.env.JEST_WORKER_ID !== undefined) {
    return 0;
  }
  return 300 * attempt; // 300ms, then 600ms
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchGetWithRetry(
  input: string,
  init: RequestInit,
  maxAttempts: number = MAX_GET_ATTEMPTS,
  timeoutMs: number = REQUEST_TIMEOUT_MS
): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetchWithTimeout(input, init, timeoutMs);

      // Retry only transient (5xx) responses; 4xx are the caller's problem.
      if (response.status >= 500 && attempt < maxAttempts) {
        await wait(retryDelayMs(attempt));
        continue;
      }

      return response;
    } catch (error) {
      // A timeout already waited the full window, so don't retry it. Genuine
      // network errors are worth another try.
      const isTimeout = error instanceof Error && error.name === 'AbortError';
      if (isTimeout || attempt >= maxAttempts) {
        throw error;
      }

      await wait(retryDelayMs(attempt));
    }
  }
}

function toFetchErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'AbortError') {
      return LOAD_TIMEOUT_ERROR;
    }
    if (error.message.length > 0) {
      return error.message;
    }
  }

  return LOAD_FAILED_ERROR;
}

function findSpotById(state: SpotCollections, id: string): Spot | undefined {
  return (
    state.spots.find((spot) => spot.id === id) ??
    state.mySpots.find((spot) => spot.id === id) ??
    state.likedSpots.find((spot) => spot.id === id) ??
    state.recentSpots.find((spot) => spot.id === id)
  );
}

function applySpotLikeState(
  id: string,
  nextLiked: boolean,
  nextCount: number,
  fallbackSpot?: Spot | null
): void {
  spotLikeMutationVersion += 1;
  useSpotsStore.setState((state) => {
    const updateSpot = (spot: Spot): Spot =>
      spot.id === id
        ? { ...spot, likeCount: nextCount, likedByUser: nextLiked }
        : spot;
    const updatedSpots = state.spots.map(updateSpot);
    const updatedMySpots = state.mySpots.map(updateSpot);
    const updatedLikedSpots = state.likedSpots.map(updateSpot);
    const updatedRecentSpots = state.recentSpots.map(updateSpot);

    if (!nextLiked) {
      return {
        spots: updatedSpots,
        mySpots: updatedMySpots,
        likedSpots: updatedLikedSpots.filter((spot) => spot.id !== id),
        recentSpots: updatedRecentSpots,
      };
    }

    const likedSpot =
      updatedSpots.find((spot) => spot.id === id) ??
      updatedMySpots.find((spot) => spot.id === id) ??
      updatedRecentSpots.find((spot) => spot.id === id) ??
      updatedLikedSpots.find((spot) => spot.id === id) ??
      (fallbackSpot
        ? { ...fallbackSpot, likeCount: nextCount, likedByUser: true }
        : undefined);

    return {
      spots: updatedSpots,
      mySpots: updatedMySpots,
      recentSpots: updatedRecentSpots,
      likedSpots: likedSpot
        ? [likedSpot, ...updatedLikedSpots.filter((spot) => spot.id !== id)]
        : updatedLikedSpots,
    };
  });
}

function currentLikeResult(id: string, fallback: SpotLikeResult): SpotLikeResult {
  const found = findSpotById(useSpotsStore.getState(), id);
  if (!found) {
    return fallback;
  }

  return {
    likedByUser: found.likedByUser === true,
    likeCount: found.likeCount ?? fallback.likeCount,
  };
}

function resolveWaitersUpTo(
  intent: SpotLikeIntent,
  generation: number,
  value: SpotLikeResult
): void {
  const remaining: SpotLikeWaiter[] = [];
  for (const waiter of intent.waiters) {
    if (waiter.generation <= generation) {
      waiter.resolve(value);
    } else {
      remaining.push(waiter);
    }
  }
  intent.waiters = remaining;
}

function settleAllWaiters(
  intent: SpotLikeIntent,
  outcome:
    | { ok: true; value: SpotLikeResult }
    | { ok: false; error: Error; failedGeneration: number; value: SpotLikeResult }
): void {
  const waiters = intent.waiters.splice(0);
  for (const waiter of waiters) {
    if (!outcome.ok && waiter.generation === outcome.failedGeneration) {
      waiter.reject(outcome.error);
    } else {
      waiter.resolve(outcome.value);
    }
  }
}

function clearSpotLikeIntents(): void {
  likeIntentEpoch += 1;
  for (const intent of spotLikeIntents.values()) {
    const value = {
      likedByUser: intent.confirmedLiked,
      likeCount: intent.confirmedCount,
    };
    for (const waiter of intent.waiters) {
      waiter.resolve(value);
    }
  }
  spotLikeIntents.clear();
}

function toLikeError(error: unknown): Error {
  return error instanceof Error
    ? error
    : new Error('Unable to update this like right now.');
}

function spotSchoolId(id: string, fallback: Spot | null): string | undefined {
  return findSpotById(useSpotsStore.getState(), id)?.schoolId ?? fallback?.schoolId;
}

async function requestSpotLikeChange(
  id: string,
  shouldLike: boolean,
  accessToken: string
): Promise<{ likeCount?: number; likedByUser?: boolean }> {
  const response = await fetchMutationWithTimeout(
    getApiUrl(`/api/spot-likes?id=${encodeURIComponent(id)}`),
    {
      method: shouldLike ? 'POST' : 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }

  return (await response.json()) as {
    likeCount?: number;
    likedByUser?: boolean;
  };
}

async function flushSpotLikeIntent(id: string): Promise<void> {
  const intent = spotLikeIntents.get(id);
  if (!intent || intent.inFlight) {
    return;
  }

  intent.inFlight = true;
  const epoch = likeIntentEpoch;

  try {
    while (likeIntentEpoch === epoch) {
      const current = spotLikeIntents.get(id);
      if (!current) {
        return;
      }

      if (current.desiredLiked === current.confirmedLiked) {
        settleAllWaiters(current, {
          ok: true,
          value: currentLikeResult(id, {
            likedByUser: current.confirmedLiked,
            likeCount: current.confirmedCount,
          }),
        });
        spotLikeIntents.delete(id);
        return;
      }

      const snapshotDesired = current.desiredLiked;
      const snapshotGeneration = current.generation;

      try {
        const data = await requestSpotLikeChange(
          id,
          snapshotDesired,
          current.accessToken
        );

        if (likeIntentEpoch !== epoch) {
          return;
        }

        const latest = spotLikeIntents.get(id);
        if (!latest) {
          return;
        }

        const serverLiked = data.likedByUser ?? snapshotDesired;
        const serverCount =
          typeof data.likeCount === 'number' ? data.likeCount : null;

        latest.confirmedLiked = serverLiked;
        if (serverCount !== null) {
          latest.confirmedCount = serverCount;
        } else {
          const shown = findSpotById(useSpotsStore.getState(), id);
          latest.confirmedCount =
            shown?.likedByUser === serverLiked
              ? (shown.likeCount ?? latest.confirmedCount)
              : Math.max(0, latest.confirmedCount + (serverLiked ? 1 : -1));
        }

        const found = findSpotById(useSpotsStore.getState(), id);
        latest.confirmedSpot = found
          ? {
              ...found,
              likedByUser: serverLiked,
              likeCount: latest.confirmedCount,
            }
          : latest.confirmedSpot
            ? {
                ...latest.confirmedSpot,
                likedByUser: serverLiked,
                likeCount: latest.confirmedCount,
              }
            : null;

        const schoolId = spotSchoolId(id, latest.confirmedSpot);
        captureAnalyticsEvent(serverLiked ? 'spot_liked' : 'spot_unliked', {
          spot_id: id,
          ...(schoolId ? { school_id: schoolId } : {}),
        });

        if (likeIntentEpoch !== epoch) {
          return;
        }

        if (latest.generation !== snapshotGeneration) {
          resolveWaitersUpTo(
            latest,
            snapshotGeneration,
            currentLikeResult(id, {
              likedByUser: latest.desiredLiked,
              likeCount: latest.confirmedCount,
            })
          );
          continue;
        }

        const shownCount = findSpotById(useSpotsStore.getState(), id)?.likeCount;
        const nextCount = serverCount ?? shownCount ?? latest.confirmedCount;
        applySpotLikeState(id, serverLiked, nextCount, latest.confirmedSpot);
        settleAllWaiters(latest, {
          ok: true,
          value: { likedByUser: serverLiked, likeCount: nextCount },
        });
        spotLikeIntents.delete(id);
        return;
      } catch (error) {
        if (likeIntentEpoch !== epoch) {
          return;
        }

        const latest = spotLikeIntents.get(id);
        if (!latest) {
          return;
        }

        if (latest.generation !== snapshotGeneration) {
          if (latest.desiredLiked === latest.confirmedLiked) {
            settleAllWaiters(latest, {
              ok: true,
              value: currentLikeResult(id, {
                likedByUser: latest.confirmedLiked,
                likeCount: latest.confirmedCount,
              }),
            });
            spotLikeIntents.delete(id);
            return;
          }

          resolveWaitersUpTo(
            latest,
            snapshotGeneration,
            currentLikeResult(id, {
              likedByUser: latest.desiredLiked,
              likeCount: latest.confirmedCount,
            })
          );
          continue;
        }

        if (likeIntentEpoch !== epoch) {
          return;
        }

        applySpotLikeState(
          id,
          latest.confirmedLiked,
          latest.confirmedCount,
          latest.confirmedSpot
        );
        settleAllWaiters(latest, {
          ok: false,
          error: toLikeError(error),
          failedGeneration: snapshotGeneration,
          value: {
            likedByUser: latest.confirmedLiked,
            likeCount: latest.confirmedCount,
          },
        });
        spotLikeIntents.delete(id);
        return;
      }
    }
  } finally {
    const leftover = spotLikeIntents.get(id);
    if (leftover) {
      leftover.inFlight = false;
    }
  }
}

export const useSpotsStore = create<SpotsState>()(
  persist(
    (set, get) => ({
  spots: [],
  loading: false,
  error: null,
  schoolId: null,
  spotsFetchedAt: null,
  mapBounds: null,
  cachedMapSpotsBySchool: {},
  spotsFromCache: false,
  focusedMapSpot: null,
  hasHydrated: false,
  sessionUserId: null,
  mySpots: [],
  mySpotsOwnerId: null,
  myLoading: false,
  myError: null,
  likedSpots: [],
  likedLoading: false,
  likedError: null,
  recentSpots: [],
  recentFilter: null,
  reportedSpotIds: [],
  reviewingSpotIds: [],
  setHasHydrated: (hasHydrated) => set({ hasHydrated }),
  setSessionUserId: (userId) => {
    const currentUserId = get().sessionUserId;
    if (currentUserId === userId) {
      return;
    }

    if (!userId) {
      mySpotsRequestVersion += 1;
      likedSpotsRequestVersion += 1;
      spotLikeMutationVersion += 1;
      clearSpotLikeIntents();
      set((state) => ({
        sessionUserId: null,
        mySpots: [],
        mySpotsOwnerId: null,
        myLoading: false,
        myError: null,
        likedSpots: [],
        likedLoading: false,
        likedError: null,
        reportedSpotIds: [],
        reviewingSpotIds: [],
        spots: state.spots.map((spot) => ({ ...spot, likedByUser: false })),
      }));
      return;
    }

    const keepMine = get().mySpotsOwnerId === userId;
    if (!keepMine) {
      clearSpotLikeIntents();
    }
    set((state) => ({
      sessionUserId: userId,
      ...(keepMine
        ? {}
        : {
            mySpots: [],
            mySpotsOwnerId: null,
            myLoading: false,
            myError: null,
            likedSpots: [],
            likedLoading: false,
            likedError: null,
            spots: state.spots.map((spot) => ({ ...spot, likedByUser: false })),
            recentSpots: state.recentSpots.map((spot) => ({
              ...spot,
              likedByUser: false,
            })),
          }),
    }));
  },
  setRecentFeed: (filter, spots) => {
    set({
      recentSpots: spots.filter(isRecentFeedEligibleSpot),
      recentFilter: filter,
    });
  },

  restoreCachedMapSpots: (options) => {
    const state = get();
    const schoolId = options?.schoolId ?? null;
    const picked = pickCachedMapSpots(state.cachedMapSpotsBySchool, {
      schoolId,
      latitude: options?.latitude,
      longitude: options?.longitude,
    });

    let spots = picked?.entry.spots ?? [];
    let bounds = picked?.entry.bounds ?? null;
    let fetchedAt = picked?.entry.fetchedAt ?? null;

    if (spots.length === 0 && schoolId) {
      spots = seedSpotsForSchool(schoolId, [
        state.mySpots,
        state.likedSpots,
        state.recentSpots,
      ]);
      if (spots.length > 0) {
        fetchedAt = new Date().toISOString();
      }
    }

    if (spots.length === 0 && !bounds && !fetchedAt) {
      return false;
    }

    set({
      spots: withFocusedMapSpot(spots, state.focusedMapSpot),
      schoolId: schoolId ?? ALL_SPOTS_SCOPE,
      mapBounds: bounds ?? state.mapBounds,
      spotsFetchedAt: fetchedAt ?? state.spotsFetchedAt,
      spotsFromCache: true,
      loading: false,
    });
    return true;
  },

  ensureMapSpot: (spot) => {
    set((state) => ({
      focusedMapSpot:
        state.focusedMapSpot?.id === spot.id
          ? mergeSpotRecords(state.focusedMapSpot, spot)
          : spot,
      spots: upsertSpot(state.spots, spot),
    }));
  },

  clearFocusedMapSpot: () => {
    set({ focusedMapSpot: null });
  },

  fetchSpots: async (
    accessToken?: string,
    options?: {
      cacheSchoolId?: string | null;
      bounds?: MapViewportBounds;
      displayBounds?: MapViewportBounds;
    }
  ) => {
    const bounds = options?.bounds;
    // Never download the world pin list. ~29k OSM parks made first open take
    // ~30s and then hitch while every marker was injected into the WebView.
    if (!bounds) {
      return;
    }

    const requestVersion = ++spotsRequestVersion;
    const mutationVersion = spotLikeMutationVersion;
    const storedBounds = options?.displayBounds ?? bounds;
    if (get().spots.length === 0) {
      get().restoreCachedMapSpots({
        schoolId: options?.cacheSchoolId,
        latitude: (storedBounds.minLat + storedBounds.maxLat) / 2,
        longitude: (storedBounds.minLng + storedBounds.maxLng) / 2,
      });
    }
    const hasCache = get().spotsFetchedAt !== null || get().spots.length > 0;
    const cacheSchoolId =
      typeof options?.cacheSchoolId === 'string' &&
      options.cacheSchoolId.length > 0
        ? options.cacheSchoolId
        : LAST_MAP_VIEWPORT_CACHE_KEY;

    if (requestVersion === spotsRequestVersion) {
      set({ loading: !hasCache, error: null });
    }

    try {
      const response = await fetchGetWithRetry(
        getApiUrl(`/api/spots?${boundsQueryString(bounds, { mapPins: true })}`),
        {
          method: 'GET',
          headers: accessToken
            ? { Authorization: `Bearer ${accessToken}` }
            : undefined,
        }
      );

      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }

      const data = (await response.json()) as { spots?: unknown };

      if (
        requestVersion !== spotsRequestVersion ||
        mutationVersion !== spotLikeMutationVersion
      ) {
        if (requestVersion === spotsRequestVersion) {
          set({ loading: false });
        }
        return;
      }

      const nextSpots = parseSpots(data.spots).filter((spot) =>
        boundsContainPoint(bounds, spot.latitude, spot.longitude)
      );
      const fetchedAt = new Date().toISOString();
      const cacheEntry = {
        spots: nextSpots,
        fetchedAt,
        bounds: storedBounds,
      };

      // An empty result is a success, not an error (Req 9.5).
      set((state) => ({
        spots: withFocusedMapSpot(nextSpots, state.focusedMapSpot),
        schoolId: ALL_SPOTS_SCOPE,
        mapBounds: storedBounds,
        spotsFetchedAt: fetchedAt,
        spotsFromCache: false,
        loading: false,
        error: null,
        cachedMapSpotsBySchool: upsertCachedMapSpotsBySchool(
          upsertCachedMapSpotsBySchool(
            state.cachedMapSpotsBySchool,
            LAST_MAP_VIEWPORT_CACHE_KEY,
            cacheEntry
          ),
          cacheSchoolId,
          cacheEntry
        ),
      }));
    } catch (error) {
      // On failure/timeout keep the prior spots and clear loading (Req 9.4).
      if (
        requestVersion !== spotsRequestVersion ||
        mutationVersion !== spotLikeMutationVersion
      ) {
        if (requestVersion === spotsRequestVersion) {
          set({ loading: false });
        }
        return;
      }

      const state = get();
      const viewportSpotCount = state.spots.filter(
        (spot) => spot.id !== state.focusedMapSpot?.id
      ).length;
      if (viewportSpotCount === 0) {
        get().restoreCachedMapSpots({
          schoolId: options?.cacheSchoolId,
        });
      }

      set((current) => ({
        spots: withFocusedMapSpot(current.spots, current.focusedMapSpot),
        loading: false,
        error: toFetchErrorMessage(error),
      }));
    }
  },

  fetchSpotDetails: async (id: string, accessToken?: string) => {
    const existing =
      get().spots.find((spot) => spot.id === id) ??
      get().mySpots.find((spot) => spot.id === id) ??
      get().likedSpots.find((spot) => spot.id === id) ??
      get().recentSpots.find((spot) => spot.id === id) ??
      null;
    if (existing && spotHasFullDetails(existing)) {
      return existing;
    }

    try {
      const response = await fetchGetWithRetry(
        getApiUrl(`/api/spots?id=${encodeURIComponent(id)}`),
        {
          method: 'GET',
          headers: accessToken
            ? { Authorization: `Bearer ${accessToken}` }
            : undefined,
        }
      );

      if (!response.ok) {
        return existing;
      }

      const data = (await response.json()) as { spot?: unknown };
      const spot = parseSpot(data.spot);
      if (!spot) {
        return existing;
      }

      const merge = (spots: Spot[]) =>
        spots.map((item) =>
          item.id === spot.id ? mergeSpotRecords(item, spot) : item
        );

      set((state) => ({
        spots: state.spots.some((item) => item.id === spot.id)
          ? merge(state.spots)
          : state.spots,
        focusedMapSpot:
          state.focusedMapSpot?.id === spot.id
            ? mergeSpotRecords(state.focusedMapSpot, spot)
            : state.focusedMapSpot,
        mySpots: merge(state.mySpots),
        likedSpots: merge(state.likedSpots),
        recentSpots: merge(state.recentSpots),
      }));

      return spot;
    } catch {
      return existing;
    }
  },

  addSpot: async (
    input: NewSpotInput,
    accessToken: string,
    options?: { signal?: AbortSignal }
  ) => {
    const form = new FormData();
    if (input.schoolId) {
      form.append('schoolId', input.schoolId);
    }
    form.append('name', input.name);
    form.append('description', input.description);
    form.append('latitude', String(input.latitude));
    form.append('longitude', String(input.longitude));
    if (input.city) {
      form.append('city', input.city);
    }
    if (input.state) {
      form.append('state', input.state);
    }
    if (input.country) {
      form.append('country', input.country);
    }
    if (input.isoCountryCode) {
      form.append('isoCountryCode', input.isoCountryCode);
    }

    for (const image of input.images) {
      const prepared = await prepareSpotUploadImages(image.uri);
      appendFilePart(form, 'image', {
        uri: prepared.full.uri,
        name: prepared.full.fileName ?? 'spot.jpg',
        type: prepared.full.mimeType ?? 'image/jpeg',
      });
      appendFilePart(form, 'imageThumb', {
        uri: prepared.thumb.uri,
        name: prepared.thumb.fileName ?? 'spot.thumb.jpg',
        type: prepared.thumb.mimeType ?? 'image/jpeg',
      });
    }

    // Do not set Content-Type: the runtime adds the multipart boundary.
    const response = await fetchMutationWithTimeout(getApiUrl('/api/spots'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
      signal: options?.signal,
    });

    if (!response.ok) {
      throw new Error(await readErrorMessage(response));
    }

    const data = (await response.json()) as { spot?: Spot };

    if (!data.spot) {
      throw new Error('The server did not return the created spot.');
    }

    captureAnalyticsEvent('spot_created', {
      spot_id: data.spot.id,
      school_id: data.spot.schoolId ?? input.schoolId,
    });

    const created = data.spot;
    set((state) => {
      const inViewport =
        state.mapBounds === null ||
        boundsContainPoint(
          state.mapBounds,
          created.latitude,
          created.longitude
        );

      return {
        mySpots: [created, ...state.mySpots.filter((spot) => spot.id !== created.id)],
        mySpotsOwnerId: state.sessionUserId,
        spots: inViewport
          ? [created, ...state.spots.filter((spot) => spot.id !== created.id)]
          : state.spots,
        recentSpots: isRecentFeedEligibleSpot(created)
          ? [
              created,
              ...state.recentSpots.filter((spot) => spot.id !== created.id),
            ]
          : state.recentSpots,
      };
    });

    return created;
  },

  fetchMySpots: async (accessToken: string, options?: { force?: boolean }) => {
    if (!options?.force && mySpotsInFlight) {
      return mySpotsInFlight;
    }

    const hasCache =
      get().mySpotsOwnerId === get().sessionUserId && get().mySpots.length > 0;
    if (
      !options?.force &&
      hasCache &&
      isFreshTimestamp(mySpotsFetchedAtMs, USER_SPOTS_FRESH_MS)
    ) {
      return;
    }

    const request = (async () => {
    const requestVersion = ++mySpotsRequestVersion;
    const mutationVersion = spotLikeMutationVersion;
    set({ myLoading: !hasCache, myError: null });

    try {
      const response = await fetchGetWithRetry(getApiUrl('/api/spots?mine=1'), {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }

      const data = (await response.json()) as { spots?: Spot[] };
      if (
        requestVersion !== mySpotsRequestVersion ||
        mutationVersion !== spotLikeMutationVersion
      ) {
        if (requestVersion === mySpotsRequestVersion) {
          set({ myLoading: false });
        }
        return;
      }

      set({
        mySpots: data.spots ?? [],
        mySpotsOwnerId: get().sessionUserId,
        myLoading: false,
        myError: null,
      });
      mySpotsFetchedAtMs = Date.now();
    } catch (error) {
      if (
        requestVersion !== mySpotsRequestVersion ||
        mutationVersion !== spotLikeMutationVersion
      ) {
        if (requestVersion === mySpotsRequestVersion) {
          set({ myLoading: false });
        }
        return;
      }

      // Keep any previously loaded spots and surface the error.
      set({
        myLoading: false,
        myError:
          error instanceof Error && error.message.length > 0
            ? error.message
            : MY_SPOTS_LOAD_FAILED_ERROR,
      });
    }
    })();

    mySpotsInFlight = request;
    try {
      await request;
    } finally {
      if (mySpotsInFlight === request) {
        mySpotsInFlight = null;
      }
    }
  },

  fetchLikedSpots: async (accessToken: string, options?: { force?: boolean }) => {
    if (!options?.force && likedSpotsInFlight) {
      return likedSpotsInFlight;
    }

    const hasCache =
      get().mySpotsOwnerId === get().sessionUserId && get().likedSpots.length > 0;
    if (
      !options?.force &&
      hasCache &&
      isFreshTimestamp(likedSpotsFetchedAtMs, USER_SPOTS_FRESH_MS)
    ) {
      return;
    }

    const request = (async () => {
    const requestVersion = ++likedSpotsRequestVersion;
    const mutationVersion = spotLikeMutationVersion;
    set({ likedLoading: !hasCache, likedError: null });

    try {
      const response = await fetchGetWithRetry(getApiUrl('/api/spot-likes'), {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }

      const data = (await response.json()) as { spots?: Spot[] };
      if (
        requestVersion !== likedSpotsRequestVersion ||
        mutationVersion !== spotLikeMutationVersion
      ) {
        if (requestVersion === likedSpotsRequestVersion) {
          set({ likedLoading: false });
        }
        return;
      }

      set({ likedSpots: data.spots ?? [], likedLoading: false, likedError: null });
      likedSpotsFetchedAtMs = Date.now();
    } catch (error) {
      if (
        requestVersion !== likedSpotsRequestVersion ||
        mutationVersion !== spotLikeMutationVersion
      ) {
        if (requestVersion === likedSpotsRequestVersion) {
          set({ likedLoading: false });
        }
        return;
      }

      set({
        likedLoading: false,
        likedError:
          error instanceof Error && error.message.length > 0
            ? error.message
            : LIKED_SPOTS_LOAD_FAILED_ERROR,
      });
    }
    })();

    likedSpotsInFlight = request;
    try {
      await request;
    } finally {
      if (likedSpotsInFlight === request) {
        likedSpotsInFlight = null;
      }
    }
  },

  toggleSpotLike: (id, likedByUser, accessToken) => {
    const found = findSpotById(get(), id);
    const currentLiked = found ? found.likedByUser === true : likedByUser;
    const currentCount = found?.likeCount ?? 0;
    const nextLiked = !currentLiked;
    const nextCount = Math.max(0, currentCount + (nextLiked ? 1 : -1));

    let intent = spotLikeIntents.get(id);
    if (!intent) {
      intent = {
        generation: 0,
        desiredLiked: nextLiked,
        confirmedLiked: currentLiked,
        confirmedCount: currentCount,
        confirmedSpot: found ? { ...found } : null,
        accessToken,
        inFlight: false,
        waiters: [],
      };
      spotLikeIntents.set(id, intent);
    }

    intent.generation += 1;
    const generation = intent.generation;
    intent.desiredLiked = nextLiked;
    intent.accessToken = accessToken;

    applySpotLikeState(id, nextLiked, nextCount, intent.confirmedSpot);

    const pending = intent;
    return new Promise((resolve, reject) => {
      pending.waiters.push({ generation, resolve, reject });
      void flushSpotLikeIntent(id);
    });
  },

  updateSpot: async (id: string, input: UpdateSpotInput, accessToken: string) => {
    set((state) => ({
      reviewingSpotIds: state.reviewingSpotIds.includes(id)
        ? state.reviewingSpotIds
        : [...state.reviewingSpotIds, id],
    }));

    try {
    const form = new FormData();
    form.append('name', input.name);
    form.append('description', input.description);
    form.append('latitude', String(input.latitude));
    form.append('longitude', String(input.longitude));

    // Only send media when the photo list changed; otherwise the server keeps
    // the existing image_urls.
    if (input.media) {
      const { imageOrder, newAssets } = buildImageOrder(input.media);
      form.append('imageOrder', JSON.stringify(imageOrder));
      for (const image of newAssets) {
        const prepared = await prepareSpotUploadImages(image.uri);
        appendFilePart(form, 'image', {
          uri: prepared.full.uri,
          name: prepared.full.fileName ?? 'spot.jpg',
          type: prepared.full.mimeType ?? 'image/jpeg',
        });
        appendFilePart(form, 'imageThumb', {
          uri: prepared.thumb.uri,
          name: prepared.thumb.fileName ?? 'spot.thumb.jpg',
          type: prepared.thumb.mimeType ?? 'image/jpeg',
        });
      }
    }

    const response = await fetchMutationWithTimeout(
      getApiUrl(`/api/spots?id=${encodeURIComponent(id)}`),
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${accessToken}` },
        body: form,
      }
    );

    if (!response.ok) {
      throw new Error(await readErrorMessage(response));
    }

    const data = (await response.json()) as { spot?: Spot };
    if (!data.spot) {
      throw new Error('The server did not return the updated spot.');
    }

    const updated = data.spot;

    captureAnalyticsEvent('spot_updated', {
      spot_id: updated.id,
      ...(updated.schoolId ? { school_id: updated.schoolId } : {}),
    });

    // Reflect the change everywhere the spot may appear: the profile list and
    // the currently loaded school map.
    set((state) => ({
      mySpots: state.mySpots.map((spot) => (spot.id === id ? updated : spot)),
      spots: state.spots.map((spot) => (spot.id === id ? updated : spot)),
      likedSpots: state.likedSpots.map((spot) =>
        spot.id === id ? { ...updated, likedByUser: spot.likedByUser } : spot
      ),
      recentSpots: state.recentSpots.map((spot) =>
        spot.id === id ? { ...updated, likedByUser: spot.likedByUser } : spot
      ),
    }));

    return updated;
    } finally {
      set((state) => ({
        reviewingSpotIds: state.reviewingSpotIds.filter((spotId) => spotId !== id),
      }));
    }
  },

  contributeSkateparkPhotos: async (
    id: string,
    images: SpotImageAsset[],
    accessToken: string
  ) => {
    set((state) => ({
      reviewingSpotIds: state.reviewingSpotIds.includes(id)
        ? state.reviewingSpotIds
        : [...state.reviewingSpotIds, id],
    }));

    try {
      const form = new FormData();
      for (const image of images) {
        const prepared = await prepareSpotUploadImages(image.uri);
        appendFilePart(form, 'image', {
          uri: prepared.full.uri,
          name: prepared.full.fileName ?? 'spot.jpg',
          type: prepared.full.mimeType ?? 'image/jpeg',
        });
        appendFilePart(form, 'imageThumb', {
          uri: prepared.thumb.uri,
          name: prepared.thumb.fileName ?? 'spot.thumb.jpg',
          type: prepared.thumb.mimeType ?? 'image/jpeg',
        });
      }

      const response = await fetchMutationWithTimeout(
        getApiUrl(`/api/spots/contribute-photos?id=${encodeURIComponent(id)}`),
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}` },
          body: form,
        }
      );

      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }

      const data = (await response.json()) as { spot?: Spot };
      if (!data.spot) {
        throw new Error('The server did not return the updated skatepark.');
      }

      const updated = data.spot;
      captureAnalyticsEvent('skatepark_photos_contributed', {
        spot_id: updated.id,
        ...(updated.schoolId ? { school_id: updated.schoolId } : {}),
      });

      set((state) => ({
        spots: state.spots.map((spot) => (spot.id === id ? updated : spot)),
        likedSpots: state.likedSpots.map((spot) =>
          spot.id === id ? { ...updated, likedByUser: spot.likedByUser } : spot
        ),
        recentSpots: state.recentSpots.map((spot) =>
          spot.id === id ? { ...updated, likedByUser: spot.likedByUser } : spot
        ),
      }));

      return updated;
    } finally {
      set((state) => ({
        reviewingSpotIds: state.reviewingSpotIds.filter((spotId) => spotId !== id),
      }));
    }
  },

  deleteSpot: async (id: string, accessToken: string) => {
    const response = await fetchWithTimeout(
      getApiUrl(`/api/spots?id=${encodeURIComponent(id)}`),
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      },
      20_000
    );

    if (!response.ok) {
      throw new Error(await readErrorMessage(response));
    }

    const schoolId =
      get().spots.find((spot) => spot.id === id)?.schoolId ??
      get().mySpots.find((spot) => spot.id === id)?.schoolId ??
      get().likedSpots.find((spot) => spot.id === id)?.schoolId;
    captureAnalyticsEvent('spot_deleted', {
      spot_id: id,
      ...(schoolId ? { school_id: schoolId } : {}),
    });

    // Remove the spot globally so it disappears from the profile list and the
    // map immediately.
    set((state) => ({
      mySpots: state.mySpots.filter((spot) => spot.id !== id),
      spots: state.spots.filter((spot) => spot.id !== id),
      likedSpots: state.likedSpots.filter((spot) => spot.id !== id),
      recentSpots: state.recentSpots.filter((spot) => spot.id !== id),
    }));
  },

  fetchMySpotRemovalRequest: async (spotId, accessToken) => {
    const response = await fetchGetWithRetry(
      getApiUrl(
        `/api/spot-removal-requests?spotId=${encodeURIComponent(spotId)}`
      ),
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (!response.ok) {
      throw new Error(await readErrorMessage(response));
    }

    const data = (await response.json()) as { request?: SpotRemovalRequest | null };
    const submitted = Boolean(data.request);
    if (submitted) {
      set((state) => ({
        reportedSpotIds: withReportedSpot(state.reportedSpotIds, spotId),
      }));
    }
    return submitted;
  },

  submitSpotRemovalRequest: async (spotId, reason, details, accessToken) => {
    const response = await fetchMutationWithTimeout(
      getApiUrl('/api/spot-removal-requests'),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ spotId, reason, details }),
      }
    );

    if (!response.ok) {
      throw new Error(await readErrorMessage(response));
    }

    captureAnalyticsEvent('spot_removal_requested', {
      spot_id: spotId,
      reason,
    });

    set((state) => ({
      reportedSpotIds: withReportedSpot(state.reportedSpotIds, spotId),
    }));
  },

  setSpotCommentCount: (spotId, commentCount) => {
    const nextCount = Math.max(0, commentCount);
    const updateSpot = (spot: Spot): Spot =>
      spot.id === spotId ? { ...spot, commentCount: nextCount } : spot;

    set((state) => ({
      spots: state.spots.map(updateSpot),
      mySpots: state.mySpots.map(updateSpot),
      likedSpots: state.likedSpots.map(updateSpot),
      recentSpots: state.recentSpots.map(updateSpot),
    }));
  },

  // Existing spot records cache the public creator name, so update every
  // collection immediately after the profile username has changed.
    replaceCreatorUsername: (previousUsername, username) => {
    if (previousUsername === username) {
      return;
    }

    const replace = (spot: Spot): Spot =>
      spot.creatorUsername === previousUsername
        ? { ...spot, creatorUsername: username }
        : spot;

    set((state) => ({
      spots: state.spots.map(replace),
      mySpots: state.mySpots.map(replace),
      likedSpots: state.likedSpots.map(replace),
      recentSpots: state.recentSpots.map(replace),
    }));
  },

  replaceCreatorAvatar: (userId, avatarUrl) => {
    const replace = (spot: Spot): Spot =>
      spot.creatorUserId === userId
        ? { ...spot, creatorAvatarUrl: avatarUrl }
        : spot;

    set((state) => ({
      spots: state.spots.map(replace),
      mySpots: state.mySpots.map(replace),
      likedSpots: state.likedSpots.map(replace),
      recentSpots: state.recentSpots.map(replace),
    }));
  },

  hideCreatorSpots: (userId) => {
    const keep = (spot: Spot): boolean => spot.creatorUserId !== userId;
    set((state) => ({
      spots: state.spots.filter(keep),
      likedSpots: state.likedSpots.filter(keep),
      recentSpots: state.recentSpots.filter(keep),
    }));
  },

  clearMySpots: () => {
    mySpotsRequestVersion += 1;
    mySpotsFetchedAtMs = 0;
    mySpotsInFlight = null;
    set({ mySpots: [], mySpotsOwnerId: null, myLoading: false, myError: null });
  },

  clearLikedSpots: () => {
    likedSpotsRequestVersion += 1;
    likedSpotsFetchedAtMs = 0;
    likedSpotsInFlight = null;
    spotLikeMutationVersion += 1;
    clearSpotLikeIntents();
    set((state) => ({
      spots: state.spots.map((spot) => ({ ...spot, likedByUser: false })),
      mySpots: state.mySpots.map((spot) => ({ ...spot, likedByUser: false })),
      recentSpots: state.recentSpots.map((spot) => ({
        ...spot,
        likedByUser: false,
      })),
      likedSpots: [],
      likedLoading: false,
      likedError: null,
    }));
  },

  clearReportedSpotIds: () => {
    set({ reportedSpotIds: [] });
  },

  reset: () => {
    spotsRequestVersion += 1;
    mySpotsRequestVersion += 1;
    likedSpotsRequestVersion += 1;
    spotLikeMutationVersion += 1;
    mySpotsFetchedAtMs = 0;
    likedSpotsFetchedAtMs = 0;
    mySpotsInFlight = null;
    likedSpotsInFlight = null;
    clearSpotLikeIntents();
    set({
      spots: [],
      loading: false,
      error: null,
      schoolId: null,
      spotsFetchedAt: null,
      mapBounds: null,
      cachedMapSpotsBySchool: {},
      spotsFromCache: false,
      focusedMapSpot: null,
      sessionUserId: null,
      mySpots: [],
      mySpotsOwnerId: null,
      myLoading: false,
      myError: null,
      likedSpots: [],
      likedLoading: false,
      likedError: null,
      recentSpots: [],
      recentFilter: null,
      reportedSpotIds: [],
      reviewingSpotIds: [],
    });
  },
    }),
    {
      name: SPOTS_CACHE_KEY,
      storage: createJSONStorage(getClientStorage),
      skipHydration: true,
      onRehydrateStorage: () => () => {
        useSpotsStore.getState().setHasHydrated(true);
      },
      partialize: (state) => ({
        mySpots: state.mySpots,
        mySpotsOwnerId: state.mySpotsOwnerId,
        likedSpots: state.likedSpots,
        recentSpots: capNewest(state.recentSpots, HOME_SPOTS_PAGE_SIZE),
        recentFilter: state.recentFilter,
        cachedMapSpotsBySchool: state.cachedMapSpotsBySchool,
      }),
      merge: (persistedState, currentState) => {
        const persisted = readPersistedRecord(persistedState);
        const mySpotsOwnerId =
          typeof persisted.mySpotsOwnerId === 'string' &&
          persisted.mySpotsOwnerId.length > 0
            ? persisted.mySpotsOwnerId
            : null;
        const cachedMapSpotsBySchool = parseCachedMapSpotsBySchool(
          persisted.cachedMapSpotsBySchool
        );
        const lastMapPins =
          cachedMapSpotsBySchool[LAST_MAP_VIEWPORT_CACHE_KEY] ?? null;
        const restoredMapPins = lastMapPins?.spots ?? [];

        return {
          ...currentState,
          // Restore the last viewport pin list immediately so the map can
          // paint cached spots before the live fetch returns. Camera bounds
          // stay unset so a stale viewport cannot pin the bootstrap map.
          spots: restoredMapPins,
          schoolId: restoredMapPins.length > 0 ? ALL_SPOTS_SCOPE : null,
          spotsFetchedAt: lastMapPins?.fetchedAt ?? null,
          mapBounds: null,
          spotsFromCache: restoredMapPins.length > 0,
          focusedMapSpot: null,
          cachedMapSpotsBySchool,
          mySpots: parseSpots(persisted.mySpots),
          mySpotsOwnerId,
          likedSpots: parseSpots(persisted.likedSpots),
          recentSpots: capNewest(
            parseSpots(persisted.recentSpots).filter(isRecentFeedEligibleSpot),
            HOME_SPOTS_PAGE_SIZE
          ),
          recentFilter: parseSchoolFilter(persisted.recentFilter),
        };
      },
    }
  )
);
