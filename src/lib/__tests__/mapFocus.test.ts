import type { School } from '../../types/school';
import type { Spot } from '../../types/spot';
import {
    ADD_SPOT_NEAREST_SCHOOL_MAX_METERS,
    DEFAULT_MAP_CENTER,
    densestSchool,
    isUnsetMapCenter,
    MAP_EXPLORE_CHROME_CONTENT_HEIGHT,
    mapExploreChromeContentHeight,
    nearestSchool,
    nearestSchoolWithin,
    parseMapRouteFocus,
    resolveMapOpenFocus,
    schoolFromSpot,
} from '../mapFocus';

function makeSchool(
  id: string,
  numSpots: number,
  lat = 40,
  lng = -74
): School {
  return {
    id,
    name: `School ${id}`,
    lat,
    lng,
    city: 'New York',
    state: 'NY',
    country: 'US',
    numSpots,
  };
}

function makeSpot(overrides: Partial<Spot> = {}): Spot {
  return {
    id: 'spot-1',
    name: 'Ledge',
    description: '',
    latitude: 41.82,
    longitude: -71.4,
    imageUris: [],
    city: 'Providence',
    state: 'RI',
    kind: 'street',
    schoolName: 'Brown',
    schoolId: 'brown',
    creatorUsername: null,
    creatorAvatarUrl: null,
    createdAt: '',
    updatedAt: '',
    ...overrides,
  };
}

describe('MAP_EXPLORE_CHROME_CONTENT_HEIGHT', () => {
  it('leaves room for the search pill', () => {
    expect(MAP_EXPLORE_CHROME_CONTENT_HEIGHT).toBe(56);
    expect(mapExploreChromeContentHeight(1)).toBe(56);
  });
});

describe('densestSchool', () => {
  it('returns null for an empty catalog', () => {
    expect(densestSchool([])).toBeNull();
  });

  it('picks the school with the most spots and breaks ties by id', () => {
    expect(
      densestSchool([
        makeSchool('b', 4),
        makeSchool('a', 9),
        makeSchool('c', 9),
      ])?.id
    ).toBe('a');
  });
});

describe('resolveMapOpenFocus', () => {
  const waiting = {
    hasUserChosenFocus: false,
    appliedInitialFocus: false,
    appliedFallbackFocus: false,
    userLatitude: null,
    userLongitude: null,
    locationStatus: 'requesting' as const,
    fallbackReady: true,
    gpsWaitExpired: false,
  };

  it('waits for GPS instead of opening on the Brown fallback', () => {
    expect(resolveMapOpenFocus(waiting)).toEqual({ action: 'wait' });
  });

  it('opens on the user location when a GPS fix is ready', () => {
    expect(
      resolveMapOpenFocus({
        ...waiting,
        userLatitude: 37.77,
        userLongitude: -122.42,
        locationStatus: 'ready',
      })
    ).toEqual({
      action: 'gps',
      latitude: 37.77,
      longitude: -122.42,
    });
  });

  it('lets a late GPS fix replace the densest-campus fallback', () => {
    expect(
      resolveMapOpenFocus({
        ...waiting,
        appliedInitialFocus: true,
        appliedFallbackFocus: true,
        userLatitude: 37.77,
        userLongitude: -122.42,
        locationStatus: 'ready',
      })
    ).toEqual({
      action: 'gps',
      latitude: 37.77,
      longitude: -122.42,
    });
  });

  it('falls back only after location is denied or the GPS wait expires', () => {
    expect(
      resolveMapOpenFocus({
        ...waiting,
        locationStatus: 'denied',
      })
    ).toEqual({ action: 'fallback' });
    expect(
      resolveMapOpenFocus({
        ...waiting,
        gpsWaitExpired: true,
      })
    ).toEqual({ action: 'fallback' });
  });

  it('keeps waiting for a hotspot after location is denied', () => {
    expect(
      resolveMapOpenFocus({
        ...waiting,
        locationStatus: 'denied',
        fallbackReady: false,
      })
    ).toEqual({ action: 'wait' });
  });
});

describe('isUnsetMapCenter', () => {
  it('detects the bootstrap Brown placeholder only', () => {
    expect(
      isUnsetMapCenter(
        DEFAULT_MAP_CENTER.latitude,
        DEFAULT_MAP_CENTER.longitude
      )
    ).toBe(true);
    // Real Brown campus coords from schools.lat/lng differ from the placeholder.
    expect(isUnsetMapCenter(41.82617, -71.40385)).toBe(false);
    expect(isUnsetMapCenter(33.725, -117.989)).toBe(false);
  });
});

describe('nearestSchool', () => {
  it('returns the geographically closest school with no radius cap', () => {
    const origin = { latitude: 40, longitude: -74 };
    expect(
      nearestSchool(
        [makeSchool('far', 1, 0, 0), makeSchool('near', 1, 40.01, -74)],
        origin
      )?.id
    ).toBe('near');
  });
});

describe('nearestSchoolWithin', () => {
  it('returns the closest school inside the radius', () => {
    const origin = { latitude: 40, longitude: -74 };
    expect(
      nearestSchoolWithin(
        [makeSchool('far', 1, 41, -74), makeSchool('near', 1, 40.01, -74)],
        origin
      )?.id
    ).toBe('near');
  });

  it('returns null when nothing is close enough', () => {
    expect(
      nearestSchoolWithin(
        [makeSchool('far', 1, 0, 0)],
        { latitude: 40, longitude: -74 },
        ADD_SPOT_NEAREST_SCHOOL_MAX_METERS
      )
    ).toBeNull();
  });
});

describe('parseMapRouteFocus', () => {
  it('builds a campus focus from school params', () => {
    const parsed = parseMapRouteFocus(
      {
        schoolId: 'brown',
        schoolName: 'Brown',
        schoolCity: 'Providence',
        schoolState: 'RI',
        lat: '41.82',
        lng: '-71.4',
        spotId: 'spot-1',
      },
      []
    );

    expect(parsed?.school?.id).toBe('brown');
    expect(parsed?.latitude).toBe(41.82);
    expect(parsed?.spotId).toBe('spot-1');
  });

  it('ignores leftover coordinates when no school or spot is present', () => {
    expect(
      parseMapRouteFocus({ lat: '41.82', lng: '-71.4' }, [])
    ).toBeNull();
  });

  it('keeps a spot-only deep link on default coordinates', () => {
    const parsed = parseMapRouteFocus({ spotId: 'spot-1' }, []);
    expect(parsed).toEqual({
      school: null,
      latitude: DEFAULT_MAP_CENTER.latitude,
      longitude: DEFAULT_MAP_CENTER.longitude,
      spotId: 'spot-1',
    });
  });
});

describe('schoolFromSpot', () => {
  it('returns null when a spot has no campus', () => {
    expect(schoolFromSpot(makeSpot({ schoolId: undefined }))).toBeNull();
  });

  it('copies campus fields from the spot', () => {
    expect(schoolFromSpot(makeSpot())?.id).toBe('brown');
  });
});
