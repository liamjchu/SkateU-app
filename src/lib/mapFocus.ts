import type { School } from '../types/school';
import type { Spot } from '../types/spot';
import { getApiUrl } from './api';
import {
  NEAREST_SCHOOL_MAX_METERS,
  schoolDistanceMeters,
  sortSchoolsByDistance,
  type NearbyOrigin,
} from './nearbySchools';
import { parseSchools } from './readCache';
import type { UserSpotHotspot } from './userSpotHotspot';

export const DEFAULT_MAP_CENTER = {
  latitude: 41.8268,
  longitude: -71.4010,
} as const;

/**
 * True when coords are still the app bootstrap default (Brown-area placeholder),
 * not a real campus camera center from school.lat/lng. Spots saved here were
 * mislabeled as Brown (e.g. "Super pawn bank").
 */
export function isUnsetMapCenter(
  latitude: number,
  longitude: number
): boolean {
  return (
    Math.abs(latitude - DEFAULT_MAP_CENTER.latitude) < 1e-9 &&
    Math.abs(longitude - DEFAULT_MAP_CENTER.longitude) < 1e-9
  );
}

export type MapOpenLocationStatus =
  | 'idle'
  | 'requesting'
  | 'ready'
  | 'denied'
  | 'unavailable';

export type MapOpenFocusDecision =
  | { action: 'keep' }
  | { action: 'wait' }
  | { action: 'gps'; latitude: number; longitude: number }
  | { action: 'fallback' };

/** How long the map may sit on the Brown bootstrap while GPS starts. */
export const MAP_GPS_WAIT_MS = 4000;

/**
 * Picks the first camera for the explore map. GPS wins over the densest-campus
 * fallback, and a late GPS fix can still replace that fallback.
 */
export function resolveMapOpenFocus(input: {
  hasUserChosenFocus: boolean;
  appliedInitialFocus: boolean;
  appliedFallbackFocus: boolean;
  userLatitude: number | null;
  userLongitude: number | null;
  locationStatus: MapOpenLocationStatus;
  fallbackReady: boolean;
  gpsWaitExpired: boolean;
}): MapOpenFocusDecision {
  const userLatitude = input.userLatitude;
  const userLongitude = input.userLongitude;
  const hasGps =
    userLatitude != null &&
    userLongitude != null &&
    Number.isFinite(userLatitude) &&
    Number.isFinite(userLongitude);

  if (input.hasUserChosenFocus) {
    return { action: 'keep' };
  }

  if (
    hasGps &&
    userLatitude != null &&
    userLongitude != null &&
    (!input.appliedInitialFocus || input.appliedFallbackFocus)
  ) {
    return {
      action: 'gps',
      latitude: userLatitude,
      longitude: userLongitude,
    };
  }

  if (input.appliedInitialFocus) {
    return { action: 'keep' };
  }

  // Location is on: keep waiting for a fix instead of jumping to the hotspot.
  if (
    input.locationStatus === 'idle' ||
    input.locationStatus === 'requesting'
  ) {
    if (!input.gpsWaitExpired) {
      return { action: 'wait' };
    }
  }

  if (!input.fallbackReady) {
    return { action: 'wait' };
  }

  return { action: 'fallback' };
}

export async function fetchUserSpotHotspotClient(): Promise<UserSpotHotspot | null> {
  const response = await fetch(getApiUrl('/api/spots?hotspot=1'));
  if (!response.ok) {
    return null;
  }

  const body = (await response.json()) as {
    latitude?: unknown;
    longitude?: unknown;
    count?: unknown;
  };
  const latitude = typeof body.latitude === 'number' ? body.latitude : Number.NaN;
  const longitude =
    typeof body.longitude === 'number' ? body.longitude : Number.NaN;
  const count = typeof body.count === 'number' ? body.count : 0;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || count <= 0) {
    return null;
  }

  return { latitude, longitude, count };
}

/** @deprecated Prefer NEAREST_SCHOOL_MAX_METERS from nearbySchools. */
export const ADD_SPOT_NEAREST_SCHOOL_MAX_METERS = NEAREST_SCHOOL_MAX_METERS;

/** Search pill below the safe area. Offsets banners and camera padding. */
export const MAP_EXPLORE_CHROME_CONTENT_HEIGHT = 56;

export function mapExploreChromeContentHeight(fontScale = 1): number {
  const scale = Math.min(Math.max(fontScale, 1), 2.2);
  return Math.round(MAP_EXPLORE_CHROME_CONTENT_HEIGHT * (0.35 + 0.65 * scale));
}

export function firstSearchParam(
  value: string | string[] | undefined
): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }

  if (typeof value === 'string' && value.length > 0) {
    return value;
  }

  return undefined;
}

export function densestSchool(schools: School[]): School | null {
  if (schools.length === 0) {
    return null;
  }

  return schools.reduce((best, school) => {
    if (school.numSpots !== best.numSpots) {
      return school.numSpots > best.numSpots ? school : best;
    }

    return school.id.localeCompare(best.id) < 0 ? school : best;
  });
}

export function nearestSchool(
  schools: School[],
  origin: NearbyOrigin
): School | null {
  return sortSchoolsByDistance(origin, schools)[0] ?? null;
}

export async function fetchNearestSchoolClient(
  latitude: number,
  longitude: number
): Promise<School | null> {
  const response = await fetch(
    getApiUrl(
      `/api/schools?nearest=1&lat=${encodeURIComponent(String(latitude))}&lng=${encodeURIComponent(String(longitude))}`
    )
  );
  if (!response.ok) {
    return null;
  }

  const body = (await response.json()) as { schools?: unknown };
  return parseSchools(body.schools)[0] ?? null;
}

export function nearestSchoolWithin(
  schools: School[],
  origin: NearbyOrigin,
  maxMeters: number = ADD_SPOT_NEAREST_SCHOOL_MAX_METERS
): School | null {
  const nearest = sortSchoolsByDistance(origin, schools)[0];
  if (!nearest) {
    return null;
  }

  if (schoolDistanceMeters(origin, nearest) > maxMeters) {
    return null;
  }

  return nearest;
}

export type ParsedMapFocus = {
  school: School | null;
  latitude: number;
  longitude: number;
  spotId: string | null;
};

export function parseMapRouteFocus(
  params: Record<string, string | string[] | undefined>,
  catalog: School[]
): ParsedMapFocus | null {
  const schoolId = firstSearchParam(params.schoolId);
  const schoolName = firstSearchParam(params.schoolName);
  const spotId = firstSearchParam(params.spotId) ?? null;
  const latRaw = firstSearchParam(params.lat);
  const lngRaw = firstSearchParam(params.lng);
  const lat = latRaw != null ? Number(latRaw) : Number.NaN;
  const lng = lngRaw != null ? Number(lngRaw) : Number.NaN;
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);
  const schoolNumSpots = Number(firstSearchParam(params.schoolNumSpots) ?? '0');

  if (schoolId && schoolName) {
    const savedSchool = catalog.find((school) => school.id === schoolId);

    return {
      school: {
        id: schoolId,
        name: schoolName,
        lat: savedSchool?.lat ?? (hasCoords ? lat : DEFAULT_MAP_CENTER.latitude),
        lng: savedSchool?.lng ?? (hasCoords ? lng : DEFAULT_MAP_CENTER.longitude),
        city: savedSchool?.city ?? firstSearchParam(params.schoolCity) ?? '',
        state: savedSchool?.state ?? firstSearchParam(params.schoolState) ?? '',
        country:
          savedSchool?.country ??
          firstSearchParam(params.schoolCountry)?.toUpperCase() ??
          'US',
        numSpots:
          savedSchool?.numSpots ??
          (Number.isFinite(schoolNumSpots) ? schoolNumSpots : 0),
        type: savedSchool?.type,
      },
      latitude: hasCoords
        ? lat
        : (savedSchool?.lat ?? DEFAULT_MAP_CENTER.latitude),
      longitude: hasCoords
        ? lng
        : (savedSchool?.lng ?? DEFAULT_MAP_CENTER.longitude),
      spotId,
    };
  }

  if (!spotId) {
    return null;
  }

  if (hasCoords) {
    return {
      school: null,
      latitude: lat,
      longitude: lng,
      spotId,
    };
  }

  return {
    school: null,
    latitude: DEFAULT_MAP_CENTER.latitude,
    longitude: DEFAULT_MAP_CENTER.longitude,
    spotId,
  };
}

export function schoolToMapParams(school: School): Record<string, string> {
  return {
    lat: school.lat.toString(),
    lng: school.lng.toString(),
    schoolId: school.id,
    schoolName: school.name,
    schoolCity: school.city,
    schoolState: school.state,
    schoolCountry: school.country || 'US',
    schoolNumSpots: school.numSpots.toString(),
  };
}

export function schoolFromSpot(spot: Spot): School | null {
  if (!spot.schoolId) {
    return null;
  }

  return {
    id: spot.schoolId,
    name: spot.schoolName || 'Campus map',
    lat: spot.latitude,
    lng: spot.longitude,
    city: spot.city,
    state: spot.state,
    country: 'US',
    numSpots: 0,
  };
}

export function spotToMapParams(spot: Spot): Record<string, string> {
  const params: Record<string, string> = {
    lat: spot.latitude.toString(),
    lng: spot.longitude.toString(),
    spotId: spot.id,
  };

  if (spot.schoolId) {
    params.schoolId = spot.schoolId;
  }
  if (spot.schoolName) {
    params.schoolName = spot.schoolName;
  }
  if (spot.city) {
    params.schoolCity = spot.city;
  }
  if (spot.state) {
    params.schoolState = spot.state;
  }

  return params;
}

export function buildFlyToCampusJavascript(
  latitude: number,
  longitude: number
): string {
  return `if (typeof window.flyToCampus === 'function') { window.flyToCampus(${latitude}, ${longitude}); } true;`;
}

export function buildSetCampusCenterJavascript(
  latitude: number,
  longitude: number
): string {
  return `if (typeof window.setCampusCenter === 'function') { window.setCampusCenter(${latitude}, ${longitude}); } true;`;
}
