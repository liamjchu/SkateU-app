import { deferTask } from 'expo-server';
import { HOME_SPOTS_PAGE_SIZE, PROFILE_SPOTS_PAGE_SIZE, parseOffset } from '../../lib/homeFeed';
import { rankFeedSpots, sliceRankedFeedPage } from '../../lib/feedRanking';
import {
    IMAGE_SANITIZE_ERROR,
    sanitizeSpotImage,
} from '../../lib/sanitizeImage';
import { expandSpotImageUrlsForDelete } from '../../lib/remoteImageUrl';
import { createRandomId } from '../../lib/webCrypto';
import type { ImageOrderEntry } from '../../lib/spotMedia';
import {
    moderateSpotSubmission,
    softenModerationReason,
    type SpotModerationVerdict,
} from '../../lib/spotModeration';
import { displayableAvatarUrl } from '../../lib/avatarUrl';
import {
  isRecentFeedEligibleSpot,
  parseSpotKind,
} from '../../lib/spotKind';
import { rankFromXp } from '../../lib/xpRank';
import type { Spot, SpotKind } from '../../types/spot';
import {
    applyBlockedUserFilter,
    fetchBlockedUserIds,
} from './blockedUsers';
import { hasBlockEitherWay } from './followGraph';
import { isUnsetMapCenter } from '../../lib/mapFocus';
import {
  clampViewportToMaxSearch,
  isGlobeViewport,
  mapViewportBoundsFilter,
  MAP_PIN_MAX_PAGES,
  MAP_PIN_PAGE_SIZE,
  MAP_VIEWPORT_SPOTS_LIMIT,
  parseMapViewportBounds,
  type MapViewportBounds,
} from '../../lib/mapSpotsBounds';
import {
  NEAREST_SCHOOL_MAX_METERS,
  schoolDistanceMeters,
} from '../../lib/nearbySchools';
import {
  formatSpotPlaceLabel,
  normalizeSpotCountryCode,
} from '../../lib/spotPlace';
import {
  densestUserSpotHotspot,
  type UserSpotPoint,
} from '../../lib/userSpotHotspot';
import {
  normalizeUsStateCode,
  parseClientUsStateCode,
} from '../../lib/usStateCode';
import { fetchNearestSchool } from './schools+api';

// --- Configuration & constants (mirrors schools+api.ts) ---------------------

type SupabaseConfig = { url: string; apiKey: string };

export const SPOT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
export const MAX_SCHOOL_ID_LENGTH = 64;
export const NAME_MAX = 100;
export const DESCRIPTION_MAX = 1000;
export const MAX_IMAGES = 3;
/** @deprecated Prefer MAP_VIEWPORT_SPOTS_LIMIT with a bbox. Kept for tests/import sites. */
export const MAP_SPOTS_LIMIT = MAP_VIEWPORT_SPOTS_LIMIT;
export { MAP_PIN_PAGE_SIZE };
/**
 * Installed builds still call `GET /api/spots` with no bbox and draw whatever
 * comes back. Keep returning a capped list so those binaries do not go blank.
 */
export const LEGACY_MAP_SPOTS_LIMIT = 5000;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const UPLOAD_TIMEOUT_MS = 30_000;
export const AUTH_REQUEST_TIMEOUT_MS = 10_000;
export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

const POSTGREST_IN_FILTER_BATCH_SIZE = 100;

const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

// Hint the creator FK so PostgREST does not confuse it with the many-to-many
// path through spot_contribution_awards (PGRST201).
export const SPOT_SELECT_COLUMNS =
  'id,school_id,created_by_user_id,name,description,latitude,longitude,city,state,image_urls,kind,source,created_at,updated_at,likes_count,comments_count,schools(name,city,state),creator:profiles!spots_created_by_profile_fkey(username,avatar_url,xp_total)';
/** Lean columns for map pins. Details load when a pin is opened. */
export const MAP_PIN_SELECT_COLUMNS =
  'id,school_id,name,latitude,longitude,city,state,kind,source,schools(name,city,state)';
const RECENT_SPOT_SELECT_COLUMNS =
  'id,school_id,created_by_user_id,name,description,latitude,longitude,city,state,image_urls,kind,source,created_at,updated_at,likes_count,comments_count,schools!inner(name,city,state,type),creator:profiles!spots_created_by_profile_fkey(username,avatar_url,xp_total)';
const VALID_SCHOOL_TYPES = ['k12_public', 'k12_private', 'higher_ed'] as const;

export const PENDING_SPOT_STATUS = 'pending_moderation';
export const HIDDEN_SPOT_STATUS = 'removed';
export const VISIBLE_SPOT_STATUSES = ['active', 'under_review'] as const;
export const VISIBLE_SPOT_STATUS_FILTER = `in.(${VISIBLE_SPOT_STATUSES.join(',')})`;

export type SpotModerationStatus =
  | 'active'
  | 'under_review'
  | 'pending_moderation'
  | 'removed';

export function parseSpotStatus(value: unknown): SpotModerationStatus {
  if (
    value === 'under_review' ||
    value === 'removed' ||
    value === 'pending_moderation'
  ) {
    return value;
  }
  return 'active';
}

export function isPublicSpotStatus(status: unknown): boolean {
  const parsed = parseSpotStatus(status);
  return parsed === 'active' || parsed === 'under_review';
}

export function isRemovedSpotStatus(status: unknown): boolean {
  return parseSpotStatus(status) === 'removed';
}

export function isHiddenSpotStatus(status: unknown): boolean {
  return !isPublicSpotStatus(status);
}

export function applyVisibleSpotFilter(query: URL): void {
  query.searchParams.set('status', VISIBLE_SPOT_STATUS_FILTER);
}

/**
 * Home / recent feed: keep all street spots; only include skateparks that
 * already have at least one photo and a non-empty description.
 */
export function applyRecentFeedSpotFilter(query: URL): void {
  query.searchParams.set(
    'or',
    '(kind.eq.street,and(kind.eq.skatepark,image_urls.neq.{},description.neq.))'
  );
}

export function scheduleAfterResponse(task: () => Promise<unknown> | void): void {
  try {
    deferTask(task);
  } catch {
    void Promise.resolve().then(task);
  }
}

async function patchPendingSpotStatus(
  config: SupabaseConfig,
  spotId: string,
  status: 'active' | 'removed'
): Promise<void> {
  const query = new URL(`${config.url}/rest/v1/spots`);
  query.searchParams.set('id', `eq.${spotId}`);
  query.searchParams.set('status', `eq.${PENDING_SPOT_STATUS}`);

  const response = await fetch(query.toString(), {
    method: 'PATCH',
    headers: {
      apikey: config.apiKey,
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({ status }),
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }
}

export type PendingSpotEdit = {
  name: string;
  description: string;
  latitude: number;
  longitude: number;
  image_urls: string[];
  /** Set when a non-owner contributes photos to a system skatepark. */
  contributed_by_user_id?: string | null;
  /** Image count before this contribution (for first-photo XP). */
  previous_image_count?: number;
};

export function parsePendingSpotEdit(value: unknown): PendingSpotEdit | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  if (
    typeof record.name !== 'string' ||
    typeof record.description !== 'string' ||
    typeof record.latitude !== 'number' ||
    typeof record.longitude !== 'number' ||
    !Number.isFinite(record.latitude) ||
    !Number.isFinite(record.longitude) ||
    !Array.isArray(record.image_urls) ||
    record.image_urls.some((url) => typeof url !== 'string')
  ) {
    return null;
  }

  const contributedBy =
    typeof record.contributed_by_user_id === 'string'
      ? record.contributed_by_user_id
      : record.contributed_by_user_id === null
        ? null
        : undefined;
  const previousImageCount =
    typeof record.previous_image_count === 'number' &&
    Number.isFinite(record.previous_image_count)
      ? Math.max(0, Math.floor(record.previous_image_count))
      : undefined;

  return {
    name: record.name,
    description: record.description,
    latitude: record.latitude,
    longitude: record.longitude,
    image_urls: record.image_urls as string[],
    ...(contributedBy !== undefined
      ? { contributed_by_user_id: contributedBy }
      : {}),
    ...(previousImageCount !== undefined
      ? { previous_image_count: previousImageCount }
      : {}),
  };
}

export function pendingSpotEditsEqual(
  left: PendingSpotEdit,
  right: PendingSpotEdit
): boolean {
  return (
    left.name === right.name &&
    left.description === right.description &&
    left.latitude === right.latitude &&
    left.longitude === right.longitude &&
    left.image_urls.length === right.image_urls.length &&
    left.image_urls.every((url, index) => url === right.image_urls[index]) &&
    (left.contributed_by_user_id ?? null) ===
      (right.contributed_by_user_id ?? null) &&
    (left.previous_image_count ?? null) === (right.previous_image_count ?? null)
  );
}

export function unusedPendingImageUrls(
  previous: string[],
  live: string[],
  next: string[]
): string[] {
  const keep = new Set([...live, ...next]);
  return previous.filter((url) => !keep.has(url));
}

async function fetchSpotEditState(
  config: SupabaseConfig,
  spotId: string
): Promise<{ pendingEdit: PendingSpotEdit | null; imageUrls: string[] } | null> {
  const query = new URL(`${config.url}/rest/v1/spots`);
  query.searchParams.set('id', `eq.${spotId}`);
  query.searchParams.set('select', 'pending_edit,image_urls');

  const response = await fetch(query.toString(), {
    headers: {
      apikey: config.apiKey,
      Authorization: `Bearer ${config.apiKey}`,
    },
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }

  const rows = (await response.json()) as {
    pending_edit?: unknown;
    image_urls?: string[];
  }[];

  if (rows.length === 0) {
    return null;
  }

  return {
    pendingEdit: parsePendingSpotEdit(rows[0].pending_edit),
    imageUrls: Array.isArray(rows[0].image_urls) ? rows[0].image_urls : [],
  };
}

async function patchSpotFields(
  config: SupabaseConfig,
  spotId: string,
  fields: Record<string, unknown>
): Promise<void> {
  const query = new URL(`${config.url}/rest/v1/spots`);
  query.searchParams.set('id', `eq.${spotId}`);

  const response = await fetch(query.toString(), {
    method: 'PATCH',
    headers: {
      apikey: config.apiKey,
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(fields),
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }
}

export async function finalizePendingSpotEdit(
  config: SupabaseConfig,
  spotId: string,
  payload: PendingSpotEdit
): Promise<void> {
  let state: { pendingEdit: PendingSpotEdit | null; imageUrls: string[] } | null;
  try {
    state = await fetchSpotEditState(config, spotId);
  } catch (error) {
    console.error('Loading pending spot edit failed:', error);
    return;
  }

  if (
    !state?.pendingEdit ||
    !pendingSpotEditsEqual(state.pendingEdit, payload)
  ) {
    return;
  }

  let verdict: SpotModerationVerdict;
  try {
    verdict = await moderateSpotSubmission({
      title: payload.name,
      description: payload.description,
      imageUrls: payload.image_urls,
    });
  } catch (firstError) {
    console.error('Spot moderation failed after edit, retrying:', firstError);
    try {
      verdict = await moderateSpotSubmission({
        title: payload.name,
        description: payload.description,
        imageUrls: payload.image_urls,
      });
    } catch (secondError) {
      console.error(
        'Spot moderation failed after edit retry; leaving pending edit:',
        secondError
      );
      return;
    }
  }

  try {
    const latest = await fetchSpotEditState(config, spotId);
    if (
      !latest?.pendingEdit ||
      !pendingSpotEditsEqual(latest.pendingEdit, payload)
    ) {
      return;
    }

    if (verdict.approved) {
      const schoolId = await resolveSchoolIdForLocation(
        config,
        payload.latitude,
        payload.longitude,
        ''
      );
      let editState: string | null = null;
      let editCountry: string | null = null;
      if (schoolId) {
        try {
          const schoolPlace = await fetchSchoolPlace(config, schoolId);
          editState = schoolPlace.state;
          editCountry = schoolPlace.country;
        } catch (error) {
          console.error('Resolving school place for spot edit failed:', error);
        }
      }
      await patchSpotFields(config, spotId, {
        name: payload.name,
        description: payload.description,
        latitude: payload.latitude,
        longitude: payload.longitude,
        image_urls: payload.image_urls,
        pending_edit: null,
        ...(schoolId ? { school_id: schoolId } : {}),
        ...(editState ? { state: editState } : {}),
        ...(editCountry ? { country: editCountry } : {}),
      });
      const dropped = latest.imageUrls.filter(
        (url) => !payload.image_urls.includes(url)
      );
      if (dropped.length > 0) {
        try {
          await deleteStorageObjects(config, dropped);
        } catch (error) {
          console.error('Deleting replaced spot images failed:', error);
        }
      }

      const contributorId = payload.contributed_by_user_id;
      const previousCount = payload.previous_image_count ?? latest.imageUrls.length;
      if (
        contributorId &&
        previousCount === 0 &&
        payload.image_urls.length > 0
      ) {
        try {
          await awardSkateparkFirstPhoto(config, contributorId, spotId);
        } catch (error) {
          console.error('Awarding skatepark first-photo XP failed:', error);
        }
      }
      return;
    }

    await patchSpotFields(config, spotId, { pending_edit: null });
    const unused = unusedPendingImageUrls(
      payload.image_urls,
      latest.imageUrls,
      latest.imageUrls
    );
    if (unused.length > 0) {
      try {
        await deleteStorageObjects(config, unused);
      } catch (error) {
        console.error('Deleting rejected pending spot images failed:', error);
      }
    }
  } catch (error) {
    console.error('Finalizing pending spot edit failed:', error);
  }
}

export async function finalizePendingSpotModeration(
  config: SupabaseConfig,
  spotId: string,
  input: { title: string; description: string; imageUrls: string[] }
): Promise<SpotModerationVerdict | null> {
  let verdict: SpotModerationVerdict;
  try {
    verdict = await moderateSpotSubmission(input);
  } catch (firstError) {
    console.error('Spot moderation failed after create, retrying:', firstError);
    try {
      verdict = await moderateSpotSubmission(input);
    } catch (secondError) {
      console.error(
        'Spot moderation failed after create retry; leaving pending:',
        secondError
      );
      return null;
    }
  }

  const nextStatus = verdict.approved ? 'active' : 'removed';
  try {
    await patchPendingSpotStatus(config, spotId, nextStatus);
  } catch (error) {
    console.error('Updating pending spot status failed:', error);
  }
  return verdict;
}

function spotModerationRejectionResponse(
  verdict: SpotModerationVerdict
): Response {
  const flag =
    verdict.flag === 'INAPPROPRIATE' || verdict.flag === 'IRRELEVANT'
      ? verdict.flag
      : 'IRRELEVANT';
  return Response.json(
    {
      approved: false,
      flag,
      reason: softenModerationReason(flag, verdict.reason),
    },
    { status: 422 }
  );
}

/**
 * Reads Supabase configuration from server-side environment variables only.
 * The service-role key never leaves the server and is never returned in a
 * response body.
 */
export function getSupabaseConfig(): SupabaseConfig | null {
  const url = process.env.SUPABASE_URL;
  const apiKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !apiKey) {
    return null;
  }

  return { url, apiKey };
}

type ValidationResult<T> = { ok: true; value: T } | { ok: false; message: string };

/**
 * Accepts a schoolId iff it matches ^[A-Za-z0-9_-]+$ and its length is 1–64.
 */
export function validateSchoolId(value: string | null): ValidationResult<string> {
  if (value === null || value.length === 0) {
    return { ok: false, message: 'The schoolId parameter is required.' };
  }

  if (value.length > MAX_SCHOOL_ID_LENGTH || !SPOT_ID_PATTERN.test(value)) {
    return { ok: false, message: 'The schoolId parameter is invalid.' };
  }

  return { ok: true, value };
}

/**
 * Accepts a spot id iff it matches ^[A-Za-z0-9_-]+$ and its length is 1–64.
 * Spot ids are UUIDs, which satisfy this pattern.
 */
export function validateSpotId(value: string | null): ValidationResult<string> {
  if (value === null || value.length === 0) {
    return { ok: false, message: 'The spot id is required.' };
  }

  if (value.length > MAX_SCHOOL_ID_LENGTH || !SPOT_ID_PATTERN.test(value)) {
    return { ok: false, message: 'The spot id is invalid.' };
  }

  return { ok: true, value };
}

// --- Row types & mapping ----------------------------------------------------

export type DatabaseSpot = {
  id: string;
  school_id: string | null;
  created_by_user_id?: string | null;
  name: string;
  description: string;
  latitude: number;
  longitude: number;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  image_urls: string[];
  kind?: string | null;
  source?: string | null;
  created_at: string;
  updated_at: string;
  likes_count?: number;
  comments_count?: number;
  schools: { name: string; city: string; state: string } | null;
  creator: {
    username: string | null;
    avatar_url?: string | null;
    xp_total?: number | null;
  } | null;
};

export type DatabaseSpotInsert = {
  school_id: string | null;
  created_by_user_id: string;
  name: string;
  description: string;
  latitude: number;
  longitude: number;
  image_urls: string[];
  status: SpotModerationStatus;
  city?: string | null;
  state?: string | null;
  country?: string | null;
};

/** Storage folder for pins with no campus. */
export const PLACE_SPOT_STORAGE_PREFIX = 'places';

/**
 * Maps a database row (with the school embed present or absent) to the strict
 * client Spot shape. imageUris is always an array; city/state default to ''.
 * Unaffiliated pins use the spot's own city/state as the place label.
 */
export function mapSpot(row: DatabaseSpot, likedByUser = false): Spot {
  const kind: SpotKind = parseSpotKind(row.kind);
  const placeCity = typeof row.city === 'string' ? row.city.trim() : '';
  const placeState = typeof row.state === 'string' ? row.state.trim() : '';
  const city = row.schools?.city ?? placeCity;
  const state = row.schools?.state ?? placeState;
  const placeLabel = formatSpotPlaceLabel({
    city: placeCity || city,
    region: placeState || state,
  });
  const schoolName = row.schools?.name?.trim() || placeLabel || '';
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    latitude: row.latitude,
    longitude: row.longitude,
    imageUris: row.image_urls ?? [],
    city,
    state,
    kind,
    source: row.source ?? null,
    schoolName,
    ...(row.school_id ? { schoolId: row.school_id } : {}),
    creatorUserId: row.created_by_user_id ?? null,
    creatorUsername: row.creator?.username ?? null,
    creatorAvatarUrl: displayableAvatarUrl(row.creator?.avatar_url ?? null),
    creatorRank: row.creator ? rankFromXp(row.creator.xp_total ?? 0) : undefined,
    createdAt: row.created_at ?? '',
    updatedAt: row.updated_at ?? '',
    likeCount: row.likes_count ?? 0,
    commentCount: row.comments_count ?? 0,
    likedByUser,
  };
}

type DatabaseMapPin = {
  id: string;
  school_id: string | null;
  name: string;
  latitude: number;
  longitude: number;
  city?: string | null;
  state?: string | null;
  kind?: string | null;
  source?: string | null;
  schools: { name: string; city: string; state: string } | null;
};

/** Map-pin payload: enough to draw and label a marker, not the full sheet. */
export function mapSpotPin(row: DatabaseMapPin): Spot {
  const kind: SpotKind = parseSpotKind(row.kind);
  const placeCity = typeof row.city === 'string' ? row.city.trim() : '';
  const placeState = typeof row.state === 'string' ? row.state.trim() : '';
  const city = row.schools?.city ?? placeCity;
  const state = row.schools?.state ?? placeState;
  const placeLabel = formatSpotPlaceLabel({
    city: placeCity || city,
    region: placeState || state,
  });
  const schoolName = row.schools?.name?.trim() || placeLabel || '';
  return {
    id: row.id,
    name: row.name,
    description: '',
    latitude: row.latitude,
    longitude: row.longitude,
    imageUris: [],
    city,
    state,
    kind,
    source: row.source ?? null,
    schoolName,
    ...(row.school_id ? { schoolId: row.school_id } : {}),
    creatorUserId: null,
    creatorUsername: null,
    creatorAvatarUrl: null,
    createdAt: '',
    updatedAt: '',
  };
}

export async function awardSkateparkFirstPhoto(
  config: SupabaseConfig,
  userId: string,
  spotId: string
): Promise<void> {
  const url = new URL(`${config.url}/rest/v1/rpc/award_skatepark_first_photo`);
  const response = await fetch(url.toString(), {
    method: 'POST',
    headers: {
      apikey: config.apiKey,
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      p_user_id: userId,
      p_spot_id: spotId,
    }),
  });
  if (!response.ok) {
    throw new Error(await response.text());
  }
}

export async function awardSkateparkComment(
  config: SupabaseConfig,
  userId: string,
  spotId: string
): Promise<void> {
  const url = new URL(`${config.url}/rest/v1/rpc/award_skatepark_comment`);
  const response = await fetch(url.toString(), {
    method: 'POST',
    headers: {
      apikey: config.apiKey,
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      p_user_id: userId,
      p_spot_id: spotId,
    }),
  });
  if (!response.ok) {
    throw new Error(await response.text());
  }
}

// --- POST body validation ---------------------------------------------------

export type ValidatedPostBody = {
  /** Hint only; server assigns nearest campus within range, else null. */
  schoolId: string;
  name: string;
  description: string;
  latitude: number;
  longitude: number;
  /** Town/city from client reverse geocode (used when no campus is nearby). */
  city: string | null;
  /** Region/state from client reverse geocode. */
  state: string | null;
  /** Country name from client reverse geocode (display only when needed). */
  country: string | null;
  /** ISO 3166-1 alpha-2 country code from client reverse geocode. */
  isoCountryCode: string | null;
};

/**
 * Validates the trimmed text fields of a create-spot request. The first failing
 * field yields a message that names it.
 */
export function validatePostBody(
  fields: Record<string, string>
): ValidationResult<ValidatedPostBody> {
  const schoolId = (fields.schoolId ?? '').trim();
  if (
    schoolId.length > 0 &&
    (schoolId.length > MAX_SCHOOL_ID_LENGTH || !SPOT_ID_PATTERN.test(schoolId))
  ) {
    return { ok: false, message: 'The schoolId field is invalid.' };
  }

  const name = (fields.name ?? '').trim();
  if (name.length === 0) {
    return { ok: false, message: 'Still needs a name.' };
  }
  if (name.length > NAME_MAX) {
    return { ok: false, message: `That name’s a bit long. Keep it to ${NAME_MAX} characters.` };
  }

  const description = (fields.description ?? '').trim();
  if (description.length === 0) {
    return { ok: false, message: 'Still needs a description.' };
  }
  if (description.length > DESCRIPTION_MAX) {
    return {
      ok: false,
      message: `That description’s a bit long. Keep it to ${DESCRIPTION_MAX} characters.`,
    };
  }

  const rawLatitude = (fields.latitude ?? '').trim();
  if (rawLatitude.length === 0) {
    return { ok: false, message: 'The latitude field is required.' };
  }
  const latitude = Number(rawLatitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    return { ok: false, message: 'The latitude coordinate is invalid.' };
  }

  const rawLongitude = (fields.longitude ?? '').trim();
  if (rawLongitude.length === 0) {
    return { ok: false, message: 'The longitude field is required.' };
  }
  const longitude = Number(rawLongitude);
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return { ok: false, message: 'The longitude coordinate is invalid.' };
  }

  if (isUnsetMapCenter(latitude, longitude)) {
    return {
      ok: false,
      message:
        'Move the map pin to the real spot before posting. It is still on the default map.',
    };
  }

  const cityRaw = (fields.city ?? '').trim().slice(0, 80);
  const city = cityRaw.length > 0 ? cityRaw : null;
  const countryRaw = (fields.country ?? '').trim().slice(0, 80);
  const country = countryRaw.length > 0 ? countryRaw : null;
  const isoCountryRaw = (fields.isoCountryCode ?? '').trim().slice(0, 8);
  const isoCountryCode = isoCountryRaw.length > 0 ? isoCountryRaw : null;
  const stateCode = parseClientUsStateCode(fields.state);
  const stateRaw = (fields.state ?? '').trim().slice(0, 80);
  const state = stateCode ?? (stateRaw.length > 0 ? stateRaw : null);

  return {
    ok: true,
    value: {
      schoolId,
      name,
      description,
      latitude,
      longitude,
      city,
      state,
      country,
      isoCountryCode,
    },
  };
}

/**
 * Builds the insert payload. created_by_user_id is ALWAYS the verified user id,
 * never any client-supplied value.
 */
export function buildInsertRecord(
  body: Omit<ValidatedPostBody, 'schoolId'> & { schoolId: string | null },
  verifiedUserId: string,
  imageUrls: string[],
  resolvedState?: string | null,
  resolvedCountry?: string | null
): DatabaseSpotInsert {
  const state = resolvedState ?? body.state ?? null;
  const city = body.city?.trim() || null;
  const country =
    resolvedCountry ??
    normalizeSpotCountryCode({
      country: body.country,
      isoCountryCode: body.isoCountryCode,
      state,
    });
  return {
    school_id: body.schoolId,
    created_by_user_id: verifiedUserId,
    name: body.name,
    description: body.description,
    latitude: body.latitude,
    longitude: body.longitude,
    image_urls: imageUrls,
    status: PENDING_SPOT_STATUS,
    ...(city ? { city } : {}),
    ...(state ? { state } : {}),
    ...(country ? { country } : {}),
  };
}

// --- PATCH body validation --------------------------------------------------

export type ValidatedPatchBody = {
  name: string;
  description: string;
  latitude: number;
  longitude: number;
};

/**
 * Validates the trimmed fields of an edit-spot request. Name, description, and
 * location are editable. After an approved location change, the spot is
 * reassigned to the geographically closest school.
 */
export function validatePatchBody(
  fields: Record<string, string>
): ValidationResult<ValidatedPatchBody> {
  const name = (fields.name ?? '').trim();
  if (name.length === 0) {
    return { ok: false, message: 'Still needs a name.' };
  }
  if (name.length > NAME_MAX) {
    return { ok: false, message: `That name’s a bit long. Keep it to ${NAME_MAX} characters.` };
  }

  const description = (fields.description ?? '').trim();
  if (description.length === 0) {
    return { ok: false, message: 'Still needs a description.' };
  }
  if (description.length > DESCRIPTION_MAX) {
    return {
      ok: false,
      message: `That description’s a bit long. Keep it to ${DESCRIPTION_MAX} characters.`,
    };
  }

  const rawLatitude = (fields.latitude ?? '').trim();
  if (rawLatitude.length === 0) {
    return { ok: false, message: 'The latitude field is required.' };
  }
  const latitude = Number(rawLatitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    return { ok: false, message: 'The latitude coordinate is invalid.' };
  }

  const rawLongitude = (fields.longitude ?? '').trim();
  if (rawLongitude.length === 0) {
    return { ok: false, message: 'The longitude field is required.' };
  }
  const longitude = Number(rawLongitude);
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return { ok: false, message: 'The longitude coordinate is invalid.' };
  }

  return { ok: true, value: { name, description, latitude, longitude } };
}

// --- Image validation & upload ----------------------------------------------

export type SpotImageFile = {
  type: string;
  size: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
};

/**
 * Accepts an image file descriptor iff size <= 10 MB and its content type is
 * JPEG, PNG, or WEBP.
 */
export function validateImageFile(file: { type: string; size: number }):
  | { ok: true }
  | { ok: false; message: string } {
  if (file.size > MAX_IMAGE_BYTES) {
    return { ok: false, message: 'The selected image exceeds the 10 MB file size limit.' };
  }

  if (!ALLOWED_IMAGE_TYPES.includes(file.type as (typeof ALLOWED_IMAGE_TYPES)[number])) {
    return {
      ok: false,
      message: 'The selected image format is unsupported. Use JPEG, PNG, or WEBP.',
    };
  }

  return { ok: true };
}

function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Strips GPS, camera, timestamp, and similar metadata before moderation
 * and storage. The original bytes never leave this request.
 */
export async function sanitizeUploadedImages(
  files: SpotImageFile[]
): Promise<ValidationResult<SpotImageFile[]>> {
  const sanitized: SpotImageFile[] = [];

  for (const file of files) {
    const result = sanitizeSpotImage({
      type: file.type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
    if (!result.ok) {
      return { ok: false, message: IMAGE_SANITIZE_ERROR };
    }

    const copy = result.bytes.slice();
    sanitized.push({
      type: result.type,
      size: copy.byteLength,
      arrayBuffer: async () => bytesToArrayBuffer(copy),
    });
  }

  return { ok: true, value: sanitized };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parses the client-supplied imageOrder JSON used on PATCH. An omitted field
 * is handled by the caller; this only accepts a well-formed 1–3 entry list.
 */
export function parseImageOrder(
  raw: string
): ValidationResult<ImageOrderEntry[]> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, message: 'The imageOrder field is invalid.' };
  }

  if (!Array.isArray(parsed)) {
    return { ok: false, message: 'The imageOrder field is invalid.' };
  }

  if (parsed.length < 1) {
    return { ok: false, message: 'Still needs a photo.' };
  }

  if (parsed.length > MAX_IMAGES) {
    return {
      ok: false,
      message: `A spot can have at most ${MAX_IMAGES} images.`,
    };
  }

  const entries: ImageOrderEntry[] = [];
  for (const item of parsed) {
    if (!isRecord(item) || typeof item.kind !== 'string') {
      return { ok: false, message: 'The imageOrder field is invalid.' };
    }

    if (item.kind === 'existing') {
      if (typeof item.url !== 'string' || item.url.length === 0) {
        return { ok: false, message: 'The imageOrder field is invalid.' };
      }
      entries.push({ kind: 'existing', url: item.url });
      continue;
    }

    if (item.kind === 'new') {
      if (typeof item.index !== 'number' || !Number.isInteger(item.index)) {
        return { ok: false, message: 'The imageOrder field is invalid.' };
      }
      entries.push({ kind: 'new', index: item.index });
      continue;
    }

    return { ok: false, message: 'The imageOrder field is invalid.' };
  }

  return { ok: true, value: entries };
}

/**
 * Checks that existing URLs belong to the spot and that new indexes cover the
 * uploaded files exactly once.
 */
export function resolveImageOrder(
  order: ImageOrderEntry[],
  existingUrls: string[],
  newFileCount: number
): ValidationResult<true> {
  const existingSet = new Set(existingUrls);
  const seenExisting = new Set<string>();
  const seenNew = new Set<number>();

  for (const entry of order) {
    if (entry.kind === 'existing') {
      if (!existingSet.has(entry.url) || seenExisting.has(entry.url)) {
        return { ok: false, message: 'The imageOrder field is invalid.' };
      }
      seenExisting.add(entry.url);
      continue;
    }

    if (
      entry.index < 0 ||
      entry.index >= newFileCount ||
      seenNew.has(entry.index)
    ) {
      return { ok: false, message: 'The imageOrder field is invalid.' };
    }
    seenNew.add(entry.index);
  }

  if (seenNew.size !== newFileCount) {
    return { ok: false, message: 'The imageOrder field is invalid.' };
  }

  return { ok: true, value: true };
}

async function uploadSpotStorageObject(
  config: SupabaseConfig,
  objectKey: string,
  file: SpotImageFile
): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);

  try {
    const body = await file.arrayBuffer();
    const response = await fetch(
      `${config.url}/storage/v1/object/spot-images/${objectKey}`,
      {
        method: 'POST',
        headers: {
          apikey: config.apiKey,
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': file.type,
        },
        body,
        signal: controller.signal,
      }
    );

    if (!response.ok) {
      const message = await response.text();
      throw new Error(`Image upload failed: ${message}`);
    }
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Uploads each file in selection order to the spot-images bucket using the
 * service-role key, guarded by a per-upload 30s timeout. Optional matching
 * thumbs are stored as `{id}.thumb.jpg` beside each full object. Returns the
 * public full-size URLs in the same order. Throws on any failure/timeout so no
 * record is inserted.
 */
export async function uploadImages(
  config: SupabaseConfig,
  schoolId: string | null,
  files: SpotImageFile[],
  thumbs: SpotImageFile[] = []
): Promise<string[]> {
  if (thumbs.length > 0 && thumbs.length !== files.length) {
    throw new Error('Thumb count must match image count.');
  }

  const folder =
    schoolId && schoolId.length > 0 ? schoolId : PLACE_SPOT_STORAGE_PREFIX;

  return Promise.all(
    files.map(async (file, index) => {
      const extension = IMAGE_EXTENSIONS[file.type] ?? 'bin';
      const id = createRandomId();
      // `@1600` marks that a matching `@480` companion may exist for list UI.
      const objectKey = `${folder}/${id}@1600.${extension}`;
      await uploadSpotStorageObject(config, objectKey, file);

      const thumb = thumbs[index];
      if (thumb) {
        await uploadSpotStorageObject(
          config,
          `${folder}/${id}@480.jpg`,
          thumb
        );
      }

      return `${config.url}/storage/v1/object/public/spot-images/${objectKey}`;
    })
  );
}

// --- Auth -------------------------------------------------------------------

export type AuthResult =
  | { ok: true; userId: string; email: string | null }
  | { ok: false; reason: 'invalid' | 'expired' | 'timeout' };

export function authUserMessage(
  reason: 'invalid' | 'expired' | 'timeout' | 'missing'
): string {
  switch (reason) {
    case 'expired':
      return 'Your session expired. Log in again.';
    case 'timeout':
      return 'That took too long. Try again in a sec.';
    case 'missing':
      return 'Log in to continue.';
    default:
      return 'Log in again to keep going.';
  }
}

/**
 * Verifies the bearer token against Supabase auth. Returns the user id on 200,
 * otherwise signals whether the token is invalid or expired for 401 messaging.
 */
export async function resolveUserId(
  config: SupabaseConfig,
  accessToken: string
): Promise<AuthResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), AUTH_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${config.url}/auth/v1/user`, {
      headers: {
        apikey: config.apiKey,
        Authorization: `Bearer ${accessToken}`,
      },
      signal: controller.signal,
    });

    if (response.ok) {
      const user = (await response.json()) as { id?: string; email?: string | null };
      if (typeof user.id === 'string' && user.id.length > 0) {
        const email =
          typeof user.email === 'string' && user.email.trim().length > 0
            ? user.email.trim()
            : null;
        return { ok: true, userId: user.id, email };
      }
      return { ok: false, reason: 'invalid' };
    }

    const body = await response.text();
    return { ok: false, reason: /expired/i.test(body) ? 'expired' : 'invalid' };
  } catch (error) {
    return {
      ok: false,
      reason:
        error instanceof Error && error.name === 'AbortError'
          ? 'timeout'
          : 'invalid',
    };
  } finally {
    clearTimeout(timeout);
  }
}

// --- Ownership --------------------------------------------------------------

export type SpotOwnership =
  | { found: false }
  | {
      found: true;
      ownerId: string | null;
      schoolId: string;
      imageUrls: string[];
      pendingEdit: PendingSpotEdit | null;
      status: SpotModerationStatus;
      kind: SpotKind;
      source: string | null;
      name: string;
      description: string;
      latitude: number;
      longitude: number;
    };

/**
 * Looks up a spot's owner and school so a write can be authorized before it is
 * applied. The service-role key bypasses RLS, so ownership MUST be checked here
 * against the verified user id — never trust the client for this.
 */
export async function fetchSpotOwnership(
  config: SupabaseConfig,
  spotId: string
): Promise<SpotOwnership> {
  const query = new URL(`${config.url}/rest/v1/spots`);
  query.searchParams.set('id', `eq.${spotId}`);
  query.searchParams.set(
    'select',
    'created_by_user_id,school_id,image_urls,pending_edit,status,kind,source,name,description,latitude,longitude'
  );

  const response = await fetch(query.toString(), {
    headers: {
      apikey: config.apiKey,
      Authorization: `Bearer ${config.apiKey}`,
    },
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }

  const rows = (await response.json()) as {
    created_by_user_id: string | null;
    school_id: string;
    image_urls?: string[];
    pending_edit?: unknown;
    status?: string;
    kind?: string | null;
    source?: string | null;
    name?: string;
    description?: string;
    latitude?: number;
    longitude?: number;
  }[];

  if (rows.length === 0) {
    return { found: false };
  }

  const row = rows[0];
  return {
    found: true,
    ownerId: row.created_by_user_id,
    schoolId: row.school_id,
    imageUrls: Array.isArray(row.image_urls) ? row.image_urls : [],
    pendingEdit: parsePendingSpotEdit(row.pending_edit),
    status: parseSpotStatus(row.status),
    kind: parseSpotKind(row.kind),
    source: typeof row.source === 'string' ? row.source : null,
    name: typeof row.name === 'string' ? row.name : '',
    description: typeof row.description === 'string' ? row.description : '',
    latitude:
      typeof row.latitude === 'number' && Number.isFinite(row.latitude)
        ? row.latitude
        : 0,
    longitude:
      typeof row.longitude === 'number' && Number.isFinite(row.longitude)
        ? row.longitude
        : 0,
  };
}

const STORAGE_OBJECT_PREFIX = '/storage/v1/object/public/spot-images/';

function chunkIds(ids: string[]): string[][] {
  const chunks: string[][] = [];
  for (let index = 0; index < ids.length; index += POSTGREST_IN_FILTER_BATCH_SIZE) {
    chunks.push(ids.slice(index, index + POSTGREST_IN_FILTER_BATCH_SIZE));
  }
  return chunks;
}

function storageObjectKeyFromUrl(value: string): string | null {
  try {
    const pathname = new URL(value).pathname;
    if (!pathname.startsWith(STORAGE_OBJECT_PREFIX)) {
      return null;
    }

    const key = decodeURIComponent(pathname.slice(STORAGE_OBJECT_PREFIX.length));
    return key.length > 0 ? key : null;
  } catch {
    return null;
  }
}

export async function deleteStorageObjects(
  config: SupabaseConfig,
  imageUrls: string[]
): Promise<void> {
  const prefixes = expandSpotImageUrlsForDelete(imageUrls)
    .map(storageObjectKeyFromUrl)
    .filter((key): key is string => key !== null);

  if (prefixes.length === 0) {
    return;
  }

  const response = await fetch(`${config.url}/storage/v1/object/remove`, {
    method: 'POST',
    headers: {
      apikey: config.apiKey,
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ prefixes }),
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }
}

export async function readAndSanitizeImageParts(
  form: FormData,
  field: string
): Promise<ValidationResult<SpotImageFile[]>> {
  const files = form.getAll(field).filter(isFilePart);
  if (files.length > MAX_IMAGES) {
    return {
      ok: false,
      message: `A spot can have at most ${MAX_IMAGES} images.`,
    };
  }

  for (const file of files) {
    const imageValidation = validateImageFile({
      type: file.type,
      size: file.size,
    });
    if (!imageValidation.ok) {
      return { ok: false, message: imageValidation.message };
    }
  }

  return sanitizeUploadedImages(files);
}

// --- Request helpers --------------------------------------------------------

export function readBearerToken(request: Request): string | null {
  const header =
    request.headers.get('Authorization') ?? request.headers.get('authorization');
  if (!header) {
    return null;
  }
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

function readTextField(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === 'string' ? value : '';
}

function isFilePart(value: FormDataEntryValue): value is File {
  return typeof value !== 'string';
}

function parseExactCount(response: Response): number {
  const range =
    response.headers.get('content-range') ??
    response.headers.get('Content-Range');
  if (!range) {
    return 0;
  }

  const match = /\/(\d+|\*)$/.exec(range.trim());
  if (!match || match[1] === '*') {
    return 0;
  }

  const count = Number(match[1]);
  return Number.isFinite(count) ? count : 0;
}

async function fetchLikedSpotIds(
  config: SupabaseConfig,
  userId: string,
  spotIds: string[]
): Promise<Set<string>> {
  if (spotIds.length === 0) {
    return new Set<string>();
  }

  const rowsByBatch = await Promise.all(
    chunkIds(spotIds).map(async (batch) => {
      const query = new URL(`${config.url}/rest/v1/spot_likes`);
      query.searchParams.set('user_id', `eq.${userId}`);
      query.searchParams.set('spot_id', `in.(${batch.join(',')})`);
      query.searchParams.set('select', 'spot_id');

      const response = await fetch(query.toString(), {
        headers: {
          apikey: config.apiKey,
          Authorization: `Bearer ${config.apiKey}`,
        },
      });
      if (!response.ok) {
        throw new Error(await response.text());
      }

      return (await response.json()) as { spot_id: string }[];
    })
  );

  return new Set(rowsByBatch.flat().map((row) => row.spot_id));
}

async function resolveViewerAndBlocks(
  request: Request,
  config: SupabaseConfig
): Promise<{ userId: string | null; blockedIds: string[] }> {
  const accessToken = readBearerToken(request);
  if (!accessToken) {
    return { userId: null, blockedIds: [] };
  }

  const auth = await resolveUserId(config, accessToken);
  if (!auth.ok) {
    return { userId: null, blockedIds: [] };
  }

  try {
    return {
      userId: auth.userId,
      blockedIds: await fetchBlockedUserIds(config, auth.userId),
    };
  } catch (error) {
    console.error('Loading blocked users failed:', error);
    return { userId: auth.userId, blockedIds: [] };
  }
}

async function mapSpotsForUser(
  config: SupabaseConfig,
  rows: DatabaseSpot[],
  userId: string | null
): Promise<Spot[]> {
  if (!userId) {
    return rows.map((row) => mapSpot(row));
  }

  try {
    const likedIds = await fetchLikedSpotIds(
      config,
      userId,
      rows.map((row) => row.id)
    );
    return rows.map((row) => mapSpot(row, likedIds.has(row.id)));
  } catch (error) {
    console.error('Loading spot like state failed:', error);
    return rows.map((row) => mapSpot(row));
  }
}

// --- GET /api/spots ---------------------------------------------------------

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const mineParam = url.searchParams.get('mine');

  const config = getSupabaseConfig();
  if (!config) {
    return Response.json(
      { error: 'Spots database is not configured.' },
      { status: 500 }
    );
  }

  // `?mine=1` lists every spot the authenticated user created, across schools.
  // It requires a verified token so one user can never read another user's set
  // via a forged id.
  if (mineParam === '1' || mineParam === 'true') {
    return getMySpots(request, config);
  }

  const isRecentRequest = url.searchParams.get('recent') === '1';
  if (isRecentRequest) {
    return getRecentSpots(request, config);
  }

  const creatorUserIdParam = url.searchParams.get('creatorUserId');
  if (creatorUserIdParam !== null && creatorUserIdParam.length > 0) {
    return getCreatorSpots(request, config, creatorUserIdParam);
  }

  if (url.searchParams.get('hotspot') === '1') {
    return getUserSpotHotspot(config);
  }

  const spotIdParam = url.searchParams.get('id');
  if (spotIdParam !== null && spotIdParam.length > 0) {
    return getSpotById(request, config, spotIdParam);
  }

  // Viewport clients send a bbox. Older builds call this with no bbox and
  // expect the capped global list (schoolId is ignored either way).
  // A present-but-unusable bbox must not fall through to that global list.
  const hasBoundParam = ['minLat', 'maxLat', 'minLng', 'maxLng'].some((key) =>
    url.searchParams.has(key)
  );
  const parsedBounds = parseMapViewportBounds(url.searchParams);
  if (hasBoundParam && (!parsedBounds || isGlobeViewport(parsedBounds))) {
    return Response.json({ spots: [] });
  }
  // Padding and slightly zoomed-out cameras can land just over the search
  // max. Clamp those instead of returning an empty list.
  const bounds = parsedBounds
    ? clampViewportToMaxSearch(parsedBounds)
    : null;

  const mapPins = url.searchParams.get('fields') === 'map';

  try {
    const viewer = await resolveViewerAndBlocks(request, config);
    if (mapPins) {
      const rows = await fetchMapPins(config, bounds, viewer.blockedIds);
      return Response.json({
        spots: rows.map((row) => mapSpotPin(row)),
      });
    }

    const query = new URL(`${config.url}/rest/v1/spots`);
    query.searchParams.set('select', SPOT_SELECT_COLUMNS);
    query.searchParams.set('order', 'created_at.asc');
    query.searchParams.set(
      'limit',
      String(bounds ? MAP_VIEWPORT_SPOTS_LIMIT : LEGACY_MAP_SPOTS_LIMIT)
    );
    if (bounds) {
      query.searchParams.set('and', mapViewportBoundsFilter(bounds));
    }
    applyVisibleSpotFilter(query);
    applyBlockedUserFilter(query, 'created_by_user_id', viewer.blockedIds);

    const response = await fetch(query.toString(), {
      headers: {
        apikey: config.apiKey,
        Authorization: `Bearer ${config.apiKey}`,
      },
    });

    if (!response.ok) {
      const message = await response.text();
      throw new Error(message);
    }

    const rows = (await response.json()) as DatabaseSpot[];
    return Response.json({
      spots: await mapSpotsForUser(config, rows, viewer.userId),
    });
  } catch (error) {
    console.error('Loading spots failed:', error);
    return Response.json(
      { error: 'Couldn’t load spots right now.' },
      { status: 500 }
    );
  }
}

function mapPinQuery(
  config: SupabaseConfig,
  bounds: MapViewportBounds | null,
  blockedIds: string[],
  page: number
): URL {
  const query = new URL(`${config.url}/rest/v1/spots`);
  query.searchParams.set('select', MAP_PIN_SELECT_COLUMNS);
  query.searchParams.set('order', 'created_at.asc,id.asc');
  query.searchParams.set('limit', String(MAP_PIN_PAGE_SIZE));
  query.searchParams.set('offset', String(page * MAP_PIN_PAGE_SIZE));
  if (bounds) {
    query.searchParams.set('and', mapViewportBoundsFilter(bounds));
  }
  applyVisibleSpotFilter(query);
  applyBlockedUserFilter(query, 'created_by_user_id', blockedIds);
  return query;
}

function parseContentRangeTotal(header: string | null): number | null {
  if (!header) {
    return null;
  }
  const total = header.split('/')[1];
  if (!total || total === '*') {
    return null;
  }
  const value = Number(total);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

async function fetchMapPinPage(
  config: SupabaseConfig,
  bounds: MapViewportBounds | null,
  blockedIds: string[],
  page: number,
  withCount: boolean
): Promise<{ rows: DatabaseMapPin[]; total: number | null }> {
  const response = await fetch(mapPinQuery(config, bounds, blockedIds, page).toString(), {
    headers: {
      apikey: config.apiKey,
      Authorization: `Bearer ${config.apiKey}`,
      ...(withCount ? { Prefer: 'count=exact' } : {}),
    },
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }

  return {
    rows: (await response.json()) as DatabaseMapPin[],
    total: withCount ? parseContentRangeTotal(response.headers.get('content-range')) : null,
  };
}

async function fetchMapPins(
  config: SupabaseConfig,
  bounds: MapViewportBounds | null,
  blockedIds: string[]
): Promise<DatabaseMapPin[]> {
  const first = await fetchMapPinPage(config, bounds, blockedIds, 0, true);
  if (first.rows.length < MAP_PIN_PAGE_SIZE) {
    return first.rows;
  }

  const pageCount = Math.min(
    MAP_PIN_MAX_PAGES,
    first.total != null
      ? Math.max(1, Math.ceil(first.total / MAP_PIN_PAGE_SIZE))
      : MAP_PIN_MAX_PAGES
  );

  if (first.total != null) {
    const rest = await Promise.all(
      Array.from({ length: pageCount - 1 }, (_, index) =>
        fetchMapPinPage(config, bounds, blockedIds, index + 1, false)
      )
    );
    return first.rows.concat(...rest.map((page) => page.rows));
  }

  const rows = [...first.rows];
  for (let page = 1; page < pageCount; page += 1) {
    const next = await fetchMapPinPage(config, bounds, blockedIds, page, false);
    rows.push(...next.rows);
    if (next.rows.length < MAP_PIN_PAGE_SIZE) {
      break;
    }
  }
  return rows;
}

async function fetchUserGeneratedSpotPoints(
  config: SupabaseConfig
): Promise<UserSpotPoint[]> {
  const points: UserSpotPoint[] = [];

  for (let page = 0; page < 4; page += 1) {
    const query = new URL(`${config.url}/rest/v1/spots`);
    query.searchParams.set('select', 'latitude,longitude');
    query.searchParams.set('kind', 'eq.street');
    query.searchParams.set('order', 'created_at.asc,id.asc');
    query.searchParams.set('limit', String(MAP_PIN_PAGE_SIZE));
    query.searchParams.set('offset', String(page * MAP_PIN_PAGE_SIZE));
    applyVisibleSpotFilter(query);

    const response = await fetch(query.toString(), {
      headers: {
        apikey: config.apiKey,
        Authorization: `Bearer ${config.apiKey}`,
      },
    });
    if (!response.ok) {
      throw new Error(await response.text());
    }

    const rows = (await response.json()) as Array<{
      latitude?: unknown;
      longitude?: unknown;
    }>;
    for (const row of rows) {
      if (
        typeof row.latitude === 'number' &&
        typeof row.longitude === 'number' &&
        Number.isFinite(row.latitude) &&
        Number.isFinite(row.longitude)
      ) {
        points.push({
          latitude: row.latitude,
          longitude: row.longitude,
        });
      }
    }

    if (rows.length < MAP_PIN_PAGE_SIZE) {
      break;
    }
  }

  return points;
}

async function getUserSpotHotspot(config: SupabaseConfig): Promise<Response> {
  try {
    const hotspot = densestUserSpotHotspot(
      await fetchUserGeneratedSpotPoints(config)
    );
    if (!hotspot) {
      return Response.json({ latitude: null, longitude: null, count: 0 });
    }
    return Response.json(hotspot);
  } catch (error) {
    console.error('Loading user spot hotspot failed:', error);
    return Response.json(
      { error: 'Couldn’t load the map start location right now.' },
      { status: 500 }
    );
  }
}

async function getSpotById(
  request: Request,
  config: SupabaseConfig,
  spotIdParam: string
): Promise<Response> {
  const idValidation = validateSpotId(spotIdParam);
  if (!idValidation.ok) {
    return Response.json({ error: idValidation.message }, { status: 400 });
  }

  try {
    const viewer = await resolveViewerAndBlocks(request, config);
    const query = new URL(`${config.url}/rest/v1/spots`);
    query.searchParams.set('id', `eq.${idValidation.value}`);
    query.searchParams.set('select', SPOT_SELECT_COLUMNS);
    query.searchParams.set('limit', '1');
    applyVisibleSpotFilter(query);
    applyBlockedUserFilter(query, 'created_by_user_id', viewer.blockedIds);

    const response = await fetch(query.toString(), {
      headers: {
        apikey: config.apiKey,
        Authorization: `Bearer ${config.apiKey}`,
      },
    });

    if (!response.ok) {
      throw new Error(await response.text());
    }

    const rows = (await response.json()) as DatabaseSpot[];
    const row = rows[0];
    if (!row) {
      return Response.json({ error: 'That spot no longer exists.' }, { status: 404 });
    }

    const [spot] = await mapSpotsForUser(config, [row], viewer.userId);
    return Response.json({ spot });
  } catch (error) {
    console.error('Loading spot failed:', error);
    return Response.json(
      { error: 'Couldn’t load this spot right now.' },
      { status: 500 }
    );
  }
}

async function getRecentSpots(
  request: Request,
  config: SupabaseConfig
): Promise<Response> {
  const url = new URL(request.url);
  const typeFilter = (url.searchParams.get('type') ?? '')
    .split(',')
    .map((type) => type.trim())
    .filter((type): type is (typeof VALID_SCHOOL_TYPES)[number] =>
      VALID_SCHOOL_TYPES.includes(type as (typeof VALID_SCHOOL_TYPES)[number])
    );

  try {
    const viewer = await resolveViewerAndBlocks(request, config);
    const query = new URL(`${config.url}/rest/v1/spots`);
    if (typeFilter.length > 0) {
      query.searchParams.set('select', RECENT_SPOT_SELECT_COLUMNS);
      query.searchParams.set('schools.type', `in.(${typeFilter.join(',')})`);
    } else {
      query.searchParams.set('select', SPOT_SELECT_COLUMNS);
    }
    const offset = parseOffset(url.searchParams.get('offset'));
    query.searchParams.set('order', 'created_at.desc,id.desc');
    query.searchParams.set('limit', String(HOME_SPOTS_PAGE_SIZE));
    if (offset > 0) {
      query.searchParams.set('offset', String(offset));
    }
    applyVisibleSpotFilter(query);
    applyRecentFeedSpotFilter(query);
    applyBlockedUserFilter(query, 'created_by_user_id', viewer.blockedIds);

    const response = await fetch(query.toString(), {
      headers: {
        apikey: config.apiKey,
        Authorization: `Bearer ${config.apiKey}`,
      },
    });

    if (!response.ok) {
      throw new Error(await response.text());
    }

    const rows = ((await response.json()) as DatabaseSpot[]).filter(
      isRecentFeedEligibleSpot
    );
    const page = sliceRankedFeedPage(rankFeedSpots(rows), 0);
    return Response.json({
      spots: await mapSpotsForUser(config, page, viewer.userId),
    });
  } catch (error) {
    console.error('Loading recent spots failed:', error);
    return Response.json(
      { error: 'Couldn’t load recent spots right now.' },
      { status: 500 }
    );
  }
}

/**
 * Lists the authenticated user's own spots (newest first). Ownership is derived
 * from the verified token, never from a client-supplied id.
 */
async function getMySpots(
  request: Request,
  config: SupabaseConfig
): Promise<Response> {
  const accessToken = readBearerToken(request);
  if (!accessToken) {
    return Response.json(
      { error: authUserMessage('missing') },
      { status: 401 }
    );
  }

  const auth = await resolveUserId(config, accessToken);
  if (!auth.ok) {
    const message = authUserMessage(auth.reason);
    return Response.json({ error: message }, { status: 401 });
  }

  try {
    const query = new URL(`${config.url}/rest/v1/spots`);
    query.searchParams.set('created_by_user_id', `eq.${auth.userId}`);
    query.searchParams.set('select', SPOT_SELECT_COLUMNS);
    query.searchParams.set('order', 'created_at.desc');
    applyVisibleSpotFilter(query);

    const response = await fetch(query.toString(), {
      headers: {
        apikey: config.apiKey,
        Authorization: `Bearer ${config.apiKey}`,
      },
    });

    if (!response.ok) {
      throw new Error(await response.text());
    }

    const rows = (await response.json()) as DatabaseSpot[];
    return Response.json({ spots: await mapSpotsForUser(config, rows, auth.userId) });
  } catch (error) {
    console.error('Loading your spots failed:', error);
    return Response.json(
      { error: 'Unable to load your spots right now.' },
      { status: 500 }
    );
  }
}

async function getCreatorSpots(
  request: Request,
  config: SupabaseConfig,
  creatorUserIdParam: string
): Promise<Response> {
  const creatorValidation = validateSpotId(creatorUserIdParam);
  if (!creatorValidation.ok) {
    return Response.json({ error: 'The user id is invalid.' }, { status: 400 });
  }

  const creatorUserId = creatorValidation.value;
  const url = new URL(request.url);

  try {
    const viewer = await resolveViewerAndBlocks(request, config);
    if (viewer.userId && viewer.userId !== creatorUserId) {
      try {
        const blocked = await hasBlockEitherWay(
          config,
          viewer.userId,
          creatorUserId
        );
        if (blocked) {
          return Response.json(
            { error: 'This profile isn’t available.' },
            { status: 403 }
          );
        }
      } catch (error) {
        console.error('Checking creator profile blocks failed:', error);
      }
    }

    const query = new URL(`${config.url}/rest/v1/spots`);
    query.searchParams.set('created_by_user_id', `eq.${creatorUserId}`);
    query.searchParams.set('select', SPOT_SELECT_COLUMNS);
    query.searchParams.set('order', 'created_at.desc,id.desc');
    query.searchParams.set('limit', String(PROFILE_SPOTS_PAGE_SIZE));
    applyVisibleSpotFilter(query);
    applyBlockedUserFilter(query, 'created_by_user_id', viewer.blockedIds);
    const offset = parseOffset(url.searchParams.get('offset'));
    if (offset > 0) {
      query.searchParams.set('offset', String(offset));
    }

    const response = await fetch(query.toString(), {
      headers: {
        apikey: config.apiKey,
        Authorization: `Bearer ${config.apiKey}`,
        Prefer: 'count=exact',
      },
    });

    if (!response.ok) {
      throw new Error(await response.text());
    }

    const rows = (await response.json()) as DatabaseSpot[];
    const total = Math.max(parseExactCount(response), offset + rows.length);
    return Response.json({
      spots: await mapSpotsForUser(config, rows, viewer.userId),
      total,
    });
  } catch (error) {
    console.error('Loading creator spots failed:', error);
    return Response.json(
      { error: 'Unable to load those spots right now.' },
      { status: 500 }
    );
  }
}

// --- POST /api/spots --------------------------------------------------------

async function resolveSchoolIdForLocation(
  config: SupabaseConfig,
  latitude: number,
  longitude: number,
  fallbackSchoolId: string
): Promise<string | null> {
  const origin = { latitude, longitude };

  try {
    const nearest = await fetchNearestSchool(config, origin);
    if (nearest?.id) {
      // Ignore the school the user had open. Pins belong to the closest
      // campus within NEAREST_SCHOOL_MAX_METERS only.
      return nearest.id;
    }
  } catch (error) {
    console.error('Resolving nearest school failed:', error);
  }

  // Never fall back to a campus the user had open if it is far from the pin
  // (that caused California spots to stick to Brown, etc.).
  if (fallbackSchoolId.length > 0) {
    try {
      const fallback = await fetchSchoolCoordinates(config, fallbackSchoolId);
      if (
        fallback &&
        schoolDistanceMeters(origin, fallback) <= NEAREST_SCHOOL_MAX_METERS
      ) {
        return fallbackSchoolId;
      }
    } catch (error) {
      console.error('Validating fallback school distance failed:', error);
    }
  }

  return null;
}

async function fetchSchoolCoordinates(
  config: SupabaseConfig,
  schoolId: string
): Promise<{ lat: number; lng: number } | null> {
  const query = new URL(`${config.url}/rest/v1/schools`);
  query.searchParams.set('id', `eq.${schoolId}`);
  query.searchParams.set('select', 'latitude,longitude');
  query.searchParams.set('limit', '1');

  const response = await fetch(query.toString(), {
    method: 'GET',
    headers: {
      apikey: config.apiKey,
      Authorization: `Bearer ${config.apiKey}`,
    },
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }

  const rows = (await response.json()) as Array<{
    latitude?: number;
    longitude?: number;
  }>;
  const latitude = rows[0]?.latitude;
  const longitude = rows[0]?.longitude;
  if (
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude)
  ) {
    return null;
  }

  return { lat: latitude, lng: longitude };
}

function normalizeSchoolState(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  return (
    parseClientUsStateCode(trimmed) ??
    normalizeUsStateCode(trimmed) ??
    trimmed.slice(0, 80)
  );
}

async function fetchSchoolPlace(
  config: SupabaseConfig,
  schoolId: string
): Promise<{ state: string | null; country: string | null }> {
  const query = new URL(`${config.url}/rest/v1/schools`);
  query.searchParams.set('id', `eq.${schoolId}`);
  query.searchParams.set('select', 'state,country');
  query.searchParams.set('limit', '1');

  const response = await fetch(query.toString(), {
    method: 'GET',
    headers: {
      apikey: config.apiKey,
      Authorization: `Bearer ${config.apiKey}`,
    },
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }

  const rows = (await response.json()) as Array<{
    state?: string | null;
    country?: string | null;
  }>;
  return {
    state: normalizeSchoolState(rows[0]?.state ?? null),
    country: normalizeSpotCountryCode({
      country: rows[0]?.country ?? null,
      isoCountryCode: rows[0]?.country ?? null,
    }),
  };
}

export async function POST(request: Request): Promise<Response> {
  const accessToken = readBearerToken(request);
  if (!accessToken) {
    return Response.json(
      { error: authUserMessage('missing') },
      { status: 401 }
    );
  }

  const config = getSupabaseConfig();
  if (!config) {
    return Response.json(
      { error: 'Spots database is not configured.' },
      { status: 500 }
    );
  }

  const auth = await resolveUserId(config, accessToken);
  if (!auth.ok) {
    const message = authUserMessage(auth.reason);
    return Response.json({ error: message }, { status: 401 });
  }

  let form: FormData;
  try {
    // Expo API routes run in a web-standard server runtime where formData()
    // returns a full FormData; the React Native global FormData type used by
    // the bundler omits get/getAll, so bridge through unknown (never `any`).
    form = (await request.formData()) as unknown as FormData;
  } catch {
    return Response.json(
      { error: 'The request body is malformed.' },
      { status: 400 }
    );
  }

  const bodyValidation = validatePostBody({
    schoolId: readTextField(form, 'schoolId'),
    name: readTextField(form, 'name'),
    description: readTextField(form, 'description'),
    latitude: readTextField(form, 'latitude'),
    longitude: readTextField(form, 'longitude'),
    city: readTextField(form, 'city'),
    state: readTextField(form, 'state'),
    country: readTextField(form, 'country'),
    isoCountryCode: readTextField(form, 'isoCountryCode'),
  });
  if (!bodyValidation.ok) {
    return Response.json({ error: bodyValidation.message }, { status: 400 });
  }

  const sanitizedImages = await readAndSanitizeImageParts(form, 'image');
  if (!sanitizedImages.ok) {
    return Response.json({ error: sanitizedImages.message }, { status: 400 });
  }

  const sanitizedThumbs = await readAndSanitizeImageParts(form, 'imageThumb');
  if (!sanitizedThumbs.ok) {
    return Response.json({ error: sanitizedThumbs.message }, { status: 400 });
  }
  if (
    sanitizedThumbs.value.length > 0 &&
    sanitizedThumbs.value.length !== sanitizedImages.value.length
  ) {
    return Response.json(
      { error: 'Thumb count must match image count.' },
      { status: 400 }
    );
  }

  const schoolId = await resolveSchoolIdForLocation(
    config,
    bodyValidation.value.latitude,
    bodyValidation.value.longitude,
    bodyValidation.value.schoolId
  );

  // No nearby campus: keep the pin as a place spot labeled by town/region.
  let placeCity = bodyValidation.value.city;
  let placeState = bodyValidation.value.state;
  if (!schoolId) {
    const placeLabel = formatSpotPlaceLabel({
      city: placeCity,
      region: placeState,
      country: bodyValidation.value.country,
    });
    if (!placeLabel) {
      return Response.json(
        {
          error:
            'Couldn’t resolve a town for this pin. Check your connection and try again.',
        },
        { status: 400 }
      );
    }
    if (!placeCity) {
      placeCity = placeLabel;
    }
  }

  let imageUrls: string[];
  try {
    imageUrls = await uploadImages(
      config,
      schoolId,
      sanitizedImages.value,
      sanitizedThumbs.value
    );
  } catch (error) {
    console.error('Uploading spot images failed:', error);
    return Response.json(
      { error: 'Unable to upload the spot images right now.' },
      { status: 500 }
    );
  }

  try {
    let resolvedState = placeState;
    let resolvedCountry = normalizeSpotCountryCode({
      country: bodyValidation.value.country,
      isoCountryCode: bodyValidation.value.isoCountryCode,
      state: placeState,
    });
    if (schoolId) {
      try {
        const schoolPlace = await fetchSchoolPlace(config, schoolId);
        if (!resolvedState) {
          resolvedState = schoolPlace.state;
        }
        if (schoolPlace.country) {
          resolvedCountry = schoolPlace.country;
        }
      } catch (error) {
        console.error('Resolving school place for spot failed:', error);
      }
    }

    const record = buildInsertRecord(
      {
        ...bodyValidation.value,
        schoolId,
        city: placeCity,
        state: placeState,
      },
      auth.userId,
      imageUrls,
      resolvedState,
      resolvedCountry
    );
    const insertUrl = new URL(`${config.url}/rest/v1/spots`);
    insertUrl.searchParams.set('select', SPOT_SELECT_COLUMNS);

    const response = await fetch(insertUrl.toString(), {
      method: 'POST',
      headers: {
        apikey: config.apiKey,
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      body: JSON.stringify(record),
    });

    if (!response.ok) {
      const message = await response.text();
      throw new Error(message);
    }

    const rows = (await response.json()) as DatabaseSpot[];
    const created = rows[0];
    if (!created) {
      throw new Error('Insert returned no representation.');
    }

    const createdId = created.id;
    const title = bodyValidation.value.name;
    const description = bodyValidation.value.description;
    const verdict = await finalizePendingSpotModeration(config, createdId, {
      title,
      description,
      imageUrls,
    });
    if (verdict && !verdict.approved) {
      return spotModerationRejectionResponse(verdict);
    }

    return Response.json({ spot: mapSpot(created) }, { status: 201 });
  } catch (error) {
    console.error('Creating spot failed:', error);
    return Response.json(
      { error: 'Couldn’t save this spot right now.' },
      { status: 500 }
    );
  }
}

// --- PATCH /api/spots?id=<spotId> -------------------------------------------

export async function PATCH(request: Request): Promise<Response> {
  const accessToken = readBearerToken(request);
  if (!accessToken) {
    return Response.json(
      { error: authUserMessage('missing') },
      { status: 401 }
    );
  }

  const config = getSupabaseConfig();
  if (!config) {
    return Response.json(
      { error: 'Spots database is not configured.' },
      { status: 500 }
    );
  }

  const idValidation = validateSpotId(new URL(request.url).searchParams.get('id'));
  if (!idValidation.ok) {
    return Response.json({ error: idValidation.message }, { status: 400 });
  }

  const auth = await resolveUserId(config, accessToken);
  if (!auth.ok) {
    const message = authUserMessage(auth.reason);
    return Response.json({ error: message }, { status: 401 });
  }

  let form: FormData;
  try {
    form = (await request.formData()) as unknown as FormData;
  } catch {
    return Response.json(
      { error: 'The request body is malformed.' },
      { status: 400 }
    );
  }

  const bodyValidation = validatePatchBody({
    name: readTextField(form, 'name'),
    description: readTextField(form, 'description'),
    latitude: readTextField(form, 'latitude'),
    longitude: readTextField(form, 'longitude'),
  });
  if (!bodyValidation.ok) {
    return Response.json({ error: bodyValidation.message }, { status: 400 });
  }

  // Authorize the write: the spot must exist and be owned by this user.
  let ownership: SpotOwnership;
  try {
    ownership = await fetchSpotOwnership(config, idValidation.value);
  } catch (error) {
    console.error('Loading spot ownership failed:', error);
    return Response.json(
      { error: 'Unable to update this spot right now.' },
      { status: 500 }
    );
  }

  if (!ownership.found || isHiddenSpotStatus(ownership.status)) {
    return Response.json({ error: 'That spot no longer exists.' }, { status: 404 });
  }
  if (ownership.ownerId !== auth.userId) {
    return Response.json(
      { error: 'You can only edit spots you created.' },
      { status: 403 }
    );
  }

  const sanitizedImages = await readAndSanitizeImageParts(form, 'image');
  if (!sanitizedImages.ok) {
    return Response.json({ error: sanitizedImages.message }, { status: 400 });
  }

  const sanitizedThumbs = await readAndSanitizeImageParts(form, 'imageThumb');
  if (!sanitizedThumbs.ok) {
    return Response.json({ error: sanitizedThumbs.message }, { status: 400 });
  }
  if (
    sanitizedThumbs.value.length > 0 &&
    sanitizedThumbs.value.length !== sanitizedImages.value.length
  ) {
    return Response.json(
      { error: 'Thumb count must match image count.' },
      { status: 400 }
    );
  }

  const imageOrderRaw = readTextField(form, 'imageOrder');
  let imageOrder: ImageOrderEntry[] | undefined;
  if (imageOrderRaw.length > 0) {
    const parsedOrder = parseImageOrder(imageOrderRaw);
    if (!parsedOrder.ok) {
      return Response.json({ error: parsedOrder.message }, { status: 400 });
    }
    const resolved = resolveImageOrder(
      parsedOrder.value,
      ownership.imageUrls,
      sanitizedImages.value.length
    );
    if (!resolved.ok) {
      return Response.json({ error: resolved.message }, { status: 400 });
    }
    imageOrder = parsedOrder.value;
  }

  let nextImageUrls = ownership.imageUrls;
  if (imageOrder || sanitizedImages.value.length > 0) {
    try {
      const uploadedUrls =
        sanitizedImages.value.length > 0
          ? await uploadImages(
              config,
              ownership.schoolId,
              sanitizedImages.value,
              sanitizedThumbs.value
            )
          : [];
      nextImageUrls = imageOrder
        ? imageOrder.map((entry) =>
            entry.kind === 'existing' ? entry.url : uploadedUrls[entry.index]
          )
        : uploadedUrls;
    } catch (error) {
      console.error('Uploading spot images failed:', error);
      return Response.json(
        { error: 'Unable to upload the spot images right now.' },
        { status: 500 }
      );
    }
  }

  const pendingEdit: PendingSpotEdit = {
    name: bodyValidation.value.name,
    description: bodyValidation.value.description,
    latitude: bodyValidation.value.latitude,
    longitude: bodyValidation.value.longitude,
    image_urls: nextImageUrls,
  };

  if (ownership.pendingEdit) {
    const orphans = unusedPendingImageUrls(
      ownership.pendingEdit.image_urls,
      ownership.imageUrls,
      nextImageUrls
    );
    if (orphans.length > 0) {
      try {
        await deleteStorageObjects(config, orphans);
      } catch (error) {
        console.error('Deleting superseded pending spot images failed:', error);
      }
    }
  }

  try {
    const updateUrl = new URL(`${config.url}/rest/v1/spots`);
    updateUrl.searchParams.set('id', `eq.${idValidation.value}`);
    updateUrl.searchParams.set('select', SPOT_SELECT_COLUMNS);

    const response = await fetch(updateUrl.toString(), {
      method: 'PATCH',
      headers: {
        apikey: config.apiKey,
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      body: JSON.stringify({ pending_edit: pendingEdit }),
    });

    if (!response.ok) {
      throw new Error(await response.text());
    }

    const rows = (await response.json()) as DatabaseSpot[];
    const updated = rows[0];
    if (!updated) {
      throw new Error('Update returned no representation.');
    }

    scheduleAfterResponse(() =>
      finalizePendingSpotEdit(config, idValidation.value, pendingEdit)
    );

    return Response.json({ spot: mapSpot(updated) });
  } catch (error) {
    console.error('Updating spot failed:', error);
    const uploadedOnly = unusedPendingImageUrls(
      nextImageUrls,
      ownership.imageUrls,
      ownership.imageUrls
    );
    if (uploadedOnly.length > 0) {
      try {
        await deleteStorageObjects(config, uploadedOnly);
      } catch (cleanupError) {
        console.error('Cleaning up uploaded pending spot images failed:', cleanupError);
      }
    }
    return Response.json(
      { error: 'Unable to update this spot right now.' },
      { status: 500 }
    );
  }
}

// --- DELETE /api/spots?id=<spotId> ------------------------------------------

export async function DELETE(request: Request): Promise<Response> {
  const accessToken = readBearerToken(request);
  if (!accessToken) {
    return Response.json(
      { error: authUserMessage('missing') },
      { status: 401 }
    );
  }

  const config = getSupabaseConfig();
  if (!config) {
    return Response.json(
      { error: 'Spots database is not configured.' },
      { status: 500 }
    );
  }

  const idValidation = validateSpotId(new URL(request.url).searchParams.get('id'));
  if (!idValidation.ok) {
    return Response.json({ error: idValidation.message }, { status: 400 });
  }

  const auth = await resolveUserId(config, accessToken);
  if (!auth.ok) {
    const message = authUserMessage(auth.reason);
    return Response.json({ error: message }, { status: 401 });
  }

  // Authorize the delete: the spot must exist and be owned by this user.
  let ownership: SpotOwnership;
  try {
    ownership = await fetchSpotOwnership(config, idValidation.value);
  } catch (error) {
    console.error('Loading spot ownership failed:', error);
    return Response.json(
      { error: 'Unable to delete this spot right now.' },
      { status: 500 }
    );
  }

  if (!ownership.found) {
    // Already gone — treat as success so the client can drop it locally.
    return Response.json({ success: true });
  }
  if (isRemovedSpotStatus(ownership.status)) {
    return Response.json({ error: 'That spot no longer exists.' }, { status: 404 });
  }
  if (ownership.ownerId !== auth.userId) {
    return Response.json(
      { error: 'You can only delete spots you created.' },
      { status: 403 }
    );
  }

  try {
    const restHeaders = {
      apikey: config.apiKey,
      Authorization: `Bearer ${config.apiKey}`,
      Prefer: 'return=minimal',
    };

    const feedbackUrl = new URL(`${config.url}/rest/v1/user_feedback`);
    feedbackUrl.searchParams.set('spot_id', `eq.${idValidation.value}`);
    const feedbackResponse = await fetch(feedbackUrl.toString(), {
      method: 'DELETE',
      headers: restHeaders,
    });
    if (!feedbackResponse.ok) {
      console.error(
        'Detaching spot feedback failed:',
        await feedbackResponse.text()
      );
    }

    // XP sync on DELETE inserts xp_events with the removed spot id and fails
    // the FK. Marking the pin removed first lets that trigger run while the
    // row still exists; the following DELETE then has nothing left to award.
    if (isPublicSpotStatus(ownership.status)) {
      const unapproveUrl = new URL(`${config.url}/rest/v1/spots`);
      unapproveUrl.searchParams.set('id', `eq.${idValidation.value}`);
      const unapproveResponse = await fetch(unapproveUrl.toString(), {
        method: 'PATCH',
        headers: {
          ...restHeaders,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status: HIDDEN_SPOT_STATUS }),
      });
      if (!unapproveResponse.ok) {
        throw new Error(await unapproveResponse.text());
      }
    }

    const deleteUrl = new URL(`${config.url}/rest/v1/spots`);
    deleteUrl.searchParams.set('id', `eq.${idValidation.value}`);

    const response = await fetch(deleteUrl.toString(), {
      method: 'DELETE',
      headers: restHeaders,
    });

    if (!response.ok) {
      throw new Error(await response.text());
    }

    try {
      await deleteStorageObjects(config, ownership.imageUrls);
    } catch (error) {
      console.error('Deleting spot images failed:', error);
    }

    return Response.json({ success: true });
  } catch (error) {
    console.error('Deleting spot failed:', error);
    return Response.json(
      { error: 'Unable to delete this spot right now.' },
      { status: 500 }
    );
  }
}
