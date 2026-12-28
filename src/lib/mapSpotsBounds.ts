import {
  MAX_LATITUDE,
  MAX_LONGITUDE,
  type NearbyBoundingBox,
} from './nearbySchools';

/** Max full spot records returned for older viewport clients. */
export const MAP_VIEWPORT_SPOTS_LIMIT = 400;

/** Page size for lean map-pin queries. Matches the usual PostgREST max-rows. */
export const MAP_PIN_PAGE_SIZE = 1000;

/** Safety cap so one full-map load cannot page forever. ~40k pins. */
export const MAP_PIN_MAX_PAGES = 40;

/**
 * Larger than a metro search. Android WebViews sometimes report the whole
 * globe before the map has a size; that must not count as a search.
 */
export const MAX_SEARCH_LAT_SPAN = 4;
export const MAX_SEARCH_LNG_SPAN = 6;

/**
 * Anything bigger than a large region is treated as a broken globe report,
 * not as a camera the user is actually looking at.
 */
export const GLOBE_LAT_SPAN = 20;
export const GLOBE_LNG_SPAN = 30;

/** How far the camera must move (as a fraction of the loaded span) before offering Search this area. */
export const SEARCH_AREA_MOVE_FRACTION = 0.28;

export type MapViewportBounds = NearbyBoundingBox;

export function mapViewportBoundsNearlyEqual(
  left: MapViewportBounds | null,
  right: MapViewportBounds | null,
  epsilon = 0.00001
): boolean {
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }

  return (
    Math.abs(left.minLat - right.minLat) <= epsilon &&
    Math.abs(left.maxLat - right.maxLat) <= epsilon &&
    Math.abs(left.minLng - right.minLng) <= epsilon &&
    Math.abs(left.maxLng - right.maxLng) <= epsilon
  );
}

function parseCoord(
  raw: string | null,
  maxAbsolute: number
): number | null {
  if (raw === null || raw.trim().length === 0) {
    return null;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || Math.abs(value) > maxAbsolute) {
    return null;
  }
  return value;
}

/**
 * Parse viewport bounds from query params. Returns null when any corner is
 * missing or invalid, or when the box is inverted / empty.
 */
export function parseMapViewportBounds(
  params: URLSearchParams
): MapViewportBounds | null {
  const minLat = parseCoord(params.get('minLat'), MAX_LATITUDE);
  const maxLat = parseCoord(params.get('maxLat'), MAX_LATITUDE);
  const minLng = parseCoord(params.get('minLng'), MAX_LONGITUDE);
  const maxLng = parseCoord(params.get('maxLng'), MAX_LONGITUDE);

  if (
    minLat === null ||
    maxLat === null ||
    minLng === null ||
    maxLng === null
  ) {
    return null;
  }

  if (minLat > maxLat || minLng > maxLng) {
    return null;
  }

  return { minLat, maxLat, minLng, maxLng };
}

/** True when the box is a real camera view, not a continent or the globe. */
export function isSearchableViewport(box: MapViewportBounds): boolean {
  const latSpan = box.maxLat - box.minLat;
  const lngSpan = box.maxLng - box.minLng;
  return (
    latSpan > 0 &&
    lngSpan > 0 &&
    latSpan <= MAX_SEARCH_LAT_SPAN &&
    lngSpan <= MAX_SEARCH_LNG_SPAN
  );
}

/** True when getBounds() looks like the whole world, not a real camera. */
export function isGlobeViewport(box: MapViewportBounds): boolean {
  const latSpan = box.maxLat - box.minLat;
  const lngSpan = box.maxLng - box.minLng;
  return latSpan > GLOBE_LAT_SPAN || lngSpan > GLOBE_LNG_SPAN;
}

function clampSpanAroundCenter(
  min: number,
  max: number,
  maxSpan: number,
  worldMin: number,
  worldMax: number
): { min: number; max: number } {
  const span = Math.min(Math.max(max - min, 0), maxSpan);
  const center = (min + max) / 2;
  let nextMin = center - span / 2;
  let nextMax = center + span / 2;
  if (nextMin < worldMin) {
    nextMax += worldMin - nextMin;
    nextMin = worldMin;
  }
  if (nextMax > worldMax) {
    nextMin -= nextMax - worldMax;
    nextMax = worldMax;
  }
  return {
    min: Math.max(nextMin, worldMin),
    max: Math.min(nextMax, worldMax),
  };
}

/**
 * Shrink a camera box to the max searchable span, keeping the same center.
 * Used when the user is zoomed out past one search, and when padding would
 * otherwise push a valid camera over the API cap.
 */
export function clampViewportToMaxSearch(
  box: MapViewportBounds
): MapViewportBounds {
  const lat = clampSpanAroundCenter(
    box.minLat,
    box.maxLat,
    MAX_SEARCH_LAT_SPAN,
    -MAX_LATITUDE,
    MAX_LATITUDE
  );
  const lng = clampSpanAroundCenter(
    box.minLng,
    box.maxLng,
    MAX_SEARCH_LNG_SPAN,
    -MAX_LONGITUDE,
    MAX_LONGITUDE
  );
  return {
    minLat: lat.min,
    maxLat: lat.max,
    minLng: lng.min,
    maxLng: lng.max,
  };
}

/**
 * Keep a reported camera box when it is a real view. A zoomed-out regional
 * box is clamped to the search max. A globe-sized Android getBounds() falls
 * back to a city box so we never load every pin.
 */
export function viewportForCamera(
  reported: MapViewportBounds | null,
  latitude: number,
  longitude: number
): MapViewportBounds | null {
  if (reported && isSearchableViewport(reported)) {
    return reported;
  }
  if (
    reported &&
    reported.minLat <= reported.maxLat &&
    reported.minLng <= reported.maxLng &&
    !isGlobeViewport(reported)
  ) {
    return clampViewportToMaxSearch(reported);
  }
  return approximateViewportBoundsFromCenter(latitude, longitude, 0.035);
}

/**
 * Camera box to query: pad for edge pins, then clamp so a padded metro view
 * is still a legal search instead of an empty API rejection.
 */
export function queryBoundsForSearch(
  camera: MapViewportBounds
): MapViewportBounds {
  const searchableCamera = isSearchableViewport(camera)
    ? camera
    : clampViewportToMaxSearch(camera);
  const padded = padMapViewportBounds(searchableCamera);
  return isSearchableViewport(padded)
    ? padded
    : clampViewportToMaxSearch(padded);
}

/** PostgREST `and=(...)` filter for a latitude/longitude box. */
export function mapViewportBoundsFilter(box: MapViewportBounds): string {
  const round = (value: number) => value.toFixed(6);
  return `(latitude.gte.${round(box.minLat)},latitude.lte.${round(
    box.maxLat
  )},longitude.gte.${round(box.minLng)},longitude.lte.${round(box.maxLng)})`;
}

export function boundsQueryString(
  box: MapViewportBounds,
  options?: { mapPins?: boolean }
): string {
  const round = (value: number) => value.toFixed(6);
  const parts = [
    `minLat=${round(box.minLat)}`,
    `maxLat=${round(box.maxLat)}`,
    `minLng=${round(box.minLng)}`,
    `maxLng=${round(box.maxLng)}`,
  ];
  if (options?.mapPins) {
    parts.push('fields=map');
  }
  return parts.join('&');
}

/**
 * Expand a viewport slightly so pins near the edge are not clipped, and so a
 * tiny camera jitter does not immediately show Search this area.
 */
export function padMapViewportBounds(
  box: MapViewportBounds,
  padFraction: number = 0.08
): MapViewportBounds {
  const latPad = Math.max((box.maxLat - box.minLat) * padFraction, 0.002);
  const lngPad = Math.max((box.maxLng - box.minLng) * padFraction, 0.002);
  return {
    minLat: Math.max(box.minLat - latPad, -MAX_LATITUDE),
    maxLat: Math.min(box.maxLat + latPad, MAX_LATITUDE),
    minLng: Math.max(box.minLng - lngPad, -MAX_LONGITUDE),
    maxLng: Math.min(box.maxLng + lngPad, MAX_LONGITUDE),
  };
}

/**
 * Approximate a viewport box from a camera center when MapLibre did not
 * report getBounds() (some Android WebViews). ~DEFAULT_MAP_ZOOM city scale.
 */
export function approximateViewportBoundsFromCenter(
  latitude: number,
  longitude: number,
  halfSpanDegrees: number = 0.02
): MapViewportBounds | null {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return null;
  }
  if (
    Math.abs(latitude) > MAX_LATITUDE ||
    Math.abs(longitude) > MAX_LONGITUDE
  ) {
    return null;
  }

  const latSpan = Math.max(halfSpanDegrees, 0.002);
  const lngSpan = Math.max(
    halfSpanDegrees / Math.max(Math.cos((latitude * Math.PI) / 180), 0.2),
    0.002
  );

  return {
    minLat: Math.max(latitude - latSpan, -MAX_LATITUDE),
    maxLat: Math.min(latitude + latSpan, MAX_LATITUDE),
    minLng: Math.max(longitude - lngSpan, -MAX_LONGITUDE),
    maxLng: Math.min(longitude + lngSpan, MAX_LONGITUDE),
  };
}

/**
 * True when the camera has moved enough from the last searched bounds that
 * Google Maps would show "Search this area".
 */
export function shouldOfferSearchThisArea(
  loaded: MapViewportBounds | null,
  current: MapViewportBounds | null,
  moveFraction: number = SEARCH_AREA_MOVE_FRACTION
): boolean {
  if (!current) {
    return false;
  }
  if (!loaded) {
    return true;
  }

  const loadedLatSpan = Math.max(loaded.maxLat - loaded.minLat, 1e-6);
  const loadedLngSpan = Math.max(loaded.maxLng - loaded.minLng, 1e-6);
  const loadedLatCenter = (loaded.minLat + loaded.maxLat) / 2;
  const loadedLngCenter = (loaded.minLng + loaded.maxLng) / 2;
  const currentLatCenter = (current.minLat + current.maxLat) / 2;
  const currentLngCenter = (current.minLng + current.maxLng) / 2;

  const centerMoved =
    Math.abs(currentLatCenter - loadedLatCenter) >=
      loadedLatSpan * moveFraction ||
    Math.abs(currentLngCenter - loadedLngCenter) >=
      loadedLngSpan * moveFraction;

  const currentLatSpan = Math.max(current.maxLat - current.minLat, 1e-6);
  const currentLngSpan = Math.max(current.maxLng - current.minLng, 1e-6);
  const zoomChanged =
    currentLatSpan / loadedLatSpan >= 1.6 ||
    loadedLatSpan / currentLatSpan >= 1.6 ||
    currentLngSpan / loadedLngSpan >= 1.6 ||
    loadedLngSpan / currentLngSpan >= 1.6;

  return centerMoved || zoomChanged;
}
