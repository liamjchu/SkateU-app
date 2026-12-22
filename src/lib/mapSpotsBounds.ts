import {
  MAX_LATITUDE,
  MAX_LONGITUDE,
  type NearbyBoundingBox,
} from './nearbySchools';

/** Max pins returned for one map viewport query. */
export const MAP_VIEWPORT_SPOTS_LIMIT = 400;

/**
 * Larger than a metro search. Android WebViews sometimes report the whole
 * globe before the map has a size; that must not count as a search.
 */
export const MAX_SEARCH_LAT_SPAN = 4;
export const MAX_SEARCH_LNG_SPAN = 6;

/** How far the camera must move (as a fraction of the loaded span) before offering Search this area. */
export const SEARCH_AREA_MOVE_FRACTION = 0.28;

export type MapViewportBounds = NearbyBoundingBox;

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

/**
 * Keep a reported camera box when it is a real view. Otherwise build a city
 * box around the center so a globe-sized Android getBounds() cannot load
 * every pin.
 */
export function viewportForCamera(
  reported: MapViewportBounds | null,
  latitude: number,
  longitude: number
): MapViewportBounds | null {
  if (reported && isSearchableViewport(reported)) {
    return reported;
  }
  return approximateViewportBoundsFromCenter(latitude, longitude, 0.035);
}

/** PostgREST `and=(...)` filter for a latitude/longitude box. */
export function mapViewportBoundsFilter(box: MapViewportBounds): string {
  const round = (value: number) => value.toFixed(6);
  return `(latitude.gte.${round(box.minLat)},latitude.lte.${round(
    box.maxLat
  )},longitude.gte.${round(box.minLng)},longitude.lte.${round(box.maxLng)})`;
}

export function boundsQueryString(box: MapViewportBounds): string {
  const round = (value: number) => value.toFixed(6);
  return [
    `minLat=${round(box.minLat)}`,
    `maxLat=${round(box.maxLat)}`,
    `minLng=${round(box.minLng)}`,
    `maxLng=${round(box.maxLng)}`,
  ].join('&');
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
