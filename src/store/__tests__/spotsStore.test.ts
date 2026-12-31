import fc from 'fast-check';
import type { Spot } from '../../types/spot';
import { SpotSubmissionCancelledError } from '../../lib/spotSubmission';
import { ALL_SPOTS_SCOPE, useSpotsStore } from '../spotsStore';

const IN_BOUNDS_COORDS = { latitude: 30.5, longitude: -97.5 } as const;
const MAP_VIEWPORT = {
  minLat: 30,
  maxLat: 31,
  minLng: -98,
  maxLng: -97,
} as const;
const FETCH_MAP_SPOTS = { bounds: MAP_VIEWPORT } as const;

// The AsyncStorage native module is unavailable under Jest; use the library's
// official in-memory mock so we can assert the store never writes to it.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

import AsyncStorage from '@react-native-async-storage/async-storage';

// The store now resolves request URLs through getApiUrl(), which requires an
// absolute base URL on native platforms. Provide one so the mocked fetch is
// still reached (the value itself is irrelevant since fetch is mocked).
process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8081';

// Build a minimal Response-like object for the mocked fetch. Cast through
// `unknown` (never `any`) so only the fields the store reads are provided.
function mockResponse(
  body: unknown,
  init?: { ok?: boolean; status?: number }
): Response {
  return {
    ok: init?.ok ?? true,
    status: init?.status ?? 200,
    json: async () => body,
    text: async () => JSON.stringify(body),
    clone: () => ({
      arrayBuffer: async () => new ArrayBuffer(0),
    }),
  } as unknown as Response;
}

// A fetch that rejects, modelling a network error (name 'Error') or a
// timeout/abort (name 'AbortError').
function rejectingFetch(kind: 'network' | 'abort'): Error {
  const error = new Error(kind === 'abort' ? 'Aborted' : 'Network request failed');
  error.name = kind === 'abort' ? 'AbortError' : 'Error';
  return error;
}

const fetchMock = jest.fn();

beforeAll(() => {
  global.fetch = fetchMock as unknown as typeof fetch;
});

beforeEach(() => {
  fetchMock.mockReset();
  useSpotsStore.getState().reset();
});

afterEach(() => {
  jest.restoreAllMocks();
});

// Generates a plausible Spot record (schoolId omitted; it is optional).
const spotArb: fc.Arbitrary<Spot> = fc.record({
  id: fc.string({ minLength: 1 }),
  name: fc.string(),
  description: fc.string(),
  latitude: fc.double({ min: -90, max: 90, noNaN: true }),
  longitude: fc.double({ min: -180, max: 180, noNaN: true }),
  imageUris: fc.array(fc.webUrl()),
  city: fc.string(),
  state: fc.string(),
  kind: fc.constantFrom('street' as const, 'skatepark' as const),
  schoolName: fc.string(),
  creatorUsername: fc.option(fc.string(), { nil: null }),
  creatorAvatarUrl: fc.option(fc.webUrl(), { nil: null }),
  createdAt: fc.date({ noInvalidDate: true }).map((d) => d.toISOString()),
  updatedAt: fc.date({ noInvalidDate: true }).map((d) => d.toISOString()),
});

describe('spotsStore', () => {
  // Feature: global-spots, Property 7: a failed fetch preserves previously
  // loaded spots
  // Validates: Requirements 9.4
  it('preserves previously loaded spots when a fetch fails or times out', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(spotArb),
        fc.constantFrom<'network' | 'abort' | 'non-ok'>('network', 'abort', 'non-ok'),
        async (priorSpots, failureKind) => {
          useSpotsStore.setState({
            spots: priorSpots,
            loading: false,
            error: null,
            schoolId: ALL_SPOTS_SCOPE,
            spotsFetchedAt: '2026-08-25T00:00:00.000Z',
          });

          if (failureKind === 'non-ok') {
            fetchMock.mockResolvedValue(
              mockResponse({ error: 'boom' }, { ok: false, status: 500 })
            );
          } else {
            fetchMock.mockRejectedValue(rejectingFetch(failureKind));
          }

          await useSpotsStore.getState().fetchSpots(undefined, FETCH_MAP_SPOTS);

          const state = useSpotsStore.getState();
          expect(state.error).not.toBeNull();
          expect(state.loading).toBe(false);
          expect(state.spots).toEqual(priorSpots);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('loads spots and clears loading on a successful fetch', async () => {
    const spots: Spot[] = [
      {
        id: 'spot-1',
        name: 'Ledge',
        description: 'Smooth granite ledge',
        ...IN_BOUNDS_COORDS,
        imageUris: ['https://example.com/a.jpg'],
        city: 'Austin',
        state: 'TX',
        kind: 'street',
        schoolName: 'UT Austin',
        creatorUsername: 'skater_jane',
        creatorAvatarUrl: null,
        createdAt: '2024-01-01T00:00:00.000Z',
        updatedAt: '2024-01-01T00:00:00.000Z',
      },
    ];
    fetchMock.mockResolvedValue(mockResponse({ spots }));

    await useSpotsStore.getState().fetchSpots(undefined, FETCH_MAP_SPOTS);

    const state = useSpotsStore.getState();
    expect(state.loading).toBe(false);
    expect(state.error).toBeNull();
    expect(state.spots).toEqual(spots);
    expect(state.schoolId).toBe(ALL_SPOTS_SCOPE);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/spots');
    expect(String(fetchMock.mock.calls[0][0])).toContain('fields=map');
    expect(String(fetchMock.mock.calls[0][0])).toContain('minLat=');
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('schoolId=');
    expect(state.mapBounds).toEqual(MAP_VIEWPORT);
  });

  it('keeps pins inside the searched viewport and drops spots outside it', async () => {
    const nearby = makeSpot({ id: 'nearby', ...IN_BOUNDS_COORDS });
    const distant = makeSpot({
      id: 'distant',
      latitude: 40,
      longitude: -105,
    });
    fetchMock.mockResolvedValue(mockResponse({ spots: [nearby, distant] }));

    await useSpotsStore.getState().fetchSpots(undefined, FETCH_MAP_SPOTS);

    const state = useSpotsStore.getState();
    expect(state.spots.map((spot) => spot.id)).toEqual(['nearby']);
    expect(state.mapBounds).toEqual(MAP_VIEWPORT);
    expect(
      state.cachedMapSpotsBySchool['__last_viewport__']?.bounds
    ).toEqual(MAP_VIEWPORT);
  });

  it('keeps a focused map spot when a full pin refresh replaces the list', async () => {
    const focused = makeSpot({
      id: 'focused',
      name: 'Rail from feed',
      description: 'Opened from another page',
      imageUris: ['https://example.com/rail.jpg'],
      latitude: 40,
      longitude: -105,
    });
    useSpotsStore.getState().ensureMapSpot(focused);

    const viewportSpot = makeSpot({
      id: 'inside',
      description: '',
      imageUris: [],
      createdAt: '',
      updatedAt: '',
      ...IN_BOUNDS_COORDS,
    });
    fetchMock.mockResolvedValue(mockResponse({ spots: [viewportSpot] }));

    await useSpotsStore.getState().fetchSpots(undefined, FETCH_MAP_SPOTS);

    const state = useSpotsStore.getState();
    expect(state.spots.map((spot) => spot.id).sort()).toEqual([
      'focused',
      'inside',
    ]);
    expect(state.spots.find((spot) => spot.id === 'focused')?.description).toBe(
      'Opened from another page'
    );
  });

  it('preserves full details when a lean pin refreshes a focused spot', async () => {
    const focused = makeSpot({
      id: 'inside',
      description: 'Full sheet copy',
      imageUris: ['https://example.com/a.jpg'],
      ...IN_BOUNDS_COORDS,
    });
    useSpotsStore.getState().ensureMapSpot(focused);

    fetchMock.mockResolvedValue(
      mockResponse({
        spots: [
          makeSpot({
            id: 'inside',
            description: '',
            imageUris: [],
            createdAt: '',
            updatedAt: '',
            ...IN_BOUNDS_COORDS,
          }),
        ],
      })
    );

    await useSpotsStore.getState().fetchSpots(undefined, FETCH_MAP_SPOTS);

    const spot = useSpotsStore.getState().spots.find((item) => item.id === 'inside');
    expect(spot?.description).toBe('Full sheet copy');
    expect(spot?.imageUris).toEqual(['https://example.com/a.jpg']);
  });

  it('clears loading when a fetch times out', async () => {
    fetchMock.mockRejectedValue(rejectingFetch('abort'));

    await useSpotsStore.getState().fetchSpots(undefined, FETCH_MAP_SPOTS);

    const state = useSpotsStore.getState();
    expect(state.loading).toBe(false);
    expect(state.error).not.toBeNull();
  });

  it('exposes an empty collection with no error when zero records are returned', async () => {
    fetchMock.mockResolvedValue(mockResponse({ spots: [] }));

    await useSpotsStore.getState().fetchSpots(undefined, FETCH_MAP_SPOTS);

    const state = useSpotsStore.getState();
    expect(state.spots).toEqual([]);
    expect(state.error).toBeNull();
    expect(state.loading).toBe(false);
  });

  it('does not persist map viewport spots after a successful fetch', async () => {
    const setItemSpy = jest.spyOn(AsyncStorage, 'setItem');

    fetchMock.mockResolvedValue(mockResponse({ spots: [] }));
    await useSpotsStore.getState().fetchSpots(undefined, FETCH_MAP_SPOTS);

    const cacheWrites = setItemSpy.mock.calls.filter(
      ([key]) => key === '@skateu:spots-cache'
    );
    for (const [, value] of cacheWrites) {
      const parsed = JSON.parse(String(value)) as {
        state?: { spots?: unknown[]; spotsFetchedAt?: string | null };
      };
      expect(parsed.state?.spots).toBeUndefined();
      expect(parsed.state?.spotsFetchedAt).toBeUndefined();
    }
    expect(useSpotsStore.getState().spotsFetchedAt).not.toBeNull();
  });
});

// A fully-populated Spot for state-mutation tests (all required fields set).
function makeSpot(overrides: Partial<Spot> = {}): Spot {
  return {
    id: 'spot-1',
    name: 'Rail',
    description: 'A rail',
    latitude: 10,
    longitude: 20,
    imageUris: [],
    city: 'Austin',
    state: 'TX',
    kind: 'street',
    schoolName: 'UT Austin',
    creatorUsername: 'skater_jane',
    creatorAvatarUrl: null,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('spotsStore.setSpotCommentCount', () => {
  it('updates the comment count on every collection that contains the spot', () => {
    const spot = makeSpot({ id: 'a', commentCount: 1 });
    useSpotsStore.setState({
      spots: [spot],
      mySpots: [spot],
      likedSpots: [spot],
    });

    useSpotsStore.getState().setSpotCommentCount('a', 4);

    expect(useSpotsStore.getState().spots[0].commentCount).toBe(4);
    expect(useSpotsStore.getState().mySpots[0].commentCount).toBe(4);
    expect(useSpotsStore.getState().likedSpots[0].commentCount).toBe(4);
  });
});

describe('spotsStore.fetchMySpots', () => {
  it('loads the user spots and sends the bearer token to the mine endpoint', async () => {
    fetchMock.mockResolvedValue(mockResponse({ spots: [makeSpot({ id: 'a' })] }));

    await useSpotsStore.getState().fetchMySpots('token-abc');

    const state = useSpotsStore.getState();
    expect(state.mySpots).toHaveLength(1);
    expect(state.myLoading).toBe(false);
    expect(state.myError).toBeNull();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url.toString()).toContain('mine=1');
    expect(
      (init?.headers as Record<string, string> | undefined)?.Authorization
    ).toBe('Bearer token-abc');
  });

  it('sets myError and clears loading when the request fails', async () => {
    useSpotsStore.setState({ mySpots: [makeSpot({ id: 'existing' })] });
    // 401 is not retried, so this is a single call.
    fetchMock.mockResolvedValue(
      mockResponse({ error: 'Unauthorized' }, { ok: false, status: 401 })
    );

    await useSpotsStore.getState().fetchMySpots('token-abc');

    const state = useSpotsStore.getState();
    expect(state.myError).toBe('Unauthorized');
    expect(state.myLoading).toBe(false);
    // Prior spots are preserved on failure.
    expect(state.mySpots).toEqual([makeSpot({ id: 'existing' })]);
  });
});

describe('spotsStore.updateSpot', () => {
  it('replaces the spot in both mySpots and spots on success', async () => {
    useSpotsStore.setState({
      mySpots: [makeSpot({ id: 'a', name: 'Old' }), makeSpot({ id: 'b' })],
      spots: [makeSpot({ id: 'a', name: 'Old' })],
    });
    const updated = makeSpot({ id: 'a', name: 'New name' });
    fetchMock.mockResolvedValue(mockResponse({ spot: updated }));

    const result = await useSpotsStore.getState().updateSpot(
      'a',
      { name: 'New name', description: 'A rail', latitude: 10, longitude: 20 },
      'token-abc'
    );

    expect(result.name).toBe('New name');
    const state = useSpotsStore.getState();
    expect(state.mySpots.find((s) => s.id === 'a')?.name).toBe('New name');
    expect(state.spots.find((s) => s.id === 'a')?.name).toBe('New name');
    // The untouched spot is left alone.
    expect(state.mySpots.find((s) => s.id === 'b')?.name).toBe('Rail');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url.toString()).toContain('id=a');
    expect(init?.method).toBe('PATCH');
  });

  it('throws the server error and leaves state unchanged on failure', async () => {
    const seeded = [makeSpot({ id: 'a', name: 'Old' })];
    useSpotsStore.setState({ mySpots: seeded, spots: seeded });
    fetchMock.mockResolvedValue(
      mockResponse(
        { error: 'You can only edit spots you created.' },
        { ok: false, status: 403 }
      )
    );

    await expect(
      useSpotsStore.getState().updateSpot(
        'a',
        { name: 'New', description: 'A rail', latitude: 10, longitude: 20 },
        'token-abc'
      )
    ).rejects.toThrow('You can only edit spots you created.');

    const state = useSpotsStore.getState();
    expect(state.mySpots.find((s) => s.id === 'a')?.name).toBe('Old');
    expect(state.reviewingSpotIds).toEqual([]);
  });

  it('marks a spot as reviewing during an update and clears it after', async () => {
    useSpotsStore.setState({
      mySpots: [makeSpot({ id: 'a' })],
      spots: [makeSpot({ id: 'a' })],
      reviewingSpotIds: [],
    });
    let resolveUpdate: ((value: Response) => void) | undefined;
    fetchMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUpdate = resolve;
        })
    );

    const pending = useSpotsStore.getState().updateSpot(
      'a',
      { name: 'New', description: 'A rail', latitude: 10, longitude: 20 },
      'token-abc'
    );
    expect(useSpotsStore.getState().reviewingSpotIds).toEqual(['a']);

    resolveUpdate?.(mockResponse({ spot: makeSpot({ id: 'a', name: 'New' }) }));
    await pending;
    expect(useSpotsStore.getState().reviewingSpotIds).toEqual([]);
  });
});

describe('spotsStore.deleteSpot', () => {
  it('removes the spot from both mySpots and spots on success', async () => {
    useSpotsStore.setState({
      mySpots: [makeSpot({ id: 'a' }), makeSpot({ id: 'b' })],
      spots: [makeSpot({ id: 'a' }), makeSpot({ id: 'b' })],
    });
    fetchMock.mockResolvedValue(mockResponse({ success: true }));

    await useSpotsStore.getState().deleteSpot('a', 'token-abc');

    const state = useSpotsStore.getState();
    expect(state.mySpots.map((s) => s.id)).toEqual(['b']);
    expect(state.spots.map((s) => s.id)).toEqual(['b']);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url.toString()).toContain('id=a');
    expect(init?.method).toBe('DELETE');
  });

  it('throws and keeps the spot when the server rejects the delete', async () => {
    useSpotsStore.setState({
      mySpots: [makeSpot({ id: 'a' })],
      spots: [makeSpot({ id: 'a' })],
    });
    fetchMock.mockResolvedValue(
      mockResponse(
        { error: 'You can only delete spots you created.' },
        { ok: false, status: 403 }
      )
    );

    await expect(
      useSpotsStore.getState().deleteSpot('a', 'token-abc')
    ).rejects.toThrow('You can only delete spots you created.');

    expect(useSpotsStore.getState().mySpots.map((s) => s.id)).toEqual(['a']);
  });
});

describe('spotsStore GET retry behaviour', () => {
  it('retries a transient 5xx and then succeeds', async () => {
    fetchMock
      .mockResolvedValueOnce(mockResponse({}, { ok: false, status: 503 }))
      .mockResolvedValueOnce(
        mockResponse({ spots: [makeSpot({ id: 'a', ...IN_BOUNDS_COORDS })] })
      );

    await useSpotsStore.getState().fetchSpots(undefined, FETCH_MAP_SPOTS);

    const state = useSpotsStore.getState();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(state.spots).toHaveLength(1);
    expect(state.error).toBeNull();
  });

  it('retries a network error and then succeeds', async () => {
    fetchMock
      .mockRejectedValueOnce(rejectingFetch('network'))
      .mockResolvedValueOnce(mockResponse({ spots: [] }));

    await useSpotsStore.getState().fetchSpots(undefined, FETCH_MAP_SPOTS);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(useSpotsStore.getState().error).toBeNull();
  });

  it('does not retry a 4xx response', async () => {
    fetchMock.mockResolvedValue(
      mockResponse({ error: 'bad request' }, { ok: false, status: 400 })
    );

    await useSpotsStore.getState().fetchSpots(undefined, FETCH_MAP_SPOTS);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(useSpotsStore.getState().error).toBe('bad request');
  });

  it('does not retry a timeout (abort)', async () => {
    fetchMock.mockRejectedValue(rejectingFetch('abort'));

    await useSpotsStore.getState().fetchSpots(undefined, FETCH_MAP_SPOTS);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(useSpotsStore.getState().error).toMatch(/timed out/i);
  });

  it('gives up after the maximum attempts on a persistent 5xx', async () => {
    fetchMock.mockResolvedValue(mockResponse({}, { ok: false, status: 503 }));

    await useSpotsStore.getState().fetchSpots(undefined, FETCH_MAP_SPOTS);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(useSpotsStore.getState().error).toMatch(/temporarily unavailable/i);
  });
});


describe('spotsStore liked spots', () => {
  it('loads liked spots and sends the authenticated request', async () => {
    const liked = makeSpot({ id: 'liked', likedByUser: true, likeCount: 4 });
    fetchMock.mockResolvedValue(mockResponse({ spots: [liked] }));

    await useSpotsStore.getState().fetchLikedSpots('token-abc');

    const state = useSpotsStore.getState();
    expect(state.likedSpots).toEqual([liked]);
    expect(state.likedLoading).toBe(false);
    expect(state.likedError).toBeNull();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url.toString()).toContain('/api/spot-likes');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer token-abc');
  });

  it('preserves loaded likes and exposes the server reason when loading fails', async () => {
    const existing = makeSpot({ id: 'liked', likedByUser: true });
    useSpotsStore.setState({ likedSpots: [existing] });
    fetchMock.mockResolvedValue(mockResponse({ reason: 'Log in again.' }, { ok: false, status: 401 }));

    await useSpotsStore.getState().fetchLikedSpots('expired-token');

    expect(useSpotsStore.getState()).toMatchObject({
      likedSpots: [existing],
      likedLoading: false,
      likedError: 'Log in again.',
    });
  });

  it('synchronizes a successful like and unlike across every loaded collection', async () => {
    const spot = makeSpot({ id: 'a', likedByUser: false, likeCount: 1 });
    useSpotsStore.setState({ spots: [spot], mySpots: [spot], likedSpots: [] });
    fetchMock.mockResolvedValueOnce(mockResponse({ likedByUser: true, likeCount: 2 }));

    await useSpotsStore.getState().toggleSpotLike('a', false, 'token-abc');

    let state = useSpotsStore.getState();
    expect(state.spots[0]).toMatchObject({ likedByUser: true, likeCount: 2 });
    expect(state.mySpots[0]).toMatchObject({ likedByUser: true, likeCount: 2 });
    expect(state.likedSpots).toHaveLength(1);
    expect(fetchMock.mock.calls[0][1]?.method).toBe('POST');

    fetchMock.mockResolvedValueOnce(mockResponse({ likedByUser: false, likeCount: 1 }));
    await useSpotsStore.getState().toggleSpotLike('a', true, 'token-abc');

    state = useSpotsStore.getState();
    expect(state.spots[0]).toMatchObject({ likedByUser: false, likeCount: 1 });
    expect(state.likedSpots).toEqual([]);
    expect(fetchMock.mock.calls[1][1]?.method).toBe('DELETE');
  });

  it('clears likes from loaded map and profile spots on sign out', () => {
    const liked = makeSpot({ likedByUser: true });
    useSpotsStore.setState({ spots: [liked], mySpots: [liked], likedSpots: [liked], recentSpots: [liked], likedLoading: true, likedError: 'old error' });

    useSpotsStore.getState().clearLikedSpots();

    expect(useSpotsStore.getState()).toMatchObject({ likedSpots: [], likedLoading: false, likedError: null });
    expect(useSpotsStore.getState().spots[0]?.likedByUser).toBe(false);
    expect(useSpotsStore.getState().mySpots[0]?.likedByUser).toBe(false);
    expect(useSpotsStore.getState().recentSpots[0]?.likedByUser).toBe(false);
  });

  it('clears another user’s profile lists without dropping the campus cache', () => {
    const spot = makeSpot({ schoolId: 'school-1' });
    useSpotsStore.setState({
      spots: [spot],
      schoolId: 'school-1',
      spotsFetchedAt: '2026-08-25T00:00:00.000Z',
      mySpots: [spot],
      mySpotsOwnerId: 'user-1',
    });
    useSpotsStore.getState().setSessionUserId('user-1');
    expect(useSpotsStore.getState().mySpots).toHaveLength(1);

    useSpotsStore.getState().setSessionUserId('user-2');
    expect(useSpotsStore.getState().mySpots).toEqual([]);
    expect(useSpotsStore.getState().spots).toHaveLength(1);
  });
});

describe('spotsStore removal requests', () => {
  it('records a submitted removal request', async () => {
    fetchMock.mockResolvedValue(
      mockResponse({ request: { id: 'req-1', spotId: 'spot-1' } }, { status: 201 })
    );

    await useSpotsStore
      .getState()
      .submitSpotRemovalRequest('spot-1', 'dangerous', '', 'token-abc');

    expect(useSpotsStore.getState().reportedSpotIds).toEqual(['spot-1']);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/spot-removal-requests'),
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('marks a spot as already reported when a request exists', async () => {
    fetchMock.mockResolvedValue(
      mockResponse({
        request: {
          id: 'req-1',
          spotId: 'spot-1',
          reason: 'dangerous',
          details: '',
          createdAt: '2026-08-19T12:00:00.000Z',
        },
      })
    );

    await expect(
      useSpotsStore.getState().fetchMySpotRemovalRequest('spot-1', 'token-abc')
    ).resolves.toBe(true);
    expect(useSpotsStore.getState().reportedSpotIds).toEqual(['spot-1']);
  });
});


describe('spotsStore like response compatibility', () => {
  it('keeps the optimistic count when a successful like response omits likeCount', async () => {
    const spot = makeSpot({ id: 'a', likedByUser: false, likeCount: 8 });
    useSpotsStore.setState({ spots: [spot], mySpots: [spot] });
    fetchMock.mockResolvedValue(mockResponse({}));

    await useSpotsStore.getState().toggleSpotLike('a', false, 'token-abc');

    const state = useSpotsStore.getState();
    expect(state.spots[0]).toMatchObject({ likedByUser: true, likeCount: 9 });
    expect(state.mySpots[0]).toMatchObject({ likedByUser: true, likeCount: 9 });
    expect(state.likedSpots[0]).toMatchObject({ id: 'a', likedByUser: true });
  });
});

describe('spotsStore optimistic likes', () => {
  function deferredFetch() {
    let resolveRequest: (value: Response) => void = () => undefined;
    const request = new Promise<Response>((resolve) => {
      resolveRequest = resolve;
    });
    return {
      request,
      resolve(body: unknown, init?: { ok?: boolean; status?: number }) {
        resolveRequest(mockResponse(body, init));
      },
    };
  }

  it('flips the heart and count before the request resolves', async () => {
    const spot = makeSpot({ id: 'a', likedByUser: false, likeCount: 1 });
    useSpotsStore.setState({ spots: [spot], mySpots: [spot], likedSpots: [] });
    const first = deferredFetch();
    fetchMock.mockImplementationOnce(() => first.request);

    const pending = useSpotsStore.getState().toggleSpotLike('a', false, 'token-abc');

    expect(useSpotsStore.getState().spots[0]).toMatchObject({
      likedByUser: true,
      likeCount: 2,
    });
    expect(useSpotsStore.getState().likedSpots).toHaveLength(1);

    first.resolve({ likedByUser: true, likeCount: 5 });
    await pending;

    expect(useSpotsStore.getState().spots[0]).toMatchObject({
      likedByUser: true,
      likeCount: 5,
    });
  });

  it('rolls back and rejects when the latest like fails', async () => {
    const spot = makeSpot({ id: 'a', likedByUser: false, likeCount: 4 });
    useSpotsStore.setState({ spots: [spot], likedSpots: [] });
    fetchMock.mockResolvedValue(
      mockResponse({ error: 'Unable to like this spot right now.' }, { ok: false, status: 500 })
    );

    await expect(
      useSpotsStore.getState().toggleSpotLike('a', false, 'token-abc')
    ).rejects.toThrow('Unable to like this spot right now.');

    expect(useSpotsStore.getState().spots[0]).toMatchObject({
      likedByUser: false,
      likeCount: 4,
    });
    expect(useSpotsStore.getState().likedSpots).toEqual([]);
  });

  it('restores a profile liked spot when unlike fails', async () => {
    const spot = makeSpot({ id: 'a', likedByUser: true, likeCount: 3 });
    useSpotsStore.setState({ spots: [], likedSpots: [spot] });
    fetchMock.mockResolvedValue(
      mockResponse({ error: 'Unable to unlike this spot right now.' }, { ok: false, status: 500 })
    );

    await expect(
      useSpotsStore.getState().toggleSpotLike('a', true, 'token-abc')
    ).rejects.toThrow();

    expect(useSpotsStore.getState().likedSpots).toHaveLength(1);
    expect(useSpotsStore.getState().likedSpots[0]).toMatchObject({
      id: 'a',
      likedByUser: true,
      likeCount: 3,
    });
  });

  it('toggles from store state when the caller passes a stale liked flag', async () => {
    const spot = makeSpot({ id: 'a', likedByUser: false, likeCount: 1 });
    useSpotsStore.setState({ spots: [spot], likedSpots: [] });
    const like = deferredFetch();
    const unlike = deferredFetch();
    fetchMock
      .mockImplementationOnce(() => like.request)
      .mockImplementationOnce(() => unlike.request);

    const likePending = useSpotsStore.getState().toggleSpotLike('a', false, 'token-abc');
    expect(useSpotsStore.getState().spots[0]?.likedByUser).toBe(true);

    const unlikePending = useSpotsStore.getState().toggleSpotLike('a', false, 'token-abc');
    expect(useSpotsStore.getState().spots[0]).toMatchObject({
      likedByUser: false,
      likeCount: 1,
    });
    expect(useSpotsStore.getState().likedSpots).toEqual([]);

    like.resolve({ likedByUser: true, likeCount: 2 });
    unlike.resolve({ likedByUser: false, likeCount: 1 });
    await Promise.all([likePending, unlikePending]);

    expect(useSpotsStore.getState().spots[0]).toMatchObject({
      likedByUser: false,
      likeCount: 1,
    });
    expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual([
      'POST',
      'DELETE',
    ]);
  });

  it('ignores a failed like after the user has already unliked', async () => {
    const spot = makeSpot({ id: 'a', likedByUser: false, likeCount: 2 });
    useSpotsStore.setState({ spots: [spot], likedSpots: [] });
    const like = deferredFetch();
    fetchMock.mockImplementationOnce(() => like.request);

    const likePending = useSpotsStore.getState().toggleSpotLike('a', false, 'token-abc');
    const unlikePending = useSpotsStore.getState().toggleSpotLike('a', true, 'token-abc');

    expect(useSpotsStore.getState().spots[0]?.likedByUser).toBe(false);

    like.resolve({ error: 'Unable to like this spot right now.' }, { ok: false, status: 500 });
    await expect(likePending).resolves.toMatchObject({ likedByUser: false });
    await expect(unlikePending).resolves.toMatchObject({ likedByUser: false });

    expect(useSpotsStore.getState().spots[0]).toMatchObject({
      likedByUser: false,
      likeCount: 2,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('spotsStore mutations and session', () => {
  it('creates a spot and requires a returned record', async () => {
    const created = makeSpot({ id: 'new-spot', schoolId: 'school-1' });
    fetchMock.mockResolvedValueOnce(mockResponse({ spot: created }, { status: 201 }));

    await expect(
      useSpotsStore.getState().addSpot(
        {
          schoolId: 'school-1',
          name: 'Rail',
          description: 'A rail',
          latitude: 10,
          longitude: 20,
          images: [{ uri: 'file:///a.jpg', fileName: 'a.jpg', mimeType: 'image/jpeg' }],
        },
        'token-abc'
      )
    ).resolves.toEqual(created);

    fetchMock.mockResolvedValueOnce(mockResponse({}, { status: 201 }));
    await expect(
      useSpotsStore.getState().addSpot(
        {
          schoolId: 'school-1',
          name: 'Rail',
          description: 'A rail',
          latitude: 10,
          longitude: 20,
          images: [],
        },
        'token-abc'
      )
    ).rejects.toThrow('The server did not return the created spot.');
  });

  it('updates media and maps a 401 save failure', async () => {
    useSpotsStore.setState({
      mySpots: [makeSpot({ id: 'a' })],
      spots: [makeSpot({ id: 'a' })],
      likedSpots: [makeSpot({ id: 'a', likedByUser: true })],
      recentSpots: [makeSpot({ id: 'a', likedByUser: true })],
    });
    fetchMock.mockResolvedValueOnce(
      mockResponse({
        spot: makeSpot({ id: 'a', name: 'Edited', schoolId: 'school-1' }),
      })
    );

    await useSpotsStore.getState().updateSpot(
      'a',
      {
        name: 'Edited',
        description: 'A rail',
        latitude: 10,
        longitude: 20,
        media: [
          { kind: 'existing', uri: 'https://img/a.jpg' },
          { kind: 'new', asset: { uri: 'file:///b.jpg' } },
        ],
      },
      'token-abc'
    );
    expect(useSpotsStore.getState().likedSpots[0]?.name).toBe('Edited');

    fetchMock.mockResolvedValueOnce(
      mockResponse({ error: '' }, { ok: false, status: 401 })
    );
    await expect(
      useSpotsStore.getState().updateSpot(
        'a',
        { name: 'Edited', description: 'A rail', latitude: 10, longitude: 20 },
        'token-abc'
      )
    ).rejects.toThrow('Log in again to keep going.');
  });

  it('clears session-owned lists and rewrites creator names', () => {
    const mine = makeSpot({
      id: 'mine',
      creatorUserId: 'user-1',
      creatorUsername: 'old',
      likedByUser: true,
    });
    const other = makeSpot({
      id: 'other',
      creatorUserId: 'user-2',
      creatorUsername: 'keep',
    });
    useSpotsStore.setState({
      spots: [mine, other],
      mySpots: [mine],
      likedSpots: [mine],
      recentSpots: [mine, other],
      sessionUserId: 'user-1',
      mySpotsOwnerId: 'user-1',
      reportedSpotIds: ['mine'],
    });

    useSpotsStore.getState().setSessionUserId('user-1');
    expect(useSpotsStore.getState().mySpots).toHaveLength(1);

    useSpotsStore.getState().replaceCreatorUsername('old', 'old');
    useSpotsStore.getState().replaceCreatorUsername('old', 'new');
    expect(useSpotsStore.getState().spots[0]?.creatorUsername).toBe('new');

    useSpotsStore.getState().replaceCreatorAvatar(
      'user-1',
      'https://project.supabase.co/storage/v1/object/public/avatars/user-1/a.jpg'
    );
    expect(useSpotsStore.getState().spots[0]?.creatorAvatarUrl).toBe(
      'https://project.supabase.co/storage/v1/object/public/avatars/user-1/a.jpg'
    );
    expect(useSpotsStore.getState().spots[1]?.creatorAvatarUrl).toBeNull();

    useSpotsStore.getState().hideCreatorSpots('user-1');
    expect(useSpotsStore.getState().spots.map((spot) => spot.id)).toEqual(['other']);

    useSpotsStore.getState().clearMySpots();
    useSpotsStore.getState().clearReportedSpotIds();
    expect(useSpotsStore.getState()).toMatchObject({
      mySpots: [],
      reportedSpotIds: [],
    });

    useSpotsStore.getState().setSessionUserId(null);
    expect(useSpotsStore.getState().sessionUserId).toBeNull();
  });

  it('restores the last viewport pin list on merge so pins can paint immediately', () => {
    const merge = useSpotsStore.persist.getOptions().merge;
    expect(merge).toBeDefined();
    const persistedSpot = makeSpot({ id: 'cached', schoolId: 'school-1' });
    const bounds = {
      minLat: 39,
      maxLat: 41,
      minLng: -106,
      maxLng: -104,
    };
    const campusCache = merge!(
      {
        spots: [persistedSpot],
        schoolId: 'school-1',
        spotsFetchedAt: '2026-08-25T00:00:00.000Z',
        mySpots: [persistedSpot],
        mySpotsOwnerId: 'user-1',
        likedSpots: [persistedSpot],
        recentSpots: [persistedSpot],
        recentFilter: 'college',
        cachedMapSpotsBySchool: {
          'school-1': {
            spots: [persistedSpot],
            fetchedAt: '2026-08-25T00:00:00.000Z',
            bounds,
          },
          __last_viewport__: {
            spots: [persistedSpot],
            fetchedAt: '2026-08-25T00:00:00.000Z',
            bounds,
          },
        },
      },
      useSpotsStore.getState()
    );
    expect(campusCache.schoolId).toBe(ALL_SPOTS_SCOPE);
    expect(campusCache.spots[0]?.id).toBe('cached');
    expect(campusCache.spotsFetchedAt).toBe('2026-08-25T00:00:00.000Z');
    expect(campusCache.spotsFromCache).toBe(true);
    // mapBounds stays null until a real campus focus restores or Search runs —
    // hydrating last-viewport bounds alone left Brown pins on the bootstrap map.
    expect(campusCache.mapBounds).toBeNull();
    expect(campusCache.cachedMapSpotsBySchool['school-1']?.spots[0]?.id).toBe(
      'cached'
    );
    expect(campusCache.mySpots[0]?.id).toBe('cached');
    expect(campusCache.recentFilter).toBe('college');

    const globalCache = merge!(
      {
        spots: [persistedSpot],
        schoolId: ALL_SPOTS_SCOPE,
        spotsFetchedAt: '2026-08-25T00:00:00.000Z',
      },
      useSpotsStore.getState()
    );
    expect(globalCache.schoolId).toBeNull();
    expect(globalCache.spots).toEqual([]);
    expect(globalCache.spotsFetchedAt).toBeNull();

    expect(merge!({ schoolId: '' }, useSpotsStore.getState()).schoolId).toBeNull();
    useSpotsStore.getState().setHasHydrated(true);
    expect(useSpotsStore.getState().hasHydrated).toBe(true);
  });

  it('shows cached pins before the live map fetch returns', async () => {
    fetchMock.mockResolvedValue(
      mockResponse({
        spots: [
          makeSpot({ id: 'cached-live', schoolId: 'school-1', ...IN_BOUNDS_COORDS }),
        ],
      })
    );
    await useSpotsStore.getState().fetchSpots(undefined, {
      cacheSchoolId: 'school-1',
      bounds: MAP_VIEWPORT,
    });

    useSpotsStore.setState({
      spots: [],
      spotsFetchedAt: null,
      mapBounds: null,
      spotsFromCache: false,
    });

    let resolveFetch: ((value: Response) => void) | undefined;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );

    const pending = useSpotsStore.getState().fetchSpots(undefined, {
      cacheSchoolId: 'school-1',
      bounds: MAP_VIEWPORT,
    });

    expect(useSpotsStore.getState().spots[0]?.id).toBe('cached-live');
    expect(useSpotsStore.getState().spotsFromCache).toBe(true);
    expect(useSpotsStore.getState().loading).toBe(false);

    resolveFetch?.(
      mockResponse({
        spots: [
          makeSpot({ id: 'fresh', schoolId: 'school-1', ...IN_BOUNDS_COORDS }),
        ],
      })
    );
    await pending;
    expect(useSpotsStore.getState().spots[0]?.id).toBe('fresh');
    expect(useSpotsStore.getState().spotsFromCache).toBe(false);
  });

  it('caches map spots by school and restores them offline', async () => {
    fetchMock.mockResolvedValue(
      mockResponse({
        spots: [
          makeSpot({ id: 'live', schoolId: 'school-1', ...IN_BOUNDS_COORDS }),
        ],
      })
    );
    await useSpotsStore.getState().fetchSpots(undefined, {
      cacheSchoolId: 'school-1',
      bounds: MAP_VIEWPORT,
    });
    expect(
      useSpotsStore.getState().cachedMapSpotsBySchool['__last_viewport__']
        ?.spots[0]?.id
    ).toBe('live');
    expect(useSpotsStore.getState().spotsFromCache).toBe(false);

    useSpotsStore.setState({
      spots: [],
      spotsFetchedAt: null,
      mapBounds: null,
      spotsFromCache: false,
    });
    expect(
      useSpotsStore.getState().restoreCachedMapSpots({ schoolId: 'school-1' })
    ).toBe(true);
    expect(useSpotsStore.getState().spots[0]?.id).toBe('live');
    expect(useSpotsStore.getState().spotsFromCache).toBe(true);

    fetchMock.mockReset();
    fetchMock.mockRejectedValue(new Error('network request failed'));
    useSpotsStore.setState({ spots: [], spotsFromCache: false });
    await useSpotsStore.getState().fetchSpots(undefined, {
      cacheSchoolId: 'school-1',
      bounds: MAP_VIEWPORT,
    });
    expect(useSpotsStore.getState().spots[0]?.id).toBe('live');
    expect(useSpotsStore.getState().spotsFromCache).toBe(true);
    expect(useSpotsStore.getState().error).toBeTruthy();
  });

  it('returns false when no removal request exists', async () => {
    fetchMock.mockResolvedValue(mockResponse({ request: null }));
    await expect(
      useSpotsStore.getState().fetchMySpotRemovalRequest('spot-1', 'token-abc')
    ).resolves.toBe(false);
  });

  it('throws when create, update, or report requests fail', async () => {
    fetchMock.mockResolvedValueOnce(
      mockResponse({ error: 'too many photos' }, { ok: false, status: 400 })
    );
    await expect(
      useSpotsStore.getState().addSpot(
        {
          schoolId: 'school-1',
          name: 'Rail',
          description: 'A rail',
          latitude: 10,
          longitude: 20,
          images: [],
        },
        'token-abc'
      )
    ).rejects.toThrow('too many photos');

    fetchMock.mockResolvedValueOnce(
      mockResponse(
        { approved: false, reason: 'Let’s try a different photo for this one.' },
        { ok: false, status: 422 }
      )
    );
    await expect(
      useSpotsStore.getState().addSpot(
        {
          schoolId: 'school-1',
          name: 'Rail',
          description: 'A rail',
          latitude: 10,
          longitude: 20,
          images: [],
        },
        'token-abc'
      )
    ).rejects.toThrow('Let’s try a different photo for this one.');

    fetchMock.mockResolvedValueOnce(mockResponse({}, { status: 200 }));
    await expect(
      useSpotsStore.getState().updateSpot(
        'a',
        { name: 'Edited', description: 'A rail', latitude: 10, longitude: 20 },
        'token-abc'
      )
    ).rejects.toThrow('The server did not return the updated spot.');

    fetchMock.mockResolvedValueOnce(
      mockResponse({ error: 'nope' }, { ok: false, status: 400 })
    );
    await expect(
      useSpotsStore.getState().fetchMySpotRemovalRequest('spot-1', 'token-abc')
    ).rejects.toThrow('nope');

    fetchMock.mockResolvedValueOnce(
      mockResponse({ error: 'nope' }, { ok: false, status: 400 })
    );
    await expect(
      useSpotsStore
        .getState()
        .submitSpotRemovalRequest('spot-1', 'dangerous', '', 'token-abc')
    ).rejects.toThrow('nope');

    const abort = new Error('Aborted');
    abort.name = 'AbortError';
    fetchMock.mockRejectedValueOnce(abort);
    await expect(
      useSpotsStore.getState().addSpot(
        {
          schoolId: 'school-1',
          name: 'Rail',
          description: 'A rail',
          latitude: 10,
          longitude: 20,
          images: [],
        },
        'token-abc'
      )
    ).rejects.toThrow(/timed out/i);

    const cancelledController = new AbortController();
    cancelledController.abort();
    await expect(
      useSpotsStore.getState().addSpot(
        {
          schoolId: 'school-1',
          name: 'Rail',
          description: 'A rail',
          latitude: 10,
          longitude: 20,
          images: [],
        },
        'token-abc',
        { signal: cancelledController.signal }
      )
    ).rejects.toBeInstanceOf(SpotSubmissionCancelledError);

    const liveController = new AbortController();
    fetchMock.mockImplementationOnce(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          const onAbort = () => {
            const error = new Error('Aborted');
            error.name = 'AbortError';
            reject(error);
          };
          if (init?.signal?.aborted) {
            onAbort();
            return;
          }
          init?.signal?.addEventListener('abort', onAbort);
        })
    );
    const pending = useSpotsStore.getState().addSpot(
      {
        schoolId: 'school-1',
        name: 'Rail',
        description: 'A rail',
        latitude: 10,
        longitude: 20,
        images: [],
      },
      'token-abc',
      { signal: liveController.signal }
    );
    liveController.abort();
    await expect(pending).rejects.toBeInstanceOf(SpotSubmissionCancelledError);
  });
});
