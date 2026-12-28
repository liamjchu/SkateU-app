import type { MapViewportBounds } from './mapSpotsBounds';
import { capNewest, isRecord, parseSpots } from './readCache';
import type { Spot } from '../types/spot';

// Cap persisted map pins so AsyncStorage stays bounded.
export const MAP_SPOTS_CACHE_AREA_CAP = 3;
export const MAP_SPOTS_PER_AREA_CAP = 40000;

/** Fallback key when browsing without a focused campus. */
export const LAST_MAP_VIEWPORT_CACHE_KEY = '__last_viewport__';

export type CachedMapSpotsEntry = {
  spots: Spot[];
  fetchedAt: string;
  bounds: MapViewportBounds | null;
};

export type CachedMapSpotsBySchool = Record<string, CachedMapSpotsEntry>;

function readFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export function parseMapViewportBoundsValue(
  value: unknown
): MapViewportBounds | null {
  if (!isRecord(value)) {
    return null;
  }

  const minLat = readFiniteNumber(value.minLat);
  const maxLat = readFiniteNumber(value.maxLat);
  const minLng = readFiniteNumber(value.minLng);
  const maxLng = readFiniteNumber(value.maxLng);
  if (
    minLat === null ||
    maxLat === null ||
    minLng === null ||
    maxLng === null ||
    minLat > maxLat ||
    minLng > maxLng
  ) {
    return null;
  }

  return { minLat, maxLat, minLng, maxLng };
}

export function parseCachedMapSpotsEntry(
  value: unknown
): CachedMapSpotsEntry | null {
  if (!isRecord(value)) {
    return null;
  }

  const fetchedAt = readString(value.fetchedAt);
  if (fetchedAt === null || fetchedAt.length === 0) {
    return null;
  }

  return {
    spots: capNewest(parseSpots(value.spots), MAP_SPOTS_PER_AREA_CAP),
    fetchedAt,
    bounds: parseMapViewportBoundsValue(value.bounds),
  };
}

export function parseCachedMapSpotsBySchool(
  value: unknown
): CachedMapSpotsBySchool {
  if (!isRecord(value)) {
    return {};
  }

  const entries: Array<[string, CachedMapSpotsEntry]> = [];
  for (const [key, entryValue] of Object.entries(value)) {
    if (typeof key !== 'string' || key.length === 0) {
      continue;
    }
    const entry = parseCachedMapSpotsEntry(entryValue);
    if (!entry) {
      continue;
    }
    entries.push([key, entry]);
  }

  entries.sort((a, b) => b[1].fetchedAt.localeCompare(a[1].fetchedAt));
  return Object.fromEntries(entries.slice(0, MAP_SPOTS_CACHE_AREA_CAP));
}

/**
 * Insert/update a school (or viewport) cache entry and keep only the newest
 * `MAP_SPOTS_CACHE_AREA_CAP` areas by `fetchedAt`.
 */
export function upsertCachedMapSpotsBySchool(
  current: CachedMapSpotsBySchool,
  key: string,
  entry: CachedMapSpotsEntry
): CachedMapSpotsBySchool {
  if (key.length === 0) {
    return current;
  }

  const nextEntry: CachedMapSpotsEntry = {
    spots: capNewest(entry.spots, MAP_SPOTS_PER_AREA_CAP),
    fetchedAt: entry.fetchedAt,
    bounds: entry.bounds,
  };

  const merged: CachedMapSpotsBySchool = {
    ...current,
    [key]: nextEntry,
  };

  const sorted = Object.entries(merged).sort((a, b) =>
    b[1].fetchedAt.localeCompare(a[1].fetchedAt)
  );
  return Object.fromEntries(sorted.slice(0, MAP_SPOTS_CACHE_AREA_CAP));
}

/** Deduped spots from profile/feed lists that belong to a campus. */
export function seedSpotsForSchool(
  schoolId: string,
  lists: Array<readonly Spot[]>
): Spot[] {
  if (schoolId.length === 0) {
    return [];
  }

  const byId = new Map<string, Spot>();
  for (const list of lists) {
    for (const spot of list) {
      if (spot.schoolId !== schoolId) {
        continue;
      }
      if (!byId.has(spot.id)) {
        byId.set(spot.id, spot);
      }
    }
  }

  return capNewest([...byId.values()], MAP_SPOTS_PER_AREA_CAP);
}

export function boundsContainPoint(
  bounds: MapViewportBounds | null,
  latitude: number,
  longitude: number
): boolean {
  if (!bounds) {
    return false;
  }
  return (
    latitude >= bounds.minLat &&
    latitude <= bounds.maxLat &&
    longitude >= bounds.minLng &&
    longitude <= bounds.maxLng
  );
}

/**
 * Pick cached map pins. The map now loads every pin globally, so prefer the
 * last full pin list over a leftover per-school cache.
 */
export function pickCachedMapSpots(
  cache: CachedMapSpotsBySchool,
  options: {
    schoolId?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  } = {}
): { key: string; entry: CachedMapSpotsEntry } | null {
  const lastViewport = cache[LAST_MAP_VIEWPORT_CACHE_KEY];
  if (lastViewport && lastViewport.spots.length > 0) {
    return { key: LAST_MAP_VIEWPORT_CACHE_KEY, entry: lastViewport };
  }

  const schoolId = options.schoolId;
  if (schoolId && cache[schoolId]) {
    return { key: schoolId, entry: cache[schoolId] };
  }

  const lat = options.latitude;
  const lng = options.longitude;
  if (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng)
  ) {
    const containing = Object.entries(cache)
      .filter(([, entry]) => boundsContainPoint(entry.bounds, lat, lng))
      .sort((a, b) => b[1].fetchedAt.localeCompare(a[1].fetchedAt));
    if (containing[0]) {
      return { key: containing[0][0], entry: containing[0][1] };
    }
  }

  const newest = Object.entries(cache).sort((a, b) =>
    b[1].fetchedAt.localeCompare(a[1].fetchedAt)
  )[0];
  return newest ? { key: newest[0], entry: newest[1] } : null;
}
