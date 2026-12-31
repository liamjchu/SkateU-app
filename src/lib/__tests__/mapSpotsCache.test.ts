import {
  LAST_MAP_VIEWPORT_CACHE_KEY,
  MAP_SPOTS_CACHE_AREA_CAP,
  MAP_SPOTS_PER_AREA_CAP,
  parseCachedMapSpotsBySchool,
  parseCachedMapSpotsEntry,
  parseMapViewportBoundsValue,
  pickCachedMapSpots,
  seedSpotsForSchool,
  upsertCachedMapSpotsBySchool,
} from '../mapSpotsCache';
import type { Spot } from '../../types/spot';

function makeSpot(overrides: Partial<Spot> & { id: string }): Spot {
  return {
    name: 'Ledge',
    description: 'Granite',
    latitude: 40,
    longitude: -105,
    imageUris: [],
    city: 'Boulder',
    state: 'CO',
    kind: 'street',
    schoolName: 'CU',
    schoolId: 'school-1',
    creatorUsername: null,
    creatorAvatarUrl: null,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const bounds = {
  minLat: 39,
  maxLat: 41,
  minLng: -106,
  maxLng: -104,
};

describe('mapSpotsCache parsers', () => {
  it('parses bounds and rejects inverted boxes', () => {
    expect(parseMapViewportBoundsValue(bounds)).toEqual(bounds);
    expect(
      parseMapViewportBoundsValue({ ...bounds, minLat: 50, maxLat: 40 })
    ).toBeNull();
    expect(parseMapViewportBoundsValue(null)).toBeNull();
  });

  it('parses cache entries and caps spot lists', () => {
    const spots = Array.from({ length: MAP_SPOTS_PER_AREA_CAP + 5 }, (_, i) =>
      makeSpot({ id: `spot-${i}` })
    );
    const entry = parseCachedMapSpotsEntry({
      spots,
      fetchedAt: '2026-03-01T00:00:00.000Z',
      bounds,
    });
    expect(entry?.spots).toHaveLength(MAP_SPOTS_PER_AREA_CAP);
    expect(entry?.bounds).toEqual(bounds);
    expect(parseCachedMapSpotsEntry({ fetchedAt: '' })).toBeNull();
    expect(
      parseCachedMapSpotsEntry({
        spots: [makeSpot({ id: 'world' })],
        fetchedAt: '2026-03-01T00:00:00.000Z',
        bounds: null,
      })
    ).toBeNull();
  });

  it('keeps only the newest areas when parsing', () => {
    const raw: Record<string, unknown> = {};
    for (let i = 0; i < MAP_SPOTS_CACHE_AREA_CAP + 2; i += 1) {
      raw[`school-${i}`] = {
        spots: [makeSpot({ id: `s-${i}` })],
        fetchedAt: `2026-03-0${i + 1}T00:00:00.000Z`,
        bounds,
      };
    }
    const parsed = parseCachedMapSpotsBySchool(raw);
    expect(Object.keys(parsed)).toHaveLength(MAP_SPOTS_CACHE_AREA_CAP);
    expect(parsed['school-4']).toBeDefined();
    expect(parsed['school-0']).toBeUndefined();
  });
});

describe('mapSpotsCache helpers', () => {
  it('upserts with LRU eviction', () => {
    let cache = {};
    for (let i = 0; i < MAP_SPOTS_CACHE_AREA_CAP + 1; i += 1) {
      cache = upsertCachedMapSpotsBySchool(cache, `school-${i}`, {
        spots: [makeSpot({ id: `s-${i}`, schoolId: `school-${i}` })],
        fetchedAt: `2026-03-0${i + 1}T00:00:00.000Z`,
        bounds,
      });
    }
    expect(Object.keys(cache)).toHaveLength(MAP_SPOTS_CACHE_AREA_CAP);
    expect(cache).not.toHaveProperty('school-0');
  });

  it('seeds unique spots for a school from profile lists', () => {
    const seeded = seedSpotsForSchool('school-1', [
      [makeSpot({ id: 'a' }), makeSpot({ id: 'b', schoolId: 'other' })],
      [makeSpot({ id: 'a' }), makeSpot({ id: 'c' })],
    ]);
    expect(seeded.map((spot) => spot.id).sort()).toEqual(['a', 'c']);
  });

  it('picks the last viewport when it still covers the camera', () => {
    const cache = {
      'school-1': {
        spots: [makeSpot({ id: 'campus' })],
        fetchedAt: '2026-03-01T00:00:00.000Z',
        bounds,
      },
      [LAST_MAP_VIEWPORT_CACHE_KEY]: {
        spots: [makeSpot({ id: 'last' })],
        fetchedAt: '2026-03-02T00:00:00.000Z',
        bounds: {
          minLat: 10,
          maxLat: 11,
          minLng: 10,
          maxLng: 11,
        },
      },
      elsewhere: {
        spots: [makeSpot({ id: 'near' })],
        fetchedAt: '2026-03-03T00:00:00.000Z',
        bounds,
      },
    };

    expect(pickCachedMapSpots(cache, { schoolId: 'school-1' })?.key).toBe(
      LAST_MAP_VIEWPORT_CACHE_KEY
    );
    expect(
      pickCachedMapSpots(cache, { latitude: 40, longitude: -105 })?.key
    ).toBe('elsewhere');
    expect(pickCachedMapSpots(cache, {})?.key).toBe(LAST_MAP_VIEWPORT_CACHE_KEY);
    expect(pickCachedMapSpots({}, {})).toBeNull();

    const leftoverSchoolCache = {
      'school-1': cache['school-1'],
      elsewhere: cache.elsewhere,
    };
    expect(
      pickCachedMapSpots(leftoverSchoolCache, { schoolId: 'school-1' })?.key
    ).toBe('school-1');
    expect(
      pickCachedMapSpots(leftoverSchoolCache, {
        latitude: 40,
        longitude: -105,
      })?.key
    ).toBe('elsewhere');
  });
});
